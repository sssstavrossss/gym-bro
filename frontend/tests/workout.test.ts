import { describe, expect, it } from "vitest";
import {
  clock,
  currentExercise,
  emptySet,
  exerciseSummary,
  finished,
  formatSet,
  fromSaved,
  historyLine,
  shortDay,
  measureFields,
  restLeft,
  restSeconds,
  setHints,
  swapExercise,
  toggleSet,
  toRequest,
  undoneSets,
  workoutStatus,
  workoutTotals,
  type DraftExercise,
  type DraftSet,
  type DraftWorkout,
  type SavedSet,
  type SetType,
} from "../src/lib/workout";
import { dropKg } from "../src/lib/dropSets";

const now = new Date("2026-11-25T17:30:00Z");

function saved(kg: number | null, reps: number | null, type: SavedSet["type"] = "working"): SavedSet {
  return { exerciseId: "barbell-squat", block: 0, type, kg, reps, rir: 2, seconds: null, metres: null, calories: null, doneAt: "2026-11-23T17:00:00Z" };
}

function exercise(key: string, sets = [emptySet(), emptySet()]): DraftExercise {
  return { key, exerciseId: "barbell-squat", sets };
}

function workout(exercises: DraftExercise[]): DraftWorkout {
  return { id: "w1", date: "2026-11-25", startedAt: "2026-11-25T17:00:00.000Z", endedAt: null, name: null, exercises, restEndsAt: null, restFor: 0 };
}

describe("measureFields", () => {
  it("asks for what each measure records, in typing order", () => {
    expect(measureFields("weight_reps")).toEqual(["kg", "reps", "rir"]);
    expect(measureFields("reps")).toEqual(["reps", "rir"]);
    expect(measureFields("time")).toEqual(["seconds"]);
    expect(measureFields("distance_time")).toEqual(["metres", "seconds"]);
    expect(measureFields("weight_distance")).toEqual(["kg", "metres"]);
  });
});

