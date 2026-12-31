import { describe, expect, it } from "vitest";
import type { ExerciseItem } from "../src/lib/exercises";
import {
  asOwn,
  asSent,
  asShown,
  growLine,
  growsTag,
  muscleSets,
  setChangesLine,
  setsByWeek,
  setsByWeekText,
  stepLine,
  unmetLine,
  volumeRows,
  workoutGrowLine,
} from "../src/lib/growth";
import { answersOf, nextLine, onlyKeptChanged, remakes, upNext, weekSets, type Plan, type PlanExercise, type PlanWorkout } from "../src/lib/plan";

const ex = (exerciseId: string, sets: number, more: Partial<PlanExercise> = {}): PlanExercise =>
  ({ exerciseId, sets, repMin: 8, repMax: 12, seconds: null, restSeconds: 90, ...more });
const workout = (name: string, exercises: PlanExercise[], minutes = 60): PlanWorkout => ({ id: name, name, minutes, exercises });

const LIBRARY: Record<string, Pick<ExerciseItem, "id" | "name" | "category" | "primaryMuscles" | "secondaryMuscles">> = {
  bench: { id: "bench", name: "Bench Press", category: "strength", primaryMuscles: ["chest"], secondaryMuscles: ["triceps", "shoulders"] },
  curl: { id: "curl", name: "Curl", category: "strength", primaryMuscles: ["biceps"], secondaryMuscles: ["forearms"] },
  row: { id: "row", name: "Row", category: "strength", primaryMuscles: ["middle-back"], secondaryMuscles: ["lats", "biceps"] },
  pulldown: { id: "pulldown", name: "Pulldown", category: "strength", primaryMuscles: ["lats"], secondaryMuscles: ["biceps"] },
  pushdown: { id: "pushdown", name: "Pushdown", category: "strength", primaryMuscles: ["triceps"], secondaryMuscles: [] },
  run: { id: "run", name: "Run", category: "cardio", primaryMuscles: ["quadriceps"], secondaryMuscles: [] },
};
const find = (id: string) => LIBRARY[id] as ExerciseItem | undefined;
const nameOf = (id: string) => LIBRARY[id]?.name ?? id;

describe("sets the app shows", () => {
  it("shows the lean in the sets, and sends it back off", () => {
    const raw = { workouts: [workout("A", [ex("bench", 3, { lean: 1, grow: 1 }), ex("pushdown", 3, { lean: -1 }), ex("curl", 3)])] };
    const shown = asShown(raw);
    expect(shown.workouts[0].exercises.map((item) => item.sets)).toEqual([4, 2, 3]);
    // What came from the server stays as it was (it's kept for offline use).
    expect(raw.workouts[0].exercises.map((item) => item.sets)).toEqual([3, 3, 3]);
    expect(asSent(shown.workouts[0].exercises[0])).toEqual(ex("bench", 3));
    expect(asSent({ ...shown.workouts[0].exercises[1], sets: 4 })).toEqual(ex("pushdown", 5));
    expect(asSent(ex("curl", 3, { added: true }))).toEqual(ex("curl", 3, { added: true }));
    // A rest cut for room goes back to the rest as made.
    const cut = asSent({ ...ex("row", 3), restSeconds: 135, restCut: 15 });
    expect(cut.restSeconds).toBe(150);
    expect(cut).not.toHaveProperty("restCut");
  });

  it("an exercise a priority brought in is the person's own once swapped, with the sets it shows", () => {
    const [few, more, own] = asShown({ workouts: [workout("A", [
      ex("curl", 3, { lean: -1, added: true }), ex("pushdown", 3, { lean: 1, added: true }), ex("bench", 3, { lean: -1 }),
    ])] }).workouts[0].exercises;
    expect(asSent(asOwn(few))).toEqual(ex("curl", 2));
    // The set the priority added on top is worked out again on save.
    expect(asSent(asOwn(more))).toEqual(ex("pushdown", 3));
    expect(asOwn(own)).toBe(own);
  });

  it("a workout without priorities is the same object", () => {
    const plain = workout("A", [ex("bench", 3)]);
    expect(asShown({ workouts: [plain] }).workouts[0]).toBe(plain);
  });
});

