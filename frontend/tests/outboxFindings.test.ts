import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";

// The ways the formal model of the offline outbox (formal/log-outbox) found to lose an entry,
// replayed on the real stores against a fake server. Each test asserts what the user expects.
// An open finding is `it.fails`, so it passes while the bug is there. Once a fix lands, its test
// fails here: turn it into a plain `it` and take the finding out of .claude/skills/log-outbox/SKILL.md.
// The plain `it`s are fixed findings and the timings their fix had to keep working.
// `it.fails` also passes on a broken setup, so after editing a replay, run it once as plain `it`:
// it must fail on an expect after its last step, never earlier.

type Row = {
  id: string;
  localDate: string;
  time: string;
  timeZone: string;
  name: string;
  amount: number;
  unit: string;
  grams: number | null;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  source: string;
  foodId: string | null;
  groupId: string | null;
  idempotencyKey: string | null;
  deletedAt: string | null;
  revision: number;
};

type Call = "add" | "copy" | "list" | "patch" | "delete" | "restore";

const fake = vi.hoisted(() => ({
  rows: new Map<string, Row>(),
  /** The person's revision count (LogRevision.cs): every write raises it and stamps the row. */
  revision: 0,
  /** The server can't be reached: every call fails before it does anything. */
  down: false,
  /** Runs after the server has done a call and before its answer reaches the phone. */
  after: null as null | ((call: Call) => Promise<void>),
}));

const api = vi.hoisted(() => ({
  addLogEntry: vi.fn(),
  copyLogEntries: vi.fn(),
  listLogEntries: vi.fn(),
  patchLogEntry: vi.fn(),
  deleteLogEntry: vi.fn(),
  restoreLogEntry: vi.fn(),
  listLogDays: vi.fn(),
  getTargets: vi.fn(),
  getDayStatus: vi.fn(),
}));

vi.mock("../src/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/api")>()),
  ...api,
}));

/** When set, the next read of a kept answer waits for this promise before it returns. */
const recall = vi.hoisted(() => ({ hold: null as null | Promise<void> }));

vi.mock("../src/offline/cache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/offline/cache")>();
  async function held<T>(path: string, hold: Promise<void>): Promise<T | null> {
    const kept = await actual.recallAnswer<T>(path);
    await hold;
    return kept;
  }
  return {
    ...actual,
    recallAnswer: <T>(path: string) => {
      const hold = recall.hold;
      recall.hold = null;
      return hold ? held<T>(path, hold) : actual.recallAnswer<T>(path);
    },
  };
});

const { ApiError, ServerUnreachable } = await import("../src/api");
const { addDays, todayIso } = await import("../src/lib/dates");
const { catchUp, copySelected, findEntry, forgetDays, loadDay, loadToday, log, moveSelected, rememberEntries, removeEntries, saveQuickAdd, sendQueue, undoMove, updateFoodAmount, updateQuickAdd, viewed } = await import("../src/state/log");
const { connection } = await import("../src/state/connection");
const { useFoodAmount } = await import("../src/lib/useFoodAmount");
const { outbox, setOps, useOutboxAccount } = await import("../src/state/outbox");
const { ui, clearToasts } = await import("../src/ui");
const { boot } = await import("../src/state/boot");
const { forgetAnswers } = await import("../src/offline/cache");

/** Day lists are kept per account (state/dayLists.ts), in a Map here since there is no IndexedDB. */
const ACCOUNT = "account-a";

const today = todayIso();

/** The backend's rules (LogEntryEndpoints.cs): a repeated key returns the row it made, even a deleted one. */
function serve() {
  const reach = () => {
    if (!fake.down) return;
    connection.offline = true;
    throw new ServerUnreachable();
  };
  // The answer is what the server held when it did the call, whatever happens while it is on its way.
  const answer = async <T>(call: Call, value: T): Promise<T> => {
    const sent = structuredClone(value);
    await fake.after?.(call);
    return sent;
  };
  const live = (id: string) => {
    const found = fake.rows.get(id);
    if (!found || found.deletedAt) throw new ApiError("Not found.", 404);
    return found;
  };
  api.addLogEntry.mockImplementation(async (body: { idempotencyKey: string } & Partial<Row>) => {
    reach();
    const id = `id-${body.idempotencyKey}`;
    if (!fake.rows.has(id)) {
      fake.rows.set(id, written({ ...seedRow(body.idempotencyKey), ...body, id, deletedAt: null } as Row));
    }
    return answer("add", fake.rows.get(id)!);
  });
  api.copyLogEntries.mockImplementation(async (body: { localDate: string; items: { id: string; idempotencyKey: string }[] }) => {
    reach();
    const fresh = body.items.filter((item) => !fake.rows.has(`id-${item.idempotencyKey}`));
    if (fresh.some((item) => !fake.rows.has(item.id))) throw new ApiError("Not found.", 404);
    const entries = body.items.map((item) => {
      const id = `id-${item.idempotencyKey}`;
      if (!fake.rows.has(id)) fake.rows.set(id, written({ ...fake.rows.get(item.id)!, id, idempotencyKey: item.idempotencyKey, localDate: body.localDate, deletedAt: null }));
      return fake.rows.get(id)!;
    });
    return answer("copy", { localDate: body.localDate, entries });
  });
  api.listLogEntries.mockImplementation(async (date: string) => {
    reach();
    const entries = [...fake.rows.values()].filter((row) => !row.deletedAt && row.localDate === date);
    return answer("list", { localDate: date, revision: fake.revision, entries });
  });
  api.patchLogEntry.mockImplementation(async (id: string, body: Partial<Row>) => {
    reach();
    return answer("patch", written(Object.assign(live(id), body)));
  });
  api.deleteLogEntry.mockImplementation(async (id: string) => {
    reach();
    const found = fake.rows.get(id);
    if (!found) throw new ApiError("Not found.", 404);
    // An entry deleted before is answered as it is.
    if (!found.deletedAt) written(Object.assign(found, { deletedAt: "2026-12-19T09:00:00Z" }));
    return answer("delete", found);
  });
  api.restoreLogEntry.mockImplementation(async (id: string) => {
    reach();
    const found = fake.rows.get(id);
    if (!found) throw new ApiError("Not found.", 404);
    if (found.deletedAt) written(Object.assign(found, { deletedAt: null }));
    return answer("restore", found);
  });
  // The rest of what opening a day (loadDay) asks for.
  api.listLogDays.mockImplementation(async (from: string, to: string) => {
    reach();
    return { from, to, setupDate: "2020-01-01", today, loggedDates: [] };
  });
  api.getTargets.mockImplementation(async (date: string) => {
    reach();
    return { date, targets: null, firstTargetDate: null };
  });
  api.getDayStatus.mockImplementation(async (date: string) => {
    reach();
    return { localDate: date, complete: false, fasting: false };
  });
}

/** A write on the server: the row takes the next revision. */
function written(row: Row): Row {
  row.revision = ++fake.revision;
  return row;
}

/** An entry the server holds, written now (on another device, or before the test): it takes the next revision. */
function seedRow(key: string): Row {
  return {
    id: `id-${key}`,
    localDate: today,
    time: "08:00",
    timeZone: "UTC",
    name: "Fictional shake",
    amount: 1,
    unit: "",
    grams: null,
    kcal: 80,
    protein: 4,
    fat: 2,
    carbs: 10,
    source: "quick",
    foodId: null,
    groupId: null,
    idempotencyKey: key,
    deletedAt: null,
    revision: ++fake.revision,
  };
}

function input(key: string) {
  return { idempotencyKey: key, localDate: today, time: "08:00", timeZone: "UTC", name: "Fictional shake", kcal: 80, protein: 4, fat: 2, carbs: 10 };
}

function quick(kcal: number) {
  return { name: "Fictional shake", kcal, protein: 4, fat: 2, carbs: 10, time: null };
}

/** Whether the server will show the entry made under this key. */
function onServer(key: string): boolean {
  const found = fake.rows.get(`id-${key}`);
  return !!found && !found.deletedAt;
}

/** The server does the next `call`, then can't be reached until backOnline(): its answer is lost. */
function loseNext(call: Call) {
  fake.after = async (made) => {
    if (made !== call) return;
    fake.after = null;
    fake.down = true;
    connection.offline = true;
    throw new ServerUnreachable();
  };
}

/** The server does the next `call` and answers, then can't be reached: what goes after it waits. */
function downAfter(call: Call) {
  fake.after = async (made) => {
    if (made !== call) return;
    fake.after = null;
    fake.down = true;
  };
}

/** The server does the next `call`, a day load lands, then the call's answer is lost. */
function loadThenLoseNext(call: Call) {
  fake.after = async (made) => {
    if (made !== call) return;
    fake.after = null;
    await loadToday();
    fake.down = true;
    connection.offline = true;
    throw new ServerUnreachable();
  };
}

function backOnline() {
  fake.down = false;
  connection.offline = false;
}

/** The answer to the next `call` waits until the returned function runs. */
function holdNext(call: Call): () => void {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  fake.after = async (made) => {
    if (made !== call) return;
    fake.after = null;
    await held;
  };
  return release;
}

/** From now on, `hold(call, n)` keeps the answer to the nth `call` back until the function it returns runs. */
function gates(): (call: Call, nth: number) => () => void {
  const seen: Partial<Record<Call, number>> = {};
  const held = new Map<string, Promise<void>>();
  fake.after = async (made) => {
    seen[made] = (seen[made] ?? 0) + 1;
    await held.get(`${made}#${seen[made]}`);
  };
  return (call, nth) => {
    let release = () => {};
    held.set(`${call}#${nth}`, new Promise<void>((resolve) => { release = resolve; }));
    return release;
  };
}

/** The next add waits until the returned function runs, then is refused (a food deleted since). */
function refuseNextAdd(): () => void {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  api.addLogEntry.mockImplementationOnce(async () => {
    await held;
    throw new ApiError("Food not found.", 400);
  });
  return release;
}

