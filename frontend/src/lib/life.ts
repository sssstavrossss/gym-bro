// Life events (docs/training.md → Life events; README → Life events): Away, Not 100%, Sore or hurt and Busy sit above
// the plans, and every running plan follows them. The server keeps them and does the counting (Training/LifeEvents.cs);
// this file says what they do to Up next, This week and History, and how they read.
import { addDays, dayMonth, diffDays, shortDate, spanLabel, weekStart } from "./dates";
import { scratchKind, weekSets, type Plan, type PlannedDay, type PlanExercise, type UpNext } from "./plan";
import { estimateMinutes } from "./planEdit";
import { NUMBERS, type TrainingNumbers } from "./trainingNumbers";

export type LifeKind = "away" | "sick" | "sore" | "busy";

/** A life event as the server sends it. `planDays` is Busy with fewer days: each plan's days that week, by its id. */
export interface LifeEntry {
  id: string;
  kind: LifeKind;
  from: string;
  to: string;
  /** Away: none or kit. Not 100%: lighter or rest. Busy: short or fewer. Sore or hurt: null. */
  mode: string | null;
  equipment: string[];
  minutes: number | null;
  joints: string[];
  planDays: Record<string, number>;
  answer: string | null;
  note: string | null;
}

/** What the app sends: every field, each time. */
export interface LifeBody {
  kind: LifeKind;
  from: string;
  to: string;
  mode: string | null;
  equipment?: string[];
  minutes?: number | null;
  joints?: string[];
  planDays?: Record<string, number>;
  note?: string | null;
}

/** The kinds Life happens offers, in its order. Sore or hurt and Away with what's there come with step D3. */
export const LIFE_KINDS: { id: LifeKind; title: string; sub: string; icon: string }[] = [
  { id: "away", title: "Away", sub: "Time off or away from your gym: a holiday, a work trip, a new baby, a move", icon: "plane" },
  { id: "sick", title: "Not 100%", sub: "A cold, a bad night, run down", icon: "thermo" },
  { id: "busy", title: "Busy", sub: "Less time this week or next", icon: "clock" },
];

const ICONS: Record<string, string> = { away: "plane", sick: "thermo", sore: "bandage", busy: "clock" };
export const lifeIcon = (kind: string): string => ICONS[kind] ?? "cal";

export const isLive = (event: Pick<LifeEntry, "from" | "to">, today: string): boolean => event.from <= today && today <= event.to;

/** The plans wait on its days: Away with no training, or Not 100% resting (server `LifeEntry.Waits`). */
export const waits = (event: Pick<LifeEntry, "kind" | "mode">): boolean =>
  (event.kind === "away" && event.mode === "none") || (event.kind === "sick" && event.mode === "rest");

/** The card's events: those on now or coming, live first, then by when they start. */
export function shownEvents(events: readonly LifeEntry[], today: string): LifeEntry[] {
  return events
    .filter((event) => event.to >= today)
    .sort((a, b) => Number(isLive(b, today)) - Number(isLive(a, today)) || (a.from < b.from ? -1 : a.from > b.from ? 1 : a.kind < b.kind ? -1 : 1));
}

/** The plans wait on this day. */
export function waitsOn(events: readonly LifeEntry[], day: string): LifeEntry | null {
  return events.find((event) => waits(event) && isLive(event, day)) ?? null;
}

/** The day the plans pick up again, when they wait today: the day after the waiting runs out (one event after another), else null. */
export function backOn(events: readonly LifeEntry[], today: string): string | null {
  let day = today;
  for (let guard = 0; guard < 800 && waitsOn(events, day); guard++) day = addDays(day, 1);
  return day === today ? null : day;
}

/** The live event of a kind and mode, if any. */
export function liveOf(events: readonly LifeEntry[], today: string, kind: LifeKind, mode?: string): LifeEntry | null {
  return events.find((event) => event.kind === kind && (mode == null || event.mode === mode) && isLive(event, today)) ?? null;
}

/**
 * Not 100% resting just ended: the first workout back is lighter, when it comes within `restBackDays` and nothing has
 * been done since the rest began (`lastDone`, the latest workout done).
 */
