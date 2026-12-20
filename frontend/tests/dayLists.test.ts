import { beforeEach, expect, it, vi } from "vitest";
import type { LogEntryResponse, LogListResponse } from "../src/api";

/** The phone's kept answers. It outlives the module, as storage outlives a restart. */
const kept = vi.hoisted(() => new Map<string, unknown>());
/** What the server holds, and a hook that runs while a day list is on its way back. */
const server = vi.hoisted(() => ({
  rows: [] as LogEntryResponse[],
  down: false,
  whileListing: [] as (() => void)[],
}));

vi.mock("../src/offline/cache", () => ({
  rememberAnswer: async (path: string, body: unknown) => {
    kept.set(path, structuredClone(body));
  },
  recallAnswer: async (path: string) => structuredClone(kept.get(path) ?? null),
}));

vi.mock("../src/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api")>();
  return {
    ...actual,
    // The server takes its list when the request arrives; the answer comes back after.
    listLogEntries: vi.fn(async (date: string) => {
      if (server.down) throw new actual.ServerUnreachable();
      const entries = structuredClone(server.rows.filter((row) => row.localDate === date && !row.deletedAt));
      await Promise.resolve();
      server.whileListing.shift()?.();
      return listOf(date, entries);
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
  };
}

function listOf(localDate: string, entries: LogEntryResponse[]): LogListResponse {
  const totals = { kcal: 0, protein: 0, fat: 0, carbs: 0, saturatedFat: null, sugars: null, fiber: null, salt: null };
  return { localDate, totals, entries };
}

async function freshModule() {
  vi.resetModules();
  return import("../src/state/dayLists");
}

async function keysOn(dayList: (date: string) => Promise<{ entries: LogEntryResponse[] }>, date = DAY) {
  return (await dayList(date)).entries.map((entry) => entry.idempotencyKey).sort();
}

beforeEach(() => {
  kept.clear();
  server.rows = [];
  server.down = false;
  server.whileListing = [];
  listed.mockClear();
});

it("without a server, a day load gets the newest list with every answer heard since", async () => {
  const { dayList, heardDeleted, heardRows } = await freshModule();
  server.rows = [row("egg")];
  await dayList(DAY);
  heardRows([row("toast"), row("soup", "2026-12-21")]);
  heardDeleted("id-egg", DAY);
  server.down = true;

  expect(await keysOn(dayList)).toEqual(["toast"]);
});

it("the kept list, with what was heard since, carries over a restart", async () => {
  const first = await freshModule();
  server.rows = [row("egg")];
  await first.dayList(DAY);
  first.heardRows([row("toast")]);
  const { dayList } = await freshModule();
  server.down = true;

  expect(await keysOn(dayList)).toEqual(["egg", "toast"]);
});

it("a list taken before a change of the day was answered is asked again", async () => {
  const { dayList, heardRows } = await freshModule();
  server.rows = [row("egg")];
  server.whileListing.push(() => {
    server.rows.push(row("toast"));
    heardRows([row("toast")]);
  });

  expect(await keysOn(dayList)).toEqual(["egg", "toast"]);
  expect(listed).toHaveBeenCalledTimes(2);
});

it("a list that lands after one asked later is asked again, and doesn't replace the kept one", async () => {
  const { dayList } = await freshModule();
  server.rows = [row("egg")];
  let releaseOlder = () => {};
  const held = new Promise<void>((resolve) => { releaseOlder = resolve; });
  listed.mockImplementationOnce(async (date: string) => {
    const entries = structuredClone(server.rows.filter((entry) => entry.localDate === date));
    await held;
    return listOf(date, entries);
  });
  const older = dayList(DAY);
  // Another device logs a toast; a newer list has it.
  server.rows.push(row("toast"));
  expect(await keysOn(dayList)).toEqual(["egg", "toast"]);
  releaseOlder();

  expect((await older).entries.map((entry) => entry.idempotencyKey).sort()).toEqual(["egg", "toast"]);
  server.down = true;
  expect(await keysOn(dayList)).toEqual(["egg", "toast"]);
});

it("a change heard for a day with no kept list keeps none, and a load without a server still fails", async () => {
  const { dayList, heardRows } = await freshModule();
  heardRows([row("toast")]);
  server.down = true;

  await expect(dayList(DAY)).rejects.toBeInstanceOf(api.ServerUnreachable);
});

it("a list is out of date once a change of its day is heard or a later list is kept, and only for that day", async () => {
  const { dayList, heardRows, outdated } = await freshModule();
  server.rows = [row("egg"), row("rice", "2026-12-21")];
  const today = await dayList(DAY);
  const tomorrow = await dayList("2026-12-21");
  expect([outdated(today), outdated(tomorrow)]).toEqual([false, false]);

  heardRows([row("toast")]);
  expect([outdated(today), outdated(tomorrow)]).toEqual([true, false]);

  const later = await dayList("2026-12-21");
  expect([outdated(tomorrow), outdated(later)]).toEqual([true, false]);
});

it("a kept list read without a server is out of date once a list asked before the read is kept", async () => {
  const { dayList, outdated } = await freshModule();
  server.rows = [row("egg")];
  await dayList(DAY);
  let releaseAsked = () => {};
  const held = new Promise<void>((resolve) => { releaseAsked = resolve; });
  listed.mockImplementationOnce(async (date: string) => {
    const entries = structuredClone(server.rows.filter((entry) => entry.localDate === date));
    await held;
    return listOf(date, entries);
  });
  // Another device logs a toast; a list asked now has it, and its answer is slow.
  server.rows.push(row("toast"));
  const asked = dayList(DAY);
  server.down = true;
  const read = await dayList(DAY);
  expect([read.entries.map((entry) => entry.idempotencyKey), outdated(read)]).toEqual([["egg"], false]);

  releaseAsked();
  await asked;
  expect(outdated(read)).toBe(true);
  expect(outdated(await dayList(DAY))).toBe(false);
});
