import { describe, expect, it } from "vitest";
import type { CardWeek, WeekProtein } from "../src/api";
import { hasProtein, lineWeeks, proteinBars, proteinTile, proteinWords, reached } from "../src/lib/protein";
import { trainingInfo } from "../src/lib/trainingCard";

const day = (state: WeekProtein["days"][number]["state"], grams: number | null = null) => ({ state, grams });
const protein = (values: Partial<WeekProtein> = {}): WeekProtein => ({
  grams: 148, perKg: 1.8, target: 164, counted: 5,
  days: [day("hit", 170), day("short", 100), day("hit", 160), day("none"), day("hit", 150), day("today", 82), day("coming")],
  ...values,
});
const week = (start: string, values?: WeekProtein): CardWeek => ({
  start, workouts: 0, planned: null, needed: 2, met: false, sets: 0, volumeKg: 0, seconds: 0, cardioSeconds: 0, records: 0, protein: values,
});
const none = day("none");

describe("this week's protein tile", () => {
  it("says the average, per kg and target, and names the week's days from its first", () => {
    const tile = proteinTile("2026-12-07", protein(), true, 30);
    expect(tile).toMatchObject({ value: "148 g", sub: "1.8 g/kg", target: "target 164 g" });
    expect(tile.label).toBe("Protein, 148 of 164 g a day, 1.8 g/kg, reached on 3 of 4 days logged");
    expect(tile.days.map((row) => row.letter).join("")).toBe("MTWTFSS");
    expect(proteinTile("2026-12-10", protein(), true, 30).days.map((row) => row.letter).join("")).toBe("TFSSMTW");
  });

  it("stands each day against the tallest and the target, with no height for a day without food or to come", () => {
    const tile = proteinTile("2026-12-07", protein(), true, 30);
    // 164 × 1.12 = 183.7 g is the scale's top, over the biggest day.
    expect(tile.days.map((row) => row.px)).toEqual([28, 16, 26, 0, 24, 13, 0]);
    expect(tile.targetPx).toBe(27);
    // A day far over the target takes the scale, and the target comes down.
    expect(proteinTile("2026-12-07", protein({ days: [day("hit", 300), none, none, none, none, none, none] }), true, 30)).toMatchObject({ targetPx: 16 });
  });

  it("says why there's no average", () => {
    const empty = protein({ grams: null, perKg: null, days: Array.from({ length: 7 }, () => none) });
    expect(proteinTile("2026-12-07", empty, true, 30)).toMatchObject({ value: "–", sub: "no full day yet" });
    expect(proteinTile("2026-12-07", empty, false, 30)).toMatchObject({ value: "–", sub: "not enough logged" });
    expect(proteinTile("2026-12-07", empty, false, 30).label).toBe("Protein, target 164 g a day, not enough logged, reached on 0 of 0 days logged");
    // A week before the first target.
    expect(proteinTile("2026-12-07", null, false, 30)).toMatchObject({ value: "–", sub: "not enough logged", target: "", targetPx: null, label: "Protein, not enough logged" });
  });

  it("leaves per kg out without a weigh-in", () => {
    expect(proteinTile("2026-12-07", protein({ perKg: null }), true, 30).sub).toBe("");
    expect(proteinWords("2026-12-07", protein({ perKg: null }), false)).toBe("Week of 7 Dec · 148 g a day");
  });
});

describe("protein's weeks on the chart", () => {
  const weeks = [week("2026-11-23"), week("2026-11-30", protein({ grams: 147.6 })), week("2026-12-07", protein({ grams: 147, target: 170 })), week("2026-12-14", protein({ grams: null }))];

  it("draws each week against its own target, reached from 90% of it", () => {
    expect(proteinBars(weeks, "2026-12-02", "2026-12-20", "2026-12-16")).toEqual([
      { start: "2026-11-30", value: 147.6, target: 164, met: true, now: false },
      { start: "2026-12-07", value: 147, target: 170, met: false, now: false },
      { start: "2026-12-14", value: 0, target: 164, met: false, now: true },
    ]);
    expect(reached(protein({ grams: 148, target: 164 }))).toBe(true);
    expect(reached(protein({ grams: 147, target: 164 }))).toBe(false);
  });

  it("words a held week", () => {
    expect(proteinWords("2026-12-07", protein(), true)).toBe("Week of 7 Dec · 148 g a day, 1.8 g/kg");
    expect(proteinWords("2026-12-07", undefined, true)).toBe("Week of 7 Dec · no full day yet");
  });

  it("is only there for an answer that says how a week went", () => {
    expect(hasProtein([week("2026-11-23")])).toBe(false);
    expect(hasProtein(weeks)).toBe(true);
    expect(lineWeeks(weeks).map((row) => row.start)).toEqual(["2026-11-30", "2026-12-07", "2026-12-14"]);
  });
});

it("says the protein sentences only where the card shows protein", () => {
  expect(trainingInfo("strength", false)).not.toContain("protein");
  expect(trainingInfo("strength", true)).toContain("dotted across a week with fewer than 4 days logged. The band under the chart");
  expect(trainingInfo("week", false)).not.toContain("Protein");
  expect(trainingInfo("week", true)).toContain("A day is full at 90% of the target or more");
  expect(trainingInfo("week", true)).toContain("under half your calories");
});
