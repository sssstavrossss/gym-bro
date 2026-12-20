import { describe, expect, it } from "vitest";
import { undoKeeping } from "../src/lib/undoKeeping";
import { emptySet, type DraftExercise, type DraftSet } from "../src/lib/workout";

const set = (kg: number | null, reps: number | null, more: Partial<DraftSet> = {}): DraftSet => ({ ...emptySet(), kg, reps, ...more });
const ex = (key: string, sets: DraftSet[], more: Partial<DraftExercise> = {}): DraftExercise => ({ key, exerciseId: key, sets, ...more });
const copy = (list: DraftExercise[]) => JSON.parse(JSON.stringify(list)) as DraftExercise[];
const DONE = "2026-12-20T18:03:00.000Z";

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
    const back = undoKeeping(before, after, now)!;
    expect(back[0].sets[1]).toEqual(set(80, 8, { doneAt: DONE }));
  });

  it("keeps a number changed since over the one the change set", () => {
    const before = [ex("bench", [set(80, 8, { rir: 2 })])];
    const { after, now } = story(before, (list) => (list[0].sets[0].rir = 0), (list) => (list[0].sets[0].rir = 1));
    expect(undoKeeping(before, after, now)![0].sets[0].rir).toBe(1);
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

  it("won't undo when exercises were moved since", () => {
    const before = [ex("squat", [set(100, 5)]), ex("row", [set(60, 8)])];
    const { after, now } = story(before, (list) => (list[0].sets[0].rir = 0), (list) => list.reverse());
    expect(undoKeeping(before, after, now)).toBeNull();
  });
});
