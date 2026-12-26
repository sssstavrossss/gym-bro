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
  /** Gets the button tapped, for a picker that opens from it. */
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
  /** The advice's icon (`adviceIcon`): a sprout easing in after a break, a climb up, a feather lighter. */
  icon: string | null;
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
 * How the row of icons keeps out of the thumb's way and within its reach. It comes up `lift` px over the finger, and
 * the finger moving the row (within `column` px of where it went down, sideways) pulls it along so it stays between
 * `near` and `far` px over it. Heading sideways for one, it holds still to be landed on. Never higher than `top`.
 */
export const ARC = { lift: 64, near: 40, far: 150, column: 30, top: 60 };
/** Where the icons' row is (its y), the finger at (x, y), the row held from `columnX`. */
export function arcRow(row: number, x: number, y: number, columnX: number): number {
  const riding = Math.abs(x - columnX) < ARC.column;
  const next = riding ? Math.min(Math.max(row, y - ARC.far), y - ARC.near) : row;
  return Math.max(ARC.top, next);
}
/** Where the icons' row first comes up, the finger down at y. */
export const arcStart = (y: number) => Math.max(ARC.top, y - ARC.lift);
/**
 * Where those icons go, as their middles: in a row at height y (over the finger, `arcRow`), beside the column the finger
 * moves in on the side with more room (70 px out, then every 58), and what doesn't fit on that side on the other.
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
