// Race day (docs/training.md → Plans side by side → Race day): a race is a life event of kind "race", its type in
// `mode`, on one day, and every running plan follows it. The server counts from the same days (Training/Races.cs);
// this file shapes each plan's coming workouts by them and words them. Runs taper to about half, lifting is lighter in
// race week, heavy legs are left out in the last days and the easy days after, the day before is easy, the race day
// and the day after rest, then every plan goes on from where it is.
import { addDays, diffDays } from "./dates";
import type { LifeEntry } from "./life";
import { blockAt, conditioning, effortAt, weekdayOf, weekRir, weekSets, WEEKDAYS, workoutsFrom, type BlockShape, type EffortShape, type PlannedDay, type PlanExercise, type PlanWorkout, type UpNext } from "./plan";
import { estimateMinutes } from "./planEdit";
import { endsWithRace, isRunName, repeatLength, runWords, type RunTarget, type RunWeeks } from "./runWeeks";
import type { Load } from "./sideBySide";
import { NUMBERS, type TrainingNumbers } from "./trainingNumbers";
import type { PlanTurns } from "./turns";

export type RaceType = "5k" | "10k" | "half" | "marathon" | "hyrox" | "other";

/** The types the Race sheet offers, in its order. */
export const RACE_TYPES: { id: RaceType; label: string }[] = [
  { id: "5k", label: "5K" },
  { id: "10k", label: "10K" },
  { id: "half", label: "Half" },
  { id: "marathon", label: "Marathon" },
  { id: "hyrox", label: "Hyrox" },
  { id: "other", label: "Other" },
];

/** Where Your time starts, by type: a middling time for it, in seconds. */
export const RACE_START: Record<RaceType, number> = { "5k": 25 * 60, "10k": 55 * 60, half: 2 * 3600, marathon: 4 * 3600 + 15 * 60, hyrox: 90 * 60, other: 60 * 60 };

export const raceType = (mode: string | null | undefined): RaceType => RACE_TYPES.find((item) => item.id === mode)?.id ?? "other";
export const raceLabel = (mode: string | null | undefined): string => RACE_TYPES.find((item) => item.id === raceType(mode))!.label;
/** Its name, else its type: "City 10K", "10K". */
export const raceTitle = (event: Pick<LifeEntry, "mode"> & { name?: string | null }): string => event.name?.trim() || raceLabel(event.mode);
/** A type's days and distance, as shared/training-numbers.json has them. */
export const raceDays = (mode: string | null | undefined, numbers: TrainingNumbers = NUMBERS) => numbers.race.types[raceType(mode)] ?? numbers.race.types.other;

const DAY_FORMAT = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });
/** "Sun 7 Mar". */
export const raceDate = (date: string): string => DAY_FORMAT.format(new Date(`${date}T12:00:00`));
const dayShort = (date: string) => WEEKDAYS[weekdayOf(date)].slice(0, 3);
const listed = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** "today", "tomorrow", "in 8 days", "in 7 weeks". */
export function whenTo(today: string, day: string): string {
  const days = diffDays(day, today);
  if (days <= 0) return "today";
  if (days === 1) return "tomorrow";
  return days < 14 ? `in ${days} days` : `in ${Math.round(days / 7)} weeks`;
}

/**
 * One race's days (server `RaceWindow`). `nested`: it falls in another race's taper or easy days, so it just races,
 * with no taper, race week or legs days of its own. Didn't race (`skipped`) ends it on its day.
 */
export interface RaceWindow {
  id: string;
  day: string;
  type: RaceType;
  title: string;
  km: number | null;
  nested: boolean;
  skipped: boolean;
  raced: boolean;
  seconds: number | null;
  taperFrom: string | null;
  weekFrom: string | null;
  legsFrom: string | null;
  /** The easy days' last day: the race day itself when it didn't happen. */
  easyTo: string;
  before: string;
  /** The day after, when every plan but Mobility rests; none when it didn't happen. */
  after: string | null;
  /** The first day with no heavy legs: the legs days', else the day before. */
  noLegsFrom: string;
}

function ownWindow(event: LifeEntry, numbers: TrainingNumbers): RaceWindow {
  const days = raceDays(event.mode, numbers);
  const day = event.from;
  const skipped = event.answer === "skipped";
  const legsFrom = addDays(day, -days.legs);
  return {
    id: event.id, day, type: raceType(event.mode), title: raceTitle(event), km: days.km, nested: false, skipped,
    raced: event.answer === "raced", seconds: event.seconds ?? null,
    taperFrom: addDays(day, -days.taper), weekFrom: addDays(day, -(numbers.race.weekDays - 1)), legsFrom,
    easyTo: skipped ? day : addDays(day, days.easy), before: addDays(day, -1), after: skipped ? null : addDays(day, 1), noLegsFrom: legsFrom,
  };
}

