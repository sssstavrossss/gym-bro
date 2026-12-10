// Workout done (README → Logging a workout → Workout done; docs/training.md → Workout numbers, step 3): the tiles
// against the last time of the same plan day, each exercise against its own last time with what it set and what's
// next, the one record a workout announces, and the week's muscles. Pure: the sheet passes the workout, last time's
// sets and records per exercise, and the history.
import type { ExerciseDay, PreviousSets, WorkoutSummary } from "../api";
import { distanceText } from "./cardio";
import { setWorth } from "./dropSets";
import { setNumber } from "./format";
import { compareWithLast, type CompareSet, type Comparison } from "./compareLast";
import { dayMonth } from "./dates";
import { EXERCISE_PAGES, valueText } from "./exerciseNumbers";
import type { ExerciseMeasure } from "./exercises";
import type { LoadSuggestion, MoreSuggestion } from "./progression";
import { maxText, newRecords, recordsOf, type ExerciseRecords, type NewRecord, type RecordSet } from "./records";
import { NUMBERS, type RecordKind, type TrainingNumbers } from "./trainingNumbers";
import { clock, exerciseSummary, setCounts, workoutTotals, type DraftSet, type DraftWorkout } from "./workout";

/** The screen's own settings: how much it lists. */
export const DONE = {
  /** Muscles in This week: the workout's main ones, by its sets. */
  muscles: 3,
  /** Records named under the announced one ("Also: …"), one per exercise. */
  alsoRecords: 3,
} as const;

const fmt = (value: number) => value.toLocaleString("en-GB", { maximumFractionDigits: 2 });
const sign = (value: number) => (value > 0 ? "+" : value < 0 ? "−" : "");

// ── The tiles ───────────────────────────────────────────────────────────────

export interface DoneTotals {
  /** Null without both times. */
  minutes: number | null;
  sets: number;
  volumeKg: number;
  metres: number;
}

export function minutesBetween(startedAt: string | null, endedAt: string | null): number | null {
  if (!startedAt || !endedAt) return null;
  return Math.max(1, Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 60000));
}

export function draftTotals(draft: DraftWorkout): DoneTotals {
  const totals = workoutTotals(draft);
  return { minutes: minutesBetween(draft.startedAt, draft.endedAt), sets: totals.sets, volumeKg: totals.volumeKg, metres: totals.metres };
}

export function rowTotals(row: WorkoutSummary): DoneTotals {
  return { minutes: minutesBetween(row.startedAt, row.endedAt), sets: row.sets, volumeKg: row.volumeKg, metres: row.metres ?? 0 };
}

