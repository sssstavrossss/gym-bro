// The set dock follows its set (README, *Logging a workout* → *The set dock*): where it goes when the workout changes
// around it is worked out here, and components/WorkoutSheet.vue moves it.

import { identityOf } from "./setIdentity";
import { nextSet } from "./timeline";
import type { DraftExercise, DraftSet, SetType } from "./workout";

export interface SetPlace {
  key: string;
  index: number;
}

/** A set in the workout's order, with its exercise, and what else says when it is done. */
export interface SetInOrder {
  key: string;
  set: DraftSet;
  type: SetType;
  superset: boolean;
}

/** The dock's set, and the workout's sets around it, as they were when last looked at. */
export interface DockHold extends SetPlace {
  set: DraftSet;
  /** It was the set to do. */
  now: boolean;
  order: SetInOrder[];
  /** The sets before the last change to them, and the set an Undo of it puts the dock on: the one it was on then, or went to since by a tap or a log. */
  before: { order: SetInOrder[]; set: DraftSet } | null;
}

export const orderOf = (exercises: readonly DraftExercise[]): SetInOrder[] =>
  exercises.flatMap((each) => each.sets.map((set) => ({ key: each.key, set: identityOf(set), type: set.type, superset: !!each.superset })));

const sameSet = (a: SetInOrder, b: SetInOrder) => a.set === b.set && a.key === b.key && a.type === b.type && a.superset === b.superset;
const sameOrder = (a: readonly SetInOrder[], b: readonly SetInOrder[]) => a.length === b.length && a.every((each, n) => sameSet(each, b[n]));
const samePlace = (a: SetPlace | null, b: SetPlace | null) => a?.key === b?.key && a?.index === b?.index;
const setAt = (exercises: readonly DraftExercise[], at: SetPlace) => exercises.find((each) => each.key === at.key)?.sets[at.index];

function placeOf(exercises: readonly DraftExercise[], set: DraftSet): SetPlace | null {
  for (const each of exercises) {
    const index = each.sets.findIndex((other) => identityOf(other) === set);
    if (index >= 0) return { key: each.key, index };
  }
  return null;
}

/**
 * The dock, last seen as `held` and now at `at`, once the workout or the dock has changed. Null when it hides: nothing
 * is left to do. Moved by a tap or a log, it is where it was put. Else it stays on its set wherever that goes, except that
 * - its set deleted, it goes to the set to do;
 * - on the set to do, it goes on with the workout once that is logged, and to what is put ahead of it to do first;
 * - an Undo that puts the sets back puts the dock back too, on the set it was on before the change.
 */
export function followSet(held: DockHold | null, at: SetPlace, exercises: readonly DraftExercise[]): DockHold | null {
  const order = orderOf(exercises);
  const changed = !!held && !sameOrder(order, held.order);
  const undone = changed && !!held.before && sameOrder(order, held.before.order);
  const place = !held || !samePlace(held, at) ? at : undone ? placeOf(exercises, held.before!.set) : stay(held, exercises);
  const next = nextSet(exercises);
  const to = place && setAt(exercises, place) ? place : next;
  if (!to) return null;
  const set = identityOf(setAt(exercises, to)!);
  let before = held?.before ?? null;
  if (changed) before = { order: held.order, set: held.set };
  else if (before && set !== held!.set) before = { ...before, set };
  return { ...to, set, now: samePlace(next, to), order, before };
}

/** The place of the dock's set after a change, or null when the dock goes to the set to do instead. */
function stay(held: DockHold, exercises: readonly DraftExercise[]): SetPlace | null {
  const place = placeOf(exercises, held.set) ?? swapped(held, exercises);
  const next = nextSet(exercises);
  return place && held.now && !samePlace(next, place) && !(next && movedBehind(held, exercises, place, next)) ? null : place;
}

/** Its exercise swapped for another before any set was done: all its sets are new, and the dock keeps its place among them. */
function swapped(held: DockHold, exercises: readonly DraftExercise[]): SetPlace | null {
  const sets = exercises.find((each) => each.key === held.key)?.sets ?? [];
  const known = sets.some((set) => held.order.some((each) => each.set === identityOf(set)));
  return known || !sets[held.index] ? null : { key: held.key, index: held.index };
}

/** Whether the dock's set was itself moved behind `next`, now the set to do, rather than logged or `next` put ahead of it. */
function movedBehind(held: DockHold, exercises: readonly DraftExercise[], place: SetPlace, next: SetPlace): boolean {
  if (setAt(exercises, place)!.doneAt) return false;
  if (place.key !== held.key) return true;
  const first = setAt(exercises, next)!;
  const was = held.order.findIndex((each) => each.set === identityOf(first));
  if (was < held.order.findIndex((each) => each.set === held.set)) return false;
  return next.key === held.key && held.order[was].key === held.key && (first.type !== "warmup" || held.order[was].type === "warmup");
}