/** Whether `other`'s own days make `window` just race: it's in the earlier one's easy days, or in the later one's taper. */
export const nests = (other: Pick<RaceWindow, "day" | "taperFrom" | "easyTo">, window: Pick<RaceWindow, "day" | "easyTo">): boolean =>
  (other.day < window.day && window.day <= other.easyTo) || (window.day < other.day && other.taperFrom! <= window.day && window.easyTo < other.day);

/**
 * Every race's days, by date (server `Races.Windows`). A race whose day falls in another's own taper or easy days is
 * nested: it just races. Of two close together only one is: the later one when it's in the earlier one's easy days,
 * else the earlier one when it's in the later one's taper (a race on the way to a bigger one).
 */
export function raceWindows(events: readonly LifeEntry[], numbers: TrainingNumbers = NUMBERS): RaceWindow[] {
  const own = events.filter((event) => event.kind === "race").sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0)).map((event) => ownWindow(event, numbers));
  return own.map((window) => (own.some((other) => other.id !== window.id && nests(other, window))
    ? { ...window, nested: true, taperFrom: null, weekFrom: null, legsFrom: null, noLegsFrom: window.before }
    : window));
}

/** A race not saved yet (the Race sheet): whether it would just race among the others, all but `except`. */
export function wouldNest(events: readonly LifeEntry[], race: { day: string; type: string }, except: string | null, numbers: TrainingNumbers = NUMBERS): boolean {
  const window = ownWindow({ id: "", kind: "race", from: race.day, to: race.day, mode: race.type, equipment: [], minutes: null, joints: [], planDays: {}, answer: null, note: null }, numbers);
  return events.filter((event) => event.kind === "race" && event.id !== except).some((event) => nests(ownWindow(event, numbers), window));
}

const lifting = (kind: string) => kind === "gym" || kind === "hybrid";

/** A workout that tapers as a run: every Cardio plan's, and a Hybrid plan's conditioning and runs. */
export function runsFor(kind: string, workout: PlanWorkout): boolean {
  return kind === "cardio" || (kind === "hybrid" && (conditioning(workout) || isRunName(workout.name)));
}

/** The plan waits on `day` for a race: every plan on the race day, all but Mobility the day after, Gym and Hybrid the day before. */
export function raceWaits(windows: readonly RaceWindow[], day: string, kind: string): boolean {
  return windows.some((race) => day === race.day || (kind !== "mobility" && day === race.after) || (lifting(kind) && day === race.before));
}

/** The race whose no-heavy-legs days hold `day`: from its legs days to the easy days' end. */
export const legsOut = (windows: readonly RaceWindow[], day: string): RaceWindow | null =>
  windows.find((race) => race.noLegsFrom <= day && day <= race.easyTo) ?? null;

/** What a plan's coming day is for races: it waits, its heavy-legs workout is left out, or the race takes the run's place. */
export type RaceSkip = false | "wait" | "out" | "race";

/**
 * How a plan's coming day goes around races (lib/plan.ts `projectDays`): the plan waits ("wait": nothing on it, and
 * nothing missed); its heavy-legs workout is left out ("out": its place goes and isn't made up); a race with a
 * distance takes the place of a Cardio plan's run on its day until it's logged ("race"); else it trains (false).
 */
export function raceSkip(windows: readonly RaceWindow[], kind: string, loadOf: (workoutId: string) => Load, today: string) {
  return (date: string, workout: PlanWorkout): RaceSkip => {
    const race = windows.find((item) => item.day === date);
    if (race && kind === "cardio" && race.km != null && !race.raced && !race.skipped && date >= today) return "race";
    if (raceWaits(windows, date, kind)) return "wait";
    if (lifting(kind) && !runsFor(kind, workout) && loadOf(workout.id) === "legs" && legsOut(windows, date)) return "out";
    return false;
  };
}

/**
 * The plan's place once the heavy-legs workouts left out since its last one are passed: each of its training days
 * from `from` (the day after its latest workout done or skipped) to yesterday that falls in a race's legs days, and
 * whose workout is heavy legs, moves it on one (server `Races.LeftOut` finds them as gaps). Days the plans wait, and
 * other days missed, don't.
 */
export function passedOut(
  plan: { kind: string; weekdays: readonly number[]; workouts: readonly PlanWorkout[] },
  position: number,
  from: string,
  today: string,
  windows: readonly RaceWindow[],
  loadOf: (workoutId: string) => Load,
  waits: (day: string) => boolean = () => false,
  turns?: PlanTurns,
): number {
  if (!windows.length || !lifting(plan.kind) || !plan.workouts.length) return position;
  const first = windows.reduce((min, race) => (race.noLegsFrom < min ? race.noLegsFrom : min), today);
  const comes = workoutsFrom(plan.workouts, turns);
  let at = position;
  let day = from > first ? from : first;
  for (let guard = 0; day < today && guard < 400; guard++, day = addDays(day, 1)) {
    if (!plan.weekdays.includes(weekdayOf(day)) || waits(day) || raceWaits(windows, day, plan.kind)) continue;
    const { workout } = comes(at);
    if (!runsFor(plan.kind, workout) && loadOf(workout.id) === "legs" && legsOut(windows, day)) at++;
  }
  return at;
}