describe("hints and ticking", () => {
  const last = [saved(40, 10, "warmup"), saved(80, 8), saved(80, 7)];

  it("hints last time's matching working set, skipping warm-ups on both sides", () => {
    const squat = exercise("a", [emptySet("warmup"), emptySet(), emptySet(), emptySet()]);
    expect(setHints(squat, 1, last).kg).toBe(80);
    expect(setHints(squat, 2, last).reps).toBe(7);
    // Past the end of last time: its final set.
    expect(setHints(squat, 3, last).reps).toBe(7);
  });

  it("hints the set before once that one is done", () => {
    const squat = exercise("a", [{ ...emptySet(), kg: 85, reps: 6, rir: 1, doneAt: now.toISOString() }, emptySet()]);
    expect(setHints(squat, 1, last)).toMatchObject({ kg: 85, reps: 6, rir: 1 });
    expect(setHints(exercise("b"), 0, [])).toEqual({ kg: null, reps: null, rir: null, seconds: null, metres: null });
  });

  it("a blank drop set hints about 80% of the set above, the same reps, at RIR 0, not the working set's numbers", () => {
    const done = { ...emptySet(), kg: 80, reps: 8, rir: 1, doneAt: now.toISOString() };
    const squat = exercise("a", [done, emptySet("drop"), emptySet("drop")]);
    expect(setHints(squat, 1, [])).toMatchObject({ kg: 65, reps: 8, rir: 0 });
    // A second drop goes down from the first.
    expect(setHints(squat, 2, [])).toMatchObject({ kg: 52.5, reps: 8, rir: 0 });
  });

  it("a drop set hints last time's drop in the same place, as the same share of today's working weight", () => {
    const before = [saved(40, 10, "warmup"), saved(80, 8), saved(60, 10, "drop"), saved(80, 7), saved(80, 6)];
    const done = { ...emptySet(), kg: 90, reps: 8, rir: 1, doneAt: now.toISOString() };
    const squat = exercise("a", [emptySet("warmup"), done, emptySet("drop"), emptySet(), emptySet("drop")]);
    // 60 of 80 last time is 75% of today's 90: 67.5 kg, with last time's 10 reps.
    expect(setHints(squat, 2, before)).toMatchObject({ kg: 67.5, reps: 10, rir: 0 });
    // Set 2 had no drop last time: 80% of the set above it.
    expect(setHints(squat, 4, before).kg).toBe(dropKg(setHints(squat, 3, before).kg));
  });

  it("a drop set of a set logged without a weight hints none, also when last time's drop had one (#532)", () => {
    const at80 = { ...emptySet(), kg: 80, reps: 8, doneAt: now.toISOString() };
    const bare = { ...emptySet(), reps: 8, doneAt: now.toISOString() };
    expect(setHints(exercise("a", [at80, bare, emptySet("drop")]), 2, [])).toMatchObject({ kg: null, reps: 8 });
    const before = [saved(80, 8), saved(60, 10, "drop")];
    expect(setHints(exercise("a", [bare, emptySet("drop")]), 1, before)).toMatchObject({ kg: null, reps: 10 });
    // One drop further with a weight of its own to go down from.
    const drop = { ...emptySet("drop"), kg: 50, reps: 8, doneAt: now.toISOString() };
    expect(setHints(exercise("a", [bare, drop, emptySet("drop")]), 2, [...before, saved(45, 10, "drop")]).kg).toBe(40);
    // Not logged yet, with no weight last time either: last time's drop is all there is to go on.
    expect(setHints(exercise("a", [emptySet(), emptySet("drop")]), 1, [saved(null, 8), saved(60, 10, "drop")]).kg).toBe(60);
  });

  it("working sets line up with last time's working sets, whatever drop sets either had", () => {
    const before = [saved(80, 8), saved(60, 10, "drop"), saved(82.5, 7)];
    const squat = exercise("a", [emptySet(), emptySet()]);
    expect(setHints(squat, 1, before)).toMatchObject({ kg: 82.5, reps: 7 });
    // After a drop done today, the next working set doesn't take the drop's lighter weight.
    const today = exercise("a", [{ ...emptySet(), kg: 80, reps: 8, doneAt: now.toISOString() }, { ...emptySet("drop"), kg: 60, reps: 10, doneAt: now.toISOString() }, emptySet()]);
    expect(setHints(today, 2, before).kg).toBe(80);
  });

  it("hints a plan circuit's distance and set reps, with no reps in reserve", () => {
    const target = { repMin: null, repMax: null, seconds: null, metres: 1000, rir: 2, restSeconds: 0, circuit: true };
    const run = { ...exercise("r", [emptySet()]), exerciseId: "run", target };
    expect(setHints(run, 0, [])).toMatchObject({ metres: 1000, rir: null });
    const wall = { ...exercise("w", [emptySet()]), exerciseId: "wall-ball", target: { ...target, metres: null, repMin: 20, repMax: 20 } };
    expect(setHints(wall, 0, [])).toMatchObject({ reps: 20, metres: null, rir: null });
  });

  it("hints the suggested weight and each working set's reps until one is done today, and not after a warm-up", () => {
    const squat = exercise("a", [emptySet("warmup"), emptySet(), emptySet()]);
    const up = { kg: 82.5, reps: [10, 9] };
    expect(setHints(squat, 0, last, up)).toMatchObject({ kg: 80, reps: 8 });
    expect(setHints(squat, 1, last, up)).toMatchObject({ kg: 82.5, reps: 10 });
    expect(setHints(squat, 2, last, up)).toMatchObject({ kg: 82.5, reps: 9 });
    squat.sets[0] = { ...squat.sets[0], kg: 40, reps: 10, doneAt: now.toISOString() };
    expect(setHints(squat, 1, last, up)).toMatchObject({ kg: 82.5, reps: 10 });
    // A set past the suggestion's takes its last reps; one with none keeps last time's.
    expect(setHints(exercise("c", [emptySet(), emptySet(), emptySet()]), 2, last, up)).toMatchObject({ kg: 82.5, reps: 9 });
    expect(setHints(squat, 2, last, { kg: 80, reps: [] })).toMatchObject({ kg: 80, reps: 7 });
    squat.sets[1] = { ...squat.sets[1], kg: 85, reps: 5, doneAt: now.toISOString() };
    expect(setHints(squat, 2, last, up)).toMatchObject({ kg: 85, reps: 5 });
  });

  it("ticking fills empty fields from hints and keeps typed ones; ticking again undoes it", () => {
    const typed = { ...emptySet(), reps: 9 };
    const done = toggleSet(typed, { kg: 80, reps: 8, rir: 2, seconds: null, metres: null }, ["kg", "reps", "rir"], now);
    expect(done).toMatchObject({ kg: 80, reps: 9, rir: 2, doneAt: now.toISOString() });
    expect(toggleSet(done, { kg: 1, reps: 1, rir: 1, seconds: null, metres: null }, ["kg", "reps", "rir"], now)).toMatchObject({ kg: 80, reps: 9, doneAt: null });
  });
});

