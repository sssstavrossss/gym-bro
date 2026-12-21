import { describe, expect, it } from "vitest";
import { timelineRows } from "../src/lib/timeline";
import { emptySet, type DraftExercise, type DraftSet } from "../src/lib/workout";
import { carriedSpot, dropKg, foldedHead, nearestSpot, opensFor, runRows, spotsInside, seeHint, toolMark, toolSpots, type ToolContext, type ToolId } from "../src/lib/workoutTools";

const done = (kg: number, reps: number, type: DraftSet["type"] = "working"): DraftSet => ({ ...emptySet(type), kg, reps, doneAt: "2026-11-28T18:00:00Z" });
const todo = (kg: number | null = null, reps: number | null = null, type: DraftSet["type"] = "working"): DraftSet => ({ ...emptySet(type), kg, reps });
const ex = (key: string, sets: DraftSet[], more: Partial<DraftExercise> = {}): DraftExercise => ({ key, exerciseId: key, sets, ...more });

const context: ToolContext = {
  nameOf: (id) => ({ bench: "Barbell Bench Press - Medium Grip", row: "Bent Over Barbell Row", plank: "Plank", pull: "Pullups" })[id] ?? id,
  measureOf: (id) => (id === "plank" ? "time" : id === "pull" ? "reps" : "weight_reps"),
  restOf: () => 90,
};
const rowsOf = (exercises: DraftExercise[]) => timelineRows({ exercises, live: true, started: true, resting: false, isOpen: () => true });
const spots = (id: ToolId, exercises: DraftExercise[]) => toolSpots(id, rowsOf(exercises), exercises, context);
const mark = (id: ToolId, exercises: DraftExercise[], key: string) => toolMark(id, rowsOf(exercises).find((row) => row.key === key)!, exercises, context);

describe("a set dragged in", () => {
  it("goes after a set, under its rest, as a copy of it, never between sets already done", () => {
    const bench = ex("bench", [done(80, 6), done(80, 6), todo(80, 6)]);
    const found = spots("set", [bench]);
    // Not after set 1: set 2 is done too.
    expect(found.map((spot) => `${spot.row}:${spot.edge}`)).toEqual(["pause:bench:1:bottom", "set:bench:2:bottom"]);
    expect(found[0]).toMatchObject({ lane: 1, note: "Add a set after Set 2 of Barbell Bench Press", shadow: { kg: 80, reps: 6 } });
    expect(found[0].action).toMatchObject({ type: "insert", exercise: "bench", at: 2, set: { type: "working", kg: 80, reps: 6, doneAt: null } });
  });

  it("doesn't go inside a set and its drop sets, and a drop set's copy is the set it drops from", () => {
    const bench = ex("bench", [todo(80, 8), todo(64, 8, "drop"), todo(80, 8)]);
    const found = spots("set", [bench]);
    expect(found.map((spot) => spot.row)).toEqual(["pause:bench:1", "set:bench:2"]);
    expect(found[0].action).toMatchObject({ at: 2, set: { type: "working", kg: 80 } });
  });

  it("adds one more warm-up after the last of them", () => {
    const bench = ex("bench", [todo(40, 8, "warmup"), todo(60, 5, "warmup"), todo(80, 8)]);
    expect(spots("set", [bench])[0]).toMatchObject({ row: "pause:bench:1", shadow: { icon: "flame" }, action: { at: 2, set: { type: "warmup", kg: 60 } } });
  });

  it("goes by each exercise's + in a superset, where its sets go in rounds", () => {
    const a = ex("bench", [todo(80, 8)]);
    const b = ex("row", [todo(60, 10)], { superset: true });
    const found = spots("set", [a, b]);
    expect(found.map((spot) => `${spot.row}:${spot.edge}:${spot.lane}`)).toEqual(["addset:bench:top:1", "addset:row:top:2"]);
    expect(found[1].action).toMatchObject({ exercise: "row", at: 1, set: { kg: 60, reps: 10 } });
  });

  it("adds a working set by an exercise's + in a superset, like its last set that isn't a warm-up (#444)", () => {
    const a = ex("bench", [todo(80, 8), todo(80, 8)]);
    const add = (sets: DraftSet[]) => spots("set", [a, ex("row", sets, { superset: true })]).find((spot) => spot.row === "addset:row")!.action;
    // Row ends in a warm-up: the set it adds is like its last working set, not another warm-up.
    expect(add([todo(60, 10), todo(60, 10), todo(40, 10, "warmup")])).toMatchObject({ at: 3, set: { type: "working", kg: 60, reps: 10 } });
    // A drop set with nothing to drop from (after a warm-up) is copied as a working set, not the warm-up before it.
    expect(add([todo(60, 10), todo(40, 10, "warmup"), todo(48, 10, "drop")])).toMatchObject({ at: 3, set: { type: "working", kg: 48, reps: 10 } });
    // Warm-ups only: an empty working set.
    expect(add([todo(40, 10, "warmup")])).toMatchObject({ at: 1, set: { type: "working", kg: null, reps: null } });
  });

  it("leaves a block on a clock alone", () => {
    expect(spots("set", [ex("bench", [todo(), todo()], { timed: { format: "emom", minutes: 10 } as never })])).toEqual([]);
  });
});