/** What a race made of the next workout. */
export type RaceRole = "taper" | "before" | "easy" | "week" | "back";

export interface NextRace {
  role: RaceRole;
  title: string;
  /** Up next's first line for a run: "45 min, was 60 · taper". */
  line?: string;
  /** The run's minutes, as that line has them. */
  minutes?: { now: number; was: number };
}

/** A workout's session in `week` of its plan, or null for one without weeks. */
const weekTarget = (workout: Pick<PlanWorkout, "weeks">, week: number | null): RunTarget | null =>
  week != null && workout.weeks?.length ? workout.weeks[Math.min(Math.max(week, 1), workout.weeks.length) - 1] : null;

/**
 * A plan that ends with a race writes its own taper (docs/training.md → Weeks from an import): Race day keeps a week it
 * marks easier as written, and in the race's own week the day before too. Any other plan's weeks taper as usual.
 */
export function ownTaper(workouts: readonly Pick<PlanWorkout, "weeks">[] | undefined, week: number | null, dayBefore = false): boolean {
  if (!workouts || week == null) return false;
  const race = endsWithRace(workouts);
  if (!race) return false;
  if (dayBefore) return week === race.week;
  const any = workouts.find((item) => item.weeks?.length);
  return !!(any && weekTarget(any, week)?.easier);
}

/** Where the k-th coming session of a plan with weeks falls, as if each is done: its week, or null without weeks. */
export function comingWeek(weeks: Pick<RunWeeks, "week" | "of" | "done" | "per"> | null | undefined, k: number): number | null {
  if (!weeks) return null;
  return Math.min(weeks.of, weeks.week + Math.floor((weeks.done + k) / Math.max(1, weeks.per)));
}

/** A run in the taper: about 80% of its length at the taper's start, by the day down to half two days out. */
export function taperShare(daysToRace: number, taper: number, numbers: TrainingNumbers = NUMBERS): number {
  const { taperFrom, taperTo } = numbers.race;
  return taper <= 2 ? taperTo : taperTo + ((taperFrom - taperTo) * Math.min(1, Math.max(0, daysToRace - 2) / (taper - 2)));
}

/** Minutes to the nearest 5, at least 10. */
export function raceMinutes(minutes: number, numbers: TrainingNumbers = NUMBERS): number {
  const step = numbers.race.roundMinutes;
  return Math.max(numbers.race.minMinutes, Math.round(minutes / step) * step);
}

/** Timed or measured pieces done more than once: what a taper takes some of. */
export const repeats = (exercise: PlanExercise) => exercise.sets > 1 && (exercise.seconds != null || exercise.metres != null);
const roundTo = (value: number, step: number) => Math.max(step, Math.round(value / step) * step);

/** A run's size, for "was": its repeats (intervals keep their pace), its km, or its minutes. */
interface RunSize {
  reps: number | null;
  on: number | null;
  km: number | null;
  minutes: number;
}

function sizeOf(workout: PlanWorkout, week: number | null): RunSize {
  const target = weekTarget(workout, week);
  if (target) return { reps: target.reps ?? null, on: target.on ?? null, km: target.km ?? null, minutes: target.minutes };
  const interval = workout.exercises.find(repeats);
  const minutes = workout.sessionMinutes ?? workout.minutes;
  if (interval) return { reps: interval.sets, on: interval.seconds != null ? interval.seconds / 60 : null, km: null, minutes };
  return { reps: null, on: null, km: null, minutes };
}

function taperTarget(target: RunTarget, share: number, numbers: TrainingNumbers): RunTarget {
  if (target.reps && target.on != null && target.off != null) {
    const reps = Math.max(2, Math.round(target.reps * share));
    return { ...target, reps, minutes: Math.round((target.warmUp ?? 0) + reps * (target.on + target.off)) };
  }
  const minutes = Math.max(raceMinutes(target.minutes * share, numbers), (target.warmUp ?? 0) + numbers.race.roundMinutes);
  if (target.km) return { ...target, km: Math.max(1, Math.round(target.km * share * 2) / 2), minutes };
  return { ...target, minutes };
}

/** A run in the taper: shorter by `share`; intervals keep their pace and lose repeats. */
function taperRun(workout: PlanWorkout, share: number, numbers: TrainingNumbers): PlanWorkout {
  return {
    ...workout,
    minutes: raceMinutes(workout.minutes * share, numbers),
    ...(workout.sessionMinutes != null ? { sessionMinutes: raceMinutes(workout.sessionMinutes * share, numbers) } : {}),
    ...(workout.weeks ? { weeks: workout.weeks.map((target) => taperTarget(target, share, numbers)) } : {}),
    exercises: workout.exercises.map((item) => {
      if (repeats(item)) return { ...item, sets: Math.max(2, Math.round(item.sets * share)) };
      if (item.seconds != null) return { ...item, seconds: roundTo(item.seconds * share, 60) };
      if (item.metres != null) return { ...item, metres: roundTo(item.metres * share, 100) };
      return item;
    }),
  };
}

