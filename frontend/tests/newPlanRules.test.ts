import { describe, expect, it } from "vitest";
import type { LifeEntry } from "../src/lib/life";
import type { PlanWorkout } from "../src/lib/plan";
import type { Load } from "../src/lib/sideBySide";
import { newPlanStart, type NewPlanFacts } from "../src/rules/newPlan";

// When a plan a connected AI drafts would start (README → Connected AIs). Today is Tuesday 15 December 2026; the plan
// trains Monday, Tuesday, Thursday and Friday, and the lower days are heavy on the legs.
const TODAY = "2026-12-15";
const NAMES = ["Upper A", "Lower A", "Upper B", "Lower B"];
const workout = (name: string): PlanWorkout & { load: Load } => ({ id: name, name, minutes: 45, exercises: [], load: name.startsWith("Lower") ? "legs" : "none" });
const event = (kind: LifeEntry["kind"], mode: string, from: string, to = from): LifeEntry =>
  ({ id: `${kind}-${from}`, kind, from, to, mode, equipment: [], minutes: null, joints: [], planDays: {}, answer: null, note: null });
const start = (events: LifeEntry[] = [], over: Partial<NewPlanFacts> = {}) => {
  const { firsts, why } = newPlanStart({ today: TODAY, kind: "gym", weekdays: [0, 1, 3, 4], workouts: NAMES.map(workout), events, ...over });
  return { days: firsts.map((day) => `${day.on.slice(5)} ${day.workoutId}`), why };
};

describe("when a new plan starts", () => {
  it("is the first of its days to come, with nothing to explain", () => {
    expect(start()).toEqual({ days: ["12-15 Upper A", "12-17 Lower A", "12-18 Upper B", "12-21 Lower B"], why: [] });
  });

  it("gives each workout a day with fewer days than workouts", () => {
    expect(start([], { weekdays: [2] }).days).toEqual(["12-16 Upper A", "12-23 Lower A", "12-30 Upper B", "01-06 Lower B"]);
  });

  it("waits for days away and for resting, and says until when", () => {
    expect(start([event("away", "none", "2026-12-14", "2026-12-20")])).toEqual({
      days: ["12-21 Upper A", "12-22 Lower A", "12-24 Upper B", "12-25 Lower B"], why: ["Every plan waits until Mon 21 Dec."],
    });
    expect(start([event("sick", "rest", "2026-12-17", "2026-12-18")])).toEqual({
      days: ["12-15 Upper A", "12-21 Lower A", "12-22 Upper B", "12-24 Lower B"], why: ["Every plan waits from Thu 17 Dec until Sat 19 Dec."],
    });
  });

  it("goes around a race, and past the heavy legs it leaves out", () => {
    const { days, why } = start([event("race", "10k", "2026-12-17")]);
    expect(days[0]).toBe("12-15 Upper A");
    expect(days).toHaveLength(4);
    expect(why[0]).toBe("It waits around the race on Thu 17 Dec.");
    // It opens with a lower day, which the race leaves out: the upper one after it is first, and the lower one comes around again.
    const legs = start([event("race", "marathon", "2026-12-20")], { workouts: ["Lower A", "Upper A"].map(workout) });
    expect(legs.days).toEqual(["12-17 Upper A", "12-31 Lower A"]);
    expect(legs.why).toEqual(["Lower A on Tue and Lower A on Fri are left out; upper days carry on."]);
  });

  it("says nothing about events that leave its days alone", () => {
    expect(start([event("sick", "lighter", "2026-12-15", "2026-12-17"), event("away", "none", "2026-12-26", "2026-12-28")]).why).toEqual([]);
  });

  it("has no days when none comes", () => {
    expect(start([event("away", "none", "2026-12-14", "2029-12-14")])).toMatchObject({ days: [], why: [expect.stringContaining("Every plan waits until")] });
  });
});
