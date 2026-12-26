import { reactive } from "vue";

// Which set the dock is on (README, *Logging a workout*). The dock opens on a tap of a set's row in the live workout and
// stays on, following the workout, until it's hidden: components/WorkoutSheet.vue moves it on after a log and draws it.

export const setDock = reactive({
  /** The set the dock is on, or null while it's hidden. */
  key: null as string | null,
  index: 0,
});

export const dockedOn = (key: string, index: number): boolean => setDock.key === key && setDock.index === index;

/**
 * A tap on a set's row: the dock goes to it. On the set it's on already, it hides. Nothing else hides it but ⌄: a
 * scroll of the timeline leaves it as it is. Returns what happened, so the sheet knows whether to bring the set to the middle.
 */
export function tapSet(key: string, index: number): "open" | "hide" {
  if (dockedOn(key, index)) {
    hideDock();
    return "hide";
  }
  dockTo(key, index);
  return "open";
}

/** The dock on a set. */
export function dockTo(key: string, index: number): void {
  setDock.key = key;
  setDock.index = index;
}

export function hideDock(): void {
  setDock.key = null;
  setDock.index = 0;
}

/**
 * The dock's numbers not saved yet (a strip still settling, a number being typed), saved now: before a set is ticked, the
 * workout ends or sets change places. They are saved by a set's place, so later they would land on another set.
 */
let flusher: (() => void) | null = null;
export function onDockFlush(run: (() => void) | null): void {
  flusher = run;
}
export function flushDock(): void {
  flusher?.();
}
