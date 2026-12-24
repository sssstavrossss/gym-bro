// Plans side by side (docs/training.md → Plans side by side): the running plans as lib/sideBySide.ts works out this
// week from them, and each plan's next workout with this week's swap. Reactive: call inside a computed.
import { computed } from "vue";
import { acrossNext } from "../lib/across";
import { addDays, diffDays, todayInZone } from "../lib/dates";
import { skipDay, waitsOn } from "../lib/life";
import { doneThisWeek, kindOfPlan, planName, projectDays, upNext, weekdayOf, type Plan, type PlannedDay, type PlanWorkout, type UpNext } from "../lib/plan";
import { listed } from "../lib/priorities";
import { passedOut, raceNext, raceSkip, raceWindows, type RacePlan, type RaceWindow } from "../lib/race";
import { weeksNow } from "../lib/runWeeks";
import { NUMBERS } from "../lib/trainingNumbers";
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
 * other plans run (docs/training.md → Sets counted across plans), and what a race makes of it on the day it comes
 * (docs/training.md → Race day): past the heavy-legs workouts left out, tapered, easy or lighter. Every way to start
 * one comes through here.
 */
export function planNext(current: Plan, waiting: readonly { workoutId: string; position: number }[], today: string = todayHere()): UpNext | null {
  const first = upNext(current, waiting);
  if (!first) return null;
  const { next: placed, on } = racePlace(current, first, today);
  const next = swapNext(placed, current.workouts, weekOf(current.id, today));
  const across = acrossNext(next, current.across, current.minutes, acrossWith(current));
  return across ? raceShaped(across, current, on) : null;
}

/**
 * A plan's next `count` training days: its own order, with this week's fixes, the days life and races take out, and
 * nothing today once a workout of it is done. Empty with no workout coming.
 */
export function comingDays(current: Plan, today: string, count: number): PlannedDay[] {
  const next = planNext(current, workout.pending.flatMap((draft) => (draft.plan ? [draft.plan] : [])), today);
  if (!next) return [];
  const doneToday = planRows(current).some((row) => row.date === today);
  return projectDays(current, next, today, doneToday, count, planSkip(current, today), weekOf(current.id, today));
}

/** Every race's days (lib/race.ts), from the life events. */
export const races = computed(() => raceWindows(life.events));

const loadOf = (current: Pick<Plan, "loads">) => (id: string) => current.loads?.[id]?.load ?? "none";

/** A plan's workouts done or skipped, counting those waiting to send. */
function planRows(current: Plan): { date: string; workoutId: string; done: boolean }[] {
  const ids = new Set(current.workouts.map((item) => item.id));
  return [
    ...workoutHistory.rows.flatMap((row) => (row.planWorkoutId != null && ids.has(row.planWorkoutId) ? [{ date: row.date, workoutId: row.planWorkoutId, done: row.status === "done" }] : [])),
    ...workout.pending.flatMap((draft) => (draft.plan && ids.has(draft.plan.workoutId) ? [{ date: draft.date, workoutId: draft.plan.workoutId, done: !draft.skipped }] : [])),
  ];
}

/** Its workouts done this week, counting those waiting to send (a busy week's fewer days count them). */
function weekDoneOf(current: Plan, today: string): number {
  const ids = new Set(current.workouts.map((item) => item.id));
  return doneThisWeek(ids, [
    ...workoutHistory.rows,
    ...workout.pending.flatMap((draft) => (draft.plan ? [{ date: draft.date, planWorkoutId: draft.plan.workoutId }] : [])),
  ], today);
}

/**
 * A plan's coming days' rule (lib/plan.ts `projectDays`): life's days the plans wait and a busy week's fewer days, and
 * the races' (lib/race.ts `raceSkip`): days the plan waits, heavy-legs workouts left out, and the race in a run's place.
 */
export function planSkip(current: Plan, today: string, weekDone: number = weekDoneOf(current, today), windows: readonly RaceWindow[] = races.value) {
  const lifeSkip = skipDay(life.events, current.id, today, weekDone);
  const raceDay = raceSkip(windows, kindOfPlan(current), loadOf(current), today);
  return (date: string, taken: readonly PlannedDay[], workout: PlanWorkout): boolean | "out" | "race" => {
    if (lifeSkip(date, taken)) return true;
    const said = raceDay(date, workout);
    return said === "wait" ? true : said;
  };
}

