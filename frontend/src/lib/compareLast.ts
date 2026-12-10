// One exercise compared with the last time it was done (docs/training.md → Workout numbers): what changed and
// whether it went up, down or stayed about the same. On the phone, from `previous`, so it works offline.
import { setWorth } from "./dropSets";
import type { ExerciseMeasure } from "./exercises";
import { estimatedMax, pace, type ScoredSet } from "./records";
import { NUMBERS, type TrainingNumbers } from "./trainingNumbers";

export interface CompareSet extends ScoredSet {
  done: boolean;
  seconds: number | null;
  metres: number | null;
}

export type Verdict = "up" | "same" | "down";

/** What decided the verdict. */
export type VerdictBy = "estimatedMax" | "kg" | "reps" | "seconds" | "metres" | "pace";

export interface Comparison {
  verdict: Verdict;
  by: VerdictBy;
  /** Change in the heaviest working set's weight; null when either time had none. */
  kg: number | null;
  /** Change in reps over the sets that count. */
  reps: number;
  /** Change in the sets that count. */
  sets: number;
  seconds: number;
  metres: number;
  /** Change in the best pace, seconds per km (below 0 is faster); null when either time had none. */
  pace: number | null;
  /** Change in the best set's estimated max as a share (0.02 is 2% up); null when either time had none. */
  estimatedMax: number | null;
}

interface Totals {
  sets: number;
  reps: number;
  seconds: number;
  metres: number;
  heaviest: number | null;
  best: number | null;
  pace: number | null;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

function totals(sets: readonly CompareSet[], numbers: TrainingNumbers): Totals {
  const counted = sets.filter((set) => set.done && set.type !== "warmup");
  const scoring = counted.filter((set) => set.type === "working");
  const max = (values: (number | null)[]) => values.reduce<number | null>((top, value) => (value != null && (top == null || value > top) ? value : top), null);
  const paces = scoring.map((set) => pace(set, numbers)).filter((value): value is number => value != null);
  return {
    sets: counted.reduce((sum, set) => sum + setWorth(set.type), 0),
    reps: counted.reduce((sum, set) => sum + (set.reps ?? 0), 0),
    seconds: counted.reduce((sum, set) => sum + (set.seconds ?? 0), 0),
    metres: round2(counted.reduce((sum, set) => sum + (set.metres ?? 0), 0)),
    heaviest: max(scoring.map((set) => (set.kg != null && set.kg > 0 ? set.kg : null))),
    best: max(scoring.map((set) => estimatedMax(set, numbers))),
    pace: paces.length ? Math.min(...paces) : null,
  };
}

/** Up, down or the same, by the change as a share of last time; within `sameWithin` is the same. */
function judge(now: number, last: number, numbers: TrainingNumbers, lowerIsBetter = false): Verdict {
  if (last === 0) return now > 0 ? (lowerIsBetter ? "down" : "up") : "same";
  const share = (now - last) / last;
  if (Math.abs(share) <= numbers.sameWithin) return "same";
  return share > 0 !== lowerIsBetter ? "up" : "down";
}

/**
 * This time against last time, or null when either has no set that counts. Lifts go by the best set's estimated
 * max (so a heavier weight for fewer reps can be "the same"), then the weight, then the reps; body-weight moves by
 * reps, holds by time, runs by distance and, at about the same distance, pace; carries by weight, then distance.
 */
export function compareWithLast(
  now: readonly CompareSet[],
  last: readonly CompareSet[],
  measure: ExerciseMeasure,
  numbers: TrainingNumbers = NUMBERS,
): Comparison | null {
  const a = totals(now, numbers);
  const b = totals(last, numbers);
  if (a.sets === 0 || b.sets === 0) return null;
  const change = {
    kg: a.heaviest != null && b.heaviest != null ? round2(a.heaviest - b.heaviest) : null,
    reps: a.reps - b.reps,
    sets: a.sets - b.sets,
    seconds: a.seconds - b.seconds,
    metres: round2(a.metres - b.metres),
    pace: a.pace != null && b.pace != null ? round2(a.pace - b.pace) : null,
    estimatedMax: a.best != null && b.best != null ? Math.round(((a.best - b.best) / b.best) * 10000) / 10000 : null,
  };
  const decide = (): [Verdict, VerdictBy] => {
    switch (measure) {
      case "weight_reps":
        if (a.best != null && b.best != null) return [judge(a.best, b.best, numbers), "estimatedMax"];
        if (change.kg != null && change.kg !== 0) return [judge(a.heaviest!, b.heaviest!, numbers), "kg"];
        return [judge(a.reps, b.reps, numbers), "reps"];
      case "reps":
        return [judge(a.reps, b.reps, numbers), "reps"];
      case "time":
        return [judge(a.seconds, b.seconds, numbers), "seconds"];
      case "distance_time": {
        const distance = judge(a.metres, b.metres, numbers);
        if (distance === "same" && a.pace != null && b.pace != null) return [judge(a.pace, b.pace, numbers, true), "pace"];
        return [distance, "metres"];
      }
      case "weight_distance":
        if (a.heaviest != null && b.heaviest != null && a.heaviest !== b.heaviest) return [judge(a.heaviest, b.heaviest, numbers), "kg"];
        return [judge(a.metres, b.metres, numbers), "metres"];
    }
  };
  const [verdict, by] = decide();
  return { verdict, by, ...change };
}
