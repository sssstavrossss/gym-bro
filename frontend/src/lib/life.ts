// Life events (docs/training.md → Life events; README → Life events): Away, Not 100%, Sore or hurt, Busy and Race sit
// above the plans, and every running plan follows them. The server keeps them and does the counting (Training/LifeEvents.cs);
// this file says what they do to Up next, This week and History, and how they read.
import { addDays, dayMonth, diffDays, shortDate, spanLabel, weekStart } from "./dates";
import { EQUIPMENT, JOINTS, madeLighter, scratchKind, weekSets, type LifeSwap, type LifeWorkout, type Plan, type PlannedDay, type PlanExercise, type PlanWorkout, type UpNext } from "./plan";
import { estimateMinutes } from "./planEdit";
import { raceDate, raceHistoryLine, raceTitle, raceWindows, repeats } from "./race";
import { NUMBERS, type TrainingNumbers } from "./trainingNumbers";

export type LifeKind = "away" | "sick" | "sore" | "busy" | "race";

/** A life event as the server sends it. `planDays` is Busy with fewer days: each plan's days that week, by its id. */
export interface LifeEntry {
  id: string;
  kind: LifeKind;
  from: string;
  to: string;
  /** Away: none or kit. Not 100%: lighter or rest. Busy: short or fewer. Race: its type (lib/race.ts). Sore or hurt: null. */
  mode: string | null;
  equipment: string[];
  minutes: number | null;
  joints: string[];
  planDays: Record<string, number>;
  /** Sore or hurt: yes, more or keep. Race: raced or skipped (Didn't race). */
  answer: string | null;
  note: string | null;
  /** A race's own name ("City 10K"). Absent from an older server. */
  name?: string | null;
  /** A race's time, in seconds, once logged. */
  seconds?: number | null;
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
  name?: string | null;
}

/** The kinds Life happens offers, in its order. */
export const LIFE_KINDS: { id: LifeKind; title: string; sub: string; icon: string }[] = [
  { id: "away", title: "Away", sub: "Time off or away from your gym: a holiday, a work trip, a new baby, a move", icon: "plane" },
  { id: "sick", title: "Not 100%", sub: "A cold, a bad night, run down", icon: "thermo" },
  { id: "sore", title: "Sore or hurt", sub: "Go easy on a joint for a while", icon: "bandage" },
  { id: "busy", title: "Busy", sub: "Less time this week or next", icon: "clock" },
  { id: "race", title: "Race", sub: "A race, a Hyrox, a day to be fresh for", icon: "flag" },
];

/** Sore or hurt's answers: Yes, back in; A week more; Go easy for good. */
export type SoreAnswer = "yes" | "more" | "keep";

const listed = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "knees", "lower back", "knees and ankles". */
export function jointWords(joints: readonly string[]): string {
  return listed(JOINTS.filter((item) => joints.includes(item.id)).map((item) => item.label.toLowerCase()));
}

/** "dumbbells and body weight". */
export function kitWords(equipment: readonly string[]): string {
  return listed(EQUIPMENT.filter((item) => equipment.includes(item.id)).map((item) => item.label.toLowerCase()));
}

/** Knees are "they", a lower back is "it". */
const many = (joints: readonly string[]) => joints.length !== 1 || joints[0] !== "lower-back";

const ICONS: Record<string, string> = { away: "plane", sick: "thermo", sore: "bandage", busy: "clock", race: "flag" };
/** Sore knees, hips or ankles put runs on the bike (server `life.bikeFor`). */
const BIKE_FOR: readonly string[] = NUMBERS.life.bikeFor;
export const lifeIcon = (kind: string): string => ICONS[kind] ?? "cal";

export const isLive = (event: Pick<LifeEntry, "from" | "to">, today: string): boolean => event.from <= today && today <= event.to;

/** The plans wait on its days: Away with no training, or Not 100% resting (server `LifeEntry.Waits`). */
export const waits = (event: Pick<LifeEntry, "kind" | "mode">): boolean =>
  (event.kind === "away" && event.mode === "none") || (event.kind === "sick" && event.mode === "rest");

/**
 * The card's events: those on now or coming, a Sore or hurt that asks, and a race until its easy days are over (lib/race.ts),
 * live first, then by when they start.
 */
export function shownEvents(events: readonly LifeEntry[], today: string): LifeEntry[] {
  const races = raceWindows(events);
  return events
    .filter((event) => event.to >= today || soreDue(event, today) || (event.kind === "race" && (races.find((race) => race.id === event.id)?.easyTo ?? event.to) >= today))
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
  /** The day, for each plan's spans (Away with what's there, Sore or hurt) and the week after one. */
  date?: string;
}

