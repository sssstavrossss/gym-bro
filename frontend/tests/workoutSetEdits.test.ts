import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Changes to a live workout's sets on the real store (state/workout.ts), as the timeline's ghosts make them.
vi.mock("../src/device/restCue", () => ({ prepareRestCue: () => {}, restEndCue: () => {}, scheduleRestEnd: () => {}, cancelRestEnd: () => {} }));

import type { PreviousSets } from "../src/api";
import type { ExerciseItem } from "../src/lib/exercises";
import { exercises } from "../src/state/exercises";
import { onDockFlush } from "../src/state/setDock";
import { addSet, discardWorkout, duplicateSet, hintsFor, insertSet, pickValue, removeSet, setExercises, setSetType, setValue, startWorkout, toggleDone, unpickValue, workout, type PickLog } from "../src/state/workout";
import { emptySet, type DraftSet } from "../src/lib/workout";

const set = (kg: number | null, reps: number | null, type: DraftSet["type"] = "working", doneAt: string | null = null): DraftSet => ({ ...emptySet(type), kg, reps, doneAt });
const row = () => workout.active!.exercises[0];

beforeAll(() => {
  vi.stubGlobal("window", globalThis);
});

beforeEach(() => {
  discardWorkout();
  startWorkout(new Date("2026-12-20T18:00:00Z"));
});

describe("the grey numbers after a lighter workout (#594)", () => {
  it("are all from the workout the next weight is judged from, reps in reserve too", () => {
    exercises.items = [{ id: "bench", name: "Bench", category: "strength", equipment: "barbell", measure: "weight_reps", mechanic: "compound" }] as unknown as ExerciseItem[];
    const saved = (reps: number, rir: number) => [{ ...set(80, reps), rir }];
    workout.previous = { bench: { workoutId: "w2", date: "2026-12-18", sets: saved(4, 4), normal: [{ workoutId: "w1", date: "2026-12-14", sets: saved(10, 2) }] } as unknown as PreviousSets };
    workout.active!.exercises = [{ key: "bench", exerciseId: "bench", sets: [set(null, null)] }];
    expect(hintsFor(row(), 0)).toMatchObject({ kg: 82.5, reps: 8, rir: 2 });
    // Another lighter one since is the same.
    workout.previous = { bench: { ...workout.previous.bench!, sets: saved(5, 3) as PreviousSets["sets"] } };
    expect(hintsFor(row(), 0)).toMatchObject({ kg: 82.5, reps: 8, rir: 2 });
  });
});

describe("a set made a drop set (#413)", () => {
  it("loses the numbers it carried from the working set, so it shows the drop set's hints", () => {
    // 80 kg picked on set 1 carried on to set 2.
    workout.active!.exercises = [{ key: "row", exerciseId: "row", sets: [set(80, 8), set(80, 8)] }];
    setSetType("row", 1, "drop");
    expect(row().sets[1]).toMatchObject({ type: "drop", kg: null, reps: null });
    expect(hintsFor(row(), 1)).toMatchObject({ kg: 65, reps: 8, rir: 0 });
  });

  it("keeps what was done: a set ticked off keeps its numbers", () => {
    workout.active!.exercises = [{ key: "row", exerciseId: "row", sets: [set(80, 8, "working", "2026-12-20T18:01:00Z"), set(70, 6, "working", "2026-12-20T18:02:00Z")] }];
    setSetType("row", 1, "drop");
    expect(row().sets[1]).toMatchObject({ type: "drop", kg: 70, reps: 6 });
  });
});

describe("a warm-up made a working set (#416)", () => {
  it("goes after the last warm-up, so no working set sits between them", () => {
    workout.active!.exercises = [{ key: "bench", exerciseId: "bench", sets: [set(40, 10, "warmup"), set(60, 8, "warmup"), set(80, 8)] }];
    setSetType("bench", 0, "working");
    expect(row().sets.map((each) => `${each.type} ${each.kg}`)).toEqual(["warmup 60", "working 40", "working 80"]);
  });

  it("stays where it is once done, and when the set after the warm-ups is done", () => {
    const done = "2026-12-20T18:01:00Z";
    workout.active!.exercises = [{ key: "bench", exerciseId: "bench", sets: [set(40, 10, "warmup", done), set(60, 8, "warmup"), set(80, 8)] }];
    setSetType("bench", 0, "working");
    expect(row().sets.map((each) => `${each.type} ${each.kg}`)).toEqual(["working 40", "warmup 60", "working 80"]);
    workout.active!.exercises = [{ key: "bench", exerciseId: "bench", sets: [set(40, 10, "warmup"), set(60, 8, "warmup"), set(80, 8, "working", done)] }];
    setSetType("bench", 0, "working");
    expect(row().sets.map((each) => `${each.type} ${each.kg}`)).toEqual(["working 40", "warmup 60", "working 80"]);
  });
});

describe("a set deleted with its drop sets (#413)", () => {
  const withDrop = () => [{ key: "row", exerciseId: "row", sets: [set(80, 8), set(64, 8, "drop"), set(48, 8, "drop"), set(80, 8)] }];

  it("takes a working set's drop sets with it, so none is left with nothing to drop from", () => {
    workout.active!.exercises = withDrop();
    expect(removeSet("row", 0)).toBe(3);
    expect(row().sets).toEqual([set(80, 8)]);
  });

  it("takes a drop set alone", () => {
    workout.active!.exercises = withDrop();
    expect(removeSet("row", 2)).toBe(1);
    expect(row().sets).toEqual([set(80, 8), set(64, 8, "drop"), set(80, 8)]);
  });

  it("takes the drop sets of a drop set with nothing to drop from, as a working set's (#448)", () => {
    workout.active!.exercises = [{ key: "row", exerciseId: "row", sets: [set(40, 10, "warmup"), set(64, 8, "drop"), set(48, 8, "drop"), set(80, 8)] }];
    expect(removeSet("row", 1)).toBe(2);
    expect(row().sets).toEqual([set(40, 10, "warmup"), set(80, 8)]);
  });
});