export function restedBack(events: readonly LifeEntry[], today: string, lastDone: string | null, numbers: TrainingNumbers = NUMBERS): boolean {
  const rest = events
    .filter((event) => event.kind === "sick" && event.mode === "rest" && event.to < today)
    .sort((a, b) => (a.to < b.to ? 1 : -1))[0];
  if (!rest || diffDays(today, rest.to) > numbers.life.restBackDays) return false;
  return lastDone == null || lastDone < rest.from;
}

/** How life shapes a plan's next workout today. */
export interface LifeToday {
  /** Not 100% lighter. */
  lighter: boolean;
  /** The first workout back after resting. */
  rested: boolean;
  /** Busy with shorter workouts: its minutes. */
  busyMinutes: number | null;
}

export function lifeToday(events: readonly LifeEntry[], today: string, lastDone: string | null, numbers: TrainingNumbers = NUMBERS): LifeToday {
  return {
    lighter: !!liveOf(events, today, "sick", "lighter"),
    rested: restedBack(events, today, lastDone, numbers),
    busyMinutes: liveOf(events, today, "busy", "short")?.minutes ?? null,
  };
}

/**
 * A workout's exercises cut to fit `minutes` (Busy with shorter workouts): accessories go from the end while it runs
 * over; the main lifts (the first `mainLifts`) stay with their sets. `setsOf` is what each exercise does this week.
 */
export function trimmed(
  exercises: readonly PlanExercise[],
  minutes: number,
  planMinutes: number,
  setsOf: (exercise: PlanExercise) => number = (exercise) => exercise.sets,
  numbers: TrainingNumbers = NUMBERS,
): PlanExercise[] {
  const time = (list: readonly PlanExercise[]) => estimateMinutes(list.map((item) => ({ ...item, sets: setsOf(item) })), planMinutes);
  let list = [...exercises];
  while (list.length > numbers.life.mainLifts && time(list) > minutes) list = list.slice(0, -1);
  return list;
}

/**
 * The plan's next workout as life makes it today (docs/training.md → Life events). Not 100% lighter, and the first
 * workout back after resting: a third fewer sets and 2 more reps in reserve, weights kept (not in a lighter week, which
 * is lighter already). Busy with shorter workouts: accessories dropped to fit and this week's priority step waits. A
 * Cardio or Mobility plan keeps its workouts on a busy week. Unchanged, the same object comes back.
 */
export function lifeNext(
  next: UpNext,
  plan: Pick<Plan, "minutes"> & { kind?: string | null },
  today: LifeToday,
  numbers: TrainingNumbers = NUMBERS,
): UpNext {
  const ease = !next.lighter && (today.lighter || today.rested);
  const busy = today.busyMinutes != null && !scratchKind(plan.kind);
  if (!ease && !busy) return next;
  // The week's sets made plain (a lighter week's are halved when it starts, so those stay as made).
  const steps = (next.stepWeeks ?? []).filter((week) => !busy || week !== next.week);
  let exercises = next.lighter
    ? next.workout.exercises
    : next.workout.exercises.map((item) => ({ ...item, sets: weekSets(item, false, next.week, steps, numbers), grow: 0 }));
  if (ease) exercises = exercises.map((item) => ({ ...item, sets: Math.max(1, Math.round(item.sets * numbers.life.lighterSets)) }));
  const setsOf = (item: PlanExercise) => (next.lighter ? weekSets(item, true) : item.sets);
  const kept = busy ? trimmed(exercises, today.busyMinutes!, plan.minutes, setsOf, numbers) : exercises;
  const dropped = exercises.slice(kept.length).map((item) => item.exerciseId);
  const minutes = estimateMinutes(kept.map((item) => ({ ...item, sets: setsOf(item) })), plan.minutes);
  return {
    ...next,
    workout: { ...next.workout, exercises: kept, minutes: busy || ease ? minutes : next.workout.minutes },
    rir: ease ? next.rir + numbers.life.lighterRir : next.rir,
    life: { lighter: ease ? (today.lighter ? "sick" : "rested") : null, busy, dropped },
  };
}

/** " · lighter, not 100%", " · lighter, first back", " · busy week", both, for Up next's line; "" otherwise. */
export function lifeTag(next: Pick<UpNext, "life">): string {
  const life = next.life;
  if (!life) return "";
  const lighter = life.lighter === "sick" ? " · lighter, not 100%" : life.lighter === "rested" ? " · lighter, first back" : "";
  return `${lighter}${life.busy ? " · busy week" : ""}`;
}

