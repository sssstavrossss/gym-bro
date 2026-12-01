// What the timeline shows while a tool from the strip is held (components/WorkoutTools.vue drives it,
// components/WorkoutTimeline.vue draws it): the rows under a shadow slide aside, and a tool that changes a row lights
// the row it's over and dims the ones it doesn't fit; one waiting on a folded exercise opens it.

import { reactive } from "vue";
import type { RowAct, RowInfo } from "../lib/rowActs";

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

// ---- What can be done to a row held (or its ⋯ tapped): the timeline fills it, the tools strip shows it ----
// Held, a set or an exercise lifts as before; the tools card turns into what can be done to it, and a few of the same
// come up by the finger. Let go on one and it's done; let go where it was and they stay up to tap (pinned). An
// exercise's ⋯ pins them straight away. README *Logging a workout* → *Hold actions*.

export const rowActs = reactive({
  /** The row they're about ("set:<key>:<index>", "ex:<key>"); empty with nothing held. */
  row: "",
  what: "set" as "set" | "exercise",
  /** "Barbell Bench Press · Set 2". */
  title: "",
  acts: [] as RowAct[],
  /** Where the finger went down (or the ⋯ is): the icons come up over it, beside the column it moves the row in. */
  x: 0,
  y: 0,
  /** The height of the icons' row: over the finger, pulled along as it moves the row (`arcRow` in lib/rowActs). */
  ry: 0,
  /** Let go where it was (or ⋯ tapped): they stay up to tap. */
  pinned: false,
  /** The act the finger is on, by id; "" for none. */
  over: "",
  /** The finger is on the actions or between them: let go there and the row stays where it was. */
  near: false,
  info: null as RowInfo | null,
});

export function clearRowActs(): void {
  Object.assign(rowActs, { row: "", title: "", acts: [], pinned: false, over: "", near: false, info: null });
}