/** Lets sends that sendSoon started finish. */
async function settled() {
  for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Taps Undo on the "Deleted …" toast (toasts queue, so a "sent" one can be behind it). */
function tapUndo() {
  const action = [...ui.toasts].reverse().find((item) => item.text.startsWith("Deleted"))?.action;
  if (!action) throw new Error("No Undo toast.");
  action.run();
}

/** The keys of the entries on screen, sorted. */
function keys(): (string | null)[] {
  return log.entries.map((entry) => entry.idempotencyKey).sort();
}

/** The keys of the entries on the open day (the day pager), sorted. */
function viewedKeys(): (string | null)[] {
  return viewed.entries.map((entry) => entry.idempotencyKey).sort();
}

function shown(key: string) {
  const found = log.entries.find((entry) => entry.idempotencyKey === key);
  if (!found) throw new Error(`${key} isn't on screen.`);
  return found;
}

beforeAll(() => {
  vi.stubGlobal("window", { setTimeout, clearTimeout });
});

beforeEach(() => {
  fake.rows.clear();
  fake.revision = 0;
  boot.accountId = ACCOUNT;
  fake.down = false;
  fake.after = null;
  recall.hold = null;
  serve();
  log.date = today;
});

afterEach(async () => {
  await settled(); // prefetches still on their way land before the days are dropped
  forgetDays();
  await forgetAnswers(ACCOUNT);
  boot.accountId = "";
  useOutboxAccount("");
  setOps([]);
  log.entries = [];
  log.date = "";
  viewed.date = "";
  viewed.today = "";
  viewed.entries = [];
  ui.editEntryId = null;
  ui.selected = [];
  ui.groupEntryIds = [];
  connection.offline = false;
  clearToasts();
  vi.clearAllMocks();
});

it("undo-of-sent-delete: Undo after a delete whose answer was lost brings the entry back", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  await removeEntries([shown("egg")]);
  connection.offline = false;
  loseNext("delete");
  await sendQueue();
  tapUndo();
  backOnline();
  await sendQueue();
  await settled();

  expect(onServer("egg")).toBe(true);
  expect(keys()).toEqual(["egg"]);
  expect(outbox.ops).toEqual([]);
});

it("undo-of-sent-delete: Undo of a delete made online whose answer was lost brings the entry back", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  loseNext("delete");
  await removeEntries([shown("egg")]);
  tapUndo();
  backOnline();
  await sendQueue();
  await settled();

  expect(onServer("egg")).toBe(true);
  expect(keys()).toEqual(["egg"]);
  expect(outbox.ops).toEqual([]);
});

it("undo-of-sent-delete: Undo while the delete is on its way brings the entry back", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  await removeEntries([shown("egg")]);
  connection.offline = false;
  const release = holdNext("delete");
  const sending = sendQueue();
  await vi.waitFor(() => expect(api.deleteLogEntry).toHaveBeenCalled());
  tapUndo();
  release();
  await sending;
  await settled();

  expect(onServer("egg")).toBe(true);
  expect(keys()).toEqual(["egg"]);
  expect(outbox.ops).toEqual([]);
  expect(api.deleteLogEntry).toHaveBeenCalledTimes(1);
  expect(api.restoreLogEntry).toHaveBeenCalledTimes(1);
});

it("undo-of-sent-delete: after Undo of a delete whose answer was lost, the row reads waiting until the restore goes", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  loseNext("delete");
  await removeEntries([shown("egg")]);
  tapUndo();
  await settled();
  expect(outbox.ops.map((op) => op.kind)).toEqual(["delete", "restore"]);
  expect(shown("egg").queued).toBe("waiting");
  backOnline();
  await sendQueue();
  await settled();

  expect(shown("egg").queued).toBeUndefined();
  expect(outbox.ops).toEqual([]);
});

it("undo-of-sent-delete: after Undo, offline, of a queued delete the server already did, the row reads waiting", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  await removeEntries([shown("egg")]);
  backOnline();
  downAfter("delete");
  await sendQueue();
  await settled();
  expect(onServer("egg")).toBe(false);
  connection.offline = true;
  tapUndo();
  await settled();

  expect(outbox.ops.map((op) => op.kind)).toEqual(["restore"]);
  expect(shown("egg").queued).toBe("waiting");
});

it("undo-after-delete-during-add: Undo after deleting an entry while its add was on its way brings it back", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  const release = holdNext("add");
  const sending = sendQueue();
  await vi.waitFor(() => expect(api.addLogEntry).toHaveBeenCalled());
  await removeEntries([shown("shake")]);
  release();
  await sending;
  tapUndo();
  await settled();

  expect(onServer("shake")).toBe(true);
});

it("lost-add-answer: deleting an entry whose add reached the server but whose answer was lost deletes it there", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  loseNext("add");
  await sendQueue();
  await removeEntries([shown("shake")]);
  backOnline();
  await sendQueue();
  await settled();

  expect(onServer("shake")).toBe(false);
});

it("load-during-add: a day load that lands while an add's answer is on its way keeps the entry", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  const release = holdNext("add");
  const sending = sendQueue();
  await vi.waitFor(() => expect(api.addLogEntry).toHaveBeenCalled());
  await loadToday();
  release();
  await sending;
  await settled();

  expect(onServer("shake")).toBe(true);
});

it("undo-after-delete-during-add: Undo before the add's answer arrives keeps the entry", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  const release = holdNext("add");
  const sending = sendQueue();
  await vi.waitFor(() => expect(api.addLogEntry).toHaveBeenCalled());
  await removeEntries([shown("shake")]);
  tapUndo();
  release();
  await sending;
  await settled();

  expect(onServer("shake")).toBe(true);
  expect(outbox.ops).toEqual([]);
});

it("deleting an entry while its add is on its way deletes it on the server", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  const release = holdNext("add");
  const sending = sendQueue();
  await vi.waitFor(() => expect(api.addLogEntry).toHaveBeenCalled());
  await removeEntries([shown("shake")]);
  release();
  await sending;
  await settled();

  expect(onServer("shake")).toBe(false);
  expect(outbox.ops).toEqual([]);
});

it("editing an entry while its add is on its way saves the edit", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  const release = holdNext("add");
  const sending = sendQueue();
  await vi.waitFor(() => expect(api.addLogEntry).toHaveBeenCalled());
  await updateQuickAdd(shown("shake").id, quick(120));
  release();
  await sending;
  await settled();

  expect(fake.rows.get("id-shake")?.kcal).toBe(120);
  expect(outbox.ops).toEqual([]);
});

it("lost-add-answer: editing an entry whose add reached the server but whose answer was lost saves the edit there", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  loseNext("add");
  await sendQueue();
  await updateQuickAdd(shown("shake").id, quick(120));
  backOnline();
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-shake")?.kcal).toBe(120);
  expect(outbox.ops).toEqual([]);
});

it("load-during-add: an entry deleted while its add was unanswered stays deleted after a day load", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  loseNext("add");
  await sendQueue();
  await removeEntries([shown("shake")]);
  backOnline();
  await loadToday();
  expect(log.entries).toEqual([]);
  await sendQueue();
  await settled();

  expect(onServer("shake")).toBe(false);
  expect(outbox.ops).toEqual([]);
});

it("an entry deleted while its add was unanswered leaves nothing behind when the resend is refused", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  fake.down = true;
  connection.offline = false;
  await sendQueue();
  await removeEntries([shown("shake")]);
  api.addLogEntry.mockRejectedValueOnce(new ApiError("Food not found.", 400));
  backOnline();
  await sendQueue();
  await settled();

  expect(outbox.ops).toEqual([]);
  expect(log.entries).toEqual([]);
});

it("Undo after that refused resend shows the entry as couldn't send", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  fake.down = true;
  connection.offline = false;
  await sendQueue();
  await removeEntries([shown("shake")]);
  api.addLogEntry.mockRejectedValue(new ApiError("Food not found.", 400));
  backOnline();
  await sendQueue();
  expect(log.entries).toEqual([]);
  tapUndo();
  await settled();

  expect(shown("shake").queued).toBe("failed");
  expect(outbox.ops.map((op) => op.kind)).toEqual(["add"]);
});

it("a copy of an entry edited while its add was unanswered carries the edit", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  loseNext("add");
  await sendQueue();
  await updateQuickAdd(shown("shake").id, quick(120));
  await copySelected([shown("shake")], today, { [shown("shake").id]: "copy" });
  backOnline();
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-shake")?.kcal).toBe(120);
  expect(fake.rows.get("id-copy")?.kcal).toBe(120);
  expect(outbox.ops).toEqual([]);
});

it("a copy of an entry edited while its add is on its way carries the edit", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  const release = holdNext("add");
  const sending = sendQueue();
  await vi.waitFor(() => expect(api.addLogEntry).toHaveBeenCalled());
  await updateQuickAdd(shown("shake").id, quick(120));
  await copySelected([shown("shake")], today, { [shown("shake").id]: "copy" });
  release();
  await sending;
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-shake")?.kcal).toBe(120);
  expect(fake.rows.get("id-copy")?.kcal).toBe(120);
  expect(outbox.ops).toEqual([]);
});

it("Move to of an entry edited while its add was unanswered lands the edit on the new day", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  loseNext("add");
  await sendQueue();
  await updateQuickAdd(shown("shake").id, quick(120));
  expect((await moveSelected([shown("shake")], addDays(today, 1), { [shown("shake").id]: "moved" })).ok).toBe(true);
  backOnline();
  await sendQueue();
  await settled();

  expect(onServer("shake")).toBe(false);
  expect(onServer("moved")).toBe(true);
  expect(fake.rows.get("id-moved")?.kcal).toBe(120);
  expect(outbox.ops).toEqual([]);
});

