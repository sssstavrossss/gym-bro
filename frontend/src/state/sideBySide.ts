// Plans side by side (docs/training.md → Plans side by side): the running plans as lib/sideBySide.ts works out this
// week from them, and each plan's next workout with this week's swap. Reactive: call inside a computed.
import { computed } from "vue";
import { acrossNext } from "../lib/across";
import { addDays, diffDays, todayInZone } from "../lib/dates";
import { skipDay, waitsOn } from "../lib/life";
import { besidePlans, doneThisWeek, kindOfPlan, placeOf, planName, projectDays, turnsOf, upNext, weekdayOf, type Plan, type PlanKindId, type PlannedDay, type PlanWorkout, type ScratchKind, type UpNext } from "../lib/plan";
import type { PlanHistory } from "../lib/planHistory";
import { listed } from "../lib/priorities";
import { passedOut, raceNext, raceSkip, raceWindows, type RacePlan, type RaceWindow } from "../lib/race";
import { weeksNow } from "../lib/runWeeks";
import { NUMBERS } from "../lib/trainingNumbers";
import { mergeOrder, ownIds, type PlanPlace } from "../lib/turns";
import {
  clashesWith, daysWithout, swapNext, templateOf, usualWeek, weekly, weekShape, type Load, type PlanWeek, type PlanWeekShape, type SidePlan,
  type TemplateClash, type TemplatePlan,
} from "../lib/sideBySide";
import { life } from "./life";
import { plan } from "./plan";
import { deviceTimeZone } from "./profile";
import { pendingForPlans, savedRows, workout } from "./workout";

const todayHere = () => todayInZone(deviceTimeZone());
/** The plan places of the finished workouts the plans may not have yet. */
const waitingPlaces = () => pendingForPlans.value.flatMap((draft) => (draft.plan ? [draft.plan] : []));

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
export function planNext(current: Plan, waiting: readonly PlanPlace[], today: string = todayHere()): UpNext | null {
  const first = upNext(current, waiting);
  if (!first) return null;
  const { next: placed, on } = racePlace(current, first, waiting, today);
  const next = swapNext(placed, current, weekOf(current.id, today));
  const across = acrossNext(next, current.across, current.minutes, acrossWith(current));
  return across ? raceShaped(across, current, on) : null;
}

/**
 * A plan's next `count` training days: its own order, with this week's fixes, the days life and races take out, and
 * nothing today once a workout of it is done. Empty with no workout coming.
 */
export function comingDays(current: Plan, today: string, count: number): PlannedDay[] {
  const next = planNext(current, waitingPlaces(), today);
  if (!next) return [];
  const doneToday = planRows(current).some((row) => row.date === today);
  return projectDays(current, next, today, doneToday, count, planSkip(current, today), weekOf(current.id, today));
}

/** A plan not started yet, as its setup has it. */
interface NewPlan { kind: PlanKindId; weekdays: readonly number[]; workouts: readonly EditedWorkout[] }

/**
 * A new plan's first training days if it started now, as many as it has a week: the days `comingDays` gives once it
 * has, from its first workout on the first of its days to come. A workout a race leaves out or stands in for is there
 * too, marked `out`.
 */
export function startingDays(made: NewPlan, today: string = todayHere()): PlannedDay[] {
  const loads = Object.fromEntries(made.workouts.map(({ id, load }) => [id, { load, read: load }]));
  const skip = planSkip({ id: "", split: "custom", kind: made.kind, workouts: [...made.workouts], loads }, today);
  return projectDays(made, { position: 0 }, today, false, new Set(made.weekdays).size, skip, undefined, true);
}

/**
 * A Cardio or Mobility plan from scratch if it started now, its `workouts` one on each of `days` (both from Monday on):
 * `order`, the turns that give each its own day, from the first day to come, and the `first` it trains on, none when no
 * day comes. `comes` is the workouts from that first one on, as a race before it takes a turn too.
 */
