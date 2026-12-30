// Plans side by side (docs/training.md → Plans side by side): the running plans as lib/sideBySide.ts works out this
// week from them, and each plan's next workout with this week's swap. Reactive: call inside a computed.
import { computed } from "vue";
import { diffDays, todayInZone } from "../lib/dates";
import { besidePlans, kindOfPlan, placeOf, planName, projectDays, turnsOf, upNext, weekdayOf, type Plan, type PlanKindId, type PlannedDay, type PlanWorkout, type ScratchKind, type UpNext } from "../lib/plan";
import * as rules from "../lib/planDays";
import type { PlanDay, PlanFacts } from "../lib/planDays";
import type { PlanHistory } from "../lib/planHistory";
import { raceWindows, type RacePlan } from "../lib/race";
import { weeksNow } from "../lib/runWeeks";
import { mergeOrder, type PlanPlace } from "../lib/turns";
import {
  clashesWith, daysWithout, templateOf, usualWeek, weekly, weekShape, type Load, type PlanWeek, type PlanWeekShape, type SidePlan,
  type TemplateClash, type TemplatePlan,
} from "../lib/sideBySide";
import { life } from "./life";
import { plan } from "./plan";
import { deviceTimeZone } from "./profile";
import { savedRows, workout } from "./workout";

const todayHere = () => todayInZone(deviceTimeZone());

/** Every race's days (lib/race.ts), from the life events. */
export const races = computed(() => raceWindows(life.events));

const known = computed<Omit<PlanFacts, "today">>(() => ({
  plans: plan.plans,
  week: plan.week,
  events: life.events,
  races: races.value,
  done: [
    ...savedRows.value,
    ...workout.pending.map((draft) => ({
      date: draft.date, status: draft.skipped ? "skipped" : "done", planWorkoutId: draft.plan?.workoutId ?? null, sequencePosition: draft.plan?.position ?? null,
    })),
  ],
  waiting: workout.pending,
}));
/** What the plans' days are worked out from (lib/planDays.ts), as this phone knows it. */
const facts = (today: string): PlanFacts => ({ ...known.value, today });
/** The plan places of the finished workouts still waiting to send. */
const waitingPlaces = () => rules.waitingPlaces(workout.pending);

/** A plan's moves and swaps this week. */
export function weekOf(planId: string, today: string = todayHere()): PlanWeekShape {
  return weekShape(plan.week, planId, today);
}

/** Every running plan's next workout and days, as Train and Home show them (lib/planDays.ts). */
export const planDays = (today: string): PlanDay[] => rules.planDays(facts(today));

/** A plan's next workout before life events shape it (lib/planDays.ts), counting `waiting` as done. */
export const planNext = (current: Plan, waiting: readonly PlanPlace[], today: string = todayHere()): UpNext | null =>
  rules.planNext(current, facts(today), waiting);

/**
 * A plan's next `count` training days: its own order, with this week's fixes, the days life and races take out, and
 * nothing today once a workout of it is done. Empty with no workout coming.
 */
export function comingDays(current: Plan, today: string, count: number): PlannedDay[] {
  const next = planNext(current, waitingPlaces(), today);
  if (!next) return [];
  const doneToday = rules.planRows(current, facts(today)).some((row) => row.date === today);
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

/** A plan's coming days' rule (lib/planDays.ts). */
export const planSkip = (current: Parameters<typeof rules.planSkip>[0], today: string) => rules.planSkip(current, facts(today));

/** The plans a plan gives way to for sets a week, as a phrase: "Hyrox", "Upper / Lower and Hyrox". */
export const acrossWith = (current: Pick<Plan, "across">): string => rules.acrossWith(current, plan.plans);

/** A running plan as the week is worked out from it: its next place, what it did lately, and the days life takes out. */
function sidePlan(current: Plan, today: string): SidePlan | null {
  const waiting = waitingPlaces();
  const first = upNext(current, waiting);
  if (!first) return null;
  // Past the heavy-legs workouts a race leaves out (docs/training.md → Race day).
  const next = rules.racePlace(current, first, waiting, facts(today)).next;
  const rows = rules.planRows(current, facts(today));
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
    if (rules.planRows(current, known.value).some((row) => row.date >= race.day)) continue;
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
  const without = { ...facts(today), races: races.value.filter((race) => race.id !== except) };
  return plan.plans.flatMap((current) => {
    const next = upNext(current, waitingPlaces());
    if (!next) return [];
    const count = (Math.ceil((Math.max(0, diffDays(until, today)) + 1) / 7) + 1) * Math.max(1, current.weekdays.length);
    const doneToday = rules.planRows(current, without).some((row) => row.date === today);
    const coming = projectDays(current, next, today, doneToday, count, rules.planSkip(current, without), weekOf(current.id, today))
      .filter((day) => day.date <= until);
    return [{
      name: planName(current), kind: kindOfPlan(current), coming, weekdays: current.weekdays, blockWeeks: current.blockWeeks,
      lighterWeek: current.lighterWeek, lighterPlaces: current.lighterPlaces, blocksBefore: current.blocksBefore, pastDays: current.pastDays,
      workouts: current.workouts, weeks: weeksNow(current, workout.pending),
    }];
  });
}