it("Save on a refused add edited while it was on its way sends the numbers saved last", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  const refuse = refuseNextAdd();
  const sending = sendQueue();
  await vi.waitFor(() => expect(api.addLogEntry).toHaveBeenCalled());
  await updateQuickAdd(shown("shake").id, quick(120));
  refuse();
  await sending;
  await settled();
  expect(shown("shake").queued).toBe("failed");
  await updateQuickAdd(shown("shake").id, quick(150));
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-shake")?.kcal).toBe(150);
  expect(outbox.ops).toEqual([]);
});

it("lost-add-answer: an entry added online whose answer was lost, then deleted, stays deleted", async () => {
  loseNext("add");
  expect(await saveQuickAdd(input("shake"))).toMatchObject({ ok: true, queued: true });
  await removeEntries([shown("shake")]);
  backOnline();
  await sendQueue();
  await loadToday();
  await settled();

  expect(onServer("shake")).toBe(false);
  expect(log.entries).toEqual([]);
});

it("lost-add-answer: an entry added online whose answer was lost, then edited, saves the edit", async () => {
  loseNext("add");
  await saveQuickAdd(input("shake"));
  await updateQuickAdd(shown("shake").id, quick(120));
  backOnline();
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-shake")?.kcal).toBe(120);
});

it("lost-add-answer: a copy made online whose answer was lost, then deleted, stays deleted", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  loseNext("copy");
  expect((await copySelected([shown("egg")], today, { "id-egg": "copy" })).ok).toBe(true);
  await removeEntries([shown("copy")]);
  backOnline();
  await sendQueue();
  await loadToday();
  await settled();

  expect(onServer("copy")).toBe(false);
  expect(keys()).toEqual(["egg"]);
});

it("lost-add-answer: Undo of a Move to made online whose answer was lost leaves one entry, on its day", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  loseNext("copy");
  const moved = await moveSelected([shown("egg")], addDays(today, 1), { "id-egg": "moved" });
  if (!moved.ok) throw new Error(moved.message);
  await undoMove(moved.move);
  backOnline();
  await sendQueue();
  await settled();

  expect(onServer("egg")).toBe(true);
  expect(onServer("moved")).toBe(false);
});

it("lost-add-answer: a day load during an add made online whose answer was lost shows the entry once", async () => {
  await loadToday();
  loadThenLoseNext("add");
  expect(await saveQuickAdd(input("shake"))).toMatchObject({ ok: true, entry: { id: "id-shake" } });

  expect(log.entries.map((entry) => entry.id)).toEqual(["id-shake"]);
  expect(outbox.ops).toEqual([]);
});

it("lost-add-answer: deleting that entry deletes it on the server", async () => {
  await loadToday();
  loadThenLoseNext("add");
  await saveQuickAdd(input("shake"));
  await removeEntries([shown("shake")]);
  backOnline();
  await sendQueue();
  await loadToday();
  await settled();

  expect(onServer("shake")).toBe(false);
  expect(log.entries).toEqual([]);
});

it("lost-add-answer: a day load during a copy made online whose answer was lost shows the copy once", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  loadThenLoseNext("copy");
  const copied = await copySelected([shown("egg")], today, { "id-egg": "copy" });
  expect(copied).toMatchObject({ ok: true, copies: [{ id: "id-copy" }] });

  expect(log.entries.map((entry) => entry.id).sort()).toEqual(["id-copy", "id-egg"]);
  expect(outbox.ops).toEqual([]);
});

it("a retry that can't reach the server keeps an entry added online on the day", async () => {
  await loadToday();
  await saveQuickAdd(input("toast"));
  fake.down = true;
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  await sendQueue();
  await settled();

  expect(keys()).toEqual(["shake", "toast"]);
});

it("a retry that can't reach the server keeps an entry deleted online off the day", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  await removeEntries([shown("egg")]);
  fake.down = true;
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  await sendQueue();
  await settled();

  expect(keys()).toEqual(["shake"]);
});

it("a retry the server answers with an error still brings the day up to date", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  fake.down = true;
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  fake.rows.set("id-toast", seedRow("toast")); // logged on another device meanwhile
  backOnline();
  api.addLogEntry.mockRejectedValueOnce(new ApiError("Request failed (500).", 500));
  await catchUp();
  await settled();

  expect(keys()).toEqual(["egg", "shake", "toast"]);
});

it("a retry the server answers with an error still takes an entry deleted elsewhere off the day", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  fake.rows.set("id-toast", seedRow("toast"));
  await loadToday();
  fake.down = true;
  connection.offline = true;
  await removeEntries([shown("egg")]);
  written(Object.assign(fake.rows.get("id-toast")!, { deletedAt: "2026-12-19T09:00:00Z" })); // deleted on another device meanwhile
  backOnline();
  api.deleteLogEntry.mockRejectedValueOnce(new ApiError("Request failed (500).", 500));
  await catchUp();
  await settled();

  expect(keys()).toEqual([]);
});

/**
 * The server does the next `call`. Then a load of today is asked, and the day pager moves on to
 * tomorrow before it lands, so that load is dropped. Then the call's answer is lost.
 */
function droppedLoadThenLose(call: Call) {
  const listsBefore = api.listLogEntries.mock.calls.length;
  const release = slowNextList(async (made) => {
    if (made !== call) return;
    const dropped = loadDay(today);
    await vi.waitFor(() => expect(api.listLogEntries).toHaveBeenCalledTimes(listsBefore + 1));
    await loadDay(addDays(today, 1));
    release();
    await dropped;
    fake.down = true;
    connection.offline = true;
    throw new ServerUnreachable();
  });
}

it("lost-add-answer: an add made online whose answer was lost shows on Today when a dropped day load saw it", async () => {
  await loadDay(today);
  await loadToday();
  droppedLoadThenLose("add");
  await saveQuickAdd(input("shake"));

  expect(keys()).toEqual(["shake"]);
});

it("lost-add-answer: a copy made online whose answer was lost shows on Today when a dropped day load saw it", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadDay(today);
  await loadToday();
  droppedLoadThenLose("copy");
  await copySelected([shown("egg")], today, { "id-egg": "copy" });

  expect(keys()).toEqual(["copy", "egg"]);
});

it("lost-add-answer: deleting a queued add whose answer was lost after a dropped day load saw it deletes it on the server", async () => {
  await loadDay(today);
  await loadToday();
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  droppedLoadThenLose("add");
  await sendQueue();
  fake.after = null;
  await removeEntries([shown("shake")]); // still offline
  backOnline();
  await catchUp();
  await settled();

  expect(onServer("shake")).toBe(false);
  expect(keys()).toEqual([]);
});

/** Swipes the day pager to `date`, which a prefetch put in the cache. Its fresh list waits until the returned function runs. */
function swipeToCached(date: string): () => Promise<void> {
  const release = holdNext("list");
  const opening = loadDay(date);
  return async () => {
    release();
    await opening;
  };
}

/** A queued add of the shake goes out, and the server's answer waits until the returned function runs. */
async function sendShakeHeld(): Promise<() => Promise<void>> {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  const release = holdNext("add");
  const sending = sendQueue();
  await vi.waitFor(() => expect(api.addLogEntry).toHaveBeenCalled());
  return async () => {
    release();
    await sending;
    await settled();
  };
}

it("an entry deleted while its add was on its way stays off a day shown from the cache", async () => {
  await loadToday();
  const answer = await sendShakeHeld();
  await removeEntries([shown("shake")]);
  await loadDay(addDays(today, -1)); // prefetches today
  await settled();
  const land = swipeToCached(today);
  const onSwipe = { open: viewedKeys(), today: keys() };
  await land();
  await answer();

  expect(onSwipe).toEqual({ open: [], today: [] });
});

it("an entry edited while its add was on its way shows the edit on a day shown from the cache", async () => {
  await loadToday();
  const answer = await sendShakeHeld();
  await updateQuickAdd(shown("shake").id, quick(120));
  await loadDay(addDays(today, -1));
  await settled();
  const land = swipeToCached(today);
  const onSwipe = { open: viewed.entries.map((entry) => entry.kcal), today: log.entries.map((entry) => entry.kcal) };
  await land();
  await answer();

  expect(onSwipe).toEqual({ open: [120], today: [120] });
});

it("Undo of that delete shows the entry once on a day shown from the cache", async () => {
  await loadToday();
  const answer = await sendShakeHeld();
  await removeEntries([shown("shake")]);
  await loadDay(addDays(today, -1));
  await settled();
  const land = swipeToCached(today);
  tapUndo();
  await settled();
  const afterUndo = { open: viewedKeys(), today: keys() };
  await land();
  await answer();

  expect(afterUndo).toEqual({ open: ["shake"], today: ["shake"] });
});

it("an undone Move to stays off its target day shown from the cache", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  const target = addDays(today, 2);
  await loadToday();
  connection.offline = true;
  const moved = await moveSelected([shown("egg")], target, { "id-egg": "moved" });
  if (!moved.ok) throw new Error(moved.message);
  connection.offline = false;
  const release = holdNext("copy");
  const sending = sendQueue();
  await vi.waitFor(() => expect(api.copyLogEntries).toHaveBeenCalled());
  await undoMove(moved.move); // the toast's Undo, while the copy is on its way
  await settled();
  await loadDay(addDays(today, 1)); // prefetches the target day
  await settled();
  const land = swipeToCached(target);
  const onSwipe = viewedKeys();
  await land();
  release();
  await sending;
  await settled();

  expect(onSwipe).toEqual([]);
});

it("a queued add stays queued when its day shows again from the cache", async () => {
  await loadDay(today);
  await loadToday();
  connection.offline = true;
  fake.down = true;
  await saveQuickAdd(input("shake")); // the open day is kept with the shake under its local id
  await loadDay(addDays(today, 1));
  await loadDay(today);
  backOnline();
  await catchUp();
  await settled();

  expect(onServer("shake")).toBe(true);
  expect(keys()).toEqual(["shake"]);
});

