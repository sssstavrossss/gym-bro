// The workout's tools (README, *Tools*; docs/training.md, decision 17): seven pieces in a strip over the footer that are
// dragged onto the timeline. A tool that adds (an exercise, a set, warm-ups, a drop set) opens a shadow row where it
// would land; a tool that changes a row (to failure, superset, rest) lights the row it's over and shows the change on
// it. This file says where each tool fits and what a drop does, from the timeline's rows (lib/timeline.ts) and the
// exercises; components/WorkoutTools.vue does the dragging. A tap on a tool only says what it does: the + at the end
// of the timeline (and each branch's + Set) covers the quick adds.

import { dropKg } from "./dropSets";
import { setName } from "./setEntry";
import type { ExerciseMeasure } from "./exercises";
import type { Lane, TimelineRow } from "./timeline";
import { warmupCount } from "./timelineMove";
import { canJoin, dropsFrom, emptySet, exerciseGroups, groupName, measureFields, onClock, samePart, type DraftExercise, type DraftSet, type WorkoutPart } from "./workout";

export type ToolId = "exercise" | "set" | "warmup" | "drop" | "failure" | "superset" | "rest";

export interface Tool {
  id: ToolId;
  icon: string;
  label: string;
  /** Under its icon in the strip. */
  short: string;
  /** What it does, on the footer while it's held. */
  about: string;
  /** Adds a row (and opens a shadow row where it lands), or changes one. */
  adds: boolean;
  /** At the top of the timeline while it's held over nowhere it fits. */
  aim: string;
}

export const TOOLS: readonly Tool[] = [
  { id: "exercise", icon: "dumbbell", label: "Exercise", short: "Exercise", adds: true, about: "Goes between two exercises; you pick which when you let go", aim: "Drop it between two exercises" },
  { id: "set", icon: "plus", label: "Set", short: "Set", adds: true, about: "A copy of the set it lands after", aim: "Drop it after a set" },
  { id: "warmup", icon: "flame", label: "Warm-up", short: "Warm-up", adds: true, about: "Sets that ramp up to the first working weight", aim: "Drop it on an exercise before its working sets" },
  { id: "drop", icon: "stairs", label: "Drop set", short: "Drop", adds: true, about: "A lighter set straight after one, at about 80%", aim: "Drop it after a set with a weight" },
  { id: "failure", icon: "bolt", label: "To failure", short: "Failure", adds: false, about: "Takes a set to failure: RIR 0", aim: "Drop it on a set" },
  { id: "superset", icon: "link", label: "Superset", short: "Superset", adds: false, about: "Joins an exercise with the one above it", aim: "Drop it on an exercise" },
  { id: "rest", icon: "timer", label: "Rest", short: "Rest", adds: false, about: "The rest after each set of an exercise", aim: "Drop it on an exercise" },
];

export function toolById(id: string): Tool | undefined {
  return TOOLS.find((tool) => tool.id === id);
}

/** What a drop does. */
export type ToolAction =
  /** Opens Add exercise; the one picked goes before `before` (at the end when null), in `part`. */
  | { type: "exercise"; before: string | null; part: WorkoutPart | null }
  /** A set (or a drop set) into an exercise's sets at `at`. */
  | { type: "insert"; exercise: string; at: number; set: DraftSet }
  | { type: "warmup"; exercise: string }
  | { type: "failure"; exercise: string; index: number }
  | { type: "superset"; exercise: string }
  | { type: "rest"; exercise: string };

/** The row a tool that adds would open where it lands. */
export interface ToolShadow {
  kind: "set" | "exercise";
  icon: string;
  kg?: number | null;
  reps?: number | null;
  text?: string;
  tag?: string;
}

/** A place a tool that adds can go: against the top or the bottom edge of a row of the timeline. */
export interface ToolSpot {
  row: string;
  edge: "top" | "bottom";
  lane: Lane;
  wide: boolean;
  note: string;
  shadow: ToolShadow;
  action: ToolAction;
}

/**
 * An exercise held in the picker and carried onto the timeline (README *Logging a workout* → *Picker*): it goes where
 * the Exercise tool would, but it is already picked, so the note and the shadow name it and nothing is asked next.
 */
export function carriedSpot(spot: ToolSpot, name: string): ToolSpot {
  if (spot.action.type !== "exercise") return spot;
  return {
    ...spot,
    note: spot.note.replace(/^Add (an|the first) exercise/, `Add ${name}`),
    shadow: { ...spot.shadow, text: name, tag: undefined },
  };
}

