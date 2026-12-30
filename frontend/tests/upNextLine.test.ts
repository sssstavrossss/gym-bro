import { describe, expect, it } from "vitest";
import { upNext, type Plan, type PlanExercise, type UpNext } from "../src/lib/plan";
import type { RunWeeks } from "../src/lib/runWeeks";
import { upNextLine, upNextMinutes, upNextPlace } from "../src/lib/upNextLine";

// What Up next says on Train and on Home's training card (docs/training.md → Several plans). Today is Tuesday
// 15 December 2026, in the second week of a plan that trains Monday, Wednesday and Friday.
const TODAY = "2026-12-15";
const lift = (exerciseId: string, over: Partial<PlanExercise> = {}): PlanExercise => ({ exerciseId, sets: 4, repMin: 6, repMax: 10, seconds: null, restSeconds: 120, ...over });
const gym = (over: Partial<Plan> = {}): Plan => ({
  id: "Gym", kind: "gym", goal: "muscle", weekdays: [0, 2, 4], minutes: 60, blockWeeks: 6, startDate: "2026-12-07", lastPosition: 2, goEasy: [], log: "sets",
  workouts: [{ id: "A", name: "A", minutes: 60, exercises: [lift("squat"), lift("bench", { grow: 1 })] }], ...over,
} as Plan);
const run = (over: Partial<Plan> = {}): Plan => gym({
  kind: "cardio", log: "session", lastPosition: null,
  workouts: [{ id: "Run", name: "Run / walk", minutes: 30, exercises: [], weeks: [{ minutes: 32, warmUp: 5, reps: 6, on: 3, off: 1.5, easier: true }] }] as unknown as Plan["workouts"], ...over,
});
const weeks = { week: 1, of: 9, done: 1, per: 3, again: false, hard: null, finished: null, kept: false, next: null, counted: [] } as unknown as RunWeeks;
const said = (plan: Plan, over: Partial<UpNext> = {}, week: RunWeeks | null = null) => {
  const next = { ...upNext(plan)!, ...over };
  return [upNextLine(plan, next, week), upNextPlace(plan, next, week, TODAY), upNextMinutes(plan, next, week)];
};

describe("what Up next says", () => {
  it("counts the sets of the week it's in, with no time in a lighter one", () => {
    expect(said(gym())).toEqual(["2 exercises · 8 sets · ~60 min", "Week 2 of 6 · 3 reps in reserve", 60]);
    expect(said(gym({ lastPosition: 14 }))).toEqual(["2 exercises · 4 sets", "Week 6 of 6 · lighter week", null]);
    expect(said(gym({ stepWeeks: [2] }))[0]).toBe("2 exercises · 9 sets · ~60 min");
  });

  it("says what the day made of it", () => {
    const life = { lighter: "sick" as const, busy: true, dropped: [] };
    expect(said(gym(), { life })[0]).toBe("2 exercises · 8 sets · ~60 min · lighter, not 100% · busy week");
    expect(said(gym(), { race: { role: "back", title: "City Half" } })[0]).toBe("2 exercises · 8 sets · ~60 min · lighter, first legs back");
    expect(said(gym(), { race: { role: "week", title: "City 10K" } })[1]).toBe("Week 2 of 6 · 3 reps in reserve, for the race");
    const taper = { role: "taper" as const, title: "City 10K", line: "25 min, was 40 · taper", minutes: { now: 25, was: 40 } };
    expect(said(run(), { race: taper }, weeks)).toEqual(["25 min, was 40 · taper", "Week 1 of 9 · 2nd of 3 · easier week", 25]);
  });

  it("has a run's week in a plan with weeks of its own", () => {
    expect(said(run(), {}, weeks)).toEqual(["6 × (3 min run, 1½ min walk) · ~32 min", "Week 1 of 9 · 2nd of 3 · easier week", 32]);
    const bike = run({ goEasy: ["knees"] });
    expect(said({ ...bike, workouts: [{ ...bike.workouts[0], name: "Bike" }] }, {}, weeks)[1]).toBe("Week 1 of 9 · 2nd of 3 · easier week · easy on knees");
  });

  it("has a session's usual time, also for one with no exercises to log", () => {
    expect(said(gym({ log: "session" }))).toEqual(["~60 min · just the session", "Week 2 of 6 · 3 reps in reserve", 60]);
    const plain = run({ log: "sets", workouts: [{ id: "Run", name: "Run", minutes: 30, exercises: [] }] });
    expect(said(plain).slice(1)).toEqual(["Week 2", 30]);
  });
});