it("a change made while the queue is sending doesn't bring back an entry the queue just deleted", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  fake.rows.set("id-toast", seedRow("toast"));
  fake.rows.set("id-jam", seedRow("jam"));
  await loadToday();
  connection.offline = true;
  await updateQuickAdd(shown("toast").id, quick(120));
  await removeEntries([shown("egg")]);
  await updateQuickAdd(shown("jam").id, quick(130));
  connection.offline = false;
  const hold = gates();
  const firstEdit = hold("patch", 1);
  const dayList = hold("list", 1);
  const lastEdit = hold("patch", 2);
  const sending = sendQueue();
  await vi.waitFor(() => expect(api.patchLogEntry).toHaveBeenCalledTimes(1));
  await saveQuickAdd(input("shake")); // queued behind the pass, and sendSoon calls sendQueue
  firstEdit();
  await vi.waitFor(() => expect(api.patchLogEntry).toHaveBeenCalledTimes(2)); // egg's delete went and was answered
  dayList();
  await settled();
  const shownMidPass = keys();
  lastEdit();
  await sending;
  await settled();

  expect(shownMidPass).not.toContain("egg");
});

it("kept-list (#390): an entry added online stays on the day when today loads offline", async () => {
  await loadToday();
  await saveQuickAdd(input("toast"));
  fake.down = true;
  await loadToday();

  expect(keys()).toEqual(["toast"]);
});

/** Back online, the queue sends; the server answers what was queued, then can't be reached before the day reloads. */
async function sendThenDrop(call: Call) {
  backOnline();
  downAfter(call);
  await sendQueue();
  await settled();
  expect(outbox.ops).toEqual([]);
}

const onlineChanges = [
  ["an edit", () => updateQuickAdd("id-egg", quick(120)), () => expect(shown("egg").kcal).toBe(120)],
  ["a delete", () => removeEntries([shown("egg")]), () => expect(keys()).toEqual([])],
  ["an Undo of a delete", async () => {
    await removeEntries([shown("egg")]);
    tapUndo();
    await settled();
  }, () => expect(keys()).toEqual(["egg"])],
  ["a copy", () => copySelected([shown("egg")], today, { "id-egg": "c1" }), () => expect(keys()).toEqual(["c1", "egg"])],
  ["a group logged again", async () => rememberEntries([{ ...seedRow("bowl"), idempotencyKey: "bowl", loggedAt: `${today}T08:00:00Z`, saturatedFat: null, sugars: null, fiber: null, salt: null }]), () => expect(keys()).toEqual(["bowl", "egg"])],
] as const;

for (const [what, change, check] of onlineChanges) {
  it(`kept-list (#390): ${what} made online stays when today loads offline`, async () => {
    fake.rows.set("id-egg", seedRow("egg"));
    await loadToday();
    await change();
    fake.down = true;
    await loadToday();

    check();
  });
}

it("kept-list (#390): an add sent from the queue stays on the day when today loads offline", async () => {
  await loadToday();
  connection.offline = true;
  await saveQuickAdd(input("toast"));
  await sendThenDrop("add");
  await loadToday();

  expect(keys()).toEqual(["toast"]);
});

it("kept-list (#390): an edit sent from the queue stays when today loads offline", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  await updateQuickAdd(shown("egg").id, quick(120));
  await sendThenDrop("patch");
  await loadToday();

  expect(shown("egg").kcal).toBe(120);
});

it("kept-list (#390): a delete sent from the queue stays when today loads offline", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  await removeEntries([shown("egg")]);
  await sendThenDrop("delete");
  await loadToday();

  expect(keys()).toEqual([]);
});

it("kept-list (#390): an Undo sent from the queue brings the entry back when today loads offline", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  await removeEntries([shown("egg")]);
  connection.offline = true;
  tapUndo();
  await settled();
  await sendThenDrop("restore");
  await loadToday();

  expect(keys()).toEqual(["egg"]);
});

it("copy-edit (#382): a copy of an edited queued copy carries the edit", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  await copySelected([shown("egg")], today, { "id-egg": "c1" });
  await updateQuickAdd(shown("c1").id, quick(120));
  await copySelected([shown("c1")], today, { [shown("c1").id]: "c2" });
  backOnline();
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-c1")?.kcal).toBe(120);
  expect(fake.rows.get("id-c2")?.kcal).toBe(120);
});

it("copy-edit (#382): Move to of an edited queued copy lands the edit on the new day", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  await copySelected([shown("egg")], today, { "id-egg": "c1" });
  await updateQuickAdd(shown("c1").id, quick(120));
  expect((await moveSelected([shown("c1")], addDays(today, 1), { [shown("c1").id]: "moved" })).ok).toBe(true);
  backOnline();
  await sendQueue();
  await settled();

  expect(onServer("c1")).toBe(false);
  expect(fake.rows.get("id-moved")?.kcal).toBe(120);
});

it("copy-edit (#382): Save on a refused copy that was edited sends the numbers saved last", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  await copySelected([shown("egg")], today, { "id-egg": "c1" });
  await updateQuickAdd(shown("c1").id, quick(120));
  fake.rows.delete("id-egg"); // gone from the server (data deleted on another device), so the copy is refused
  backOnline();
  await sendQueue();
  await settled();
  expect(shown("c1").queued).toBe("failed");
  await updateQuickAdd(shown("c1").id, quick(150));
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-c1")?.kcal).toBe(150);
  expect(outbox.ops).toEqual([]);
});

it("copy-chain (#384): Move to of an entry moved offline lands it on the last day", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  const first = await moveSelected([shown("egg")], addDays(today, 1), { "id-egg": "m1" });
  if (!first.ok) throw new Error(first.message);
  const moved = first.move.copies[0];
  expect((await moveSelected([moved], addDays(today, 2), { [moved.id]: "m2" })).ok).toBe(true);
  backOnline();
  await sendQueue();
  await settled();

  expect([onServer("egg"), onServer("m1")]).toEqual([false, false]);
  expect(fake.rows.get("id-m2")).toMatchObject({ localDate: addDays(today, 2), kcal: 80, deletedAt: null });
});

it("copy-chain (#384): a copy of a queued copy keeps its numbers when the original is edited since", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  await copySelected([shown("egg")], today, { "id-egg": "c1" });
  await updateQuickAdd(shown("egg").id, quick(200));
  await copySelected([shown("c1")], today, { [shown("c1").id]: "c2" });
  backOnline();
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-egg")?.kcal).toBe(200);
  expect(fake.rows.get("id-c2")?.kcal).toBe(80);
});

it("copy-chain (#384): a copy keeps its numbers when the original, edited before it, is edited again", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  await updateQuickAdd(shown("egg").id, quick(200));
  await copySelected([shown("egg")], today, { "id-egg": "c1" });
  expect(shown("c1").kcal).toBe(200);
  await updateQuickAdd(shown("egg").id, quick(300));
  backOnline();
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-egg")?.kcal).toBe(300);
  expect(fake.rows.get("id-c1")?.kcal).toBe(200);
});

it("copy-chain (#384): a copy of a refused copy goes behind an Undo of the original's delete queued since", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  await copySelected([shown("egg")], today, { "id-egg": "c1" });
  api.copyLogEntries.mockRejectedValueOnce(new ApiError("Pick a day from setup to a year ahead.", 400));
  backOnline();
  await sendQueue();
  await settled();
  expect(shown("c1").queued).toBe("failed");
  await removeEntries([shown("egg")]); // online with nothing to send first, so it goes straight to the server
  expect(onServer("egg")).toBe(false);
  connection.offline = true;
  fake.down = true;
  tapUndo();
  await settled();
  const copied = await copySelected([shown("c1")], addDays(today, 1), { [shown("c1").id]: "c2" });
  if (!copied.ok) throw new Error(copied.message);
  backOnline();
  await sendQueue();
  await settled();

  expect(onServer("egg")).toBe(true);
  expect(fake.rows.get("id-c2")).toMatchObject({ kcal: 80, localDate: addDays(today, 1), deletedAt: null });
});

it("copy-refused (#387): a copy of a refused copy keeps the numbers it shows when the original is edited since", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  await copySelected([shown("egg")], today, { "id-egg": "c1" });
  api.copyLogEntries.mockRejectedValueOnce(new ApiError("Pick a day from setup to a year ahead.", 400));
  backOnline();
  await sendQueue();
  await settled();
  expect(shown("c1")).toMatchObject({ queued: "failed", kcal: 80 });
  await updateQuickAdd(shown("egg").id, quick(200));
  expect(fake.rows.get("id-egg")?.kcal).toBe(200);
  const copied = await copySelected([shown("c1")], addDays(today, 1), { [shown("c1").id]: "c2" });
  if (!copied.ok) throw new Error(copied.message);
  expect(copied.copies[0].kcal).toBe(80);
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-c2")?.kcal).toBe(80);
});

it("copy-undo (#385): Undo of a deleted queued copy keeps its numbers when the original is edited since", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  await copySelected([shown("egg")], today, { "id-egg": "c1" });
  await removeEntries([shown("c1")]);
  await updateQuickAdd(shown("egg").id, quick(200));
  tapUndo();
  await settled();
  expect(shown("c1").kcal).toBe(80);
  backOnline();
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-c1")?.kcal).toBe(80);
});

it("copy-undo (#385): Undo of a deleted queued copy of a food keeps its amount when the original's amount is edited since", async () => {
  fake.rows.set("id-oats", { ...seedRow("oats"), name: "Fictional oats", amount: 100, unit: "g", grams: 100, source: "food", foodId: "food-oats" });
  await loadToday();
  connection.offline = true;
  await copySelected([shown("oats")], today, { "id-oats": "c1" });
  await removeEntries([shown("c1")]);
  await updateFoodAmount(shown("oats").id, { amount: 150, unit: "g", time: null });
  tapUndo();
  await settled();
  backOnline();
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-oats")?.amount).toBe(150);
  expect(fake.rows.get("id-c1")).toMatchObject({ amount: 100, unit: "g", deletedAt: null });
});

