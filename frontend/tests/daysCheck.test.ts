import { beforeEach, describe, expect, it } from "vitest";
import type { WorkoutSummary } from "../src/api";
import { addDays } from "../src/lib/dates";
import { weekdayOf, type Plan, type PlanWorkout } from "../src/lib/plan";
import { daysText, templateLine, type Load } from "../src/lib/sideBySide";
import { keepPlans, plan } from "../src/state/plan";
import { comingDays, daysCheck, type DaysCheck } from "../src/state/sideBySide";
import { workoutHistory } from "../src/state/workout";

// Edit plan's day picker beside another plan (docs/training.md → Days that avoid clashes): what its days clash with in
// the usual week, which is the week Train's coming days give. Today is Tuesday 15 December 2026 unless a test says.
const MON = "2026-12-14";
const TUE = "2026-12-15";

const LOADS: Record<string, Load> = { "Lower A": "legs", "Long run": "key", "Easy run": "easy" };
const workout = (name: string): PlanWorkout & { load: Load } => ({ id: name, name, minutes: 45, exercises: [], load: LOADS[name] ?? "none" });
const planOf = (id: string, kind: string, weekdays: number[], names: string[], over: Partial<Plan> = {}): Plan => {
  const workouts = names.map(workout);
  return {
    id, kind, name: id, split: "custom", goal: "muscle", weekdays, minutes: 60, blockWeeks: 6, startDate: "2026-11-02", lastPosition: null, workouts,
    loads: Object.fromEntries(workouts.map((item) => [item.id, { load: item.load, read: item.load }])), ...over,
  } as Plan;
};
const gym = (over: Partial<Plan> = {}, names = ["Lower A", "Upper A"]) => planOf("Gym", "gym", [0, 2], names, over);
const run = (weekdays: number[], names = ["Long run"]) => planOf("Running", "cardio", weekdays, names);
const done = (position: number, name: string, date: string) =>
  ({ date, status: "done", planWorkoutId: name, sequencePosition: position }) as WorkoutSummary;

const running = (...plans: Plan[]) => keepPlans({ plans, week: [], tries: [] });
const check = (days: number[], names = ["Lower A", "Upper A"], today = TUE) => daysCheck("Gym", days, names.map(workout), today);
const lines = (said: DaysCheck | null) => said!.clashes.map(templateLine);
/** The weekday and workout of the plan's coming days, as Train lists them. */
const train = (count: number, today = TUE) =>
  comingDays(plan.plans[0], today, count).map((day) => `${daysText([weekdayOf(day.date)])} ${day.workout.name}`);

