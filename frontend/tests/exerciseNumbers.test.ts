import { describe, expect, it } from "vitest";
import type { ExerciseDay, ExerciseDaySet } from "../src/api";
import {
  axisText, chartDays, pageInfo, pagesFor, readoutOf, recordRows, repEstimates, repLabel, repRows, seriesOf, statsOf, stripOf, valueText, workoutRows,
} from "../src/lib/exerciseNumbers";
import { estimate, type ExerciseRecord } from "../src/lib/records";
import { NUMBERS } from "../src/lib/trainingNumbers";

const set = (kg: number | null, reps: number, type: ExerciseDaySet["type"] = "working", rir: number | null = 1): ExerciseDaySet => ({ type, kg, reps, rir, seconds: null, metres: null });

function day(id: string, date: string, sets: ExerciseDaySet[], beat: ExerciseDay["new"] = []): ExerciseDay {
  const working = sets.filter((row) => row.type === "working");
  const scored = working.map((row) => ({ row, estimate: estimate({ ...row }) })).filter((row) => row.estimate != null).sort((a, b) => b.estimate!.value - a.estimate!.value)[0];
  const counted = sets.filter((row) => row.type !== "warmup");
  return {
    workoutId: id, date, sets: counted.length, reps: counted.reduce((sum, row) => sum + row.reps!, 0), volumeKg: 0, seconds: 0, metres: 0,
    best: scored ? { kg: scored.row.kg!, reps: scored.row.reps!, rir: scored.row.rir, estimate: scored.estimate! } : null,
    heaviest: Math.max(...working.map((row) => row.kg ?? 0)), bestPace: null,
    values: {
      estimatedMax: scored?.estimate?.value,
      heaviest: Math.max(...working.map((row) => row.kg ?? 0)),
      bestSet: Math.max(...working.map((row) => (row.kg ?? 0) * row.reps!)),
      bestSession: counted.reduce((sum, row) => sum + (row.kg ?? 0) * row.reps!, 0),
    },
    new: beat,
    done: sets,
  };
}

const TODAY = "2026-12-03";
const BENCH = [
  day("a", "2026-11-19", [set(40, 10, "warmup", null), set(60, 8), set(60, 8)]),
  day("b", "2026-11-26", [set(65, 5), set(65, 5)], ["heaviest", "repRecord"]),
  day("c", "2026-12-01", [set(62.5, 10), set(62.5, 9), set(50, 10, "drop", null)], ["estimatedMax", "bestSet", "bestSession"]),
];