describe("a drop set dragged in", () => {
  it("goes after a working set with a weight, at about 80%", () => {
    const bench = ex("bench", [todo(40, 8, "warmup"), todo(80, 8)]);
    const found = spots("drop", [bench]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ row: "set:bench:1", note: "Drop set after 80 kg × 8", shadow: { kg: 65, reps: 8, tag: "Drop set" } });
    expect(found[0].action).toMatchObject({ at: 2, set: { type: "drop", kg: 65, reps: 8 } });
    expect(dropKg(100)).toBe(80);
    expect(dropKg(null)).toBeNull();
  });

  it("not on something without a weight", () => {
    expect(spots("drop", [ex("pull", [todo(null, 8)])])).toEqual([]);
  });
});

describe("warm-ups dragged in", () => {
  it("go under the heading of an exercise with a weight that hasn't started", () => {
    const found = spots("warmup", [ex("bench", [done(80, 8), todo(80, 8)]), ex("row", [todo(60, 10)]), ex("pull", [todo()]), ex("plank", [todo()])]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ row: "ex:row", edge: "bottom", note: "Warm up for Bent Over Barbell Row", shadow: { tag: "up to 60 kg" }, action: { type: "warmup", exercise: "row" } });
  });

  it("add one more after the warm-ups already there, done or not, until a working set is done", () => {
    const bench = ex("bench", [done(40, 8, "warmup"), todo(60, 5, "warmup"), todo(80, 8)]);
    const found = spots("warmup", [bench]);
    expect(found).toHaveLength(1);
    // Under the last warm-up's rest, where the work starts.
    expect(found[0]).toMatchObject({ row: "pause:bench:1", edge: "bottom", note: "One more warm-up for Barbell Bench Press", shadow: { icon: "flame", text: "One more warm-up" }, action: { type: "warmup", exercise: "bench" } });
    expect(spots("warmup", [ex("bench", [todo(40, 8, "warmup"), todo(80, 8)])])).toHaveLength(1);
    expect(spots("warmup", [ex("bench", [done(40, 8, "warmup"), done(80, 8), todo(80, 8)])])).toEqual([]);
  });

  it("with warm-ups, on the heading while the exercise is folded", () => {
    const bench = ex("bench", [todo(40, 8, "warmup"), todo(80, 8)]);
    const rows = timelineRows({ exercises: [bench], live: true, started: true, resting: false, isOpen: () => false });
    expect(toolSpots("warmup", rows, [bench], context)[0]).toMatchObject({ row: "ex:bench", edge: "bottom" });
  });

  it("not in a warm-up part or in a superset", () => {
    expect(spots("warmup", [ex("bench", [todo(80, 8)], { part: "warmup" })])).toEqual([]);
    expect(spots("warmup", [ex("bench", [todo(80, 8)]), ex("row", [todo(60, 8)], { superset: true })])).toEqual([]);
  });
});

