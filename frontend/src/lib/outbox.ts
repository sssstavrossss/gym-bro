import type { LogCreateBody, LogEntryResponse, LogPatchBody } from "../api";

/**
 * Log changes made while the server can't be reached, kept in order until they can be sent.
 * Pure: every call returns a new list. state/outbox.ts persists it and sends it.
 *
 * A new entry has no server id yet, so it goes by `local:<idempotency key>`. An edit folds into
 * its add or copy. Until the add first goes out, a delete drops it with everything queued for it. Once
 * sent, the server may have the entry even if no answer came back, so a delete queues behind the
 * add, and an edit marks the add `changed`. When the add is answered, later ops follow the
 * server id and a changed add, or a copy with edits, becomes an edit of the entry it made.
 */

export type QueueMark = "waiting" | "failed";

export interface QueuedRow {
  id: string;
  idempotencyKey: string;
  localDate: string;
  time: string;
  /** Set on rows the overlay adds or changes: not on the server yet, or refused by it. */
  queued?: QueueMark;
  /** The server's reason, on a refused add. */
  queuedNote?: string;
}

/**
 * `sent`: it went to the server at least once, so the server may have made the entry.
 * `changed`: edited since it was sent, so the server may hold older values.
 * `patch`: a copy's edits. The server copies the source's values, so they go once it has the copy.
 * `asShown`: a copy that may go after its source changed. Once the server has made it, it is set to
 * what its row shows (`backToShown`), its edits included, instead of sending `patch`.
 */
export type CreateOp<E> =
  | { kind: "add"; key: string; body: LogCreateBody; entry: E; failed?: string; sent?: true; changed?: true }
  | { kind: "copy"; key: string; sourceId: string; localDate: string; timeZone: string; entry: E; failed?: string; sent?: true; patch?: LogPatchBody; asShown?: true };

/** The values a row shows, as the server keeps them. */
export type Shown = Pick<LogEntryResponse, "source" | "name" | "amount" | "unit" | "grams" | "kcal" | "protein" | "fat" | "carbs" | "time">;

/**
 * The edit that sets an entry the server made (`made`) to what a row shows, in a form the server
 * takes: a quick add's numbers, otherwise the amount in its unit, or the weight in grams when the
 * units differ, even at the same weight, since the server keeps a count unit only while it is unchanged
 * and the row then reads grams. Null when they match.
 */
export function backToShown(shown: Shown, made: Shown): LogPatchBody | null {
  const edit: LogPatchBody = made.time === shown.time ? {} : { time: shown.time };
  const sameUnit = made.unit.toLowerCase() === shown.unit.toLowerCase();
  if (shown.source === "quick") {
    if (made.name !== shown.name) edit.name = shown.name;
    if (made.kcal !== shown.kcal) edit.kcal = shown.kcal;
    if (made.protein !== shown.protein) edit.protein = shown.protein;
    if (made.fat !== shown.fat) edit.fat = shown.fat;
    if (made.carbs !== shown.carbs) edit.carbs = shown.carbs;
  } else if (sameUnit) {
    if (made.amount !== shown.amount) Object.assign(edit, { amount: shown.amount, unit: shown.unit });
  } else if (shown.grams && made.grams) {
    Object.assign(edit, { amount: shown.grams, unit: "g" });
  }
  return Object.keys(edit).length ? edit : null;
}

export type ChangeOp<E> =
  | { kind: "patch"; id: string; body: LogPatchBody; entry: E }
  | { kind: "delete"; id: string; entry: E; sent?: true }
  | { kind: "restore"; id: string; entry: E };

export type OutboxOp<E> = CreateOp<E> | ChangeOp<E>;

const LOCAL = "local:";

export function localId(key: string): string {
  return `${LOCAL}${key}`;
}

export function isLocalId(id: string): boolean {
  return id.startsWith(LOCAL);
}

export function isCreate<E>(op: OutboxOp<E>): op is CreateOp<E> {
  return op.kind === "add" || op.kind === "copy";
}

/** The entry id an op is about: the local id for a create. */
export function opEntryId<E>(op: OutboxOp<E>): string {
  return isCreate(op) ? localId(op.key) : op.id;
}


function lastFor<E>(ops: readonly OutboxOp<E>[], id: string): number {
  for (let index = ops.length - 1; index >= 0; index -= 1) if (opEntryId(ops[index]) === id) return index;
  return -1;
}

