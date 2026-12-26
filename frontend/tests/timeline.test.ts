import { describe, expect, it } from "vitest";
import { carryOn, fieldParts, nextSet, pastRests, roundOrder, setCells, timelineEdges, timelineRows, type SetCell, type TimelineInput } from "../src/lib/timeline";
import { emptySet, type DraftExercise, type DraftSet } from "../src/lib/workout";

const done = (kg: number, reps: number, type: DraftSet["type"] = "working"): DraftSet => ({ ...emptySet(type), kg, reps, doneAt: "2026-11-28T18:00:00Z" });
const todo = (kg: number | null = null, reps: number | null = null, type: DraftSet["type"] = "working"): DraftSet => ({ ...emptySet(type), kg, reps });
const ex = (key: string, sets: DraftSet[], more: Partial<DraftExercise> = {}): DraftExercise => ({ key, exerciseId: key, sets, ...more });

const input = (exercises: DraftExercise[], more: Partial<TimelineInput> = {}): TimelineInput => ({
  exercises, live: true, started: true, resting: false, isOpen: (_head, current) => current, ...more,
});
const keys = (exercises: DraftExercise[], more: Partial<TimelineInput> = {}) => timelineRows(input(exercises, more)).map((row) => row.key);

describe("the set to do", () => {
  it("goes round a superset one set of each at a time", () => {
    const a = ex("a", [todo(), todo()]);
    const b = ex("b", [todo(), todo(), todo()], { superset: true });
    expect(roundOrder([a, b]).map(({ exercise, index }) => `${exercise.key}${index}`)).toEqual(["a0", "b0", "a1", "b1", "b2"]);
  });

  it("puts a superset's warm-ups before its first round, and a drop set straight after its set", () => {
    const a = ex("a", [todo(40, 10, "warmup"), todo(80, 8), todo(80, 8), todo(64, 8, "drop")]);
    const b = ex("b", [todo(60, 10), todo(60, 10)], { superset: true });
    expect(roundOrder([a, b]).map(({ exercise, index, round }) => `${exercise.key}${index}@${round}`)).toEqual(["a0@0", "a1@1", "b0@1", "a2@2", "a3@2", "b1@2"]);
    // The warm-up comes first, so it's the set to do.
    expect(nextSet([a, b])).toEqual({ key: "a", index: 0 });
  });

  it("is the first not ticked off, in the order sets are done", () => {
    const squat = ex("squat", [done(100, 5), done(100, 5)]);
    const curl = ex("curl", [done(14, 10), todo()]);
    const push = ex("push", [todo(), todo()], { superset: true });
    expect(nextSet([squat, curl, push])).toEqual({ key: "push", index: 0 });
    expect(nextSet([squat])).toBeNull();
  });
});

