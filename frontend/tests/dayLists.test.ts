import { beforeEach, expect, it, vi } from "vitest";
import type { LogEntryResponse, LogListResponse } from "../src/api";

/** The phone's kept answers, shared by every tab. It outlives the module, as storage outlives a restart. */
const kept = vi.hoisted(() => new Map<string, unknown>());
/** What the server holds, and hooks that run while a day list is on its way back. */
const server = vi.hoisted(() => ({
  rows: [] as LogEntryResponse[],
  revision: 0,
  down: false,
  whileListing: [] as (() => void)[],
}));

vi.mock("../src/offline/cache", () => ({
  recallAnswer: async (path: string) => structuredClone(kept.get(path) ?? null),
  // One store transaction: nothing else runs between the read and the write.
  updateAnswer: async (path: string, change: (old: unknown) => unknown) => {
    const next = change(structuredClone(kept.get(path) ?? null));
    if (next !== null) kept.set(path, structuredClone(next));
    return structuredClone(kept.get(path) ?? null);
  },
}));

vi.mock("../src/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api")>();
  return {
    ...actual,
    // The server reads its list when the request arrives; the answer comes back after.
    listLogEntries: vi.fn(async (date: string) => {
      if (server.down) throw new actual.ServerUnreachable();
      const list = listOf(date);
      await Promise.resolve();
      server.whileListing.shift()?.();
      return list;
    }),
  };
});

const api = await import("../src/api");
const listed = vi.mocked(api.listLogEntries);
const DAY = "2026-12-20";

function row(key: string, localDate = DAY): LogEntryResponse {
  return {
    id: `id-${key}`,
    localDate,
    loggedAt: `${localDate}T08:00:00Z`,
    time: "08:00",
    timeZone: "UTC",
    name: `Fictional ${key}`,
    amount: 1,
    unit: "",
    grams: null,
    kcal: 80,
    protein: 4,
    fat: 2,
    carbs: 10,
    saturatedFat: null,
    sugars: null,
    fiber: null,
    salt: null,
    source: "quick",
    foodId: null,
    groupId: null,
    idempotencyKey: key,
    deletedAt: null,
    revision: 0,
  };
}

/** A write on the server: the entry takes the next revision. Returns the server's answer. */
function write(change: LogEntryResponse): LogEntryResponse {
  const written = { ...change, revision: ++server.revision };
  server.rows = [...server.rows.filter((entry) => entry.id !== written.id), written];
  return structuredClone(written);
}

function add(key: string, localDate = DAY): LogEntryResponse {
  return write(row(key, localDate));
}

function remove(key: string): LogEntryResponse {
  return write({ ...server.rows.find((entry) => entry.idempotencyKey === key)!, deletedAt: "2026-12-20T09:00:00Z" });
}

function edit(key: string, kcal: number): LogEntryResponse {
  return write({ ...server.rows.find((entry) => entry.idempotencyKey === key)!, kcal });
}

/** The day's list as the server reads it now: every write up to its revision and none after. */
function listOf(date: string): LogListResponse {
  const totals = { kcal: 0, protein: 0, fat: 0, carbs: 0, saturatedFat: null, sugars: null, fiber: null, salt: null };
  const entries = structuredClone(server.rows.filter((entry) => entry.localDate === date && !entry.deletedAt));
  return { localDate: date, revision: server.revision, totals, entries };
}

/** A tab, or the app after a restart: its own memory, the shared store. */
async function freshModule() {
  vi.resetModules();
  const days = await import("../src/state/dayLists");
  /** A day load: the kept day's entries once its list is merged, or read without a server. */
  const load = async (date: string) => {
    await days.dayList(date);
    return keysOf(days.keptEntries(date)!);
  };
  return { ...days, load };
}

/** The next day list is read by the server now, and its answer waits until the returned function runs. */
function slowList(): () => void {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  listed.mockImplementationOnce(async (date: string) => {
    const list = listOf(date);
    await held;
    return list;
  });
  return release;
}

function keysOf(entries: LogEntryResponse[]) {
  return entries.map((entry) => entry.idempotencyKey).sort();
}

/** Lets store writes still on their way land. */
async function stored() {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
}

beforeEach(() => {
  kept.clear();
  server.rows = [];
  server.revision = 0;
  server.down = false;
  server.whileListing = [];
  listed.mockClear();
});

it("without a server, a day load gets the newest list with every answer heard since", async () => {
  const { dayList, heardRows, load } = await freshModule();
  add("egg");
  await dayList(DAY);
  heardRows([add("toast"), add("soup", "2026-12-21"), remove("egg")]);
  server.down = true;

  expect(await load(DAY)).toEqual(["toast"]);
});

it("the kept day, with what was heard since, carries over a restart", async () => {
  const first = await freshModule();
  add("egg");
  await first.dayList(DAY);
  first.heardRows([add("toast")]);
  await stored();
  const { load } = await freshModule();
  server.down = true;

  expect(await load(DAY)).toEqual(["egg", "toast"]);
});