/** Queues a create at `at` (the end by default), or in place of the create with its key. */
export function queueCreate<E>(ops: readonly OutboxOp<E>[], op: CreateOp<E>, at = ops.length): OutboxOp<E>[] {
  const index = ops.findIndex((row) => isCreate(row) && row.key === op.key);
  if (index < 0) return [...ops.slice(0, at), op, ...ops.slice(at)];
  return ops.map((row, place) => (place === index ? op : row));
}

/**
 * A copy made offline. A server entry is copied by the server. A copy of an unsent add is an add of
 * its own. A copy of a queued copy copies the same server entry with the same edits, queued right
 * behind that copy, so it copies the entry as that copy will find it, before any later edit, move or
 * delete of it. A refused copy waits for the user while what is behind it goes, so a copy of one
 * goes `asShown`, ahead of any queued delete of its source. A copy of an `asShown` copy is one too.
 * No op waits on another. Null when `sourceId` is local and has no create queued.
 */
export function queueCopy<E extends QueuedRow>(
  ops: readonly OutboxOp<E>[],
  sourceId: string,
  key: string,
  localDate: string,
  timeZone: string,
  entry: E,
  sent = false,
): OutboxOp<E>[] | null {
  const mark = sent ? { sent: true as const } : {};
  if (!isLocalId(sourceId)) return queueCreate(ops, { kind: "copy", key, sourceId, localDate, timeZone, entry, ...mark });
  const at = ops.findIndex((op) => isCreate(op) && localId(op.key) === sourceId);
  const origin = at < 0 ? null : ops[at];
  if (origin?.kind === "add") return queueCreate(ops, { kind: "add", key, body: { ...origin.body, idempotencyKey: key, localDate, timeZone }, entry, ...mark });
  if (origin?.kind !== "copy") return null;
  const edits = origin.patch ? { patch: origin.patch } : {};
  const copy: CreateOp<E> = { kind: "copy", key, sourceId: origin.sourceId, localDate, timeZone, entry, ...edits, ...mark };
  if (origin.failed !== undefined) return queueFound(ops, { ...copy, asShown: true });
  return queueCreate(ops, origin.asShown ? { ...copy, asShown: true } : copy, at + 1);
}

/** A copy that may go after its source changed (`asShown`): ahead of any queued delete of its source. */
function queueFound<E>(ops: readonly OutboxOp<E>[], copy: CreateOp<E> & { kind: "copy" }): OutboxOp<E>[] {
  const gone = ops.findIndex((row) => row.kind === "delete" && row.id === copy.sourceId);
  return queueCreate(ops, copy, gone < 0 ? ops.length : gone);
}

/** The fields of an add, as an edit of the entry it made. */
function createAsPatch(body: LogCreateBody): LogPatchBody {
  const where = { localDate: body.localDate, timeZone: body.timeZone, ...(body.time ? { time: body.time } : {}) };
  if (body.foodId) return { amount: body.amount, unit: body.unit, ...where };
  return { name: body.name, kcal: body.kcal, protein: body.protein, fat: body.fat, carbs: body.carbs, ...where };
}

/** True when the server may have this local entry: its add went out and wasn't refused. */
function mayBeOnServer<E>(ops: readonly OutboxOp<E>[], id: string): boolean {
  return ops.some((op) => isCreate(op) && localId(op.key) === id && op.sent === true && op.failed === undefined);
}

/**
 * An edit. On an add it changes the add itself, on a copy it rides with it. Otherwise it joins the
 * entry's earlier edit, unless a copy of the entry is queued since: that copy must find it as it was.
 */
export function queuePatch<E extends QueuedRow>(ops: readonly OutboxOp<E>[], id: string, body: LogPatchBody, entry: E): OutboxOp<E>[] {
  const index = lastFor(ops, id);
  const last = index >= 0 ? ops[index] : null;
  const copiedSince = ops.slice(index + 1).some((op) => op.kind === "copy" && op.sourceId === id);
  if (last?.kind === "add") {
    const changed = last.sent ? { changed: true as const } : {};
    return ops.map((row, at) => (at === index ? { ...last, ...changed, body: { ...last.body, ...body }, entry } : row));
  }
  if (last?.kind === "copy") {
    return ops.map((row, at) => (at === index ? { ...last, patch: { ...last.patch, ...body }, entry } : row));
  }
  if (last?.kind === "patch" && !copiedSince) {
    return ops.map((row, at) => (at === index ? { ...last, body: { ...last.body, ...body }, entry } : row));
  }
  return [...ops, { kind: "patch", id, body, entry }];
}