it("copy-undo (#385): Undo of a deleted queued copy keeps it when the original is moved since", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  await copySelected([shown("egg")], today, { "id-egg": "c1" });
  await removeEntries([shown("c1")]);
  expect((await moveSelected([shown("egg")], addDays(today, 1), { "id-egg": "m1" })).ok).toBe(true);
  tapUndo();
  await settled();
  backOnline();
  await sendQueue();
  await settled();

  expect(onServer("c1")).toBe(true);
});

/** A fillet logged as 2 pieces of 60 g, as the server keeps a counted food with a weight. */
function fillet(key: string): Row {
  return { ...seedRow(key), name: "Fictional fillet", amount: 2, unit: "piece", grams: 120, kcal: 240, protein: 36, fat: 4.8, carbs: 0, source: "mvt", foodId: "food-fillet" };
}

/**
 * The server's edit of a food's amount (LogEntryEndpoints.Edit, LogEntryRules.ScaleStored): it scales the
 * stored numbers, and an entry in grams with a weight can't go back to a count.
 */
function scaleLikeTheServer() {
  api.patchLogEntry.mockImplementation(async (id: string, body: Partial<Row>) => {
    if (fake.down) {
      connection.offline = true;
      throw new ServerUnreachable();
    }
    const row = fake.rows.get(id);
    if (!row || row.deletedAt) throw new ApiError("Not found.", 404);
    const measure = (unit: string) => unit === "g" || unit === "ml";
    if (row.source !== "quick" && body.amount !== undefined && body.unit !== undefined) {
      if ((row.grams ?? 0) > 0 && !measure(body.unit) && measure(row.unit)) throw new ApiError("Keep the unit it was logged in, or change the amount in grams.", 400);
      const factor = measure(body.unit) && !measure(row.unit) ? body.amount / row.grams! : body.amount / row.amount;
      for (const field of ["kcal", "protein", "fat", "carbs"] as const) row[field] = Math.round(row[field] * factor * 100) / 100;
      row.grams = measure(body.unit) ? body.amount : row.grams! * factor;
    }
    Object.assign(row, body);
    await fake.after?.("patch");
    return structuredClone(row);
  });
}

function unsaved(): string[] {
  return ui.toasts.map((item) => item.text).filter((text) => text.includes("wasn't saved"));
}

it("copy-undo (#385): Undo of a deleted queued copy of a food in pieces keeps its numbers, in grams, when the original is saved in grams since", async () => {
  fake.rows.set("id-fillet", fillet("fillet"));
  scaleLikeTheServer();
  await loadToday();
  connection.offline = true;
  await copySelected([shown("fillet")], today, { "id-fillet": "c1" });
  await removeEntries([shown("c1")]);
  // The edit sheet saves a counted entry with a weight in grams: 3 fillets.
  await updateFoodAmount(shown("fillet").id, { amount: 180, unit: "g", time: null });
  tapUndo();
  await settled();
  expect(shown("c1")).toMatchObject({ amount: 2, unit: "piece", kcal: 240 });
  backOnline();
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-fillet")).toMatchObject({ amount: 180, unit: "g", kcal: 360 });
  expect(fake.rows.get("id-c1")).toMatchObject({ amount: 120, unit: "g", kcal: 240, deletedAt: null });
  expect(unsaved()).toEqual([]);
});

it("copy-undo (#385): Undo of a deleted queued copy of a food in pieces keeps its time when only the original's time is saved since", async () => {
  fake.rows.set("id-fillet", fillet("fillet"));
  scaleLikeTheServer();
  await loadToday();
  connection.offline = true;
  await copySelected([shown("fillet")], today, { "id-fillet": "c1" });
  await removeEntries([shown("c1")]);
  // Only the time changes, and the sheet saves the 2 pieces as 120 g.
  await updateFoodAmount(shown("fillet").id, { amount: 120, unit: "g", time: "09:30" });
  tapUndo();
  await settled();
  backOnline();
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-c1")).toMatchObject({ time: "08:00", kcal: 240, deletedAt: null });
  expect(unsaved()).toEqual([]);
});

it("copy-undo (#385): Undo of a deleted copy made online whose answer was lost keeps its numbers when the original is edited since", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  loseNext("copy");
  expect((await copySelected([shown("egg")], today, { "id-egg": "c1" })).ok).toBe(true);
  await removeEntries([shown("c1")]);
  await updateQuickAdd(shown("egg").id, quick(200));
  tapUndo();
  await settled();
  backOnline();
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-egg")?.kcal).toBe(200);
  expect(fake.rows.get("id-c1")).toMatchObject({ kcal: 80, deletedAt: null });
  expect(outbox.ops).toEqual([]);
});

it("copy-refused (#387): a copy of a refused copy of a food in pieces keeps its numbers, in grams, when the original is saved in grams since", async () => {
  fake.rows.set("id-fillet", fillet("fillet"));
  scaleLikeTheServer();
  await loadToday();
  connection.offline = true;
  await copySelected([shown("fillet")], today, { "id-fillet": "c1" });
  api.copyLogEntries.mockRejectedValueOnce(new ApiError("Pick a day from setup to a year ahead.", 400));
  backOnline();
  await sendQueue();
  await settled();
  expect(shown("c1")).toMatchObject({ queued: "failed", amount: 2, unit: "piece" });
  await updateFoodAmount(shown("fillet").id, { amount: 180, unit: "g", time: null });
  const copied = await copySelected([shown("c1")], addDays(today, 1), { [shown("c1").id]: "c2" });
  if (!copied.ok) throw new Error(copied.message);
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-c2")).toMatchObject({ amount: 120, unit: "g", kcal: 240, deletedAt: null });
  expect(unsaved()).toEqual([]);
});

it("copy-refused (#387): a copy of a refused copy made after the original's Move to was queued is made", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  await copySelected([shown("egg")], today, { "id-egg": "c1" });
  api.copyLogEntries.mockRejectedValueOnce(new ApiError("Pick a day from setup to a year ahead.", 400));
  backOnline();
  await sendQueue();
  await settled();
  expect(shown("c1").queued).toBe("failed");
  connection.offline = true;
  fake.down = true;
  expect((await moveSelected([shown("egg")], addDays(today, 1), { "id-egg": "m1" })).ok).toBe(true);
  const copied = await copySelected([shown("c1")], addDays(today, 2), { [shown("c1").id]: "c2" });
  if (!copied.ok) throw new Error(copied.message);
  backOnline();
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-m1")).toMatchObject({ localDate: addDays(today, 1), deletedAt: null });
  expect(onServer("c2")).toBe(true);
});

it("copy-gone (#392): Undo of a deleted queued copy keeps it when the original's Move to went out before the Undo", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  fake.down = true;
  await copySelected([shown("egg")], today, { "id-egg": "c1" });
  await removeEntries([shown("c1")]);
  expect((await moveSelected([shown("egg")], addDays(today, 1), { "id-egg": "m1" })).ok).toBe(true);
  // Back online while the Deleted toast is still up: the move goes out.
  backOnline();
  await sendQueue();
  await settled();
  expect(onServer("egg")).toBe(false);
  tapUndo();
  await settled();
  await sendQueue();
  await settled();

  expect({ c1: onServer("c1"), kcal: fake.rows.get("id-c1")?.kcal, ops: outbox.ops, row: log.entries.map((entry) => [entry.id, entry.queued]) })
    .toEqual({ c1: true, kcal: seedRow("egg").kcal, ops: [], row: [["id-c1", undefined]] });
});

it("copy-gone (#392): Undo of a merged Deleted toast while the original's delete is on its way keeps the copy and the original", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  fake.down = true;
  await copySelected([shown("egg")], today, { "id-egg": "c1" });
  await removeEntries([shown("c1")]);
  await removeEntries([shown("egg")]);
  backOnline();
  const release = holdNext("delete");
  const sending = sendQueue();
  await vi.waitFor(() => expect(onServer("egg")).toBe(false));
  tapUndo();
  release();
  await sending;
  await settled();
  await sendQueue();
  await settled();

  expect({ egg: onServer("egg"), c1: onServer("c1"), ops: outbox.ops, failed: log.entries.filter((entry) => entry.queued === "failed").length })
    .toEqual({ egg: true, c1: true, ops: [], failed: 0 });
});

it("undo-mark (#397): Undo of a delete queued behind a sent add, after a day load answered the add, leaves no waiting mark", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  backOnline();
  loseNext("add");
  await sendQueue(); // the add reached the server; its answer was lost
  await removeEntries([shown("shake")]); // offline: queued behind the sent add
  backOnline();
  await loadToday(); // answers the add; the delete is still queued
  tapUndo();
  await settled();

  expect({ ops: outbox.ops, onServer: onServer("shake"), row: log.entries.map((entry) => [entry.id, entry.queued]) })
    .toEqual({ ops: [], onServer: true, row: [["id-shake", undefined]] });
});

it("stale-local-id (#389): deleting a just-sent entry before the day reloads deletes it on the server", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  const release = holdNext("list");
  const sending = sendQueue();
  await vi.waitFor(() => expect(api.listLogEntries).toHaveBeenCalled());
  await removeEntries([shown("shake")]);
  const onScreen = keys();
  release();
  await sending;
  await settled();

  expect(onServer("shake")).toBe(false);
  expect(onScreen).toEqual([]);
});

it("stale-local-id (#389): editing a just-sent entry before the day reloads saves the edit, once", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  const release = holdNext("list");
  const sending = sendQueue();
  await vi.waitFor(() => expect(api.listLogEntries).toHaveBeenCalled());
  await updateQuickAdd(shown("shake").id, quick(120));
  release();
  await sending;
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-shake")?.kcal).toBe(120);
  expect(outbox.ops).toEqual([]);
  expect(log.entries.filter((entry) => entry.idempotencyKey === "shake" || entry.name === "Fictional shake")).toHaveLength(1);
});

