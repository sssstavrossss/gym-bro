import { describe, expect, it } from "vitest";
import type { CardWeek, LiftPoint, TrainingNumbersResponse } from "../src/api";
import { cardDays, type CardDay } from "../src/lib/trainingCard";
import { NUMBERS } from "../src/lib/trainingNumbers";
import {
  countedLifts, groupWeights, heatOf, lastTrained, liftBests, liftRows, liftWeights, muscleGrid, muscleShares, phaseRow, phaseRuns, rowName,
  strengthSeries, strengthSummary, tileBars, tileValue, toneOf, usualWeeks, weekPeriod, weekTiles, windowChange,
} from "../src/lib/trainingPages";

const point = (date: string, value: number): LiftPoint => ({ date, value, likely: 2, kg: value, reps: 1, rir: 0, bodyKg: null });
const week = (start: string, values: Partial<CardWeek> = {}): CardWeek => ({
  start, workouts: 0, planned: null, needed: 2, met: false, sets: 0, volumeKg: 0, seconds: 0, cardioSeconds: 0, records: 0, ...values,
});
const MUSCLES = {
  squat: { main: ["quadriceps"], helping: ["glutes", "hamstrings"] },
  bench: { main: ["chest"], helping: ["triceps", "shoulders"] },
  press: { main: ["shoulders"], helping: ["triceps"] },
  curl: { main: ["biceps"], helping: [] },
};

function answer(lifts: TrainingNumbersResponse["lifts"], from = "2026-11-02", to = "2026-11-29"): TrainingNumbersResponse {
  return {
    range: "all", from, to, earliest: from, plan: null, weeks: [], run: { kind: "free", weeks: 0, pauses: 0, thisWeekDone: 0, thisWeekNeeded: 2 },
    lifts, names: { squat: "Barbell Squat", bench: "Bench Press", press: "Military Press", curl: "Curl" }, bigThree: [], picks: [], sex: null,
    relative: [], vo2: [], muscles: MUSCLES, phases: [],
  };
}

const lifts = [
  { exerciseId: "squat", bodyWeight: false, points: [point("2026-11-02", 100), point("2026-11-09", 110), point("2026-11-12", 99), point("2026-11-23", 105)] },
  { exerciseId: "bench", bodyWeight: false, points: [point("2026-11-04", 80), point("2026-11-18", 76)] },
  { exerciseId: "curl", bodyWeight: false, points: [point("2026-11-05", 30)] },
];
const days = cardDays(answer(lifts));

