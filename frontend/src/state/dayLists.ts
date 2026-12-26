import { shallowReactive } from "vue";
import { listLogEntries, ServerUnreachable, type LogEntryResponse, type RecentLog } from "../api";
import { recallAnswer, updateAnswer } from "../offline/cache";
import { goneSince, liveEntries, mergeDays, withoutEntry, type KeptDay } from "../lib/dayMerge";

/**
 * A day's entries as the phone last heard the server hold them: every day list and every answer that added, edited,
 * deleted, restored or copied an entry of that day, merged by revision (lib/dayMerge). A day load without a server
 * gets it back, also after a restart.
 */
type Day = KeptDay<LogEntryResponse>;

/** Where api.ts cachedJson kept day lists, so lists kept before carry over. */
function keyOf(date: string): string {
  return `/api/log-entries?date=${encodeURIComponent(date)}`;
}

/**
 * A day as the store holds it. Days kept before revisions were whole lists, older than any revision: -1, below the
 * 0 that entries written before revisions have on the server, so the next list wins every entry they hold or lack.
 */
function stored(day: Partial<Day> & { entries: LogEntryResponse[] }, date: string): Day {
  return {
    localDate: day.localDate ?? date,
    revision: day.revision === undefined ? -1 : day.revision,
    entries: day.entries.map((row) => ({ ...row, revision: row.revision ?? -1 })),
  };
}

/** This tab's days: all it heard, and what other tabs kept as of its last read or write of the store. */
const days = shallowReactive(new Map<string, Day>());

function take(heard: Day): Day {
  const held = days.get(heard.localDate);
  const day = held ? mergeDays(held, heard) : heard;
  days.set(day.localDate, day);
  return day;
}

/** Into this tab's day at once, and into the store's in one transaction, so two tabs never undo each other. */
function keep(heard: Day): void {
  take(heard);
  void updateAnswer<Day>(keyOf(heard.localDate), (old) => (old ? mergeDays(stored(old, heard.localDate), heard) : heard))
    .then((day) => { if (day) take(day); });
}

/** Merges the day's list from the server into the kept day, or without a server reads the kept day. Read the entries
 * with keptEntries when they show, so answers heard during later awaits are in them. */
export async function dayList(date: string): Promise<void> {
  try {
    const body = await listLogEntries(date);
    keep({ localDate: date, revision: body.revision, entries: body.entries });
  } catch (error) {
    if (!(error instanceof ServerUnreachable)) throw error;
    const old = await recallAnswer<Day>(keyOf(date));
    if (old) take(stored(old, date));
    // Only answers, no list: the day was never loaded here.
    if (days.get(date)?.revision == null) throw error;
  }
}

/** The live entries of a day a list was merged into, as heard up to now. Null for a day never listed here. */
export function keptEntries(date: string): LogEntryResponse[] | null {
  const day = days.get(date);
  return day && day.revision !== null ? liveEntries(day) : null;
}

/** The live entries, on any day, whose last change is after `revision`. */
export function entriesSince(revision: number): LogEntryResponse[] {
  return [...days.values()].flatMap(liveEntries).filter((row) => row.revision > revision);
}

/** Whether a log the server listed was heard to be deleted or moved to another day since. */
export function heardGoneSince(entry: RecentLog): boolean {
  const day = days.get(entry.localDate);
  return !!day && goneSince(day, entry.id, entry.revision);
}

/** The server answered with these rows: an add, an edit, a delete, a restore, a copy, a recipe or group logged. */
export function heardRows(rows: readonly LogEntryResponse[]): void {
  for (const row of rows) keep({ localDate: row.localDate, revision: null, entries: [row] });
}

/** The server holds no such entry (a data reset took it). */
export function heardGone(id: string, date: string): void {
  const day = days.get(date);
  if (day) days.set(date, withoutEntry(day, id));
  void updateAnswer<Day>(keyOf(date), (old) => (old ? withoutEntry(stored(old, date), id) : null));
}

/** Drops this tab's days, so the next load starts from the store. */
export function forgetKeptDays(): void {
  days.clear();
}
