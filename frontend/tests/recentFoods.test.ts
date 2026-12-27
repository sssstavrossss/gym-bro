import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import type { FoodSearchRow, RecentFood } from "../src/api";

// The amount a food starts at (state/recentFoods.ts with lib/useFoodAmount.ts), on the real log store (#535).
const api = vi.hoisted(() => ({ addLogEntry: vi.fn(), listLogEntries: vi.fn(), deleteLogEntry: vi.fn(), patchLogEntry: vi.fn(), copyLogEntries: vi.fn(), restoreLogEntry: vi.fn(), listLogDays: vi.fn(), getTargets: vi.fn(), getDayStatus: vi.fn(), deleteServing: vi.fn() }));

vi.mock("../src/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../src/api")>()), ...api }));

const { addDays, todayIso } = await import("../src/lib/dates");
const { useFoodAmount } = await import("../src/lib/useFoodAmount");
const { ServerUnreachable } = await import("../src/api");
const { connection } = await import("../src/state/connection");
const { copySelected, forgetDays, loadDay, log, moveSelected, removeEntries, saveQuickAdd, sendQueue, undoMove, viewed } = await import("../src/state/log");
const { RECENT_LOGS } = await import("../src/lib/foodSheet");
const { setOps } = await import("../src/state/outbox");
const { useRecentFoods } = await import("../src/state/recentFoods");
const { ui } = await import("../src/ui");

const today = todayIso();
const longAgo = addDays(today, -40);

const rye: FoodSearchRow = {
  id: "rye",
  source: "custom",
  name: "Fictional rye bread",
  nameEn: null,
  basis: "g",
  nutrientBasis: "per_100",
  kcalPer100: 200,
  proteinPer100: 5,
  fatPer100: 2,
  carbsPer100: 40,
  servingQuantity: null,
  servingLabel: null,
  pieceQuantity: null,
  pieceLabel: null,
};
const recent = (amount: number, date: string, earlier: RecentFood["earlier"] = []): RecentFood => ({ ...rye, amount, unit: "g", loggedAt: `${date}T08:00:00`, earlier });

let revision = 0;
const input = (key: string, amount: number, localDate: string) => ({
  idempotencyKey: key, localDate, time: "08:00", timeZone: "UTC", name: rye.name, kcal: 80, protein: 4, fat: 2, carbs: 10, foodId: rye.id, amount, unit: "g"
});
const row = (key: string, amount: number, localDate: string) => ({
  ...input(key, amount, localDate), id: `id-${key}`, grams: amount, source: "custom", groupId: null, deletedAt: null, revision: ++revision
});
/** The answer as the server gives it: the food's last amount, its other ones and its last logs, from `rows` (newest first). */
const answered = (...rows: ReturnType<typeof row>[]): RecentFood => {
  const amounts = [...new Set(rows.map((each) => each.amount))];
  return { ...recent(amounts[0], rows[0].localDate, amounts.slice(1).map((amount) => ({ amount, unit: "g" }))), logs: rows.slice(0, RECENT_LOGS) };
};
const dayHolds = (...entries: ReturnType<typeof row>[]) =>
  api.listLogEntries.mockImplementation(async (localDate: string) => ({ localDate, revision: ++revision, entries: entries.filter((entry) => entry.localDate === localDate) }));

function openSheet() {
  const { answer, lastOf } = useRecentFoods();
  const amount = useFoodAmount({ formError: ref(""), saveError: ref(false), lastLogged: lastOf });
  amount.show(rye);
  return { answer, amount, shown: () => amount.amountText.value };
}

beforeAll(() => {
  vi.stubGlobal("window", { setTimeout, clearTimeout });
});

const reached = () => { if (connection.offline) throw new ServerUnreachable(); };

beforeEach(() => {
  log.date = today;
  api.listLogDays.mockImplementation(async () => { reached(); return { today, setupDate: longAgo, loggedDates: [] }; });
  api.getTargets.mockImplementation(async (date: string) => { reached(); return { date, targets: null, firstTargetDate: null }; });
  api.getDayStatus.mockImplementation(async (localDate: string) => { reached(); return { localDate, complete: false, fasting: false }; });
});

afterEach(() => {
  forgetDays();
  setOps([]);
  log.entries = [];
  log.date = "";
  viewed.entries = [];
  ui.toasts = [];
  connection.offline = false;
  vi.clearAllMocks();
});

