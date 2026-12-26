import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Where the set dock goes when the workout changes around it (lib/dockFollow.ts), on the real store. The sheet looks
// after each change; `look` does here.
vi.mock("../src/device/restCue", () => ({ prepareRestCue: () => {}, restEndCue: () => {}, scheduleRestEnd: () => {}, cancelRestEnd: () => {} }));

import {
  beforeChange, discardWorkout, duplicateSet, insertSet, removeExercise, removeSet, setExercises, setSetType, setValue, startWorkout, toggleDone, toggleSuperset, undoTo, workout,
} from "../src/state/workout";
import { followSet, type DockHold, type SetPlace } from "../src/lib/dockFollow";
import { ghostsOf, timelineGhosts } from "../src/lib/timelineGhosts";
import { moveExercise, moveSet } from "../src/lib/timelineMove";
import { emptySet, swapExercise, type DraftExercise } from "../src/lib/workout";

const NOW = new Date("2026-12-20T18:00:00Z");
/** Sets told apart by their reps: a change of type leaves a warm-up's, and a drop set's go. */
const exercise = (key: string, ...reps: number[]): DraftExercise => ({ key, exerciseId: key, sets: reps.map((each) => ({ ...emptySet(), kg: 50, reps: each })), rest: 120 });
const active = () => workout.active!;
const context = { nameOf: (id: string) => id, measureOf: () => "weight_reps" as const, restOf: () => "2:00" };

let dock: DockHold | null = null;
/** The dock's exercise and set, as "squat 2", with the set's reps, or its type once those are gone. */
function look(at: SetPlace | null = dock): string {
  dock = at && followSet(dock, at, active().exercises);
  if (!dock) return "hidden";
  const set = active().exercises.find((each) => each.key === dock!.key)!.sets[dock.index];
  return `${dock.key} ${dock.index + 1}: ${set.reps ?? set.type}`;
}
const tap = (key: string, index: number) => look({ key, index });
/** A change as the timeline makes it. Returns its Undo. */
function change(make: () => unknown): () => string {
  const before = beforeChange();
  make();
  const undo = undoTo(before);
  look();
  return () => {
    undo.run();
    return look();
  };
}
/** A tap on one of the ghosts of the set held. */
const ghost = (key: string, index: number, id: string) => change(() => {
  const { action } = ghostsOf(timelineGhosts(active().exercises, { kind: "set", key, index }, context)).get(id)!;
  if (action.do !== "take") throw new Error(action.do);
  setExercises(action.exercises);
});
const done = (key: string, ...sets: number[]) => sets.forEach((index) => toggleDone(key, index, NOW));

beforeAll(() => {
  vi.stubGlobal("window", globalThis);
});

beforeEach(() => {
  dock = null;
  discardWorkout();
  startWorkout(NOW);
  active().exercises = [exercise("squat", 8, 9, 10), exercise("row", 12, 13)];
});

describe("The set dock stays on its set", () => {
  it("as it is moved under another set, and as that is undone (#538)", () => {
    tap("squat", 0);
    const undo = ghost("squat", 0, "drop:1");
    expect(look()).toBe("squat 2: drop");
    expect(undo()).toBe("squat 1: 8");
  });

  it("as it is moved first and becomes a warm-up, and as that is undone", () => {
    tap("squat", 2);
    const undo = ghost("squat", 2, "warmup-first");
    expect(look()).toBe("squat 1: 10");
    expect(undo()).toBe("squat 3: 10");
  });

  it("as it is dragged to another exercise and becomes a warm-up there", () => {
    insertSet("row", 0, { ...emptySet("warmup"), reps: 15 });
    tap("squat", 0);
    const verdict = moveSet(active().exercises, { key: "squat", index: 0 }, { key: "row", at: 0 }, context);
    if (!verdict.ok) throw new Error(verdict.reason);
    setExercises(verdict.exercises);
    expect(look()).toBe("row 1: 8");
  });

  it("as a set above it is deleted or added, and as that is undone", () => {
    tap("squat", 2);
    const undelete = change(() => removeSet("squat", 1));
    expect(look()).toBe("squat 2: 10");
    expect(undelete()).toBe("squat 3: 10");
    const uncopy = change(() => duplicateSet("squat", 0));
    expect(look()).toBe("squat 4: 10");
    expect(uncopy()).toBe("squat 3: 10");
  });

  it("as the sets above it are deleted until it is the set to do, and one is put back ahead of it", () => {
    done("squat", 0);
    tap("squat", 2);
    const undo = change(() => removeSet("squat", 1));
    expect(look()).toBe("squat 2: 10");
    expect(undo()).toBe("squat 3: 10");
  });

  it("as its exercise is moved", () => {
    tap("row", 1);
    const verdict = moveExercise(active().exercises, { key: "row", whole: false, at: 0 }, context);
    if (!verdict.ok) throw new Error(verdict.reason);
    setExercises(verdict.exercises);
    expect(look()).toBe("row 2: 13");
  });

  it("at its place when its exercise is swapped for another, and on its set once that is undone", () => {
    tap("row", 1);
    const undo = change(() => { active().exercises = [active().exercises[0], { ...exercise("row", 20, 21), exerciseId: "pulldown" }]; });
    expect(look()).toBe("row 2: 21");
    expect(undo()).toBe("row 2: 13");
  });

  it("wherever it was tapped to after the change that is undone", () => {
    tap("squat", 0);
    const undo = change(() => removeSet("squat", 0));
    tap("row", 1);
    expect(undo()).toBe("row 2: 13");
  });
});

