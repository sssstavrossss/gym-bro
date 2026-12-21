import { describe, expect, it } from "vitest";
import { chipName, chipWord, railPlaces, type RailGhost } from "../src/lib/ghostRail";
import { timelineGhosts, type Ghost, type GhostContext, type GhostHeld } from "../src/lib/timelineGhosts";
import { emptySet, type DraftExercise, type DraftSet } from "../src/lib/workout";

const todo = (kg: number | null = null, reps: number | null = null, type: DraftSet["type"] = "working"): DraftSet => ({ ...emptySet(type), kg, reps });
const ex = (key: string, sets: DraftSet[], more: Partial<DraftExercise> = {}): DraftExercise => ({ key, exerciseId: key, sets, ...more });
const context: GhostContext = { nameOf: (id) => id, measureOf: () => "weight_reps", restOf: () => "2:30" };

/** Bench, Row, then Press and Pulldown as a superset. */
const workout = () => [
  ex("bench", [todo(40, 10, "warmup"), todo(80, 8), todo(80, 8)]),
  ex("row", [todo(60, 10), todo(60, 10)]),
  ex("press", [todo(40, 10), todo(40, 10)]),
  ex("pull", [todo(50, 10), todo(50, 10)], { superset: true }),
];
const places = (list: DraftExercise[], held: GhostHeld) => railPlaces(timelineGhosts(list, held, context), list, held);
const row = (rows: RailGhost[], id: string): RailGhost => {
  const found = rows.find((each) => each.id === id);
  if (!found) throw new Error(`no row ${id}: ${rows.map((each) => each.id).join(", ")}`);
  return found;
};
const chipIds = (map: Map<string, Ghost[]>, key: string) => (map.get(key) ?? []).map((ghost) => ghost.id);

describe("a set held", () => {
  const held: GhostHeld = { kind: "set", key: "bench", index: 1 };

  it("changes to the set itself are chips on its row; Copy is a row right after it, on its branch", () => {
    const { rows, chips, heldRow } = places(workout(), held);
    expect(heldRow).toBe("set:bench:1");
    expect(chipIds(chips, "set:bench:1")).toEqual(["warmup", "failure", "numbers", "delete"]);
    expect(row(rows, "copy")).toMatchObject({ after: "set:bench:1", lane: 1 });
  });

  it("a place for it is a row after the set it follows, on the same branch", () => {
    expect(row(places(workout(), { kind: "set", key: "row", index: 1 }).rows, "warmup-first")).toMatchObject({ after: "ex:row", lane: 1 });
    expect(row(places(workout(), { kind: "set", key: "row", index: 0 }).rows, "drop:1")).toMatchObject({ after: "set:row:1", lane: 1 });
  });
});

describe("an exercise held", () => {
  it("each gap is a node on the main line, after the merge of the run above it", () => {
    const { rows } = places(workout(), { kind: "exercise", key: "bench" });
    expect(row(rows, "gap:1")).toMatchObject({ after: "merge:row", lane: 0, main: true });
    expect(row(rows, "gap:2")).toMatchObject({ after: "merge:press", lane: 0, main: true });
  });

  it("what changes it is chips on its heading, and a run it can join gets its join on a branch beside the last exercise", () => {
    const { rows, chips } = places(workout(), { kind: "exercise", key: "bench" });
    expect(chipIds(chips, "ex:bench")).toEqual(["add-set", "rest", "swap", "how-to", "remove"]);
    expect(row(rows, "join:0")).toMatchObject({ after: "ex:row", lane: 2, join: "pair" });
    expect(row(rows, "join:1")).toMatchObject({ after: "ex:pull", lane: 1, join: "circuit" });
  });

  it("a superset held by its heading has its own changes as chips on the heading", () => {
    const { chips, heldRow } = places(workout(), { kind: "run", key: "press" });
    expect(heldRow).toBe("run:press");
    expect(chipIds(chips, "run:press")).toEqual(["add-round", "rest", "split-all", "remove"]);
  });
});

