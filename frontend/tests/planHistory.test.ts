import { describe, expect, it } from "vitest";
import { planName, type PlanWorkout } from "../src/lib/plan";
import {
  answerChanges,
  dateSpan,
  endLine,
  historyRows,
  historyStats,
  kindIcon,
  lengthLabel,
  pastLine,
  pastNames,
  type PastPlan,
  type PlanContent,
  type PlanHistory,
} from "../src/lib/planHistory";

const ex = (exerciseId: string) => ({ exerciseId, sets: 3, repMin: 8, repMax: 12, seconds: null, restSeconds: 90 });
const workout = (id: string, name: string, ids: string[], minutes = 50): PlanWorkout => ({ id, name, minutes, exercises: ids.map(ex) });
const content = (over: Partial<PlanContent> = {}): PlanContent => ({
  format: 1, name: null, log: "sets", goal: "muscle", weekdays: [0, 1, 3, 4], minutes: 45, experience: "some", equipment: ["gym"], goEasy: [],
  easeIn: false, split: "upper_lower", warmUp: false, coolDown: false, blockWeeks: 6, lighterWeek: true,
  workouts: [workout("ua", "Upper A", ["bench", "row"]), workout("la", "Lower A", ["squat", "rdl"])],
  ...over,
});
const nameOf = (id: string) => ({ bench: "Bench Press", row: "Barbell Row", squat: "Squat", rdl: "Romanian Deadlift", split: "Split Squat", curl: "Leg Curl" })[id] ?? id;

function history(over: Partial<PlanHistory> = {}): PlanHistory {
  return {
    id: "p1", name: null, kind: "gym", split: "upper_lower", source: "built", status: "active", startDate: "2026-11-02", endedOn: null, endReason: null,
    versions: [{ number: 1, fromDate: "2026-11-02", fromPosition: 0, reason: "started", workoutId: null, content: content() }],
    events: [], blocks: [], sessions: [],
    ...over,
  };
}

describe("plan names and lines", () => {
  it("names a plan by its own name, else its split", () => {
    expect(planName({ name: "Summer split", split: "custom" })).toBe("Summer split");
    expect(planName({ name: "  ", split: "upper_lower" })).toBe("Upper / Lower");
    expect(planName({ split: "custom" })).toBe("Your own");
  });

  it("gives each kind its disc", () => {
    expect(kindIcon("gym")).toBe("dumbbell");
    expect(kindIcon("cardio")).toBe("pulse");
    expect(kindIcon(undefined)).toBe("dumbbell");
    expect(kindIcon("unknown")).toBe("dumbbell");
  });

  it("says how long a plan ran", () => {
    expect(lengthLabel("2026-11-02", "2026-11-02")).toBe("1 day");
    expect(lengthLabel("2026-11-02", "2026-11-03")).toBe("2 days");
    expect(lengthLabel("2026-11-02", "2026-11-08")).toBe("7 days");
    expect(lengthLabel("2026-11-02", "2026-11-09")).toBe("1 week");
    expect(lengthLabel("2026-11-02", "2026-12-14")).toBe("6 weeks");
  });

  it("spans days, or names one", () => {
    expect(dateSpan("2026-12-12", "2026-12-12")).toBe("12 Dec");
    expect(dateSpan("2026-11-03", "2026-11-19")).toBe("3 – 19 Nov");
    expect(dateSpan("2026-11-03", "2026-12-07")).toBe("3 Nov – 7 Dec");
  });

  it("says how a plan ended", () => {
    expect(endLine("stopped")).toBe("Ended by you");
    expect(endLine("replaced", { name: null, split: "full_body" })).toBe("Replaced by Full body");
    expect(endLine("replaced", null)).toBe("Replaced by a new plan");
  });

  it("sums up a past plan and the list", () => {
    const past: PastPlan = {
      id: "a", name: null, kind: "gym", split: "full_body", goal: "muscle", weekdays: [0, 2, 4], minutes: 45, startDate: "2026-10-13", endedOn: "2026-11-02",
      endReason: "replaced", done: 8, skipped: 1, versions: 1,
    };
    expect(pastLine(past, "2026-12-11")).toBe("13 Oct – 2 Nov · 2 weeks · 8 done · 1 skipped");
    expect(pastLine({ ...past, skipped: 0 }, "2026-12-11")).toBe("13 Oct – 2 Nov · 2 weeks · 8 done");
    expect(pastNames([past])).toBe("Full body");
    expect(pastNames([past, { name: "Summer", split: "custom" }])).toBe("Full body and Summer");
    expect(pastNames([past, { name: "Summer", split: "custom" }, { name: null, split: "hyrox" }])).toBe("Full body, Summer and 1 more");
  });
});

