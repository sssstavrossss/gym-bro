import { describe, expect, it } from "vitest";
import type { RecentFood, RecentLog } from "../src/api";
import type { CatalogFood } from "../src/lib/foodAmount";
import {
  amountForRecent,
  beginOffRequest,
  canAskOpenFoodFacts,
  finishOffRequest,
  idleOff,
  isMyFood,
  lastAmountFor,
  lastLogged,
  missingKcalEditorSeed,
  missingKcalNotice,
  myFoodsEmptyDetail,
  myFoodsEmptyTitle,
  offFailureCopy,
  withBrand,
  packagedBesideLocal,
  quickAddName,
  recentAddBody,
  recentEmptyDetail,
  recentEmptyTitle,
  recentSubtitle,
  startAmount,
  RECENT_FOODS,
  RECENT_LOGS,
  typeForLocalSearch,
} from "../src/lib/foodSheet";
import type { HeldEntry } from "../src/state/log";

const oats: CatalogFood = {
  id: "oats",
  source: "mvt",
  name: "Fictional oats",
  nameEn: null,
  basis: "g",
  nutrientBasis: "per_100",
  kcalPer100: 165,
  proteinPer100: 13,
  fatPer100: 7,
  carbsPer100: 14,
  servingQuantity: 40,
  servingLabel: "serving",
  pieceQuantity: null,
  pieceLabel: null,
};

const base = {
  foodId: "oats",
  name: "Fictional oats",
  amount: 180,
  unit: "g",
  kcal: 297,
  protein: 23.4,
  fat: 12.6,
  carbs: 25.2,
  timeZone: "Europe/Oslo",
  idempotencyKey: "key-1",
};