describe("Strength", () => {
  it("counts a lift done twice or more, and weighs it by how it works a muscle", () => {
    const counted = countedLifts(answer(lifts));
    expect(counted).toEqual(["squat", "bench"]);
    expect(liftWeights(null, counted, MUSCLES)).toEqual({ squat: 1, bench: 1 });
    expect(liftWeights("quadriceps", counted, MUSCLES)).toEqual({ squat: 1 });
    expect(liftWeights("triceps", ["bench", "press"], MUSCLES)).toEqual({ bench: NUMBERS.card.strength.helping, press: NUMBERS.card.strength.helping });
    // A group takes each lift at its most: the press is a main shoulder lift.
    expect(groupWeights(["chest", "shoulders", "triceps"], ["bench", "press"], MUSCLES)).toEqual({ bench: 1, press: 1 });
  });

  it("reads each lift against its best, holding the week's best so a light day doesn't dip the line", () => {
    const bests = liftBests(days);
    expect(bests.get("squat")).toEqual({ value: 110, date: "2026-11-09" });
    const series = strengthSeries(days, { squat: 1 }, bests).filter((day) => day.value != null);
    expect(series.map((day) => day.date)).toEqual(["2026-11-02", "2026-11-09", "2026-11-12", "2026-11-23"]);
    // 12 Nov's 99 is within 7 days of 9 Nov's 110, so the squat still reads its best.
    expect(series.map((day) => Math.round(day.value! * 10) / 10)).toEqual([90.9, 100, 100, 95.5]);
    // Both lifts, weighted alike: on 18 Nov the squat holds 100% (its 12 Nov) and the bench is at 95%.
    const both = strengthSeries(days, { squat: 1, bench: 1 }, bests);
    expect(both.find((day) => day.date === "2026-11-18")!.value).toBeCloseTo(97.5, 6);
  });

  it("drops a lift from the line once it's 8 weeks old", () => {
    const long = cardDays(answer([
      { exerciseId: "squat", bodyWeight: false, points: [point("2026-09-01", 100), point("2026-12-01", 90)] },
      { exerciseId: "bench", bodyWeight: false, points: [point("2026-09-02", 50), point("2026-09-03", 80)] },
    ], "2026-09-01", "2026-12-01"));
    const series = strengthSeries(long, { squat: 1, bench: 1 }, liftBests(long));
    // On 1 Dec the bench is three months old, so only the squat counts.
    expect(series.at(-1)!.value).toBeCloseTo(90, 6);
  });

  it("shades the map by % of best, idle with nothing lately", () => {
    expect(toneOf(null)).toBe("idle");
    expect(toneOf(80)).toBe("t1");
    expect(toneOf(91)).toBe("t2");
    expect(toneOf(95)).toBe("t3");
    expect(toneOf(100)).toBe("t4");
    const shares = muscleShares(days, ["quadriceps", "chest", "biceps", "calves"], ["squat", "bench"], MUSCLES, liftBests(days), "2026-11-29");
    expect(Math.round(shares.quadriceps!)).toBe(95);
    expect(shares.chest).toBeCloseTo(95, 6);
    // The curl is done once, so it isn't counted; no lift works the calves.
    expect(shares.biceps).toBeNull();
    expect(shares.calves).toBeNull();
    expect(muscleShares(days, ["quadriceps"], ["squat"], MUSCLES, liftBests(days), "2027-03-01").quadriceps).toBeNull();
  });

  it("sums up a picked muscle's week, or when it was last trained", () => {
    const full = strengthSeries(days, { squat: 1 }, liftBests(days));
    const base = { window: full, full, muscle: "quadriceps", today: "2026-11-29", gap: null };
    const busy = strengthSummary({ ...base, week: week("2026-11-23", { muscles: { quadriceps: { sets: 7.5, days: 2 } } }), lastTrained: "2026-11-23" });
    expect(busy.note).toBe("2× this week · 7.5 sets");
    expect(busy.best).toBe("12 Nov");
    expect(Math.round(busy.change * 10) / 10).toBe(4.5);
    expect(strengthSummary({ ...base, week: null, lastTrained: "2026-11-23" }).note).toBe("Last trained 6 days ago");
    expect(strengthSummary({ ...base, today: "2026-12-29", week: null, lastTrained: "2026-11-23" }).note).toBe("Last trained 5 weeks ago");
    expect(strengthSummary({ ...base, week: null, lastTrained: null }).note).toBe("Not trained yet");
    expect(lastTrained(days, "chest", MUSCLES)).toBe("2026-11-18");
  });

  it("says how you're doing against before your last break", () => {
    const full = strengthSeries(days, { squat: 1 }, liftBests(days));
    const summary = strengthSummary({ window: full, full, muscle: null, week: null, lastTrained: null, today: "2026-11-29", gap: { start: "2026-11-13", short: "10d" } });
    expect(summary.note).toBe("Back to 95% of before your 10d break");
    expect(summary.best).toBeNull();
    const up = strengthSummary({ window: full.slice(0, 11), full, muscle: null, week: null, lastTrained: null, today: "2026-11-29", gap: { start: "2026-11-05", short: "4d" } });
    expect(up.note).toBe("+10% on before your 4d break");
  });

  it("gives a line's change over the window, the phases under the chart, and the diet row", () => {
    const full = strengthSeries(days, { squat: 1 }, liftBests(days));
    expect(windowChange(full)).toBe("+5%");
    expect(windowChange([])).toBe("–");
    const phases = [
      { kind: "maintain" as const, from: "2026-10-01", to: "2026-11-08" },
      { kind: "cut" as const, from: "2026-11-09", to: "2026-11-25" },
      { kind: "maintain" as const, from: "2026-11-26", to: "2026-11-29" },
    ];
    const dates = days.map((day) => day.date).slice(0, 10);
    expect(phaseRuns(dates, phases, 4)).toEqual([{ kind: "maintain", left: 0, width: 28 }, { kind: "cut", left: 28, width: 12 }]);
    expect(phaseRuns(dates, [{ kind: "cut", from: "2026-11-05", to: "2026-11-06" }], 4)).toEqual([{ kind: "cut", left: 12, width: 8 }]);
    // Into the cut at 90.9% (2 Nov), out of it at 95.5%: kept all of it and more.
    expect(phaseRow(full, phases)).toEqual({ label: "Through your cut (9 Nov – 25 Nov)", value: "kept 105%" });
    // The last phase is still going.
    expect(phaseRow(full, [{ kind: "bulk", from: "2026-11-09", to: "2026-11-29" }])).toEqual({ label: "Bulking since 9 Nov", value: "+5%" });
    expect(phaseRow(full, [{ kind: "cut", from: "2026-11-09", to: "2026-11-29" }]).label).toBe("Cutting since 9 Nov");
    expect(phaseRow(full, [{ kind: "maintain", from: "2026-11-01", to: "2026-11-29" }]).label).toBe("Maintaining since 1 Nov");
    expect(phaseRow(full, [])).toEqual({ label: "Diet phases from your targets", value: "–" });
  });

  it("lists a picked muscle's lifts, main ones first", () => {
    const bests = liftBests(days);
    const rows = liftRows(liftWeights("triceps", ["bench", "press"], { ...MUSCLES, press: { main: ["triceps"], helping: [] } }), days, bests, answer(lifts).names);
    expect(rows.map((row) => row.id)).toEqual(["press", "bench"]);
    expect(rows[1]).toEqual({ id: "bench", name: "Bench Press", sub: "76 kg est. max", share: "95%" });
    expect(rows[0].share).toBe("–");
  });
});