export function scratchStart<T extends EditedWorkout>(
  kind: ScratchKind, days: readonly number[], workouts: readonly T[], today: string = todayHere(),
): { order: T[]; first: PlannedDay | null; comes: T[] } {
  const opens = (list: readonly T[]) => startingDays({ kind, weekdays: days, workouts: list }, today).find((day) => !day.out) ?? null;
  const day = opens(workouts);
  // The day it opens on has its own workout, after the turns races before it take. Below 0 counts from the end.
  const at = day ? (days.indexOf(weekdayOf(day.date)) - day.position) % workouts.length : 0;
  const order = [...workouts.slice(at), ...workouts.slice(0, at)];
  const first = opens(order);
  const lead = first ? order.findIndex(({ id }) => id === first.workout.id) : 0;
  return { order, first, comes: [...order.slice(lead), ...order.slice(0, lead)] };
}

/**
 * The workout a past Cardio or Mobility plan opens with when it's used again: each goes back on the day it was put on
 * (`firstDay`, before missed days moved them), so it's the one of the first day to come. Null for a plan that only has
 * an order, which starts with its first.
 */
export function againFirst(past: Pick<PlanHistory, "kind" | "firstDay" | "versions">, today: string = todayHere()): string | null {
  const content = past.versions.at(-1)?.content;
  if (past.firstDay == null || !content) return null;
  const days = [...content.weekdays].sort((a, b) => a - b);
  const at = days.indexOf(past.firstDay);
  const workouts = days.map((_, index) => content.workouts[(index - at + days.length) % days.length]);
  return scratchStart(past.kind as ScratchKind, days, workouts.map((item) => ({ ...item, load: "none" as const })), today).order[0].id;
}

/** Every race's days (lib/race.ts), from the life events. */
export const races = computed(() => raceWindows(life.events));

const loadOf = (current: Pick<Plan, "loads">) => (id: string) => current.loads?.[id]?.load ?? "none";

/** A plan's workouts done or skipped, the ones it has dropped since too, counting those waiting to send. */
function planRows(current: Plan): { date: string; workoutId: string; position: number | null; done: boolean }[] {
  const ids = ownIds(current);
  return [
    ...savedRows.value.flatMap((row) => (row.planWorkoutId != null && ids.has(row.planWorkoutId) ? [{ date: row.date, workoutId: row.planWorkoutId, position: row.sequencePosition, done: row.status === "done" }] : [])),
    ...workout.pending.flatMap((draft) => (draft.plan && ids.has(draft.plan.workoutId) ? [{ date: draft.date, workoutId: draft.plan.workoutId, position: draft.plan.position, done: !draft.skipped }] : [])),
  ];
}

/** Its workouts done this week, counting those waiting to send (a busy week's fewer days count them). */
function weekDoneOf(current: Pick<Plan, "workouts" | "turns">, today: string): number {
  const ids = ownIds(current);
  return doneThisWeek(ids, [
    ...savedRows.value,
    ...workout.pending.flatMap((draft) => (draft.plan ? [{ date: draft.date, planWorkoutId: draft.plan.workoutId }] : [])),
  ], today);
}

/**
 * A plan's coming days' rule (lib/plan.ts `projectDays`): life's days the plans wait and a busy week's fewer days, and
 * the races' (lib/race.ts `raceSkip`): days the plan waits, heavy-legs workouts left out, and the race in a run's place.
 */