describe("totals and finishing", () => {
  const done = now.toISOString();
  const draft = workout([
    exercise("a", [{ ...emptySet("warmup"), kg: 40, reps: 10, doneAt: done }, { ...emptySet(), kg: 80, reps: 8, doneAt: done }, emptySet()]),
    exercise("b", [emptySet()]),
  ]);

  it("counts ticked sets that aren't warm-ups", () => {
    expect(workoutTotals(draft)).toEqual({ sets: 1, ticked: 1, plannedSets: 3, volumeKg: 640, metres: 0 });
    expect(undoneSets(draft)).toBe(2);
    expect(currentExercise(draft)).toBe("a");
  });

  it("a ticked drop set counts half a set, whole toward volume; the status still counts it as one ticked", () => {
    const done = now.toISOString();
    const lifted = workout([exercise("a", [{ ...emptySet(), kg: 80, reps: 8, doneAt: done }, { ...emptySet("drop"), kg: 60, reps: 10, doneAt: done }, emptySet()])]);
    expect(workoutTotals(lifted)).toMatchObject({ sets: 1.5, ticked: 2, plannedSets: 3, volumeKg: 1240 });
    expect(workoutStatus(lifted, Date.parse("2026-11-25T17:10:00Z"))).toMatch(/· 2 of 3 sets$/);
  });

  it("Finish keeps only ticked sets and drops empty exercises", () => {
    const end = finished(draft, now);
    expect(end.endedAt).toBe(now.toISOString());
    expect(end.exercises.map((e) => e.key)).toEqual(["a"]);
    expect(end.exercises[0].sets).toHaveLength(2);
  });

  it("saves a drop set that only the ticked sets leave with nothing to drop from as a working set, numbers and tick kept (#454)", () => {
    const at = now.toISOString();
    const tick = (type: SetType, kg: number): DraftSet => ({ ...emptySet(type), kg, reps: 8, doneAt: at });
    // The set each drop set drops from isn't ticked: one is left after a warm-up, the other first.
    const saved = finished(workout([exercise("a", [tick("warmup", 40), emptySet(), tick("drop", 60)]), exercise("b", [emptySet(), tick("drop", 50)])]), now);
    expect(saved.exercises.map((each) => each.sets)).toEqual([[tick("warmup", 40), tick("working", 60)], [tick("working", 50)]]);
    // A drop set whose set is ticked too stays one.
    const chain = finished(workout([exercise("a", [tick("working", 80), tick("drop", 60), emptySet("drop")])]), now);
    expect(chain.exercises[0].sets.map((set) => set.type)).toEqual(["working", "drop"]);
  });

  it("sends each exercise as its own block, sets in order", () => {
    const body = toRequest(workout([exercise("a", [{ ...emptySet(), kg: 80, reps: 8, doneAt: done }]), { key: "b", exerciseId: "pullups", sets: [{ ...emptySet(), reps: 10, doneAt: done }] }]), "Europe/Oslo");
    expect(body).toMatchObject({ date: "2026-11-25", timeZone: "Europe/Oslo", kind: null, status: "done" });
    expect(body.sets.map((set) => [set.exerciseId, set.block, set.kg, set.reps])).toEqual([["barbell-squat", 0, 80, 8], ["pullups", 1, null, 10]]);
  });
});