describe("tools", () => {
  it("the Set tool in a superset puts a round's copy after the round's last set, on the wide lanes", () => {
    const { rows } = places(workout(), { kind: "tool", tool: "set" });
    expect(row(rows, "add:press:0")).toMatchObject({ after: "set:pull:0", wide: true });
    expect(row(rows, "add:press:1")).toMatchObject({ after: "set:pull:1", wide: true });
    expect(row(rows, "add:row:1")).toMatchObject({ after: "set:row:1", lane: 1 });
  });

  it("the Set tool's ghost that finishes a circuit's round goes after the round's last set too (#419)", () => {
    const circuit = [ex("press", [todo(40, 10), todo(40, 10)]), ex("pull", [todo(50, 10), todo(50, 10)], { superset: true }), ex("row", [todo(60, 10)], { superset: true })];
    const { rows } = places(circuit, { kind: "tool", tool: "set" });
    expect(row(rows, "add:press:1")).toMatchObject({ after: "set:pull:1", wide: true });
    expect(row(rows, "add:press:1").ghost.label).toBe("Finish round 2 · a set of row");
  });

  it("the Failure tool's changes are chips on the sets they change; the one more set is a row", () => {
    const { rows, chips } = places(workout(), { kind: "tool", tool: "failure" });
    expect(chipIds(chips, "set:row:0")).toEqual(["fail:row:0"]);
    expect(row(rows, "addfail:row")).toMatchObject({ after: "set:row:1" });
  });

  it("the Exercise tool's places are nodes on the main line, the first one after the start", () => {
    const { rows } = places(workout(), { kind: "tool", tool: "exercise" });
    expect(row(rows, "new:0")).toMatchObject({ after: "start", lane: 0, main: true });
    expect(row(rows, "new:2")).toMatchObject({ after: "merge:row", lane: 0, main: true });
  });

  it("with a cool-down, the end of the workout is on the main line and the cool-down's first place is under its heading", () => {
    const list = [ex("bench", [todo(80, 8)]), ex("stretch", [todo()], { part: "cooldown" })];
    const { rows } = places(list, { kind: "tool", tool: "exercise" });
    expect(row(rows, "new:1")).toMatchObject({ after: "merge:bench", lane: 0, main: true });
    expect(row(rows, "cool:1")).toMatchObject({ after: "part:stretch", lane: 0, main: true });
    expect(row(rows, "new:2")).toMatchObject({ after: "merge:stretch", lane: 0, main: true });
  });

  it("the Superset tool's join and the Warm-up and Rest tools' changes", () => {
    const { rows, chips } = places(workout(), { kind: "tool", tool: "superset" });
    expect(row(rows, "join:row")).toMatchObject({ lane: 0, main: true });
    expect(chipIds(chips, "ex:pull")).toEqual(["split:pull"]);
    expect(chipIds(places(workout(), { kind: "tool", tool: "rest" }).chips, "ex:bench")).toEqual(["rest:bench"]);
  });

  it("the Superset tool's split off the middle of a circuit is a chip on that exercise, like any split (#415)", () => {
    const circuit = [ex("press", [todo()]), ex("pull", [todo()], { superset: true }), ex("row", [todo()], { superset: true })];
    const { chips } = places(circuit, { kind: "tool", tool: "superset" });
    expect(chipIds(chips, "ex:pull")).toEqual(["split:pull"]);
    expect(chipWord(chips.get("ex:pull")![0])).toBe("Split off");
  });
});

describe("what a row says", () => {
  it("a chip is a word or two, and its name for a screen reader starts with them", () => {
    const { chips } = places(workout(), { kind: "set", key: "bench", index: 1 });
    const [warmup, failure, numbers, remove] = chips.get("set:bench:1")!;
    expect(chipWord(warmup)).toBe("Warm-up");
    expect(chipName(warmup)).toBe("Warm-up, Make it a warm-up too");
    const drop = places(workout(), { kind: "set", key: "row", index: 1 }).chips.get("set:row:1")!.find((ghost) => ghost.id === "drop")!;
    expect(chipWord(drop)).toBe("Drop of set 1");
    // Of a drop set with nothing to drop from (#448).
    const lone = [ex("bench", [todo(40, 10, "warmup"), todo(64, 8, "drop"), todo(80, 8)])];
    expect(chipWord(places(lone, { kind: "set", key: "bench", index: 2 }).chips.get("set:bench:2")!.find((ghost) => ghost.id === "drop")!)).toBe("Drop set");
    expect(chipWord(failure)).toBe("Failure");
    expect(chipWord(numbers)).toBe("Numbers");
    expect(chipWord(remove)).toBe("Delete");
    const rest = places(workout(), { kind: "exercise", key: "row" }).chips.get("ex:row")!.find((ghost) => ghost.id === "rest")!;
    expect(chipWord(rest)).toBe("Rest 2:30");
  });

  it("a superset's round says Finish round when the sets are uneven (#419)", () => {
    const even = places(workout(), { kind: "run", key: "press" }).chips.get("run:press")!;
    expect(chipWord(even[0])).toBe("Round");
    const uneven = [ex("press", [todo(), todo(), todo()]), ex("pull", [todo(), todo()], { superset: true })];
    const [finish] = places(uneven, { kind: "run", key: "press" }).chips.get("run:press")!;
    expect(chipWord(finish)).toBe("Finish round 3");
    expect(chipName(finish)).toBe("Finish round 3, Finish round 3 · a set of pull");
  });
});