describe("This week", () => {
  const weeks = [
    week("2026-10-05", { workouts: 3, sets: 30, rir: 2, seconds: 3600 * 3 }),
    week("2026-10-12", { workouts: 2, sets: 20, rir: 2.4, seconds: 3600 * 2 }),
    // A break: 19 Oct to 1 Nov.
    week("2026-10-19"),
    week("2026-10-26"),
    week("2026-11-02", { workouts: 2, sets: 16, rir: 1.6, seconds: 3600 * 2, muscles: { chest: { sets: 6, days: 2 }, lats: { sets: 3, days: 1 }, "middle-back": { sets: 4.5, days: 1 } } }),
    week("2026-11-09", { workouts: 1, sets: 8, rir: 1.5, seconds: 3600, muscles: { chest: { sets: 3, days: 1 } } }),
  ];
  const gaps = [{ start: "2026-10-17", end: "2026-11-01", short: "2w" }];
  const bars = tileBars(weeks, "2026-10-05", "2026-11-12", "2026-11-12");

  it("puts the shown week against the full weeks outside the break", () => {
    expect(usualWeeks("sets", bars.sets, "2026-11-09", gaps).map((bar) => bar.start)).toEqual(["2026-10-05", "2026-10-12", "2026-11-02"]);
    const tiles = Object.fromEntries(weekTiles(bars, "2026-11-09", gaps).map((row) => [row.tile, row]));
    expect(tiles.workouts).toMatchObject({ value: "1", sub: "usual 2", trend: "down" });
    expect(tiles.sets).toMatchObject({ value: "8", trend: "down" });
    expect(tiles.time).toMatchObject({ value: "1h 00", sub: "usual 2h 20" });
    // RIR 1.5 against a usual 2: harder.
    expect(tiles.effort).toMatchObject({ value: "RIR 1.5", sub: "harder", trend: "down" });
    expect(tiles.cardio).toMatchObject({ value: "0 min", trend: "same" });
    // Moved back to 2 Nov: that week is the one shown, and 9 Nov is still now, so neither is in the usual.
    const back = Object.fromEntries(weekTiles(bars, "2026-11-02", gaps).map((row) => [row.tile, row]));
    expect(back.sets).toMatchObject({ value: "16", sub: "usual 25", trend: "down" });
    expect(weekTiles(tileBars([week("2026-11-09")], "2026-11-09", "2026-11-12", "2026-11-12"), "2026-11-09", [])[0].sub).toBe("no usual yet");
    expect(tileValue("sets", 7.5)).toBe("7.5");
  });

  it("says the shown week's dates and its usual's weeks", () => {
    expect(weekPeriod("2026-11-09", 3)).toBe("9 – 15 Nov · usual: 3 weeks");
    expect(weekPeriod("2026-11-30", 1)).toBe("30 Nov – 6 Dec · usual: 1 week");
  });

  it("grids sets per muscle a week, a break as one narrow column, from your first week", () => {
    const grid = muscleGrid(weeks, "2026-11-09", gaps);
    expect(grid.cols).toEqual([
      { kind: "week", start: "2026-10-05" }, { kind: "week", start: "2026-10-12" }, { kind: "gap", short: "2w" },
      { kind: "week", start: "2026-11-02" }, { kind: "week", start: "2026-11-09" },
    ]);
    const rows = Object.fromEntries(grid.rows.map((row) => [row.name, row]));
    expect(rows.Chest).toEqual({ name: "Chest", cells: [0, 0, null, 6, 3], days: 1 });
    // Back takes the most of the lats and the middle back.
    expect(rows.Back.cells).toEqual([0, 0, null, 4.5, 0]);
    expect(grid.rows.map((row) => row.name)).toEqual([
      "Chest", "Back", "Traps", "Shoulders", "Biceps", "Triceps", "Forearms", "Core", "Quads", "Hamstrings", "Glutes", "Calves", "Lower back",
    ]);
    expect(rowName(["triceps"])).toBe("Triceps");
    expect(rowName(["abdominals"])).toBe("Core");
    expect([0, 2, 4, 7, 10, 20].map((sets) => heatOf(sets))).toEqual(["h0", "h1", "h2", "h3", "h4", "h4"]);
  });
});

// Keeps the fixture's days honest: 28 of them, the lifts on theirs.
it("builds the fixture's days", () => {
  expect(days).toHaveLength(28);
  expect((days.find((day) => day.date === "2026-11-12") as CardDay).lifts.squat.value).toBe(99);
});