describe("rest", () => {
  const base = { category: "strength", measure: "weight_reps" as const, primaryMuscles: ["quadriceps"], equipment: "barbell" };
  it("rests by group: barbell compounds 3:00, other compounds 2:30, isolation 1:45, core 1:30, none after cardio", () => {
    expect(restSeconds({ ...base, mechanic: "compound" })).toBe(180);
    expect(restSeconds({ ...base, mechanic: "compound", primaryMuscles: ["chest"] })).toBe(180);
    expect(restSeconds({ ...base, mechanic: "compound", equipment: "dumbbell" })).toBe(150);
    expect(restSeconds({ ...base, mechanic: "compound", equipment: "body only", primaryMuscles: ["lats"] })).toBe(150);
    expect(restSeconds({ ...base, mechanic: "isolation", primaryMuscles: ["quadriceps"], equipment: "machine" })).toBe(105);
    expect(restSeconds({ ...base, mechanic: "isolation", primaryMuscles: ["biceps"] })).toBe(105);
    expect(restSeconds({ ...base, mechanic: "compound", primaryMuscles: ["abdominals"], equipment: "other" })).toBe(90);
    expect(restSeconds({ ...base, category: "cardio", mechanic: null, measure: "distance_time" })).toBe(0);
    expect(restSeconds({ ...base, mechanic: null, measure: "time" })).toBe(0);
  });

  it("counts down to zero", () => {
    expect(restLeft({ restEndsAt: null }, now.getTime())).toBeNull();
    expect(restLeft({ restEndsAt: "2026-11-25T17:31:30Z" }, now.getTime())).toBe(90);
    expect(restLeft({ restEndsAt: "2026-11-25T17:29:00Z" }, now.getTime())).toBe(0);
  });
});

describe("words and typing", () => {
  it("writes sets the way each measure reads", () => {
    const set = { kg: 82.5, reps: 8, rir: 2, seconds: 90, metres: 500 };
    expect(formatSet(set, "weight_reps")).toBe("82.5 × 8");
    expect(formatSet({ ...set, kg: null }, "weight_reps")).toBe("8 reps");
    expect(formatSet(set, "reps")).toBe("8 reps");
    expect(formatSet(set, "time")).toBe("1:30");
    expect(formatSet(set, "distance_time")).toBe("500 m · 1:30");
    expect(formatSet({ ...set, metres: 20 }, "weight_distance")).toBe("82.5 kg · 20 m");
    expect(formatSet({ kg: null, reps: null, rir: null, seconds: null, metres: null }, "time")).toBe("—");
    expect(clock(3723)).toBe("1:02:03");
  });

});

describe("exerciseSummary", () => {
  const done = (kg: number | null, reps: number, type: "working" | "warmup" = "working") =>
    ({ ...emptySet(type), kg, reps, doneAt: now.toISOString() });

  it("says the weight once when it held, and leaves out warm-ups and undone sets", () => {
    expect(exerciseSummary([done(40, 10, "warmup"), done(80, 10), done(80, 10), done(80, 9), emptySet()], "weight_reps")).toBe("80 kg × 10, 10, 9");
  });

  it("lists each set when the weight changed, and is empty when nothing is done", () => {
    expect(exerciseSummary([done(80, 10), done(82.5, 8)], "weight_reps")).toBe("80 × 10, 82.5 × 8");
    expect(exerciseSummary([done(null, 12)], "reps")).toBe("12 reps");
    expect(exerciseSummary([emptySet()], "weight_reps")).toBe("");
  });
});

describe("workoutStatus", () => {
  it("shows the time it has run and the sets ticked off", () => {
    const one = workout([exercise("e1", [{ ...emptySet(), doneAt: now.toISOString() }])]);
    expect(workoutStatus(one, now.getTime())).toBe("30:00 · 1 of 1 set");
    expect(workoutStatus(workout([exercise("e1")]), now.getTime() + 3_600_000)).toBe("1:30:00 · 0 of 2 sets");
  });
});