it("doesn't start at an old day's amount while the recent foods are loading, and moves to the last amount once they're in", async () => {
  dayHolds(row("old", 60, longAgo));
  await loadDay(longAgo);
  const { answer, shown } = openSheet();
  expect(shown()).not.toBe("60");
  answer.value = { foods: [recent(150, today)] };
  await nextTick();
  expect(shown()).toBe("150");
});

it("keeps an amount that was changed before the recent foods came in", async () => {
  const { answer, amount, shown } = openSheet();
  amount.setAmount(75);
  answer.value = { foods: [recent(150, today)] };
  await nextTick();
  expect(shown()).toBe("75");
});

it("starts at an old day's amount logged on this phone, sent or not", async () => {
  await loadDay(longAgo);
  connection.offline = true;
  await saveQuickAdd(input("waiting", 80, longAgo));
  expect(openSheet().shown()).toBe("80");

  setOps([]);
  connection.offline = false;
  const sent = row("sent", 90, longAgo);
  api.addLogEntry.mockResolvedValue(sent);
  dayHolds(sent);
  await saveQuickAdd(input("sent", 90, longAgo));
  await loadDay(longAgo);
  expect(openSheet().shown()).toBe("90");
});

it("keeps the amount a tapped row opened with when the recent foods come in", async () => {
  const { answer, amount, shown } = openSheet();
  amount.show(rye, { amount: 75, unit: "g" });
  answer.value = { foods: [recent(150, today)] };
  await nextTick();
  expect(shown()).toBe("75");
});

it("keeps the amount when a serving it was logged in is removed", async () => {
  const slice = { id: "slice", name: "slice", grams: 35 };
  const { answer, amount, shown } = openSheet();
  answer.value = { foods: [{ ...recent(1, today), unit: "slice" }] };
  amount.show({ ...rye, servings: [slice] });
  expect(shown()).toBe("35");
  api.deleteServing.mockResolvedValue(undefined);
  await amount.dropServing(slice);
  await nextTick();
  expect(shown()).toBe("35");
});

it("starts at the day's later log when an earlier one was just added here", async () => {
  const later = { ...row("later", 230, longAgo), time: "12:00" };
  const added = { ...row("added", 90, longAgo), time: "07:00" };
  api.addLogEntry.mockResolvedValue(added);
  dayHolds(later, added);
  await loadDay(longAgo);
  await saveQuickAdd({ ...input("added", 90, longAgo), time: "07:00" });
  expect(openSheet().shown()).toBe("230");
});

it("keeps a food's usual helping when the last amount was in a serving it no longer has", async () => {
  const { answer, amount, shown } = openSheet();
  amount.show({ ...rye, name: "Chicken breast", usualQuantity: 150 });
  expect(shown()).toBe("150");
  answer.value = { foods: [{ ...recent(1, today), unit: "slice" }] };
  await nextTick();
  expect(shown()).toBe("150");
});

it("still starts at an amount logged every day once today's log is deleted offline", async () => {
  const last = row("last", 150, today);
  log.entries = [last];
  connection.offline = true;
  await removeEntries([last]);
  const { answer, recents, lastOf } = useRecentFoods();
  answer.value = { foods: [recent(150, today)] };
  expect(recents.value.map((food) => food.id)).toEqual(["rye"]);
  expect(lastOf("rye")?.amount).toBe(150);
});

