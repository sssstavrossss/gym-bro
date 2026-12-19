import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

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
};

type Call = "add" | "list" | "patch" | "delete" | "restore";

const fake = vi.hoisted(() => ({
  rows: new Map<string, Row>(),
  /** Runs after the server has done a call and before its answer reaches the phone. */
  after: null as null | ((call: Call) => Promise<void>),
}));

const api = vi.hoisted(() => ({
  addLogEntry: vi.fn(),
  listLogEntries: vi.fn(),
  patchLogEntry: vi.fn(),
  deleteLogEntry: vi.fn(),
  restoreLogEntry: vi.fn(),
}));

vi.mock("../src/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/api")>()),
  ...api,
}));

const { ApiError, ServerUnreachable } = await import("../src/api");
const { todayIso } = await import("../src/lib/dates");
const { loadToday, log, removeEntries, saveQuickAdd, sendQueue, updateQuickAdd } = await import("../src/state/log");
const { connection } = await import("../src/state/connection");
const { outbox, setOps } = await import("../src/state/outbox");
const { ui, clearToasts } = await import("../src/ui");

const today = todayIso();

/** The backend's rules (LogEntryEndpoints.cs): a repeated key returns the row it made, even a deleted one. */
function serve() {
  const answer = async <T>(call: Call, value: T): Promise<T> => {
    await fake.after?.(call);
    return structuredClone(value);
  };
  const live = (id: string) => {
    const found = fake.rows.get(id);
    if (!found || found.deletedAt) throw new ApiError("Not found.", 404);
    return found;
  };
  api.addLogEntry.mockImplementation(async (body: { idempotencyKey: string } & Partial<Row>) => {
    const id = `id-${body.idempotencyKey}`;
    if (!fake.rows.has(id)) {
      fake.rows.set(id, { ...seedRow(body.idempotencyKey), ...body, id, deletedAt: null } as Row);
    }
    return answer("add", fake.rows.get(id)!);
  });
  api.listLogEntries.mockImplementation(async () => {
    const entries = [...fake.rows.values()].filter((row) => !row.deletedAt);
    return answer("list", { localDate: today, entries });
  });
  api.patchLogEntry.mockImplementation(async (id: string, body: Partial<Row>) => {
    Object.assign(live(id), body);
    return answer("patch", fake.rows.get(id)!);
  });
  api.deleteLogEntry.mockImplementation(async (id: string) => {
    live(id).deletedAt = "2026-12-19T09:00:00Z";
    return answer("delete", undefined);
  });
  api.restoreLogEntry.mockImplementation(async (id: string) => {
    const found = fake.rows.get(id);
    if (!found) throw new ApiError("Not found.", 404);
    found.deletedAt = null;
    return answer("restore", found);
  });
}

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
  };
}

function input(key: string) {
  return { idempotencyKey: key, localDate: today, time: "08:00", timeZone: "UTC", name: "Fictional shake", kcal: 80, protein: 4, fat: 2, carbs: 10 };
}

/** Whether the server will show the entry made under this key. */
function onServer(key: string): boolean {
  const found = fake.rows.get(`id-${key}`);
  return !!found && !found.deletedAt;
}

/** The answer to the next `call` is lost after the server did it (connection.ts then marks the app offline). */
function loseNext(call: Call) {
  fake.after = async (made) => {
    if (made !== call) return;
    fake.after = null;
    connection.offline = true;
    throw new ServerUnreachable();
  };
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
  fake.after = null;
  serve();
  log.date = today;
});

afterEach(() => {
  setOps([]);
  log.entries = [];
  log.date = "";
  connection.offline = false;
  clearToasts();
  vi.clearAllMocks();
});

it.fails("undo-of-sent-delete: Undo after a delete whose answer was lost brings the entry back", async () => {
  fake.rows.set("id-egg", seedRow("egg"));
  await loadToday();
  connection.offline = true;
  await removeEntries([shown("egg")]);
  connection.offline = false;
  loseNext("delete");
  await sendQueue();
  tapUndo();
  connection.offline = false;
  await sendQueue();
  await settled();

  expect(onServer("egg")).toBe(true);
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
  connection.offline = false;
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
  await updateQuickAdd(shown("shake").id, { name: "Fictional shake", kcal: 120, protein: 4, fat: 2, carbs: 10, time: null });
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
  await updateQuickAdd(shown("shake").id, { name: "Fictional shake", kcal: 120, protein: 4, fat: 2, carbs: 10, time: null });
  connection.offline = false;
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
  connection.offline = false;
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
  connection.offline = false;
  fake.after = async () => {
    fake.after = null;
    fake.rows.clear();
    connection.offline = true;
    throw new ServerUnreachable();
  };
  await sendQueue();
  await removeEntries([shown("shake")]);
  api.addLogEntry.mockRejectedValueOnce(new ApiError("Food not found.", 400));
  connection.offline = false;
  await sendQueue();
  await settled();

  expect(outbox.ops).toEqual([]);
  expect(log.entries).toEqual([]);
});

it.fails("stale-local-id: deleting a just-sent entry before the day reloads deletes it on the server", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  const release = holdNext("list");
  const sending = sendQueue();
  await vi.waitFor(() => expect(api.listLogEntries).toHaveBeenCalled());
  await removeEntries([shown("shake")]);
  release();
  await sending;
  await settled();

  expect(onServer("shake")).toBe(false);
});

it.fails("stale-local-id: editing a just-sent entry before the day reloads saves the edit, once", async () => {
  connection.offline = true;
  await saveQuickAdd(input("shake"));
  connection.offline = false;
  const release = holdNext("list");
  const sending = sendQueue();
  await vi.waitFor(() => expect(api.listLogEntries).toHaveBeenCalled());
  await updateQuickAdd(shown("shake").id, { name: "Fictional shake", kcal: 120, protein: 4, fat: 2, carbs: 10, time: null });
  release();
  await sending;
  await sendQueue();
  await settled();

  expect(fake.rows.get("id-shake")?.kcal).toBe(120);
  expect(outbox.ops).toEqual([]);
  expect(log.entries.filter((entry) => entry.idempotencyKey === "shake" || entry.name === "Fictional shake")).toHaveLength(1);
});
