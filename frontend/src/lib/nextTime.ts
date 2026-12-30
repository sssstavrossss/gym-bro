// What to try next time on an exercise, from the server's "last time" (docs/training.md → Rules): the weight, or the
// reps or seconds of a move with no weight to step. The live workout asks it, and what a connected AI is told is worked
// out by it too (src/rules/nextWorkout.ts).
import type { PreviousSets } from "../api";
import type { ExerciseItem } from "./exercises";
import { loadStep, suggestLoad, suggestMore, type CountedSet, type EaseFrom, type LoadSuggestion, type LoadTarget, type MoreSuggestion } from "./progression";
import { NUMBERS } from "./trainingNumbers";

/**
 * What a lift eases back in from after a break (docs/training.md → Long breaks), or null. Off after "Use my usual
 * weights", unless `evenOff`. The first session back is one with no session of the lift since the break.
 */
export function easeFrom(last: PreviousSets | null | undefined, evenOff = false): EaseFrom | null {
  const back = last?.back;
  if (!last || !back || (back.off && !evenOff)) return null;
  return { usual: back.sets, share: back.share, days: back.days, first: last.date < back.back };
}

/**
 * The weight to try, from the last two times (lib/progression.ts `suggestLoad`), eased after a break. `evenOff` asks
 * what it would be eased to after "Use my usual weights".
 */
export function loadNext(last: PreviousSets, item: Pick<ExerciseItem, "equipment">, target: LoadTarget, evenOff = false): LoadSuggestion | null {
  return suggestLoad(last.sets, last.earlier?.sets ?? null, target, item.equipment, easeFrom(last, evenOff), NUMBERS, last.start);
}

/**
 * The reps or seconds to try on a body-weight move or a strength hold (a plank), from the sets last time
 * (lib/progression.ts `suggestMore`). Null for kit with a load to step, and for cardio and stretches. `planned` is the
 * plan's range for an exercise done outside it.
 */
export function moreNext(
  sets: readonly CountedSet[],
  item: Pick<ExerciseItem, "category" | "equipment" | "measure" | "mechanic">,
  target: Parameters<typeof suggestMore>[1],
  planned: Parameters<typeof suggestMore>[4] = null,
): MoreSuggestion | null {
  if (item.category !== "strength" || (item.measure === "weight_reps" && loadStep(item.equipment) != null)) return null;
  return suggestMore(sets, target, item.measure, item.mechanic, target ? null : planned);
}
