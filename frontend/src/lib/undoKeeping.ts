// Undo for a change to a workout's exercises made by a ghost, a tool's drop or a move (README, *Logging a workout* →
// *Ghosts*). Sets carry no id, so Undo puts back the list from before the change, and carries onto it what was done
// between the change and the Undo: a set ticked off, a number picked, a rest set, a clock started.
import { canDropFrom, groupOf, samePart, type DraftExercise, type DraftSet } from "./workout";

/**
 * A set a change edited (its type, its RIR): its exercise, where it was, and where it is after when the change also
 * moved it (`at`: a warm-up made a working set goes after the warm-ups). Only the change knows it. A set the change
 * added has `index` -1 and `at` where it went: among sets with the same numbers, only the change knows which. A change
 * names one set an exercise at most: a round added or copied names the new set of each exercise it added to (#437).
 */
export interface EditedSet {
  key: string;
  index: number;
  at?: number;
}

/**
 * `before` the change, with what changed from `after` (just after it) to `now` carried onto the same exercises and
 * sets. Null when that can't be done safely: exercises or sets were added, removed or moved since, or an exercise
 * swapped for another; something the change changed was changed again since; a set the change made was ticked off
 * since (or, on an exercise it made, its clock started); a join, a split or a clock set since where Undo would change
 * which exercises are in its block, or put it across parts; a drop set left with nothing to drop from (#450); or a set
 * changed since can't be told from another with different numbers, or from a new one with the same numbers. `edited`
 * is the sets the change edited or added. `kept`: for each exercise of `after`, which set of `before` each of its sets
 * is (-1 for one the change made): sets with the same numbers are then told apart (#531).
 */
export function undoKeeping(
  before: readonly DraftExercise[], after: readonly DraftExercise[], now: readonly DraftExercise[], edited: readonly EditedSet[] = [], kept: readonly (readonly number[])[] = [],
): DraftExercise[] | null {
  const order = (list: readonly DraftExercise[]) => list.map((each) => each.key).join();
  if (order(now) !== order(after)) return null;
  const back = JSON.parse(JSON.stringify(before)) as DraftExercise[];
  for (const [n, mine] of now.entries()) {
    const was = after[n];
    if (!unmoved(was.sets.map(canon), mine.sets.map(canon))) return null;
    const own = changed(was, mine).filter((field) => field !== "sets");
    // Swapped since for another exercise (a Swap with nothing ticked keeps the key): its sets are the other one's now,
    // so the numbers Undo would put back aren't theirs.
    if (own.includes("exerciseId")) return null;
    const sets = mine.sets.map((set, at) => changed(was.sets[at], set));
    const original = before.find((each) => each.key === mine.key);
    const into = back.find((each) => each.key === mine.key);
    if (!original || !into) {
      // An exercise the change made goes with it, and the numbers picked on it since with it, but not a tick or a clock.
      if (own.includes("timed") || sets.some((fields) => fields.includes("doneAt"))) return null;
      continue;
    }
    if (!carry(into, mine, own, changed(original, was))) return null;
    const hint = edited.find((each) => each.key === mine.key);
    const same = hint ? matchSets(original.sets, was.sets, { from: hint.index, at: hint.at ?? hint.index }) : matchKept(original.sets, was.sets, kept[n] ?? []);
    for (const [at, fields] of sets.entries()) {
      const to = same[at];
      if (!fields.length) continue;
      if (to === "unsure") return null;
      if (to === "new") {
        // A set the change made goes with it: numbers picked on it since go too, a tick can't.
        if (fields.includes("doneAt")) return null;
        continue;
      }
      if (!carry(into.sets[to], mine.sets[at], fields, changed(original.sets[to], was.sets[at]))) return null;
    }
  }
  // A join, a split or a clock set since is its block's (a join is with the exercise above, a clock on the block's
  // first): it stays only where Undo leaves that block the same exercises, all in one part (a move can change only an
  // exercise's part, and a superset never spans the warm-up, the workout and the cool-down).
  const block = (list: readonly DraftExercise[], key: string) => groupOf(list, key).map((each) => each.key).join();
  const onePart = (key: string) => groupOf(back, key).every((each, _, run) => samePart(each, run[0]));
  const joinOrClock = (mine: DraftExercise, n: number) => changed(after[n], mine).some((field) => field === "superset" || field === "timed");
  if (now.some((mine, n) => joinOrClock(mine, n) && (block(now, mine.key) !== block(back, mine.key) || !onePart(mine.key)))) return null;
  // A type changed since, carried onto what Undo puts back, can leave a drop set with nothing to drop from (#450).
  const lone = (sets: readonly DraftSet[], index: number) => sets[index].type === "drop" && !canDropFrom(sets, index);
  if (back.some((exercise, n) => exercise.sets.some((_, index) => lone(exercise.sets, index) && !lone(before[n].sets, index)))) return null;
  return back;
}