/** An easy run of `minutes`: the day before, or the easy days after. Repeats and distances go; it's minutes, easy. */
function easyRun(workout: PlanWorkout, was: number, minutes: number): PlanWorkout {
  const ratio = was > 0 ? minutes / was : 1;
  return {
    ...workout,
    minutes,
    ...(workout.sessionMinutes != null ? { sessionMinutes: minutes } : {}),
    ...(workout.weeks ? { weeks: workout.weeks.map((target) => ({ minutes, ...(target.easier ? { easier: true } : {}) })) } : {}),
    exercises: workout.exercises.map((item) => {
      if (repeats(item)) return { ...item, sets: Math.max(1, Math.round(item.sets * ratio)) };
      if (item.seconds != null) return { ...item, seconds: roundTo(item.seconds * ratio, 60) };
      if (item.metres != null) return { ...item, metres: roundTo(item.metres * ratio, 100) };
      return item;
    }),
  };
}

/** "45 min, was 60 · taper", "4 × 3 min, was 6 · taper, same pace", "8 km, was 12 · taper". */
function taperLine(was: RunSize, now: RunSize): string {
  if (was.reps && now.reps) {
    const each = now.on != null ? `${now.reps} × ${repeatLength(now.on)}` : `${now.reps} repeats`;
    return `${each}, was ${was.reps} · taper, same pace`;
  }
  if (was.km && now.km) return `${now.km} km, was ${was.km} · taper`;
  return `${now.minutes} min, was ${was.minutes} · taper`;
}

/**
 * Race week counts as the block's lighter week (server `Races.LighterEarly`): a Gym or Hybrid plan's workout at
 * `position` on `date`, in a race's week before it, when the plan's lighter week was due within `earlyWithin` weeks
 * and Go lighter doesn't already cover it. The server starts the lighter week there once it's done.
 */
export function raceLighter(
  plan: BlockShape & { lighterWeek?: boolean },
  position: number,
  date: string,
  windows: readonly RaceWindow[],
  numbers: TrainingNumbers = NUMBERS,
): boolean {
  if (!(plan.lighterWeek ?? true) || plan.blockWeeks < 2) return false;
  if (!windows.some((race) => !race.nested && !race.skipped && race.weekFrom != null && race.weekFrom <= date && date < race.day)) return false;
  const at = blockAt(position, plan);
  return !at.early && at.week >= plan.blockWeeks - numbers.race.earlyWithin && at.week <= plan.blockWeeks - 1;
}

/**
 * The plan's next workout as the races around `on` (the day it comes on) make it. A run in the taper steps down to
 * about half (intervals keep their pace and lose repeats); the day before it's 15 minutes easy; in the easy days
 * after, about half as long and easy. Lifting in race week is at half the sets, weights kept: the block's lighter week
 * when that's due within 2 weeks (a new block after), else an extra one. After a Half, a Marathon or a Hyrox, the
 * first heavy-legs workout back is a third lighter (`lastLegs`: the latest day one was done). Unchanged, the same
 * object comes back.
 */