it("stale-local-id (#389): Undo of a Move to whose queued copy was sent since leaves one entry", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  const moved = await moveSelected([shown("egg")], addDays(today, 1), { "id-egg": "moved" });
  if (!moved.ok) throw new Error(moved.message);
  backOnline(); // within the toast's 6 s
  await sendQueue();
  await settled();
  expect(onServer("moved")).toBe(true);
  await undoMove(moved.move); // the toast's Undo
  await sendQueue();
  await settled();

  expect(onServer("egg")).toBe(true);
  expect(onServer("moved")).toBe(false);
});

it("stale-local-id (#389): deleting the open day's row after Today's load answered its add deletes it on the server", async () => {
  await loadDay(today);
  await loadToday();
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  loseNext("add");
  await sendQueue();
  backOnline();
  await loadToday(); // answers the add; the open day showed it under its local id
  await removeEntries([viewed.entries.find((entry) => entry.idempotencyKey === "shake")!]);
  const onScreen = viewedKeys();
  await catchUp();
  await settled();

  expect(onServer("shake")).toBe(false);
  expect(onScreen).toEqual([]);
});

it("stale-local-id (#389): a day load that can't reach the server right after an add was answered keeps the entry on Today", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  backOnline();
  downAfter("add");
  await sendQueue();
  await settled();

  expect(onServer("shake")).toBe(true);
  // Nothing of it is queued, so it no longer reads waiting.
  expect(log.entries.map((entry) => [entry.id, entry.queued])).toEqual([["id-shake", undefined]]);
});

it("stale-local-id (#389): an entry edited while its add was on its way reads waiting after the add is answered, until its edit goes", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  backOnline();
  const release = holdNext("add");
  const sending = sendQueue();
  await vi.waitFor(() => expect(api.addLogEntry).toHaveBeenCalled());
  await updateQuickAdd(shown("shake").id, quick(120));
  release();
  // The server can't be reached again before the edit goes.
  fake.down = true;
  await sending;
  await settled();

  expect(onServer("shake")).toBe(true);
  expect(log.entries.map((entry) => [entry.id, entry.queued])).toEqual([["id-shake", "waiting"]]);
  backOnline();
  await sendQueue();
  await settled();
  expect(fake.rows.get("id-shake")?.kcal).toBe(120);
});

it("stale-local-id (#389): an edit saved from a sheet opened before the add was answered goes to the entry", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  const opened = shown("shake").id;
  backOnline();
  await sendQueue();
  await updateQuickAdd(opened, quick(120));
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-shake")?.kcal).toBe(120);
  expect(outbox.ops).toEqual([]);
});

it("stale-local-id (#389): an amount saved from a food sheet opened before the add was answered goes to the entry", async () => {
  connection.offline = true;
  await saveQuickAdd({ ...input("rice"), foodId: "food-rice", amount: 100, unit: "g" });
  const opened = shown("rice").id;
  backOnline();
  await sendQueue();
  await updateFoodAmount(opened, { amount: 150, unit: "g", time: null });
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-rice")).toMatchObject({ amount: 150, unit: "g" });
  expect(outbox.ops).toEqual([]);
});

it("stale-local-id (#389): copying a row picked before its add was answered copies the entry", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  const picked = shown("shake");
  backOnline();
  const release = holdNext("list");
  const sending = sendQueue();
  await vi.waitFor(() => expect(api.listLogEntries).toHaveBeenCalled());
  const copied = await copySelected([picked], addDays(today, 1), { [picked.id]: "again" });
  release();
  await sending;
  await sendQueue();
  await settled();

  // The server has the entry, so the copy goes straight there and doesn't wait.
  if (!copied.ok) throw new Error(copied.message);
  expect(copied.copies.map((row) => [row.idempotencyKey, row.queued])).toEqual([["again", undefined]]);
  expect(onServer("again")).toBe(true);
  expect(onServer("shake")).toBe(true);
});

it("stale-local-id (#389): copying offline a row picked before its add was answered copies the entry once back online", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  const picked = shown("shake");
  backOnline();
  await sendQueue();
  await settled();
  connection.offline = true;
  const copied = await copySelected([picked], addDays(today, 1), { [picked.id]: "again" });
  backOnline();
  await sendQueue();
  await settled();

  expect(copied.ok).toBe(true);
  expect(onServer("again")).toBe(true);
  expect(outbox.ops).toEqual([]);
});

it("stale-local-id (#389): a day kept from before an add was answered shows the entry when the pager swipes back to it", async () => {
  await loadDay(today);
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  await loadDay(addDays(today, -1));
  backOnline();
  await sendQueue();
  await settled();
  const land = swipeToCached(today);
  const onSwipe = viewedKeys();
  await land();

  expect(onSwipe).toEqual(["shake"]);
});

for (const [how, load] of [["Today's load", () => loadToday()], ["the open day's load", () => loadDay(today)]] as const) {
  it(`stale-local-id (#389): an open sheet, a selection and a group follow an add ${how} answered`, async () => {
    connection.offline = true;
    await saveQuickAdd(input("shake"));
    connection.offline = false;
    loseNext("add");
    await sendQueue();
    backOnline();
    ui.editEntryId = shown("shake").id;
    ui.selected = [shown("shake").id];
    ui.groupEntryIds = [shown("shake").id];
    await load();

    expect({ sheet: ui.editEntryId, selected: ui.selected, group: ui.groupEntryIds }).toEqual({ sheet: "id-shake", selected: ["id-shake"], group: ["id-shake"] });
  });
}

/** The copies on the server for a date, by key, deleted ones left out. */
function copiesOn(date: string): string[] {
  return [...fake.rows.values()].filter((row) => row.localDate === date && !row.deletedAt).map((row) => row.idempotencyKey ?? "");
}

for (const [when, beforeReload] of [["before the day reloads", true], ["after the day reloads", false]] as const) {
  it(`stale-local-id (#389): Copy to from a sheet opened before the add was answered makes one copy when its answer is lost ${when}`, async () => {
    connection.offline = true;
    await saveQuickAdd(input("shake"));
    // The sheet makes its keys on open, one per row it shows, by the row's id then.
    ui.selected = [shown("shake").id];
    const sheetKeys = { [shown("shake").id]: "again" };
    backOnline();
    const release = holdNext("list");
    const sending = sendQueue();
    if (beforeReload) await vi.waitFor(() => expect(api.listLogEntries).toHaveBeenCalled());
    else {
      release();
      await sending;
    }
    // Its Copy takes the rows it shows now.
    const rows = ui.selected.map(findEntry).filter((entry) => entry !== null);
    expect(rows.map((row) => row.id)).toEqual(["id-shake"]);
    loseNext("copy");
    const copied = await copySelected(rows, addDays(today, 1), sheetKeys);
    release();
    await sending;
    backOnline();
    await sendQueue();
    await settled();

    expect(copied.ok).toBe(true);
    expect(copiesOn(addDays(today, 1))).toEqual(["again"]);
  });
}

it("stale-local-id (#389): an edit queued under a local id by an older version, its add long answered, goes once a day load brings the entry", async () => {
  fake.rows.set("id-shake", seedRow("shake"));
  const { deletedAt: _deletedAt, ...row } = seedRow("shake");
  const left = { ...row, id: "local:shake", idempotencyKey: "shake", kcal: 120, queued: "waiting" as const };
  setOps([{ kind: "patch", id: "local:shake", body: { kcal: 120 }, entry: left }]);
  await loadToday();
  await sendQueue();
  await settled();

  expect({ ops: outbox.ops, kcal: fake.rows.get("id-shake")?.kcal, rows: keys() }).toEqual({ ops: [], kcal: 120, rows: ["shake"] });
});

/** The next day list reaches the server now, but its answer waits until the returned function runs. */
function slowNextList(then: (call: Call) => Promise<void>): () => void {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let lists = 0;
  fake.after = async (call) => {
    if (call === "list" && lists++ === 0) await held;
    else await then(call);
  };
  return release;
}

it("late-list (#383): an entry added online whose answer was lost stays on the day when an older day list lands last", async () => {
  await loadDay(today);
  await loadToday();
  const release = slowNextList(async (call) => {
    if (call !== "add") return;
    // The server made the entry. A day list asked after it lands with it; then the add's answer is lost.
    await loadDay(today);
    fake.down = true;
    connection.offline = true;
    throw new ServerUnreachable();
  });
  const older = loadToday(); // asked before the add, so its list has no shake
  await saveQuickAdd(input("shake"));
  expect(viewedKeys()).toEqual(["shake"]);
  release();
  await older;
  await loadDay(today); // still offline: the list kept for offline use is the older one
  fake.after = null;

  expect(viewedKeys()).toEqual(["shake"]);
  expect(keys()).toEqual(["shake"]);
});

it("late-list (#383): a queued add a newer day list answered stays on the day when an older one lands last", async () => {
  await loadDay(today);
  await loadToday();
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  const release = slowNextList(async (call) => {
    if (call !== "add") return;
    await loadDay(today);
    fake.down = true;
    connection.offline = true;
    throw new ServerUnreachable();
  });
  const older = loadToday();
  await sendQueue();
  expect(outbox.ops).toEqual([]);
  release();
  await older;
  await loadDay(today);
  fake.after = null;

  expect(viewedKeys()).toEqual(["shake"]);
  expect(keys()).toEqual(["shake"]);
});

it("late-list (#383): an entry deleted online stays off the day when a day list asked before lands after", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  const release = slowNextList(async () => {});
  const older = loadToday();
  await removeEntries([shown("egg")]);
  release();
  await older;
  fake.after = null;

  expect(keys()).toEqual([]);
});

