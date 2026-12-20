// Undo for a change to a workout's exercises made by a ghost, a tool's drop or a move (README, *Logging a workout* →
// *Ghosts*). Sets carry no id, so Undo puts back the list from before the change, and carries onto it what was done
// between the change and the Undo: a set ticked off, a number picked, a rest set.
import type { DraftExercise, DraftSet } from "./workout";

/**
 * `before` the change, with what changed from `after` (just after it) to `now` carried onto the same exercises and
 * sets. Null when that would lose something: exercises or sets were added, removed or moved since, or what changed
 * since is on an exercise or a set the change made or moved.
 */
export function undoKeeping(before: readonly DraftExercise[], after: readonly DraftExercise[], now: readonly DraftExercise[]): DraftExercise[] | null {
  const shape = (list: readonly DraftExercise[]) => list.map((each) => `${each.key}:${each.sets.length}`).join();
  if (shape(now) !== shape(after)) return null;
  const back = JSON.parse(JSON.stringify(before)) as DraftExercise[];
  for (const [n, mine] of now.entries()) {
    const was = after[n];
    const into = back.find((each) => each.key === mine.key);
    const own = changed(was, mine).filter((field) => field !== "sets");
    const sets = mine.sets.map((set, at) => changed(was.sets[at], set));
    if (!own.length && sets.every((fields) => !fields.length)) continue;
    if (!into) return null;
    for (const field of own) put(into, field, mine);
    const same = matchSets(into.sets, was.sets);
    for (const [at, fields] of sets.entries()) {
      if (!fields.length) continue;
      const to = same[at];
      if (to == null) return null;
      for (const field of fields) put(into.sets[to], field, mine.sets[at]);
    }
  }
  return back;
}

/**
 * For each set of `after`, the set of `before` it is (its index), or null for one the change made. Sets the change
 * left alone are matched in order, each to the earliest it can be; a set changed where it is (its type, its RIR) to
 * the one in its place; a set moved to the same set elsewhere.
 */
function matchSets(before: readonly DraftSet[], after: readonly DraftSet[]): (number | null)[] {
  const a = before.map(canon);
  const b = after.map(canon);
  const longest = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) longest[i][j] = a[i] === b[j] ? longest[i + 1][j + 1] + 1 : Math.max(longest[i + 1][j], longest[i][j + 1]);
  }
  const match: (number | null)[] = b.map(() => null);
  const used = new Set<number>();
  const pairs: [number, number][] = [[-1, -1]];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) {
      pairs.push([i, j]);
      match[j] = i;
      used.add(i++);
      j++;
    } else if (longest[i + 1][j] >= longest[i][j + 1]) i++;
    else j++;
  }
  pairs.push([a.length, b.length]);
  // Between two matched sets, as many on each side: changed where they are.
  for (let k = 1; k < pairs.length; k++) {
    const [i0, j0] = pairs[k - 1];
    const [i1, j1] = pairs[k];
    if (i1 - i0 !== j1 - j0) continue;
    for (let d = 1; i0 + d < i1; d++) {
      match[j0 + d] = i0 + d;
      used.add(i0 + d);
    }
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