describe("the timeline's rows", () => {
  it("open the exercise with the set to do, and fold the others to their heading", () => {
    const squat = ex("squat", [done(100, 5), done(100, 5)]);
    const bench = ex("bench", [done(80, 6), todo(), todo()]);
    const row = ex("row", [todo()]);
    expect(keys([squat, bench, row])).toEqual([
      "start", "ex:squat", "merge:squat", "ex:bench", "set:bench:0", "pause:bench:0", "set:bench:1", "pause:bench:1", "set:bench:2",
      "addset:bench", "merge:bench", "ex:row", "merge:row", "add",
    ]);
    const rows = timelineRows(input([squat, bench, row]));
    const state = (key: string) => rows.find((each) => each.key === key)?.state;
    expect([state("ex:squat"), state("ex:bench"), state("ex:row")]).toEqual(["done", "now", "next"]);
    expect([state("set:bench:0"), state("set:bench:1"), state("set:bench:2")]).toEqual(["done", "now", "next"]);
  });

  it("show a past workout open, with no set to do", () => {
    const rows = timelineRows(input([ex("a", [done(60, 5), todo()])], { live: false, isOpen: () => true }));
    expect(rows.map((row) => row.key)).toEqual(["start", "ex:a", "set:a:0", "set:a:1", "merge:a", "add"]);
    expect(rows.some((row) => row.state === "now")).toBe(false);
  });

  it("show a workout only to look at with no + at its end", () => {
    const rows = timelineRows(input([ex("a", [done(60, 5)])], { live: false, isOpen: () => true, still: true }));
    expect(rows.map((row) => row.key)).toEqual(["start", "ex:a", "set:a:0", "merge:a"]);
  });

  it("branch each exercise off the main line, with its own + until it's done, and merge it back", () => {
    const squat = ex("squat", [done(100, 5)]);
    const bench = ex("bench", [done(80, 6), todo()]);
    const rows = timelineRows(input([squat, bench], { isOpen: () => true }));
    const row = (key: string) => rows.find((each) => each.key === key);
    expect([row("ex:bench")?.lane, row("set:bench:1")?.lane, row("addset:bench")?.lane, row("merge:bench")?.lane]).toEqual([1, 1, 1, 0]);
    expect(row("addset:bench")).toMatchObject({ type: "addset", exercise: "bench" });
    // Done: it just merges, with no + of its own.
    expect(row("addset:squat")).toBeUndefined();
    expect([row("merge:squat")?.state, row("merge:bench")?.state]).toEqual(["done", "next"]);
    // Folded, or a past workout: no + either.
    expect(keys([bench], { isOpen: () => false })).toEqual(["start", "ex:bench", "merge:bench", "add"]);
    expect(keys([bench], { live: false, isOpen: () => true })).not.toContain("addset:bench");
  });

  it("put a superset of two on two lanes, its sets in rounds, merging after", () => {
    const a = ex("a", [done(14, 10), todo()]);
    const b = ex("b", [done(30, 12), todo()], { superset: true });
    const rows = timelineRows(input([a, b]));
    expect(rows.map((row) => row.key)).toEqual([
      "start", "run:a", "ex:a", "ex:b", "set:a:0", "set:b:0", "pause:b:0", "set:a:1", "set:b:1", "addset:a", "addset:b", "knot:a", "merge:a", "add",
    ]);
    const lane = (key: string) => rows.find((row) => row.key === key)?.lane;
    expect([lane("ex:a"), lane("ex:b"), lane("set:a:1"), lane("set:b:1"), lane("pause:b:0"), lane("addset:b"), lane("knot:a"), lane("merge:a")])
      .toEqual([1, 2, 1, 2, 1, 2, 1, 0]);
    // Its rows sit further in, past the second branch.
    expect(rows.filter((row) => row.wide).map((row) => row.key)).toEqual([
      "ex:a", "ex:b", "set:a:0", "set:b:0", "pause:b:0", "set:a:1", "set:b:1", "addset:a", "addset:b", "knot:a",
    ]);
    const letters = rows.flatMap((row) => (row.type === "exercise" ? [row.letter] : []));
    expect(letters).toEqual(["A", "B"]);
  });

  it("keep a circuit of three on one branch, lettered", () => {
    const run = [ex("a", [todo()]), ex("b", [todo()], { superset: true }), ex("c", [todo()], { superset: true })];
    const rows = timelineRows(input(run));
    expect(rows.filter((row) => row.type === "exercise" || row.type === "set").every((row) => row.lane === 1)).toBe(true);
    expect(rows.some((row) => row.type === "knot" || row.wide)).toBe(false);
    expect(rows.flatMap((row) => (row.type === "exercise" ? [row.letter] : []))).toEqual(["A", "B", "C"]);
    expect(rows.find((row) => row.type === "run")).toMatchObject({ size: 3, state: "now" });
  });

  it("give one exercise on a clock its heading, branching off it", () => {
    const keysNow = keys([ex("a", [todo()], { timed: { format: "amrap", minutes: 10 } as never })]);
    expect(keysNow).toEqual(["start", "run:a", "ex:a", "set:a:0", "addset:a", "merge:a", "add"]);
  });

  it("put the rest running just before the set it leads to", () => {
    const bench = ex("bench", [done(80, 6), todo()]);
    expect(keys([bench], { resting: true })).toEqual(["start", "ex:bench", "set:bench:0", "rest", "set:bench:1", "addset:bench", "merge:bench", "add"]);
  });

  it("put a rest between sets: how long it was, once both are ticked, else the one planned", () => {
    const at = (time: string): DraftSet => ({ ...done(80, 6), doneAt: `2026-11-28T${time}Z` });
    const bench = ex("bench", [at("18:16:00"), at("18:18:04"), todo(), todo()]);
    const rows = timelineRows(input([bench]));
    const pause = (key: string) => rows.find((row) => row.key === key);
    expect(pause("pause:bench:0")).toMatchObject({ type: "pause", state: "done", seconds: 124 });
    // The set before it ticked but not the one after (a set unticked, with no rest running): on the way to the set to
    // do, its length still to come.
    expect(pause("pause:bench:1")).toMatchObject({ state: "now", seconds: null });
    expect(pause("pause:bench:2")).toMatchObject({ state: "next", seconds: null });
  });

  it("show no time for a rest between sets ticked the other way round", () => {
    const at = (time: string): DraftSet => ({ ...done(80, 6), doneAt: `2026-11-28T${time}Z` });
    // Set 3, ticked at 18:06, made the first: it comes before sets ticked at 18:00 and 18:03.
    const bench = ex("bench", [{ ...at("18:06:00"), type: "warmup" }, at("18:00:00"), at("18:03:00")]);
    const pauses = timelineRows(input([bench], { isOpen: () => true })).filter((row) => row.type === "pause");
    expect(pauses.map((row) => row.type === "pause" && [row.state, row.seconds])).toEqual([["done", null], ["done", 180]]);
  });

  it("put no rest between a set and its drop set", () => {
    const bench = ex("bench", [todo(80, 8), todo(64, 8, "drop"), todo(80, 8)]);
    expect(keys([bench]).filter((key) => key.startsWith("set:") || key.startsWith("pause:"))).toEqual(["set:bench:0", "set:bench:1", "pause:bench:1", "set:bench:2"]);
  });

  it("put no rests in a past workout or on a clock", () => {
    expect(keys([ex("a", [done(60, 5), done(60, 5)])], { live: false, isOpen: () => true }).some((key) => key.startsWith("pause:"))).toBe(false);
    const timed = ex("a", [todo(), todo()], { timed: { format: "emom", minutes: 10 } as never });
    expect(keys([timed]).some((key) => key.startsWith("pause:"))).toBe(false);
  });

  it("keep a rest whose set is folded away under that set's exercise, never alone at the end, and none after the last set", () => {
    const squat = ex("squat", [done(100, 5)]);
    const bench = ex("bench", [todo()]);
    const curl = ex("curl", [todo()]);
    expect(keys([squat, bench, curl], { resting: true, isOpen: () => false })).toEqual(["start", "ex:squat", "merge:squat", "ex:bench", "rest", "merge:bench", "ex:curl", "merge:curl", "add"]);
    expect(timelineRows(input([squat, bench], { resting: true, isOpen: () => false })).find((row) => row.key === "rest")).toMatchObject({ lane: 1 });
    // A superset folded: under both its names, on the first branch.
    const a = ex("a", [todo()]);
    const b = ex("b", [todo()], { superset: true });
    expect(keys([squat, a, b], { resting: true, isOpen: () => false })).toEqual(["start", "ex:squat", "merge:squat", "run:a", "ex:a", "ex:b", "rest", "knot:a", "merge:a", "add"]);
    expect(keys([squat], { resting: true })).not.toContain("rest");
  });

  it("head each part, with no node", () => {
    const rows = timelineRows(input([ex("w", [todo()], { part: "warmup" }), ex("a", [todo()]), ex("c", [todo()], { part: "cooldown" })]));
    const parts = rows.filter((row) => row.type === "part");
    expect(parts.map((row) => row.type === "part" && row.label)).toEqual(["Warm-up", "Workout", "Cool-down"]);
    // Each is a node on the main line, done once a set in it is.
    expect(parts.map((row) => row.lane)).toEqual([0, 0, 0]);
    expect(parts.map((row) => row.state)).toEqual(["next", "next", "next"]);
    const begun = timelineRows(input([ex("w", [done(20, 10)], { part: "warmup" }), ex("a", [todo()])])).filter((row) => row.type === "part");
    expect(begun.map((row) => row.state)).toEqual(["done", "next"]);
  });

  it("say the start is still to come before the workout starts", () => {
    expect(timelineRows(input([], { started: false }))[0]).toMatchObject({ key: "start", state: "next" });
    expect(keys([])).toEqual(["start", "add"]);
  });
});