/** Busy with fewer days covering `date`: the days this plan keeps that week, or null. */
export function busyDays(events: readonly LifeEntry[], planId: string, date: string): number | null {
  const week = weekStart(date);
  const end = addDays(week, 6);
  const busy = events.find((event) => event.kind === "busy" && event.mode === "fewer" && event.from <= end && week <= event.to && event.planDays[planId] != null);
  return busy ? busy.planDays[planId] : null;
}

/**
 * Up next's coming days skip what life takes out (lib/plan.ts `projectDays`): days the plans wait, and in a busy week
 * with fewer days, the days past the ones kept (counting this week's done already, `doneThisWeek`).
 */
export function skipDay(events: readonly LifeEntry[], planId: string, today: string, doneThisWeek: number) {
  if (!events.length) return () => false;
  const thisWeek = weekStart(today);
  return (date: string, taken: readonly PlannedDay[]): boolean => {
    if (waitsOn(events, date)) return true;
    const keep = busyDays(events, planId, date);
    if (keep == null) return false;
    const week = weekStart(date);
    const already = taken.filter((day) => weekStart(day.date) === week).length + (week === thisWeek ? doneThisWeek : 0);
    return already >= keep;
  };
}

/** This week's days the plans wait, as the strip reads them: "away" or "resting", by date. */
export function waitWords(events: readonly LifeEntry[], dates: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const date of dates) {
    const event = waitsOn(events, date);
    if (event) out[date] = event.kind === "away" ? "away" : "resting";
  }
  return out;
}