export function planSkip(current: Pick<Plan, "id" | "split" | "kind" | "workouts" | "turns" | "loads">, today: string, weekDone: number = weekDoneOf(current, today), windows: readonly RaceWindow[] = races.value) {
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
function racePlace(current: Plan, first: UpNext, waiting: readonly PlanPlace[], today: string): { next: UpNext; on: string | null } {
  const rows = planRows(current);
  const last = rows.map((row) => row.date).sort().at(-1) ?? null;
  const from = last ? addDays(last, 1) : current.startDate;
  const near = races.value.filter((race) => addDays(race.easyTo, NUMBERS.race.backDays) >= (from < today ? from : today));
  if (!near.length) return { next: first, on: null };
  const head = passedOut({ ...current, kind: kindOfPlan(current) }, first.position, from, today, near, loadOf(current), (day) => !!waitsOn(life.events, day), first.turns);
  const doneToday = rows.some((row) => row.date === today);
  const day = projectDays(current, { ...first, position: head }, today, doneToday, 1, planSkip(current, today), weekOf(current.id, today))[0] ?? null;
  const position = day?.position ?? head;
  const next = position === first.position ? first : upNext(current, waiting, position) ?? first;
  return { next: { ...next, head }, on: day?.date ?? null };
}

/** The next workout as the race around its day makes it (lib/race.ts `raceNext`). */
function raceShaped(next: UpNext, current: Plan, on: string | null): UpNext {
  if (!on) return next;
  const legs = loadOf(current);
  const lastLegs = planRows(current).filter((row) => row.done && legs(row.workoutId) === "legs").map((row) => row.date).sort().at(-1) ?? null;
  return raceNext(next, { ...current, kind: kindOfPlan(current) }, on, races.value, legs(next.workout.id), lastLegs, weeksNow(current, pendingForPlans.value)?.week ?? null);
}

/** The plans a plan gives way to for sets a week, as a phrase: "Hyrox", "Upper / Lower and Hyrox". */
export function acrossWith(current: Pick<Plan, "across">): string {
  return listed((current.across?.with ?? []).flatMap((id) => {
    const other = plan.plans.find((item) => item.id === id);
    return other ? [planName(other)] : [];
  })) || "another plan";
}

/** A running plan as the week is worked out from it: its next place, what it did lately, and the days life takes out. */
function sidePlan(current: Plan, today: string): SidePlan | null {
  const waiting = waitingPlaces();
  const first = upNext(current, waiting);
  if (!first) return null;
  // Past the heavy-legs workouts a race leaves out (docs/training.md → Race day).
  const next = racePlace(current, first, waiting, today).next;
  const rows = planRows(current);
  return {
    id: current.id, name: planName(current), kind: kindOfPlan(current), weekdays: current.weekdays, workouts: current.workouts,
    turns: next.turns, loads: current.loads ?? {}, position: next.head ?? next.position,
    // Done or skipped today: its coming days start tomorrow, as on Train.
    doneToday: rows.some((row) => row.date === today), skip: planSkip(current, today), done: rows.filter((row) => row.done && current.workouts.some((item) => item.id === row.workoutId)),
  };
}

/** Every running plan. */
export const sidePlans = (today: string): SidePlan[] => plan.plans.flatMap((current) => sidePlan(current, today) ?? []);

/**
 * Days for a running plan that have no clash with the others' usual weeks, each tried as the plan would go on with
 * them: a race near can leave out other workouts on other days. Empty when no days do it.
 */
export const daysFor = (current: Plan, others: readonly TemplatePlan[], today: string): number[] =>
  daysWithout(current.weekdays, (weekdays) => templateOf(sidePlan({ ...current, weekdays }, today)!, plan.week, today), others);

/** Fix on a clash that comes every week: days for the plan that gives way that avoid it, or how full the week is. */
export interface UsualDays {
  now: number[];
  /** As many days with no clash; empty when none do it. */
  best: number[];
  workouts: number;
  legs: number;
}

/** Null when a plan's week doesn't repeat, or this plan has no clash in the usual week. */
export function usualDays(planId: string, today: string): UsualDays | null {
  const plans = sidePlans(today);
  if (!weekly(plans, plan.week, today)) return null;
  const templates = plans.map((each) => templateOf(each, plan.week, today));
  const others = templates.filter((each) => each.id !== planId);
  if (!clashesWith(templates.find((each) => each.id === planId)!, others).length) return null;
  const current = plan.plans.find((each) => each.id === planId)!;
  return {
    now: current.weekdays,
    best: daysFor(current, others, today),
    workouts: templates.reduce((sum, each) => sum + each.days.length, 0),
    legs: templates.reduce((sum, each) => sum + each.loads.filter((load) => load === "legs").length, 0),
  };
}

/** A workout as Edit plan has it: a kept one by its id. `gone`: this edit takes it off, and it's listed where it stood. */
type EditedWorkout = PlanWorkout & { load: Load; gone?: boolean };

/**
 * A running plan as it would go on with `days` and `workouts` (in the order they take turns), as the `kind` its goal
 * makes it. Null for a plan not running, or with no days or workouts.
 */
function editedPlan(planId: string, kind: PlanKindId, days: readonly number[], workouts: readonly EditedWorkout[]): Plan | null {
  const current = plan.plans.find((each) => each.id === planId);
  const kept = workouts.filter((item) => !item.gone);
  if (!current?.workouts.length || !days.length || !kept.length) return null;
  const turns = turnsOf(current);
  // With none of its workouts left the plan starts again, and nothing done so far is one of its own.
  const carriesOn = current.workouts.some((had) => kept.some((item) => item.id === had.id));
  return {
    ...current, kind, weekdays: [...new Set(days)], workouts: kept,
    ...(carriesOn ? { turns: { ...turns, order: mergeOrder(workouts.map((item) => item.id), turns.order) } } : { turns: undefined, lastPosition: null }),
    loads: Object.fromEntries(kept.map(({ id, load }) => [id, { load, read: load }])),
  };
}

/** The usual week of the plan so edited, the days Train would give its workouts, and the id of the one that would be next. */
export function editedWeek(planId: string, kind: PlanKindId, days: readonly number[], workouts: readonly EditedWorkout[], today: string = todayHere()): { week: PlanWeek; next: string } | null {
  const mine = editedPlan(planId, kind, days, workouts);
  return mine && { week: usualWeek(sidePlan(mine, today)!, plan.week, today), next: planNext(mine, waitingPlaces(), today)!.workout.id };
}

/** Edit plan's day picker with these days: the usual week's clashes with the other plans, and days that have none. */
export interface DaysCheck {
  clashes: TemplateClash[];
  /** As many days with no clash, nearest first; empty when none do it (or nothing clashes). */
  suggest: number[];
  count: number;
  others: string[];
}

/** The usual week of the plan so edited against the plans that stay beside it. Null with none, or for a plan not running. */
export function daysCheck(planId: string, kind: PlanKindId, days: readonly number[], workouts: readonly EditedWorkout[], today: string = todayHere()): DaysCheck | null {
  const mine = editedPlan(planId, kind, days, workouts);
  const others = besidePlans(kind, plan.plans, planId).flatMap((each) => sidePlan(each, today) ?? []);
  if (!mine || !others.length) return null;
  const rest = others.map((each) => templateOf(each, plan.week, today));
  const clashes = clashesWith(templateOf(sidePlan(mine, today)!, plan.week, today), rest);
  return { clashes, suggest: clashes.length ? daysFor(mine, rest, today) : [], count: mine.weekdays.length, others: others.map((each) => each.name) };
}

/**
 * The run a race takes the place of (docs/training.md → Race day): a Cardio plan that trains on its weekday, with
 * nothing done or skipped from its day on, counts the race as that day's run. A race without a distance doesn't.
 */
export function raceLink(race: { day: string; km: number | null }): PlanPlace | null {
  if (race.km == null) return null;
  for (const current of plan.plans) {
    if (kindOfPlan(current) !== "cardio" || !current.weekdays.includes(weekdayOf(race.day))) continue;
    if (planRows(current).some((row) => row.date >= race.day)) continue;
    const next = upNext(current, waitingPlaces());
    if (next) return placeOf(next);
  }
  return null;
}

/**
 * Every running plan's coming days up to `until` (a race's day), as the plan has them before that race shapes them:
 * the Race sheet's What changes (lib/race.ts `raceSteps`). Other races (all but `except`, the one being changed) and
 * life's days still count.
 */
export function racePlans(until: string, except: string | null, today: string = todayHere()): RacePlan[] {
  const others = races.value.filter((race) => race.id !== except);
  return plan.plans.flatMap((current) => {
    const next = upNext(current, waitingPlaces());
    if (!next) return [];
    const count = (Math.ceil((Math.max(0, diffDays(until, today)) + 1) / 7) + 1) * Math.max(1, current.weekdays.length);
    const doneToday = planRows(current).some((row) => row.date === today);
    const coming = projectDays(current, next, today, doneToday, count, planSkip(current, today, weekDoneOf(current, today), others), weekOf(current.id, today))
      .filter((day) => day.date <= until);
    return [{
      name: planName(current), kind: kindOfPlan(current), coming, weekdays: current.weekdays, blockWeeks: current.blockWeeks,
      lighterWeek: current.lighterWeek, lighterPlaces: current.lighterPlaces, blocksBefore: current.blocksBefore, pastDays: current.pastDays,
      workouts: current.workouts, weeks: weeksNow(current, pendingForPlans.value),
    }];
  });
}