describe("the rail", () => {
  it("joins each node to the one before, solid up to the set to do and dotted ahead", () => {
    const bench = ex("bench", [done(80, 6), todo(), todo()]);
    const edges = timelineEdges(timelineRows(input([bench])));
    expect(edges.map((edge) => `${edge.from}>${edge.to}:${edge.kind}`)).toEqual([
      "start>ex:bench:done", "ex:bench>set:bench:0:done", "set:bench:0>pause:bench:0:done", "pause:bench:0>set:bench:1:done",
      "set:bench:1>pause:bench:1:next", "pause:bench:1>set:bench:2:next", "set:bench:2>addset:bench:next",
      // The main line runs on past the branch; the branch, still going, keeps its own line and doesn't come back yet.
      "start>merge:bench:next", "merge:bench>add:next",
    ]);
    expect(edges.find((edge) => edge.to === "ex:bench")).toMatchObject({ fromLane: 0, toLane: 1 });
    expect(edges.some((edge) => edge.from === "addset:bench")).toBe(false);
  });

  it("keeps the main line solid down to the exercise under way, dotted on to its merge", () => {
    const bench = ex("bench", [done(80, 6), todo(), todo()]);
    const squat = ex("squat", [todo()]);
    const edges = timelineEdges(timelineRows(input([bench, squat], { isOpen: () => true })));
    expect(edges.find((edge) => edge.to === "merge:bench")).toMatchObject({ from: "start", kind: "next", solidTo: "ex:bench" });
    // The exercise after it hasn't started: its stretch of the main line stays dotted all the way.
    expect(edges.find((edge) => edge.to === "merge:squat")).toMatchObject({ from: "merge:bench", kind: "next" });
    expect(edges.find((edge) => edge.to === "merge:squat")?.solidTo).toBeUndefined();
    // The next exercise up counts as under way before its first set is ticked, as its branch does.
    const fresh = timelineEdges(timelineRows(input([ex("row", [todo()])])));
    expect(fresh.find((edge) => edge.to === "merge:row")).toMatchObject({ kind: "next", solidTo: "ex:row" });
    // Done, the merge itself is reached and the whole stretch is solid.
    const finished = timelineEdges(timelineRows(input([ex("row", [done(50, 10)]), ex("curl", [todo()])])));
    expect(finished.find((edge) => edge.to === "merge:row")).toMatchObject({ kind: "done" });
    expect(finished.find((edge) => edge.to === "merge:row")?.solidTo).toBeUndefined();
  });

  it("brings a branch back to the main line once it's done, on a ✓", () => {
    const squat = ex("squat", [done(100, 5), done(100, 5)]);
    const bench = ex("bench", [todo()]);
    const rows = timelineRows(input([squat, bench], { isOpen: () => true }));
    expect(rows.find((row) => row.key === "merge:squat")).toMatchObject({ state: "done" });
    expect(rows.find((row) => row.key === "merge:squat")).not.toHaveProperty("open", true);
    expect(rows.find((row) => row.key === "merge:bench")).toMatchObject({ open: true });
    const pairs = timelineEdges(rows).map((edge) => `${edge.from}>${edge.to}:${edge.kind}`);
    expect(pairs).toContain("set:squat:1>merge:squat:done");
    expect(pairs.some((pair) => pair.startsWith("addset:bench>merge:bench"))).toBe(false);
    // A past workout has nothing still going: every branch comes back.
    const past = timelineRows(input([squat, ex("bench", [todo()])], { live: false, isOpen: () => true }));
    expect(past.filter((row) => row.type === "merge").map((row) => row.type === "merge" && !!row.open)).toEqual([false, false]);
  });

  it("runs the rest's stretch into the set it leads to", () => {
    const bench = ex("bench", [done(80, 6), todo()]);
    const edges = timelineEdges(timelineRows(input([bench], { resting: true })));
    expect(edges.find((edge) => edge.from === "rest")).toMatchObject({ to: "set:bench:1", kind: "rest" });
    expect(edges.find((edge) => edge.to === "rest")).toMatchObject({ from: "set:bench:0", kind: "done" });
  });

  it("branches a superset's two lanes off its heading, joins them at its knot, then merges back", () => {
    const a = ex("a", [todo()]);
    const b = ex("b", [todo()], { superset: true });
    const edges = timelineEdges(timelineRows(input([a, b, ex("c", [todo()])], { isOpen: () => true })));
    const pairs = edges.map((edge) => `${edge.from}>${edge.to}`);
    expect(pairs).toEqual(expect.arrayContaining([
      "start>run:a", "run:a>ex:a", "run:a>ex:b", "ex:b>set:b:0", "set:a:0>addset:a", "set:b:0>addset:b",
      "addset:a>knot:a", "addset:b>knot:a", "run:a>merge:a", "merge:a>ex:c", "merge:a>merge:c",
    ]));
    // Still going, the superset keeps its own line: its knot doesn't go back to the main line yet.
    expect(pairs).not.toContain("knot:a>merge:a");
    const both = timelineEdges(timelineRows(input([ex("a", [done(20, 10)]), ex("b", [done(20, 10)], { superset: true }), ex("c", [todo()])], { isOpen: () => true })));
    expect(both.map((edge) => `${edge.from}>${edge.to}`)).toContain("knot:a>merge:a");
    expect(edges.find((edge) => edge.to === "ex:b")).toMatchObject({ fromLane: 0, toLane: 2 });
    expect(edges.find((edge) => edge.from === "addset:b")).toMatchObject({ fromLane: 2, toLane: 1 });
    // Nothing from inside a branch reaches past its merge.
    expect(pairs.filter((pair) => pair.endsWith(">ex:c"))).toEqual(["merge:a>ex:c"]);
  });
});

