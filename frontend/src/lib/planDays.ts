// A running plan's days (docs/training.md → Several plans): its next workout and the days it comes on, once this
// week's fixes, the other plans, life events and races have shaped it. The app asks with its own state
// (state/sideBySide.ts) and the server with the account's (src/rules/nextWorkout.ts), so both give the same answer.
import { acrossNext } from "./across";
import { addDays } from "./dates";
import { lifeNext, lifeToday, skipDay, waitsOn, type LifeEntry } from "./life";
import { doneThisWeek, kindOfPlan, planName, projectDays, upNext, type Plan, type PlanKindId, type PlannedDay, type PlanWorkout, type UpNext } from "./plan";
import { listed } from "./priorities";
import { passedOut, raceNext, raceSkip, type RaceWindow } from "./race";
import { weeksNow } from "./runWeeks";
import { legsNext, swapNext, weekShape, type Load, type WeekChangeBody } from "./sideBySide";
import { NUMBERS } from "./trainingNumbers";
import { ownIds, type PlanPlace } from "./turns";

/** A workout done or skipped, as the history lists it. `planWorkoutId`: the plan workout it counts as, if any. */
export interface PastWorkout {
  date: string;
  status: string;
  planWorkoutId: string | null;
  sequencePosition: number | null;
}

/** What a plan's days are worked out from. */
export interface PlanFacts {
  today: string;
  /** Every running plan. */
  plans: readonly Plan[];
  /** This week's fixes to them. */
  week: readonly (WeekChangeBody & { week?: string })[];
  events: readonly LifeEntry[];
  races: readonly RaceWindow[];
  /** The history, with the workouts waiting to send. */
  done: readonly PastWorkout[];
  /** The finished workouts still waiting to send, which the plans don't count yet. */
  waiting: readonly { id: string; plan?: PlanPlace | null; skipped?: boolean }[];
}

/** The places in their plans of the workouts waiting to send. */
export const waitingPlaces = (waiting: PlanFacts["waiting"]): PlanPlace[] => waiting.flatMap((item) => (item.plan ? [item.plan] : []));

const loadOf = (current: Pick<Plan, "loads">) => (id: string) => current.loads?.[id]?.load ?? "none";

const weekOf = (current: Pick<Plan, "id">, facts: PlanFacts) => weekShape(facts.week, current.id, facts.today);

/** A plan's workouts done or skipped, the ones it has dropped since too. */
export function planRows(current: Pick<Plan, "workouts" | "turns">, facts: Pick<PlanFacts, "done">): { date: string; workoutId: string; position: number | null; done: boolean }[] {
  const ids = ownIds(current);
  return facts.done.flatMap((row) => (row.planWorkoutId != null && ids.has(row.planWorkoutId)
    ? [{ date: row.date, workoutId: row.planWorkoutId, position: row.sequencePosition, done: row.status === "done" }] : []));
}

/** The plans a plan gives way to for sets a week, as a phrase: "Hyrox", "Upper / Lower and Hyrox". */
export function acrossWith(current: Pick<Plan, "across">, plans: readonly Plan[]): string {
  return listed((current.across?.with ?? []).flatMap((id) => {
    const other = plans.find((item) => item.id === id);
    return other ? [planName(other)] : [];
  })) || "another plan";
}

/**
 * A plan's coming days' rule (lib/plan.ts `projectDays`): life's days the plans wait and a busy week's fewer days, and
 * the races' (lib/race.ts `raceSkip`): days the plan waits, heavy-legs workouts left out, and the race in a run's place.
 */
export function planSkip(current: Pick<Plan, "id" | "split" | "kind" | "workouts" | "turns" | "loads">, facts: PlanFacts) {
  const { today } = facts;
  // A busy week's fewer days count the ones done.
  const lifeSkip = skipDay(facts.events, current.id, today, doneThisWeek(ownIds(current), facts.done, today));
  const raceDay = raceSkip(facts.races, kindOfPlan(current), loadOf(current), today);
  return (date: string, taken: readonly PlannedDay[], workout: PlanWorkout): boolean | "out" | "race" => {
    if (lifeSkip(date, taken)) return true;
    const said = raceDay(date, workout);
    return said === "wait" ? true : said;
  };
}

/** How many weeks ahead a workout's next day is looked for: past the weeks a race keeps heavy legs away. */
export const WEEKS_AHEAD = 6;

/** A plan not started yet, as its setup has it. */
export interface NewPlan { kind: PlanKindId; weekdays: readonly number[]; workouts: readonly (PlanWorkout & { load: Load })[] }

/**
 * A new plan's first training days if it started now, as many as it has a week: the days it gets once it has, from its
 * first workout on the first of its days to come. A workout a race leaves out or stands in for is there too, marked `out`.
 */