/** A tool that changes a row, over a row it fits: what the drop would do, and the change shown on the row. */
export interface ToolMark {
  note: string;
  badge: string;
  action: ToolAction;
}

export interface ToolContext {
  nameOf: (exerciseId: string) => string;
  measureOf: (exerciseId: string) => ExerciseMeasure;
  /** The rest after each of an exercise's sets, in seconds. */
  restOf: (exercise: DraftExercise) => number;
}

/** "Barbell Bench Press - Medium Grip" reads "Barbell Bench Press" in a note. */
const short = (exercise: DraftExercise, context: ToolContext) => context.nameOf(exercise.exerciseId).replace(/ - .*$/, "");
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.max(0, Math.round(seconds % 60))).padStart(2, "0")}`;
export { dropKg } from "./dropSets";

/**
 * A copy of a set to add: its numbers, not ticked off. A drop set's copy copies the set it drops from; one with nothing
 * to drop from is copied as a working set (`dropsFrom`).
 */
function copyOf(sets: readonly DraftSet[], index: number): DraftSet {
  let from = index;
  while (dropsFrom(sets, from)) from--;
  const set = sets[from];
  return { ...emptySet(set.type === "drop" ? "working" : set.type), kg: set.kg, reps: set.reps, rir: set.rir, seconds: set.seconds, metres: set.metres };
}

/**
 * Where a tool that adds could go. Never between two sets already done (done sets keep the order they were done
 * in), nor between a set and its drop sets, nor above an exercise already started. Clocked blocks keep their own sets.
 */
export function toolSpots(id: ToolId, rows: readonly TimelineRow[], exercises: readonly DraftExercise[], context: ToolContext): ToolSpot[] {
  const byKey = new Map(exercises.map((exercise) => [exercise.key, exercise]));
  const runs = exerciseGroups(exercises);
  const runOf = (key: string) => runs.find((run) => run.some((exercise) => exercise.key === key)) ?? [];
  const weights = (exercise: DraftExercise) => context.measureOf(exercise.exerciseId) === "weight_reps";
  const out: ToolSpot[] = [];
  // After a set: under the rest that follows it, where the next set starts.
  const after = (at: number) => {
    const next = rows[at + 1];
    const row = rows[at];
    return next && row.type === "set" && (next.type === "rest" || (next.type === "pause" && next.exercise === row.exercise && next.index === row.index)) ? next.key : row.key;
  };

  if (id === "exercise") {
    // Below the last exercise started, before each run, and at the end.
    let lastStarted = -1;
    runs.forEach((run, at) => { if (run.some((exercise) => exercise.sets.some((set) => set.doneAt))) lastStarted = at; });
    runs.forEach((run, at) => {
      if (at <= lastStarted) return;
      const head = run[0];
      const row = rows.find((each) => each.key === `run:${head.key}`) ?? rows.find((each) => each.key === `ex:${head.key}`);
      if (!row) return;
      out.push({
        row: row.key, edge: "top", lane: 1, wide: false, note: `Add an exercise before ${short(head, context)}`,
        shadow: { kind: "exercise", icon: "dumbbell", text: "New exercise", tag: "You pick it next" },
        action: { type: "exercise", before: head.key, part: head.part ?? null },
      });
    });
    const last = exercises[exercises.length - 1];
    out.push({
      row: "add", edge: "top", lane: 1, wide: false, note: last ? "Add an exercise at the end" : "Add the first exercise",
      shadow: { kind: "exercise", icon: "dumbbell", text: "New exercise", tag: "You pick it next" },
      action: { type: "exercise", before: null, part: last?.part ?? null },
    });
    return out;
  }

  rows.forEach((row, at) => {
    if (id === "warmup" && row.type === "exercise") {
      const exercise = byKey.get(row.exercise);
      if (!exercise || runOf(exercise.key).length > 1 || exercise.timed || exercise.part || !weights(exercise)) return;
      // Warm-ups go before the work: not once a working set is done (done warm-ups are fine).
      if (exercise.sets.some((set) => set.type !== "warmup" && set.doneAt)) return;
      const count = exercise.sets.filter((set) => set.type === "warmup").length;
      if (!count) {
        const work = exercise.sets.find((set) => set.type === "working" && set.kg != null)?.kg;
        out.push({
          row: row.key, edge: "bottom", lane: row.lane, wide: !!row.wide, note: `Warm up for ${short(exercise, context)}`,
          shadow: { kind: "set", icon: "flame", text: "Warm-up sets", tag: work != null ? `up to ${work} kg` : undefined },
          action: { type: "warmup", exercise: exercise.key },
        });
        return;
      }
      // With warm-ups already, one more after the last of them (on the heading while the exercise is folded).
      const lead = warmupCount(exercise.sets);
      const last = lead ? rows.findIndex((each) => each.type === "set" && each.exercise === exercise.key && each.index === lead - 1) : -1;
      const place = last < 0 ? row : rows[last];
      out.push({
        row: last < 0 ? row.key : after(last), edge: "bottom", lane: place.lane, wide: !!place.wide, note: `One more warm-up for ${short(exercise, context)}`,
        shadow: { kind: "set", icon: "flame", text: "One more warm-up" },
        action: { type: "warmup", exercise: exercise.key },
      });
      return;
    }
    // In a superset or a circuit the sets go in rounds, so a set more goes at the end, by each exercise's own +.
    if (id === "set" && row.type === "addset") {
      const exercise = byKey.get(row.exercise);
      if (!exercise || runOf(exercise.key).length < 2 || !exercise.sets.length) return;
      // A set for a working round: like the last set that isn't a warm-up, never another warm-up (#444).
      const last = [...exercise.sets.keys()].filter((i) => exercise.sets[i].type !== "warmup").at(-1);
      const set = last == null ? emptySet("working") : copyOf(exercise.sets, last);
      out.push({
        row: row.key, edge: "top", lane: row.lane, wide: !!row.wide, note: `Add a set to ${short(exercise, context)}`,
        shadow: { kind: "set", icon: "plus", ...numbers(set) },
        action: { type: "insert", exercise: exercise.key, at: exercise.sets.length, set },
      });
      return;
    }
    if ((id !== "set" && id !== "drop") || row.type !== "set") return;
    const exercise = byKey.get(row.exercise);
    const set = exercise?.sets[row.index];
    if (!exercise || !set || runOf(exercise.key).length > 1 || runOf(exercise.key)[0]?.timed) return;
    const next = exercise.sets[row.index + 1];
    // Not between done sets, nor inside a set and its drop sets.
    if (next?.doneAt || next?.type === "drop") return;
    if (id === "set") {
      // One more warm-up goes after the last of them.
      if (set.type === "warmup" && next?.type === "warmup") return;
      const copy = copyOf(exercise.sets, row.index);
      out.push({
        row: after(at), edge: "bottom", lane: row.lane, wide: !!row.wide, note: `Add a set after ${setName(exercise.sets, row.index)} of ${short(exercise, context)}`,
        shadow: { kind: "set", icon: copy.type === "warmup" ? "flame" : "plus", ...numbers(copy) },
        action: { type: "insert", exercise: exercise.key, at: row.index + 1, set: copy },
      });
      return;
    }
    if (set.type === "warmup" || !weights(exercise)) return;
    const kg = dropKg(set.kg);
    const drop: DraftSet = { ...emptySet("drop"), kg, reps: set.reps };
    out.push({
      row: after(at), edge: "bottom", lane: row.lane, wide: !!row.wide, note: `Drop set after ${set.kg ?? "–"} kg × ${set.reps ?? "–"}`,
      shadow: { kind: "set", icon: "stairs", kg, reps: set.reps, tag: "Drop set" },
      action: { type: "insert", exercise: exercise.key, at: row.index + 1, set: drop },
    });
  });
  return out;
}

const numbers = (set: DraftSet) => ({ kg: set.kg, reps: set.reps });

/** What a tool that changes a row would do to `row`, or null where it doesn't fit. */
export function toolMark(id: ToolId, row: TimelineRow, exercises: readonly DraftExercise[], context: ToolContext): ToolMark | null {
  const runs = exerciseGroups(exercises);
  const runOf = (key: string) => runs.find((run) => run.some((exercise) => exercise.key === key)) ?? [];
  if (id === "failure") {
    if (row.type !== "set") return null;
    const exercise = exercises.find((each) => each.key === row.exercise);
    const set = exercise?.sets[row.index];
    if (!exercise || !set || set.type === "warmup" || set.rir === 0 || onClock(exercises, exercise.key)) return null;
    if (!measureFields(context.measureOf(exercise.exerciseId)).includes("rir")) return null;
    const name = setName(exercise.sets, row.index);
    return { note: `Take ${name} of ${short(exercise, context)} to failure`, badge: "RIR 0", action: { type: "failure", exercise: exercise.key, index: row.index } };
  }
  if (row.type !== "exercise") return null;
  const exercise = exercises.find((each) => each.key === row.exercise);
  if (!exercise) return null;
  const run = runOf(exercise.key);
  if (run[0]?.timed) return null;
  if (id === "rest") {
    const whose = run.length > 1 ? `the ${groupName(run.length).toLowerCase()}` : short(exercise, context);
    return { note: `Change the rest for ${whose}`, badge: `Rest ${clock(context.restOf(exercise))} ›`, action: { type: "rest", exercise: exercise.key } };
  }
  if (id !== "superset" || run.length > 1) return null;
  // As the exercise's menu offers it: with the one before, in the same part, never with itself.
  const before = exercises[exercises.indexOf(exercise) - 1];
  if (!before || !samePart(before, exercise) || !canJoin(before, exercise) || runOf(before.key)[0]?.timed) return null;
  return {
    note: `Superset ${short(exercise, context)} with ${short(before, context)}`, badge: `With ${short(before, context)}`,
    action: { type: "superset", exercise: exercise.key },
  };
}

/** The spot whose shadow (`room` tall, from its edge `y`) would be centred nearest to the tool at `at`. */
export function nearestSpot<T extends { y: number }>(spots: readonly T[], at: number, room: number): T | null {
  let best: T | null = null;
  for (const spot of spots) if (!best || Math.abs(spot.y + room / 2 - at) < Math.abs(best.y + room / 2 - at)) best = spot;
  return best;
}

/** How long a tool waits on a folded exercise before it opens (README, *Tools*). */
export const SPRING_MS = 450;

/**
 * Spring-open: whether a folded run (by its first exercise's key) opens for a tool that waits on its heading. It does
 * when, laid out open (`openRows`), the run has a place for the tool among its own rows: a spot a set or drop set would
 * go, or a set it would change. A tool that goes by a heading (an exercise, warm-ups, a superset, a rest) needs none.
 */
export function opensFor(id: ToolId, head: string, openRows: readonly TimelineRow[], exercises: readonly DraftExercise[], context: ToolContext): boolean {
  const keys = new Set(openRows.flatMap((row) => (row.type === "exercise" && row.head === head ? [row.exercise] : [])));
  if (!keys.size) return false;
  const inside = (row: TimelineRow | undefined) => !!row && row.type !== "exercise" && "exercise" in row && keys.has(row.exercise);
  const tool = toolById(id);
  if (!tool) return false;
  if (tool.adds) {
    const byKey = new Map(openRows.map((row) => [row.key, row]));
    return toolSpots(id, openRows, exercises, context).some((spot) => inside(byKey.get(spot.row)));
  }
  return openRows.some((row) => inside(row) && !!toolMark(id, row, exercises, context));
}

/**
 * A run's own rows (by its first exercise's key): its heading, its exercises and their sets, rests and + Set, down to
 * where it merges back. Once a tool opens a run, these are where it aims until it leaves them.
 */
export function runRows(head: string, rows: readonly TimelineRow[]): TimelineRow[] {
  const keys = new Set(rows.flatMap((row) => (row.type === "exercise" && row.head === head ? [row.exercise] : [])));
  return rows.filter((row) =>
    ((row.type === "run" || row.type === "exercise" || row.type === "merge" || row.type === "knot") && row.head === head)
    || ("exercise" in row && keys.has(row.exercise)));
}

/** The spots a tool has inside a run it opened: there, and nowhere else, while the tool stays over the run. */
export function spotsInside<T extends { row: string }>(spots: readonly T[], head: string, rows: readonly TimelineRow[]): T[] {
  const own = new Set(runRows(head, rows).filter((row) => row.type !== "exercise" && row.type !== "run").map((row) => row.key));
  return spots.filter((spot) => own.has(spot.row));
}

/** The run a folded heading row stands for (an exercise's heading, or a superset's), or null. */
export function foldedHead(row: TimelineRow | null, rows: readonly TimelineRow[]): string | null {
  if (!row || (row.type !== "exercise" && row.type !== "run")) return null;
  const heading = rows.find((each) => each.type === "exercise" && each.head === row.head);
  return heading?.type === "exercise" && !heading.open ? row.head : null;
}

/** The line over the strip ("Drag a tool onto the timeline") shows for the first few workouts only. */
export const HINT_WORKOUTS = 3;
export interface HintSeen { count: number; last: string }
/** Counts the workout `id` once, and says whether the hint shows in it. */
export function seeHint(seen: HintSeen | null, id: string): { seen: HintSeen; show: boolean } {
  const before = seen ?? { count: 0, last: "" };
  const next = before.last === id ? before : { count: before.count + 1, last: id };
  return { seen: next, show: next.count <= HINT_WORKOUTS };
}
