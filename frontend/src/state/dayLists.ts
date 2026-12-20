import { listLogEntries, ServerUnreachable, type LogEntryResponse } from "../api";
import { recallAnswer, rememberAnswer } from "../offline/cache";

/**
 * A day's entries as the phone last heard the server hold them: the newest day list, then every answer since that
 * added, edited, deleted, restored or copied an entry of that day. A day load without a server gets it back, so it
 * is never older than the screen, also after a restart.
 */
export interface DayList {
  localDate: string;
  entries: LogEntryResponse[];
}

/**
 * A day list and how new it is on the clock below: the moment it was asked, or for a kept list read without a server,
 * the newest change or list it holds.
 */
export interface AskedList extends DayList {
  asOf: number;
}

/** Where api.ts cachedJson kept day lists, so lists kept before carry over. */
function keyOf(date: string): string {
  return `/api/log-entries?date=${encodeURIComponent(date)}`;
}

/** Kept lists are written in the order the answers came. A write that fails doesn't hold up the next. */
let writes: Promise<void> = Promise.resolve();
function write(job: () => Promise<void>): void {
  writes = writes.then(job).catch(() => undefined);
}

/** Per day, the moment of the latest change heard or the ask of the newest list taken. A list asked before is out of date. */
let clock = 0;
const newest = new Map<string, number>();

/**
 * The day's list from the server, kept for later. A list that comes back after a change of the day was answered, or
 * after a list asked later was taken, may miss what changed: it is asked again. Without a server, the kept list.
 */
export async function dayList(date: string): Promise<AskedList> {
  for (;;) {
    const asked = ++clock;
    let body: DayList;
    try {
      body = await listLogEntries(date);
    } catch (error) {
      if (!(error instanceof ServerUnreachable)) throw error;
      // Everything up to this moment is written before the read; a list kept or a change heard later makes it out of date.
      const asOf = newest.get(date) ?? 0;
      await writes;
      const kept = await recallAnswer<DayList>(keyOf(date));
      if (!kept) throw error;
      return { localDate: kept.localDate, entries: kept.entries, asOf };
    }
    if ((newest.get(date) ?? 0) > asked) continue;
    newest.set(date, asked);
    const list = { localDate: body.localDate, entries: body.entries };
    write(() => rememberAnswer(keyOf(date), list));
    return { ...list, asOf: asked };
  }
}

/** A change of the list's day was heard, or a newer list kept, since the list was asked or read: ask again before showing it. */
export function outdated(list: AskedList): boolean {
  return (newest.get(list.localDate) ?? 0) > list.asOf;
}

/** The server answered with these rows: an add, an edit, a restore, a copy, a recipe or group logged. */
export function heardRows(rows: readonly LogEntryResponse[]): void {
  for (const row of rows) {
    heard(row.localDate, (entries) => [...entries.filter((entry) => entry.id !== row.id), ...(row.deletedAt ? [] : [row])]);
  }
}

/** The server deleted the entry, or answered that it was gone. */
export function heardDeleted(id: string, date: string): void {
  heard(date, (entries) => entries.filter((entry) => entry.id !== id));
}

function heard(date: string, change: (entries: LogEntryResponse[]) => LogEntryResponse[]): void {
  newest.set(date, ++clock);
  write(async () => {
    const kept = await recallAnswer<DayList>(keyOf(date));
    if (kept) await rememberAnswer(keyOf(date), { localDate: kept.localDate, entries: change(kept.entries) });
  });
}