describe("sets by week", () => {
  it("steps up at each step week, never past 6 (or the sets, if more)", () => {
    const bench = ex("bench", 4, { grow: 1 });
    expect([1, 2, 3, 4, 5].map((week) => weekSets(bench, false, week, [3, 5]))).toEqual([4, 4, 5, 5, 6]);
    expect(weekSets(ex("bench", 4, { grow: 2 }), false, 5, [3, 5])).toBe(6);
    expect(weekSets(ex("bench", 7, { grow: 1 }), false, 5, [3, 5])).toBe(7);
    expect(weekSets(ex("bench", 3), false, 5, [3, 5])).toBe(3);
    // A lighter week halves the week's own sets, steps or not.
    expect(weekSets(bench, true, 6, [3, 5])).toBe(2);
    expect(setsByWeek(bench, [3, 5])).toEqual([4, 5, 6]);
    expect(setsByWeek(bench, [3, 4, 5])).toEqual([4, 5, 6]);
    expect(setsByWeek(bench, [])).toEqual([4]);
    expect(setsByWeekText(bench, [3, 5])).toBe("4 → 5 → 6");
    expect(setsByWeekText(ex("curl", 1), [3, 5])).toBe("1 set");
  });

  it("lists a workout's growing exercises", () => {
    const a = workout("Upper A", [ex("bench", 4, { grow: 1 }), ex("row", 3), ex("curl", 3, { grow: 1 })]);
    expect(workoutGrowLine(a, [3, 5], nameOf)).toBe("Bench Press 4 → 5 → 6 · Curl 3 → 4 → 5");
    expect(workoutGrowLine(a, [], nameOf)).toBe("");
  });
});

const PLAN: Plan = {
  id: "p", goal: "muscle", weekdays: [0, 1, 3, 4], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], easeIn: false,
  split: "upper_lower", warmUp: false, coolDown: false, blockWeeks: 6, startDate: "2026-11-02", updatedAt: "", lastPosition: null,
  workouts: [workout("Upper A", [ex("bench", 4, { grow: 1 }), ex("row", 3), ex("curl", 3, { grow: 1 })]), workout("Lower A", [ex("run", 1)])],
  priorities: ["group:chest", "muscle:biceps"], stepWeeks: [3, 5],
};

describe("Up next in a plan that grows", () => {
  it("says the step in a step week, for the sets this workout gains", () => {
    expect(stepLine(PLAN, { workout: PLAN.workouts[0], week: 3, lighter: false })).toBe("+2 sets on chest and biceps");
    expect(stepLine(PLAN, { workout: PLAN.workouts[0], week: 4, lighter: false })).toBe("");
    expect(stepLine(PLAN, { workout: PLAN.workouts[0], week: 6, lighter: true })).toBe("");
    expect(stepLine(PLAN, { workout: PLAN.workouts[1], week: 3, lighter: false })).toBe("");
    expect(stepLine({ ...PLAN, priorities: ["area:upper"] }, { workout: PLAN.workouts[0], week: 3, lighter: false })).toBe("");
    expect(stepLine({ ...PLAN, stepWeeks: [3, 4, 5] }, { workout: workout("X", [ex("bench", 4, { grow: 1 })]), week: 4, lighter: false })).toBe("+1 set on chest and biceps");
    // On a cut, a week that would have stepped up says it holds; other weeks say nothing.
    const cut = { ...PLAN, stepWeeks: [], diet: "cut" as const };
    expect(stepLine(cut, { workout: PLAN.workouts[0], week: 3, lighter: false })).toBe("steps hold while you cut");
    expect(stepLine(cut, { workout: PLAN.workouts[0], week: 4, lighter: false })).toBe("");
    expect(stepLine(cut, { workout: PLAN.workouts[1], week: 3, lighter: false })).toBe("");
  });

  it("counts the week's sets in its line, and starts the workout with them", () => {
    // Week 3 of the plan: 4 days a week, so the 9th workout.
    const next = upNext({ ...PLAN, lastPosition: 7 })!;
    expect(next.week).toBe(3);
    expect(next.stepWeeks).toEqual([3, 5]);
    expect(nextLine(next)).toBe("3 exercises · 12 sets · ~60 min");
    expect(nextLine(upNext({ ...PLAN, lastPosition: -1 })!)).toBe("3 exercises · 10 sets · ~60 min");
  });
});