/** Days the plans waited, as breaks your usual steps over (lib/trainingPages.ts `usualWeeks`): never a fresh start. */
export function awaySpans(events: readonly LifeEntry[], today: string): { start: string; end: string; days: number }[] {
  return events
    .filter((event) => waits(event) && event.from <= today)
    .map((event) => ({ start: event.from, end: event.to, days: diffDays(event.to, event.from) + 1 }));
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** "Busy this week", "Busy next week", "Busy · 4 – 10 Jan". */
export function busyTitle(from: string, today: string): string {
  const week = weekStart(today);
  if (weekStart(from) === week) return "Busy this week";
  if (weekStart(from) === addDays(week, 7)) return "Busy next week";
  return `Busy · ${spanLabel(from, addDays(from, 6))}`;
}

/** "Upper / Lower 2 days, Easy runs 1": each plan's days in a busy week with fewer. */
export function fewerLine(planDays: Record<string, number>, plans: readonly { id: string; name: string }[]): string {
  const rows = plans.filter((plan) => planDays[plan.id] != null).map((plan) => ({ name: plan.name, days: planDays[plan.id] }));
  return rows.map((row, index) => (index === 0 ? `${row.name} ${plural(row.days, "day")}` : `${row.name} ${row.days}`)).join(", ");
}

/** An event on Train's card: its title, line, when, and what ending it is called. */
export interface LifeCardRow {
  title: string;
  sub: string;
  when: string;
  end: string;
}

export function lifeCard(event: LifeEntry, today: string, plans: readonly { id: string; name: string }[] = []): LifeCardRow {
  const live = isLive(event, today);
  const ahead = diffDays(event.from, today);
  const when = live
    ? `Day ${diffDays(today, event.from) + 1} of ${diffDays(event.to, event.from) + 1}`
    : ahead === 1 ? "Starts tomorrow" : `Starts in ${ahead} days`;
  const until = event.to === today ? "today" : `until ${shortDate(event.to)}`;
  if (event.kind === "away") {
    return {
      title: `Away · ${spanLabel(event.from, event.to)}`,
      sub: event.mode === "kit" ? `Training with what's there · ${event.minutes ?? 0} min` : "No training · every plan waits",
      when, end: live ? "I'm back" : "Cancel",
    };
  }
  if (event.kind === "sick") {
    const lighter = event.mode === "lighter";
    return {
      title: `Not 100% · ${lighter ? "lighter" : "resting"} ${live ? until : `${dayMonth(event.from)} – ${dayMonth(event.to)}`}`,
      sub: lighter ? "A third fewer sets, 2 more reps in reserve" : "Every plan waits; the first workout back is lighter",
      when, end: live ? "I'm better" : "Cancel",
    };
  }
  if (event.kind === "sore") return { title: "Sore or hurt", sub: `Until ${shortDate(event.to)}`, when, end: live ? "End early" : "Cancel" };
  return {
    title: busyTitle(event.from, today),
    sub: event.mode === "short" ? `${event.minutes ?? 0}-min workouts: main lifts keep their sets` : `Fewer days: ${fewerLine(event.planDays, plans)}`,
    when, end: live ? "End early" : "Cancel",
  };
}

/** "Welcome back", "Glad you're better", "Back to normal", or "Cancelled" for one that hadn't begun. */
export function endedToast(event: Pick<LifeEntry, "kind" | "from" | "to">, today: string): string {
  if (!isLive(event, today) || event.from === today) return "Cancelled";
  return event.kind === "away" ? "Welcome back" : event.kind === "sick" ? "Glad you're better" : "Back to normal";
}

/** "Every plan follows it: Upper / Lower and Easy runs." under the card. */
export function followLine(count: number, names: readonly string[]): string {
  if (!names.length) return "";
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  return `${names.length > 1 ? "Every plan" : "Your plan"} follows ${count > 1 ? "these" : "it"}: ${list}.`;
}

/** What saving says, with Undo: "Away 20 – 27 Dec", "Lighter for 3 days", "Busy next week". */
export function savedToast(body: Pick<LifeBody, "kind" | "from" | "to" | "mode">, today: string): string {
  if (body.kind === "away") return `Away ${spanLabel(body.from, body.to)}`;
  if (body.kind === "sick") return `${body.mode === "rest" ? "Resting" : "Lighter"} ${sickWords(diffDays(body.to, body.from) + 1)}`;
  if (body.kind === "busy") return busyTitle(body.from, today);
  return "Saved";
}

/** "today", "for 3 days", "for a week". */
export function sickWords(days: number): string {
  return days <= 1 ? "today" : days === 7 ? "for a week" : `for ${days} days`;
}

/** What one of each kind clashes with: the same kind sharing a day, besides itself. */
export function clash(events: readonly LifeEntry[], body: Pick<LifeBody, "kind" | "from" | "to">, id: string | null): LifeEntry | null {
  return events.find((event) => event.id !== id && event.kind === body.kind && event.from <= body.to && body.from <= event.to) ?? null;
}

/** An event sent again as it was (Undo of an end or a change). */
export function bodyOf(event: LifeEntry): LifeBody {
  return {
    kind: event.kind, from: event.from, to: event.to, mode: event.mode, equipment: [...event.equipment], minutes: event.minutes,
    joints: [...event.joints], planDays: { ...event.planDays }, note: event.note,
  };
}

/** History's rows for the events in a plan's time (lib/planHistory.ts): what each did, past tense, with its note. */
export interface LifeHistoryRow {
  key: string;
  icon: string;
  on: string;
  title: string;
  line: string;
  note: string | null;
}

export function lifeHistory(events: readonly LifeEntry[], from: string, to: string, today: string): LifeHistoryRow[] {
  return events
    .filter((event) => event.from <= today && event.from <= to && event.to >= from)
    .map((event) => ({
      key: `l${event.id}`, icon: lifeIcon(event.kind), on: event.from, note: event.note,
      title: historyTitle(event),
      line: historyLine(event, today),
    }));
}

function historyTitle(event: LifeEntry): string {
  const span = event.from === event.to ? dayMonth(event.from) : spanLabel(event.from, event.to);
  if (event.kind === "away") return `Away · ${span}`;
  if (event.kind === "sick") return `Not 100% · ${span}`;
  if (event.kind === "sore") return `Sore or hurt · ${span}`;
  return `Busy week · ${span}`;
}

function historyLine(event: LifeEntry, today: string): string {
  const going = event.to >= today;
  if (event.kind === "away") return event.mode === "kit" ? "Trained with what was there" : going ? "No training: every plan waits" : "No training: every plan waited, then picked up where it was";
  if (event.kind === "sick") return event.mode === "rest" ? (going ? "Resting: every plan waits" : "Rested: every plan waited") : "Lighter: a third fewer sets";
  if (event.kind === "sore") return "Exercises that load it swapped";
  return event.mode === "short" ? `${event.minutes ?? 0}-min workouts` : "Fewer days, nothing skipped";
}
