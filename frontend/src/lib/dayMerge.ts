/**
 * Day lists merged by revision. Every food log write on the server raises one counter per person and stamps the entry
 * with it, and a day list carries the counter it was read at. Of two things heard about an entry, the one with the
 * higher revision is newer, so lists and answers merge in any order, in any tab, to the same day.
 */

/** What the merge reads of an entry. */
export interface Revised {
  id: string;
  revision: number;
  deletedAt: string | null;
}

/**
 * A day as the phone last heard the server hold it. `revision` is the newest list merged in, which held every write
 * up to it: an entry the day doesn't hold was not on the day at that revision. Null: no list yet, only answers.
 * `entries` are live entries, and deleted ones newer than `revision`, which keep an older list from bringing them back.
 */
export interface KeptDay<R extends Revised> {
  localDate: string;
  revision: number | null;
  entries: R[];
}

/** What a day knows of an entry: its newest row, or that it was gone at the day's revision. */
function known<R extends Revised>(day: KeptDay<R>, rows: Map<string, R>, id: string): { revision: number; row: R | null } {
  const row = rows.get(id);
  return row ? { revision: row.revision, row } : { revision: day.revision ?? -Infinity, row: null };
}

/** Both days in one: per entry the newer of the two, and of two rows with one revision, b's. */
export function mergeDays<R extends Revised>(a: KeptDay<R>, b: KeptDay<R>): KeptDay<R> {
  const revision = a.revision === null ? b.revision : b.revision === null ? a.revision : Math.max(a.revision, b.revision);
  const rowsA = new Map(a.entries.map((row) => [row.id, row]));
  const rowsB = new Map(b.entries.map((row) => [row.id, row]));
  const entries: R[] = [];
  for (const id of new Set([...rowsA.keys(), ...rowsB.keys()])) {
    const fromA = known(a, rowsA, id);
    const fromB = known(b, rowsB, id);
    // A list holds every write up to its revision, so one that lacks a row of that same revision saw it gone.
    if (fromA.revision === fromB.revision && !(fromA.row && fromB.row)) continue;
    const newer = fromA.revision > fromB.revision ? fromA : fromB;
    if (!newer.row) continue;
    // A deleted entry a list has seen gone needs no row of its own.
    if (newer.row.deletedAt && revision !== null && newer.row.revision <= revision) continue;
    entries.push(newer.row);
  }
  return { localDate: b.localDate, revision, entries };
}

/** The day's entries that aren't deleted. */
export function liveEntries<R extends Revised>(day: KeptDay<R>): R[] {
  return day.entries.filter((row) => !row.deletedAt);
}

/** Whether the day heard that an entry it held at `revision` is no longer on it. */
export function goneSince<R extends Revised>(day: KeptDay<R>, id: string, revision: number): boolean {
  const heard = known(day, new Map(day.entries.map((row) => [row.id, row])), id);
  return heard.revision >= revision && !(heard.row && !heard.row.deletedAt);
}

/** The server holds no such entry at all (a data reset took it): the day forgets it. */
export function withoutEntry<R extends Revised>(day: KeptDay<R>, id: string): KeptDay<R> {
  return { ...day, entries: day.entries.filter((row) => row.id !== id) };
}