describe("The set dock on the set to do", () => {
  beforeEach(() => tap("squat", 0));

  it("goes to a warm-up put in ahead of it, and back once that is undone", () => {
    const undo = change(() => insertSet("squat", 0, { ...emptySet("warmup"), reps: 15 }));
    expect(look()).toBe("squat 1: 15");
    expect(undo()).toBe("squat 1: 8");
  });

  it("goes to a later set made the first warm-up, and back once that is undone", () => {
    const undo = ghost("squat", 2, "warmup-first");
    expect(look()).toBe("squat 1: 10");
    expect(undo()).toBe("squat 1: 8");
  });

  it("goes to an exercise moved ahead of its own, and back once that is undone", () => {
    const undo = change(() => { active().exercises = [active().exercises[1], active().exercises[0]]; });
    expect(look()).toBe("row 1: 12");
    expect(undo()).toBe("squat 1: 8");
  });

  it("goes on once it is logged, exercise by exercise, and hides after the workout's last set", () => {
    done("squat", 0);
    expect(look()).toBe("squat 2: 9");
    done("squat", 1, 2);
    expect(look()).toBe("row 1: 12");
    done("row", 0, 1);
    expect(look()).toBe("hidden");
  });

  it("goes back to a set before it that is unticked", () => {
    done("squat", 0);
    look();
    toggleDone("squat", 0);
    expect(look()).toBe("squat 1: 8");
  });

  it("stays where it went on to when a change before the log is undone", () => {
    const undo = change(() => removeSet("squat", 0));
    done("squat", 0);
    expect(look()).toBe("squat 2: 10");
    expect(undo()).toBe("squat 3: 10");
  });
});

describe("The set dock's set deleted", () => {
  it("sends it to the set to do, and back once that is undone", () => {
    tap("row", 0);
    const undo = change(() => removeSet("row", 0));
    expect(look()).toBe("squat 1: 8");
    expect(undo()).toBe("row 1: 12");
  });

  it("does so with its exercise", () => {
    tap("row", 1);
    const undo = change(() => removeExercise("row"));
    expect(look()).toBe("squat 1: 8");
    expect(undo()).toBe("row 2: 13");
  });

  it("does so when the set to do goes with its exercise", () => {
    tap("squat", 0);
    const undo = change(() => removeExercise("squat"));
    expect(look()).toBe("row 1: 12");
    expect(undo()).toBe("squat 1: 8");
  });

  it("does so when it was its exercise's only set, the ones before it done", () => {
    active().exercises = [exercise("squat", 8), exercise("row", 12), exercise("curl", 15)];
    done("squat", 0);
    tap("row", 0);
    const undo = change(() => removeSet("row", 0));
    expect(look()).toBe("curl 1: 15");
    expect(undo()).toBe("row 1: 12");
  });

  it("hides it when nothing is left to do", () => {
    done("squat", 0, 1, 2);
    done("row", 0);
    tap("row", 1);
    removeSet("row", 1);
    expect(look()).toBe("hidden");
  });
});

describe("Sets put back in their old order by hand, not by an Undo", () => {
  beforeEach(() => tap("squat", 0));

  it("leave the dock on a warm-up it went to, once the exercise behind joins as a superset", () => {
    active().exercises[1].sets[0].type = "warmup";
    const held = (key: string, id: string) => {
      const { action } = ghostsOf(timelineGhosts(active().exercises, { kind: "exercise", key }, context)).get(id)!;
      if (action.do === "take") setExercises(action.exercises);
      else if (action.do === "superset") toggleSuperset(action.key);
      else throw new Error(action.do);
    };
    change(() => held("squat", "gap:1"));
    expect(look()).toBe("row 1: 12");
    change(() => held("row", "join:0"));
    expect(look()).toBe("row 1: 12");
  });

  it("don't keep the dock from a copy that was deleted and is brought back", () => {
    change(() => duplicateSet("squat", 1));
    setValue("squat", 2, "reps", 20);
    tap("squat", 2);
    const undo = change(() => removeSet("squat", 2));
    expect(look()).toBe("squat 1: 8");
    expect(undo()).toBe("squat 3: 20");
  });

  it("nor from an exercise added, removed and brought back", () => {
    change(() => active().exercises.push(exercise("curl", 15)));
    tap("curl", 0);
    const undo = change(() => removeExercise("curl"));
    expect(look()).toBe("squat 1: 8");
    expect(undo()).toBe("curl 1: 15");
  });
});

it("The set dock stays on its set as its exercise joins a superset, and as that is undone", () => {
  done("squat", 0);
  tap("row", 0);
  const undo = change(() => toggleSuperset("row"));
  expect(look()).toBe("row 1: 12");
  expect(undo()).toBe("row 1: 12");
});

it("The set dock stays on a drop set that is made a working set as the set above it goes", () => {
  setSetType("squat", 1, "drop");
  setValue("squat", 1, "reps", 7);
  done("squat", 1);
  tap("squat", 1);
  const { keep, next } = swapExercise(active().exercises[0], "press", "press");
  setExercises([keep!, next, active().exercises[1]]);
  expect(look()).toBe("squat 1: 7");
  expect(active().exercises[0].sets.map((each) => each.type)).toEqual(["working"]);
});
