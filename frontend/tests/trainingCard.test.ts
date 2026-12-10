import { describe, expect, it } from "vitest";
import type { CardWeek, LiftPoint, TrainingNumbersResponse } from "../src/api";
import {
  axisText, breakReasons, weeksOutsideGaps, cardDays, hasData, hoursText, lineEdges, pickProblem, placePick, liftSeries, linesStats, pageLines, shortName, stripOf,
  TRAINING_GROUPS, TRAINING_PAGES, vo2Series, weekBars, weekStrip, weekValue, weekWords,
} from "../src/lib/trainingCard";
import { NUMBERS } from "../src/lib/trainingNumbers";

const point = (date: string, value: number, likely = 2): LiftPoint => ({ date, value, likely, kg: value, reps: 1, rir: 0, bodyKg: null });
const week = (start: string, values: Partial<CardWeek> = {}): CardWeek => ({
  start, workouts: 0, planned: null, needed: 2, met: false, sets: 0, volumeKg: 0, seconds: 0, cardioSeconds: 0, records: 0, ...values,
});

function answer(values: Partial<TrainingNumbersResponse> = {}): TrainingNumbersResponse {
  return {
    range: "1y", from: "2026-11-02", to: "2026-11-15", earliest: "2026-11-02", plan: null,
    weeks: [week("2026-11-02", { workouts: 3, met: true, sets: 20 }), week("2026-11-09", { workouts: 1, sets: 6, cardioSeconds: 1800 })],
    run: { kind: "free", weeks: 1, pauses: 0, thisWeekDone: 1, thisWeekNeeded: 2 },
    lifts: [
      { exerciseId: "squat", bodyWeight: false, points: [point("2026-11-02", 100), point("2026-11-06", 104), point("2026-11-13", 110)] },
      { exerciseId: "bench", bodyWeight: false, points: [point("2026-11-04", 80), point("2026-11-11", 84)] },
      { exerciseId: "curl", bodyWeight: false, points: [point("2026-11-05", 30)] },
    ],
    names: { squat: "Barbell Squat", bench: "Barbell Bench Press - Medium Grip", curl: "Dumbbell Bicep Curl" },
    bigThree: ["squat", "bench", "deadlift"],
    picks: ["curl"],
    sex: "male",
    relative: [
      { date: "2026-11-06", totalKg: 300, weightKg: 80, ratio: 3.75, dots: 200, likely: 0.02 },
      { date: "2026-11-13", totalKg: 310, weightKg: 80, ratio: 3.875, dots: 210, likely: 0.02 },
    ],
    vo2: [{ date: "2026-11-08", value: 40, likely: 1.2, runDate: "2026-11-08", metres: 5000, seconds: 1420, fiveKSeconds: 1420 }],
    ...values,
  };
}

