import { describe, expect, it } from "vitest";
import {
  blockTitle, conditioningRow, doneCard, dueLine, endsPeriod, historyWell, paceSpan, periodAfter, periodWeeks, reasonLine, tipLine, verdictLabel,
  type BlockReview, type ReviewBody, type ReviewConditioning,
} from "../src/lib/blockReview";
import {
  areaBars, isPeriod, minuteBars, periodNext, periodReason, periodRule, periodSub, periodTiles, periodTip, periodTitle, workoutSection,
  type PeriodReview, type PeriodWorkout,
} from "../src/lib/periodReview";
import { historyRows, type PlanHistory } from "../src/lib/planHistory";

// Cardio and Mobility plans reviewed every 6 weeks, and a Hybrid block's stations and runs (docs/training.md → Block
// review, F3): the server judges; these are the words the app puts on it.

const body = (over: Partial<ReviewBody> = {}): ReviewBody => ({
  fromKg: 84.8, toKg: 83.9, rateKg: -0.15, aimRateKg: 0, phase: "maintain", phaseAll: true, kcal: 2690, targetKcal: 2700,
  proteinDays: 30, loggedDays: 38, days: 42, ...over,
});
const run = (name: string, over: Partial<PeriodWorkout> = {}): PeriodWorkout => ({
  id: name, name, done: 6, planned: 6, hard: 0, effortFrom: 5, effortTo: 5, exerciseId: "run",
  fromMetres: 5000, fromPace: 372, toMetres: 5000, toPace: 358, change: 0.038, tone: "up", reason: "faster", ...over,
});
function period(over: Partial<PeriodReview> = {}): PeriodReview {
  return {
    planId: "p2", name: "Running", kind: "cardio", log: "sets", block: 1, from: "2026-11-02", to: "2026-12-13", weeks: 6, verdict: "worked",
    done: 17, planned: 18, skipped: 1, minutes: 131, planMinutes: 135, effortFrom: 5, effortTo: 1, judged: 3, up: 3, held: 0, down: 0,
    workouts: [
      run("Easy run"),
      run("Intervals", { fromPace: 295, toPace: 281, change: 0.047 }),
      run("Long run", { fromMetres: 8000, toMetres: 11200, fromPace: 350, toPace: 350, change: 0, reason: "further" }),
    ],
    weekMinutes: [120, 135, 140, 110, 135, 150].map((minutes, index) => ({ week: index + 1, minutes, done: 3 })),
    areas: [], body: body(), next: { block: 2, starts: "2026-12-14" }, tip: null, answer: null,
    ...over,
  };
}
const session = (name: string, from: number, to: number, done = 6): PeriodWorkout =>
  run(name, { done, effortFrom: from, effortTo: to, exerciseId: null, fromMetres: null, fromPace: null, toMetres: null, toPace: null, change: null, tone: "few", reason: null });
const mobility = (over: Partial<PeriodReview> = {}) => period({
  name: "Morning mobility", kind: "mobility", verdict: "kept", done: 27, planned: 30, skipped: 0, minutes: 68, planMinutes: 75, effortFrom: 1, effortTo: 1,
  judged: 0, up: 0, workouts: [session("Morning flow", 1, 1, 27)],
  weekMinutes: [5, 5, 4, 5, 4, 4].map((done, index) => ({ week: index + 1, minutes: done * 15, done })),
  areas: [{ muscle: "hamstrings", sessions: 24 }, { muscle: "shoulders", sessions: 6 }],
  ...over,
});