describe("the day picker's clashes", () => {
  beforeEach(() => {
    workoutHistory.rows = [];
  });

  it("reads the days the workouts come on after a missed one", () => {
    // Lower A on Monday and Upper A on Wednesday last week; this Monday's Lower A was missed, so it comes on Wednesday.
    workoutHistory.rows = [done(1, "Upper A", "2026-12-09"), done(0, "Lower A", "2026-12-07")];
    running(gym({ lastPosition: 1 }), run([1]));
    expect(train(2)).toEqual(["Wed Lower A", "Mon Upper A"]);
    expect(lines(check([0, 2]))).toEqual([]);
    running(gym({ lastPosition: 1 }), run([3]));
    expect(lines(check([0, 2]))).toEqual(["Wed Lower A → Thu Long run"]);
  });

  it("reads them after a change of days", () => {
    // Three a week for a week, then two: the fourth workout, Upper A, comes on the first of the new days.
    workoutHistory.rows = [done(2, "Lower A", "2026-12-11")];
    running(gym({ lastPosition: 2, pastDays: [{ until: 3, days: 3 }] }), run([1]));
    expect(train(2, MON)).toEqual(["Mon Upper A", "Wed Lower A"]);
    expect(lines(check([0, 2], undefined, MON))).toEqual([]);
  });

  it("reads them with a lighter week taken early", () => {
    workoutHistory.rows = [done(2, "Lower A", MON)];
    running(gym({ lastPosition: 2, lighterPlaces: [1] }), run([1]));
    expect(train(2)).toEqual(["Wed Upper A", "Mon Lower A"]);
    expect(lines(check([0, 2]))).toEqual(["Mon Lower A → Tue Long run"]);
  });

  it("leaves out what's just this week: a moved workout", () => {
    keepPlans({
      plans: [gym(), run([3])], tries: [],
      week: [{ id: "c", week: MON, planId: "Gym", kind: "move", position: 0, from: MON, to: TUE }],
    });
    expect(train(2, MON)).toEqual(["Tue Lower A", "Wed Upper A"]);
    expect(lines(check([0, 2], undefined, MON))).toEqual([]);
    expect(lines(check([1, 3], undefined, MON))).toEqual([]);
  });

  it("follows the turn the edited workouts will take", () => {
    // Lower A, Upper A, Lower B and Upper B; Upper A was the last one done. Without Lower B, Upper B comes next.
    const four = ["Lower A", "Upper A", "Rows", "Upper B"];
    workoutHistory.rows = [done(5, "Upper A", "2026-12-11"), done(4, "Lower A", "2026-12-10")];
    running(gym({ lastPosition: 5, weekdays: [0, 1, 3, 4] }, four), run([5]));
    const after = ["Lower A", "Upper A", "Upper B"];
    // Mon Upper B, Wed Lower A, Fri Upper A.
    expect(lines(check([0, 2, 4], after, MON))).toEqual([]);
    running(gym({ lastPosition: 5, weekdays: [0, 1, 3, 4] }, four), run([3]));
    expect(lines(check([0, 2, 4], after, MON))).toEqual(["Wed Lower A → Thu Long run"]);
  });

  it("starts from the first workout when none of the plan's is left", () => {
    workoutHistory.rows = [done(4, "Lower A", "2026-12-11")];
    running(gym({ lastPosition: 4 }), run([1]));
    LOADS["New legs"] = "legs";
    expect(lines(check([0, 2], ["New legs", "New upper"], MON))).toEqual(["Mon New legs → Tue Long run"]);
  });

  it("has the days Train gives next week once they're saved", () => {
    const move = { id: "c", week: MON, planId: "Gym", kind: "move" as const, position: 6, from: MON, to: TUE };
    let clashes = 0;
    for (const week of [[], [move]]) {
      for (let last = 0; last < 6; last++) {
        for (let at = 0; at < 7; at++) {
          for (const days of [[0, 2], [0, 3], [1, 4], [3, 6], [0, 2, 4], [5]]) {
            const today = addDays(MON, at);
            const plans = (weekdays: number[]) => keepPlans({ plans: [gym({ lastPosition: last, weekdays }), run([1, 4])], week, tries: [] });
            workoutHistory.rows = [done(last, ["Lower A", "Upper A"][last % 2], addDays(today, -1))];
            plans([0, 2]);
            const said = check(days, undefined, today)!.clashes.filter((clash) => clash.kind === "before").map((clash) => clash.a.day);
            plans(days);
            const legs = comingDays(plan.plans[0], today, 14).filter((day) => day.date >= "2026-12-21" && day.date <= "2026-12-27" && day.workout.name === "Lower A");
            expect(said, `${week.length} ${last} ${today} ${days}`).toEqual(legs.map((day) => weekdayOf(day.date)).filter((day) => [1, 4].includes(day + 1)));
            clashes += said.length;
          }
        }
      }
    }
    expect(clashes).toBeGreaterThan(50);
  });

  it("offers days that have no clash once they're picked", () => {
    for (let last = 0; last < 6; last++) {
      for (let at = 0; at < 7; at++) {
        const today = addDays(MON, at);
        workoutHistory.rows = [done(last, ["Lower A", "Upper A"][last % 2], addDays(today, -1))];
        running(gym({ lastPosition: last }), run([1, 4], ["Long run", "Easy run"]));
        for (const days of [[0, 2], [0, 3], [1, 4], [3, 6]]) {
          const said = check(days, undefined, today)!;
          if (said.clashes.length) expect(lines(check(said.suggest, undefined, today)), `${last} ${today} ${days}`).toEqual([]);
        }
      }
    }
  });
});