describe("training numbers card", () => {
  it("lists every page once across the cog's groups, in their order", () => {
    expect(TRAINING_GROUPS.flatMap((group) => group.pages)).toEqual([...TRAINING_PAGES]);
  });

  it("makes a day for every date with each lift, total and VO2 max on it", () => {
    const days = cardDays(answer());
    expect(days).toHaveLength(14);
    expect(days[0]).toMatchObject({ date: "2026-11-02", lifts: { squat: { value: 100 } }, relative: null });
    expect(days[4].relative?.dots).toBe(200);
    expect(days[6].vo2?.value).toBe(40);
  });

  it("draws a lift in kg with its likely range and twice that as possible", () => {
    const series = liftSeries(cardDays(answer()), "squat").filter((day) => day.value != null);
    expect(series[0]).toMatchObject({ value: 100, likelyLow: 98, likelyHigh: 102, low: 96, high: 104 });
  });

  it("draws VO2 max with its range", () => {
    expect(vo2Series(cardDays(answer())).find((day) => day.value != null)).toMatchObject({ value: 40, likelyLow: 38.8, low: 37.6 });
  });

  it("makes a bar a week, this week not missed yet", () => {
    const bars = weekBars("workouts", answer().weeks, "2026-11-02", "2026-11-15", "2026-11-12");
    expect(bars).toEqual([
      { start: "2026-11-02", value: 3, target: 2, met: true, now: false },
      { start: "2026-11-09", value: 1, target: 2, met: false, now: true },
    ]);
    const cardio = weekBars("cardio", answer().weeks, "2026-11-02", "2026-11-15", "2026-11-12");
    expect(cardio.map((bar) => [bar.value, bar.target])).toEqual([[0, NUMBERS.card.cardioMinutesAWeek], [30, NUMBERS.card.cardioMinutesAWeek]]);
    // Effort is the week's average RIR, with no line; none logged reads 0.
    const effort = weekBars("effort", [week("2026-11-02", { rir: 1.8 }), week("2026-11-09")], "2026-11-02", "2026-11-15", "2026-11-12");
    expect(effort.map((bar) => [bar.value, bar.target, bar.met])).toEqual([[1.8, null, true], [0, null, true]]);
  });

  it("says a week's value in words", () => {
    expect(weekWords("workouts", 1)).toBe("1 workout");
    expect(weekWords("volume", 12400)).toBe("12.4 t");
    expect(weekWords("effort", 1.84)).toBe("RIR 1.8");
    expect(weekWords("effort", 0)).toBe("no RIR");
    expect(weekWords("time", 65)).toBe("1h 05");
    expect(weekWords("cardio", 35)).toBe("35 min");
    expect(hoursText(45)).toBe("45 min");
    expect(weekValue("time", week("2026-11-02", { seconds: 3900 }))).toBe(65);
  });

  it("hides a page with nothing to draw", () => {
    const full = answer();
    expect(TRAINING_PAGES.filter((page) => hasData(page, full))).toEqual(["strength", "week", "bigThree", "vo2"]);
    const bare = answer({ lifts: [], relative: [], vo2: [], weeks: [week("2026-11-02", { workouts: 1 })] });
    expect(TRAINING_PAGES.filter((page) => hasData(page, bare))).toEqual(["week"]);
    // Strength needs a lift done twice.
    const once = answer({ lifts: [answer().lifts[2]], vo2: [] });
    expect(TRAINING_PAGES.filter((page) => hasData(page, once))).toEqual(["week"]);
  });

  it("draws only the lines that have points, three at most", () => {
    expect(pageLines(answer())).toEqual(["squat", "bench"]);
  });

  it("shortens library names for the key", () => {
    expect(shortName("Barbell Bench Press - Medium Grip")).toBe("Bench Press");
    expect(shortName("Barbell Squat")).toBe("Squat");
    expect(shortName("Pullups")).toBe("Pullups");
  });

  it("draws a line page's strip as one carried line, and a week's as a bar a week", () => {
    const days = cardDays(answer());
    expect(stripOf("bigThree", days, ["squat"]).line.match(/M/g)).toHaveLength(1);
    const weeks = weekStrip("workouts", days.map((day) => day.date), answer().weeks);
    expect(weeks.line).toBe("");
    expect(weeks.bars).toHaveLength(2);
    expect(stripOf("bigThree", days, []).line).toBe("");
  });

  it("breaks a line page's strip where values are more than four weeks apart", () => {
    const squat = { exerciseId: "squat", bodyWeight: false, points: [point("2026-07-01", 100), point("2026-07-08", 102), point("2026-11-13", 95)] };
    const days = cardDays(answer({ from: "2026-07-01", earliest: "2026-07-01", lifts: [squat] }));
    expect(stripOf("bigThree", days, ["squat"]).line.match(/M/g)).toHaveLength(2);
  });

  it("puts a week's strip bar at its calendar week's middle, fainter short of its line, none for a week with nothing", () => {
    // The strip starts on a Thursday: the first week's middle is before it, so its bar is held in at the strip's
    // start, up to (not touching) the next week's.
    const dates = ["2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-14", "2026-11-15"];
    const weeks = [week("2026-11-02", { workouts: 3, met: true }), week("2026-11-09", { workouts: 1 }), week("2026-11-16", { workouts: 0 })];
    const strip = weekStrip("workouts", dates, weeks);
    expect(strip.bars.map((bar) => [Number(bar.x.toFixed(2)), bar.w, bar.off])).toEqual([[-0.04, 5, false], [5, 5, true]]);
    expect(strip.bars[0].h).toBeGreaterThan(strip.bars[1].h);
    expect(strip.target).toContain("M0,");
    expect(weekStrip("records", dates, [week("2026-11-02")]).bars).toEqual([]);
  });

  it("keeps a week's strip bar and its line off a folded gap's band", () => {
    // Three weeks from Monday 2 Nov; the days 9–16 Nov fold into a band over days 8–11 of the strip.
    const dates = Array.from({ length: 21 }, (_, i) => new Date(Date.UTC(2026, 10, 2 + i)).toISOString().slice(0, 10));
    const weeks = [week("2026-11-02", { workouts: 3, met: true }), week("2026-11-09", { workouts: 2 }), week("2026-11-16", { workouts: 3, met: true })];
    const strip = weekStrip("workouts", dates, weeks, undefined, undefined, [{ from: 8, to: 11 }]);
    for (const bar of strip.bars) expect(bar.x + bar.w <= 8 || bar.x >= 11).toBe(true);
    // The target line's stretches stay off it too.
    for (const [, from, to] of strip.target.matchAll(/M([\d.]+),[\d.]+H([\d.]+)/g)) expect(Number(to) <= 8 || Number(from) >= 11).toBe(true);
  });

  it("gives the Big three a stat a lift, in its line's colour, that picks its line when there are two", () => {
    const days = cardDays(answer());
    const colors = ["a", "b", "c"];
    const stats = linesStats(["squat", "bench", "deadlift"], days, answer().names, "bench", colors);
    expect(stats.map((stat) => [stat.label, stat.value, stat.sub, stat.color, stat.line, stat.pressed])).toEqual([
      ["Squat", "110 kg", "est. max", "a", "squat", false],
      ["Bench Press", "84 kg", "est. max", "b", "bench", true],
      ["deadlift", "–", "none here", "c", undefined, undefined],
    ]);
    // Only one line here: its stat names it, but there's nothing to pick between.
    const one = linesStats(["squat", "bench", "deadlift"], days.filter((day) => day.date >= "2026-11-12"), answer().names, null, colors);
    expect(one.map((stat) => [stat.value, stat.line])).toEqual([["110 kg", undefined], ["–", undefined], ["–", undefined]]);
  });
});

