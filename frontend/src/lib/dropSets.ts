// Drop sets (README, *Logging a workout* → *Drop sets*; issue #294): the rules for what a drop set hints and counts
// for, in one place, so a setting can change the numbers, not the logic. The API's Training/DropSets.cs matches.
import type { SetType } from "./workout";

export const DROP_SETS = {
  /** A new drop set's weight, as a share of the set it drops from, when there's no drop from last time to go by. */
  share: 0.8,
  /** Weights round to this. */
  stepKg: 2.5,
  /** Reps in reserve a drop set hints: it's taken to failure. */
  rir: 0,
  /** What a drop set counts for among sets (the Workout done tile, History, a muscle's week): short and straight after
   * its set, half. Volume and reps keep it whole. */
  counts: 0.5,
} as const;

/** To the nearest step. */
export const roundKg = (kg: number) => Math.round(kg / DROP_SETS.stepKg) * DROP_SETS.stepKg;

/** A drop set's weight: about 80% of the set it drops from, to the nearest 2.5 kg. */
export const dropKg = (kg: number | null) => (kg == null ? null : roundKg(kg * DROP_SETS.share));

/**
 * Where a drop set sits: `parent`, the index of the working set it drops from, `working`, which working set that is
 * (0 for the first), and `k`, which drop after it (1 for the first). Null for a set that isn't a drop under a working set.
 */
export function dropPlace(sets: readonly { type: SetType }[], index: number): { parent: number; working: number; k: number } | null {
  if (sets[index]?.type !== "drop") return null;
  let parent = index - 1;
  while (parent >= 0 && sets[parent].type === "drop") parent--;
  if (parent < 0 || sets[parent].type !== "working") return null;
  const working = sets.slice(0, parent).filter((set) => set.type === "working").length;
  return { parent, working, k: index - parent };
}

/** Last time's sets in the same place: its `working`-th working set and the k-th drop set after it, if it had them. */
export function lastDrop<T extends { type: SetType }>(lastTime: readonly T[], place: { working: number; k: number }): { parent: T; drop: T } | null {
  const parents = lastTime.flatMap((set, at) => (set.type === "working" ? [at] : []));
  const at = parents[place.working];
  if (at == null) return null;
  const drop = lastTime[at + place.k];
  if (!drop || drop.type !== "drop" || lastTime.slice(at + 1, at + place.k).some((set) => set.type !== "drop")) return null;
  return { parent: lastTime[at], drop };
}

/** What a set counts for among sets: a warm-up nothing, a drop set `DROP_SETS.counts`, any other set 1. */
export const setWorth = (type: SetType): number => (type === "warmup" ? 0 : type === "drop" ? DROP_SETS.counts : 1);