describe("an exercise dragged in", () => {
  it("goes before an exercise not started below the ones that are, or at the end, in that exercise's part", () => {
    const bench = ex("bench", [done(80, 8), todo(80, 8)]);
    const row = ex("row", [todo()]);
    const a = ex("pull", [todo()], { part: "cooldown" });
    const found = spots("exercise", [bench, row, a]);
    expect(found.map((spot) => `${spot.row}:${spot.edge}`)).toEqual(["ex:row:top", "ex:pull:top", "add:top"]);
    expect(found[1].action).toEqual({ type: "exercise", before: "pull", part: "cooldown" });
    expect(found[2]).toMatchObject({ note: "Add an exercise at the end", action: { before: null, part: "cooldown" } });
  });

  it("before a superset by its heading, and first into an empty workout", () => {
    const found = spots("exercise", [ex("bench", [todo()]), ex("row", [todo()]), ex("pull", [todo()], { superset: true })]);
    expect(found.map((spot) => spot.row)).toEqual(["ex:bench", "run:row", "add"]);
    expect(spots("exercise", [])).toMatchObject([{ row: "add", note: "Add the first exercise", action: { before: null, part: null } }]);
  });

  it("carried from the picker, names the exercise in the note and the shadow and asks nothing next", () => {
    const found = spots("exercise", [ex("bench", [todo()]), ex("row", [todo()])]);
    const carried = found.map((spot) => carriedSpot(spot, "Incline Bench"));
    expect(carried.map((spot) => spot.note)).toEqual(["Add Incline Bench before Barbell Bench Press", "Add Incline Bench before Bent Over Barbell Row", "Add Incline Bench at the end"]);
    expect(carried[0].shadow).toMatchObject({ kind: "exercise", text: "Incline Bench" });
    expect(carried[0].shadow.tag).toBeUndefined();
    expect(carried[0].action).toEqual(found[0].action);
    expect(carriedSpot(spots("exercise", [])[0], "Squat").note).toBe("Add Squat");
    const set = spots("set", [ex("bench", [todo()])])[0];
    expect(carriedSpot(set, "Squat")).toBe(set);
  });
});

describe("tools that change a row", () => {
  it("to failure: a set that isn't a warm-up, of an exercise with reps in reserve, not already at RIR 0", () => {
    const bench = ex("bench", [todo(40, 8, "warmup"), todo(80, 8), { ...todo(80, 8), rir: 0 }]);
    const list = [bench, ex("plank", [todo()])];
    expect(mark("failure", list, "set:bench:0")).toBeNull();
    expect(mark("failure", list, "set:bench:1")).toEqual({ note: "Take Set 1 of Barbell Bench Press to failure", badge: "RIR 0", action: { type: "failure", exercise: "bench", index: 1 } });
    expect(mark("failure", list, "set:bench:2")).toBeNull();
    expect(mark("failure", list, "set:plank:0")).toBeNull();
    expect(mark("failure", list, "ex:bench")).toBeNull();
  });

  it("to failure: not on a clock, the second exercise of a block included (#414)", () => {
    const block = [ex("bench", [todo(80, 8)], { timed: { format: "emom", minutes: 10 } as never }), ex("row", [todo(60, 8)], { superset: true })];
    expect(mark("failure", block, "set:bench:0")).toBeNull();
    expect(mark("failure", block, "set:row:0")).toBeNull();
  });

  it("superset: an exercise on its own with one before it in the same part, never itself", () => {
    const list = [ex("bench", [todo()]), ex("row", [todo()]), ex("row2", [todo()], { exerciseId: "row" } as never), ex("pull", [todo()], { part: "cooldown" })];
    expect(mark("superset", list, "ex:bench")).toBeNull();
    expect(mark("superset", list, "ex:row")).toMatchObject({ badge: "With Barbell Bench Press", note: "Superset Bent Over Barbell Row with Barbell Bench Press" });
    expect(mark("superset", list, "ex:row2")).toBeNull();
    expect(mark("superset", list, "ex:pull")).toBeNull();
    const joined = [ex("bench", [todo()]), ex("row", [todo()], { superset: true })];
    expect(mark("superset", joined, "ex:row")).toBeNull();
  });

  it("rest: any exercise not on a clock, showing its rest", () => {
    expect(mark("rest", [ex("bench", [todo()])], "ex:bench")).toMatchObject({ badge: "Rest 1:30 ›", action: { type: "rest", exercise: "bench" } });
    expect(mark("rest", [ex("bench", [todo()], { timed: { format: "amrap", minutes: 10 } as never })], "ex:bench")).toBeNull();
  });
});

