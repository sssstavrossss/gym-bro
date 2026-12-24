import { computed, watch } from "vue";
import { readAll } from "../lib/plateau";
import { loadNumbers, numbersStale, trainingNumbers } from "./behind";
import { workoutHistory } from "./workout";

/**
 * Stuck lifts (docs/training.md → Stuck lifts): read once from each answer of the training numbers, for every place that
 * says so. Null until there's an answer, so offline with none kept there's simply no flag.
 */
export const plateau = computed(() => (trainingNumbers.value ? readAll(trainingNumbers.value) : null));

/** For a component that says so: loads the numbers when there are none, and again after a workout changes. */
export function usePlateau(): void {
  watch(() => workoutHistory.changes, () => { if (numbersStale()) void loadNumbers(); }, { immediate: true });
}