export function raceNext(
  next: UpNext,
  plan: EffortShape & { kind: string; minutes: number; workouts: readonly PlanWorkout[] },
  on: string | null,
  windows: readonly RaceWindow[],
  load: Load,
  lastLegs: string | null,
  week: number | null = null,
  numbers: TrainingNumbers = NUMBERS,
): UpNext {
  if (!on || !windows.length) return next;
  const workout = next.workout;
  if (runsFor(plan.kind, workout)) {
    const was = sizeOf(workout, week);
    const before = windows.find((race) => race.before === on);
    // A plan that ends with a race: its race week's day before, and its easier weeks, as it writes them.
    if (before && ownTaper(plan.workouts, week, true)) return next;
    if (before) {
      const minutes = numbers.race.dayBeforeMinutes;
      return { ...next, workout: easyRun(workout, was.minutes, minutes), race: { role: "before", title: before.title, line: `${minutes} min easy · the day before`, minutes: { now: minutes, was: was.minutes } } };
    }
    const taper = windows.find((race) => race.taperFrom != null && race.taperFrom <= on && on < race.before);
    if (taper && ownTaper(plan.workouts, week)) return next;
    if (taper) {
      const share = taperShare(diffDays(taper.day, on), raceDays(taper.type, numbers).taper, numbers);
      const shaped = taperRun(workout, share, numbers);
      const now = sizeOf(shaped, week);
      return { ...next, workout: shaped, race: { role: "taper", title: taper.title, line: taperLine(was, now), minutes: { now: now.minutes, was: was.minutes } } };
    }
    const easy = windows.find((race) => race.after != null && race.after < on && on <= race.easyTo);
    if (easy) {
      const minutes = raceMinutes(was.minutes * numbers.race.easyShare, numbers);
      return { ...next, workout: easyRun(workout, was.minutes, minutes), race: { role: "easy", title: easy.title, line: `${minutes} min, was ${was.minutes} · easy after the race`, minutes: { now: minutes, was: was.minutes } } };
    }
    return next;
  }
  if (!lifting(plan.kind)) return next;
  const raceWeek = windows.find((race) => !race.nested && !race.skipped && race.weekFrom != null && race.weekFrom <= on && on < race.day);
  if (raceWeek) {
    const race: NextRace = { role: "week", title: raceWeek.title };
    if (next.lighter) return { ...next, race };
    const lighterRir = weekRir(plan.blockWeeks, plan.blockWeeks, false);
    if (raceLighter(plan, next.position, on, windows, numbers)) {
      // Once it's done, the lighter week is from this place on, and the workout's next turn comes after it.
      const taken = { ...plan, lighterPlaces: [...(plan.lighterPlaces ?? []), next.position] };
      return { ...next, early: true, lighter: true, rir: lighterRir, easing: false, after: effortAt(taken, (next.ownPosition ?? next.position) + plan.workouts.length), race };
    }
    return { ...next, lighter: true, rir: lighterRir, easing: false, race };
  }
  const back = load === "legs"
    ? windows.find((race) => !race.skipped && numbers.race.backLighter.includes(race.type) && race.easyTo < on && diffDays(on, race.easyTo) <= numbers.race.backDays
      && (lastLegs == null || lastLegs <= race.day))
    : null;
  if (!back || next.lighter) return next;
  const steps = next.stepWeeks ?? [];
  const exercises = workout.exercises.map((item) => ({ ...item, sets: Math.max(1, Math.round(weekSets(item, false, next.week, steps, numbers) * numbers.life.lighterSets)), grow: 0 }));
  return {
    ...next,
    workout: { ...workout, exercises, minutes: exercises.length ? estimateMinutes(exercises, plan.minutes) : workout.minutes },
    rir: next.rir + numbers.life.lighterRir,
    race: { role: "back", title: back.title },
  };
}

/** Up next's place line: "…, for the race" in race week. */
export const racePlace = (next: Pick<UpNext, "race">): string => (next.race?.role === "week" ? ", for the race" : "");

/** Up next's first line, after the rest: " · lighter, first legs back". */
export const raceTag = (next: Pick<UpNext, "race">): string => (next.race?.role === "back" ? " · lighter, first legs back" : "");

/**
 * A line under a plan's Up next about the race days ahead in its coming days: "Lower B on Fri is left out; upper days
 * carry on.", "Sat: 15 minutes easy, the day before. Sun: the race, as Sunday's intervals.", "Tomorrow every plan
 * rests. No heavy legs until Wed 10 Mar.", "Back to plan from Thu 11 Mar."; "" with no race near. The day before
 * isn't told when it's the next workout: its own line says so, nor when the plan `keeps` it as it writes it.
 */
export function raceNote(
  kind: string,
  coming: readonly PlannedDay[],
  windows: readonly RaceWindow[],
  today: string,
  keeps: (day: PlannedDay) => boolean = () => false,
  numbers: TrainingNumbers = NUMBERS,
): string {
  const near = windows.filter((race) => race.easyTo >= today && (race.taperFrom ?? race.before) <= addDays(today, 7));
  if (!near.length) return "";
  const parts: string[] = [];
  if (kind !== "mobility" && near.some((race) => race.day === today && !race.skipped)) parts.push("Tomorrow every plan rests.");
  if (lifting(kind)) {
    const outs = coming.filter((day) => day.out === "legs");
    const held = near.find((race) => race.noLegsFrom <= today && today <= race.easyTo);
    if (outs.length) parts.push(`${listed(outs.map((day) => `${day.workout.name} on ${dayShort(day.date)}`))} ${outs.length > 1 ? "are" : "is"} left out; upper days carry on.`);
    else if (held) parts.push(`No heavy legs until ${raceDate(held.easyTo)}.`);
  }
  if (kind === "cardio" || kind === "hybrid") {
    // The next workout's own line says what it is, so the day before is told only when it's further off.
    const first = coming.find((day) => !day.out);
    for (const race of near) {
      const before = coming.find((day) => day.date === race.before && !day.out && runsFor(kind, day.workout));
      if (before && before.date > today && before !== first && !keeps(before)) parts.push(`${dayShort(before.date)}: ${numbers.race.dayBeforeMinutes} minutes easy, the day before.`);
      const instead = coming.find((day) => day.date === race.day && day.out === "race");
      if (instead) parts.push(`${race.day === today ? "Today" : dayShort(race.day)}: the race, as ${WEEKDAYS[weekdayOf(race.day)]}'s ${instead.workout.name.toLowerCase()}.`);
      if (race.day < today && today <= race.easyTo && race.after) parts.push(`Back to plan from ${raceDate(addDays(race.easyTo, 1))}.`);
    }
  }
  return parts.join(" ");
}