/**
 * A delete. An entry the server can't have just leaves the queue. `undo` is a local entry's ops as
 * they were, for queueRestore to put back if they have left the queue by then. `sent`: it already
 * went to the server, which may have deleted the entry.
 */
export function queueDelete<E extends QueuedRow>(ops: readonly OutboxOp<E>[], entry: E, sent = false): { ops: OutboxOp<E>[]; undo: OutboxOp<E>[] } {
  const undo = isLocalId(entry.id) ? ops.filter((op) => opEntryId(op) === entry.id) : [];
  if (isLocalId(entry.id) && !mayBeOnServer(ops, entry.id)) return { ops: ops.filter((op) => opEntryId(op) !== entry.id), undo };
  const mark = sent ? { sent: true as const } : {};
  return { ops: [...ops, { kind: "delete", id: entry.id, entry, ...mark }], undo };
}

/**
 * Undo of a delete: a delete that hasn't gone out is taken back, a server entry gets a restore (behind
 * a delete that went out, whose answer may be lost or still on its way), and a local entry gets its
 * ops back. Its source may have changed since, so a copy goes back `asShown`, ahead of any queued
 * delete of its source.
 */
export function queueRestore<E extends QueuedRow>(ops: readonly OutboxOp<E>[], entry: E, undo: readonly OutboxOp<E>[]): OutboxOp<E>[] {
  const index = lastFor(ops, entry.id);
  const last = index >= 0 ? ops[index] : null;
  if (last?.kind === "delete" && !last.sent) return ops.filter((_, at) => at !== index);
  if (!isLocalId(entry.id)) return [...ops, { kind: "restore", id: entry.id, entry }];
  return undo.reduce<OutboxOp<E>[]>((next, op) => (op.kind === "copy" ? queueFound(next, { ...op, asShown: true }) : [...next, op]), [...ops]);
}

/** The server gave a local entry its id: later ops follow it. */
export function rewriteId<E extends QueuedRow>(ops: readonly OutboxOp<E>[], from: string, to: string): OutboxOp<E>[] {
  return ops.map((op) => {
    if (!isCreate(op) && op.id === from) return { ...op, id: to, entry: { ...op.entry, id: to } };
    return op;
  });
}

/** Removes a create and everything queued for its entry. */
export function dropCreate<E>(ops: readonly OutboxOp<E>[], key: string): OutboxOp<E>[] {
  const id = localId(key);
  return ops.filter((op) => opEntryId(op) !== id);
}

/**
 * The server has made the entry (`made`): the create leaves the queue, or becomes an edit of the
 * entry when it is an add changed after it was sent, a copy with edits, or a copy `asShown` whose row
 * differs from what the server made. A copy set back by its weight reads grams from then on, so an
 * edit made before that edit goes is in a unit the server takes. Later ops follow the server id.
 */
export function answerCreate<E extends QueuedRow & Shown>(ops: readonly OutboxOp<E>[], key: string, made: { id: string } & Shown): OutboxOp<E>[] {
  const next = ops.flatMap((op): OutboxOp<E>[] => {
    if (!isCreate(op) || op.key !== key) return [op];
    const edit = op.kind === "add" ? (op.changed ? createAsPatch(op.body) : null) : op.asShown ? backToShown(op.entry, made) : op.patch;
    if (!edit) return [];
    const byWeight = op.kind === "copy" && op.asShown && edit.unit === "g" && op.entry.unit.toLowerCase() !== "g";
    const entry = byWeight ? { ...op.entry, amount: edit.amount ?? op.entry.amount, unit: "g" } : op.entry;
    return [{ kind: "patch", id: made.id, body: edit, entry: { ...entry, id: made.id } }];
  });
  return rewriteId(next, localId(key), made.id);
}

/**
 * Adds the server already has (an answer lost, or still on its way) are answered from a day's rows. Changes left
 * under a row's local id with no add before them (queued by an older version) take its server id.
 */
export function settle<E extends QueuedRow & Shown>(ops: readonly OutboxOp<E>[], rows: readonly (QueuedRow & Shown)[]): OutboxOp<E>[] {
  let next = [...ops];
  for (const row of rows) {
    if (next.some((op) => isCreate(op) && op.key === row.idempotencyKey)) next = answerCreate(next, row.idempotencyKey, row);
    else next = rewriteId(next, localId(row.idempotencyKey), row.id);
  }
  return next;
}

/**
 * The op is about to go out: from then on the server may have a create's entry, and Undo can't take a
 * delete back. It becomes a new object. Null when there is nothing to mark.
 */