export function startingDays(made: NewPlan, facts: PlanFacts, count = new Set(made.weekdays).size): PlannedDay[] {
  const loads = Object.fromEntries(made.workouts.map(({ id, load }) => [id, { load, read: load }]));
  const skip = planSkip({ id: "", split: "custom", kind: made.kind, workouts: [...made.workouts], loads }, facts);
  return projectDays(made, { position: 0 }, facts.today, false, count, skip, undefined, true);
}

/**
 * Where a plan's line is with a race about (docs/training.md → Race day): past the heavy-legs workouts left out since
 * its last one, and past those left out on their coming days (`head` keeps where it stood, for the coming days), with
 * the day its next one comes on. No race near: as it was.
 */
export function racePlace(current: Plan, first: UpNext, waiting: readonly PlanPlace[], facts: PlanFacts): { next: UpNext; on: string | null } {
  const { today } = facts;
  const rows = planRows(current, facts);
  const last = rows.map((row) => row.date).sort().at(-1) ?? null;
  const from = last ? addDays(last, 1) : current.startDate;
  const near = facts.races.filter((race) => addDays(race.easyTo, NUMBERS.race.backDays) >= (from < today ? from : today));
  if (!near.length) return { next: first, on: null };
  const head = passedOut({ ...current, kind: kindOfPlan(current) }, first.position, from, today, near, loadOf(current), (day) => !!waitsOn(facts.events, day), first.turns);
  const doneToday = rows.some((row) => row.date === today);
  const day = projectDays(current, { ...first, position: head }, today, doneToday, 1, planSkip(current, facts), weekOf(current, facts))[0] ?? null;
  const position = day?.position ?? head;
  const next = position === first.position ? first : upNext(current, waiting, position) ?? first;
  return { next: { ...next, head }, on: day?.date ?? null };
}

/** The next workout as the race around its day makes it (lib/race.ts `raceNext`). */
function raceShaped(next: UpNext, current: Plan, on: string | null, facts: PlanFacts): UpNext {
  if (!on) return next;
  const legs = loadOf(current);
  const lastLegs = planRows(current, facts).filter((row) => row.done && legs(row.workoutId) === "legs").map((row) => row.date).sort().at(-1) ?? null;
  return raceNext(next, { ...current, kind: kindOfPlan(current) }, on, facts.races, legs(next.workout.id), lastLegs, weeksNow(current, facts.waiting)?.week ?? null);
}

/**
 * A plan's next workout, counting finished ones waiting to send, with this week's swap and the sets it gives up while
 * other plans run (docs/training.md → Sets counted across plans), and what a race makes of it on the day it comes
 * (docs/training.md → Race day): past the heavy-legs workouts left out, tapered, easy or lighter. Every way to start
 * one comes through here.
 */
export function planNext(current: Plan, facts: PlanFacts, waiting: readonly PlanPlace[] = waitingPlaces(facts.waiting)): UpNext | null {
  const first = upNext(current, waiting);
  if (!first) return null;
  const { next: placed, on } = racePlace(current, first, waiting, facts);
  const next = swapNext(placed, current, weekOf(current, facts));
  const across = acrossNext(next, current.across, current.minutes, acrossWith(current, facts.plans));
  return across ? raceShaped(across, current, on, facts) : null;
}

/** A plan as Train and Home show it today. */
export interface PlanDay {
  plan: Plan;
  /** Its next workout, as it would be done today. */
  next: UpNext;
  /** Its next days, as many as it trains a week unless more were asked for. The ones a race leaves out or takes are between them, marked `out`. */
  days: PlannedDay[];
  /** One of its workouts was done or skipped today: the next one comes from tomorrow. */
  doneToday: boolean;
}

/**
 * Every running plan's day, for the ones with a workout to come: its next workout made lighter or shorter by life
 * events (docs/training.md → Life events) and this week's lighter legs (docs/training.md → Plans side by side), and
 * its next days, `weeks` of them.
 */
export function planDays(facts: PlanFacts, weeks = 1): PlanDay[] {
  const { today } = facts;
  // After resting, the first workout back is lighter, whatever the last one was.
  const lastDone = facts.done.filter((row) => row.status === "done").map((row) => row.date).sort().at(-1) ?? null;
  const life = lifeToday(facts.events, today, lastDone);
  return facts.plans.flatMap((plan) => {
    const planned = planNext(plan, facts);
    if (!planned) return [];
    const next = legsNext(lifeNext(planned, plan, life), plan, facts.week, today);
    const doneToday = planRows(plan, facts).some((row) => row.date === today);
    const days = projectDays(plan, next, today, doneToday, plan.weekdays.length * weeks, planSkip(plan, facts), weekOf(plan, facts), true);
    return [{ plan, next, days, doneToday }];
  });
}