describe("the amount logged last time (#527)", () => {
  const held = (id: string, time: string, amount: number, more: Partial<HeldEntry> = {}) =>
    ({ id, foodId: "oats", localDate: "2026-11-09", time, amount, unit: "g", sure: false, ...more }) as HeldEntry;
  const recent = { id: "oats", amount: 60, unit: "g", loggedAt: "2026-11-09T08:00:00", earlier: [{ amount: 40, unit: "g" }] } as RecentFood;

  it("is the phone's own log when the recents don't have it yet", () => {
    expect(lastLogged("oats", [recent], [held("a", "12:00", 230), held("b", "12:00", 170)])).toEqual({
      amount: 170,
      unit: "g",
      earlier: [{ amount: 230, unit: "g" }, { amount: 60, unit: "g" }, { amount: 40, unit: "g" }],
    });
    expect(lastLogged("oats", [], [held("a", "12:00", 230)])).toEqual({ amount: 230, unit: "g", earlier: [] });
    expect(lastLogged("oats", [], [held("a", "23:00", 230, { localDate: "2026-11-08" }), held("b", "07:00", 170)])?.amount).toBe(170);
  });

  it("is the recents' when another phone logged later", () => {
    const later = { ...recent, loggedAt: "2026-11-09T13:00:00" };
    expect(lastLogged("oats", [later], [held("a", "12:00", 230)])).toEqual({ amount: 60, unit: "g", earlier: [{ amount: 40, unit: "g" }] });
  });

  /** As many recents as the server gives, none of them oats, the oldest at `loggedAt`. */
  const full = (loggedAt: string) =>
    Array.from({ length: RECENT_FOODS }, (_, n) => ({ ...recent, id: `food-${n}`, loggedAt: n < RECENT_FOODS - 1 ? "2026-11-10T08:00:00" : loggedAt }));

  it("isn't an old day's when the recents are full without the food: it may have been logged since", () => {
    const old = held("a", "12:00", 500, { localDate: "2026-10-01" });
    expect(lastLogged("oats", full("2026-11-09T08:00:00"), [old])).toBeNull();
    expect(lastLogged("oats", full("2026-11-09T08:00:00"), [held("b", "12:00", 230), old])?.amount).toBe(230);
  });

  it("is an old day's when the recents have room left: every food logged is in them (#535)", () => {
    expect(lastLogged("oats", full("2026-11-09T08:00:00").slice(1), [held("a", "12:00", 500, { localDate: "2026-10-01" })])?.amount).toBe(500);
  });

  it("is a log made on this phone or for today, whatever the recents leave out (#535)", () => {
    const old = held("a", "12:00", 230, { localDate: "2026-11-08", sure: true });
    expect(lastLogged("oats", full("2026-11-09T08:00:00"), [old])?.amount).toBe(230);
    expect(lastLogged("oats", null, [old])?.amount).toBe(230);
    // The recents know of a later one.
    expect(lastLogged("oats", [recent], [old])?.amount).toBe(60);
  });

  it("isn't an old day's while the recents are missing, unless an earlier log made on this phone counts (#535)", () => {
    const old = held("a", "12:00", 500);
    expect(lastLogged("oats", null, [old])).toBeNull();
    expect(lastLogged("oats", null, [old, held("b", "07:00", 90, { sure: true })])?.amount).toBe(500);
    expect(lastLogged("oats", null, [old, held("b", "13:00", 90, { sure: true })])?.amount).toBe(90);
  });

  describe("with the food's last logs in the recents (#537)", () => {
    const entry = (id: string, date: string, time: string, amount: number): RecentLog => ({ id, localDate: date, time, amount, unit: "g", revision: 1 });
    const listing = (...logs: RecentLog[]) => ({ ...recent, amount: logs[0].amount, loggedAt: `${logs[0].localDate}T${logs[0].time}:00`, logs });
    const both = listing(entry("a", "2026-11-09", "12:00", 60), entry("b", "2026-11-09", "08:00", 40));

    it("is the phone's own row of a log that was edited since", () => {
      expect(lastLogged("oats", [both], [held("a", "12:00", 75)])).toEqual({ amount: 75, unit: "g", earlier: [{ amount: 40, unit: "g" }] });
      expect(lastLogged("oats", [both], [held("a", "07:00", 60)])).toEqual({ amount: 40, unit: "g", earlier: [{ amount: 60, unit: "g" }] });
    });

    it("is a log on this phone from before a deleted one", () => {
      expect(lastLogged("oats", [both], [held("c", "10:00", 90)], ({ id }) => id === "a")).toEqual({ amount: 90, unit: "g", earlier: [{ amount: 40, unit: "g" }] });
    });

    it("isn't an old day's once every log listed is deleted, when there may be more", () => {
      const more = listing(...Array.from({ length: RECENT_LOGS }, (_, n) => entry(`l${n}`, "2026-11-09", `1${RECENT_LOGS - n}:00`, 60)));
      expect(lastLogged("oats", [more], [held("old", "12:00", 500, { localDate: "2026-10-01" })], () => true)).toEqual({ amount: 40, unit: "g", earlier: [] });
    });
  });

  it("leaves out other foods, quick adds and what the server refused", () => {
    const others = [held("a", "12:00", 1, { foodId: "rye" }), held("b", "12:01", 2, { foodId: null }), held("c", "12:02", 3, { queued: "failed" })];
    expect(lastLogged("oats", [recent], others)?.amount).toBe(60);
    expect(lastLogged("oats", [], others)).toBeNull();
    expect(lastLogged("oats", null, others.map((row) => ({ ...row, sure: true })))).toBeNull();
  });
});