describe("6 weeks at a time", () => {
  it("calls a period by its weeks, everywhere a block has its number", () => {
    expect([periodWeeks(1), periodWeeks(2)]).toEqual(["1–6", "7–12"]);
    expect([blockTitle(2, "cardio"), blockTitle(2, "mobility"), blockTitle(2, "gym"), blockTitle(2)]).toEqual(["Weeks 7–12", "Weeks 7–12", "Block 2", "Block 2"]);
    expect(periodTitle(period())).toBe("Weeks 1–6");
    expect(periodSub("Running", period())).toBe("Running · 2 Nov – 13 Dec");
    expect([isPeriod(period()), isPeriod(mobility())]).toEqual([true, true]);
    expect(dueLine({ block: 1, verdict: "kept", weeks: 6 }, "cardio")).toEqual({ title: "Weeks 1–6 done · kept it up", sub: "See how the 6 weeks went" });
    expect(dueLine({ block: 1, verdict: "worked", weeks: 6 }, "gym").title).toBe("Block 1 done · it worked");
    expect(doneCard({ block: 1, verdict: "worked", weeks: 6 }, "Running", "Mon", "cardio")).toEqual({
      title: "Weeks 1–6 of Running are done", verdict: "It worked", sub: "See how the 6 weeks went · Weeks 7–12 start Mon",
    });
    expect(historyWell({ block: 2, from: "2026-12-14", to: "2027-01-24", done: 19, skipped: 2, verdict: "onoff" }, "mobility").title).toBe("Weeks 7–12 · on and off");
    expect([verdictLabel("kept"), verdictLabel("onoff"), verdictLabel("missed")]).toEqual(["Kept it up", "On and off", "Mostly missed"]);
  });

  it("ends a period with a workout on or after its last planned day, as the server does", () => {
    // Tue Thu Sat from Mon 2 Nov: Saturday 12 Dec is weeks 1–6's last planned day.
    const plan = { startDate: "2026-11-02", weekdays: [1, 3, 5] };
    expect(endsPeriod("2026-12-10", plan)).toBeNull();
    expect(endsPeriod("2026-12-12", plan)).toBe(1);
    expect(endsPeriod("2026-12-13", plan)).toBe(1);
    expect(endsPeriod("2026-12-15", plan)).toBeNull();
    expect(endsPeriod("2027-01-23", plan)).toBe(2);
    // Started on a Thursday: the weeks still run Monday to Sunday.
    expect(endsPeriod("2026-12-12", { ...plan, startDate: "2026-11-05" })).toBe(1);
    expect(endsPeriod("2026-10-30", plan)).toBeNull();
    expect(periodAfter(1, "2026-11-05")).toBe("2026-12-14");
  });
});

