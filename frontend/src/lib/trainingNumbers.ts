// The workout numbers' thresholds (docs/training.md → Workout numbers). They live in shared/training-numbers.json,
// which the API embeds too (Training/TrainingNumbers.cs), so the phone and the server can't disagree, and a value
// changes there without a change to the rules. Functions take them as a last argument, so tests can pass others.
import json from "../../../shared/training-numbers.json";
import type { ExerciseMeasure } from "./exercises";

/** The kinds of record an exercise can keep. Which ones it keeps comes from what it measures (`records`). */
export type RecordKind =
  | "estimatedMax"
  | "heaviest"
  | "repRecord"
  | "bestSet"
  | "bestSession"
  | "mostReps"
  | "mostRepsSession"
  | "longestTime"
  | "mostTimeSession"
  | "longestDistance"
  | "bestPace";

export interface TrainingNumbers {
  estimatedMax: {
    /** Past this many reps a set doesn't get an estimate. */
    maxReps: number;
    /** Over this many reps to failure (reps + RIR) the estimate is rough. */
    roughAbove: number;
    /** How far off an estimate may be, by reps to failure: the first band that reaches it, else the last. */
    spreads: { toFailure: number; spread: number }[];
  };
  /** A change smaller than this share reads as "about the same". */
  sameWithin: number;
  /** The records each measure keeps, in the order they're listed. */
  records: Record<ExerciseMeasure, RecordKind[]>;
  /** Which new record is announced when a workout sets several: the first in this order. */
  announce: RecordKind[];
  /** Rep records go up to this many reps. */
  repRecordsUpTo: number;
  /** Rep counts that get a greyed estimate under Best weight for reps, when no set has reached them yet. */
  repEstimatesAt: number[];
  /** The shortest set that can hold a best pace. */
  paceMinMetres: number;
  /** The week's first day, 0 = Monday (as plan weekdays). */
  weekStartsOn: number;
  weeksOn: {
    /** A plan week counts when this share of its days are done. */
    planShare: number;
    /** Missed weeks a run can carry. */
    pauseWeeks: number;
    /** With no plan, a week counts at this many workouts. */
    freeWorkouts: number;
  };
  /** Shares of body weight per exercise, for later (empty: body-weight moves count reps only). */
  bodyWeightShares: Record<string, number>;
}

export const NUMBERS: TrainingNumbers = json as TrainingNumbers;

/** The first day of `day`'s week (YYYY-MM-DD in, YYYY-MM-DD out). */
export function weekStart(day: string, numbers: TrainingNumbers = NUMBERS): string {
  const date = new Date(`${day}T00:00:00Z`);
  const index = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - ((index - numbers.weekStartsOn + 7) % 7));
  return date.toISOString().slice(0, 10);
}
