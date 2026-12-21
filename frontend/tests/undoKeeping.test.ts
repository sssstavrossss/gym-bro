import { describe, expect, it } from "vitest";
import { undoKeeping } from "../src/lib/undoKeeping";
import { newTimed } from "../src/lib/timed";
import { emptySet, withoutExercise, type DraftExercise, type DraftSet } from "../src/lib/workout";

const set = (kg: number | null, reps: number | null, more: Partial<DraftSet> = {}): DraftSet => ({ ...emptySet(), kg, reps, ...more });
const ex = (key: string, sets: DraftSet[], more: Partial<DraftExercise> = {}): DraftExercise => ({ key, exerciseId: key, sets, ...more });
const copy = (list: DraftExercise[]) => JSON.parse(JSON.stringify(list)) as DraftExercise[];
const DONE = "2026-12-20T18:03:00.000Z";

/** Set `from` taken out and put back at `at`, made `type`, as a ghost's move does. */
const moved = (sets: DraftSet[], from: number, at: number, type: DraftSet["type"]) => {
  const [set] = sets.splice(from, 1);
  sets.splice(at, 0, { ...set, type });
};

/** A change, then what's done after it: the lists before, just after and now. */
function story(before: DraftExercise[], change: (list: DraftExercise[]) => void, since: (list: DraftExercise[]) => void) {
  const after = copy(before);
  change(after);
  const now = copy(after);
  since(now);
  return { before, after, now };
}

