import { ref, watch } from "vue";

/** Progress's view: Body (weight and food) or Strength (workouts), remembered on this device. */
export type ProgressView = "body" | "strength";
const KEY = "gymbro-progress-view";

function saved(): ProgressView {
  try {
    return localStorage.getItem(KEY) === "strength" ? "strength" : "body";
  } catch {
    return "body";
  }
}

export const progressView = ref<ProgressView>(saved());
watch(progressView, (value) => {
  try {
    localStorage.setItem(KEY, value);
  } catch {
    // Private mode: the choice lasts this visit.
  }
});
