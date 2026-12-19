import { describe, expect, it } from "vitest";
import type { PlanWeekLine } from "../src/api";
import { amountText, lineLabel, linesRoom, pipsOf, planLines, PLAN_LINES } from "../src/lib/planLines";

// Your plans this week (docs/training.md → Your plans this week). The week of Mon 14 Dec; today is Fri 18 Dec.
const TODAY = "2026-12-18";
const line = (patch: Partial<PlanWeekLine>): PlanWeekLine => ({
  planId: "p1", name: null, split: "upper_lower", kind: "gym", main: true, unit: "sets",
  days: ["2026-12-14", "2026-12-15", "2026-12-17", "2026-12-18"], done: 3, extra: 0, planned: 48, amount: 34, ...patch,
});

describe("a plan's dots", () => {
  it("fills a dot for each workout done, then marks the rest by their day", () => {
    expect(pipsOf(line({}), TODAY)).toEqual(["done", "done", "done", "today"]);
    // Two done: the earliest days take them; Thursday passed without its workout.
    expect(pipsOf(line({ done: 2 }), TODAY)).toEqual(["done", "done", "passed", "today"]);
    expect(pipsOf(line({ days: ["2026-12-15", "2026-12-17", "2026-12-20"], done: 1 }), TODAY)).toEqual(["done", "passed", "coming"]);
  });

  it("adds a small dot for each extra and each workout past the plan's days, up to a few", () => {
    expect(pipsOf(line({ done: 4, extra: 1 }), TODAY)).toEqual(["done", "done", "done", "done", "extra"]);
    expect(pipsOf(line({ days: ["2026-12-15"], done: 2 }), TODAY)).toEqual(["done", "extra"]);
    expect(pipsOf(line({ days: [], done: 0, extra: 9 }), TODAY)).toHaveLength(PLAN_LINES.extraDots);
  });

  it("has no today in a past week", () => {
    expect(pipsOf(line({ done: 1 }), "2026-12-25")).toEqual(["done", "passed", "passed", "passed"]);
  });
});

describe("a plan's amount", () => {
  it("says sets or minutes against what was planned, over it too", () => {
    expect(amountText(line({}))).toBe("34 of 48 sets");
    expect(amountText(line({ amount: 34.5 }))).toBe("34.5 of 48 sets");
    expect(amountText(line({ unit: "min", amount: 142, planned: 140 }))).toBe("142 of 140 min");
  });

  it("says just what got done when life took every day", () => {
    expect(amountText(line({ unit: "min", amount: 25, planned: 0, days: [] }))).toBe("25 min");
  });

  it("reads the whole line out", () => {
    expect(lineLabel("Upper / Lower", line({}))).toBe("Upper / Lower: 3 of 4 workouts, 34 of 48 sets");
    expect(lineLabel("10K base", line({ unit: "min", days: ["2026-12-15", "2026-12-17", "2026-12-20"], done: 1, extra: 1, planned: 145, amount: 65 })))
      .toBe("10K base: 1 of 3 workouts and 1 extra, 65 of 145 minutes");
    expect(lineLabel("Running", line({ unit: "min", days: [], done: 1, planned: 0, amount: 40 }))).toBe("Running: 1 workout, none planned, 40 minutes");
  });
});

describe("the week's lines", () => {
  it("names each plan as the app does and checks a finished one", () => {
    const views = planLines([
      line({ done: 4, amount: 48 }),
      line({ planId: "p2", name: "10K base", kind: "cardio", split: "custom", unit: "min", main: false, days: ["2026-12-15"], done: 0, planned: 40, amount: 0 }),
      line({ planId: "p3", name: null, kind: "mobility", split: "custom", unit: "min", main: false, days: ["2026-12-14"], done: 1, planned: 15, amount: 20 }),
    ], TODAY);
    expect(views.map((view) => [view.name, view.finished, view.amount])).toEqual([
      ["Upper / Lower", true, "48 of 48 sets"],
      ["10K base", false, "0 of 40 min"],
      ["Mobility", true, "20 of 15 min"],
    ]);
  });

  it("keeps room for the most lines any week has", () => {
    expect(linesRoom([{ plans: [line({})] }, {}, { plans: [line({}), line({ planId: "p2" })] }])).toBe(2);
    expect(linesRoom([])).toBe(0);
  });
});
