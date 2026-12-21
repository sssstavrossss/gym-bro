import { describe, expect, it } from "vitest";
import {
  apart,
  canJoin,
  emptySet,
  exerciseGroups,
  fromSaved,
  groupName,
  groupOf,
  roundDone,
  roundOf,
  roundToAdd,
  copySet,
  setRounds,
  swapExercise,
  toggleSuperset,
  toRequest,
  withoutExercise,
  type DraftExercise,
  type DraftWorkout,
  type SetType,
} from "../src/lib/workout";

const done = (): ReturnType<typeof emptySet> => ({ ...emptySet(), kg: 50, reps: 10, doneAt: "2026-11-25T17:05:00.000Z" });

function exercise(key: string, superset = false, sets = [emptySet(), emptySet()]): DraftExercise {
  return { key, exerciseId: `ex-${key}`, sets, ...(superset ? { superset } : {}) };
}

function workout(exercises: DraftExercise[]): DraftWorkout {
  return { id: "w1", date: "2026-11-25", startedAt: "2026-11-25T17:00:00.000Z", endedAt: null, name: null, exercises, restEndsAt: null, restFor: 0 };
}

const keys = (runs: DraftExercise[][]) => runs.map((run) => run.map((each) => each.key));

describe("supersets", () => {
  it("groups each exercise joined to the one before into its run", () => {
    const list = [exercise("a"), exercise("b", true), exercise("c"), exercise("d", true), exercise("e", true)];
    expect(keys(exerciseGroups(list))).toEqual([["a", "b"], ["c", "d", "e"]]);
    expect(groupOf(list, "d").map((each) => each.key)).toEqual(["c", "d", "e"]);
    expect(groupOf(list, "x")).toEqual([]);
    // A first exercise marked joined (an old draft, say) still starts its own run.
    expect(keys(exerciseGroups([exercise("a", true), exercise("b")]))).toEqual([["a"], ["b"]]);
  });

  it("names two a superset and three or more a circuit", () => {
    expect(groupName(2)).toBe("Superset");
    expect(groupName(3)).toBe("Circuit");
  });

  it("ends a round once every exercise in the run has that set ticked", () => {
    const list = [exercise("a", false, [done(), emptySet()]), exercise("b", true, [emptySet(), emptySet(), emptySet()])];
    expect(roundDone(list, "a", 0)).toBe(false);
    list[1].sets[0] = done();
    expect(roundDone(list, "b", 0)).toBe(true);
    // b's third set has no partner in a, so it ends its round alone.
    list[1].sets[2] = done();
    expect(roundDone(list, "b", 2)).toBe(true);
    // Straight sets end a round with each set.
    expect(roundDone([exercise("c", false, [done()])], "c", 0)).toBe(true);
  });

  it("does a superset in rounds: warm-ups first, then a set of each, a drop set right after its own set", () => {
    const sets = (...types: SetType[]) => types.map((type) => emptySet(type));
    // Bench: 2 warm-ups, 3 sets, a drop after the third. Row: 1 warm-up, 3 sets.
    const bench = exercise("a", false, sets("warmup", "warmup", "working", "working", "working", "drop"));
    const row = exercise("b", true, sets("warmup", "working", "working", "working"));
    const rounds = setRounds([bench, row]).map((round) => `${round.warmup ? "W:" : ""}${round.sets.map(({ exercise, index }) => `${exercise.key}${index}`).join(" ")}`);
    expect(rounds).toEqual(["W:a0 b0", "W:a1", "a2 b1", "a3 b2", "a4 a5 b3"]);
    // Index pairing had the second warm-up with row's first set, and the drop set a round of its own.
    expect(roundOf([bench, row], "a", 5)?.sets.map(({ exercise, index }) => `${exercise.key}${index}`)).toEqual(["a4", "a5", "b3"]);
  });

  it("adds one more round a set each, or with the sets uneven finishes the first round missing a set (#419)", () => {
    const sets = (...types: SetType[]) => types.map((type) => emptySet(type));
    const even = [exercise("a", false, sets("warmup", "working", "working")), exercise("b", true, sets("working", "working"))];
    expect(roundToAdd(even)).toEqual({ exercises: even, finish: null });
    // Bench has a third set, Row two: round 3 lacks Row's set, and only Row gets one. A drop set is part of its round.
    const uneven = [exercise("a", false, sets("working", "working", "working", "drop")), exercise("b", true, sets("working", "working"))];
    expect(roundToAdd(uneven)).toEqual({ exercises: [uneven[1]], finish: 3 });
    // Two sets behind: Row's next set lands in round 4, so that's the round it finishes, and round 5 comes after.
    const behind = [exercise("a", false, sets("working", "working", "working", "working", "working")), exercise("b", true, sets("working", "working", "working"))];
    expect(roundToAdd(behind)).toEqual({ exercises: [behind[1]], finish: 4 });
    // In a circuit, every one that round lacks; one with no sets yet lacks round 1.
    const circuit = [exercise("a", false, sets("working", "working")), exercise("b", true, sets("working")), exercise("c", true, [])];
    expect(roundToAdd(circuit)).toEqual({ exercises: [circuit[2]], finish: 1 });
    const caught = [circuit[0], circuit[1], exercise("c", true, sets("working"))];
    expect(roundToAdd(caught)).toEqual({ exercises: [caught[1], caught[2]], finish: 2 });
  });

  it("keeps a warm-up after working sets out of the working rounds: it's a warm-up round of its own where it is (#439)", () => {
    const sets = (...types: SetType[]) => types.map((type) => emptySet(type));
    const tags = (run: DraftExercise[]) => setRounds(run).map((round) => `${round.warmup ? "W:" : ""}${round.sets.map(({ exercise, index }) => `${exercise.key}${index}`).join(" ")}`);
    // A has three working sets; B two and a warm-up after them. The warm-up comes after round 2, and round 3 lacks B.
    const after = [exercise("a", false, sets("working", "working", "working")), exercise("b", true, sets("working", "working", "warmup"))];
    expect(tags(after)).toEqual(["a0 b0", "a1 b1", "W:b2", "a2"]);
    expect(roundToAdd(after)).toEqual({ exercises: [after[1]], finish: 3 });
    // A warm-up between A's sets: round 2 is A's second working set with B's, and the sets are even.
    const between = [exercise("a", false, sets("working", "warmup", "working")), exercise("b", true, sets("working", "working"))];
    expect(tags(between)).toEqual(["a0 b0", "W:a1", "a2 b1"]);
    expect(roundToAdd(between)).toEqual({ exercises: between, finish: null });
    // Warm-ups after the same working round take turns, as the first ones do; a drop set after a warm-up drops from
    // no working set, so it's a round of its own.
    const both = [exercise("a", false, sets("working", "warmup", "warmup", "working")), exercise("b", true, sets("working", "warmup", "drop"))];
    expect(tags(both)).toEqual(["a0 b0", "W:a1 b1", "W:a2", "a3 b2"]);
    // Copy on the warm-up copies its warm-up round, and a tick on it ends that round.
    expect(roundOf(between, "a", 1)?.sets.map(({ exercise, index }) => `${exercise.key}${index}`)).toEqual(["a1"]);
  });

  it("keeps straight sets in their own order, a set and its drop sets one round", () => {
    const one = exercise("a", false, [emptySet("warmup"), emptySet(), emptySet("drop"), emptySet("drop"), emptySet()]);
    expect(setRounds([one]).map((round) => round.sets.map(({ index }) => index))).toEqual([[0], [1, 2, 3], [4]]);
    // A drop set with no set before it to drop from is a round of its own.
    expect(setRounds([exercise("b", false, [emptySet("drop"), emptySet()])]).map((round) => round.sets.length)).toEqual([1, 1]);
  });

  it("copies the whole round in a superset, so the rounds stay paired", () => {
    const a = exercise("a", false, [emptySet("warmup"), { ...emptySet(), kg: 80 }, { ...emptySet(), kg: 80 }, { ...emptySet("drop"), kg: 64 }]);
    const b = exercise("b", true, [{ ...emptySet(), kg: 60 }, { ...done(), kg: 62 }]);
    const tag = { warmup: "W", working: "", drop: "D" } as const;
    const shape = (list: DraftExercise[]) => list.map((each) => each.sets.map((set) => `${tag[set.type]}${set.kg ?? ""}${set.doneAt ? "✓" : ""}`).join(" "));
    // Round 2 is a's second 80 with its drop, and b's 62 (done): each goes again, not ticked, after its sets of the round.
    const round = copySet([a, b], "b", 1)!;
    expect(shape(round.exercises)).toEqual(["W 80 80 D64 80", "60 62✓ 62"]);
    expect(round.copies).toEqual([{ key: "a", at: 4 }, { key: "b", at: 2 }]);
    expect(setRounds(round.exercises).map((each) => each.sets.length)).toEqual([1, 2, 3, 2]);
    // The warm-up round goes again as a warm-up.
    expect(shape(copySet([a, b], "a", 0)!.exercises)).toEqual(["W W 80 80 D64", "60 62✓"]);
    // A drop set gets another drop set right after it.
    expect(shape(copySet([a, b], "a", 3)!.exercises)[0]).toBe("W 80 80 D64 D64");
    // Straight sets: the set again after its drop set, which stays with the one it drops from.
    expect(shape(copySet([exercise("c", false, [{ ...emptySet(), kg: 80 }, { ...emptySet("drop"), kg: 64 }])], "c", 0)!.exercises)).toEqual(["80 D64 80"]);
    expect(copySet([a], "x", 0)).toBeNull();
  });

  it("copies a round opened by a drop set with no set before it as a working set, so the rounds stay paired (#443)", () => {
    const tag = { warmup: "W", working: "", drop: "D" } as const;
    const shape = (list: DraftExercise[]) => list.map((each) => each.sets.map((set) => `${tag[set.type]}${set.kg ?? ""}`).join(" "));
    const tags = (run: DraftExercise[]) => setRounds(run).map((round) => `${round.warmup ? "W:" : ""}${round.sets.map(({ exercise, index }) => `${exercise.key}${index}`).join(" ")}`);
    // Bench: 80, a warm-up, then a drop set with nothing to drop from, which opens round 2. Row: two sets.
    const a = exercise("a", false, [{ ...emptySet(), kg: 80 }, { ...emptySet("warmup"), kg: 40 }, { ...emptySet("drop"), kg: 64 }]);
    const b = exercise("b", true, [{ ...emptySet(), kg: 60 }, { ...emptySet(), kg: 60 }]);
    expect(tags([a, b])).toEqual(["a0 b0", "W:a1", "a2 b1"]);
    // Copy on Row's set 2, or on the drop set itself (the Set tool's One more round copies that one): Bench's copy is a
    // working set, so it's a round of its own with Row's, not another drop set in round 2.
    for (const [key, index] of [["b", 1], ["a", 2]] as const) {
      const copied = copySet([a, b], key, index)!;
      expect(shape(copied.exercises)).toEqual(["80 W40 D64 64", "60 60 60"]);
      expect(copied.copies).toEqual([{ key: "a", at: 3 }, { key: "b", at: 2 }]);
      expect(tags(copied.exercises)).toEqual(["a0 b0", "W:a1", "a2 b1", "a3 b2"]);
    }
    // Straight sets: the copy goes after it as a working set too.
    expect(shape(copySet([exercise("c", false, [{ ...emptySet("warmup"), kg: 40 }, { ...emptySet("drop"), kg: 64 }])], "c", 1)!.exercises)).toEqual(["W40 D64 64"]);
    // A drop set that drops from the set before it still gets another one right after it.
    const chain = exercise("d", false, [{ ...emptySet(), kg: 80 }, { ...emptySet("drop"), kg: 64 }]);
    expect(shape(copySet([chain], "d", 1)!.exercises)).toEqual(["80 D64 D64"]);
  });

  it("ends a round only once its drop set is ticked too, so no rest comes between them", () => {
    const one = [exercise("a", false, [done(), { ...emptySet("drop") }, emptySet()])];
    expect(roundDone(one, "a", 0)).toBe(false);
    one[0].sets[1] = { ...done(), type: "drop" };
    expect(roundDone(one, "a", 1)).toBe(true);
  });

  it("joins an exercise to the one before, splits it off again, and leaves the first alone", () => {
    const list = [exercise("a"), exercise("b"), exercise("c")];
    const joined = toggleSuperset(list, "b");
    expect(keys(exerciseGroups(joined))).toEqual([["a", "b"], ["c"]]);
    expect(keys(exerciseGroups(toggleSuperset(joined, "c")))).toEqual([["a", "b", "c"]]);
    expect(keys(exerciseGroups(toggleSuperset(joined, "b")))).toEqual([["a"], ["b"], ["c"]]);
    expect(toggleSuperset(list, "a")).toEqual(list);
  });

  it("never supersets an exercise with itself, and splits one that ends up next to itself when saved", () => {
    const twice = [exercise("a"), { ...exercise("b"), exerciseId: "ex-a" }];
    expect(toggleSuperset(twice, "b")).toEqual(twice);
    expect(canJoin(twice[0], twice[1])).toBe(false);
    // A circuit A, B, A with B taken out leaves A joined to itself: saved, they'd come back as one exercise of 4 sets.
    const circuit = [exercise("a", false, [done(), done()]), exercise("b", true, [done()]), { ...exercise("c", true, [done(), done()]), exerciseId: "ex-a" }];
    const left = withoutExercise(circuit, 1).exercises;
    expect(apart(left).map((each) => !!each.superset)).toEqual([false, false]);
    const body = toRequest(workout(left), "Europe/Oslo");
    const back = fromSaved({ id: "w1", date: "2026-11-25", name: null, startedAt: null, endedAt: null, sets: body.sets.map((set) => ({ ...set })) });
    expect(back.exercises.map((each) => each.sets.length)).toEqual([2, 2]);
  });

  it("keeps the rest of a superset together when its first exercise goes", () => {
    const list = [exercise("z"), exercise("a"), exercise("b", true), exercise("c", true)];
    const { exercises, led } = withoutExercise(list, 1);
    expect(led).toBe(true);
    expect(keys(exerciseGroups(exercises))).toEqual([["z"], ["b", "c"]]);
    const middle = withoutExercise(list, 2);
    expect(middle.led).toBe(false);
    expect(keys(exerciseGroups(middle.exercises))).toEqual([["z"], ["a", "c"]]);
  });

  it("shares one block for a superset when saved, and reads it back", () => {
    const list = [
      exercise("a", false, [done()]),
      exercise("b", true, [done()]),
      exercise("c", false, [done(), done()]),
    ];
    const body = toRequest(workout(list), "Europe/Oslo");
    expect(body.sets.map((set) => [set.exerciseId, set.block])).toEqual([["ex-a", 0], ["ex-b", 0], ["ex-c", 1], ["ex-c", 1]]);
    const back = fromSaved({ id: "w1", date: "2026-11-25", name: null, startedAt: null, endedAt: null, sets: body.sets.map((set) => ({ ...set })) });
    expect(back.exercises.map((each) => [each.exerciseId, !!each.superset, each.sets.length])).toEqual([["ex-a", false, 1], ["ex-b", true, 1], ["ex-c", false, 2]]);
  });

  it("keeps a swapped exercise in its superset", () => {
    const b = exercise("b", true, [done(), emptySet()]);
    const { keep, next } = swapExercise(b, "ex-x", "e9");
    expect(keep?.superset).toBe(true);
    expect(next.superset).toBe(true);
    // The first of a superset swapped part-way: the new one leads the run, the done sets stand alone.
    const a = exercise("a", false, [done(), emptySet()]);
    const swapped = swapExercise(a, "ex-x", "e9");
    expect(keys(exerciseGroups([swapped.keep!, swapped.next, b]))).toEqual([["a"], ["e9", "b"]]);
  });
});