describe("the plan's line on what grows", () => {
  it("words the picks and the steps", () => {
    expect(growLine(PLAN)).toBe("Grows chest and biceps: sets step up in weeks 3 and 5.");
    expect(growLine({ ...PLAN, stepWeeks: [] })).toBe("Grows chest and biceps: sets hold this block, after Too much.");
    // Growth follows the diet: a cut holds the steps (from the start, or where it began), a gain takes one more.
    expect(growLine({ ...PLAN, stepWeeks: [], diet: "cut" })).toBe("Grows chest and biceps: sets hold while you cut, and step up again at maintenance or more.");
    expect(growLine({ ...PLAN, stepWeeks: [3], diet: "cut" })).toBe("Grows chest and biceps: sets step up in week 3, then hold while you cut.");
    expect(growLine({ ...PLAN, stepWeeks: [3, 4, 5], diet: "bulk" })).toBe("Grows chest and biceps: sets step up in weeks 3, 4 and 5, a step more while you gain.");
    expect(growLine({ priorities: ["area:upper", "group:legs"], stepWeeks: [3, 4, 5] })).toBe("Grows legs and leans toward upper body: sets step up in weeks 3, 4 and 5.");
    expect(growLine({ priorities: ["area:front"] })).toBe("Leans toward front of body: more sets there, fewer elsewhere.");
    expect(growLine({ priorities: [] })).toBe("");
    expect(unmetLine({ unmet: ["traps"] })).toBe("No exercise for traps fits your equipment or time.");
    expect(unmetLine({})).toBe("");
    expect(growsTag(["muscle:biceps", "group:chest"])).toBe(" · grows chest, biceps");
    expect(growsTag(undefined)).toBe("");
  });
});

describe("sets a week per muscle", () => {
  // Upper A and Lower A over 4 days: each comes round twice a week.
  it("counts main muscles in full and helping ones half, as often as the workout comes round", () => {
    expect(muscleSets(PLAN.workouts, 4, "chest", 1, [3, 5], find)).toBe(8);
    expect(muscleSets(PLAN.workouts, 4, "chest", 5, [3, 5], find)).toBe(12);
    // Biceps: curls 3, and half the row's 3.
    expect(muscleSets(PLAN.workouts, 4, "biceps", 1, [3, 5], find)).toBe(9);
    // Back is the most of the lats and the middle back; a run doesn't count.
    expect(muscleSets(PLAN.workouts, 4, "back", 1, [3, 5], find)).toBe(6);
    expect(muscleSets(PLAN.workouts, 4, "quads", 1, [3, 5], find)).toBe(0);
  });

  it("compares each grown muscle, and an area with the rest", () => {
    const before = [workout("Upper A", [ex("bench", 3), ex("row", 3), ex("curl", 3)]), workout("Lower A", [ex("run", 1)])];
    const rows = volumeRows(
      { workouts: before, days: 4, stepWeeks: [] },
      { workouts: PLAN.workouts, days: 4, stepWeeks: [3, 5] },
      PLAN.priorities!,
      find,
    );
    expect(rows).toEqual([
      { label: "Chest", now: "6", next: "8 → 12" },
      { label: "Biceps", now: "9", next: "9 → 13" },
    ]);
    const area = volumeRows({ workouts: before, days: 4, stepWeeks: [] }, { workouts: before, days: 4, stepWeeks: [] }, ["area:upper"], find);
    expect(area.map((row) => row.label)).toEqual(["Upper body, each", "The rest, each"]);
  });

  it("lists the sets that change in a workout", () => {
    const was = workout("Upper A", [ex("bench", 3), ex("row", 3), ex("curl", 3), ex("pushdown", 3)]);
    const now = workout("Upper A", [ex("bench", 4), ex("curl", 4), ex("row", 3), ex("pushdown", 2)]);
    expect(setChangesLine(was, now, nameOf)).toBe("Bench Press 3 → 4 · Curl 3 → 4 · Pushdown 3 → 2");
    expect(setChangesLine(was, now, nameOf, 2)).toBe("Bench Press 3 → 4 · 2 more");
    expect(setChangesLine(undefined, now, nameOf)).toBe("");
  });
});

describe("priorities keep the workouts", () => {
  it("a change of priorities alone keeps the workouts and their edits", () => {
    const answers = answersOf(PLAN);
    expect(onlyKeptChanged(answers, { ...answers, priorities: [] })).toBe(true);
    expect(onlyKeptChanged(answers, { ...answers, priorities: ["muscle:biceps", "group:chest"] })).toBe(false);
    expect(remakes(PLAN, "upper_lower", { ...answers, priorities: ["area:lower"] })).toBe(false);
    expect(remakes(PLAN, "upper_lower", { ...answers, priorities: ["area:lower"], minutes: 45 })).toBe(true);
  });
});