describe("a pick taken back (#519)", () => {
  const reps = () => row().sets.map((each) => each.reps);
  let log: PickLog;
  function start(...sets: DraftSet[]) {
    workout.active!.exercises = [{ key: "row", exerciseId: "row", sets }];
    log = new Map();
  }
  const pick = (value: number, shown: number | null) => pickValue("row", 0, "reps", value, shown, log);
  const takeBack = () => unpickValue("row", 0, "reps", log);

  it("leaves no number where there was none, on the later sets it was carried on to as well", () => {
    start(set(80, null), set(80, null), set(80, null));
    pick(8, null);
    pick(9, 8);
    expect(reps()).toEqual([9, 9, 9]);
    takeBack();
    expect(reps()).toEqual([null, null, null]);
  });

  it("gives each later set its own number back, and leaves the ones it never reached", () => {
    start(set(80, null), set(80, 10), set(80, null), set(80, 6));
    // The set showed 10, its hint.
    pick(12, 10);
    expect(reps()).toEqual([12, 12, 12, 6]);
    takeBack();
    expect(reps()).toEqual([null, 10, null, 6]);
  });

  it("does nothing where nothing was picked", () => {
    start(set(80, 8), set(80, 9));
    takeBack();
    expect(reps()).toEqual([8, 9]);
  });

  it("finds each set again after one of them went", () => {
    start(set(80, null), set(80, 10), set(80, null));
    pick(12, 10);
    removeSet("row", 1);
    takeBack();
    expect(reps()).toEqual([null, null]);
  });

  it("finds a later set again after it was ticked and unticked, before the pick or since", () => {
    start(set(80, 8), set(80, 8), set(80, 8));
    toggleDone("row", 1);
    toggleDone("row", 1);
    pick(10, 8);
    toggleDone("row", 2);
    toggleDone("row", 2);
    expect(reps()).toEqual([10, 10, 10]);
    takeBack();
    expect(reps()).toEqual([8, 8, 8]);
  });

  it("leaves a later set that was logged with the number, one changed since, and one added since", () => {
    start(set(80, 8), set(80, 8), set(80, 8));
    pick(10, 8);
    toggleDone("row", 1);
    setValue("row", 2, "reps", 11);
    insertSet("row", 3, set(80, 10));
    takeBack();
    expect(reps()).toEqual([8, 10, 11, 10]);
  });

  it("gives a later set its own number back after a pick went past it while it was done", () => {
    start(set(80, 8), set(80, 8), set(80, 8));
    pick(10, 8);
    toggleDone("row", 1);
    pick(12, 10);
    toggleDone("row", 1);
    pick(14, 12);
    expect(reps()).toEqual([14, 10, 12]);
    takeBack();
    expect(reps()).toEqual([8, 8, 8]);
  });

  it("gives the later sets their numbers back when something else changed its own set since", () => {
    start(set(80, 8), set(80, 8), set(80, 8));
    pick(10, 8);
    setValue("row", 0, "reps", 5);
    takeBack();
    expect(reps()).toEqual([8, 8, 8]);
  });

  it("gives a later set the number it was changed to in between", () => {
    start(set(80, 8), set(80, 8));
    pick(10, 8);
    setValue("row", 1, "reps", 11);
    pick(11, 10);
    pick(12, 11);
    expect(reps()).toEqual([12, 12]);
    takeBack();
    expect(reps()).toEqual([8, 11]);
  });

  it("changes only its own set once that is done", () => {
    start(set(80, 8, "working", "2026-12-20T18:01:00Z"), set(80, 9));
    pick(9, 8);
    takeBack();
    expect(reps()).toEqual([8, 9]);
  });
});

describe("a number still waiting on the dock when sets change places", () => {
  const weights = () => row().sets.map((each) => each.kg);

  /** The dock is on the second of three sets, with 82.5 typed and not saved yet. */
  function typing() {
    workout.active!.exercises = [{ key: "row", exerciseId: "row", sets: [set(60, 8, "warmup"), set(80, 8), set(90, 8)] }];
    let waiting = true;
    onDockFlush(() => {
      if (waiting) pickValue("row", 1, "kg", 82.5, null);
      waiting = false;
    });
  }
  afterEach(() => onDockFlush(null));

  it("goes with its set when that is deleted, not to the one that moves up", () => {
    typing();
    removeSet("row", 1);
    expect(weights()).toEqual([60, 90]);
  });

  it("lands on its own set before others are put in, copied or change kind", () => {
    typing();
    addSet("row", "warmup");
    expect(weights()).toEqual([60, null, 82.5, 90]);
    typing();
    insertSet("row", 0, set(40, 10, "warmup"));
    expect(weights()).toEqual([40, 60, 82.5, 90]);
    typing();
    duplicateSet("row", 1);
    expect(weights()).toEqual([60, 82.5, 82.5, 90]);
    typing();
    setSetType("row", 1, "warmup");
    expect(weights()).toEqual([60, 82.5, 90]);
  });

  it("goes with its set when the timeline puts the sets in a new order (#529)", () => {
    typing();
    const [warmup, second, third] = row().sets;
    setExercises([{ ...row(), sets: [warmup, third, second] }]);
    expect(weights()).toEqual([60, 90, 82.5]);
  });
});