describe("a Cardio plan's review", () => {
  it("says what each run did when there are paces to compare", () => {
    expect(periodReason(period())).toBe("All 3 moved on: Easy run got 4% faster, Intervals got 5% faster and Long run went 3.2 km further.");
    const mixed = period({
      verdict: "mixed", up: 1, held: 1, down: 1,
      workouts: [run("Easy run", { change: 0.03 }), run("Intervals", { tone: "held", change: 0.004 }), run("Long run", { tone: "down", change: -0.04, reason: null })],
    });
    expect(periodReason(mixed)).toBe("Easy run got 3% faster, Intervals held and Long run slowed 4%.");
    expect(periodReason(period({ verdict: "little", done: 7 }))).toBe("7 of 18 workouts were done. Six weeks need at least half to say whether they moved on.");
    expect(periodRule(period())).toContain("2.5% faster or more is up");
    expect(periodRule(period({ judged: 0 }))).toContain("With distance and time logged, it compares pace instead.");
  });

  it("puts each run's pace or distance on a row with its tag", () => {
    const section = workoutSection(period());
    expect(section).toMatchObject({ title: "Runs", hint: "weeks 1–2 → 5–6" });
    expect(section?.rows.map(({ span, tag, tone }) => [span, tag, tone])).toEqual([
      ["6:12 → 5:58 /km", "4% faster", "up"],
      ["4:55 → 4:41 /km", "5% faster", "up"],
      ["8.0 → 11.2 km", "further", "up"],
    ]);
    const easier = workoutSection(period({ workouts: [run("Intervals", { fromPace: 295, toPace: 294, change: 0.003, reason: "easier" }), run("Long run", { tone: "few", done: 1 })] }));
    expect(easier?.rows.map(({ span, tag }) => [span, tag])).toEqual([["4:55 → 4:54 /km", "easier"], ["", "1 day only"]]);
    // A row or a bike says its own unit, so the section is Workouts.
    const row = workoutSection(period({ workouts: [run("Row", { exerciseId: "rowing-stationary", fromPace: 240, toPace: 230 })] }));
    expect(row?.title).toBe("Workouts");
    expect(row?.rows[0].span).toBe("2:00 → 1:55 /500 m");
    expect(paceSpan(360, 300, "bicycling")).toBe("10.0 → 12.0 km/h");
  });

  it("without paces, says how much was done and how it felt", () => {
    const kept = period({ log: "session", verdict: "kept", done: 16, judged: 0, up: 0, workouts: [session("Easy run", 5, 1), session("Intervals", 10, 10, 5), session("Long run", 5, 5, 5)] });
    expect(periodReason(kept)).toBe("16 of 18 workouts done, and the same minutes felt easier by the end.");
    const section = workoutSection(kept);
    expect(section).toMatchObject({ title: "Workouts", hint: "done · how it felt, weeks 1–2 → 5–6" });
    expect(section?.rows.map(({ span, tag }) => [span, tag])).toEqual([["Steady → Easy", "6 of 6"], ["Hard", "5 of 6"], ["Steady", "5 of 6"]]);
  });

  it("has three tiles, minutes a week against the plan, and what comes next", () => {
    expect(periodTiles(period()).map((tile) => [tile.value, tile.label])).toEqual([
      ["17 of 18", "workouts done"], ["131 min", "a week, plan 135"], ["Easier", "how it felt by weeks 5–6"],
    ]);
    const { bars, aim } = minuteBars(period());
    expect(bars[0]).toMatchObject({ label: "Week 1", value: "120 min", hit: false, low: true });
    expect(bars[5]).toMatchObject({ label: "Week 6", value: "150 min", hit: true });
    expect(aim).toBeCloseTo(135 / 162);
    expect(minuteBars(period({ block: 2 })).bars[0].label).toBe("Week 7");
    expect(periodNext(period())).toBe("Weeks 7–12 carry on with the same days and workouts. The next review comes after Sun 24 Jan.");
    expect(periodNext(period({ next: null }))).toBe("The plan ended with these weeks.");
  });

  it("words each tip", () => {
    const tip = (kind: string, over: Partial<PeriodReview["tip"]> = {}, review = period()) => periodTip({ ...review, tip: { kind, ...over } });
    expect(tip("fewerDays", { value: 2, count: 3 })).toEqual({ line: "About 2 of your 3 days a week happened. A 2-day plan would fit those weeks.", edit: true });
    expect(tip("hardSlowed", { workout: "Long run", count: 4, value: 6 })).toEqual({ line: "Long run slowed and felt Hard on 4 of 6 days. Easing off for a few weeks usually brings it back.", edit: false });
    expect(tip("moreTime", { workout: "Long run", value: 5 })?.line).toBe("Every workout felt Easy or Steady in weeks 5–6. 5 more minutes on Long run would move it on.");
    expect(tip("logDistance")?.line).toBe("Log distance and time, and the next review can say whether you got faster.");
    expect(tip("shorter", { value: 10, count: 15 }, mobility())?.line).toBe("Shorter might stick: 10 minutes a session instead of 15.");
    expect(tip("rareArea", { muscle: "shoulders", count: 6, value: 27, workout: "Morning flow" }, mobility())?.line)
      .toBe("Shoulders came up in 6 of 27 sessions. A hold for shoulders in Morning flow would even it out.");
    expect(tip("other")).toBeNull();
  });
});

describe("a Mobility plan's review", () => {
  it("counts sessions, most weeks, and the areas stretched", () => {
    expect(periodReason(mobility())).toBe("27 of 30 sessions done, most weeks all 5.");
    const onOff = mobility({ verdict: "onoff", done: 19, weekMinutes: [3, 3, 4, 3, 3, 3].map((done, index) => ({ week: index + 1, minutes: done * 15, done })) });
    expect(periodReason(onOff)).toBe("19 of 30 sessions done. Most weeks had 3 of the 5.");
    expect(periodTiles(mobility()).map((tile) => [tile.value, tile.label])).toEqual([["27 of 30", "sessions done"], ["68 min", "a week, plan 75"], ["Easy", "how it felt"]]);
    expect(areaBars(mobility()).map(({ label, value, low }) => [label, value, low])).toEqual([["Hamstrings", "24 of 27", false], ["Shoulders", "6 of 27", true]]);
    expect(workoutSection(mobility())).toBeNull();
    expect(periodRule(mobility())).toBe("Sessions done against the plan's over the 6 weeks: 80% or more is kept it up, half or more on and off, under half mostly missed.");
    expect(periodNext(mobility())).toBe("Weeks 7–12 carry on with the same days. The next review comes after Sun 24 Jan.");
  });
});

