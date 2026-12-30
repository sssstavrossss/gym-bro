import { beforeEach, describe, expect, it } from "vitest";
import type { WorkoutSummary } from "../src/api";
import type { LifeEntry } from "../src/lib/life";
import type { Plan } from "../src/lib/plan";
import { planDays, type PlanFacts } from "../src/lib/planDays";
import { raceWindows } from "../src/lib/race";
import type { DraftWorkout } from "../src/lib/workout";
import { life } from "../src/state/life";
import { keepPlans } from "../src/state/plan";
import * as state from "../src/state/sideBySide";
import { discardWorkout, startPlanWorkout, workout, workoutHistory } from "../src/state/workout";
import { nextWorkouts } from "../src/rules/nextWorkout";

// A running plan's days (docs/training.md → Several plans), from what's known and from the app's state. Today is
// Tuesday 15 December 2026; the plan trains Monday, Wednesday and Friday, and Lower A is heavy on the legs.
const TODAY = "2026-12-15";
const NAMES = ["Lower A", "Upper A", "Lower B"];
const lift = (exerciseId: string) => ({ exerciseId, sets: 4, repMin: 6, repMax: 10, seconds: null, restSeconds: 120, grow: 0 });
const gym = (over: Partial<Plan> = {}): Plan => ({
  id: "Gym", kind: "gym", name: "Gym", split: "custom", goal: "muscle", weekdays: [0, 2, 4], minutes: 60, blockWeeks: 6, startDate: "2026-12-07", lastPosition: 2,
  workouts: NAMES.map((name) => ({ id: name, name, minutes: 60, exercises: [lift("squat"), lift("bench_press")] })),
  loads: Object.fromEntries(NAMES.map((name) => { const load = name === "Lower A" ? "legs" : "none"; return [name, { load, read: load }]; })), ...over,
} as Plan);
const event = (kind: LifeEntry["kind"], from: string, to: string, over: Partial<LifeEntry> = {}): LifeEntry =>
  ({ id: `${kind}-${from}`, kind, from, to, mode: null, equipment: [], minutes: null, joints: [], planDays: {}, answer: null, note: null, ...over });
const lastWeek = ["2026-12-07", "2026-12-09", "2026-12-11"].map((date, position) => ({ date, status: "done", planWorkoutId: NAMES[position], sequencePosition: position }));

const facts = (over: Partial<PlanFacts> = {}): PlanFacts => {
  const events = over.events ?? [];
  return { today: TODAY, plans: [gym()], week: [], events, races: raceWindows(events), done: lastWeek, waiting: [], ...over };
};
const only = (over: Partial<PlanFacts> = {}) => planDays(facts(over))[0];
const days = (over: Partial<PlanFacts> = {}) => only(over).days.map((day) => `${day.date} ${day.workout.name}${day.out ? ` ${day.out}` : ""}`);

describe("a running plan's days", () => {
  it("gives its next workout and a week of days", () => {
    expect(only()).toMatchObject({ next: { workout: { name: "Lower A" }, week: 2, lighter: false }, doneToday: false });
    expect(days()).toEqual(["2026-12-16 Lower A", "2026-12-18 Upper A", "2026-12-21 Lower B"]);
  });

  it("starts the next one tomorrow once one is done today", () => {
    const done = [...lastWeek, { date: TODAY, status: "done", planWorkoutId: "Lower A", sequencePosition: 3 }];
    const waiting = [{ id: "sent-later", plan: { workoutId: "Lower A", position: 3 } }];
    expect(only({ done, waiting })).toMatchObject({ doneToday: true, next: { workout: { name: "Upper A" } } });
    expect(days({ done, waiting })[0]).toBe("2026-12-16 Upper A");
  });

  it("makes the first workout back lighter after resting", () => {
    const events = [event("sick", "2026-12-12", "2026-12-14", { mode: "rest" })];
    expect(only({ events }).next).toMatchObject({ workout: { name: "Lower A" }, life: { lighter: "rested" } });
  });

  it("leaves heavy legs out near a race and goes on with the next workout", () => {
    const events = [event("race", "2026-12-19", "2026-12-19", { mode: "10k" })];
    expect(only({ events }).next.workout.name).toBe("Upper A");
    expect(days({ events })[0]).toBe("2026-12-16 Lower A legs");
  });

  it("has no day for a plan without workouts", () => {
    expect(planDays(facts({ plans: [gym({ workouts: [] })] }))).toEqual([]);
  });
});

describe("the app's days", () => {
  const draft = (over: Partial<DraftWorkout>) => ({ name: "Lower A", exercises: [], date: TODAY, plan: { workoutId: "Lower A", position: 3 }, ...over }) as DraftWorkout;
  const app = () => state.planDays(TODAY)[0];

  beforeEach(() => {
    workoutHistory.rows = lastWeek.map((row, index) => ({ id: `w${index}`, ...row })) as WorkoutSummary[];
    workoutHistory.state = "ready";
    workout.pending = [];
    life.events = [];
    keepPlans({ plans: [gym()], week: [], tries: [] });
  });

  it("counts a workout waiting to send", () => {
    workout.pending = [draft({ id: "w3" })];
    expect(app()).toMatchObject({ doneToday: true, next: { workout: { name: "Upper A" } } });
  });

  it("reads a saved workout as last changed, not as first saved", () => {
    workoutHistory.rows = [{ id: "w3", date: TODAY, status: "done", planWorkoutId: "Lower A", sequencePosition: 3 } as WorkoutSummary, ...workoutHistory.rows];
    workout.pending = [draft({ id: "w3", date: "2026-12-14" })];
    expect(app().doneToday).toBe(false);
  });

  it("doesn't count a skipped one as a day trained", () => {
    // Resting until Saturday and nothing done since: the workout skipped on Monday isn't the first one back.
    life.events = [event("sick", "2026-12-12", "2026-12-13", { mode: "rest" })];
    workout.pending = [draft({ id: "w3", date: "2026-12-14", skipped: true })];
    expect(app().next).toMatchObject({ workout: { name: "Upper A" }, life: { lighter: "rested" } });
    workout.pending = [draft({ id: "w3", date: "2026-12-14" })];
    expect(app().next.life?.lighter ?? null).toBeNull();
  });

  // What Start puts in the workout is what a connected AI is told (rules/nextWorkout.ts).
  it.each([
    ["an ordinary week", 2, []],
    ["a lighter week", 14, []],
    ["a Not 100% day", 2, [event("sick", "2026-12-14", "2026-12-20", { mode: "lighter" })]],
    ["a short day", 2, [event("busy", "2026-12-14", "2026-12-20", { mode: "short", minutes: 30 })]],
  ] as const)("starts the workout the server tells of, in %s", (_, lastPosition, events) => {
    const exercises = [lift("squat"), lift("bench_press"), { ...lift("swing"), sets: 10, format: "emom", minutes: 12 }, { ...lift("row"), sets: 10, superset: true }];
    const plans = [gym({ lastPosition, workouts: NAMES.map((name) => ({ id: name, name, minutes: 60, exercises })) as Plan["workouts"] })];
    keepPlans({ plans, week: [], tries: [] });
    life.events = [...events];
    const started = startPlanWorkout(app().next);
    discardWorkout();
    const [told] = nextWorkouts({ today: TODAY, plans, week: [], events: [...events], done: lastWeek });
    expect(told.exercises.map((item) => [item.id, item.sets])).toEqual(started.exercises.map((item) => [item.exerciseId, item.sets.length]));
  });
});
