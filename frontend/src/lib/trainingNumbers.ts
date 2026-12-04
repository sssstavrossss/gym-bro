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
  /** Easing back in after a break (docs/training.md → Long breaks). */
  easeBack: {
    /** A muscle group untrained for this many days or more is on a break. */
    awayDays: number;
    /** From each tier's days away, the first weight back is its share of the usual one. */
    tiers: { fromDays: number; share: number }[];
    /** Each good session back closes this share of the gap left to the usual weight. */
    closeShare: number;
    /** After this many sessions back, the break is over whatever the weight. */
    rampSessions: number;
  };
  /**
   * The share of trend weight a body-weight move lifts, by exercise: the Training numbers card counts it as load
   * (records still count reps).
   */
  bodyWeightShares: Record<string, number>;
  /** Home's Training numbers card (docs/training.md → Training numbers card). */
  card: {
    /** The big three by default: squat, bench, deadlift. */
    bigThree: string[];
    /** The most lines a chart draws (the colours that tell apart). */
    lines: number;
    /** The likely range is this share of an estimate's spread; the possible range is all of it. */
    likelyShare: number;
    /** A lift's est. max counts toward a total for this many days. */
    staleAfterDays: number;
    /** Strength Index leaves out an exercise done fewer times than this in the window. */
    indexMinWorkouts: number;
    /** The weekly cardio line. */
    cardioMinutesAWeek: number;
    /** DOTS polynomial by sex, highest power first, with the body weights it holds for. */
    dots: Record<string, { coefficients: number[]; minKg: number; maxKg: number }>;
    vo2: {
      /** Runs that count. */
      exercises: string[];
      minMetres: number;
      minSeconds: number;
      maxSeconds: number;
      /** The best run of this many days counts. */
      lookBackDays: number;
      /** The likely range as a share of the value, and how much it grows a week the run is old. */
      likely: number;
      likelyPerWeekOld: number;
      /** The race the time is given for. */
      fiveKMetres: number;
    };
  };
}

export const NUMBERS: TrainingNumbers = json as TrainingNumbers;

/** The first day of `day`'s week (YYYY-MM-DD in, YYYY-MM-DD out). */
export function weekStart(day: string, numbers: TrainingNumbers = NUMBERS): string {
  const date = new Date(`${day}T00:00:00Z`);
  const index = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - ((index - numbers.weekStartsOn + 7) % 7));
  return date.toISOString().slice(0, 10);
}