describe("past workouts", () => {
  it("turns a saved workout back into exercises by block, keeping the same exercise twice apart", () => {
    const draft = fromSaved({
      id: "w9", date: "2026-11-23", name: null, startedAt: null, endedAt: null,
      sets: [saved(60, 10), saved(60, 9), { ...saved(20, 12), exerciseId: "plank", block: 1 }, { ...saved(70, 5), block: 2 }],
    });
    expect(draft.exercises.map((e) => [e.key, e.exerciseId, e.sets.length])).toEqual([["e1", "barbell-squat", 2], ["e2", "plank", 1], ["e3", "barbell-squat", 1]]);
    expect(draft.exercises[0].sets[1]).toMatchObject({ kg: 60, reps: 9, type: "working", doneAt: "2026-11-23T17:00:00Z" });
    expect(toRequest(draft, "Europe/Oslo").sets.map((set) => set.block)).toEqual([0, 0, 1, 2]);
  });

  it("tells the account which exercises were lighter, and leaves what it has alone on an edit", () => {
    const target = { repMin: 6, repMax: 10, seconds: null, rir: 4, restSeconds: 120 };
    const lifts = [{ ...exercise("squat"), target: { ...target, lighter: true } }, { ...exercise("row"), exerciseId: "row", target }];
    expect(toRequest(workout(lifts), "UTC").lighter).toEqual(["barbell-squat"]);
    expect(toRequest(workout([exercise("squat")]), "UTC").lighter).toEqual([]);
    // A saved workout has no targets: what the account said goes back, and nothing when it didn't know.
    const kept = { id: "w9", date: "2026-11-23", name: null, startedAt: null, endedAt: null, sets: [saved(60, 10)] };
    expect(toRequest(fromSaved({ ...kept, lighter: ["barbell-squat"] }), "UTC").lighter).toEqual(["barbell-squat"]);
    expect(toRequest(fromSaved(kept), "UTC").lighter).toBeNull();
  });

  it("names the day and sums up a history row", () => {
    expect(shortDay("2026-11-23")).toBe("Mon 23 Nov");
    const name = (id: string) => ({ a: "Squat", b: "Bench", c: "Row", d: "Curl" })[id] ?? id;
    expect(historyLine({ exercises: ["a", "b", "c", "d"], sets: 12, volumeKg: 4560.5 }, name)).toBe("Squat, Bench +2 · 12 sets · 4,561 kg");
    expect(historyLine({ exercises: ["a"], sets: 1, volumeKg: 0 }, name)).toBe("Squat · 1 set");
  });

  it("keeps a plan workout's link through an edit, and saves a skipped one as skipped", () => {
    const draft = fromSaved({
      id: "w", date: "2026-11-25", name: "Upper A", startedAt: null, endedAt: null, sets: [], status: "skipped", planWorkoutId: "p1", sequencePosition: 4,
    });
    expect(draft.plan).toEqual({ workoutId: "p1", position: 4 });
    const body = toRequest(draft, "UTC");
    expect(body).toMatchObject({ status: "skipped", planWorkoutId: "p1", sequencePosition: 4 });
    // Sets added to a skipped workout make it done.
    draft.exercises.push({ key: "e1", exerciseId: "a", sets: [{ ...emptySet(), reps: 5, doneAt: "2026-11-25T10:00:00Z" }] });
    expect(toRequest(draft, "UTC").status).toBe("done");
    expect(historyLine({ exercises: [], sets: 0, volumeKg: 0, status: "skipped" }, (id) => id)).toBe("Skipped");
  });

  it("keeps whose turn a plan workout took through an edit", () => {
    const draft = fromSaved({
      id: "w", date: "2026-11-25", name: "Upper B", startedAt: null, endedAt: null, sets: [], planWorkoutId: "p3", planTurnId: "p2", sequencePosition: 4,
    });
    expect(draft.plan).toEqual({ workoutId: "p3", position: 4, turnId: "p2" });
    expect(toRequest(draft, "UTC")).toMatchObject({ planWorkoutId: "p3", planTurnId: "p2", sequencePosition: 4 });
    expect(toRequest({ ...draft, plan: { workoutId: "p2", position: 4 } }, "UTC").planTurnId).toBeNull();
  });

  it("hints this week's reps in reserve and a hold's target from the plan", () => {
    const exercise = { key: "e1", exerciseId: "a", sets: [emptySet()], target: { repMin: 6, repMax: 10, seconds: null, rir: 2, restSeconds: 120 } };
    const last = [{ exerciseId: "a", block: 0, type: "working" as const, kg: 80, reps: 8, rir: 3, seconds: null, metres: null, calories: null, doneAt: null }];
    expect(setHints(exercise, 0, last)).toMatchObject({ kg: 80, reps: 8, rir: 2 });
    const hold = { ...exercise, target: { ...exercise.target, repMin: null, repMax: null, seconds: 45 } };
    expect(setHints(hold, 0, [])).toMatchObject({ seconds: 45 });
  });
});