export function lifeToday(events: readonly LifeEntry[], today: string, lastDone: string | null, numbers: TrainingNumbers = NUMBERS): LifeToday {
  return {
    lighter: !!liveOf(events, today, "sick", "lighter"),
    rested: restedBack(events, today, lastDone, numbers),
    busyMinutes: liveOf(events, today, "busy", "short")?.minutes ?? null,
    date: today,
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
 * The plan's next workout as life makes it today (docs/training.md → Life events). Away with what's there and Sore or
 * hurt: the workout as the server remade it (the plan's `life`), a run logged as a session on the bike. Not 100%
 * lighter, and the first workout back after resting: a third fewer sets and 2 more reps in reserve (not when it's
 * lighter already: a lighter week, or the first legs back after a race; a run a race made shorter keeps its repeats);
 * back in after a Sore or hurt, just what it swapped (the plan's `lifeEase`). Busy with shorter workouts, and Away's
 * minutes: accessories dropped to fit; a busy week's priority step waits. A Cardio or Mobility plan keeps its
 * workouts' length. Unchanged, the same object comes back.
 */
export function lifeNext(
  next: UpNext,
  plan: Pick<Plan, "minutes"> & Partial<Pick<Plan, "life" | "lifeEase">> & { kind?: string | null },
  today: LifeToday,
  numbers: TrainingNumbers = NUMBERS,
): UpNext {
  const on = today.date;
  const span = on ? plan.life?.find((item) => item.from <= on && on <= item.to) ?? null : null;
  const remade = span?.workouts.find((item) => item.id === next.workout.id) ?? null;
  const scratch = scratchKind(plan.kind);
  const already = madeLighter(next);
  const ease = !already && (today.lighter || today.rested);
  const busy = today.busyMinutes != null && !scratch;
  const kit = !!span?.equipment.length && !scratch;
  const fits = [busy ? today.busyMinutes : null, kit ? span!.minutes : null].filter((value): value is number => value != null);
  const base = remade && !remade.bike ? remade.exercises : next.workout.exercises;
  const backIn = on && !ease && !already ? (plan.lifeEase ?? []).filter((item) => item.from <= on && on <= item.to).flatMap((item) => item.exercises) : [];
  const eased = [...new Set(backIn)].filter((id) => base.some((item) => item.exerciseId === id));
  if (!ease && !fits.length && !remade && !kit && !eased.length) return next;
  // The week's sets made plain (a lighter week's are halved when it starts, so those stay as made).
  const steps = (next.stepWeeks ?? []).filter((week) => !busy || week !== next.week);
  let exercises = next.lighter ? base : base.map((item) => ({ ...item, sets: weekSets(item, false, next.week, steps, numbers), grow: 0 }));
  // A run a race made shorter keeps the repeats it has left. One the server remade isn't shorter yet.
  const shorter = !!next.race && base === next.workout.exercises;
  const fewer = (item: PlanExercise) => (shorter && repeats(item) ? item : { ...item, sets: Math.max(1, Math.round(item.sets * numbers.life.lighterSets)) });
  // What a race made lighter keeps that when the server remade its exercises.
  if (ease || (already && !next.lighter && base !== next.workout.exercises)) exercises = exercises.map(fewer);
  else if (eased.length) exercises = exercises.map((item) => (eased.includes(item.exerciseId) ? fewer(item) : item));
  const setsOf = (item: PlanExercise) => (next.lighter ? weekSets(item, true) : item.sets);
  const minutes = fits.length ? Math.min(...fits) : null;
  const kept = minutes != null ? trimmed(exercises, minutes, plan.minutes, setsOf, numbers) : exercises;
  const dropped = exercises.slice(kept.length).map((item) => item.exerciseId);
  const retime = (minutes != null || ease || eased.length > 0 || (remade != null && !remade.bike)) && kept.length > 0;
  return {
    ...next,
    workout: { ...next.workout, exercises: kept, minutes: retime ? estimateMinutes(kept.map((item) => ({ ...item, sets: setsOf(item) })), plan.minutes) : next.workout.minutes },
    rir: ease ? next.rir + numbers.life.lighterRir : next.rir,
    life: {
      lighter: ease ? (today.lighter ? "sick" : "rested") : null, busy, dropped,
      kit, joints: remade ? span!.joints : [], bike: !!remade?.bike, eased,
    },
  };
}

/**
 * " · lighter, not 100%", " · busy week", " · with what's there", " · on the bike · easy on knees", " · lighter legs"
 * (Fix on a clash with another plan), together; "" otherwise.
 */
export function lifeTag(next: Pick<UpNext, "life">): string {
  const life = next.life;
  if (!life) return "";
  const parts = [
    life.lighter === "sick" ? "lighter, not 100%" : life.lighter === "rested" ? "lighter, first back" : "",
    life.eased?.length ? "lighter, back in" : "",
    life.legs?.length ? "lighter legs" : "",
    life.busy ? "busy week" : "",
    life.kit ? "with what's there" : "",
    life.bike ? "on the bike" : "",
    life.joints?.length ? `easy on ${jointWords(life.joints)}` : "",
  ];
  return parts.filter(Boolean).map((part) => ` · ${part}`).join("");
}

/**
 * What an event does to one workout, for the sheet's lists: "Barbell Bench Press → Dumbbell Bench Press · − Face Pull
 * · ~58 → ~40 min". The swaps (− when left out), then what the minutes drop, then the time when it changes.
 */
export function swapLine(
  workout: PlanWorkout,
  remade: LifeWorkout | null,
  minutes: number | null,
  planMinutes: number,
  nameOf: (id: string) => string,
  numbers: TrainingNumbers = NUMBERS,
): string {
  if (remade?.bike) return "On the bike, the same minutes";
  const exercises = remade ? remade.exercises : workout.exercises;
  const kept = minutes != null ? trimmed(exercises, minutes, planMinutes, undefined, numbers) : exercises;
  // A swap the minutes drop again reads as left out, not as a swap and a drop.
  const gone = new Set(exercises.slice(kept.length).map((item) => item.exerciseId));
  const swaps = (remade?.swaps ?? []).map((swap: LifeSwap) => (swap.to && !gone.has(swap.to) ? `${nameOf(swap.from)} → ${nameOf(swap.to)}` : `− ${nameOf(swap.from)}`));
  const swappedIn = new Set((remade?.swaps ?? []).flatMap((swap) => (swap.to ? [swap.to] : [])));
  const dropped = [...gone].filter((id) => !swappedIn.has(id)).map((id) => `− ${nameOf(id)}`);
  const before = estimateMinutes(workout.exercises, planMinutes);
  const after = estimateMinutes(kept, planMinutes);
  const parts = [...swaps, ...dropped, ...(after !== before && workout.exercises.length ? [`~${before} → ~${after} min`] : [])];
  return parts.length ? parts.join(" · ") : "No change";
}

/** The joints of the event `id`. */
export const jointsOf = (events: readonly LifeEntry[], id: string): string[] => events.find((event) => event.id === id)?.joints ?? [];

/** Sore or hurt asks "Knees better?" from its last day until answered, for `askDays`. */
export function soreDue(event: LifeEntry, today: string, numbers: TrainingNumbers = NUMBERS): boolean {
  return event.kind === "sore" && event.answer == null && event.from <= today && event.to <= today && diffDays(today, event.to) <= numbers.life.askDays;
}

/** "Knees better?" */
export const dueTitle = (event: Pick<LifeEntry, "joints">): string => `${capital(jointWords(event.joints))} better?`;

const WEEK_WORDS = ["A week", "A week", "Two weeks", "Three weeks", "Four weeks", "Five weeks", "Six weeks", "Seven weeks", "Eight weeks"];

/**
 * "Two weeks of going easy end today. If they're fine, what was swapped comes back, lighter for a week." From
 * `seeDays` on it adds "If it isn't better, see a doctor or physio."
 */
export function dueLine(event: Pick<LifeEntry, "from" | "to" | "joints">, today: string, numbers: TrainingNumbers = NUMBERS): string {
  const days = diffDays(event.to, event.from) + 1;
  const weeks = Math.max(1, Math.round(days / 7));
  const span = WEEK_WORDS[weeks] ?? `${weeks} weeks`;
  const ends = event.to >= today ? (weeks === 1 ? "ends today" : "end today") : `ended ${shortDate(event.to)}`;
  const line = `${span} of going easy ${ends}. If ${many(event.joints) ? "they're" : "it's"} fine, what was swapped comes back, lighter for a week.`;
  // As many weeks as it says: four, rounded, is four.
  return weeks * 7 >= numbers.life.seeDays ? `${line} If it isn't better, see a doctor or physio.` : line;
}

/** What answering says, with Undo: "Knees back in, lighter for a week", "A week more, until Mon 4 Jan", "Knees added to Go easy on". */
export function answeredToast(event: Pick<LifeEntry, "joints">, answer: SoreAnswer, to: string): string {
  const joints = capital(jointWords(event.joints));
  if (answer === "more") return `A week more, until ${shortDate(to)}`;
  return answer === "yes" ? `${joints} back in, lighter for a week` : `${joints} added to Go easy on`;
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

/**
 * Days the plans waited, as breaks your usual steps over (lib/trainingPages.ts `usualWeeks`): never a fresh start. A race
 * counts from race week to its easy days' end (lib/race.ts), as lighter weeks that aren't your usual.
 */
export function awaySpans(events: readonly LifeEntry[], today: string): { start: string; end: string; days: number }[] {
  const races = raceWindows(events)
    .filter((race) => !race.skipped && (race.weekFrom ?? race.before) <= today)
    .map((race) => ({ start: race.weekFrom ?? race.before, end: race.easyTo }));
  return [...events.filter((event) => waits(event) && event.from <= today).map((event) => ({ start: event.from, end: event.to })), ...races]
    .map((span) => ({ ...span, days: diffDays(span.end, span.start) + 1 }));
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
      sub: event.mode === "kit" ? `Training with ${kitWords(event.equipment) || "what's there"} · ${event.minutes ?? 0} min` : "No training · every plan waits",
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
  if (event.kind === "race") return { title: `${raceTitle(event)} · ${dayMonth(event.from)}`, sub: "Every plan tapers for it", when, end: "Cancel" };
  if (event.kind === "sore") {
    const bike = event.joints.some((joint) => BIKE_FOR.includes(joint));
    return {
      title: `Easy on ${jointWords(event.joints)} · ${live || event.to < today ? `until ${shortDate(event.to)}` : `${dayMonth(event.from)} – ${dayMonth(event.to)}`}`,
      sub: `What loads ${many(event.joints) ? "them" : "it"} is swapped${bike ? "; runs go on the bike" : ""}`,
      when, end: live ? "Better now" : "Cancel",
    };
  }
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
export function savedToast(body: Pick<LifeBody, "kind" | "from" | "to" | "mode" | "joints" | "name">, today: string): string {
  if (body.kind === "away") return `Away ${spanLabel(body.from, body.to)}`;
  if (body.kind === "sick") return `${body.mode === "rest" ? "Resting" : "Lighter"} ${sickWords(diffDays(body.to, body.from) + 1)}`;
  if (body.kind === "busy") return busyTitle(body.from, today);
  if (body.kind === "race") return `${raceTitle(body)}, ${raceDate(body.from)}: every plan follows it`;
  return `Going easy on ${jointWords(body.joints ?? [])}`;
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
    joints: [...event.joints], planDays: { ...event.planDays }, note: event.note, ...(event.kind === "race" ? { name: event.name ?? null } : {}),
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
  const races = raceWindows(events);
  return events
    .filter((event) => event.from <= today && event.from <= to && event.to >= from)
    .map((event) => {
      const race = event.kind === "race" ? races.find((item) => item.id === event.id) ?? null : null;
      return {
        key: `l${event.id}`, icon: lifeIcon(event.kind), on: event.from, note: event.note,
        title: race ? `${race.title} · ${raceDate(event.from)}` : historyTitle(event),
        line: race ? raceHistoryLine(race, races, today) : historyLine(event, today),
      };
    });
}

function historyTitle(event: LifeEntry): string {
  const span = event.from === event.to ? dayMonth(event.from) : spanLabel(event.from, event.to);
  if (event.kind === "away") return `Away · ${span}`;
  if (event.kind === "sick") return `Not 100% · ${span}`;
  if (event.kind === "sore") return `Easy on ${jointWords(event.joints)} · ${span}`;
  return `Busy week · ${span}`;
}

function historyLine(event: LifeEntry, today: string): string {
  const going = event.to >= today;
  if (event.kind === "away") {
    const kit = kitWords(event.equipment) || "what was there";
    if (event.mode === "kit") return going ? `Training with ${kit}` : `Trained with ${kit}`;
    return going ? "No training: every plan waits" : "No training: every plan waited, then picked up where it was";
  }
  if (event.kind === "sick") return event.mode === "rest" ? (going ? "Resting: every plan waits" : "Rested: every plan waited") : "Lighter: a third fewer sets";
  if (event.kind === "sore") {
    const them = many(event.joints) ? "them" : "it";
    if (going) return `What loads ${them} is swapped`;
    const said = event.answer === "yes" ? " · better: back in, lighter for a week" : event.answer === "keep" ? " · going easy for good" : "";
    return `What loaded ${them} was swapped${said}`;
  }
  return event.mode === "short" ? `${event.minutes ?? 0}-min workouts` : "Fewer days, nothing skipped";
}