describe("axisText", () => {
  it("never reads -0 at a scale's zero", () => {
    expect(axisText("sets", -0)).toBe("0");
    expect(axisText("sets", -1e-12)).toBe("0");
    expect(axisText("workouts", -0)).toBe("0");
    expect(axisText("volume", 2500)).toBe("2.5k");
    expect(axisText("effort", 1.5)).toBe("1.5");
  });
});

describe("picks", () => {
  const big = ["barbell-squat", "barbell-bench-press-medium-grip", "barbell-deadlift"];
  const lift = (id: string) => ({ id, measure: "weight_reps" as const });
  it("takes only weight × reps lifts for the big three, each once", () => {
    expect(pickProblem("bigThree", 0, lift("front-squat"), big, [])).toBe("");
    expect(pickProblem("bigThree", 0, { id: "pullups", measure: "reps" }, big, [])).toBe("The big three are lifts with weight and reps.");
    expect(pickProblem("bigThree", 0, lift("barbell-deadlift"), big, [])).toBe("That lift is already in the big three.");
    expect(pickProblem("bigThree", 2, lift("barbell-deadlift"), big, [])).toBe("");
    expect(pickProblem("bigThree", 0, undefined, big, [])).toBe("That exercise isn't in the library.");
  });
  it("takes a body-weight move with a share for Your lifts, outside the big three and not twice", () => {
    expect(pickProblem("lifts", 0, { id: "pullups", measure: "reps" }, big, [])).toBe("");
    expect(pickProblem("lifts", 0, { id: "plank", measure: "time" }, big, [])).toBe("That one has no weight to chart.");
    expect(pickProblem("lifts", 0, { id: "crunches", measure: "reps" }, big, [])).toBe("That one has no weight to chart.");
    expect(pickProblem("lifts", 0, lift("barbell-squat"), big, [])).toBe("That lift is in the big three.");
    expect(pickProblem("lifts", 1, lift("dumbbell-bench-press"), big, ["dumbbell-bench-press", "pullups"])).toBe("That lift is already picked.");
    expect(pickProblem("lifts", 2, lift("dumbbell-bench-press"), big, ["dumbbell-bench-press", "pullups"])).toBe("That lift is already picked.");
    expect(pickProblem("lifts", 0, lift("dumbbell-bench-press"), big, ["dumbbell-bench-press", "pullups"])).toBe("");
  });
  it("puts a pick in its place, or adds it", () => {
    expect(placePick(["a", "b"], 1, "c")).toEqual(["a", "c"]);
    expect(placePick(["a", "b"], 2, "c")).toEqual(["a", "b", "c"]);
  });
});