/** The next read of a kept answer waits, after reading, until the returned function runs. */
function holdNextRead(): () => void {
  let release = () => {};
  recall.hold = new Promise<void>((resolve) => { release = resolve; });
  return release;
}

/** The next day's targets (of `date`, when given) wait until the returned function runs. */
function holdNextTargets(date?: string): () => void {
  const targets = api.getTargets.getMockImplementation()!;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let waiting = true;
  api.getTargets.mockImplementation(async (asked: string) => {
    if (waiting && (date === undefined || asked === date)) {
      waiting = false;
      await held;
    }
    return targets(asked);
  });
  return release;
}

const whileTargetsWait = [
  ["deleted", () => removeEntries([shown("egg")]), () => [[], []]],
  ["edited", () => updateQuickAdd("id-egg", quick(120)), () => [[120], [120]]],
] as const;

for (const [what, change, expected] of whileTargetsWait) {
  it(`late-list (#383): an entry ${what} online while the open day's targets are on their way stays that way on the day`, async () => {
    fake.rows.set("id-egg", seedRow("egg"));
    await loadDay(today);
    await loadToday();
    const releaseTargets = holdNextTargets();
    const load = loadDay(today);
    await settled(); // the day's list has landed and is kept; its targets are still on their way
    await change();
    releaseTargets();
    await load;

    const kcal = (entries: { idempotencyKey: string | null; kcal: number }[]) => entries.filter((entry) => entry.idempotencyKey === "egg").map((entry) => entry.kcal);
    expect([kcal(viewed.entries), kcal(log.entries)]).toEqual(expected());
  });
}

it("late-list (#383): a day read from its kept list without a server doesn't replace a newer list that landed while its targets were on their way", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadDay(today);
  await loadToday();
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  loseNext("add");
  await sendQueue(); // the server makes shake; the answer is lost, so the add stays queued
  expect(onServer("shake")).toBe(true);
  backOnline();

  // Today's list reaches the server first; its answer is slow.
  const list = api.listLogEntries.getMockImplementation()!;
  let releaseList = () => {};
  const listHeld = new Promise<void>((resolve) => { releaseList = resolve; });
  api.listLogEntries.mockImplementationOnce(async (date: string) => {
    const answer = await list(date);
    await listHeld;
    return answer;
  });
  // The open day's list, asked after it, can't reach the server.
  api.listLogEntries.mockImplementationOnce(async () => {
    connection.offline = true;
    throw new ServerUnreachable();
  });
  const releaseTargets = holdNextTargets();
  const todayLoad = loadToday();
  const dayLoad = loadDay(today);
  await settled(); // the open day has read its kept list (egg only) and waits for its targets
  releaseList();
  await todayLoad; // Today's list has shake, and answers the queued add
  expect(outbox.ops).toEqual([]);
  releaseTargets();
  await dayLoad;

  expect({ day: viewedKeys(), today: keys() }).toEqual({ day: ["egg", "shake"], today: ["egg", "shake"] });
});

it("late-list (#383): Today read from its kept list without a server isn't shown when a newer list lands during the read", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadDay(today);
  await loadToday();
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  loseNext("add");
  await sendQueue(); // the server makes shake; the answer is lost, so the add stays queued
  backOnline();

  api.listLogEntries.mockImplementationOnce(async () => {
    throw new ServerUnreachable();
  });
  const releaseRead = holdNextRead();
  const todayLoad = loadToday();
  await settled(); // Today is reading its kept list (egg only)
  await loadDay(today); // the open day's list has shake, and answers the queued add
  expect(outbox.ops).toEqual([]);
  releaseRead();
  await todayLoad;

  expect(keys()).toEqual(["egg", "shake"]);
});

it("late-list (#383): an edit made online while Today reads its kept list behind a slow write stays", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  fake.rows.set("id-toast", seedRow("toast"));
  await loadDay(today);
  await loadToday();
  // A delete made online is heard; its kept-list write is slow.
  const releaseWrite = holdNextRead();
  await removeEntries([shown("toast")]);
  // Today's list can't reach the server: it reads the kept list once the writes before it are done.
  api.listLogEntries.mockImplementationOnce(async () => {
    throw new ServerUnreachable();
  });
  const todayLoad = loadToday();
  await settled(); // Today waits for the delete's write
  await updateQuickAdd("id-egg", quick(120)); // an edit made online, heard while Today waits
  releaseWrite();
  await todayLoad;

  expect(log.entries.map((entry) => [entry.idempotencyKey, entry.kcal])).toEqual([["egg", 120]]);
});

it("copy-undo (#385): Undo of a deleted queued copy edited to 3 pieces keeps 3 pieces' numbers when the original is saved in grams since", async () => {
  fake.rows.set("id-fillet", fillet("fillet"));
  scaleLikeTheServer();
  await loadToday();
  connection.offline = true;
  await copySelected([shown("fillet")], today, { "id-fillet": "c1" });
  // The edit sheet's piece chip: the copy is now 3 fillets.
  await updateFoodAmount(shown("c1").id, { amount: 3, unit: "piece", time: null });
  await updateFoodAmount(shown("fillet").id, { amount: 200, unit: "g", time: null });
  await removeEntries([shown("c1")]);
  tapUndo();
  await settled();
  expect(shown("c1")).toMatchObject({ amount: 3, unit: "piece", kcal: 360 });
  backOnline();
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-fillet")).toMatchObject({ amount: 200, unit: "g", kcal: 400 });
  expect(fake.rows.get("id-c1")).toMatchObject({ kcal: 360, deletedAt: null });
  expect(unsaved()).toEqual([]);
});

it("copy-refused (#387): a copy of a refused copy, edited to 3 pieces, keeps 3 pieces' numbers when the original is saved in grams since", async () => {
  fake.rows.set("id-fillet", fillet("fillet"));
  scaleLikeTheServer();
  await loadToday();
  connection.offline = true;
  await copySelected([shown("fillet")], today, { "id-fillet": "c1" });
  api.copyLogEntries.mockRejectedValueOnce(new ApiError("Pick a day from setup to a year ahead.", 400));
  backOnline();
  await sendQueue();
  await settled();
  expect(shown("c1").queued).toBe("failed");
  connection.offline = true;
  fake.down = true;
  await updateFoodAmount(shown("fillet").id, { amount: 200, unit: "g", time: null });
  const copied = await copySelected([shown("c1")], today, { [shown("c1").id]: "c2" });
  if (!copied.ok) throw new Error(copied.message);
  await updateFoodAmount(shown("c2").id, { amount: 3, unit: "piece", time: null });
  expect(shown("c2")).toMatchObject({ amount: 3, unit: "piece", kcal: 360 });
  backOnline();
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-c2")).toMatchObject({ kcal: 360, deletedAt: null });
  expect(unsaved()).toEqual([]);
});

it("copy-undo (#385): a restored copy edited to grams from pieces stays in grams when the original is unchanged", async () => {
  fake.rows.set("id-fillet", fillet("fillet"));
  scaleLikeTheServer();
  await loadToday();
  connection.offline = true;
  await copySelected([shown("fillet")], today, { "id-fillet": "c1" });
  await updateFoodAmount(shown("c1").id, { amount: 120, unit: "g", time: null });
  await removeEntries([shown("c1")]);
  tapUndo();
  await settled();
  backOnline();
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-c1")).toMatchObject({ amount: 120, unit: "g", kcal: 240, deletedAt: null });
  expect(unsaved()).toEqual([]);
});

it("copy-undo (#385): a day load that answers a restored copy whose answer was lost sets it back to what it showed", async () => {
  fake.rows.set("id-fillet", fillet("fillet"));
  scaleLikeTheServer();
  await loadToday();
  connection.offline = true;
  await copySelected([shown("fillet")], today, { "id-fillet": "c1" });
  await updateFoodAmount(shown("fillet").id, { amount: 200, unit: "g", time: "09:30" });
  await removeEntries([shown("c1")]);
  tapUndo();
  await settled();
  backOnline();
  loseNext("copy");
  await sendQueue();
  await settled();
  expect(onServer("c1")).toBe(true);
  backOnline();
  await loadToday();
  expect(outbox.ops.map((op) => op.kind)).toEqual(["patch"]);
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-c1")).toMatchObject({ amount: 120, unit: "g", kcal: 240, time: "08:00", deletedAt: null });
  expect(unsaved()).toEqual([]);
  expect(outbox.ops).toEqual([]);
});

/**
 * The original's save, made offline after it was copied: 200 g, or the same 120 g at a new time, which leaves
 * the copy's weight as it was and changes only its unit and time.
 */
const originalSaves = [
  ["200 g", { amount: 200, unit: "g", time: null }],
  ["the same weight at a new time", { amount: 120, unit: "g", time: "09:30" }],
] as const;

/** Offline, a fillet logged as 2 pieces is copied, the copy deleted, the original saved in grams, and the copy put back by Undo. */
async function restoreCopyAfterGrams(save: (typeof originalSaves)[number][1] = originalSaves[0][1]) {
  fake.rows.set("id-fillet", fillet("fillet"));
  scaleLikeTheServer();
  await loadToday();
  connection.offline = true;
  await copySelected([shown("fillet")], today, { "id-fillet": "c1" });
  await removeEntries([shown("c1")]);
  await updateFoodAmount(shown("fillet").id, { ...save });
  tapUndo();
  await settled();
}

/** Back online, the server makes the copy and answers, then can't be reached before the copy is set back. */
async function makeCopyThenDrop() {
  backOnline();
  downAfter("copy");
  await sendQueue();
  await settled();
  expect(onServer("c1")).toBe(true);
  expect(outbox.ops).toMatchObject([{ kind: "patch", id: "id-c1", body: { amount: 120, unit: "g" } }]);
}

