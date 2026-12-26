import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The Undo on a ghost's, a tool's or a move's toast (state/workout.ts `undoTo`), on the real store.
vi.mock("../src/device/restCue", () => ({ prepareRestCue: () => {}, restEndCue: () => {}, scheduleRestEnd: () => {}, cancelRestEnd: () => {} }));

import {
  addSet, beforeChange, discardWorkout, duplicateSet, pickValue, removeExercise, removeSet, setBlockFormat, setExercises, setSetType, setValue, startClock, startWorkout, toggleDone,
  undoTo, unpickValue, workout, type PickLog,
} from "../src/state/workout";
import { ui } from "../src/ui";
import { ghostsOf, timelineGhosts } from "../src/lib/timelineGhosts";
import { emptySet, type DraftExercise, type DraftSet } from "../src/lib/workout";

const T0 = Date.parse("2026-12-20T18:00:00Z");
const at = (seconds: number) => new Date(T0 + seconds * 1000);
const todo = (): DraftSet => ({ ...emptySet(), kg: 100, reps: 5 });
const lift = (key: string, sets: number): DraftExercise => ({ key, exerciseId: key, sets: Array.from({ length: sets }, todo), rest: 120 });
const active = () => workout.active!;
const sets = (key: string) => active().exercises.find((each) => each.key === key)!.sets;
const copy = () => JSON.parse(JSON.stringify(active().exercises)) as DraftExercise[];
const refused = () => expect(ui.toasts.at(-1)).toMatchObject({ text: "Not undone: the workout has changed since.", error: true });

beforeAll(() => {
  vi.stubGlobal("window", globalThis);
});

beforeEach(() => {
  discardWorkout();
  startWorkout(at(0));
  active().exercises = [lift("squat", 3), lift("row", 2)];
  toggleDone("squat", 0, at(0));
});

describe("Undo after a change to the workout", () => {
  it("brings the change back and keeps a set ticked off since", () => {
    const before = beforeChange();
    removeSet("row", 1);
    const undo = undoTo(before);
    toggleDone("squat", 1, at(3));
    undo.run();
    expect(sets("row")).toHaveLength(2);
    expect(sets("squat").map((each) => !!each.doneAt)).toEqual([true, true, false]);
  });

  it("changes nothing, and says so, when sets were added or removed since", () => {
    const before = beforeChange();
    removeSet("row", 1);
    const undo = undoTo(before);
    removeSet("squat", 2);
    undo.run();
    expect([sets("squat").length, sets("row").length]).toEqual([2, 1]);
    refused();
  });

  it("keeps the tick on set 2 after Taken to failure made it like set 3", () => {
    active().exercises = [lift("bench", 3)];
    sets("bench")[2].rir = 0;
    const before = beforeChange();
    setValue("bench", 1, "rir", 0);
    const undo = undoTo(before, [{ key: "bench", index: 1 }]);
    toggleDone("bench", 1, at(5));
    undo.run();
    expect(sets("bench").map((each) => [each.rir, !!each.doneAt])).toEqual([[null, false], [null, true], [0, false]]);
  });

  it("changes nothing, and says so, when a newer change has its own Undo", () => {
    // Taken to failure on set 2, then a ghost's Drop set of set 1 moves set 3 up: equal sets, so only the order tells.
    active().exercises = [lift("bench", 3)];
    sets("bench")[2].rir = 0;
    const before = beforeChange();
    setValue("bench", 1, "rir", 0);
    const undo = undoTo(before, [{ key: "bench", index: 1 }]);
    const next = copy();
    const [drop] = next[0].sets.splice(2, 1);
    next[0].sets.splice(1, 0, { ...drop, type: "drop" });
    undoTo(setExercises(next));
    undo.run();
    expect(sets("bench").map((each) => [each.type, each.rir])).toEqual([["working", null], ["drop", 0], ["working", 0]]);
    refused();
  });

  it("changes nothing, and says so, when a block's clock that a removed exercise handed on was started since", () => {
    active().exercises = [lift("a", 1), { ...lift("b", 1), superset: true }];
    setBlockFormat("a", "amrap");
    const before = beforeChange();
    removeExercise("a");
    const undo = undoTo(before);
    startClock("b", at(5));
    undo.run();
    expect(active().exercises.map((each) => [each.key, each.timed?.startedAt])).toEqual([["b", at(5).toISOString()]]);
    refused();
  });

  it("takes away a set added and keeps a weight picked since on the others", () => {
    active().exercises = [lift("bench", 2)];
    const before = beforeChange();
    addSet("bench");
    const undo = undoTo(before);
    pickValue("bench", 0, "kg", 105, 100);
    undo.run();
    expect(sets("bench").map((each) => each.kg)).toEqual([105, 105]);
  });
});