describe("training numbers after a break", () => {
  it("says why VO2 max is blank, and when each big-three lift was last done", () => {
    const old = { exerciseId: "deadlift", bodyWeight: false, points: [point("2026-05-29", 150)] };
    const back = answer({
      to: "2026-12-05",
      lifts: [{ exerciseId: "squat", bodyWeight: false, points: [point("2026-11-30", 100)] }, { exerciseId: "bench", bodyWeight: false, points: [point("2026-12-02", 80)] }, old],
      names: { squat: "Barbell Squat", bench: "Barbell Bench Press - Medium Grip", deadlift: "Barbell Deadlift" },
      relative: [{ date: "2026-05-29", totalKg: 330, weightKg: 82, ratio: 4, dots: 220, likely: 0.02 }],
      vo2: [{ date: "2026-05-30", value: 44, likely: 1.2, runDate: "2026-05-30", metres: 5000, seconds: 1400, fiveKSeconds: 1400 }],
    });
    const why = breakReasons(back);
    expect(why.vo2).toEqual({ kind: "blank", short: "last run 30 May", long: ["No run of 1.5 km or more since 30 May", "It uses your best run in 4 weeks"] });
    expect(why.lifts).toEqual({ squat: "last 30 Nov", bench: "last 2 Dec", deadlift: "last 29 May" });
  });

  it("says when VO2 max is wide: from a run two weeks old", () => {
    const wide = answer({
      to: "2026-12-05",
      relative: [{ date: "2026-12-01", totalKg: 300, weightKg: 80, ratio: 3.75, dots: 200, likely: 0.06 }],
      vo2: [{ date: "2026-12-05", value: 40, likely: 2, runDate: "2026-11-20", metres: 5000, seconds: 1420, fiveKSeconds: 1420 }],
      lifts: [{ exerciseId: "squat", bodyWeight: false, points: [point("2026-12-01", 100)] }, { exerciseId: "bench", bodyWeight: false, points: [point("2026-12-01", 80)] }, { exerciseId: "deadlift", bodyWeight: false, points: [point("2026-12-01", 120)] }],
    });
    const why = breakReasons(wide);
    expect(why.vo2).toMatchObject({ kind: "wide", short: "from 20 Nov's run" });
    expect(breakReasons({ ...answer(), to: "2026-11-15" }).vo2).toBeNull();
  });

  it("finds a line's nearest values outside the window, so it runs on to the plot's edges", () => {
    const days = cardDays(answer());
    // A window over 7–10 Nov (days 5–8) with no squat in it: the last before was 6 Nov, the next 13 Nov.
    const edges = lineEdges(days, 5, 4, (list) => liftSeries(list, "squat"), (day) => !!day.lifts.squat);
    expect(edges.before).toMatchObject({ at: -1, date: "2026-11-06", value: 104 });
    expect(edges.after).toMatchObject({ at: 6, date: "2026-11-13", value: 110 });
  });
});

describe("week numbers around a folded gap", () => {
  it("leaves out the weeks wholly inside a gap, but keeps a week the gap only cuts", () => {
    const bars = ["2026-05-04", "2026-05-11", "2026-05-18", "2026-05-25"].map((start) => ({ start }));
    // The gap runs from Wednesday 13 May to Friday 29 May: only the week of 18 May is inside it.
    expect(weeksOutsideGaps(bars, [{ start: "2026-05-13", end: "2026-05-29" }]).map((bar) => bar.start)).toEqual(["2026-05-04", "2026-05-11", "2026-05-25"]);
    expect(weeksOutsideGaps(bars, [])).toHaveLength(4);
  });
});