// The recent foods have a log you delete until they're asked for again (#537).
describe("once a log the recent foods have is deleted", () => {
  const yesterday = addDays(today, -1);
  /** Today is loaded and the recent foods are in, both with these logs (newest first). */
  async function loaded(...rows: ReturnType<typeof row>[]) {
    dayHolds(...rows);
    await loadDay(today);
    const foods = useRecentFoods();
    foods.answer.value = { foods: [answered(...rows)], revision };
    return foods;
  }

  it("starts at the amount before it, without a server", async () => {
    const { recents, lastOf } = await loaded(row("last", 999, today), row("before", 80, yesterday), row("first", 60, longAgo));
    expect(lastOf("rye")?.amount).toBe(999);
    connection.offline = true;
    await removeEntries(log.entries);
    expect(lastOf("rye")).toEqual({ amount: 80, unit: "g", earlier: [{ amount: 60, unit: "g" }] });
    expect(recents.value[0]).toMatchObject({ amount: 80, unit: "g" });
  });

  it("starts at the amount before it once the server deleted it, also after the day is read again", async () => {
    const last = row("last", 999, today);
    const { lastOf } = await loaded(last, row("before", 80, yesterday));
    api.deleteLogEntry.mockImplementation(async () => ({ ...last, deletedAt: `${today}T09:00:00Z`, revision: ++revision }));
    await removeEntries(log.entries);
    expect(lastOf("rye")).toEqual({ amount: 80, unit: "g", earlier: [] });
    dayHolds();
    await loadDay(today);
    expect(lastOf("rye")?.amount).toBe(80);
  });

  it("keeps the amount when another log has it", async () => {
    const { lastOf } = await loaded(row("last", 150, today), row("before", 150, yesterday), row("first", 60, longAgo));
    connection.offline = true;
    await removeEntries(log.entries);
    expect(lastOf("rye")).toEqual({ amount: 150, unit: "g", earlier: [{ amount: 60, unit: "g" }] });
  });

  it("starts at the food's usual helping when that was its only log, and still lists it", async () => {
    const { recents, lastOf } = await loaded(row("only", 999, today));
    connection.offline = true;
    await removeEntries(log.entries);
    expect(lastOf("rye")).toBeNull();
    expect(recents.value).toMatchObject([{ id: "rye", amount: 100, unit: "g", earlier: [] }]);
  });

  it("starts at an older amount when all the logs that came with the food are deleted", async () => {
    const many = Array.from({ length: RECENT_LOGS }, (_, n) => ({ ...row(`l${n}`, 500 + n, today), time: `1${RECENT_LOGS - n}:00` }));
    const { lastOf } = await loaded(...many, row("old", 60, longAgo));
    connection.offline = true;
    await removeEntries(log.entries);
    expect(lastOf("rye")).toEqual({ amount: 60, unit: "g", earlier: [] });
  });

  it("starts at a log taken back with Undo again", async () => {
    const { lastOf } = await loaded(row("last", 999, today), row("before", 80, yesterday));
    connection.offline = true;
    await removeEntries(log.entries);
    ui.toasts.at(-1)?.action?.run();
    await vi.waitFor(() => expect(lastOf("rye")?.amount).toBe(999));
  });
});