describe("↺ on the dock once the timeline changed the sets (#531)", () => {
  const kg = () => sets("bench").map((each) => each.kg);
  let picks: PickLog;
  /** Set 1 picked up to 102.5 kg on the dock, which goes on to the later sets. */
  beforeEach(() => {
    active().exercises = [lift("bench", 3)];
    picks = new Map();
    pickValue("bench", 0, "kg", 102.5, 100, picks);
    expect(kg()).toEqual([102.5, 102.5, 102.5]);
  });
  const takeBack = () => unpickValue("bench", 0, "kg", picks);
  /** The timeline's "Drop set of set `under`" with the set at `index` held; the Undo it offers. */
  function dropUnder(index: number, under: number) {
    const context = { nameOf: (id: string) => id, measureOf: () => "weight_reps" as const, restOf: () => "2:00" };
    const drop = ghostsOf(timelineGhosts(active().exercises, { kind: "set", key: "bench", index }, context)).get(`drop:${under}`)!;
    if (drop.action.do !== "take") throw new Error(drop.action.do);
    return undoTo(setExercises(drop.action.exercises));
  }

  it("takes the pick back from every set after a set was copied and the copy undone", () => {
    const before = beforeChange();
    const [copied] = duplicateSet("bench", 0);
    undoTo(before, [{ key: "bench", index: -1, at: copied.at }]).run();
    takeBack();
    expect(kg()).toEqual([100, 100, 100]);
  });

  it("takes it back from a set deleted and brought back too", () => {
    const before = beforeChange();
    removeSet("bench", 2);
    undoTo(before).run();
    takeBack();
    expect(kg()).toEqual([100, 100, 100]);
  });

  it("takes it back from the set a change edited, after its Undo", () => {
    const before = beforeChange();
    const at = setSetType("bench", 0, "warmup");
    undoTo(before, [{ key: "bench", index: 0, at }]).run();
    expect(sets("bench")[0].type).toBe("working");
    takeBack();
    expect(kg()).toEqual([100, 100, 100]);
  });

  it("takes back a number picked between the change and its Undo", () => {
    const before = beforeChange();
    removeSet("bench", 2);
    const undo = undoTo(before);
    pickValue("bench", 0, "kg", 105, 102.5, picks);
    undo.run();
    expect(kg()).toEqual([105, 105, 102.5]);
    takeBack();
    expect(kg()).toEqual([100, 100, 100]);
  });

  it("takes it back from the set below one deleted and brought back, with the same numbers on all", () => {
    const before = beforeChange();
    removeSet("bench", 1);
    const undo = undoTo(before);
    pickValue("bench", 0, "kg", 105, 102.5, picks);
    undo.run();
    expect(kg()).toEqual([105, 102.5, 105]);
    takeBack();
    expect(kg()).toEqual([100, 100, 100]);
  });

  it("takes it back after another set was made a drop set of this one", () => {
    dropUnder(2, 1);
    expect(sets("bench").map((each) => each.type)).toEqual(["working", "drop", "working"]);
    takeBack();
    expect(kg()).toEqual([100, null, 100]);
  });

  it("takes it back from every set once that is undone, with a number picked in between", () => {
    const undo = dropUnder(2, 1);
    pickValue("bench", 0, "kg", 105, 102.5, picks);
    undo.run();
    expect(kg()).toEqual([105, 105, 102.5]);
    takeBack();
    expect(kg()).toEqual([100, 100, 100]);
  });

  /** Drop sets of 80 kg under set 1, one or two, then set 2: what a drop set moved under another set is told apart from. */
  function withDrops(drops: number) {
    const drop = (): DraftSet => ({ ...todo(), type: "drop", kg: 80 });
    active().exercises = [{ ...lift("bench", 0), sets: [todo(), ...Array.from({ length: drops }, drop), todo()] }];
    picks = new Map();
  }

  it("takes back a number picked on a drop set moved under another set, once the move is undone (#538)", () => {
    withDrops(1);
    const undo = dropUnder(1, 2);
    expect(kg()).toEqual([100, 100, 80]);
    pickValue("bench", 2, "kg", 85, 80, picks);
    undo.run();
    expect(kg()).toEqual([100, 85, 100]);
    unpickValue("bench", 1, "kg", picks);
    expect(kg()).toEqual([100, 80, 100]);
  });

  it("takes it back from a moved drop set the pick on another one went on to (#538)", () => {
    withDrops(2);
    const undo = dropUnder(2, 3);
    expect(sets("bench").map((each) => each.type)).toEqual(["working", "drop", "working", "drop"]);
    pickValue("bench", 1, "kg", 85, 80, picks);
    expect(kg()).toEqual([100, 85, 100, 85]);
    undo.run();
    expect(kg()).toEqual([100, 85, 85, 100]);
    unpickValue("bench", 1, "kg", picks);
    expect(kg()).toEqual([100, 80, 80, 100]);
  });

  it("undoes it with a number picked on the new drop set, beside another drop set without numbers", () => {
    active().exercises = [lift("bench", 5)];
    setSetType("bench", 2, "drop");
    const undo = dropUnder(4, 3);
    expect(sets("bench").map((each) => each.type)).toEqual(["working", "working", "drop", "drop", "working"]);
    pickValue("bench", 3, "kg", 80, null);
    undo.run();
    expect(sets("bench").map((each) => [each.type, each.kg])).toEqual([["working", 100], ["working", 100], ["drop", null], ["working", 100], ["working", 100]]);
  });
});