describe("answerChanges", () => {
  it("lists what Edit plan or Your training changed", () => {
    expect(answerChanges(content(), content({ minutes: 60, warmUp: true, coolDown: true }))).toEqual(["45 → 60 min", "warm-up on", "cool-down on"]);
    expect(answerChanges(content(), content({ weekdays: [0, 2, 4] }))).toEqual(["4 days → 3 days"]);
    expect(answerChanges(content(), content({ weekdays: [0, 1, 3, 5] }))).toEqual(["Other days"]);
    expect(answerChanges(content(), content({ goal: "strength", split: "full_body" }))).toEqual(["Muscle → Strength", "Upper / Lower → Full body"]);
    expect(answerChanges(content(), content({ equipment: ["dumbbells"], lighterWeek: false }))).toEqual(["Equipment", "lighter week off"]);
    expect(answerChanges(content(), content())).toEqual([]);
  });
});

describe("historyRows", () => {
  it("shows only Started for a plan kept before history began", () => {
    const rows = historyRows(history(), { nameOf });
    expect(rows.map((row) => row.title)).toEqual(["Started"]);
    expect(rows[0]).toMatchObject({ version: 1, used: "No workouts with it yet", line: "Muscle · Upper / Lower · 4 days · 45 min", date: "2 Nov" });
  });

  it("says when a try for a stuck lift went in, and when it came out", () => {
    const more = content({ workouts: [{ ...workout("ua", "Upper A", ["bench", "row"]), exercises: [{ ...ex("bench"), sets: 4 }, ex("row")] }, workout("la", "Lower A", ["squat", "rdl"])] });
    const rows = historyRows(history({
      versions: [
        { number: 1, fromDate: "2026-11-02", fromPosition: 0, reason: "started", workoutId: null, content: content() },
        { number: 2, fromDate: "2026-12-13", fromPosition: 24, reason: "try", workoutId: null, content: more },
        { number: 3, fromDate: "2026-12-14", fromPosition: 24, reason: "tryBack", workoutId: null, content: content() },
      ],
    }), { nameOf });
    expect(rows.slice(0, 2).map((row) => [row.icon, row.title, row.line])).toEqual([
      ["undo", "A try taken back", "Upper A changed"],
      ["edit", "Trying something for a lift", "Upper A changed"],
    ]);
  });

  it("shows a block's accessory swaps, and their undo", () => {
    const swapped = content({ workouts: [workout("ua", "Upper A", ["bench", "row"]), { ...workout("la", "Lower A", ["squat", "split"]), exercises: [ex("squat"), { ...ex("split"), origin: "curl", swappedFrom: "curl" }] }] });
    const rows = historyRows(history({
      versions: [
        { number: 1, fromDate: "2026-11-02", fromPosition: 0, reason: "started", workoutId: null, content: content() },
        { number: 2, fromDate: "2026-12-13", fromPosition: 24, reason: "swaps", workoutId: null, content: swapped },
        { number: 3, fromDate: "2026-12-14", fromPosition: 24, reason: "swaps", workoutId: null, content: content() },
      ],
    }), { nameOf });
    expect(rows.map((row) => [row.icon, row.title, row.line])).toEqual([
      ["swap", "Swaps undone", "Back to how it was"],
      ["swap", "Accessories swapped", "Leg Curl → Split Squat"],
      ["play", "Started", "Muscle · Upper / Lower · 4 days · 45 min"],
    ]);
  });

  it("places each lighter week by the ones before it in the same sequence", () => {
    // Taken at 8 and at 20, then the block started again (new workout ids) and another at 4.
    const again = content({ easeIn: true, blocksBefore: 3, workouts: [workout("ua2", "Upper A", ["bench"]), workout("la2", "Lower A", ["squat"])] });
    const lighter = (on: string, position: number) => ({ kind: "lighter", on, position, detail: null });
    const rows = historyRows(history({
      versions: [
        { number: 1, fromDate: "2026-11-02", fromPosition: 0, reason: "started", workoutId: null, content: content() },
        { number: 2, fromDate: "2027-01-18", fromPosition: 0, reason: "return", workoutId: null, content: again },
      ],
      events: [lighter("2026-11-16", 8), lighter("2026-12-07", 20), lighter("2027-01-25", 4)],
    }), { nameOf });
    expect(rows.filter((row) => row.icon === "feather").map((row) => row.line)).toEqual([
      "In block 4, week 2: a new block after it",
      "In block 2, week 3: a new block after it",
      "In block 1, week 3: a new block after it",
    ]);
  });

  it("puts now first, then the record newest first", () => {
    const v2 = content({ minutes: 60 });
    const v3 = content({ minutes: 60, workouts: [workout("ua", "Upper A", ["bench", "row"]), workout("la", "Lower A", ["squat", "split"])] });
    const rows = historyRows(history({
      versions: [
        { number: 1, fromDate: "2026-11-02", fromPosition: 0, reason: "started", workoutId: null, content: content() },
        { number: 2, fromDate: "2026-11-16", fromPosition: 8, reason: "answers", workoutId: null, content: v2 },
        { number: 3, fromDate: "2026-11-23", fromPosition: 12, reason: "workout", workoutId: "la", content: v3 },
      ],
      events: [{ kind: "lighter", on: "2026-11-30", position: 18, detail: null }],
      blocks: [
        { block: 1, from: "2026-11-02", to: "2026-12-04", done: 19, skipped: 1 },
        { block: 2, from: "2026-12-07", to: "2026-12-09", done: 2, skipped: 0 },
      ],
      sessions: [
        { id: "s1", date: "2026-11-03", name: "Upper A", status: "done", planWorkoutId: "ua", position: 0, version: 1, block: 1, week: 1 },
        { id: "s2", date: "2026-11-24", name: "Lower A", status: "done", planWorkoutId: "la", position: 13, version: 3, block: 1, week: 4 },
        { id: "s3", date: "2026-11-25", name: "Upper A", status: "skipped", planWorkoutId: "ua", position: 14, version: 3, block: 1, week: 4 },
      ],
    }), { nameOf, now: { block: 2, week: 1, blockWeeks: 6, next: "Upper B" } });
    expect(rows.map((row) => row.title)).toEqual([
      "Block 2 · week 1 of 6",
      "Block 2 began",
      "Lighter week, taken early",
      "You changed Lower A",
      "You changed the plan",
      "Started",
    ]);
    expect(rows[0]).toMatchObject({ now: true, date: "Now", line: "Upper B next" });
    expect(rows[1].well).toBe("Block 1 · 2 Nov – 4 Dec · 19 done, 1 skipped");
    // 18 workouts in at 4 a week: block 1, week 5.
    expect(rows[2].line).toBe("In block 1, week 5: a new block after it");
    expect(rows[3]).toMatchObject({ line: "+ Split Squat · − Romanian Deadlift", version: 3, used: "1 workout with it" });
    expect(rows[4]).toMatchObject({ line: "45 → 60 min", version: 2, used: "No workouts with it" });
    expect(rows[5]).toMatchObject({ used: "1 workout with it" });
  });

  it("ends a past plan with how it ended and its last block", () => {
    const rows = historyRows(history({
      status: "ended", endedOn: "2026-11-20", endReason: "replaced", source: "again",
      events: [{ kind: "ended", on: "2026-11-20", position: null, detail: "replaced" }],
      blocks: [{ block: 1, from: "2026-11-03", to: "2026-11-19", done: 6, skipped: 0 }],
    }), { nameOf, now: { block: 1, week: 3, blockWeeks: 6, next: "Upper A" }, replacedBy: { name: null, split: "full_body" } });
    // An ended plan has no "now".
    expect(rows.map((row) => row.title)).toEqual(["Replaced by Full body", "Started again"]);
    expect(rows[0].well).toBe("Block 1 · 3 – 19 Nov · 6 done, 0 skipped");
    expect(rows[1].used).toBe("No workouts with it");
  });

  it("makes a break's answer and its version one row", () => {
    const renewed = content({ easeIn: true, workouts: [workout("ua2", "Upper A", ["bench", "row"]), workout("la2", "Lower A", ["squat", "rdl"])] });
    const rows = historyRows(history({
      versions: [
        { number: 1, fromDate: "2026-11-02", fromPosition: 0, reason: "started", workoutId: null, content: content() },
        { number: 2, fromDate: "2026-12-10", fromPosition: 9, reason: "return", workoutId: null, content: renewed },
      ],
      events: [{ kind: "return", on: "2026-12-10", position: null, detail: "again" }],
    }), { nameOf });
    expect(rows.map((row) => row.title)).toEqual(["Back after a break", "Started"]);
    expect(rows[0]).toMatchObject({ line: "Started the block again, easing in", version: 2 });
  });

  it("picks up after a break with no version", () => {
    const rows = historyRows(history({ events: [{ kind: "return", on: "2026-12-10", position: null, detail: "pickup" }] }), { nameOf });
    expect(rows[0]).toMatchObject({ title: "Back after a break", line: "Picked up where you left off" });
    expect(rows[0].version).toBeUndefined();
  });

  it("names a renamed workout and a remade plan", () => {
    const renamed = content({ workouts: [workout("ua", "Push day", ["bench", "row"]), workout("la", "Lower A", ["squat", "rdl"])] });
    const remade = content({ split: "full_body", workouts: [workout("fa", "Full body A", ["squat", "bench"])] });
    const rows = historyRows(history({
      versions: [
        { number: 1, fromDate: "2026-11-02", fromPosition: 0, reason: "started", workoutId: null, content: content() },
        { number: 2, fromDate: "2026-11-05", fromPosition: 2, reason: "workout", workoutId: "ua", content: renamed },
        { number: 3, fromDate: "2026-11-09", fromPosition: 4, reason: "answers", workoutId: null, content: remade },
      ],
    }), { nameOf });
    expect(rows[0]).toMatchObject({ title: "You changed the plan", line: "Upper / Lower → Full body · workouts made again" });
    expect(rows[1]).toMatchObject({ title: "You changed Push day", line: "Was Upper A" });
  });
});

describe("historyStats", () => {
  it("counts how long, done and skipped, versions and blocks", () => {
    const stats = historyStats(history({
      sessions: [
        { id: "s1", date: "2026-11-03", name: null, status: "done", planWorkoutId: "ua", position: 0, version: 1, block: 1, week: 1 },
        { id: "s2", date: "2026-11-04", name: null, status: "skipped", planWorkoutId: "la", position: 1, version: 1, block: 1, week: 1 },
      ],
      blocks: [{ block: 1, from: "2026-11-03", to: "2026-11-04", done: 1, skipped: 1 }],
    }), "2026-12-14");
    expect(stats).toEqual([
      { value: "6 weeks", label: "since 2 Nov" },
      { value: "1 done", label: "1 skipped" },
      { value: "1 version", label: "1 block" },
    ]);
    expect(historyStats(history({ endedOn: "2026-11-20", status: "ended" }), "2026-12-14")[0]).toEqual({ value: "2 weeks", label: "2 – 20 Nov" });
  });
});