for (const [how, save] of originalSaves) {
  it(`copy-undo (#385): a restored copy made by the server reads grams before it is set back, so an edit of it then is kept (original saved as ${how})`, async () => {
    await restoreCopyAfterGrams(save);
    await makeCopyThenDrop();
    // One more fillet, in the unit the row now shows.
    expect(shown("c1")).toMatchObject({ amount: 120, unit: "g", kcal: 240 });
    await updateFoodAmount(shown("c1").id, { amount: 180, unit: "g", time: null }, { kcal: 360, protein: 54, fat: 7.2, carbs: 0 });
    backOnline();
    await sendQueue();
    await settled();

    expect(fake.rows.get("id-c1")).toMatchObject({ kcal: 360, time: "08:00", deletedAt: null });
    expect(unsaved()).toEqual([]);
  });

  it(`copy-undo (#385): a time-only edit of a restored copy made by the server, before it is set back, keeps both (original saved as ${how})`, async () => {
    await restoreCopyAfterGrams(save);
    await makeCopyThenDrop();
    // The sheet saves the amount and unit it shows with the new time.
    await updateFoodAmount(shown("c1").id, { amount: shown("c1").amount, unit: shown("c1").unit, time: "12:00" });
    backOnline();
    await sendQueue();
    await settled();

    expect(fake.rows.get("id-c1")).toMatchObject({ kcal: 240, time: "12:00", deletedAt: null });
    expect(unsaved()).toEqual([]);
  });

  it(`copy-undo (#385): a copy of a restored copy made by the server, before it is set back, reads grams and keeps its edit (original saved as ${how})`, async () => {
    await restoreCopyAfterGrams(save);
    await makeCopyThenDrop();
    const copied = await copySelected([shown("c1")], today, { "id-c1": "c3" });
    if (!copied.ok) throw new Error(copied.message);
    expect(shown("c3")).toMatchObject({ amount: 120, unit: "g" });
    await updateFoodAmount(shown("c3").id, { amount: 180, unit: "g", time: null });
    backOnline();
    await sendQueue();
    await settled();

    expect(fake.rows.get("id-c3")).toMatchObject({ kcal: 360, deletedAt: null });
    expect(unsaved()).toEqual([]);
  });
}

it("restored-copy-sheet (#396): a sheet open on a restored copy moves an amount in pieces to grams once the copy reads grams, and Save keeps it", async () => {
  await restoreCopyAfterGrams();
  // The sheet opens on the copy (2 pieces of 60 g, shown as 120 g), and the user picks pieces and types 3.
  ui.editEntryId = shown("c1").id;
  const sheet = useFoodAmount({ entry: () => findEntry(ui.editEntryId), formError: ref(""), saveError: ref(false) });
  const opened = findEntry(ui.editEntryId)!;
  sheet.showStored(opened.amount, opened.unit);
  sheet.setUnit(sheet.units.value.find((choice) => choice.unit === "piece")!);
  sheet.key("3");
  expect([sheet.amountNumber.value, sheet.unit.value]).toEqual([3, "piece"]);
  backOnline();
  downAfter("copy");
  await sendQueue(); // the server makes the copy; its set-back to 120 g waits
  await settled();
  await nextTick();
  expect([sheet.amountNumber.value, sheet.unit.value]).toEqual([180, "g"]);
  const saved = await updateFoodAmount(findEntry(ui.editEntryId)!.id, { amount: sheet.amountNumber.value, unit: sheet.unit.value, time: null }, sheet.preview.value);
  backOnline();
  await sendQueue();
  await settled();

  expect({ saved: saved.ok, copy: fake.rows.get("id-c1")?.kcal, unsaved: unsaved() }).toEqual({ saved: true, copy: 360, unsaved: [] });
});

for (const [where, rows, dayOpen] of [["Today", () => log.entries, false], ["the open day", () => viewed.entries, true]] as const) {
  it(`stale-local-id (#389): a restored copy a send answered reads grams under its server id on ${where} before the day reloads, so an edit then is kept`, async () => {
    if (dayOpen) await loadDay(today);
    await restoreCopyAfterGrams();
    backOnline();
    // The copy's set-back (after the original's save) and the send's reload of the days are on their way.
    const hold = gates();
    const setBack = hold("patch", 2);
    const lists = [hold("list", 1), hold("list", 2)];
    const sending = sendQueue();
    const copy = () => rows().find((entry) => entry.idempotencyKey === "c1");
    await vi.waitFor(() => expect(copy()?.id).toBe("id-c1"));
    const whileSettingBack = [copy()?.amount, copy()?.unit];
    // The reload shows a kept day at once, before its list lands.
    const asked = api.listLogEntries.mock.calls.length;
    setBack();
    await vi.waitFor(() => expect(api.listLogEntries.mock.calls.length).toBeGreaterThan(asked));
    expect({ whileSettingBack, reloading: [copy()?.amount, copy()?.unit] }).toEqual({ whileSettingBack: [120, "g"], reloading: [120, "g"] });
    // One more fillet, in the unit the row shows.
    const saved = await updateFoodAmount("id-c1", { amount: 180, unit: "g", time: null });
    for (const release of lists) release();
    await sending;
    await sendQueue();
    await settled();

    expect(saved.ok).toBe(true);
    expect(fake.rows.get("id-c1")).toMatchObject({ kcal: 360, deletedAt: null });
  });
}

for (const [what, lead] of [
  ["always on the server", async () => {
    fake.rows.set("id-egg", seedRow("egg"));
    await loadToday();
    await loadDay(today); // the pager keeps today
    await loadDay(addDays(today, -1)); // and moves on; Today's column stays
  }],
  ["added offline and since answered", async () => {
    await loadToday();
    await loadDay(today);
    connection.offline = true;
    await saveQuickAdd(input("egg"));
    await loadDay(addDays(today, -1));
    backOnline();
    await sendQueue();
  }],
] as const) {
  it(`kept-days (#398): an entry ${what}, deleted from Today's column, stays off the kept today when the pager swipes back`, async () => {
    await lead();
    await settled();
    await removeEntries([shown("egg")]);
    expect(onServer("egg")).toBe(false);
    const land = swipeToCached(today);
    const onSwipe = viewedKeys();
    await land();

    expect(onSwipe).toEqual([]);
  });
}

it("kept-days (#398): a copy made online to a day the pager kept shows there at once", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  await loadDay(today); // prefetches tomorrow
  await settled();
  const tomorrow = addDays(today, 1);
  await copySelected([shown("egg")], tomorrow, { "id-egg": "c1" });
  const land = swipeToCached(tomorrow);
  const onSwipe = viewedKeys();
  await land();

  expect(onSwipe).toEqual(["c1"]);
});

it("kept-days (#398): Move to of an add on its way shows the entry once on the kept target day", async () => {
  const target = addDays(today, 1);
  await loadToday();
  await loadDay(target);
  await loadDay(today);
  const answer = await sendShakeHeld();
  const moved = await moveSelected([shown("shake")], target, { [shown("shake").id]: "moved" });
  if (!moved.ok) throw new Error(moved.message);
  await answer();
  const land = swipeToCached(target);
  const onSwipe = viewedKeys();
  await land();
  await settled();

  expect({ onSwipe, after: viewedKeys(), today: keys(), server: [onServer("shake"), onServer("moved")] })
    .toEqual({ onSwipe: ["moved"], after: ["moved"], today: [], server: [false, true] });
});

/** The app restarts: the pager's days and this tab's kept days are in memory, the queue and the store are kept. */
function restart() {
  forgetDays();
  viewed.date = "";
  viewed.entries = [];
}

for (const [when, hold] of [
  ["while its targets are on their way", (date: string) => holdNextTargets(date)],
  ["after it landed", () => () => {}],
] as const) {
  it(`kept-days (#403): a day prefetched before its delete was answered shows without the entry on the next visit (delete answered ${when})`, async () => {
    const yesterday = addDays(today, -1);
    fake.rows.set("id-egg", { ...seedRow("egg"), localDate: yesterday });
    await loadDay(yesterday);
    connection.offline = true;
    await removeEntries([viewed.entries.find((entry) => entry.idempotencyKey === "egg")!]);
    backOnline();
    restart();
    const releaseTargets = hold(yesterday);
    await loadDay(today); // shows today, then prefetches yesterday
    await settled();
    await sendQueue();
    expect(onServer("egg")).toBe(false);
    releaseTargets();
    await settled();

    const visit = loadDay(yesterday); // the pager shows the kept day at once
    const atOnce = viewedKeys();
    await visit;
    expect({ atOnce, after: viewedKeys() }).toEqual({ atOnce: [], after: [] });
  });
}

it("kept-days (#403): Today keeps no deleted entry after the pager passes a kept today whose load was dropped", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadDay(today);
  await loadToday();
  connection.offline = true;
  await removeEntries([shown("egg")]);
  backOnline();
  restart();
  await loadDay(addDays(today, 1)); // prefetches today, which lands with egg (the delete is still queued)
  await loadToday();
  await settled();
  await sendQueue(); // the delete goes; Today reloads without egg
  expect(keys()).toEqual([]);

  const through = loadDay(today); // swiping back through today...
  const past = loadDay(addDays(today, -1)); // ...and on to yesterday before today's list lands
  await Promise.all([through, past]);
  await settled();

  expect(keys()).toEqual([]);
});

it("re-asks (#401): a day load during a send pass asks the day's list once", async () => {
  await loadDay(today);
  await loadToday();
  connection.offline = true;
  for (const key of ["a", "b", "c", "d", "e", "f"]) await saveQuickAdd(input(key));
  backOnline();
  api.listLogEntries.mockClear();
  const pass = sendQueue();
  await loadDay(today);
  const asked = api.listLogEntries.mock.calls.filter(([date]) => date === today).length;
  await pass;
  await settled();

  expect({ asked, day: viewedKeys(), today: keys(), queued: outbox.ops.length })
    .toEqual({ asked: 1, day: ["a", "b", "c", "d", "e", "f"], today: ["a", "b", "c", "d", "e", "f"], queued: 0 });
});