describe("a Hybrid block's stations and runs", () => {
  const item = (over: Partial<ReviewConditioning>): ReviewConditioning => ({
    workoutId: "w", name: "Stations A", kind: "circuit", exerciseId: null, fromRounds: 3, toRounds: 3, from: 485, to: 455, change: 0.062, tone: "up", days: 6, ...over,
  });

  it("shows a circuit's time, a round's when the rounds changed, and runs' pace", () => {
    expect(conditioningRow(item({}))).toEqual({ span: "24:15 → 22:45", tag: "6% faster", tone: "up" });
    expect(conditioningRow(item({ toRounds: 4 })).span).toBe("8:05 → 7:35 a round");
    expect(conditioningRow(item({ name: "Runs A", kind: "runs", exerciseId: "run", fromRounds: null, toRounds: null, from: 300, to: 312, change: -0.04, tone: "down" })))
      .toEqual({ span: "5:00 → 5:12 /km", tag: "4% slower", tone: "down" });
    expect(conditioningRow(item({ from: null, to: null, tone: "few", days: 1 })).tag).toBe("1 day only");
  });

  it("counts them with the lifts in the reason, and names one that slowed with its days missed", () => {
    const hybrid = {
      planId: "p3", name: null, split: "hyrox", block: 1, from: "2026-11-02", to: "2026-12-13", weeks: 6, verdict: "worked", done: 23, planned: 24, skipped: 1,
      setShare: 0.93, rir: 2.3, planRir: 2.4, judged: 3, up: 2, held: 0, down: 1, averageChange: null,
      lifts: [{ exerciseId: "squat", from: 100, to: 105, change: 0.05, tone: "up", days: 12, main: true }], muscles: [], aim: { low: 10, high: 14 },
      body: body({ phase: "cut" }), next: { block: 2, starts: "2026-12-14" }, tip: null, answer: null, lastWorking: 5, kind: "hybrid",
      conditioning: [item({}), item({ name: "Runs A", kind: "runs", exerciseId: "run", from: 300, to: 312, change: -0.04, tone: "down" })],
    } satisfies BlockReview;
    expect(reasonLine(hybrid, (id) => id)).toBe("2 of 3 went up and Runs A slowed 4%, while you were on a cut.");
    expect(tipLine({ ...hybrid, tip: { kind: "dropMissed", workout: "Runs A", count: 1 } }, (id) => id)?.line)
      .toBe("Runs A slowed while you missed 1 day of it. It usually comes back once the days do.");
  });
});

describe("History of a Cardio plan", () => {
  it("has a row as each 6 weeks begin, with the review of the 6 before", () => {
    const history = {
      id: "p2", name: "Running", split: "custom", kind: "cardio", source: "own", status: "active", startDate: "2026-11-02", endedOn: null,
      versions: [{ number: 1, fromDate: "2026-11-02", fromPosition: 0, reason: "started", workoutId: null, content: null }],
      events: [],
      blocks: [
        { block: 1, from: "2026-11-02", to: "2026-12-13", done: 17, skipped: 1, verdict: "worked", seen: false },
        { block: 2, from: "2026-12-14", to: "2026-12-15", done: 1, skipped: 0 },
      ],
      sessions: [],
    } as unknown as PlanHistory;
    const now = { block: 2, week: 7, blockWeeks: 6, next: "Easy run", title: "Week 7" };
    const began = historyRows(history, { nameOf: (id) => id, now }).find((row) => row.key === "b2");
    expect(began).toMatchObject({ title: "Weeks 7–12 began", line: "Same days and workouts", review: { block: 1, title: "Weeks 1–6 · it worked" } });
    // Over, the next 6 weeks not begun: under Now.
    expect(historyRows({ ...history, blocks: [history.blocks[0]] }, { nameOf: (id) => id, now })[0]).toMatchObject({ now: true, review: { block: 1 } });
    // Before its verdict, it's summed up.
    const plain = historyRows({ ...history, blocks: [{ ...history.blocks[0], verdict: null }, history.blocks[1]] }, { nameOf: (id) => id });
    expect(plain.find((row) => row.key === "b2")?.well).toBe("Weeks 1–6 · 2 Nov – 13 Dec · 17 done, 1 skipped");
  });
});