export function markSent<E>(ops: readonly OutboxOp<E>[], op: OutboxOp<E>): OutboxOp<E>[] | null {
  if (op.kind === "patch" || op.kind === "restore" || op.sent) return null;
  return ops.map((row) => (row === op ? { ...op, sent: true } : row));
}

export function markFailed<E>(ops: readonly OutboxOp<E>[], key: string, reason: string): OutboxOp<E>[] {
  return ops.map((op) => (isCreate(op) && op.key === key ? { ...op, failed: reason } : op));
}

/** A refused add tries again as a quick add with the numbers it shows. */
export function asQuickAdd<E extends QueuedRow>(
  ops: readonly OutboxOp<E>[],
  key: string,
  values: { name: string; kcal: number; protein: number; fat: number; carbs: number; time?: string | null },
  entry: E,
): OutboxOp<E>[] {
  return ops.map((op) => {
    if (!isCreate(op) || op.key !== key) return op;
    const body: LogCreateBody = {
      idempotencyKey: key,
      localDate: op.kind === "add" ? op.body.localDate : op.localDate,
      timeZone: op.kind === "add" ? op.body.timeZone : op.timeZone,
      time: values.time ?? (op.kind === "add" ? op.body.time : entry.time),
      name: values.name,
      kcal: values.kcal,
      protein: values.protein,
      fat: values.fat,
      carbs: values.carbs,
    };
    return { kind: "add", key, body, entry };
  });
}

/** True while a refused add, or something waiting on it, holds the op back. */
export function isHeld<E>(op: OutboxOp<E>): boolean {
  return isCreate(op) ? op.failed !== undefined : isLocalId(op.id);
}

/** The next op that can go to the server, in the order they were made. */
export function nextToSend<E>(ops: readonly OutboxOp<E>[]): OutboxOp<E> | null {
  return ops.find((op) => !isHeld(op)) ?? null;
}

/**
 * The day as it will be once the queue is sent: the server's rows for `date` with queued adds,
 * edits and deletes applied, each touched row marked. Leftover local rows and marks are dropped first.
 */
export function overlay<E extends QueuedRow>(rows: readonly E[], date: string, ops: readonly OutboxOp<E>[]): E[] {
  // Marks come from the queue alone: a row it no longer touches shows as sent.
  let list = rows.filter((row) => !isLocalId(row.id)).map((row) => {
    if (!row.queued) return row;
    const { queued: _queued, queuedNote: _note, ...rest } = row;
    return rest as E;
  });
  const mark = (entry: E, failed?: string): E => (failed
    ? { ...entry, queued: "failed", queuedNote: failed }
    : { ...entry, queued: "waiting", queuedNote: undefined });
  for (const op of ops) {
    if (isCreate(op)) {
      if (op.entry.localDate !== date || list.some((row) => row.idempotencyKey === op.key)) continue;
      list.push(mark(op.entry, op.failed));
      continue;
    }
    const index = list.findIndex((row) => row.id === op.id);
    if (op.kind === "delete") {
      if (index >= 0) list = list.filter((_, at) => at !== index);
    } else if (op.entry.localDate !== date) {
      if (index >= 0) list = list.filter((_, at) => at !== index);
    } else if (index >= 0) {
      const failed = list[index].queued === "failed" ? list[index].queuedNote : undefined;
      list = list.map((row, at) => (at === index ? mark(op.entry, failed) : row));
    } else {
      list.push(mark(op.entry));
    }
  }
  return list;
}

export interface QueueSummary {
  /** Entries with something waiting to send. */
  waiting: number;
  /** Adds the server refused. */
  failed: number;
  /** Times of the waiting adds, earliest first, leaving out ones deleted since. */
  addedAt: string[];
}

export function summarize<E extends QueuedRow>(ops: readonly OutboxOp<E>[]): QueueSummary {
  const waiting = new Set<string>();
  const failed = new Set<string>();
  const addedAt: string[] = [];
  const deleted = new Set(ops.filter((op) => op.kind === "delete").map(opEntryId));
  for (const op of ops) {
    const id = opEntryId(op);
    if (isCreate(op) && op.failed) {
      failed.add(id);
      continue;
    }
    if (failed.has(id)) continue;
    waiting.add(id);
    if (isCreate(op) && !deleted.has(id)) addedAt.push(op.entry.time);
  }
  return { waiting: waiting.size, failed: failed.size, addedAt: addedAt.sort() };
}