describe("recents", () => {
  it("one tap on today logs the last amount and unit and does not invent a clock time", () => {
    const result = recentAddBody({ ...base, date: "2026-11-09", today: "2026-11-09", pickedTime: null });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.body.foodId).toBe("oats");
    expect(result.body.amount).toBe(180);
    expect(result.body.unit).toBe("g");
    expect(result.body.time).toBeNull();
    expect(result.body.localDate).toBe("2026-11-09");
    expect(result.body.kcal).toBe(297);
  });

  it("keeps a time the person already picked today", () => {
    const result = recentAddBody({ ...base, date: "2026-11-09", today: "2026-11-09", pickedTime: "07:30" });
    expect(result.ok && result.body.time).toBe("07:30");
  });

  it("a past day does not default the time to now", () => {
    const blocked = recentAddBody({ ...base, date: "2026-11-08", today: "2026-11-09", pickedTime: null });
    expect(blocked).toEqual({ ok: false, needTime: true });
    const picked = recentAddBody({ ...base, date: "2026-11-08", today: "2026-11-09", pickedTime: "08:15" });
    expect(picked.ok && picked.body.time).toBe("08:15");
    expect(picked.ok && picked.body.amount).toBe(180);
    expect(picked.ok && picked.body.unit).toBe("g");
  });

  it("starts a food never logged at its size, else its usual amount, else 100 (#265)", () => {
    const plain = { ...oats, servingQuantity: null, servingLabel: null };
    expect(startAmount({ ...plain, usualQuantity: 40 })).toEqual({ amount: "40", unit: "g" });
    expect(startAmount({ ...plain, basis: "ml", usualQuantity: 200 })).toEqual({ amount: "200", unit: "ml" });
    // A shop product whose label may be per 100 g or per 100 ml.
    expect(startAmount({ ...plain, nutrientBasis: "unconfirmed", usualQuantity: 12.5 })).toEqual({ amount: "12.5", unit: "g" });
    expect(startAmount({ ...plain, usualQuantity: null })).toEqual({ amount: "100", unit: "g" });
    // One kept on the phone from before the server sent it.
    expect(startAmount(plain)).toEqual({ amount: "100", unit: "g" });
    // A serving this person added, and the last amount logged, come first.
    const own = { ...plain, usualQuantity: 40, servings: [{ id: "slice", name: "slice", grams: 35 }] };
    expect(startAmount(own)).toEqual({ amount: "1", unit: "slice" });
    expect(amountForRecent({ ...plain, usualQuantity: 40 }, 60, "g")).toEqual({ amount: "60", unit: "g" });
  });

  it("shows the last amount and unit on the row", () => {
    expect(amountForRecent(oats, 180, "g")).toEqual({ amount: "180", unit: "g" });
    expect(recentSubtitle(oats, 180, "g")).toBe("180 g · 297 kcal · P23.4 F12.6 C25.2");
    expect(recentSubtitle(oats, 1, "serving")).toBe("1 serving (40 g) · 66 kcal · P5.2 F2.8 C5.6");
    expect(recentSubtitle(oats, 180, "g", "oz")).toBe("6.3 oz · 297 kcal · P23.4 F12.6 C25.2");
    expect(recentSubtitle(oats, 1, "serving", "oz")).toBe("1 serving (1.4 oz) · 66 kcal · P5.2 F2.8 C5.6");
    const sliced = {
      ...oats,
      servingQuantity: null,
      servingLabel: null,
      servings: [{ id: "slice", name: "slice", grams: 35 }],
    };
    expect(amountForRecent(sliced, 1, "slice")).toEqual({ amount: "1", unit: "slice" });
    expect(recentSubtitle(sliced, 1, "slice")).toBe("1 slice (35 g) · 58 kcal · P4.6 F2.5 C4.9");
    expect(amountForRecent({ ...sliced, servings: [] }, 1, "slice")).toEqual({ amount: "100", unit: "g" });
    expect(lastAmountFor(sliced, 2, "slice")).toEqual({ amount: "2", unit: "slice" });
    expect(lastAmountFor({ ...sliced, servings: [] }, 1, "slice")).toBeNull();
    expect(lastAmountFor(oats, 0, "g")).toBeNull();
    expect(recentEmptyTitle).toBe("Nothing here yet");
    expect(recentEmptyDetail).toContain("last amount");
  });
});