/** "52 min", "1 h 5 min". */
export function minutesText(minutes: number): string {
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export interface Tile {
  key: "time" | "sets" | "volume" | "distance";
  label: string;
  value: string;
  /** Against last time: "+350 kg", "−4 min", "Same"; "" with nothing to compare. */
  change: string;
  /** More of it than last time (time isn't better or worse). */
  up: boolean;
}

/** Time, Sets, and Volume or Distance (both when the workout has both), each against `last` when there is one. */
export function tilesOf(now: DoneTotals, last: DoneTotals | null): Tile[] {
  const change = (a: number | null, b: number | null, text: (size: number) => string) => {
    if (!last) return "";
    if (a == null || b == null) return "–";
    const by = Math.round((a - b) * 100) / 100;
    return by === 0 ? "Same" : `${sign(by)}${text(Math.abs(by))}`;
  };
  const tiles: Tile[] = [
    { key: "time", label: "Time", value: now.minutes == null ? "—" : minutesText(now.minutes), change: change(now.minutes, last?.minutes ?? null, (size) => `${size} min`), up: false },
    { key: "sets", label: "Sets", value: setNumber(now.sets), change: change(now.sets, last?.sets ?? null, setNumber), up: !!last && now.sets > last.sets },
  ];
  if (now.volumeKg > 0 || !now.metres) {
    tiles.push({
      key: "volume", label: "Volume", value: now.volumeKg ? `${Math.round(now.volumeKg).toLocaleString("en-GB")} kg` : "—",
      change: change(Math.round(now.volumeKg), last ? Math.round(last.volumeKg) : null, (size) => `${size.toLocaleString("en-GB")} kg`),
      up: !!last && Math.round(now.volumeKg) > Math.round(last.volumeKg),
    });
  }
  if (now.metres) {
    tiles.push({ key: "distance", label: "Distance", value: distanceText(now.metres), change: change(now.metres, last?.metres ?? null, distanceText), up: !!last && now.metres > last.metres });
  }
  return tiles;
}

/**
 * The last time this plan day was done before this workout: a done workout of the same plan workout, earlier in
 * the history (newest first). None for a free workout, or the first time.
 */
export function lastSameDay(
  rows: readonly WorkoutSummary[],
  workout: { id: string; date: string; startedAt: string | null; planWorkoutId: string | null | undefined },
): WorkoutSummary | null {
  if (!workout.planWorkoutId) return null;
  const earlier = (row: WorkoutSummary) => row.date < workout.date
    || (row.date === workout.date && !!row.startedAt && !!workout.startedAt && row.startedAt < workout.startedAt);
  return rows.find((row) => row.id !== workout.id && row.status === "done" && row.planWorkoutId === workout.planWorkoutId && earlier(row)) ?? null;
}

/** "Against Push A on 26 Nov". */
export const againstLine = (row: WorkoutSummary) => `Against ${row.name ?? "this workout"} on ${dayMonth(row.date)}`;

// ── An exercise against its own last time ───────────────────────────────────

export type Tone = "up" | "same" | "down" | "first";

export interface VerdictTag {
  text: string;
  tone: Tone;
}

const repsWord = (reps: number) => `${fmt(reps)} ${reps === 1 ? "rep" : "reps"}`;

/**
 * The tag on an exercise's row: what changed in the direction of the verdict ("+3 reps", "+2.5 kg", "Faster"),
 * "Same", or "First time". Null when last time isn't known (offline with nothing kept), or had nothing to compare.
 */
export function verdictTag(comparison: Comparison | null, first: boolean): VerdictTag | null {
  if (first) return { text: "First time", tone: "first" };
  if (!comparison) return null;
  const { verdict } = comparison;
  if (verdict === "same") return { text: "Same", tone: "same" };
  const want = verdict === "up" ? 1 : -1;
  const matches = (change: number | null) => change != null && Math.sign(change) === want;
  const kg = () => `${sign(comparison.kg!)}${fmt(Math.abs(comparison.kg!))} kg`;
  const reps = () => `${sign(comparison.reps)}${repsWord(Math.abs(comparison.reps))}`;
  const word = verdict === "up" ? "Up" : "Down";
  let text: string;
  switch (comparison.by) {
    case "pace": text = verdict === "up" ? "Faster" : "Slower"; break;
    case "seconds": text = `${sign(comparison.seconds)}${clock(Math.abs(comparison.seconds))}`; break;
    case "metres": text = `${sign(comparison.metres)}${distanceText(Math.abs(comparison.metres))}`; break;
    case "kg": text = kg(); break;
    case "reps": text = reps(); break;
    default:
      // The estimate decided: the weight when it moved the same way, else the reps, else just which way.
      text = matches(comparison.kg) ? kg() : matches(comparison.reps) ? reps() : word;
  }
  return { text, tone: verdict };
}

/** What a trophy says: "Est. max", "Rep record". */
export const recordLabel = (kind: RecordKind) => (kind === "repRecord" ? "Rep record" : EXERCISE_PAGES[kind]?.record ?? kind);

const kgText = (kg: number) => `${fmt(kg)} kg`;

/** A record's value: "86 kg", "26 kg × 10" for a rep record, "5:12 /km". */
export function recordValue(record: NewRecord): string {
  return record.kind === "repRecord" ? `${kgText(record.value)} × ${record.reps}` : valueText(record.kind, record.value);
}

/** How far it beat the last one: "up 2.5 kg", "up 2 reps", "0:08 faster"; "" when it rounds away. */
export function recordGain(record: NewRecord): string {
  if (record.kind === "bestPace") return `${clock(record.was - record.value)} faster`;
  if (record.kind === "estimatedMax") {
    const up = Math.round(record.value * 2) / 2 - Math.round(record.was * 2) / 2;
    return up > 0 ? `up ${maxText(up)}` : "";
  }
  const by = Math.round((record.value - record.was) * 100) / 100;
  if (by <= 0) return "";
  return record.kind === "repRecord" ? `up ${kgText(by)}` : `up ${valueText(record.kind, by)}`;
}

/** "Next: 67.5 kg × 10", "Next: 9 reps", "Next: 35 s", "Next: a harder version"; "" with nothing to suggest. */
export function nextLine(load: LoadSuggestion | null, more: MoreSuggestion | null): string {
  const list = (values: readonly number[]) => (values.every((value) => value === values[0]) ? `${values[0]}` : values.join(", "));
  if (load && load.reps.length) return `Next: ${kgText(load.kg)} × ${list(load.reps)}`;
  if (!more) return "";
  if (more.kind === "top") return "Next: a harder version";
  if (more.seconds?.length) return `Next: ${list(more.seconds)} s`;
  if (more.reps?.length) return `Next: ${list(more.reps)} ${more.reps.length === 1 && more.reps[0] === 1 ? "rep" : "reps"}`;
  return "";
}

/** One exercise of the workout as the screen gets it. */
export interface DoneInput {
  key: string;
  exerciseId: string;
  name: string;
  measure: ExerciseMeasure;
  /** Every set of it in this workout (its cards together). */
  sets: readonly DraftSet[];
  /** Last time's sets: null the first time, undefined when it isn't known. */
  last: readonly CompareSet[] | null | undefined;
  /** Its records before this workout. */
  before: ExerciseRecords | null | undefined;
  /** Next time's line (`nextLine`), or "". */
  next: string;
}

export interface DoneRow {
  key: string;
  exerciseId: string;
  name: string;
  /** "60 kg × 10, 10, 9". */
  line: string;
  tag: VerdictTag | null;
  /** The records it set, in the announce order. */
  records: NewRecord[];
  /** Its trophy: the first of `records`, or "". */
  record: string;
  next: string;
}

const asCompare = (sets: readonly DraftSet[]): CompareSet[] => sets.map((set) => ({ ...set, done: !!set.doneAt }));
const asRecord = (sets: readonly DraftSet[]): RecordSet[] => sets.map((set) => ({ ...set, done: !!set.doneAt, workoutId: "now", date: "" }));

export function doneRow(input: DoneInput, numbers: TrainingNumbers = NUMBERS): DoneRow {
  const comparison = input.last ? compareWithLast(asCompare(input.sets), input.last, input.measure, numbers) : null;
  const records = newRecords(asRecord(input.sets), input.before, input.measure, numbers);
  return {
    key: input.key,
    exerciseId: input.exerciseId,
    name: input.name,
    line: exerciseSummary(input.sets, input.measure, input.exerciseId),
    tag: input.last === undefined ? null : verdictTag(comparison, input.last === null),
    records,
    record: records[0] ? recordLabel(records[0].kind) : "",
    next: input.next,
  };
}

/** The record card: the one the workout announces (first in the announce order, then the first exercise), and others named under it. */
export interface RecordCard {
  exerciseId: string;
  /** "New est. max · Barbell Bench Press". */
  title: string;
  value: string;
  gain: string;
  /** "Rep record · Incline Dumbbell Press 26 kg × 10", one per other exercise. */
  also: string[];
}

export function recordCard(rows: readonly DoneRow[], numbers: TrainingNumbers = NUMBERS): RecordCard | null {
  const order = (kind: RecordKind) => (numbers.announce.indexOf(kind) < 0 ? numbers.announce.length : numbers.announce.indexOf(kind));
  const setting = rows.filter((row) => row.records.length);
  if (!setting.length) return null;
  const top = setting.reduce((best, row) => (order(row.records[0].kind) < order(best.records[0].kind) ? row : best));
  const record = top.records[0];
  const label = recordLabel(record.kind);
  return {
    exerciseId: top.exerciseId,
    title: `New ${label.charAt(0).toLowerCase()}${label.slice(1)} · ${top.name}`,
    value: recordValue(record),
    gain: recordGain(record),
    also: setting.filter((row) => row !== top).slice(0, DONE.alsoRecords).map((row) => `${recordLabel(row.records[0].kind)} · ${row.name} ${recordValue(row.records[0])}`),
  };
}

// ── The week ────────────────────────────────────────────────────────────────

export interface WeekRun {
  kind: "plan" | "free";
  weeks: number;
  thisWeekDone: number;
  thisWeekNeeded: number;
}

/** "3 of 4 this week" on a plan, "2 workouts this week" without one. */
export function weekLine(run: WeekRun): string {
  if (run.kind === "plan" && run.thisWeekNeeded > 0) return `${run.thisWeekDone} of ${run.thisWeekNeeded} this week`;
  return `${run.thisWeekDone} ${run.thisWeekDone === 1 ? "workout" : "workouts"} this week`;
}

/** "3 weeks on plan", "5 active weeks"; "" before the first. */
export function runLine(run: WeekRun): string {
  if (run.weeks < 1) return "";
  return run.kind === "plan" ? `${run.weeks} ${run.weeks === 1 ? "week" : "weeks"} on plan` : `${run.weeks} active ${run.weeks === 1 ? "week" : "weeks"}`;
}

export interface MuscleRow {
  muscle: string;
  /** "12 of 10–14 sets". */
  line: string;
  /** Of the target's low end, 0 to 1. */
  pct: number;
  hit: boolean;
  over: boolean;
}

/**
 * The workout's main muscles (each exercise's primary muscles, by its sets that count), most first and at most
 * `DONE.muscles`, with the week's sets against the target. `week` holds the week's sets per muscle, this workout's in.
 */
export function muscleRows(
  exercises: readonly { primaryMuscles: readonly string[]; sets: readonly DraftSet[] }[],
  week: { target: { low: number; high: number }; muscles: readonly { muscle: string; sets: number }[] },
  count: number = DONE.muscles,
): MuscleRow[] {
  const worked = new Map<string, number>();
  for (const exercise of exercises) {
    const sets = exercise.sets.filter(setCounts).reduce((sum, set) => sum + setWorth(set.type), 0);
    if (!sets) continue;
    for (const muscle of exercise.primaryMuscles) worked.set(muscle, (worked.get(muscle) ?? 0) + sets);
  }
  const { low, high } = week.target;
  return [...worked.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([muscle]) => {
      const sets = week.muscles.find((row) => row.muscle === muscle)?.sets ?? 0;
      return { muscle, line: `${setNumber(sets)} of ${low}–${high} sets`, pct: low > 0 ? Math.min(1, sets / low) : 1, hit: sets >= low && sets <= high, over: sets > high };
    });
}

/** "Protein 95 of 160 g today", or without a target "Protein 95 g today". */
export function proteinLine(eaten: number, target: number | null | undefined): string {
  const grams = Math.round(eaten);
  return target ? `Protein ${grams} of ${Math.round(target)} g today` : `Protein ${grams} g today`;
}

// ── Last time, from what the phone has ──────────────────────────────────────

/** Last time's sets and the records before this workout. `last` null: the first time; undefined: not known. */
export interface Before {
  last: CompareSet[] | null | undefined;
  before: ExerciseRecords | null | undefined;
}

/** Just finished: from `previous` (GET /api/workouts/previous, kept at the finish); not in it means not known. */
export function beforeFromPrevious(previous: PreviousSets | null | undefined): Before {
  if (previous === undefined) return { last: undefined, before: undefined };
  if (previous === null) return { last: null, before: null };
  return { last: previous.sets.map((set) => ({ ...set, done: set.doneAt != null })), before: previous.records ?? null };
}

/**
 * A saved workout opened from the history: from the exercise's days (GET /api/workouts/exercises/{id}?range=all,
 * oldest first), the day before this workout's and the records from the days before it. Undefined when the workout
 * isn't among them.
 */
export function beforeFromDays(days: readonly ExerciseDay[], workoutId: string, measure: ExerciseMeasure, numbers: TrainingNumbers = NUMBERS): Before | undefined {
  const at = days.findIndex((day) => day.workoutId === workoutId);
  if (at < 0) return undefined;
  const earlier = days.slice(0, at);
  const sets: RecordSet[] = earlier.flatMap((day) => day.done.map((set) => ({ ...set, done: true, workoutId: day.workoutId, date: day.date })));
  const last = earlier[earlier.length - 1];
  return { last: last ? last.done.map((set) => ({ ...set, done: true })) : null, before: recordsOf(sets, measure, numbers) };
}