/**
 * Where a plan's line is with a race about (docs/training.md → Race day): past the heavy-legs workouts left out since
 * its last one, and past those left out on their coming days (`head` keeps where it stood, for the coming days), with
 * the day its next one comes on. No race near: as it was.
 */
function racePlace(current: Plan, first: UpNext, today: string): { next: UpNext; on: string | null } {
  const rows = planRows(current);
  const last = rows.map((row) => row.date).sort().at(-1) ?? null;
  const from = last ? addDays(last, 1) : current.startDate;
  const near = races.value.filter((race) => addDays(race.easyTo, NUMBERS.race.backDays) >= (from < today ? from : today));
  if (!near.length) return { next: first, on: null };
  const head = passedOut({ kind: kindOfPlan(current), weekdays: current.weekdays, workouts: current.workouts }, first.position, from, today, near, loadOf(current), (day) => !!waitsOn(life.events, day));
  const doneToday = rows.some((row) => row.date === today);
  const day = projectDays(current, { position: head }, today, doneToday, 1, planSkip(current, today), weekOf(current.id, today))[0] ?? null;
  const position = day?.position ?? head;
  const next = position === first.position ? first : upNext({ ...current, lastPosition: position - 1 }, []) ?? first;
  return { next: { ...next, head }, on: day?.date ?? null };
}

/** The next workout as the race around its day makes it (lib/race.ts `raceNext`). */
function raceShaped(next: UpNext, current: Plan, on: string | null): UpNext {
  if (!on) return next;
  const legs = loadOf(current);
  const lastLegs = planRows(current).filter((row) => row.done && legs(row.workoutId) === "legs").map((row) => row.date).sort().at(-1) ?? null;
  return raceNext(next, { ...current, kind: kindOfPlan(current) }, on, races.value, legs(next.workout.id), lastLegs, weeksNow(current, workout.pending)?.week ?? null);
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
    const first = upNext(current, waiting);
    if (!first) return [];
    // Past the heavy-legs workouts a race leaves out (docs/training.md → Race day).
    const next = racePlace(current, first, today).next;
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
      loads: current.loads ?? {}, position: next.head ?? next.position, doneToday, skip: planSkip(current, today, weekDone), done,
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

/**
 * The run a race takes the place of (docs/training.md → Race day): a Cardio plan that trains on its weekday, with
 * nothing done or skipped from its day on, counts the race as that day's run. A race without a distance doesn't.
 */
export function raceLink(race: { day: string; km: number | null }): { workoutId: string; position: number } | null {
  if (race.km == null) return null;
  const waiting = workout.pending.flatMap((draft) => (draft.plan ? [draft.plan] : []));
  for (const current of plan.plans) {
    if (kindOfPlan(current) !== "cardio" || !current.weekdays.includes(weekdayOf(race.day))) continue;
    if (planRows(current).some((row) => row.date >= race.day)) continue;
    const next = upNext(current, waiting);
    if (next) return { workoutId: next.workout.id, position: next.position };
  }
  return null;
}

/**
 * Every running plan's coming days up to `until` (a race's day), as the plan has them before that race shapes them:
 * the Race sheet's What changes (lib/race.ts `raceSteps`). Other races (all but `except`, the one being changed) and
 * life's days still count.
 */
export function racePlans(until: string, except: string | null, today: string = todayHere()): RacePlan[] {
  const waiting = workout.pending.flatMap((draft) => (draft.plan ? [draft.plan] : []));
  const others = races.value.filter((race) => race.id !== except);
  return plan.plans.flatMap((current) => {
    const next = upNext(current, waiting);
    if (!next) return [];
    const count = (Math.ceil((Math.max(0, diffDays(until, today)) + 1) / 7) + 1) * Math.max(1, current.weekdays.length);
    const doneToday = planRows(current).some((row) => row.date === today);
    const coming = projectDays(current, next, today, doneToday, count, planSkip(current, today, weekDoneOf(current, today), others), weekOf(current.id, today))
      .filter((day) => day.date <= until);
    return [{
      name: planName(current), kind: kindOfPlan(current), coming, weekdays: current.weekdays, blockWeeks: current.blockWeeks,
      lighterWeek: current.lighterWeek, lighterPlaces: current.lighterPlaces, blocksBefore: current.blocksBefore, pastDays: current.pastDays,
      workouts: current.workouts, weeks: weeksNow(current, workout.pending),
    }];
  });
}