it("#401: an answer heard while a list is on its way joins the list, and the list isn't asked again", async () => {
  const { heardRows, load } = await freshModule();
  add("egg");
  server.whileListing.push(() => heardRows([add("toast")]));

  expect(await load(DAY)).toEqual(["egg", "toast"]);
  expect(listed).toHaveBeenCalledTimes(1);
});

it("#400: a list the server read before another, landing after it, doesn't take out what the newer one had", async () => {
  const { dayList, keptEntries, load } = await freshModule();
  add("egg");
  const releaseOlder = slowList();
  const older = dayList(DAY);
  // An entry added online whose answer was lost: only the newer list has it.
  add("toast");
  expect(await load(DAY)).toEqual(["egg", "toast"]);
  releaseOlder();

  await older;
  expect(keysOf(keptEntries(DAY)!)).toEqual(["egg", "toast"]);
  server.down = true;
  expect(await load(DAY)).toEqual(["egg", "toast"]);
  expect(keysOf(keptEntries(DAY)!)).toEqual(["egg", "toast"]);
});

it("#400: a list the server read before a delete, landing after it, doesn't bring the entry back", async () => {
  const { dayList, heardRows, keptEntries, load } = await freshModule();
  add("egg");
  add("toast");
  const releaseOlder = slowList();
  const older = dayList(DAY);
  heardRows([remove("toast")]);
  releaseOlder();

  await older;
  expect(keysOf(keptEntries(DAY)!)).toEqual(["egg"]);
  server.down = true;
  expect(await load(DAY)).toEqual(["egg"]);
});

it("an edit's answer that lands after a list with a newer edit keeps the newer numbers", async () => {
  const { dayList, heardRows, keptEntries } = await freshModule();
  add("egg");
  const first = edit("egg", 120);
  edit("egg", 150);
  await dayList(DAY);
  heardRows([first]);

  expect(keptEntries(DAY)!.map((entry) => entry.kcal)).toEqual([150]);
});

it("#400: two tabs: a list one tab asked before the other heard a change keeps the change, in both tabs", async () => {
  const tabA = await freshModule();
  add("egg");
  await tabA.dayList(DAY);
  await stored();
  const tabB = await freshModule();
  const releaseB = slowList();
  const listB = tabB.dayList(DAY);
  tabA.heardRows([add("toast")]);
  await stored();
  releaseB();
  await listB;
  await stored();
  server.down = true;

  expect(await tabA.load(DAY)).toEqual(["egg", "toast"]);
  expect(await tabB.load(DAY)).toEqual(["egg", "toast"]);
  const { load } = await freshModule();
  expect(await load(DAY)).toEqual(["egg", "toast"]);
});

it("an answer for a day never listed here keeps no day to show offline", async () => {
  const { dayList, heardRows, keptEntries } = await freshModule();
  heardRows([add("toast")]);
  server.down = true;

  await expect(dayList(DAY)).rejects.toBeInstanceOf(api.ServerUnreachable);
  expect(keptEntries(DAY)).toBeNull();
});

it("a list kept before revisions carries over, and the next list takes out what it no longer has", async () => {
  kept.set(`/api/log-entries?date=${DAY}`, { localDate: DAY, entries: [{ ...row("egg"), revision: undefined }, { ...row("jam"), revision: undefined }] });
  const { load } = await freshModule();
  server.down = true;
  expect(await load(DAY)).toEqual(["egg", "jam"]);

  server.down = false;
  server.rows = [row("egg")];
  add("toast");
  expect(await load(DAY)).toEqual(["egg", "toast"]);
});

it("an entry from before revisions that a day kept from before lacks shows once listed, also after a restart", async () => {
  // Kept before jam was logged from another device; the server's rows from before revisions are at 0.
  kept.set(`/api/log-entries?date=${DAY}`, { localDate: DAY, entries: [{ ...row("egg"), revision: undefined }] });
  server.rows = [row("egg"), row("jam")];
  add("toast");
  const { load } = await freshModule();

  const first = await load(DAY);
  await stored();
  const second = await load(DAY);
  const { load: afterRestart } = await freshModule();
  expect({ first, second, afterRestart: await afterRestart(DAY) }).toEqual({
    first: ["egg", "jam", "toast"],
    second: ["egg", "jam", "toast"],
    afterRestart: ["egg", "jam", "toast"],
  });
});

it("an entry the server holds no more (a data reset) leaves the kept day", async () => {
  const first = await freshModule();
  add("egg");
  add("toast");
  await first.dayList(DAY);
  first.heardGone("id-toast", DAY);
  await stored();
  server.down = true;

  expect(await first.load(DAY)).toEqual(["egg"]);
  const { load } = await freshModule();
  expect(await load(DAY)).toEqual(["egg"]);
});