describe("undoKeeping", () => {
  it("puts the list back as it was when nothing was done since", () => {
    const before = [ex("squat", [set(100, 5), set(100, 5)])];
    const { after, now } = story(before, (list) => list[0].sets.splice(1, 1), () => {});
    expect(undoKeeping(before, after, now)).toEqual(before);
  });

  it("keeps a set ticked off after the change it undoes", () => {
    const before = [ex("squat", [set(100, 5, { doneAt: "2026-12-20T18:00:00.000Z" }), set(100, 5), set(100, 5)]), ex("row", [set(60, 8), set(60, 8)])];
    const { after, now } = story(before, (list) => list[1].sets.splice(1, 1), (list) => (list[0].sets[1].doneAt = DONE));
    const back = undoKeeping(before, after, now)!;
    expect(back[1].sets).toHaveLength(2);
    expect(back[0].sets.map((each) => each.doneAt)).toEqual(["2026-12-20T18:00:00.000Z", DONE, null]);
  });

  it("keeps numbers picked since on the set they were picked on, after a set before it was deleted", () => {
    const before = [ex("bench", [set(60, 5, { type: "warmup" }), set(80, 8), set(80, 8), set(80, 8)])];
    const { after, now } = story(before, (list) => list[0].sets.splice(0, 1), (list) => Object.assign(list[0].sets[0], { kg: 82.5, reps: 7, doneAt: DONE }));
    const back = undoKeeping(before, after, now)!;
    expect(back[0].sets).toEqual([set(60, 5, { type: "warmup" }), set(82.5, 7, { doneAt: DONE }), set(80, 8), set(80, 8)]);
  });

  it("undoes a change made in place and keeps the tick made on that set since", () => {
    const before = [ex("bench", [set(80, 8), set(80, 8)])];
    const { after, now } = story(before, (list) => (list[0].sets[1].type = "drop"), (list) => (list[0].sets[1].doneAt = DONE));
    const back = undoKeeping(before, after, now, [{ key: "bench", index: 1 }])!;
    expect(back[0].sets[1]).toEqual(set(80, 8, { doneAt: DONE }));
  });

  it("won't undo a delete that puts a warm-up back right before a set made a drop set since, as it would drop from nothing (#450)", () => {
    const madeDrop = (list: DraftExercise[]) => Object.assign(list[0].sets[1], { type: "drop", kg: null, reps: null });
    const before = [ex("bench", [set(80, 8), set(40, 10, { type: "warmup" }), set(85, 8)])];
    const { after, now } = story(before, (list) => list[0].sets.splice(1, 1), madeDrop);
    expect(undoKeeping(before, after, now)).toBeNull();
    // With a working set back before it, the drop set drops from that one, and Undo keeps it.
    const working = [ex("bench", [set(80, 8), set(82.5, 8), set(85, 8)])];
    const kept = story(working, (list) => list[0].sets.splice(1, 1), madeDrop);
    expect(undoKeeping(working, kept.after, kept.now)![0].sets.map((each) => each.type)).toEqual(["working", "working", "drop"]);
  });

  it("won't undo when a number the change set was changed again since", () => {
    const before = [ex("bench", [set(80, 8, { rir: 2 })])];
    const { after, now } = story(before, (list) => (list[0].sets[0].rir = 0), (list) => (list[0].sets[0].rir = 1));
    expect(undoKeeping(before, after, now, [{ key: "bench", index: 0 }])).toBeNull();
  });

  it("keeps the tick on set 2 after Taken to failure made it like set 3", () => {
    const before = [ex("bench", [set(100, 5), set(100, 5), set(100, 5, { rir: 0 })])];
    const { after, now } = story(before, (list) => (list[0].sets[1].rir = 0), (list) => (list[0].sets[1].doneAt = DONE));
    expect(undoKeeping(before, after, now, [{ key: "bench", index: 1 }])![0].sets).toEqual([set(100, 5), set(100, 5, { doneAt: DONE }), set(100, 5, { rir: 0 })]);
  });

  it("keeps the tick on set 1 after a warm-up was made a working set like the ones after it", () => {
    const before = [ex("squat", [emptySet("warmup"), emptySet(), emptySet()])];
    const { after, now } = story(before, (list) => (list[0].sets[0].type = "working"), (list) => (list[0].sets[0].doneAt = DONE));
    expect(undoKeeping(before, after, now, [{ key: "squat", index: 0 }])![0].sets.map((each) => [each.type, each.doneAt])).toEqual([["warmup", DONE], ["working", null], ["working", null]]);
  });

  it("keeps the tick on the set it was made on after Make it a warm-up, first moved another set before it", () => {
    const before = [ex("bench", [set(100, 5), set(90, 5), set(80, 5)])];
    const { after, now } = story(before, (list) => moved(list[0].sets, 1, 0, "warmup"), (list) => (list[0].sets[1].doneAt = DONE));
    expect(undoKeeping(before, after, now)![0].sets).toEqual([set(100, 5, { doneAt: DONE }), set(90, 5), set(80, 5)]);
  });

  it("keeps the tick on the set it was made on after Drop set of set 1 moved another set before it", () => {
    const before = [ex("bench", [set(100, 5), set(90, 5), set(80, 5)])];
    const { after, now } = story(before, (list) => moved(list[0].sets, 2, 1, "drop"), (list) => (list[0].sets[2].doneAt = DONE));
    expect(undoKeeping(before, after, now)![0].sets).toEqual([set(100, 5), set(90, 5, { doneAt: DONE }), set(80, 5)]);
  });

  it("keeps the weights picked on the working sets after a warm-up made a working set went after the warm-ups", () => {
    // Warm-up 1 made a working set goes after warm-up 2: three working sets with the same numbers, one of them moved.
    const before = [ex("squat", [set(100, 5, { type: "warmup" }), set(80, 5, { type: "warmup" }), set(100, 5), set(100, 5)])];
    const { after, now } = story(before, (list) => moved(list[0].sets, 0, 1, "working"), (list) => [2, 3].forEach((at) => (list[0].sets[at].kg = 77)));
    const back = undoKeeping(before, after, now, [{ key: "squat", index: 0, at: 1 }])!;
    expect(back[0].sets).toEqual([set(100, 5, { type: "warmup" }), set(80, 5, { type: "warmup" }), set(77, 5), set(77, 5)]);
  });

  it("won't undo a warm-up made a working set and moved, when it was ticked off since", () => {
    const before = [ex("squat", [set(100, 5, { type: "warmup" }), set(80, 5, { type: "warmup" }), set(100, 5)])];
    const { after, now } = story(before, (list) => moved(list[0].sets, 0, 1, "working"), (list) => (list[0].sets[1].doneAt = DONE));
    expect(undoKeeping(before, after, now, [{ key: "squat", index: 0, at: 1 }])).toBeNull();
  });

  it("reads a move that leaves one set changed as a move, not as an edit in place", () => {
    // Set 1 made a second drop set of set 2: the list differs from before in one place only. Read in place, the tick
    // on the drop set would land on set 3; read as a move, it could be on the set moved, so Undo refuses.
    const before = [ex("press", [set(40, 8), set(40, 8), set(40, 8, { type: "drop" })])];
    const tickBoth = (list: DraftExercise[]) => [0, 1].forEach((at) => (list[0].sets[at].doneAt = DONE));
    const { after, now } = story(before, (list) => moved(list[0].sets, 0, 2, "drop"), tickBoth);
    expect(undoKeeping(before, after, now)).toBeNull();
  });

  it("puts a tick on a set with the same numbers after Make it a warm-up, first on equal sets", () => {
    // Sets carry no id: which of three equal sets was moved can't be told, only that the tick was on one like them.
    const before = [ex("bench", [set(100, 5), set(100, 5), set(100, 5)])];
    const { after, now } = story(before, (list) => moved(list[0].sets, 2, 0, "warmup"), (list) => (list[0].sets[1].doneAt = DONE));
    const back = undoKeeping(before, after, now)!;
    expect(back[0].sets.map(({ doneAt, ...numbers }) => numbers)).toEqual(before[0].sets.map(({ doneAt, ...numbers }) => numbers));
    expect(back[0].sets.filter((each) => each.doneAt === DONE)).toHaveLength(1);
  });

  it("won't undo a reorder when a join was made since, which means the exercise above it", () => {
    // C moved up between A and B, then B joined to the one above it, C. Undone, B would join A.
    const before = [ex("a", [set(50, 10)]), ex("b", [set(50, 10)]), ex("c", [set(50, 10)])];
    const { after, now } = story(before, (list) => list.splice(1, 0, ...list.splice(2, 1)), (list) => (list[2].superset = true));
    expect(undoKeeping(before, after, now)).toBeNull();
  });

  it("keeps a join made since a move, where Undo leaves that block the same exercises", () => {
    // D moved up between B and C, then B joined to A: undone, B still follows A.
    const before = [ex("a", [set(50, 10)]), ex("b", [set(50, 10)]), ex("c", [set(50, 10)]), ex("d", [set(50, 10)])];
    const { after, now } = story(before, (list) => list.splice(2, 0, ...list.splice(3, 1)), (list) => (list[1].superset = true));
    expect(undoKeeping(before, after, now)?.map((each) => [each.key, each.superset ?? false])).toEqual([["a", false], ["b", true], ["c", false], ["d", false]]);
  });

  it("won't undo a split when the clock of the block it made was started since", () => {
    // A circuit a + b + c (joined in this workout, so b has no clock of its own); b split from a leaves b + c, whose
    // clock is started. Undone, b would follow a again, its clock hidden and not saved.
    const before = [ex("a", [set(20, 10)]), ex("b", [set(20, 10)], { superset: true, timed: null }), ex("c", [set(20, 10)], { superset: true, timed: null })];
    const { after, now } = story(before, (list) => (list[1].superset = false), (list) => (list[1].timed = { ...newTimed("amrap"), startedAt: DONE }));
    expect(undoKeeping(before, after, now)).toBeNull();
  });

  it("won't undo a join when the clock of the block it made was started since", () => {
    // Undone, the clock started for b + c would be b's alone.
    const before = [ex("a", [set(20, 10)]), ex("b", [set(20, 10)], { timed: null }), ex("c", [set(20, 10)], { timed: null })];
    const { after, now } = story(before, (list) => (list[2].superset = true), (list) => (list[1].timed = { ...newTimed("amrap"), startedAt: DONE }));
    expect(undoKeeping(before, after, now)).toBeNull();
  });

  it("keeps a clock started since on a block the change didn't join or split", () => {
    const before = [ex("a", [set(20, 10), set(20, 10)]), ex("b", [set(20, 10)], { timed: newTimed("amrap") }), ex("c", [set(20, 10)], { superset: true })];
    const { after, now } = story(before, (list) => list[0].sets.splice(1, 1), (list) => (list[1].timed!.startedAt = DONE));
    expect(undoKeeping(before, after, now)?.[1].timed?.startedAt).toBe(DONE);
  });

  it("won't undo when a set ticked off since can't be told from another set with other numbers", () => {
    // Set 4 made a drop set of set 1 is like set 2's drop set: either could be the one ticked.
    const before = [ex("bench", [set(100, 5), set(90, 5), set(90, 5, { type: "drop" }), set(90, 5)])];
    const { after, now } = story(before, (list) => moved(list[0].sets, 3, 1, "drop"), (list) => (list[0].sets[1].doneAt = DONE));
    expect(undoKeeping(before, after, now)).toBeNull();
  });

  it("drops numbers picked since on a set the change made, and keeps them on the others", () => {
    const before = [ex("bench", [set(100, 5), set(100, 5)])];
    const { after, now } = story(before, (list) => list[0].sets.push(emptySet()), (list) => list[0].sets.forEach((each) => (each.kg = 105)));
    expect(undoKeeping(before, after, now)).toEqual([ex("bench", [set(105, 5), set(105, 5)])]);
  });

  it("won't undo when the clock a removed exercise handed on was started since", () => {
    const before = [ex("a", [set(20, 10)], { timed: newTimed("amrap") }), ex("b", [set(20, 10)], { superset: true })];
    const { after, now } = story(before, (list) => list.splice(0, list.length, ...withoutExercise(list, 0).exercises), (list) => (list[0].timed!.startedAt = DONE));
    expect(undoKeeping(before, after, now)).toBeNull();
  });

  it("follows a set the change moved", () => {
    const before = [ex("bench", [set(80, 8), set(70, 10)])];
    const { after, now } = story(before, (list) => list[0].sets.reverse(), (list) => (list[0].sets[0].doneAt = DONE));
    const back = undoKeeping(before, after, now)!;
    expect(back[0].sets).toEqual([set(80, 8), set(70, 10, { doneAt: DONE })]);
  });

  it("keeps a tick on another exercise when the change removed an exercise with the same sets", () => {
    const before = [ex("curl", [set(null, null), set(null, null)]), ex("row", [set(null, null), set(null, null)])];
    const { after, now } = story(before, (list) => list.splice(0, 1), (list) => (list[0].sets[0].doneAt = DONE));
    const back = undoKeeping(before, after, now)!;
    expect(back.map((each) => each.sets.map((one) => one.doneAt))).toEqual([[null, null], [DONE, null]]);
  });

  it("keeps an exercise's own change since, its rest", () => {
    const before = [ex("squat", [set(100, 5)]), ex("row", [set(60, 8)])];
    const { after, now } = story(before, (list) => list.reverse(), (list) => (list[1].rest = 150));
    const back = undoKeeping(before, after, now)!;
    expect(back.map((each) => [each.key, each.rest])).toEqual([["squat", 150], ["row", undefined]]);
  });

  it("drops what the change added, when nothing was done on it", () => {
    const before = [ex("squat", [set(100, 5)])];
    const { after, now } = story(before, (list) => list.push(ex("lunge", [set(null, null)])), (list) => (list[0].sets[0].doneAt = DONE));
    expect(undoKeeping(before, after, now)).toEqual([ex("squat", [set(100, 5, { doneAt: DONE })])]);
  });

  it("drops an exercise the change added with the numbers picked on it since, but won't when one of its sets was ticked off", () => {
    const before = [ex("squat", [set(100, 5)])];
    const add = (list: DraftExercise[]) => list.push(ex("lunge", [emptySet()]));
    const picked = story(before, add, (list) => (list[1].sets[0].kg = 20));
    expect(undoKeeping(before, picked.after, picked.now)).toEqual(before);
    const ticked = story(before, add, (list) => (list[1].sets[0].doneAt = DONE));
    expect(undoKeeping(before, ticked.after, ticked.now)).toBeNull();
  });

  it("won't undo when a set the change made was ticked off since", () => {
    const before = [ex("squat", [set(100, 5)])];
    const { after, now } = story(before, (list) => list[0].sets.push(set(100, 5, { type: "drop", kg: 80 })), (list) => (list[0].sets[1].doneAt = DONE));
    expect(undoKeeping(before, after, now)).toBeNull();
  });

  it("won't undo when sets were added or removed since", () => {
    const before = [ex("squat", [set(100, 5), set(100, 5)])];
    const { after, now } = story(before, (list) => (list[0].sets[1].rir = 0), (list) => list[0].sets.push(set(100, 5)));
    expect(undoKeeping(before, after, now)).toBeNull();
  });

  it("won't undo when sets were moved since, though there are as many", () => {
    const before = [ex("bench", [set(100, 5, { rir: 2 }), set(90, 5, { rir: 2 }), set(80, 5, { rir: 0 })])];
    const { after, now } = story(before, (list) => (list[0].sets[1].rir = 0), (list) => moved(list[0].sets, 2, 1, "drop"));
    expect(undoKeeping(before, after, now)).toBeNull();
  });

  it("won't keep a join made since where Undo puts its block across parts", () => {
    // "To the cool-down" on the workout's last exercise changes only its part; then the cool-down's next joins it.
    const before = [ex("p", [set(100, 5)]), ex("x", [set(100, 5)]), ex("y", [set(100, 5)], { part: "cooldown" })];
    const { after, now } = story(before, (list) => (list[1].part = "cooldown"), (list) => (list[2].superset = true));
    expect(undoKeeping(before, after, now)).toBeNull();
  });

  it("keeps a clock started since on an exercise whose part alone the change changed", () => {
    const before = [ex("p", [set(100, 5)]), ex("x", [set(100, 5)]), ex("y", [set(100, 5)], { part: "cooldown" })];
    const timed = { ...newTimed("amrap"), startedAt: DONE };
    const { after, now } = story(before, (list) => (list[1].part = "cooldown"), (list) => (list[1].timed = timed));
    expect(undoKeeping(before, after, now)?.[1]).toEqual({ ...before[1], timed });
  });

  it("tells a copy from the set with the same numbers after it only when the change says where it put it", () => {
    // Copy set 1 of two 100 kg sets: the copy is set 2, and set 3 is the old set 2; 110 is picked on set 3.
    const before = [ex("bench", [set(100, 5), set(100, 5)])];
    const { after, now } = story(before, (list) => list[0].sets.splice(1, 0, set(100, 5)), (list) => (list[0].sets[2].kg = 110));
    expect(undoKeeping(before, after, now)).toBeNull();
    expect(undoKeeping(before, after, now, [{ key: "bench", index: -1, at: 1 }])![0].sets.map((each) => each.kg)).toEqual([100, 110]);
    // 110 picked on the copy goes with it.
    const onCopy = story(before, (list) => list[0].sets.splice(1, 0, set(100, 5)), (list) => (list[0].sets[1].kg = 110));
    expect(undoKeeping(before, onCopy.after, onCopy.now)).toBeNull();
    expect(undoKeeping(before, onCopy.after, onCopy.now, [{ key: "bench", index: -1, at: 1 }])![0].sets.map((each) => each.kg)).toEqual([100, 100]);
  });

  it("tells the new set of each exercise a round went on from the empty set before it, when the change names each (#437)", () => {
    // One more round on a superset of two sets with no numbers yet; 50 kg is picked on Row's new set, then Undo.
    const before = [ex("bench", [set(null, null)]), ex("row", [set(null, null)], { superset: true })];
    const add = (list: DraftExercise[]) => list.forEach((each) => each.sets.push(set(null, null)));
    const { after, now } = story(before, add, (list) => (list[1].sets[1].kg = 50));
    expect(undoKeeping(before, after, now, [{ key: "bench", index: -1, at: 1 }])).toBeNull();
    expect(undoKeeping(before, after, now, [{ key: "bench", index: -1, at: 1 }, { key: "row", index: -1, at: 1 }])).toEqual(before);
    // 50 kg picked on Row's first set stays on it.
    const kept = story(before, add, (list) => (list[1].sets[0].kg = 50));
    expect(undoKeeping(before, kept.after, kept.now, [{ key: "bench", index: -1, at: 1 }, { key: "row", index: -1, at: 1 }])![1].sets.map((each) => each.kg)).toEqual([50]);
  });

  it("won't undo when an exercise was swapped for another since, so its numbers don't come back on the other one", () => {
    const before = [ex("bench", [set(100, 5), set(90, 8), set(80, 10)])];
    // Made a drop set, then swapped with nothing ticked: same key, the new exercise's sets empty.
    const swap = (list: DraftExercise[]) => (list[0] = { ...list[0], exerciseId: "db-press", sets: list[0].sets.map((each) => ({ ...emptySet(each.type) })) });
    const drop = story(before, (list) => (list[0].sets[1] = { ...list[0].sets[1], type: "drop", kg: null, reps: null }), swap);
    expect(undoKeeping(before, drop.after, drop.now, [{ key: "bench", index: 1 }])).toBeNull();
    const gone = story(before, (list) => list[0].sets.splice(1, 1), swap);
    expect(undoKeeping(before, gone.after, gone.now)).toBeNull();
  });

  it("won't undo when exercises were moved since", () => {
    const before = [ex("squat", [set(100, 5)]), ex("row", [set(60, 8)])];
    const { after, now } = story(before, (list) => (list[0].sets[0].rir = 0), (list) => list.reverse());
    expect(undoKeeping(before, after, now)).toBeNull();
  });
});
