// The workout as a timeline (README, *Logging a workout*; docs/training.md, decisions 12 and 14), drawn like a git
// graph: a rail down the left with a node for each event (the start, each exercise, each set, the rest between sets,
// each merge) and the rows beside it: numbers only, everything else is on the rail and its menus. The rail is solid
// up to where the workout is now and dotted ahead, where it is still the plan. The first lane is the main line: each
// exercise branches off it, its sets run down the branch with its own + at the end while it's going, and it merges
// back once it is done (in the live workout, a branch still going keeps its own line until then). A part of the workout
// (warm-up, workout, cool-down) is a node on the main line its exercises branch off; a past workout ends on a node too.
// A superset of two is two branches that join each other, then the main line; a circuit of three or more stays
// on one branch with its exercises lettered. An exercise, or a superset, folds to its heading and opens in place.
// This file lays it out; components/WorkoutTimeline.vue measures where the nodes landed and draws the rail.

import type { ExerciseMeasure } from "./exercises";
import { exerciseGroups, measureFields, partHeading, setRounds, shownNumber, type DraftExercise, type DraftSet, type SetField, type WorkoutSetValues } from "./workout";

export type RowState = "done" | "now" | "next";
export type Lane = 0 | 1 | 2;
/** Where each lane's line runs, in px from the rail's left: the main line, a branch, a superset's second branch. The
 * same as `--lane0`, `--lane1` and `--lane2` in the timeline's styles. */
export const LANE_X: Record<Lane, number> = { 0: 21, 1: 49, 2: 77 };

interface RowBase {
  key: string;
  lane: Lane;
  state: RowState;
  /** In a superset of two: a third lane, so the rows sit further in. */
  wide?: boolean;
}

export type TimelineRow = RowBase & (
  | { type: "start" }
  /** "Warm-up", "Workout", "Cool-down": a heading between parts, with no node. */
  | { type: "part"; label: string; part: string }
  /** A superset, circuit or clocked block's heading (and its clock), where the lanes split. */
  | { type: "run"; head: string; size: number }
  | { type: "exercise"; exercise: string; head: string; letter: string | null; open: boolean }
  | { type: "set"; exercise: string; index: number }
  /**
   * The rest between a set and the next one (in a superset, between rounds), after `exercise`'s set `index`. Done:
   * `seconds` from one tick to the next (null when the next set came without one). Ahead: the rest planned.
   */
  | { type: "pause"; exercise: string; index: number; seconds: number | null }
  /** The rest running, on the rail just before the set it leads to, in place of its pause. */
  | { type: "rest" }
  /**
   * Where a branch comes back to the main line. `open`: the live workout's branch isn't done, so it keeps its own line
   * and doesn't join yet (the row stays, with no node, so the main line runs on through it).
   */
  | { type: "merge"; head: string; open?: boolean }
  /** The + at the end of an exercise's branch: a set for that exercise. */
  | { type: "addset"; exercise: string }
  /** A superset's second branch joining the first, before both go back to the main line. */
  | { type: "knot"; head: string }
  | { type: "add" }
  /** Where a past workout ended, with its time. */
  | { type: "end" }
);

export interface TimelineInput {
  exercises: readonly DraftExercise[];
  /** Whether a run (by its first exercise's key) is open; `current` is the run the next set to do is in. */
  isOpen: (head: string, current: boolean) => boolean;
  /** The live workout has a next set to do; a past one doesn't. */
  live: boolean;
  started: boolean;
  /** A rest is running (or just ran out), so it shows on the rail. */
  resting: boolean;
  /** A past workout recorded as it went: its rests show too, from one tick to the next (see `pastRests`). */
  pastRests?: boolean;
  /** A past workout with an end time ends on its own node, before the +. */
  ended?: boolean;
  /** Only to look at (a saved workout under its summary in History): no + to add to it. */
  still?: boolean;
}

/**
 * Whether a past workout's ticks were made as it went, so the gaps between them are the rests taken: it has a start
 * and an end, and every set was ticked between them (give or take a minute). One logged afterwards was ticked later.
 */