describe("a past workout", () => {
  const at = (time: string) => `2026-11-28T${time}Z`;
  const ticked = (time: string): DraftSet => ({ ...done(80, 10), doneAt: at(time) });
  it("shows its rests when it was ticked as it went", () => {
    const sets = [ex("a", [ticked("18:05:00"), ticked("18:07:30"), ticked("18:10:00")])];
    expect(pastRests(sets, at("18:02:00"), at("18:30:00"))).toBe(true);
    const rows = timelineRows(input(sets, { live: false, isOpen: () => true, pastRests: true }));
    expect(rows.filter((row) => row.type === "pause").map((row) => row.type === "pause" && row.seconds)).toEqual([150, 150]);
    // Without it, a past workout has its sets only.
    expect(timelineRows(input(sets, { live: false, isOpen: () => true })).some((row) => row.type === "pause")).toBe(false);
  });

  it("doesn't when it was logged afterwards, or has no times", () => {
    const later = [ex("a", [ticked("20:05:00"), ticked("20:05:10")])];
    expect(pastRests(later, at("18:02:00"), at("18:30:00"))).toBe(false);
    expect(pastRests(later, null, null)).toBe(false);
    expect(pastRests([ex("a", [ticked("18:05:00")])], at("18:02:00"), at("18:30:00"))).toBe(false);
  });

  it("ends on its own node, before the +", () => {
    expect(keys([ex("a", [done(80, 10)])], { live: false, ended: true })).toEqual(["start", "ex:a", "merge:a", "end", "add"]);
  });
});