/** "52:40", "1:58:03". */
export function clockText(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** "5:16 /km". */
export function paceText(seconds: number, km: number): string {
  const per = Math.round(seconds / km);
  return `${Math.floor(per / 60)}:${String(per % 60).padStart(2, "0")} /km`;
}

/** "10", "21.1", "42.2". */
export const kmText = (km: number): string => String(Math.round(km * 10) / 10);

/** The best time before this race of its type, if this one beats it: what it was. */
export function bestBefore(race: Pick<RaceWindow, "id" | "day" | "type" | "seconds">, windows: readonly RaceWindow[]): number | null {
  if (race.seconds == null) return null;
  const earlier = windows.filter((other) => other.id !== race.id && other.type === race.type && other.raced && other.seconds != null && other.day < race.day);
  if (!earlier.length) return null;
  const best = Math.min(...earlier.map((other) => other.seconds!));
  return race.seconds < best ? best : null;
}

/** "10 km · 5:16 /km · your best 10K, was 54:10"; "Hyrox · your best Hyrox, was 1:32:10"; "10 km · no time". */
export function resultLine(race: RaceWindow, windows: readonly RaceWindow[]): string {
  const label = raceLabel(race.type);
  const best = bestBefore(race, windows);
  return [
    race.km != null ? `${kmText(race.km)} km` : label,
    race.km != null && race.seconds != null ? paceText(race.seconds, race.km) : "",
    race.seconds == null ? "no time" : "",
    best != null ? `your best ${label}, was ${clockText(best)}` : "",
  ].filter(Boolean).join(" · ");
}

/** What logging it says, with Undo: "City 10K in 52:40 · 5:16 /km · your best 10K", "City 10K logged, no time". */
export function loggedToast(race: RaceWindow, seconds: number | null, windows: readonly RaceWindow[]): string {
  if (seconds == null) return `${race.title} logged, no time`;
  const best = bestBefore({ ...race, seconds }, windows);
  return [`${race.title} in ${clockText(seconds)}`, race.km != null ? paceText(seconds, race.km) : "", best != null ? `your best ${raceLabel(race.type)}` : ""].filter(Boolean).join(" · ");
}

/** The race on Life happens' card: a countdown, the taper, race week, then on its day Your time, then what came of it. */
export interface RaceCardRow {
  title: string;
  when: string;
  subs: string[];
  /** ahead: Change and Cancel. ask: Your time, Log it and Didn't race. raced: Change time. skipped: I did race. */
  state: "ahead" | "ask" | "raced" | "skipped";
}

export function raceCard(race: RaceWindow, windows: readonly RaceWindow[], today: string): RaceCardRow {
  const label = raceLabel(race.type);
  const named = race.title !== label;
  if (today < race.day) {
    const title = `${race.title} · ${raceDate(race.day)}`;
    const when = whenTo(today, race.day);
    let sub: string;
    if (race.nested) sub = `${named ? `${label} · ` : ""}inside another race's days: it just races`;
    else if (race.taperFrom && today < race.taperFrom) sub = `${named ? `${label} · the` : "The"} taper starts ${raceDate(race.taperFrom)}`;
    else if (race.weekFrom && today < race.weekFrom) {
      sub = `Tapering: runs step down to about half. Race week from ${raceDate(race.weekFrom)}: lifting lighter, no heavy legs from ${raceDate(race.noLegsFrom)}.`;
    } else {
      sub = `Race week: lifting at half the sets, runs about half. ${race.noLegsFrom > today ? `No heavy legs from ${raceDate(race.noLegsFrom)}.` : `No heavy legs until ${raceDate(race.easyTo)}.`}`;
    }
    return { title, when, subs: [sub], state: "ahead" };
  }
  const on = race.day === today ? "today" : dayShort(race.day);
  if (race.skipped) return { title: `${race.title} · didn't race`, when: on, subs: ["Nothing logged: every plan goes on."], state: "skipped" };
  if (race.raced) {
    const easy = today <= race.easyTo && race.easyTo > race.day ? [`Easy until ${raceDate(race.easyTo)}: easy runs, no heavy legs.`] : [];
    return { title: `${race.title} · ${race.seconds != null ? clockText(race.seconds) : "logged"}`, when: on, subs: [resultLine(race, windows), ...easy], state: "raced" };
  }
  if (race.day === today) return { title: `${race.title} · today`, when: "Good luck", subs: ["Nothing else is planned today. Log your time here after."], state: "ask" };
  return { title: `${race.title} · ${raceDate(race.day)}`, when: "How did it go?", subs: ["Log your time, or say you didn't race."], state: "ask" };
}

/** History's line for a race: "52:40 · 10 km · 5:16 /km · best 10K", "Didn't race", "No time logged". */
export function raceHistoryLine(race: RaceWindow, windows: readonly RaceWindow[], today: string): string {
  if (race.day > today) return `${raceLabel(race.type)} · every plan tapers for it`;
  if (race.skipped) return "Didn't race: nothing logged";
  if (!race.raced) return "No time logged";
  const best = bestBefore(race, windows);
  return [
    race.seconds != null ? clockText(race.seconds) : "",
    race.km != null ? `${kmText(race.km)} km` : raceLabel(race.type),
    race.km != null && race.seconds != null ? paceText(race.seconds, race.km) : "",
    best != null ? `best ${raceLabel(race.type)}` : "",
  ].filter(Boolean).join(" · ");
}

/** One step on the Race sheet's rail, by date. */
export interface RaceStep {
  date: string;
  title: string;
  lines: string[];
  race?: boolean;
  quiet?: boolean;
}

/** A running plan as the Race sheet reads it: its coming days (as the plan has them, before the race shapes them). */
export interface RacePlan extends BlockShape {
  name: string;
  kind: string;
  coming: readonly PlannedDay[];
  lighterWeek?: boolean;
  /** A plan with weeks: its workouts' sessions and where it is, for a plan that writes its own taper. */
  workouts?: readonly PlanWorkout[];
  weeks?: RunWeeks | null;
}

/** "Weeks 11 and 12", "Week 12". */
const weeksWords = (weeks: readonly number[]) => (weeks.length === 1 ? `week ${weeks[0]}` : `weeks ${listed(weeks.map(String))}`);

/** "It's block 2's lighter week, a week early: block 3 starts after." for a plan's first workout in race week. */
function blockLine(plan: RacePlan, from: string, race: string, nested: boolean, numbers: TrainingNumbers): string {
  const first = plan.coming.find((day) => day.date >= from && day.date < race);
  if (!first || !(plan.lighterWeek ?? true)) return "An extra lighter week: the block goes on after.";
  const at = blockAt(first.position, plan);
  if (at.early || at.week === plan.blockWeeks) return "It's the block's lighter week anyway.";
  const window: RaceWindow = {
    id: "", day: race, type: "other", title: "", km: null, nested, skipped: false, raced: false, seconds: null,
    taperFrom: null, weekFrom: from, legsFrom: null, easyTo: race, before: addDays(race, -1), after: null, noLegsFrom: addDays(race, -1),
  };
  if (raceLighter(plan, first.position, first.date, [window], numbers)) {
    const due = plan.blockWeeks - at.week;
    return `It's block ${at.block}'s lighter week, ${due === 1 ? "a week" : `${due} weeks`} early: block ${at.block + 1} starts after.`;
  }
  return at.week === 1 && at.block > 1
    ? "The block's lighter week was just before, so that's two lighter weeks: fine before a race."
    : "An extra lighter week: the block goes on after.";
}

/**
 * What changes, by date (the Race sheet): the taper with each run's lengths in it, race week's lifting, no heavy legs,
 * the day before, the race, the day after, the easy days and back to plan. A race inside another's days just races.
 */
export function raceSteps(
  race: { type: RaceType; day: string; title: string; nested: boolean },
  plans: readonly RacePlan[],
  today: string,
  numbers: TrainingNumbers = NUMBERS,
): RaceStep[] {
  const days = raceDays(race.type, numbers);
  const later = (day: string) => (day < today ? today : day);
  const runs = plans.filter((plan) => plan.kind === "cardio" || plan.kind === "hybrid");
  const lifts = plans.filter((plan) => lifting(plan.kind));
  const mobility = plans.filter((plan) => plan.kind === "mobility");
  const ahead = diffDays(race.day, today);
  const easyTo = addDays(race.day, days.easy);
  const back = addDays(easyTo, 1);
  const out: RaceStep[] = [];
  const runsIn = (plan: RacePlan, from: string, to: string) => plan.coming.filter((day) => day.date >= from && day.date < to && runsFor(plan.kind, day.workout));
  if (!race.nested) {
    const taperFrom = addDays(race.day, -days.taper);
    const taperDays = Math.min(days.taper, ahead);
    if (runs.length && taperDays >= 2) {
      const lines = runs.flatMap((plan) => {
        const seen = new Map<string, { was: RunSize; now: number[] }>();
        const own = new Set<number>();
        const from = later(taperFrom);
        const to = addDays(race.day, -1);
        for (const [k, day] of plan.coming.entries()) {
          if (day.date < from || day.date >= to || !runsFor(plan.kind, day.workout)) continue;
          const week = comingWeek(plan.weeks, k);
          if (week != null && ownTaper(plan.workouts, week)) {
            own.add(week);
            continue;
          }
          // A plan with weeks: the session that week, as Up next has it.
          const was = sizeOf(day.workout, week);
          const share = taperShare(diffDays(race.day, day.date), days.taper, numbers);
          const now = sizeOf(taperRun(day.workout, share, numbers), week);
          const value = was.reps ? now.reps! : now.minutes;
          const item = seen.get(day.workout.name) ?? { was, now: [] };
          if (item.now.at(-1) !== value) item.now.push(value);
          seen.set(day.workout.name, item);
        }
        const items = [...seen.entries()].map(([name, item]) => (item.was.reps
          ? `${name} ${item.was.reps} → ${item.now.join(" → ")} repeats, same pace`
          : `${name} ${item.was.minutes} → ${item.now.join(" → ")} min`));
        if (own.size) {
          const kept = [...own].sort((a, b) => a - b);
          const others = items.length ? " Runs in other weeks step down to about half." : "";
          return [`${plan.name}: ${weeksWords(kept)} ${kept.length === 1 ? "is" : "are"} its own taper, kept as written.${others}`, ...items];
        }
        return [`${plan.name}: runs step down to about half on the same days.`, ...(items.length ? items : ["No runs before then to shorten."])];
      });
      out.push({
        date: later(taperFrom),
        title: taperFrom < today ? `Taper from today, ${taperDays} days · short` : `Taper, ${days.taper >= 14 ? `${days.taper / 7} weeks` : `${days.taper} days`}`,
        lines,
      });
    }
    const weekFrom = addDays(race.day, -(numbers.race.weekDays - 1));
    if (lifts.length && ahead >= 2) {
      out.push({
        date: later(weekFrom),
        title: "Race week: lifting lighter",
        lines: lifts.flatMap((plan) => [`${plan.name}: half the sets, weights kept.`, blockLine(plan, later(weekFrom), race.day, race.nested, numbers)]),
      });
    }
  }
  const legsFrom = race.nested ? addDays(race.day, -1) : addDays(race.day, -days.legs);
  if (lifts.length && ahead >= 2) {
    out.push({
      date: later(legsFrom),
      title: "No heavy legs",
      lines: [
        `${listed(lifts.map((plan) => plan.name))}: lower days are left out until ${raceDate(back)}; upper days carry on.`,
        ...(numbers.race.backLighter.includes(race.type) ? ["The first legs workout back is a third lighter."] : []),
      ],
    });
  }
  const before = addDays(race.day, -1);
  if (before >= today) {
    const run = runs.flatMap((plan) => plan.coming.flatMap((day, k) => (day.date === before && runsFor(plan.kind, day.workout) ? [{ plan, day, week: comingWeek(plan.weeks, k) }] : [])))[0];
    const noLifting = lifts.length ? " No lifting." : "";
    // A plan that ends with this race keeps its own day before (docs/training.md → Weeks from an import).
    const target = run && ownTaper(run.plan.workouts, run.week, true) ? weekTarget(run.day.workout, run.week) : null;
    const line = !run ? (lifts.length ? "Rest: no lifting, no runs." : "Rest.")
      : target ? `${run.day.workout.name} is “${runWords(target)}”, as the plan writes it.${noLifting}`
      : `${run.day.workout.name} is ${numbers.race.dayBeforeMinutes} minutes easy instead.${noLifting}`;
    out.push({ date: before, title: "The day before", lines: [line] });
  }
  const cardio = plans.find((plan) => plan.kind === "cardio");
  const raceRun = cardio?.coming.find((day) => day.date === race.day);
  const instead = cardio && raceRun
    ? days.km != null ? ` In ${cardio.name} it counts as that day's ${raceRun.workout.name.toLowerCase()}.` : ` ${cardio.name}'s ${raceRun.workout.name.toLowerCase()} steps aside.`
    : "";
  out.push({ date: race.day, title: race.title, race: true, lines: [`Nothing else planned.${instead} Log your time after.`] });
  out.push({
    date: addDays(race.day, 1),
    title: "The day after: rest",
    lines: [mobility.length && mobility.length < plans.length ? `Every plan but ${listed(mobility.map((plan) => plan.name))} waits a day.` : "Every plan waits a day."],
  });
  if (days.easy >= 2) {
    const from = addDays(race.day, 2);
    out.push({ date: from, title: from === easyTo ? "Easy" : `Easy until ${raceDate(easyTo)}`, lines: ["Every run easy, about half as long. No heavy legs."] });
  }
  out.push({ date: back, title: "Back to plan", lines: ["Every plan goes on from where it is."], quiet: true });
  return out.map((step, at) => ({ step, at })).sort((a, b) => (a.step.date < b.step.date ? -1 : a.step.date > b.step.date ? 1 : a.at - b.at)).map((item) => item.step);
}