/** Copies the fields changed since onto `into`; false when the change itself changed one of them too. */
function carry(into: object, from: object, since: readonly string[], byChange: readonly string[]): boolean {
  if (since.some((field) => byChange.includes(field))) return false;
  for (const field of since) put(into, field, from);
  return true;
}

/**
 * For each set of `after`, the set of `before` it is (its index), "new" for one the change made, or "unsure" when it
 * could be either of two sets with different numbers, or the new one of two with the same numbers. When the change says
 * which set it edited or added (`edited`), the others are where they were around it: by their numbers alone, an edited
 * set can read as a move, and a move as an edit. One it moved as well reads as one it made. Otherwise sets are matched
 * by their numbers.
 */
function matchSets(before: readonly DraftSet[], after: readonly DraftSet[], edited: { from: number; at: number } | null): (number | "new" | "unsure")[] {
  const a = before.map(canon);
  const b = after.map(canon);
  if (edited) {
    const order = a.map((_, i) => i).filter((i) => i !== edited.from);
    order.splice(edited.at, 0, edited.from);
    if (order.length === b.length && order.every((i, j) => j === edited.at || a[i] === b[j])) {
      return order.map((i, j) => (j === edited.at && edited.at !== edited.from ? "new" : i));
    }
  }
  const first = byNumbers(a, b, true);
  const last = byNumbers(a, b, false);
  // A set added with the same numbers as one already there: by numbers, either could be the one added.
  const count = (list: readonly string[], set: string) => list.filter((other) => other === set).length;
  const grew = (set: string) => count(a, set) > 0 && count(b, set) > count(a, set);
  return first.map((i, j) => {
    const k = last[j];
    if (grew(b[j])) return "unsure";
    if (i == null && k == null) return "new";
    return i == null || k == null || a[i] !== a[k] ? "unsure" : i;
  });
}

/** The sets `kept` knows are those; the others are matched by their numbers (`matchSets`) with the ones it leaves. */
function matchKept(before: readonly DraftSet[], after: readonly DraftSet[], kept: readonly number[]): (number | "new" | "unsure")[] {
  const left = before.map((_, i) => i).filter((i) => !kept.includes(i));
  const made = after.map((_, j) => j).filter((j) => (kept[j] ?? -1) < 0);
  const same: (number | "new" | "unsure")[] = [...kept];
  matchSets(left.map((i) => before[i]), made.map((j) => after[j]), null).forEach((to, n) => { same[made[n]] = typeof to === "number" ? left[to] : to; });
  return same;
}

/**
 * Sets with the same numbers matched in order, then the ones moved. Where two orders keep as many the same, `early`
 * passes over a set of `a` first, else one of `b`, so a set the two match differently is one it can't be sure of.
 */
function byNumbers(a: readonly string[], b: readonly string[], early: boolean): (number | null)[] {
  const longest = longestTable(a, b);
  const match: (number | null)[] = b.map(() => null);
  const used = new Set<number>();
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) {
      match[j++] = i;
      used.add(i++);
    } else if (longest[i + 1][j] > longest[i][j + 1] || (early && longest[i + 1][j] === longest[i][j + 1])) i++;
    else j++;
  }
  b.forEach((set, j) => {
    if (match[j] != null) return;
    const i = a.findIndex((other, at) => other === set && !used.has(at));
    if (i < 0) return;
    match[j] = i;
    used.add(i);
  });
  return match;
}

/**
 * Whether `b` is `a` with no set moved: as many, and no reordering keeps more of them the same. Sets with the same
 * numbers can't tell a move from a change in place, so those read as in place.
 */
function unmoved(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && longestTable(a, b)[0][0] === a.filter((set, at) => set === b[at]).length;
}

/** `[i][j]`: how many sets of `a` from i and `b` from j can be the same in order (the longest common subsequence). */
function longestTable(a: readonly string[], b: readonly string[]): number[][] {
  const longest = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) longest[i][j] = a[i] === b[j] ? longest[i + 1][j + 1] + 1 : Math.max(longest[i + 1][j], longest[i][j + 1]);
  }
  return longest;
}

/** JSON with each object's keys in order, so two copies of a value read the same however they were built. */
function canon(value: unknown): string {
  return JSON.stringify(value, (_, part: unknown) =>
    part && typeof part === "object" && !Array.isArray(part) ? Object.fromEntries(Object.entries(part).sort(([x], [y]) => (x < y ? -1 : 1))) : part) ?? "";
}

/** The fields (other than `key`) that differ between two versions of the same thing. */
function changed(was: object, now: object): string[] {
  const a = was as Record<string, unknown>;
  const b = now as Record<string, unknown>;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((field) => field !== "key" && canon(a[field]) !== canon(b[field]));
}

function put(target: object, field: string, from: object): void {
  const value = (from as Record<string, unknown>)[field];
  const into = target as Record<string, unknown>;
  if (value === undefined) delete into[field];
  else into[field] = JSON.parse(JSON.stringify(value));
}