// What changed on another day after the recent foods came in, on a small server of its own (#537).
describe("once a log moved, was copied or was deleted on another day", () => {
  type Row = Omit<ReturnType<typeof row>, "deletedAt"> & { deletedAt: string | null };
  const inDays = (days: number) => addDays(today, days);
  let rows: Row[] = [];
  const change = (id: string, deletedAt: string | null): Row => {
    const changed = Object.assign(rows.find((each) => each.id === id)!, { deletedAt, revision: ++revision });
    return { ...changed };
  };
  /** The recent foods as the server has them now, `food` last logged at the newest of its rows. */
  const recentFoods = (food = rye) => {
    const live = rows.filter((each) => !each.deletedAt).sort((a, b) => (a.localDate < b.localDate ? 1 : -1));
    return { foods: live.length ? [{ ...answered(...(live as ReturnType<typeof row>[])), ...food }] : [], revision };
  };
  /** Today is open and the recent foods are in. */
  async function open(...held: Row[]) {
    rows = held;
    await loadDay(today);
    const foods = useRecentFoods();
    foods.answer.value = recentFoods();
    return foods;
  }
  const keysOf = (entries: { id: string }[]) => Object.fromEntries(entries.map(({ id }) => [id, `moved-${id}`]));

  beforeEach(() => {
    api.listLogEntries.mockImplementation(async (localDate: string) => {
      reached();
      return { localDate, revision, entries: rows.filter((each) => each.localDate === localDate && !each.deletedAt).map((each) => ({ ...each })) };
    });
    api.deleteLogEntry.mockImplementation(async (id: string) => { reached(); return change(id, `${today}T09:00:00Z`); });
    api.restoreLogEntry.mockImplementation(async (id: string) => { reached(); return change(id, null); });
    api.copyLogEntries.mockImplementation(async (body: { localDate: string; items: { id: string; idempotencyKey: string }[] }) => {
      reached();
      const copies = body.items.map((item) => row(item.idempotencyKey, rows.find((each) => each.id === item.id)!.amount, body.localDate));
      rows.push(...copies);
      return { entries: copies.map((each) => ({ ...each })) };
    });
  });

  it.each([1, -1, -3])("starts at the amount of a log moved %i days", async (days) => {
    const { lastOf } = await open(row("last", 150, today), row("before", 80, inDays(-7)));
    const moved = [...log.entries];
    await moveSelected(moved, inDays(days), keysOf(moved));
    expect(log.entries).toEqual([]);
    expect(lastOf("rye")?.amount).toBe(150);
    connection.offline = true;
    expect(lastOf("rye")?.amount).toBe(150);
  });

  it("starts at the amount of its only log after a move", async () => {
    const { recents, lastOf } = await open(row("only", 150, today));
    const moved = [...log.entries];
    await moveSelected(moved, inDays(1), keysOf(moved));
    expect(lastOf("rye")?.amount).toBe(150);
    expect(recents.value).toMatchObject([{ id: "rye", amount: 150 }]);
  });

  it("starts at the amount of a log moved offline, waiting and once sent", async () => {
    const { lastOf } = await open(row("last", 150, today), row("before", 80, inDays(-7)));
    const moved = [...log.entries];
    connection.offline = true;
    await moveSelected(moved, inDays(1), keysOf(moved));
    expect(lastOf("rye")?.amount).toBe(150);
    connection.offline = false;
    await sendQueue();
    expect(rows.map((each) => [each.localDate, Boolean(each.deletedAt)])).toContainEqual([inDays(1), false]);
    expect(lastOf("rye")?.amount).toBe(150);
  });

  it("starts at the amount of a copy whose original is deleted", async () => {
    const { lastOf } = await open(row("last", 150, today), row("before", 80, inDays(-7)));
    const copied = [...log.entries];
    await copySelected(copied, inDays(2), keysOf(copied));
    await removeEntries(copied);
    expect(lastOf("rye")?.amount).toBe(150);
  });

  it("starts at the amount of a log whose move is undone", async () => {
    const { lastOf } = await open(row("last", 150, today), row("before", 80, inDays(-7)));
    const moved = [...log.entries];
    const result = await moveSelected(moved, inDays(1), keysOf(moved));
    if (!result.ok) throw new Error("not moved");
    await undoMove(result.move);
    expect(lastOf("rye")?.amount).toBe(150);
  });

  it("doesn't start at a log this phone read that was deleted elsewhere before the recent foods came in", async () => {
    const foods = await open(row("last", 999, inDays(-3)), row("before", 80, inDays(-7)));
    await loadDay(inDays(-3));
    await loadDay(today);
    change("id-last", `${today}T09:00:00Z`);
    foods.answer.value = recentFoods();
    expect(foods.lastOf("rye")?.amount).toBe(80);
  });

  it("starts at the amount of a log moved to a day that then opens without a server, unread", async () => {
    const { lastOf } = await open(row("last", 150, today), row("before", 80, inDays(-7)));
    const moved = [...log.entries];
    await moveSelected(moved, inDays(5), keysOf(moved));
    connection.offline = true;
    await loadDay(inDays(5));
    expect(viewed).toMatchObject({ date: inDays(5), missing: true });
    expect(lastOf("rye")?.amount).toBe(150);
  });

  it("starts at a log made elsewhere on a day this phone read before", async () => {
    const { answer, lastOf } = await open(row("before", 80, inDays(-7)));
    await loadDay(inDays(-3));
    await loadDay(today);
    rows.push(row("elsewhere", 150, inDays(-3)));
    answer.value = recentFoods();
    expect(lastOf("rye")?.amount).toBe(150);
  });

  it("lists the amount of a log copied to another day at once", async () => {
    const { recents } = await open(row("last", 150, today), row("before", 80, inDays(-7)));
    await loadDay(inDays(-7));
    expect(recents.value[0].amount).toBe(150);
    const copied = [...viewed.entries];
    await copySelected(copied, inDays(1), keysOf(copied));
    expect(recents.value[0].amount).toBe(80);
  });

  it("starts at the same usual helping from Recent and from search when its only log is deleted", async () => {
    const oil = { ...rye, name: "Olive oil", usualQuantity: 10 };
    const { answer, recents, lastOf } = await open(row("only", 999, today));
    answer.value = recentFoods(oil);
    await removeEntries(log.entries);
    const amount = useFoodAmount({ formError: ref(""), saveError: ref(false), lastLogged: lastOf });
    amount.show(oil);
    expect(amount.amountText.value).toBe("10");
    expect(recents.value[0]).toMatchObject({ amount: 10, unit: "g" });
  });
});
