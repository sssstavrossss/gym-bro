// Plans side by side (docs/training.md → Plans side by side): the running plans as lib/sideBySide.ts works out this
// week from them, and each plan's next workout with this week's swap. Reactive: call inside a computed.
import { acrossNext } from "../lib/across";
import { todayInZone } from "../lib/dates";
import { skipDay } from "../lib/life";
import { doneThisWeek, kindOfPlan, planName, upNext, type Plan, type UpNext } from "../lib/plan";
import { listed } from "../lib/priorities";
import {
  daysWithout, swapNext, templateClashes, templateOf, weekShape, type Load, type PlanWeekShape, type SidePlan, type TemplateClash, type TemplatePlan,
} from "../lib/sideBySide";
import { life } from "./life";
import { plan } from "./plan";
import { deviceTimeZone } from "./profile";
import { workout, workoutHistory } from "./workout";

const todayHere = () => todayInZone(deviceTimeZone());

/** A plan's moves and swaps this week. */
export function weekOf(planId: string, today: string = todayHere()): PlanWeekShape {
  return weekShape(plan.week, planId, today);
}

/**
 * A plan's next workout, counting finished ones waiting to send, with this week's swap and the sets it gives up while
 * other plans run (docs/training.md → Sets counted across plans). Every way to start one comes through here.
 */
export function planNext(current: Plan, waiting: readonly { workoutId: string; position: number }[], today: string = todayHere()): UpNext | null {
  const next = swapNext(upNext(current, waiting), current.workouts, weekOf(current.id, today));
  return acrossNext(next, current.across, current.minutes, acrossWith(current));
}

/** The plans a plan gives way to for sets a week, as a phrase: "Hyrox", "Upper / Lower and Hyrox". */
export function acrossWith(current: Pick<Plan, "across">): string {
  return listed((current.across?.with ?? []).flatMap((id) => {
    const other = plan.plans.find((item) => item.id === id);
    return other ? [planName(other)] : [];
  })) || "another plan";
}

/** Every running plan: its next place, what it did this week, and the days life takes out. */
export function sidePlans(today: string): SidePlan[] {
  const waiting = workout.pending.flatMap((draft) => (draft.plan ? [draft.plan] : []));
  return plan.plans.flatMap((current) => {
    const next = upNext(current, waiting);
    if (!next) return [];
    const ids = new Set(current.workouts.map((item) => item.id));
    const mine = (id: string | null | undefined): id is string => id != null && ids.has(id);
    const done = [
      ...workoutHistory.rows.flatMap((row) => (row.status === "done" && mine(row.planWorkoutId) ? [{ date: row.date, workoutId: row.planWorkoutId, position: row.sequencePosition }] : [])),
      ...workout.pending.flatMap((draft) => (draft.plan && !draft.skipped && mine(draft.plan.workoutId) ? [{ date: draft.date, workoutId: draft.plan.workoutId, position: draft.plan.position }] : [])),
    ];
    // Done or skipped today: its coming days start tomorrow, as on Train.
    const doneToday = workoutHistory.rows.some((row) => mine(row.planWorkoutId) && row.date === today)
      || workout.pending.some((draft) => mine(draft.plan?.workoutId) && draft.date === today);
    const weekDone = doneThisWeek(ids, [
      ...workoutHistory.rows,
      ...workout.pending.flatMap((draft) => (draft.plan ? [{ date: draft.date, planWorkoutId: draft.plan.workoutId }] : [])),
    ], today);
    return [{
      id: current.id, name: planName(current), kind: kindOfPlan(current), weekdays: current.weekdays, workouts: current.workouts,
      loads: current.loads ?? {}, position: next.position, doneToday, skip: skipDay(life.events, current.id, today, weekDone), done,
    }];
  });
}

/** Edit plan's day picker with these days: the usual week's clashes with the other plans, and days that have none. */
export interface DaysCheck {
  clashes: TemplateClash[];
  /** As many days with no clash, nearest first; empty when none do it (or nothing clashes). */
  suggest: number[];
  count: number;
  others: string[];
}

/**
 * The plan's workouts, in order, on `days` as its usual week (from where it is now in its order), against the other
 * running plans' usual weeks. Null with no other plan, or for a plan not running.
 */
export function daysCheck(planId: string, days: readonly number[], workouts: readonly { name: string; load: Load }[], today: string = todayHere()): DaysCheck | null {
  const plans = sidePlans(today);
  const mine = plans.find((each) => each.id === planId);
  const others = plans.filter((each) => each.id !== planId);
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (!mine || !others.length || !sorted.length || !workouts.length) return null;
  const n = workouts.length;
  const start = (Math.floor(mine.position / sorted.length) * sorted.length) % n;
  const placed = sorted.map((_, at) => workouts[(start + at) % n]);
  const template: TemplatePlan = { id: planId, name: mine.name, kind: mine.kind, days: sorted, loads: placed.map((item) => item.load), names: placed.map((item) => item.name) };
  const rest = others.map((each) => templateOf(each));
  const clashes = templateClashes([template, ...rest]).filter((clash) => clash.a.planId === planId || clash.b.planId === planId);
  return { clashes, suggest: clashes.length ? daysWithout(template, rest) : [], count: sorted.length, others: others.map((each) => each.name) };
}