describe("a set's numbers", () => {
  it("split into number and unit", () => {
    expect(fieldParts("kg", 62.5)).toEqual({ n: "62.5", unit: "kg" });
    expect(fieldParts("reps", 8)).toEqual({ n: "8", unit: "reps" });
    expect(fieldParts("seconds", 90)).toEqual({ n: "1:30", unit: "" });
    expect(fieldParts("seconds", 3725)).toEqual({ n: "1:02:05", unit: "" });
    expect(fieldParts("metres", 400)).toEqual({ n: "400", unit: "m" });
    expect(fieldParts("metres", 5250)).toEqual({ n: "5.25", unit: "km" });
    expect(fieldParts("kg", null)).toEqual({ n: "—", unit: "kg" });
  });

  it("read as the row shows them, by what the exercise measures, a number not picked yet its hint (#417)", () => {
    const line = (cells: SetCell[]) => cells.map((cell) => `${cell.between ? ` ${cell.between} ` : ""}${cell.field === "rir" ? "RIR " : ""}${cell.n}${cell.unit ? ` ${cell.unit}` : ""}`).join("");
    const none = { kg: null, reps: null, rir: null, seconds: null, metres: null };
    // 80 kg picked; the reps and reps in reserve are hints, to show grey.
    const hinted = setCells(todo(80), "weight_reps", { ...none, kg: 75, reps: 8, rir: 2 });
    expect(line(hinted)).toBe("80 kg × 8 · RIR 2");
    expect(hinted.map((cell) => cell.hint)).toEqual([false, true, true]);
    expect(line(setCells(todo(), "weight_reps", none))).toBe("— kg × — · RIR —");
    // Done: only what was logged, none of it a hint.
    const logged = setCells(done(80, 8), "weight_reps", { ...none, rir: 2 });
    expect(line(logged)).toBe("80 kg × 8");
    expect(logged.some((cell) => cell.hint)).toBe(false);
    // Logged without a weight, it has none, whatever the hint says since (#529).
    expect(line(setCells({ ...done(80, 8), kg: null }, "weight_reps", { ...none, kg: 75 }))).toBe("— kg × 8");
    expect(line(setCells({ ...emptySet(), reps: 8 }, "reps", none))).toBe("8 reps · RIR —");
    expect(line(setCells({ ...emptySet(), metres: 5000, seconds: 1500 }, "distance_time", none))).toBe("5 km · 25:00");
    expect(line(setCells({ ...emptySet(), seconds: 30 }, "time", none))).toBe("0:30");
    expect(line(setCells({ ...emptySet(), kg: 20, metres: 40 }, "weight_distance", none))).toBe("20 kg · 40 m");
  });

  it("carry a picked number on to the later sets still showing the old one", () => {
    const sets = [done(60, 5), todo(60, 5), todo(60, 5), todo(65, 5)];
    expect(carryOn(sets, 1, "kg", 60)).toEqual([2]);
    expect(carryOn([todo(), todo(), todo()], 0, "kg", null)).toEqual([1, 2]);
    expect(carryOn([todo(60), done(60, 5), todo(60)], 0, "kg", 60)).toEqual([2]);
  });

  it("keep a warm-up's numbers off the working sets", () => {
    const sets = [todo(20, 10, "warmup"), todo(40, 5, "warmup"), todo(), todo()];
    expect(carryOn(sets, 0, "kg", 20)).toEqual([]);
    expect(carryOn(sets, 2, "kg", null)).toEqual([3]);
  });
});