describe("swapping an exercise", () => {
  const target = { repMin: 6, repMax: 10, seconds: null, rir: 2, restSeconds: 180, easing: false };
  const done = { ...emptySet(), kg: 100, reps: 8, doneAt: "2026-11-25T18:00:00Z" };

  it("moves every set, emptied, when nothing is ticked, and keeps the target", () => {
    const from = { key: "e1", exerciseId: "barbell-squat", target, sets: [emptySet("warmup"), { ...emptySet(), kg: 100 }, emptySet()] };
    const { keep, next } = swapExercise(from, "leg-press", "e9");
    expect(keep).toBeNull();
    expect(next).toEqual({ key: "e1", exerciseId: "leg-press", target, sets: [emptySet("warmup"), emptySet(), emptySet()] });
  });

  it("leaves ticked sets with the old exercise and moves the rest", () => {
    const from = { key: "e1", exerciseId: "barbell-squat", sets: [done, emptySet(), emptySet()] };
    const { keep, next } = swapExercise(from, "leg-press", "e9");
    expect(keep).toEqual({ ...from, sets: [done] });
    expect(next).toEqual({ key: "e9", exerciseId: "leg-press", target: null, sets: [emptySet(), emptySet()] });
  });

  it("gives as many sets again when all were ticked", () => {
    const { next } = swapExercise({ key: "e1", exerciseId: "barbell-squat", sets: [done, done] }, "leg-press", "e9");
    expect(next.sets).toEqual([emptySet(), emptySet()]);
  });

  it("makes a drop set left with nothing to drop from a working set, on either exercise (#452)", () => {
    const swap = (...sets: DraftSet[]) => {
      const { keep, next } = swapExercise({ key: "e1", exerciseId: "barbell-squat", sets }, "leg-press", "e9");
      return { keep: keep?.sets.map((set) => set.type), next: next.sets.map((set) => set.type) };
    };
    const tick = (type: SetType) => ({ ...done, type });
    // The new exercise: a drop set first, or right after a warm-up.
    expect(swap(done, emptySet("drop"), emptySet()).next).toEqual(["working", "working"]);
    expect(swap(emptySet("warmup"), done, emptySet("drop")).next).toEqual(["warmup", "working"]);
    expect(swap(done, tick("drop"), emptySet("drop")).next).toEqual(["working"]);
    // The old exercise, its ticked drop set kept with its numbers and tick.
    const { keep } = swapExercise({ key: "e1", exerciseId: "barbell-squat", sets: [tick("warmup"), emptySet(), tick("drop")] }, "leg-press", "e9");
    expect(keep?.sets).toEqual([tick("warmup"), done]);
    // A drop set that still has a set to drop from stays one.
    expect(swap(done, emptySet(), emptySet("drop"))).toEqual({ keep: ["working"], next: ["working", "drop"] });
    expect(swap(done, tick("drop"), emptySet()).keep).toEqual(["working", "drop"]);
  });
});
