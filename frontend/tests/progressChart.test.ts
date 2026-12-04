import { expect, it } from "vitest";
import { axisMarks } from "../src/lib/chartScale";
import { evenAxisLabels, fewMarks, intakeBars, scaleTicks, slotX, targetLine, weightTrend } from "../src/lib/progressChart";

const days = [
  { date: "2026-11-08", logged: true, value: 400, target: 2000 },
  { date: "2026-11-09", logged: false, value: null, target: 2000 },
  { date: "2026-11-10", logged: true, value: 600, target: 2000 },
];

it("labels a scale with the top, middle, and bottom", () => {
  expect(scaleTicks(0, 2000)).toEqual([2000, 1000, 0]);
  expect(scaleTicks(83, 83)).toEqual([83]);
  expect(fewMarks(70, 90).length).toBeLessThanOrEqual(4);
  expect(fewMarks(83, 84.5)).toEqual([84.5, 84, 83.5, 83]);
});

it("spaces a crowded weight axis in equal steps", () => {
  const marks = evenAxisLabels(74.5, 77);
  expect(marks).toEqual([77, 76, 75]);
  const gaps = marks.slice(1).map((mark, index) => Math.round((marks[index] - mark) * 10) / 10);
  expect(new Set(gaps)).toEqual(new Set([1]));
  expect(marks).not.toEqual([77, 76, 75.5, 74.5]);
});

it("keeps an empty day as a gap instead of a zero bar", () => {
  const bars = intakeBars(days, 320, 140);
  expect(bars).toHaveLength(2);
  expect(bars[0].x).toBeCloseTo(slotX(0, 3, 320), 5);
  expect(bars[1].x).toBeCloseTo(slotX(2, 3, 320), 5);
  expect(bars[1].x - bars[0].x).toBeGreaterThan(100);
  expect(bars[1].h).toBeGreaterThan(bars[0].h);
});

it("does not draw a target before one was saved", () => {
  const line = targetLine([
    { date: "2026-11-08", logged: true, value: 100, target: null },
    { date: "2026-11-09", logged: false, value: null, target: 1800 },
  ], 320, 140);
  const moves = line.trim().split("M").filter(Boolean);
  expect(moves).toHaveLength(1);
});

it("draws the trend as the line and weigh-ins as dots", () => {
  const drawn = weightTrend(
    [
      { date: "2026-11-08", trendKg: 84 },
      { date: "2026-11-09", trendKg: 84 },
      { date: "2026-11-10", trendKg: 83.6 },
    ],
    [{ date: "2026-11-08", kg: 84.4 }, { date: "2026-11-10", kg: 83.2 }],
    320,
    140,
  );
  expect(drawn.dots.map((dot) => dot.date)).toEqual(["2026-11-08", "2026-11-10"]);
  expect(drawn.line.startsWith("M")).toBe(true);
  expect(drawn.line.split("L")).toHaveLength(3);
  expect(drawn.dots[1].y).toBeGreaterThan(drawn.dots[0].y);
});

it("labels a wide scale as it always did, without listing every kilogram", () => {
  // The labels from before, which listed a tick every 0.5 or 1 kg first.
  const before = (low: number, high: number, flat = false): number[] => {
    const all = [high, ...axisMarks(low, high, flat), low].filter((tick, index, list) => list.findIndex((item) => Math.abs(item - tick) < 1e-9) === index);
    if (all.length <= 4) return all;
    if (flat || Math.abs(high - low) < 1e-9) return [high, (low + high) / 2, low];
    const rough = (high - low) / 3;
    const magnitude = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 2.5, 5, 10].map((multiple) => multiple * magnitude).find((candidate) => candidate >= rough - 1e-9) ?? rough;
    const start = Math.ceil((low - 1e-9) / step) * step;
    const marks: number[] = [];
    for (let mark = start; mark <= high + 1e-9 && marks.length < 4; mark += step) marks.push(Math.round(mark * 10) / 10);
    return marks.length > 1 ? marks.reverse() : [high, low];
  };
  const scales: [number, number, boolean][] = [[82, 84, true], [74.5, 77, false], [0, 1, false], [0, 1.5, false], [0, 2, false], [0, 2.5, false], [0, 4, false], [-3.5, 0.5, false], [0, 24.5, false], [-12, 18, false], [0, 4500, false], [60.5, 64, false]];
  for (const [low, high, flat] of scales) expect(evenAxisLabels(low, high, flat).map((mark) => mark + 0)).toEqual(before(low, high, flat).map((mark) => mark + 0));
  // A week's volume can reach tens of thousands of kg: listing a tick a kg and de-duplicating them took seconds.
  const started = performance.now();
  for (let i = 0; i < 20; i++) evenAxisLabels(0, 50_000 + i);
  expect(performance.now() - started).toBeLessThan(50);
});