describe("Open Food Facts on demand", () => {
  it("searches local foods while typing and calls Open Food Facts only when asked", () => {
    const typed = typeForLocalSearch(idleOff(), "skyr");
    expect(typed.status).toBe("idle");
    expect(typed.results).toEqual([]);
    expect(canAskOpenFoodFacts("s")).toBe(false);
    expect(beginOffRequest(typeForLocalSearch(idleOff(), "s"))).toBeNull();
    const asked = beginOffRequest(typed);
    expect(asked?.status).toBe("loading");
    expect(asked?.query).toBe("skyr");
  });

  it("keeps the typed query when the outside search fails", () => {
    const loading = beginOffRequest(typeForLocalSearch(idleOff<{ id: string }>(), "skyr"));
    expect(loading).not.toBeNull();
    const failed = finishOffRequest(loading!, {
      query: "skyr",
      status: "rate_limited",
      missingKcal: 4,
      results: [{ id: "x" }],
    });
    expect(failed.query).toBe("skyr");
    expect(failed.status).toBe("rate_limited");
    expect(failed.results).toEqual([]);
    expect(failed.missingKcal).toBe(0);
    const down = finishOffRequest({ ...loading!, status: "loading" }, {
      query: "skyr",
      status: "unavailable",
      missingKcal: 0,
      results: [],
    });
    expect(down.query).toBe("skyr");
    expect(offFailureCopy("rate_limited")).toEqual(offFailureCopy("unavailable"));
    expect(offFailureCopy("unavailable").retry).toBe("Try again");
    expect(offFailureCopy("unavailable").quickAdd).toBe("Quick add instead");
    expect(offFailureCopy("rate_limited").title).toBe("Can't reach the food database");
  });

  it("ignores a late outside response after the query changed", () => {
    const started = beginOffRequest(typeForLocalSearch(idleOff<{ id: string }>(), "skyr"));
    if (!started) throw new Error("expected a request");
    const next = typeForLocalSearch(started, "skyrr");
    const late = finishOffRequest(next, { query: "skyr", status: "ok", missingKcal: 1, results: [{ id: "old" }] });
    expect(late.query).toBe("skyrr");
    expect(late.status).toBe("idle");
    expect(late.results).toEqual([]);
  });

  it("keeps local rows and reports products skipped for missing calories", () => {
    const local = [{ id: "local-1" }];
    const beside = packagedBesideLocal(local, [{ id: "local-1" }, { id: "off-1" }, { id: "" }]);
    expect(beside).toEqual([{ id: "off-1" }]);
    const done = finishOffRequest(beginOffRequest(typeForLocalSearch(idleOff<{ id: string }>(), "bar"))!, {
      query: "bar",
      status: "ok",
      missingKcal: 2,
      results: beside,
    });
    expect(done.status).toBe("ok");
    expect(done.missingKcal).toBe(2);
    expect(done.results).toEqual([{ id: "off-1" }]);
    expect(done.query).toBe("bar");
    expect(missingKcalNotice).toBe("Not shown: missing calories → create my food");
    expect(quickAddName("", "bar")).toBe("bar");
    expect(quickAddName("Already named", "bar")).toBe("Already named");
    expect(missingKcalEditorSeed("  skyr bar  ")).toEqual({ name: "skyr bar" });
    expect(Object.keys(missingKcalEditorSeed("skyr bar") ?? {})).toEqual(["name"]);
    expect(missingKcalEditorSeed("   ")).toBeNull();
  });
});

describe("my foods", () => {
  it("marks an owned food and keeps the brand beside the detail", () => {
    expect(isMyFood({ source: "custom", owned: true })).toBe(true);
    expect(isMyFood({ source: "mvt" })).toBe(false);
    expect(withBrand("Northbar", "per serving · 180 kcal · P20 F4 C8")).toBe("Northbar · per serving · 180 kcal · P20 F4 C8");
    expect(withBrand(null, "per 100 g · 100 kcal · P1 F1 C1")).toBe("per 100 g · 100 kcal · P1 F1 C1");
    expect(myFoodsEmptyTitle).toBe("No foods of your own yet");
    expect(myFoodsEmptyDetail).toContain("Only you see them");
  });
});