export function pastRests(exercises: readonly DraftExercise[], startedAt: string | null, endedAt: string | null): boolean {
  if (!startedAt || !endedAt) return false;
  const from = Date.parse(startedAt) - 60_000;
  const to = Date.parse(endedAt) + 60_000;
  const ticks = exercises.flatMap((exercise) => exercise.sets.map((set) => set.doneAt)).filter((at): at is string => !!at).map(Date.parse);
  return ticks.length > 1 && ticks.every((at) => at >= from && at <= to);
}

/**
 * A run's sets in the order they are done, each with its round (`setRounds`): warm-ups first, then one set of each
 * exercise a round, A1, B1, A2, B2, a drop set right after its set.
 */
export function roundOrder(run: readonly DraftExercise[]): { exercise: DraftExercise; index: number; round: number }[] {
  return setRounds(run).flatMap((each, round) => each.sets.map(({ exercise, index }) => ({ exercise, index, round })));
}

/** The set to do next in the live workout: the first not ticked off, in the order sets are done. */
export function nextSet(exercises: readonly DraftExercise[]): { key: string; index: number } | null {
  for (const run of exerciseGroups(exercises)) {
    const next = roundOrder(run).find(({ exercise, index }) => !exercise.sets[index].doneAt);
    if (next) return { key: next.exercise.key, index: next.index };
  }
  return null;
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const isDone = (exercise: DraftExercise) => exercise.sets.length > 0 && exercise.sets.every((set) => set.doneAt);
const anyDone = (exercise: DraftExercise) => exercise.sets.some((set) => set.doneAt);

/** Every row of the timeline, in order, each on its lane and marked done, now (the way to the next set) or next. */
export function timelineRows(input: TimelineInput): TimelineRow[] {
  const runs = exerciseGroups(input.exercises);
  const now = input.live ? nextSet(input.exercises) : null;
  const rows: TimelineRow[] = [{ key: "start", type: "start", lane: 0, state: input.started ? "done" : "next" }];

  runs.forEach((run, at) => {
    const heading = partHeading(runs, at);
    // The part's node is done once a set in it is.
    const part = run[0].part ?? "main";
    const begun = runs.slice(at).some((each) => (each[0].part ?? "main") === part && each.some(anyDone));
    if (heading) rows.push({ key: `part:${run[0].key}`, type: "part", lane: 0, state: begun ? "done" : "next", label: heading, part });
    const head = run[0].key;
    const current = !!now && run.some((exercise) => exercise.key === now.key);
    const open = input.isOpen(head, current);
    const multi = run.length > 1;
    // Each exercise is a branch off the main line. A superset of two takes a branch each (and its rows sit further in,
    // past the second); a circuit of three or more stays on one, lettered.
    const pair = run.length === 2;
    const laneOf = (k: number): Lane => (pair && k === 1 ? 2 : 1);
    const letterOf = (k: number) => (multi ? LETTERS[k] ?? null : null);
    const started = run.some(anyDone);
    if (multi || run[0].timed) {
      rows.push({ key: `run:${head}`, type: "run", lane: 0, state: started ? "done" : current ? "now" : "next", head, size: run.length });
    }
    const exerciseRow = (exercise: DraftExercise, k: number): TimelineRow => ({
      key: `ex:${exercise.key}`, type: "exercise", lane: laneOf(k), wide: pair || undefined, exercise: exercise.key, head, letter: letterOf(k), open,
      // A past workout has no "now": an exercise with a set ticked off is done.
      state: isDone(exercise) ? "done" : !input.live ? (anyDone(exercise) ? "done" : "next") : current || anyDone(exercise) ? "now" : "next",
    });
    // Rests between sets in the live workout; a clocked block keeps its own clock, a past workout its sets only.
    const pauses = (input.live || !!input.pastRests) && !run[0].timed;
    // A rest comes between rounds: never between a superset's exercises, nor between a set and its drop set.
    let before: { exercise: DraftExercise; index: number; round: number } | null = null;
    const setRows = (exercise: DraftExercise, index: number, round: number, lane: Lane) => {
      const isNow = !!now && now.key === exercise.key && now.index === index;
      const between = before && before.round !== round ? before : null;
      before = { exercise, index, round };
      if (isNow && input.resting) {
        rows.push({ key: "rest", type: "rest", lane, state: "now", wide: pair || undefined });
      } else if (between && pauses) {
        const from = between.exercise.sets[between.index].doneAt;
        const to = exercise.sets[index].doneAt;
        // Done once the sets on both sides are; on the way to the set to do once the set before it is (as after an
        // untick), still to come with its length. Ticked the other way round, it has no time to show.
        const gap = from && to ? Date.parse(to) - Date.parse(from) : NaN;
        rows.push({
          key: `pause:${between.exercise.key}:${between.index}`, type: "pause", lane: 1, wide: pair || undefined,
          state: from && to ? "done" : from && isNow ? "now" : "next", exercise: between.exercise.key, index: between.index, seconds: gap >= 0 ? Math.round(gap / 1000) : null,
        });
      }
      rows.push({
        key: `set:${exercise.key}:${index}`, type: "set", lane, exercise: exercise.key, index, wide: pair || undefined,
        state: exercise.sets[index].doneAt ? "done" : isNow ? "now" : "next",
      });
    };

    const done = run.every(isDone);
    // A rest whose next set is folded away stays with it: under its exercise's name, where the sets would be.
    const restFolded = (): TimelineRow[] => (current && !open && input.resting ? [{ key: "rest", type: "rest", lane: 1, state: "now", wide: pair || undefined }] : []);
    const plus = (exercise: DraftExercise, k: number): TimelineRow => ({
      key: `addset:${exercise.key}`, type: "addset", lane: laneOf(k), state: "next", exercise: exercise.key, wide: pair || undefined,
    });
    if (!multi) {
      const exercise = run[0];
      rows.push(exerciseRow(exercise, 0), ...restFolded());
      if (open) for (const { index, round } of roundOrder(run)) setRows(exercise, index, round, 1);
      // Its own + at the end of the branch while it's going; a finished or folded one just merges.
      if (open && input.live && !done) rows.push(plus(exercise, 0));
      rows.push({ key: `merge:${head}`, type: "merge", lane: 0, state: done ? "done" : "next", head, open: input.live && !done ? true : undefined });
      return;
    }
    run.forEach((exercise, k) => rows.push(exerciseRow(exercise, k)));
    rows.push(...restFolded());
    if (open) for (const { exercise, index, round } of roundOrder(run)) setRows(exercise, index, round, laneOf(run.indexOf(exercise)));
    if (open && input.live && !done) run.forEach((exercise, k) => rows.push(plus(exercise, k)));
    if (pair) rows.push({ key: `knot:${head}`, type: "knot", lane: 1, state: done ? "done" : "next", head, wide: true });
    rows.push({ key: `merge:${head}`, type: "merge", lane: 0, state: done ? "done" : "next", head, open: input.live && !done ? true : undefined });
  });

  if (input.ended) rows.push({ key: "end", type: "end", lane: 0, state: "done" });
  if (!input.still) rows.push({ key: "add", type: "add", lane: 0, state: "next" });
  return rows;
}

export interface TimelineEdge {
  from: string;
  to: string;
  fromLane: Lane;
  toLane: Lane;
  /** Solid up to where the workout is, dotted ahead; the rest running fills its stretch as it goes. */
  kind: "done" | "next" | "rest";
  /**
   * A main-line stretch still dotted (its merge isn't reached) that passes an exercise already under way: solid down
   * to that exercise's fork (`fork:<row key>`), the event that has started, and dotted on from there.
   */
  solidTo?: string;
}

/**
 * The rail between the nodes: each node joins the one before on its lane. The main line runs from merge to merge; each
 * exercise branches off it (a superset's from its heading), a superset's second branch joins the first at its knot,
 * and the merge takes the branch back (not yet, while it is open). A stretch is solid when it leads to a node that is done or on the way to the
 * next set; the main line is solid as far as the last event that has started, so down to a lone exercise's fork once it's
 * under way, though its merge is still ahead.
 */
export function timelineEdges(rows: readonly TimelineRow[]): TimelineEdge[] {
  const edges: TimelineEdge[] = [];
  const last: (TimelineRow | null)[] = [null, null, null];
  let split: TimelineRow | null = null;
  // A lone exercise branching straight off the main line, at its fork: the main line passes it on the way to the merge.
  let forked: TimelineRow | null = null;
  const join = (from: TimelineRow | null, to: TimelineRow) => {
    if (!from) return;
    const kind = from.type === "rest" ? "rest" : to.state === "next" ? "next" : "done";
    const solidTo = kind === "next" && to.type === "merge" && forked && forked.state !== "next" ? forked.key : undefined;
    edges.push({ from: from.key, to: to.key, fromLane: from.lane, toLane: to.lane, kind, ...(solidTo ? { solidTo } : {}) });
  };
  for (const row of rows) {
    if (row.type === "run") {
      join(last[0], row);
      last[0] = row;
      split = row;
      continue;
    }
    if (row.type === "knot") {
      join(last[1], row);
      join(last[2], row);
      last[1] = row;
      last[2] = null;
      continue;
    }
    if (row.type === "merge") {
      // The main line runs on past the branch, and the branch comes back into it.
      join(last[0], row);
      if (!row.open) {
        join(last[1], row);
        join(last[2], row);
      }
      last[0] = row;
      last[1] = last[2] = null;
      split = forked = null;
      continue;
    }
    if (row.lane > 0 && !last[row.lane]) {
      if (!split) forked = row;
      join(split ?? last[0], row);
    }
    else join(row.lane > 0 ? last[row.lane] : last[0], row);
    last[row.lane] = row;
  }
  return edges;
}

/** A set's field as the timeline shows it, number and unit apart: "62.5" kg, "1:30", "1.5" km. */
export function fieldParts(field: SetField, value: number | null): { n: string; unit: string } {
  if (value == null) return { n: "—", unit: field === "seconds" ? "" : FIELD_UNITS[field] };
  const plain = (n: number) => String(Math.round(n * 100) / 100);
  switch (field) {
    case "seconds": {
      const s = Math.max(0, Math.round(value));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const ss = String(s % 60).padStart(2, "0");
      return { n: h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`, unit: "" };
    }
    case "metres":
      return value >= 1000 ? { n: plain(Math.round(value / 10) / 100), unit: "km" } : { n: plain(value), unit: "m" };
    default:
      return { n: plain(value), unit: FIELD_UNITS[field] };
  }
}
const FIELD_UNITS: Record<SetField, string> = { kg: "kg", reps: "reps", rir: "RIR", seconds: "", metres: "m" };

/** One number on a set's row: what goes before it, the number and its unit, and whether it's only a hint (grey). */
export interface SetCell {
  field: SetField;
  /** "×" between a weight and its reps, "·" before the others, "" first. */
  between: string;
  n: string;
  unit: string;
  hint: boolean;
}

/**
 * A set's row, number by number, as the timeline shows it (SetRow, and the ghosts' rail): "60 kg × 10 · RIR 2", a
 * number not picked yet as its hint, marked. A done set shows only what was logged: no "RIR —" after it.
 */
export function setCells(set: DraftSet, measure: ExerciseMeasure, hints: WorkoutSetValues): SetCell[] {
  const fields = measureFields(measure).filter((field) => !set.doneAt || set[field] != null || field !== "rir");
  // "60 kg × 10": reps after a weight need no word; reps on their own do ("12 reps").
  const afterKg = (field: SetField) => field === "reps" && fields.includes("kg");
  return fields.map((field, at) => {
    const { n, unit } = fieldParts(field, shownNumber(set, hints, field));
    return { field, between: at === 0 ? "" : afterKg(field) ? "×" : "·", n, unit: field === "rir" || afterKg(field) ? "" : unit, hint: set[field] == null && !set.doneAt };
  });
}
/** The scoreboard's caption over each number. */
export const FIELD_CAPTIONS: Record<SetField, string> = { kg: "kg", reps: "Reps", rir: "RIR", seconds: "Time", metres: "Distance" };

/**
 * A number picked for a set carries on to the later sets not done yet, the ones still showing the old number (or none),
 * so changing the next set's weight changes the rest of the plan with it, up to one changed by hand. Only sets of the
 * same kind: a warm-up's weight never reaches the working sets.
 */
export function carryOn(sets: readonly DraftSet[], index: number, field: SetField, before: number | null): number[] {
  const out: number[] = [];
  const type = sets[index]?.type;
  for (let k = index + 1; k < sets.length; k++) {
    const set = sets[k];
    // Warm-ups and working sets keep their own numbers.
    if (set.doneAt || set.type !== type) continue;
    if (set[field] != null && set[field] !== before) break;
    out.push(k);
  }
  return out;
}