describe("picking the spot and the hint", () => {
  it("picks the spot whose shadow would sit nearest the tool", () => {
    expect(nearestSpot([{ y: 100 }, { y: 200 }, { y: 300 }], 240, 44)).toEqual({ y: 200 });
    expect(nearestSpot([], 240, 44)).toBeNull();
  });

  it("shows the hint for the first three workouts, counting each once", () => {
    let seen = null as ReturnType<typeof seeHint>["seen"] | null;
    const shows: boolean[] = [];
    for (const id of ["w1", "w1", "w2", "w3", "w4"]) {
      const next = seeHint(seen, id);
      seen = next.seen;
      shows.push(next.show);
    }
    expect(shows).toEqual([true, true, true, true, false]);
    expect(seen).toEqual({ count: 4, last: "w4" });
  });
});

describe("a folded exercise a tool waits on", () => {
  const folded = (exercises: DraftExercise[], shut: string) =>
    timelineRows({ exercises, live: true, started: true, resting: false, isOpen: (head) => head !== shut });
  const opens = (id: ToolId, exercises: DraftExercise[], head: string) => opensFor(id, head, rowsOf(exercises), exercises, context);

  it("opens for a set, a drop set or failure that would go inside it", () => {
    const list = [ex("bench", [done(80, 8), todo(80, 8)]), ex("row", [todo(60, 10), todo(60, 10)])];
    expect(opens("set", list, "row")).toBe(true);
    expect(opens("drop", list, "row")).toBe(true);
    expect(opens("failure", list, "row")).toBe(true);
  });

  it("not for a tool that goes by a heading, nor where the tool fits nowhere inside", () => {
    const list = [ex("bench", [todo(80, 8)]), ex("row", [todo(60, 10)])];
    for (const id of ["exercise", "warmup", "superset", "rest"] as ToolId[]) expect(opens(id, list, "row")).toBe(false);
    expect(opens("drop", [ex("pull", [todo(null, 8)])], "pull")).toBe(false);
    expect(opens("set", [ex("plank", [todo(), todo()], { timed: { format: "emom", minutes: 10 } as never })], "plank")).toBe(false);
  });

  it("once it opens, aims only inside it: a set goes among its sets, not after the exercise above", () => {
    const list = [ex("bench", [done(80, 8), todo(80, 8)]), ex("row", [todo(60, 10), todo(60, 10)]), ex("pull", [todo()])];
    const rows = rowsOf(list);
    expect(runRows("row", rows).map((row) => row.key)).toEqual(["ex:row", "set:row:0", "pause:row:0", "set:row:1", "addset:row", "merge:row"]);
    const found = spotsInside(toolSpots("set", rows, list, context), "row", rows);
    expect(found.map((spot) => spot.row)).toEqual(["pause:row:0", "set:row:1"]);
    expect(spots("set", list).map((spot) => spot.row)).toContain("set:bench:1");
  });

  it("knows a folded heading, an exercise's or a superset's, from an open one", () => {
    const list = [ex("bench", [todo(80, 8)]), ex("row", [todo(60, 10)]), ex("pull", [todo()], { superset: true })];
    const rows = folded(list, "row");
    expect(foldedHead(rows.find((row) => row.key === "run:row")!, rows)).toBe("row");
    expect(foldedHead(rows.find((row) => row.key === "ex:pull")!, rows)).toBe("row");
    expect(foldedHead(rows.find((row) => row.key === "ex:bench")!, rows)).toBeNull();
    expect(foldedHead(rows.find((row) => row.type === "set")!, rows)).toBeNull();
  });
});
