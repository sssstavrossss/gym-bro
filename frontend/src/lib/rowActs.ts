// What can be done to a row of the workout timeline held (README *Logging a workout* → *Hold actions*): the acts,
// and where the few by the finger go. The timeline makes the list (components/WorkoutTimeline.vue); the tools card
// shows it (components/WorkoutTools.vue); state/workoutTools.ts holds the one up.

export interface RowAct {
  id: string;
  icon: string;
  /** Short, under its icon: "Copy". */
  label: string;
  /** What it does, said over the card when the finger is on it, and its name for a screen reader. */
  about: string;
  /** Can't be done here (a first exercise can't join the one before): shown dim. */
  off?: boolean;
  /** Takes something away: last, set apart, in the accent. */
  away?: boolean;
  /** Gets the button tapped, for a wheel that opens from it. */
  run: (anchor: Element) => void;
}

/** An exercise's lines, as its menu had them: shown over the actions when they're pinned for it. */
export interface RowInfo {
  exerciseId: string;
  name: string;
  sub: string;
  photo: string;
  target: string;
  advice: string;
  kind: string;
  last: string;
  best: string;
}

/** The icons by the finger: the first four of these the row has and can do, nearest first, the one that takes away farthest. */
export const RING_ACTS = ["duplicate", "warmup", "working", "failure", "delete", "remove", "how-to", "swap", "superset"];
export function ringActs(acts: RowAct[]): RowAct[] {
  const list = acts.filter((act) => RING_ACTS.includes(act.id) && !act.off).filter((act, at, all) => all.findIndex((other) => other.id === act.id) === at).slice(0, 4);
  return [...list.filter((act) => !act.away), ...list.filter((act) => act.away)];
}
/**
 * Where those icons go, as their middles: in a row beside the finger on the side with more room (70 px out, then every
 * 58), and what doesn't fit on that side on the other. They sit level with the finger.
 */
export function ringSpots(count: number, x: number, y: number, width: number): { x: number; y: number }[] {
  const dir = x > width / 2 ? -1 : 1;
  const at = (side: number, k: number) => x + side * (70 + k * 58);
  const fits = (side: number) => { let k = 0; while (k < count && at(side, k) > 26 && at(side, k) < width - 26) k++; return k; };
  const room = fits(dir);
  if (room >= count) return Array.from({ length: count }, (_, k) => ({ x: at(dir, k), y }));
  // The far one (it takes away) keeps the near side's last spot; the rest go across.
  const near = Math.max(0, room - 1);
  return Array.from({ length: count }, (_, k) => (k < near ? { x: at(dir, k), y } : k === count - 1 ? { x: at(dir, near), y } : { x: at(-dir, k - near), y }));
}
