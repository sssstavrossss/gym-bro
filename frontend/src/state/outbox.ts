import { reactive } from "vue";
import {
  addLogEntry,
  ApiError,
  copyLogEntries,
  deleteLogEntry,
  patchLogEntry,
  restoreLogEntry,
  type LogEntryResponse,
} from "../api";
import {
  answerCreate,
  dropCreate,
  isCreate,
  localId,
  markFailed,
  markSent,
  nextToSend,
  opEntryId,
  settle,
  type CreateOp,
  type OutboxOp,
  type QueuedRow,
  type Shown,
} from "../lib/outbox";
import { heardGone, heardRows } from "./dayLists";
import type { LogEntry } from "./log";

export type QueuedOp = OutboxOp<LogEntry>;

/**
 * Log changes waiting for the server, kept in localStorage per account so they survive the
 * app being closed. The rules live in lib/outbox.ts; this file keeps and sends the list.
 */
export const outbox = reactive({
  ops: [] as QueuedOp[],
  sending: false,
});

let account = "";

/**
 * Server ids by local id: what the queued adds got, and every keyed row a day load brought. Lets an undo of a delete
 * made before the id came back find the entry, and keeps an add the server already has from being queued again.
 */
const serverIds = new Map<string, string>();

function storageKey(): string {
  return `gymbro-outbox:${account}`;
}

function read(): QueuedOp[] {
  if (!account) return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey()) ?? "[]") as unknown;
    return Array.isArray(parsed) ? (parsed as QueuedOp[]) : [];
  } catch {
    return [];
  }
}

export function useOutboxAccount(id: string): void {
  account = id;
  outbox.ops = read();
  serverIds.clear();
}

export function setOps(ops: QueuedOp[]): void {
  outbox.ops = ops;
  if (!account) return;
  try {
    if (ops.length) localStorage.setItem(storageKey(), JSON.stringify(ops));
    else localStorage.removeItem(storageKey());
  } catch {
    // Storage is full or blocked: the queue still lives until the app closes.
  }
}

/** Another tab changed the queue. */
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (account && event.key === storageKey()) outbox.ops = read();
  });
}

export function serverIdOf(id: string): string {
  return serverIds.get(id) ?? id;
}

/** A day's rows came back: their server ids are kept, and adds the server already has (an answer lost, or still on its way) are answered. */
export function settleOps(rows: readonly (QueuedRow & Shown)[]): void {
  for (const row of rows) serverIds.set(localId(row.idempotencyKey), row.id);
  const answered = rows.filter((row) => outbox.ops.some((op) => opEntryId(op) === localId(row.idempotencyKey)));
  if (answered.length) setOps(settle(outbox.ops, answered));
}

export function hasSendable(): boolean {
  return nextToSend(outbox.ops) !== null;
}

/** 4xx the server means, as opposed to "not now" (sign-in, timeout, rate limit). */
function refused(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status >= 400 && error.status < 500 && ![401, 408, 429].includes(error.status);
}

export interface SendResult {
  /** Entries whose changes all reached the server in this pass. */
  sent: number;
  /** Changes the server refused and the queue dropped (an edit of an entry deleted elsewhere). */
  dropped: { name: string; message: string }[];
  /** Adds the server refused, kept as "couldn't send". */
  failed: number;
  /** The server stopped answering part way. */
  stopped: boolean;
  /** The server answered at least one request, so the shown days may be out of date. */
  answered: boolean;
}

export interface SendHooks {
  /** A queued add now has its server id (`serverIdOf`). Lets the rows, an open sheet and a selection follow it. */
  created(): void;
}

/**
 * Sends queued changes in order until the queue is empty, held, or the server stops answering.
 * Null when no pass ran: one was already running (it sends what was queued since), another tab
 * held the queue, or nothing could go.
 */
export async function sendQueued(hooks: SendHooks): Promise<SendResult | null> {
  if (outbox.sending || !hasSendable()) return null;
  outbox.sending = true;
  const result: SendResult = { sent: 0, dropped: [], failed: 0, stopped: false, answered: false };
  const touched = new Set<string>();
  let ran = false;
  try {
    const run = () => {
      ran = true;
      return sendAll(hooks, result, touched);
    };
    if (typeof navigator !== "undefined" && navigator.locks) {
      // Two tabs must not send the same queue at once.
      await navigator.locks.request("gymbro-outbox", { ifAvailable: true }, async (lock) => {
        if (lock) {
          outbox.ops = read();
          await run();
        }
      });
    } else {
      await run();
    }
  } finally {
    outbox.sending = false;
  }
  if (!ran) return null;
  const waiting = new Set(outbox.ops.map(opEntryId));
  result.sent = [...touched].filter((id) => !waiting.has(id)).length;
  return result;
}

async function sendAll(hooks: SendHooks, result: SendResult, touched: Set<string>): Promise<void> {
  for (let op = nextToSend(outbox.ops); op; op = nextToSend(outbox.ops)) {
    const marked = markSent(outbox.ops, op);
    if (marked) {
      // The marked op is a new object and goes next: sendOne takes it off the queue by identity.
      setOps(marked);
      continue;
    }
    try {
      const id = await sendOne(op, hooks);
      result.answered = true;
      if (id) touched.add(id);
    } catch (error) {
      if (!refused(error)) {
        result.stopped = true;
        return;
      }
      result.answered = true;
      if (isCreate(op) && outbox.ops.some((row) => row.kind === "delete" && row.id === localId(op.key))) {
        // Refused, so the server never made it: the delete queued behind it has nothing to delete.
        setOps(dropCreate(outbox.ops, op.key));
      } else if (isCreate(op)) {
        setOps(markFailed(outbox.ops, op.key, error.message));
        result.failed += 1;
      } else {
        setOps(outbox.ops.filter((row) => row !== op));
        result.dropped.push({ name: op.entry.name, message: error.message });
      }
    }
  }
}

/** Sends one op and takes it off the queue. Returns the id of the entry that reached the server, if one did. */
async function sendOne(op: QueuedOp, hooks: SendHooks): Promise<string | null> {
  switch (op.kind) {
    case "add":
      return finishCreate(op, await addLogEntry(op.body), hooks);
    case "copy": {
      const body = await copyLogEntries({ localDate: op.localDate, timeZone: op.timeZone, items: [{ id: op.sourceId, idempotencyKey: op.key }] });
      return finishCreate(op, body.entries[0] ?? null, hooks);
    }
    case "patch":
      heardRows([await patchLogEntry(op.id, op.body)]);
      break;
    case "delete":
      try {
        heardRows([await deleteLogEntry(op.id)]);
      } catch (error) {
        // Gone from the server for good (a data reset) is what the delete wanted.
        if (!(error instanceof ApiError && error.status === 404)) throw error;
        heardGone(op.id, op.entry.localDate);
      }
      break;
    case "restore":
      heardRows([await restoreLogEntry(op.id)]);
      break;
  }
  // Leave an op that changed while it was on its way (an edit merged into it): it goes again.
  setOps(outbox.ops.filter((row) => row !== op));
  return op.id;
}

function finishCreate(op: CreateOp<LogEntry>, row: LogEntryResponse | null, hooks: SendHooks): string | null {
  const local = localId(op.key);
  if (row) heardRows([row]);
  if (!row || row.deletedAt) {
    // The key was saved before and deleted since: there is nothing to bring back.
    setOps(dropCreate(outbox.ops, op.key));
    return null;
  }
  // No add left means a day load already found the entry and answered it.
  setOps(answerCreate(outbox.ops, op.key, row));
  serverIds.set(local, row.id);
  hooks.created();
  return row.id;
}
