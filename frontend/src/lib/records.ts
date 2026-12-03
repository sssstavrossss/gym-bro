// Personal records (docs/training.md → Workout numbers), the same rules as the API's Training/EstimatedMax.cs and
// Training/ExerciseRecords.cs. The thresholds are in shared/training-numbers.json (lib/trainingNumbers.ts); the cases
// both sides are tested against are in shared/training-numbers.cases.json.
import type { ExerciseMeasure } from "./exercises";
import { NUMBERS, type RecordKind, type TrainingNumbers } from "./trainingNumbers";

/** Past this many reps the estimate drifts too far to call a best. */
export const MAX_REPS = NUMBERS.estimatedMax.maxReps;

export interface ScoredSet {
  type: "warmup" | "working" | "drop";
  kg: number | null;
  reps: number | null;
  rir: number | null;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/** kg × (1 + (reps + RIR) / 30), to 2 decimals. Only working sets with a weight and 1–20 reps; no RIR counts as 0. */
export function estimatedMax(set: ScoredSet, numbers: TrainingNumbers = NUMBERS): number | null {
  if (set.type !== "working" || set.kg == null || set.kg <= 0 || set.reps == null || set.reps < 1 || set.reps > numbers.estimatedMax.maxReps) return null;
  return round2((set.kg * (30 + set.reps + Math.max(0, set.rir ?? 0))) / 30);
}

/**
 * An estimated max with how far off it may be, from the set's reps to failure (reps + RIR). Days and bests are
 * compared on `value`: in the same rep range the error is about the same each time.
 */
export interface Estimate {
  value: number;
  low: number;
  high: number;
  toFailure: number;
  /** Over `roughAbove` reps to failure. */
  rough: boolean;
}

/** The spread of the first band that reaches `toFailure`; past the last, the last one's. */
export function spreadFor(toFailure: number, numbers: TrainingNumbers = NUMBERS): number {
  const bands = numbers.estimatedMax.spreads;
  return (bands.find((band) => toFailure <= band.toFailure) ?? bands[bands.length - 1])?.spread ?? 0;
}

/** The estimate with its range, or null for a set that doesn't count. */
export function estimate(set: ScoredSet, numbers: TrainingNumbers = NUMBERS): Estimate | null {
  const value = estimatedMax(set, numbers);
  if (value == null) return null;
  const toFailure = set.reps! + Math.max(0, set.rir ?? 0);
  const spread = spreadFor(toFailure, numbers);
  return { value, low: round2(value * (1 - spread)), high: round2(value * (1 + spread)), toFailure, rough: toFailure > numbers.estimatedMax.roughAbove };
}

export interface Best {
  kg: number;
  reps: number;
  rir: number | null;
  estimatedMax: number;
}

/** The set with the highest estimated max; the first one wins a tie. */
export function bestOf(sets: readonly ScoredSet[]): Best | null {
  let best: Best | null = null;
  for (const set of sets) {
    const score = estimatedMax(set);
    if (score != null && (!best || score > best.estimatedMax)) best = { kg: set.kg!, reps: set.reps!, rir: set.rir, estimatedMax: score };
  }
  return best;
}

export interface NewBest extends Best {
  exerciseId: string;
  /** The best before, which this beats. */
  was: number;
}

/**
 * This workout's new bests: for each exercise done before, its best ticked set when that beats the best so far.
 * An exercise done for the first time sets a baseline, not a record.
 */
export function newBests(
  exercises: readonly { exerciseId: string; sets: readonly (ScoredSet & { doneAt: string | null })[] }[],
  before: (exerciseId: string) => { estimatedMax: number } | null | undefined,
): NewBest[] {
  const found: NewBest[] = [];
  const seen = new Set<string>();
  for (const { exerciseId } of exercises) {
    if (seen.has(exerciseId)) continue;
    seen.add(exerciseId);
    const was = before(exerciseId);
    if (!was) continue;
    const sets = exercises.filter((item) => item.exerciseId === exerciseId).flatMap((item) => item.sets.filter((set) => set.doneAt));
    const best = bestOf(sets);
    if (best && best.estimatedMax > was.estimatedMax) found.push({ ...best, exerciseId, was: was.estimatedMax });
  }
  return found;
}

/** Estimated max for show, to the nearest 0.5 kg: "123.5 kg". */
export function maxText(kg: number): string {
  return `${Math.round(kg * 2) / 2} kg`;
}

/** "est. max 123.5 kg, up 2.5 kg": the summary's words for a new best (the set is on the same row). */
export function newBestLine(best: NewBest): string {
  const up = Math.round(best.estimatedMax * 2) / 2 - Math.round(best.was * 2) / 2;
  return up > 0 ? `est. max ${maxText(best.estimatedMax)}, up ${maxText(up)}` : `est. max ${maxText(best.estimatedMax)}`;
}

// ── Every kind of record ────────────────────────────────────────────────────

/** A set as the records read it. Pass them oldest first, so a tie keeps the first one. */
export interface RecordSet extends ScoredSet {
  workoutId: string;
  date: string;
  /** Ticked off. */
  done: boolean;
  seconds: number | null;
  metres: number | null;
}

/**
 * One record: its value (kg, reps, seconds, metres, or seconds per km for `bestPace`), where it was set, and the set
 * itself for a set's record (nulls for a whole workout's).
 */
export interface ExerciseRecord {
  kind: RecordKind;
  value: number;
  workoutId: string;
  date: string;
  kg: number | null;
  reps: number | null;
  rir: number | null;
  seconds: number | null;
  metres: number | null;
}

/** The best weight for at least `reps` reps, from a set of `setReps`. */
export interface RepRecord {
  reps: number;
  kg: number;
  setReps: number;
  workoutId: string;
  date: string;
}

export interface ExerciseRecords {
  records: ExerciseRecord[];
  repRecords: RepRecord[];
}

/** Counts toward totals: ticked off and not a warm-up. */
const counts = (set: RecordSet) => set.done && set.type !== "warmup";
/** Can hold a set's record: ticked off and a working set (no warm-ups, no drop sets). */
const scores = (set: RecordSet) => set.done && set.type === "working";

const SESSION_KINDS: ReadonlySet<RecordKind> = new Set(["bestSession", "mostRepsSession", "mostTimeSession"]);

/** Seconds per km, on a set of at least `paceMinMetres` with a time. */
export function pace(set: Pick<RecordSet, "metres" | "seconds">, numbers: TrainingNumbers = NUMBERS): number | null {
  return set.metres != null && set.metres >= numbers.paceMinMetres && set.metres > 0 && set.seconds != null && set.seconds > 0
    ? round2((set.seconds * 1000) / set.metres)
    : null;
}

/** A set's value for a kind of set record, or null when it can't hold it. */
export function setValue(kind: RecordKind, set: RecordSet, numbers: TrainingNumbers = NUMBERS): number | null {
  const kg = set.kg != null && set.kg > 0 ? set.kg : null;
  const reps = set.reps != null && set.reps >= 1 ? set.reps : null;
  switch (kind) {
    case "estimatedMax": return estimatedMax(set, numbers);
    case "heaviest": return kg != null && (set.reps == null || reps != null) ? kg : null;
    case "bestSet": return kg != null && reps != null ? round2(kg * reps) : null;
    case "mostReps": return reps;
    case "longestTime": return set.seconds != null && set.seconds > 0 ? set.seconds : null;
    case "longestDistance": return set.metres != null && set.metres > 0 ? set.metres : null;
    case "bestPace": return pace(set, numbers);
    default: return null;
  }
}

/** A workout's total for a kind of workout record, over the sets that count. */
export function sessionValue(kind: RecordKind, sets: readonly RecordSet[]): number {
  const counted = sets.filter(counts);
  switch (kind) {
    case "bestSession": return round2(counted.reduce((sum, set) => sum + (set.kg != null && set.kg > 0 && set.reps != null && set.reps > 0 ? set.kg * set.reps : 0), 0));
    case "mostRepsSession": return counted.reduce((sum, set) => sum + (set.reps ?? 0), 0);
    case "mostTimeSession": return counted.reduce((sum, set) => sum + (set.seconds ?? 0), 0);
    default: return 0;
  }
}

/** Lower is better for pace; higher for everything else. */
export function beats(kind: RecordKind, value: number, than: number): boolean {
  return kind === "bestPace" ? value < than : value > than;
}

function bestSetRecord(sets: readonly RecordSet[], kind: RecordKind, numbers: TrainingNumbers): ExerciseRecord | null {
  let best: ExerciseRecord | null = null;
  for (const set of sets) {
    if (!scores(set)) continue;
    const value = setValue(kind, set, numbers);
    if (value != null && (!best || beats(kind, value, best.value))) {
      best = { kind, value, workoutId: set.workoutId, date: set.date, kg: set.kg, reps: set.reps, rir: set.rir, seconds: set.seconds, metres: set.metres };
    }
  }
  return best;
}

function bestSessionRecord(sets: readonly RecordSet[], kind: RecordKind): ExerciseRecord | null {
  const workouts = new Map<string, RecordSet[]>();
  for (const set of sets) workouts.set(set.workoutId, [...(workouts.get(set.workoutId) ?? []), set]);
  let best: ExerciseRecord | null = null;
  for (const [workoutId, inWorkout] of workouts) {
    const value = sessionValue(kind, inWorkout);
    if (value > 0 && (!best || value > best.value)) {
      best = { kind, value, workoutId, date: inWorkout[0].date, kg: null, reps: null, rir: null, seconds: null, metres: null };
    }
  }
  return best;
}

/** For each N from 1 to `repRecordsUpTo`, the most weight on a set of N reps or more. */
function repRecordsOf(sets: readonly RecordSet[], upTo: number): RepRecord[] {
  const best: (RepRecord | undefined)[] = [];
  for (const set of sets) {
    if (!scores(set) || set.kg == null || set.kg <= 0 || set.reps == null || set.reps < 1) continue;
    for (let reps = 1; reps <= Math.min(set.reps, upTo); reps++) {
      const held = best[reps];
      if (!held || set.kg > held.kg) best[reps] = { reps, kg: set.kg, setReps: set.reps, workoutId: set.workoutId, date: set.date };
    }
  }
  return best.filter((row): row is RepRecord => row != null);
}

/** An exercise's records from its sets, as the API's `records` (Training/ExerciseRecords.cs). */
export function recordsOf(sets: readonly RecordSet[], measure: ExerciseMeasure, numbers: TrainingNumbers = NUMBERS): ExerciseRecords {
  const kinds = numbers.records[measure] ?? [];
  const records: ExerciseRecord[] = [];
  for (const kind of kinds) {
    if (kind === "repRecord") continue;
    const found = SESSION_KINDS.has(kind) ? bestSessionRecord(sets, kind) : bestSetRecord(sets, kind, numbers);
    if (found) records.push(found);
  }
  return { records, repRecords: kinds.includes("repRecord") ? repRecordsOf(sets, numbers.repRecordsUpTo) : [] };
}

/** A record this workout set: its value, the one it beat, and for a rep record the reps it's for. */
export interface NewRecord {
  kind: RecordKind;
  value: number;
  was: number;
  /** For a rep record: the reps it's the best weight for. */
  reps?: number;
}

/**
 * The records one workout of an exercise sets against `before` (its records so far, from `previous`), in the
 * announce order. A record never held before (the first time, or the first set with a weight) is a baseline, not a
 * record, and a tie isn't one. A rep record is the set's own rep count, when it lifts more than the best for it.
 */
export function newRecords(
  workout: readonly RecordSet[],
  before: ExerciseRecords | null | undefined,
  measure: ExerciseMeasure,
  numbers: TrainingNumbers = NUMBERS,
): NewRecord[] {
  if (!before) return [];
  const now = recordsOf(workout, measure, numbers);
  const found: NewRecord[] = [];
  for (const record of now.records) {
    const was = before.records.find((held) => held.kind === record.kind);
    if (was && beats(record.kind, record.value, was.value)) found.push({ kind: record.kind, value: record.value, was: was.value });
  }
  if ((numbers.records[measure] ?? []).includes("repRecord")) {
    let rep: NewRecord | null = null;
    for (const set of workout) {
      if (!scores(set) || set.kg == null || set.kg <= 0 || set.reps == null || set.reps < 1) continue;
      const reps = Math.min(set.reps, numbers.repRecordsUpTo);
      const held = before.repRecords.find((row) => row.reps === reps);
      if (held && set.kg > held.kg && (!rep || reps > rep.reps! || (reps === rep.reps && set.kg > rep.value))) rep = { kind: "repRecord", value: set.kg, was: held.kg, reps };
    }
    if (rep) found.push(rep);
  }
  const order = (kind: RecordKind) => {
    const at = numbers.announce.indexOf(kind);
    return at < 0 ? numbers.announce.length : at;
  };
  return found.sort((a, b) => order(a.kind) - order(b.kind));
}

/** The one record a workout announces for an exercise: the first in the announce order. */
export function topRecord(found: readonly NewRecord[]): NewRecord | null {
  return found[0] ?? null;
}
