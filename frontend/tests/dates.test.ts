import { describe, expect, it } from "vitest";
import { iso, periodLabel, todayIso } from "../src/lib/dates";

describe("todayIso", () => {
  it("is the real local date", () => {
    expect(todayIso()).toBe(iso(new Date()));
    expect(todayIso()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("periodLabel", () => {
  it("is spanLabel within a year, and gives both years across one", () => {
    expect(periodLabel("2026-11-03", "2026-11-09")).toBe("3 – 9 Nov");
    expect(periodLabel("2026-06-06", "2026-12-05")).toBe("6 Jun – 5 Dec");
    expect(periodLabel("2025-12-06", "2026-12-05")).toBe("6 Dec 2025 – 5 Dec 2026");
  });
});