describe("exercise numbers", () => {
  it("gives a lift its record pages, and a body-weight move its reps pages", () => {
    expect(pagesFor("weight_reps")).toEqual(["estimatedMax", "heaviest", "bestSet", "bestSession"]);
    expect(pagesFor("reps")).toEqual(["mostReps", "mostRepsSession"]);
    expect(pagesFor("distance_time")).toEqual(["longestDistance", "longestTime", "bestPace"]);
  });

  it("explains each page from the settings, so a changed setting changes the words", () => {
    expect(pageInfo("estimatedMax")).toContain("±3% at 5 reps or fewer");
    expect(pageInfo("estimatedMax", { ...NUMBERS, estimatedMax: { ...NUMBERS.estimatedMax, roughAbove: 8 } })).toContain("Past 8 it's rough");
    expect(pageInfo("bestPace")).toContain("1 km or more");
  });

  it("says values in their units", () => {
    expect(valueText("estimatedMax", 93.2)).toBe("93 kg");
    expect(valueText("bestSession", 2145)).toBe("2,145 kg");
    expect(valueText("mostReps", 1)).toBe("1 rep");
    expect(valueText("longestTime", 90)).toBe("1:30");
    expect(valueText("longestDistance", 5000)).toBe("5 km");
    expect(valueText("bestPace", 300)).toBe("5:00 /km");
    expect(axisText("longestDistance", 5000)).toBe("5");
  });

  it("lays every day from the first workout to today, with two workouts on a day read as one", () => {
    const days = chartDays([...BENCH, day("d", "2026-12-01", [set(70, 3)], ["heaviest"])], TODAY);
    expect(days).toHaveLength(15);
    expect(days[0]).toMatchObject({ date: "2026-11-19" });
    expect(days[days.length - 1]).toEqual({ date: TODAY, day: null });
    const both = days.find((row) => row.date === "2026-12-01")!.day!;
    expect(both.values.heaviest).toBe(70);
    expect(both.values.bestSession).toBe(625 + 562.5 + 500);
    expect(both.beat).toEqual(["estimatedMax", "bestSet", "bestSession", "heaviest"]);
    expect(chartDays([], TODAY)).toEqual([]);
  });

  it("charts a page's values on their days, with the estimate's range on Est. max and record days marked", () => {
    const days = chartDays(BENCH, TODAY);
    const max = seriesOf("estimatedMax", days).filter((row) => row.value != null);
    expect(max).toHaveLength(3);
    expect(max[2].low).toBeLessThan(max[2].value!);
    // The likely part is half the way to each end of the possible range.
    const mid = max[2];
    expect(mid.likelyHigh! - mid.value!).toBeCloseTo((mid.high! - mid.value!) * NUMBERS.card.likelyShare, 6);
    expect(mid.value! - mid.likelyLow!).toBeCloseTo((mid.value! - mid.low!) * NUMBERS.card.likelyShare, 6);
    expect(max[2].record).toBe(true);
    expect(max[0].record).toBe(false);
    const heaviest = seriesOf("heaviest", days).filter((row) => row.value != null);
    expect(heaviest.map((row) => row.low)).toEqual([null, null, null]);
    expect(heaviest.map((row) => row.likelyLow)).toEqual([null, null, null]);
    // The strip draws one unbroken line, the last value carried to today.
    const strip = stripOf("heaviest", days);
    expect(strip.line.match(/M/g)).toHaveLength(1);
    expect(stripOf("heaviest", []).line).toBe("");
  });

  it("breaks the strip where workouts are more than four weeks apart, as the chart's line does", () => {
    const days = chartDays([day("old", "2026-09-01", [set(60, 8)]), ...BENCH], TODAY);
    expect(stripOf("heaviest", days).line.match(/M/g)).toHaveLength(2);
  });

  it("counts a page's three numbers over the window", () => {
    const days = chartDays(BENCH, TODAY);
    const records: ExerciseRecord[] = [{ kind: "heaviest", value: 65, workoutId: "b", date: "2026-11-26", kg: 65, reps: 5, rir: 1, seconds: null, metres: null }];
    expect(statsOf("heaviest", days, records)).toEqual([
      { label: "Last", value: "62.5 kg", sub: "1 Dec" },
      { label: "Change", value: "+2.5 kg", sub: "since 19 Nov" },
      { label: "Best", value: "65 kg", sub: "26 Nov" },
    ]);
    expect(statsOf("estimatedMax", days, [])[0]).toMatchObject({ label: "Now", value: "85.5 kg" });
    expect(statsOf("bestSession", days, [])).toEqual([
      { label: "Last", value: "1,687.5 kg", sub: "1 Dec" },
      { label: "Average", value: "1,099 kg", sub: "a workout" },
      { label: "Workouts", value: "3", sub: "in this range" },
    ]);
    expect(statsOf("heaviest", days.slice(-2), [])[1]).toEqual({ label: "Change", value: "–", sub: "needs 2 workouts" });
  });

  it("reads the workout on or before a held day", () => {
    const days = chartDays(BENCH, TODAY);
    expect(readoutOf("heaviest", days, days.length - 1)).toEqual({ date: "2026-12-01", text: "1 Dec · 62.5 kg" });
    expect(readoutOf("estimatedMax", days, 7)?.text).toBe("26 Nov · 78 kg (74–82) · 65 × 5");
    expect(readoutOf("heaviest", days.slice(1), 0)).toEqual({ date: "2026-11-20", text: "20 Nov · no workout" });
  });

  it("lists records with their page, and merges a run of rep counts that share a weight", () => {
    const rows = recordRows([
      { kind: "estimatedMax", value: 83.33, workoutId: "c", date: "2026-12-01", kg: 62.5, reps: 10, rir: 1, seconds: null, metres: null },
      { kind: "bestSession", value: 1687.5, workoutId: "c", date: "2026-12-01", kg: null, reps: null, rir: null, seconds: null, metres: null },
    ], pagesFor("weight_reps"));
    expect(rows).toEqual([
      { kind: "estimatedMax", label: "Est. max", value: "83.5 kg", sub: "62.5 × 10 · 1 Dec", page: 0 },
      { kind: "bestSession", label: "Best workout", value: "1,687.5 kg", sub: "kg × reps, all sets · 1 Dec", page: 3 },
    ]);
    const reps = repRows([
      { reps: 1, kg: 65, setReps: 5, workoutId: "b", date: "2026-11-26" },
      { reps: 5, kg: 65, setReps: 5, workoutId: "b", date: "2026-11-26" },
      { reps: 6, kg: 62.5, setReps: 10, workoutId: "c", date: "2026-12-01" },
      { reps: 7, kg: 62.5, setReps: 10, workoutId: "c", date: "2026-12-01" },
    ]);
    // 1 and 5 share a weight but aren't a run.
    expect(reps.map(repLabel)).toEqual(["1 rep", "5 reps", "6–7 reps"]);
  });

  it("estimates the rep counts not reached yet from the est. max, greyed, never above the record for fewer reps", () => {
    const max = (value: number) => ({ kind: "estimatedMax" as const, value, workoutId: "c", date: "2026-12-01", kg: 65, reps: 5, rir: 1, seconds: null, metres: null });
    const upTo = (reps: number, kg: number) => Array.from({ length: reps }, (_, index) => ({ reps: index + 1, kg, setReps: reps, workoutId: "b", date: "2026-11-26" }));
    // 65 × 5 at RIR 1: 78 kg. 8 reps: 78 × 30 / 38 = 61.58, down to 61.5; past 10 to failure they're rough.
    expect(repEstimates(upTo(5, 65), [max(78)])).toEqual([
      { reps: 8, kg: 61.5, rough: false },
      { reps: 10, kg: 58.5, rough: false },
      { reps: 12, kg: 55.5, rough: true },
      { reps: 15, kg: 52, rough: true },
    ]);
    // From sets of 10, only 12 and 15 are left; from 15, nothing.
    expect(repEstimates(upTo(10, 62.5), [max(83.33)]).map((row) => [row.reps, row.kg])).toEqual([[12, 59.5], [15, 55.5]]);
    expect(repEstimates(upTo(15, 50), [max(75)])).toEqual([]);
    // An est. max from another set can't put more on 2 reps than 1 rep holds.
    expect(repEstimates(upTo(1, 60), [max(100)])[0]).toEqual({ reps: 2, kg: 60, rough: false });
    // No est. max, no estimates; the settings choose the rep counts.
    expect(repEstimates(upTo(5, 65), [])).toEqual([]);
    expect(repEstimates(upTo(5, 65), [max(78)], { ...NUMBERS, repEstimatesAt: [6] })).toEqual([{ reps: 6, kg: 65, rough: false }]);
  });

  it("lists the window's workouts newest first, with the record each set and the newest against the one before", () => {
    const rows = workoutRows(BENCH, "2026-11-20", TODAY, "weight_reps");
    expect(rows.map((row) => row.date)).toEqual(["2026-12-01", "2026-11-26"]);
    expect(rows[0]).toMatchObject({ sets: "62.5 × 10 · 9 + drop", value: "85.5 kg", record: "Est. max", against: "Up from 26 Nov", verdict: "up" });
    expect(rows[1]).toMatchObject({ sets: "65 × 5 · 5", record: "Heaviest", against: "", verdict: null });
    const mixed = workoutRows([day("x", "2026-12-01", [set(60, 8), set(62.5, 6)])], "2026-11-01", TODAY, "weight_reps");
    expect(mixed[0]).toMatchObject({ sets: "60×8 · 62.5×6", record: "", against: "" });
    const pullups = workoutRows([{ ...day("p", "2026-12-01", [set(null, 8), set(null, 7)]), values: { mostReps: 8 } }], "2026-11-01", TODAY, "reps");
    expect(pullups[0]).toMatchObject({ sets: "8 · 7 reps", value: "8 reps" });
  });

  it("keeps a light day off Est. max's line, numbers and strip, and says so when held", () => {
    const light = new Set(["2026-12-01"]);
    const days = chartDays(BENCH, TODAY, light);
    const at = days.findIndex((row) => row.date === "2026-12-01");
    const point = seriesOf("estimatedMax", days)[at];
    expect(point.value).toBeNull();
    expect(point.light).toBeCloseTo(85.4, 0);
    // The range reads from the last normal day, and its strip stops there too.
    expect(statsOf("estimatedMax", days, [])[0].value).toBe("78 kg");
    expect(statsOf("estimatedMax", days, [])[1].sub).toBe("since 19 Nov");
    expect(stripOf("estimatedMax", days)).toEqual(stripOf("estimatedMax", chartDays(BENCH.slice(0, 2), TODAY)));
    expect(readoutOf("estimatedMax", days, days.length - 1)!.text).toBe("1 Dec · 85.5 kg · 62.5 × 10 · light week");
    // Other pages keep it: what was lifted was lifted.
    expect(seriesOf("heaviest", days)[at].value).toBe(62.5);
    expect(statsOf("heaviest", days, [])[0].value).toBe("62.5 kg");
    expect(readoutOf("heaviest", days, at)!.text).toBe("1 Dec · 62.5 kg");
  });
});
