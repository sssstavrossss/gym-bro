import { describe, expect, it } from "vitest";
import type { CardWeek, LiftPoint, TrainingNumbersResponse } from "../src/api";
import { addDays } from "../src/lib/dates";
import { cardDays, type CardDay } from "../src/lib/trainingCard";
import { NUMBERS } from "../src/lib/trainingNumbers";
import {
  countedLifts, gainSince, groupWeights, heatOf, lastTrained, liftBests, liftGone, liftRows, liftWeights, muscleGrid, muscleShares, phaseRow, phaseRuns, readFrom, rowName,
  strengthLines, strengthSeries, strengthSummary, tileBars, tileValue, toneOf, usualWeeks, weekPeriod, weekTiles, windowChange,
} from "../src/lib/trainingPages";

const point = (date: string, value: number): LiftPoint => ({ date, value, likely: 2, kg: value, reps: 1, rir: 0, bodyKg: null });
const week = (start: string, values: Partial<CardWeek> = {}): CardWeek => ({
  start, workouts: 0, planned: null, needed: 2, met: false, sets: 0, volumeKg: 0, seconds: 0, cardioSeconds: 0, records: 0, ...values,
});
const MUSCLES = {
  squat: { main: ["quadriceps"], helping: ["glutes", "hamstrings"] },
  bench: { main: ["chest"], helping: ["triceps", "shoulders"] },
  press: { main: ["shoulders"], helping: ["triceps"] },
  curl: { main: ["biceps"], helping: [], isolation: true },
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
/** A line over those days, for the words made from one. */
const LINE: Record<string, number> = { "2026-11-02": 90.91, "2026-11-09": 100, "2026-11-12": 100, "2026-11-23": 95.45 };
const full = days.map(({ date }) => ({ date, value: LINE[date] ?? null }));
/** A lift done on the Monday of each week from 5 January. */
const weekly = (exerciseId: string, values: readonly number[], from = 0) => ({
  exerciseId, bodyWeight: false, points: values.map((value, week) => point(addDays("2026-01-05", (from + week) * 7), value)),
});

describe("Strength", () => {
  it("counts a lift from its 4th time, and weighs it by how it works a muscle", () => {
    expect(countedLifts(answer(lifts))).toEqual(["squat"]);
    expect(liftWeights("quadriceps", ["squat", "bench"], MUSCLES)).toEqual({ squat: 1 });
    expect(liftWeights("triceps", ["bench", "press"], MUSCLES)).toEqual({ bench: NUMBERS.card.strength.helping, press: NUMBERS.card.strength.helping });
    // A group takes each lift at its most: the press is a main shoulder lift.
    expect(groupWeights(["chest", "shoulders", "triceps"], ["bench", "press"], MUSCLES)).toEqual({ bench: 1, press: 1 });
  });

  it("doesn't count a lift with no normal day from its 4th time on", () => {
    const squat = weekly("squat", [100, 100, 100, 85, 100]);
    const until = (times: number) => countedLifts(answer([{ ...squat, points: squat.points.slice(0, times).map((done, i) => (i === 3 ? { ...done, light: true } : done)) }]));
    expect([3, 4, 5].map(until)).toEqual([[], [], ["squat"]]);
  });

  it("reads the chart as the change since the first value in the dates, or since the one before when they have none", () => {
    expect(gainSince(full)(100)).toBeCloseTo(10, 1);
    expect(gainSince(full, { value: 50 })(90.91)).toBe(0);
    // The line only passes through these dates, from 80 to 100: a rise, not a level line.
    const none = [{ date: "2026-11-03", value: null }];
    expect([80, 100].map(gainSince(none, { value: 80 }))).toEqual([0, 25]);
  });

  it("weighs an isolation lift less for all muscles, but fully for its own", () => {
    expect(liftWeights(null, ["squat", "curl"], MUSCLES)).toEqual({ squat: 1, curl: NUMBERS.card.strength.isolation });
    expect(liftWeights("biceps", ["squat", "curl"], MUSCLES)).toEqual({ curl: 1 });
    // An answer cached before the API said which is which: every lift is a compound one.
    const { isolation: _, ...curl } = MUSCLES.curl;
    expect(liftWeights(null, ["squat", "curl"], { ...MUSCLES, curl })).toEqual({ squat: 1, curl: 1 });
  });

  it("puts the line's highest day at 100, with a value only on days a lift counts", () => {
    const history = cardDays(answer([weekly("squat", [100, 101, 102, 103, 104, 105, 106]), weekly("bench", [80, 80], 7)], "2026-01-05", "2026-02-28"));
    const valued = strengthSeries(history, { squat: 1, bench: 1 }).filter((day) => day.value != null);
    // Not the squat's first 3 times, nor the bench's first two.
    expect(valued.map((day) => day.date)).toEqual(["2026-01-26", "2026-02-02", "2026-02-09", "2026-02-16"]);
    // It goes up with the squats, to its highest on the last.
    const values = valued.map((day) => day.value!);
    expect([...values].sort((a, b) => a - b)).toEqual(values);
    expect(values[0]).toBeLessThan(99);
    expect(values.at(-1)).toBe(100);
    expect(strengthSeries(history, {}).every((day) => day.value == null)).toBe(true);
  });

  it("works each line out once for a history", () => {
    const lineOf = strengthLines(days);
    expect(lineOf({ squat: 1 })).toEqual(strengthSeries(days, { squat: 1 }));
    expect(lineOf({ squat: 1 })).toBe(lineOf({ squat: 1 }));
    expect(lineOf({ squat: 0.5 })).not.toBe(lineOf({ squat: 1 }));
  });

  it("doesn't move the quads' line when squats give way to leg extensions", () => {
    // Squats go up twice a week for 16 weeks, are cut back to once a week at less, and stop after 8 more. Leg extensions
    // start 4 weeks into that and go on level, so from then on nothing says the quads got stronger or weaker.
    const on = (week: number, weekday: number) => addDays("2026-01-05", week * 7 + weekday);
    const weeks = (count: number) => Array.from({ length: count }, (_, i) => i);
    const swapped = cardDays(answer([
      { exerciseId: "extensions", bodyWeight: false, points: weeks(18).flatMap((week) => [point(on(20 + week, 1), 60), point(on(20 + week, 4), 60)]) },
      {
        exerciseId: "squat", bodyWeight: false,
        points: [...weeks(16).flatMap((week) => [point(on(week, 0), 100 + week), point(on(week, 3), 100.5 + week)]), ...weeks(8).map((week) => point(on(16 + week, 0), 106))],
      },
    ], on(0, 0), on(37, 4)));
    const line = strengthSeries(swapped, { squat: 1, extensions: 1 }).filter((day) => day.value != null);
    /** The furthest the line gets from its value on `date`, up to `to`. */
    const moved = (date: string, to: string) => {
      const from = line.find((day) => day.date === date)!.value!;
      return Math.max(...line.filter((day) => day.date > date && day.date <= to).map((day) => Math.abs(day.value! - from)));
    };
    expect(moved(on(20, 0), on(23, 0))).toBeLessThan(2); // the extensions start
    expect(moved(on(23, 0), on(37, 4))).toBeLessThan(2); // the squats stop
  });

  describe("in a light week", () => {
    const LIFTS = Array.from({ length: 8 }, (_, i) => `lift${i}`);
    const WEIGHTS = Object.fromEntries(LIFTS.map((id) => [id, 1]));
    const LIGHT = 24;
    /** 8 lifts, each twice a week and up 0.4% a week. `share` is what the light week lifts, null for a week off; `marked` is what the API says. */
    const history = (weeks: number, share: number | null, marked: boolean) => cardDays(answer(LIFTS.map((exerciseId, i) => ({
      exerciseId, bodyWeight: false,
      points: Array.from({ length: weeks }, (_, week) => week).filter((week) => week !== LIGHT || share != null).flatMap((week) => [i % 4, (i % 4) + 3].map((at) => {
        const light = week === LIGHT;
        const done = point(addDays("2026-01-05", week * 7 + at), 100 * Math.exp(0.004 * week) * (light ? share! : 1));
        return light && marked ? { ...done, light: true } : done;
      })),
    })), "2026-01-05", addDays("2026-01-05", weeks * 7 - 1)));
    /** How far the line's end is from its start. */
    const end = (days: CardDay[]) => {
      const line = strengthSeries(days, WEIGHTS).filter((day) => day.value != null);
      return line.at(-1)!.value! / line[0].value!;
    };
    /** How far off, in percent, the light week puts the line's end `after` weeks later. */
    const off = (after: number, marked: boolean) => (end(history(LIGHT + 1 + after, 0.85, marked)) / end(history(LIGHT + 1 + after, null, marked)) - 1) * 100;

    it("doesn't dip, then or two weeks later", () => {
      expect(Math.abs(off(0, true))).toBeLessThan(0.5);
      expect(Math.abs(off(2, true))).toBeLessThan(0.5);
      // Read as any other week, it pulls the line down with it.
      expect(off(0, false)).toBeLessThan(-8);
    });

    it("passes over its days", () => {
      const line = strengthSeries(history(LIGHT + 3, 0.85, true), WEIGHTS);
      const from = addDays("2026-01-05", LIGHT * 7);
      const inWeek = line.filter((day) => day.date >= from && day.date < addDays(from, 7));
      expect(inWeek.map((day) => day.value)).toEqual(inWeek.map(() => null));
      expect(line.at(-1)!.value).not.toBeNull();
    });
  });

  it("shades the map by % of best, idle with nothing lately", () => {
    expect(toneOf(null)).toBe("idle");
    expect(toneOf(80)).toBe("t1");
    expect(toneOf(91)).toBe("t2");
    expect(toneOf(95)).toBe("t3");
    expect(toneOf(100)).toBe("t4");
    // Squats up to 16 February, curls three times.
    const history = [weekly("squat", [100, 101, 102, 103, 104, 105, 106]), weekly("curl", [30, 30, 30])];
    const shares = (today: string) => muscleShares(strengthLines(cardDays(answer(history, "2026-01-05", today))), ["quadriceps", "glutes", "biceps", "calves"], ["squat"], MUSCLES, today);
    // The curl isn't counted yet; no lift works the calves.
    expect(shares("2026-02-20")).toEqual({ quadriceps: 100, glutes: 100, biceps: null, calves: null });
    // 8 weeks after the last squat it still shows; a day later it doesn't.
    expect(shares("2026-04-13").quadriceps).toBe(100);
    expect(shares("2026-04-14").quadriceps).toBeNull();
  });

  it("names the big lift a line goes on without", () => {
    const muscles = { ...MUSCLES, extensions: { main: ["quadriceps"], helping: [], isolation: true }, lunge: { main: ["quadriceps"], helping: [] } };
    const squats = weekly("squat", [100, 100, 100, 100, 100, 100]); // the last on 9 February
    const since = { id: "squat", since: "2026-02-09", now: [] };
    const gone = (rows: TrainingNumbersResponse["lifts"], weights: Record<string, number>, today: string, dates = { from: "2026-01-01", to: "2026-12-31" }) => liftGone(answer(rows), weights, muscles, dates, today);
    const extensions = weekly("extensions", [60, 60, 60, 60, 60], 5); // to 9 March
    const quads = { squat: 1, extensions: 1 };
    // The extensions, an isolation lift of weight 1, are what the line is read from now.
    expect(gone([squats, extensions], quads, "2026-03-10")).toEqual({ ...since, now: ["extensions"] });
    // 28 days isn't over them.
    expect(gone([squats, extensions], quads, "2026-03-09")).toBeNull();
    // Named when its last day is in the dates shown: not on dates after it, nor on ones it was still done in.
    expect(gone([squats, extensions], quads, "2026-03-10", { from: since.since, to: since.since })).toMatchObject({ id: since.id, since: since.since });
    expect(gone([squats, extensions], quads, "2026-03-10", { from: "2026-02-10", to: "2026-03-10" })).toBeNull();
    expect(gone([squats, extensions], quads, "2026-03-10", { from: "2026-01-01", to: "2026-02-08" })).toBeNull();
    // Nothing else went on either: that's a break, not a lift gone.
    expect(gone([squats, extensions], quads, "2026-06-01")).toBeNull();
    expect(gone([squats], { squat: 1 }, "2026-03-10")).toBeNull();
    // The most done compound one still goes on, whatever happened to the others.
    expect(gone([weekly("lunge", [40, 40, 40, 40, 40, 40, 40, 40, 40, 40]), squats], { lunge: 1, squat: 1 }, "2026-03-10")).toBeNull();
    // A lift that only helps, or an isolation one, is no big lift to miss.
    expect(gone([squats, weekly("press", [50, 50, 50, 50], 6)], { squat: 0.5, press: 1 }, "2026-03-10")).toBeNull();
    expect(gone([weekly("extensions", [60, 60, 60, 60, 60, 60]), weekly("lunge", [40, 40, 40, 40], 6)], { extensions: 1, lunge: 1 }, "2026-03-10")).toBeNull();
  });

  it("says what a line without its big lift is read from", () => {
    const names = { extensions: "Leg Extensions" };
    expect(readFrom(["extensions"], names)).toBe("Leg Extensions");
    expect(readFrom(["extensions", "lunge", "press"], names)).toBe("3 other lifts");
    expect(readFrom([], names)).toBe("helping lifts");
  });

  /** A line at `values` % of its best, a day apart from 2 November. */
  const line = (...values: number[]) => values.map((value, i) => ({ date: addDays("2026-11-02", i), value }));
  const summaryOf = (values: number[], lifts = 4) => strengthSummary({
    window: line(...values), full: line(...values), lifts, muscle: null, week: null, lastTrained: null, today: "2026-11-29", gap: null,
  });

  it("says strength as the change over the dates, Steady under the noise", () => {
    expect(summaryOf([88.5, 100])).toMatchObject({ gain: "+13%", since: "since 2 Nov" });
    expect(summaryOf([100, 90]).gain).toBe("−10%");
    // 2% with 4 lifts or more; 3% for a line read from 3 or fewer.
    expect(summaryOf([98.04, 100]).gain).toBe("Steady");
    expect(summaryOf([97.9, 100]).gain).toBe("+2%");
    expect(summaryOf([97.9, 100], 3).gain).toBe("Steady");
    expect(summaryOf([97, 100], 3).gain).toBe("+3%");
    expect(summaryOf([100, 98.1]).gain).toBe("Steady");
    expect(strengthSummary({ window: [], full: line(100), lifts: 4, muscle: null, week: null, lastTrained: null, today: "2026-11-29", gap: null }))
      .toEqual({ gain: "–", since: "", best: "", note: "" });
  });

  it("says where the last value stands against your best", () => {
    expect(summaryOf([100, 99.51]).best).toBe("At your best");
    expect(summaryOf([100, 99.49]).best).toBe("Close to your best");
    expect(summaryOf([100, 98.1]).best).toBe("Close to your best");
    expect(summaryOf([100, 97.9]).best).toBe("2% under your best (2\u00a0Nov)");
    expect(summaryOf([100, 97.9], 3).best).toBe("Close to your best");
    expect(summaryOf([80, 100, 91]).best).toBe("9% under your best (3\u00a0Nov)");
  });

  it("sums up a picked muscle's week, or when it was last trained", () => {
    const base = { window: full, full, lifts: 1, muscle: "quadriceps", today: "2026-11-29", gap: null };
    const busy = strengthSummary({ ...base, week: week("2026-11-23", { muscles: { quadriceps: { sets: 7.5, days: 2 } } }), lastTrained: "2026-11-23" });
    expect(busy.note).toBe("2× this week · 7.5 sets");
    const once = strengthSummary({ ...base, week: week("2026-11-23", { muscles: { quadriceps: { sets: 1, days: 1 } } }), lastTrained: "2026-11-23" });
    expect(once.note).toBe("1× this week · 1 set");
    expect(strengthSummary({ ...base, week: null, lastTrained: "2026-11-23" }).note).toBe("Last trained 6 days ago");
    expect(strengthSummary({ ...base, today: "2026-12-29", week: null, lastTrained: "2026-11-23" }).note).toBe("Last trained 5 weeks ago");
    expect(strengthSummary({ ...base, week: null, lastTrained: null }).note).toBe("Not trained yet");
    expect(lastTrained(days, "chest", MUSCLES)).toBe("2026-11-18");
  });

  it("says how you're doing against before your last break", () => {
    const base = { full, lifts: 1, muscle: null, week: null, lastTrained: null, today: "2026-11-29" };
    expect(strengthSummary({ ...base, window: full, gap: { start: "2026-11-13", short: "10d" } }).note).toBe("Back to 95% of before your 10d break");
    expect(strengthSummary({ ...base, window: full.slice(0, 11), gap: { start: "2026-11-05", short: "4d" } }).note).toBe("+10% on before your 4d break");
  });

  it("gives a line's change over the window, the phases under the chart, and the diet row", () => {
    expect(windowChange(full, 4)).toBe("+5%");
    expect(windowChange(full, 3)).toBe("+5%");
    expect(windowChange([], 4)).toBe("–");
    const flat = [{ date: "2026-11-02", value: 97.5 }, { date: "2026-11-03", value: 100 }];
    expect(windowChange(flat, 4)).toBe("+3%");
    // The same wobble in a line read from 3 lifts is noise.
    expect(windowChange(flat, 3)).toBe("steady");
    const phases = [
      { kind: "maintain" as const, from: "2026-10-01", to: "2026-11-08" },
      { kind: "cut" as const, from: "2026-11-09", to: "2026-11-25" },
      { kind: "maintain" as const, from: "2026-11-26", to: "2026-11-29" },
    ];
    const dates = days.map((day) => day.date).slice(0, 10);
    expect(phaseRuns(dates, phases, 4)).toEqual([{ kind: "maintain", left: 0, width: 28 }, { kind: "cut", left: 28, width: 12 }]);
    expect(phaseRuns(dates, [{ kind: "cut", from: "2026-11-05", to: "2026-11-06" }], 4)).toEqual([{ kind: "cut", left: 12, width: 8 }]);
    // Into the cut at 90.9% (2 Nov), out of it at 95.5%: 5% up through it.
    expect(phaseRow(full, phases, 4)).toEqual({ label: "Through your cut (9 Nov – 25 Nov)", value: "+5%" });
    // The last phase is still going.
    expect(phaseRow(full, [{ kind: "bulk", from: "2026-11-09", to: "2026-11-29" }], 4)).toEqual({ label: "Bulking since 9 Nov", value: "+5%" });
    expect(phaseRow(full, [{ kind: "cut", from: "2026-11-09", to: "2026-11-29" }], 4).label).toBe("Cutting since 9 Nov");
    expect(phaseRow(full, [{ kind: "maintain", from: "2026-11-01", to: "2026-11-29" }], 4).label).toBe("Maintaining since 1 Nov");
    expect(phaseRow([{ date: "2026-11-02", value: 100 }, { date: "2026-11-10", value: 98.5 }], [{ kind: "cut", from: "2026-11-09", to: "2026-11-29" }], 4).value).toBe("steady");
    expect(phaseRow(full, [], 4)).toEqual({ label: "Diet phases from your targets", value: "–" });
  });

  it("lists a picked muscle's lifts, main ones first", () => {
    const bests = liftBests(days);
    const weights = liftWeights("triceps", ["bench", "press"], { ...MUSCLES, press: { main: ["triceps"], helping: [] } });
    const rows = liftRows(weights, days, bests, answer(lifts).names, "2026-11-29");
    expect(rows.map((row) => row.id)).toEqual(["press", "bench"]);
    expect(rows[1]).toEqual({ id: "bench", name: "Bench Press", sub: "76 kg est. max", best: "best 80 kg" });
    expect(rows[0]).toMatchObject({ sub: "", best: "–" });
    // A light day isn't how strong you are now, unless there's no other.
    const light = (...dates: string[]) => cardDays(answer(lifts.map((lift) => ({ ...lift, points: lift.points.map((done) => ({ ...done, light: dates.includes(done.date) })) }))));
    expect(liftRows(weights, light("2026-11-18"), bests, {}, "2026-11-29")[1].sub).toBe("80 kg est. max");
    expect(liftRows(weights, light("2026-11-04", "2026-11-18"), bests, {}, "2026-11-29")[1].sub).toBe("76 kg est. max");
    // The bench's last day is 18 November: named once it's over 28 days ago.
    expect(liftRows(weights, days, bests, {}, "2026-12-16")[1].sub).toBe("76 kg est. max");
    expect(liftRows(weights, days, bests, {}, "2026-12-17")[1].sub).toBe("76 kg est. max · 18 Nov");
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

  it("counts the 8 whole weeks before the shown one as your usual, whatever the range", () => {
    // Trained from a Monday, no breaks: the 8 weeks before 30 Nov, newest first.
    expect(usualWeeks("2026-11-30", "2026-09-07", [])).toEqual([
      "2026-11-23", "2026-11-16", "2026-11-09", "2026-11-02", "2026-10-26", "2026-10-19", "2026-10-12", "2026-10-05",
    ]);
    // Your first week started on a Wednesday: it's part of one, so it doesn't count.
    expect(usualWeeks("2026-11-30", "2026-11-04", [])).toEqual(["2026-11-23", "2026-11-16", "2026-11-09"]);
    expect(usualWeeks("2026-11-30", null, [])).toEqual([]);
  });

  it("steps over a break and the half-weeks either side of it, reaching back to still find 8", () => {
    // 16 days off, Wed 14 Oct to Thu 29 Oct: the weeks of 12, 19 and 26 Oct all touch it.
    const breaks = [{ start: "2026-10-14", end: "2026-10-29", days: 16 }];
    expect(usualWeeks("2026-11-30", "2026-08-03", breaks)).toEqual([
      "2026-11-23", "2026-11-16", "2026-11-09", "2026-11-02", "2026-10-05", "2026-09-28", "2026-09-21", "2026-09-14",
    ]);
    // Back on a Monday: the week you came back in is whole, so it counts.
    expect(usualWeeks("2026-11-09", "2026-08-03", [{ start: "2026-10-14", end: "2026-11-01", days: 19 }])[0]).toBe("2026-11-02");
    // Never more than 26 weeks back, however many breaks were stepped over.
    // Here only every 4th week is clear of one: 4, 8 … 24 weeks back, and the 28th is past the 26.
    const many = Array.from({ length: 40 }, (_, i) => i + 1).filter((back) => back % 4)
      .map((back) => ({ start: addDays("2026-11-30", -7 * back + 2), end: addDays("2026-11-30", -7 * back + 4), days: 3 }));
    expect(usualWeeks("2026-11-30", "2025-01-06", many)).toEqual([4, 8, 12, 16, 20, 24].map((back) => addDays("2026-11-30", -7 * back)));
  });

  it("starts your usual afresh after a break of 8 weeks or more", () => {
    // 10 weeks off, back on Thu 29 Oct: only the whole weeks since count.
    const long = [{ start: "2026-08-20", end: "2026-10-28", days: 70 }];
    expect(usualWeeks("2026-11-30", "2026-01-05", long)).toEqual(["2026-11-23", "2026-11-16", "2026-11-09", "2026-11-02"]);
    // A shorter break is stepped over instead.
    const short = [{ start: "2026-09-10", end: "2026-10-28", days: 49 }];
    expect(usualWeeks("2026-11-30", "2026-01-05", short)).toHaveLength(8);
    // The thresholds are settings: at 4 weeks, the 7-week break starts afresh too.
    const numbers = { ...NUMBERS, card: { ...NUMBERS.card, week: { ...NUMBERS.card.week, usual: { ...NUMBERS.card.week.usual, freshStartWeeks: 4 } } } };
    expect(usualWeeks("2026-11-30", "2026-01-05", short, numbers)).toHaveLength(4);
  });

  const usualWeeksList = [
    week("2026-11-02", { workouts: 3, sets: 30, seconds: 3600 * 3, soFar: { workouts: 1, sets: 8, volumeKg: 0, seconds: 3600, cardioSeconds: 0 } }),
    // A week off that wasn't a break: it counts, as nothing.
    week("2026-11-09", { soFar: { workouts: 0, sets: 0, volumeKg: 0, seconds: 0, cardioSeconds: 0 } }),
    week("2026-11-16", { workouts: 2, sets: 20, rir: 2.4, seconds: 3600 * 2, soFar: { workouts: 2, sets: 20, volumeKg: 0, seconds: 7200, cardioSeconds: 0 } }),
    week("2026-11-23", { workouts: 3, sets: 30, rir: 2, seconds: 3600 * 3, soFar: { workouts: 1, sets: 10, volumeKg: 0, seconds: 3600, cardioSeconds: 0 } }),
    week("2026-11-30", { workouts: 1, sets: 8, rir: 1.5, seconds: 3600 }),
  ];
  const counted = ["2026-11-23", "2026-11-16", "2026-11-09", "2026-11-02"];

  it("puts the shown week against the average of your usual's weeks, small and empty ones too", () => {
    const tiles = Object.fromEntries(weekTiles(usualWeeksList, "2026-11-30", counted, false).map((row) => [row.tile, row]));
    // (3 + 2 + 0 + 3) / 4 = 2 workouts.
    expect(tiles.workouts).toMatchObject({ value: "1", sub: "usual 2", trend: "down" });
    expect(tiles.sets).toMatchObject({ value: "8", sub: "usual 20", trend: "down" });
    expect(tiles.time).toMatchObject({ value: "1h 00", sub: "usual 2h 00" });
    // Effort only from the weeks that logged a RIR: (2 + 2.4) / 2 = 2.2, so RIR 1.5 is harder.
    expect(tiles.effort).toMatchObject({ value: "RIR 1.5", sub: "harder", trend: "down" });
    expect(tiles.cardio).toMatchObject({ value: "0 min", trend: "same" });
    expect(tileValue("sets", 7.5)).toBe("7.5");
  });

  it("holds a week still going against your usual by the same weekday", () => {
    const tiles = Object.fromEntries(weekTiles(usualWeeksList, "2026-11-30", counted, true).map((row) => [row.tile, row]));
    // By today you've usually done (1 + 2 + 0 + 1) / 4 = 1 workout and 9.5 sets.
    expect(tiles.workouts).toMatchObject({ value: "1", sub: "usual 1", trend: "same" });
    expect(tiles.sets).toMatchObject({ value: "8", sub: "usual 9.5", trend: "down" });
    // Effort is an average, so it's the whole weeks'.
    expect(tiles.effort.sub).toBe("harder");
    // An answer cached before weeks had their totals so far: whole weeks, as before.
    const old = usualWeeksList.map(({ soFar: _, ...rest }) => rest);
    expect(weekTiles(old, "2026-11-30", counted, true)[0].sub).toBe("usual 2");
  });

  it("shows no ups or downs until your usual has 3 weeks", () => {
    const tiles = weekTiles(usualWeeksList, "2026-11-30", counted.slice(0, 2), false);
    expect(tiles.every((row) => row.sub === "no usual yet" && row.trend === "same")).toBe(true);
    expect(weekTiles(usualWeeksList, "2026-11-30", counted.slice(0, 3), false)[0].sub).toBe("usual 2");
  });

  it("says the shown week's dates and its usual's weeks", () => {
    expect(weekPeriod("2026-11-09", 8)).toBe("9 – 15 Nov · usual: 8 weeks");
    expect(weekPeriod("2026-11-30", 3)).toBe("30 Nov – 6 Dec · usual: 3 weeks");
    expect(weekPeriod("2026-11-30", 1)).toBe("30 Nov – 6 Dec · usual: 1 of 3 weeks");
    expect(weekPeriod("2026-11-30", 8, "Wed")).toBe("30 Nov – 6 Dec · to Wed, usual: 8 weeks");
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
