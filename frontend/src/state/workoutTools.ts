// What the timeline shows while a tool from the strip is held (components/WorkoutTools.vue drives it,
// components/WorkoutTimeline.vue draws it): the rows under a shadow slide aside, and a tool that changes a row lights
// the row it's over and dims the ones it doesn't fit; one waiting on a folded exercise opens it.

import { reactive } from "vue";

export const toolView = reactive({
  /** A tool is held. */
  held: false,
  /** It adds a row: the rail waits as one dotted line while rows slide. */
  adds: false,
  /** Rows from this one on (its top edge) or after it (its bottom edge) slide down `by` pixels. */
  slide: null as { row: string; edge: "top" | "bottom"; by: number } | null,
  /** The row a tool that changes rows is over and fits. */
  on: "",
  /** Rows a tool that changes rows doesn't fit. */
  off: [] as string[],
  /** A folded exercise's heading the tool is waiting on: it fills, then the exercise opens. */
  spring: "",
});

export function clearToolView(): void {
  Object.assign(toolView, { held: false, adds: false, slide: null, on: "", off: [], spring: "" });
}
