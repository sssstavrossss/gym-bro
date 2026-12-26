import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Changes to a live workout's sets on the real store (state/workout.ts), as the timeline's ghosts make them.
vi.mock("../src/device/restCue", () => ({ prepareRestCue: () => {}, restEndCue: () => {}, scheduleRestEnd: () => {}, cancelRestEnd: () => {} }));

import { onDockFlush } from "../src/state/setDock";
import { addSet, discardWorkout, duplicateSet, hintsFor, insertSet, pickValue, removeSet, setsBefore, setSetType, startWorkout, unpickValue, workout } from "../src/state/workout";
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
  const start = (...sets: DraftSet[]) => {
    workout.active!.exercises = [{ key: "row", exerciseId: "row", sets }];
    return setsBefore(row().sets);
  };

  it("leaves no number where there was none, on the later sets it was carried on to as well", () => {
    const before = start(set(80, null), set(80, null), set(80, null));
    pickValue("row", 0, "reps", 8, null);
    pickValue("row", 0, "reps", 9, 8);
    expect(reps()).toEqual([9, 9, 9]);
    unpickValue("row", 0, "reps", before);
    expect(reps()).toEqual([null, null, null]);
  });

  it("gives each later set its own number back, and leaves the ones it never reached", () => {
    const before = start(set(80, null), set(80, 10), set(80, null), set(80, 6));
    // The set showed 10, its hint.
    pickValue("row", 0, "reps", 12, 10);
    expect(reps()).toEqual([12, 12, 12, 6]);
    unpickValue("row", 0, "reps", before);
    expect(reps()).toEqual([null, 10, null, 6]);
  });

  it("finds each set again after one of them went", () => {
    const before = start(set(80, null), set(80, 10), set(80, null));
    pickValue("row", 0, "reps", 12, 10);
    removeSet("row", 1);
    unpickValue("row", 0, "reps", before);
    expect(reps()).toEqual([null, null]);
  });

  it("changes only its own set once that is done", () => {
    const before = start(set(80, 8, "working", "2026-12-20T18:01:00Z"), set(80, 9));
    pickValue("row", 0, "reps", 9, 8);
    unpickValue("row", 0, "reps", before);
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
});
