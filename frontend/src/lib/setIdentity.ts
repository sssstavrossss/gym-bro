// Which set is which while a workout is open. Sets carry no id: a set is its object, and a change to the timeline keeps
// the objects of the sets it only moves. One whose type it changes is made anew, and `remade` says which set it still is.

import { toRaw } from "vue";
import type { DraftSet } from "./workout";

const made = new WeakMap<DraftSet, DraftSet>();

/** The set with `changes`, as a new object that is still the same set. A copy, a set of its own, is a plain `{ ...set }`. */
export function remade(set: DraftSet, changes: Partial<DraftSet>): DraftSet {
  const next = { ...set, ...changes };
  made.set(next, identityOf(set));
  return next;
}

/** What a set is told apart by: the same object for a set and the ones it was remade into. */
export function identityOf(set: DraftSet): DraftSet {
  const raw = toRaw(set);
  return made.get(raw) ?? raw;
}
