import { describe, expect, it } from "vitest";
import {
  addKindNote,
  defaultAnswers,
  doneThisWeek,
  emptyScratch,
  hasBlocks,
  kindNote,
  lighterOffer,
  placeLine,
  planKindOf,
  planLine,
  planName,
  planWeek,
  scratchDays,
  scratchKind,
  scratchTotal,
  scratchWorkouts,
  upNext,
  usualLine,
  whereLine,
  type Plan,
  type PlanWorkout,
} from "../src/lib/plan";
import { historyRows, historyStats, type PlanHistory } from "../src/lib/planHistory";
import { plansBehind, trainingFrom } from "../src/lib/training";

// Cardio and Mobility plans, made from scratch (docs/training.md → Cardio and Mobility plans).
const workout = (id: string, name: string, minutes: number, exercises: PlanWorkout["exercises"] = []): PlanWorkout =>
  ({ id, name, minutes, exercises, sessionMinutes: minutes });

const make = (over: Partial<Plan>): Plan => ({
  ...defaultAnswers(),
  id: "p",
  split: "upper_lower",
  blockWeeks: 6,
  startDate: "2026-12-01",
  updatedAt: "2026-12-01T00:00:00Z",
  workouts: [],
  lastPosition: null,
  warmUp: false,
  coolDown: false,
  ...over,
} as Plan);

const gym = make({ id: "gym", split: "upper_lower", weekdays: [0, 2, 4], kind: "gym" });
const hyrox = make({ id: "hyrox", split: "hyrox", weekdays: [1, 5], kind: "hybrid" });
const cardio = make({
  id: "cardio", split: "custom", kind: "cardio", name: null, weekdays: [3, 6], minutes: 60, lighterWeek: false, easeIn: false, log: "session",
  workouts: [workout("run", "Run", 45), workout("long", "Long run", 75)],
});

describe("kinds", () => {
  it("knows Cardio and Mobility have no blocks", () => {
    expect(scratchKind("cardio")).toBe(true);
    expect(scratchKind("mobility")).toBe(true);
    expect(scratchKind("gym")).toBe(false);
    expect(scratchKind(undefined)).toBe(false);
    expect(hasBlocks(cardio)).toBe(false);
    expect(hasBlocks(gym)).toBe(true);
  });

  it("makes Your own the kind asked for, Gym or Hybrid", () => {
    expect(planKindOf("custom", "hybrid")).toBe("hybrid");
    expect(planKindOf("custom", "gym")).toBe("gym");
    expect(planKindOf("custom")).toBe("gym");
    expect(planKindOf("custom", "cardio")).toBe("gym");
    expect(planKindOf("hyrox", "gym")).toBe("hybrid");
    expect(planKindOf("full_body", "hybrid")).toBe("gym");
    expect(kindNote("custom", [gym], null, "hybrid")).toBe("A Hybrid plan. It runs beside Upper / Lower, on the same week.");
  });

  it("names a plan with no name of its own after its kind", () => {
    expect(planName(cardio)).toBe("Cardio");
    expect(planName({ ...cardio, kind: "mobility" })).toBe("Mobility");
    expect(planName({ ...cardio, name: "Half marathon" })).toBe("Half marathon");
    expect(planName({ split: "custom", kind: "gym" })).toBe("Your own");
    expect(planLine(cardio)).toBe("Cardio · 2 days · ~60 min");
  });
});

describe("Add a plan", () => {
  it("says what the kind is for and what it does to the others", () => {
    expect(addKindNote("cardio", [])).toBe("Running, cycling, swimming, rowing, sport: any mix in one plan.");
    expect(addKindNote("cardio", [gym, hyrox])).toBe("Running, cycling, swimming, rowing, sport: any mix in one plan. It runs beside Upper / Lower and Hyrox, on the same week.");
    expect(addKindNote("gym", [gym, hyrox])).toBe("Weights and machines. It takes over from Upper / Lower, which moves to Past plans.");
    expect(addKindNote("cardio", [cardio])).toContain("It takes over from Cardio, which moves to Past plans.");
  });
});

describe("the setup", () => {
  it("starts on two days the other plans leave free", () => {
    expect(scratchDays("cardio", [])).toEqual([3, 6]);
    expect(scratchDays("cardio", [0, 2, 4, 3])).toEqual([1, 6]);
    expect(scratchDays("mobility", [1, 5])).toEqual([2, 6]);
    // Every day taken: the kind's first two.
    expect(scratchDays("cardio", [0, 1, 2, 3, 4, 5, 6])).toEqual([3, 6]);
  });

  it("starts runs with a long run last, or full body then hips", () => {
    expect(scratchWorkouts("cardio", [3, 6])).toEqual([{ day: 3, name: "Run", minutes: 45 }, { day: 6, name: "Long run", minutes: 75 }]);
    expect(scratchWorkouts("cardio", [3])).toEqual([{ day: 3, name: "Run", minutes: 45 }]);
    expect(scratchWorkouts("mobility", [2, 6])).toEqual([{ day: 2, name: "Full body", minutes: 20 }, { day: 6, name: "Hips", minutes: 20 }]);
    expect(scratchTotal([{ minutes: 45 }, { minutes: 75 }, { minutes: Number.NaN }])).toBe(120);
  });
});

describe("Up next without blocks", () => {
  it("says the plan's week by the calendar instead of the block", () => {
    // How the week is going is its line under the week (docs/training.md → Your plans this week).
    const next = upNext(cardio)!;
    expect(placeLine(cardio, next, "2026-12-01")).toBe("Week 1");
    expect(placeLine(cardio, next, "2026-12-21")).toBe("Week 4");
    const gymNext = upNext({ ...gym, workouts: [workout("a", "Upper A", 50, [{ exerciseId: "x", sets: 3, repMin: 8, repMax: 12, seconds: null, restSeconds: 90 }])] })!;
    expect(placeLine(gym, gymNext, "2026-12-21")).toBe("Week 1 of 6 · 3 reps in reserve");
  });

  it("says the plan's own week on Your plans", () => {
    // Started Tue 1 Dec: week 1 is Mon 30 Nov – Sun 6 Dec, whatever was done.
    expect(whereLine(cardio, upNext(cardio)!, "2026-12-01")).toBe("Week 1 · Run next");
    expect(whereLine(cardio, upNext(cardio)!, "2026-12-14")).toBe("Week 3 · Run next");
    expect(whereLine(cardio, upNext({ ...cardio, lastPosition: 4 })!, "2026-12-03")).toBe("Week 1 · Long run next");
    expect(planWeek("2026-12-01", "2026-12-06")).toBe(1);
    expect(planWeek("2026-12-01", "2026-12-07")).toBe(2);
    expect(planWeek("2026-12-01", "2027-01-11")).toBe(7);
    expect(planWeek("2026-12-01", "2026-11-30")).toBe(1);
  });

  it("counts this week's done workouts from Monday, not skips or other plans' or last week's", () => {
    const ids = new Set(["run", "long"]);
    // Saturday 12 December: the week began Monday 7 December.
    const rows = [
      { date: "2026-12-07", planWorkoutId: "run", status: "done" },
      { date: "2026-12-10", planWorkoutId: "long", status: "skipped" },
      { date: "2026-12-11", planWorkoutId: "upper", status: "done" },
      { date: "2026-12-06", planWorkoutId: "run", status: "done" },
      { date: "2026-12-12", planWorkoutId: "long" },
      { date: "2026-12-12", planWorkoutId: null, status: "done" },
    ];
    expect(doneThisWeek(ids, rows, "2026-12-12")).toBe(2);
    expect(doneThisWeek(ids, rows, "2026-12-06")).toBe(1);
  });

  it("never offers a lighter week early", () => {
    const lifts = { dropping: ["squat", "bench"], tracked: 3 };
    expect(lighterOffer({ ...cardio, lifts }, { week: 3, lighter: false })).toBeNull();
    expect(lighterOffer({ ...gym, lifts }, { week: 3, lighter: false })).toEqual(["squat", "bench"]);
  });

  it("starts an empty workout on Every set, showing its usual time", () => {
    expect(emptyScratch("cardio", workout("run", "Run", 45))).toBe(true);
    expect(emptyScratch("gym", workout("a", "Workout A", 0))).toBe(false);
    expect(usualLine(workout("run", "Run", 45))).toBe("~45 min");
  });

  it("leaves Cardio and Mobility out of Update plan", () => {
    const now = { ...trainingFrom(defaultAnswers()), minutes: 90 };
    expect(plansBehind([cardio], now)).toEqual([]);
    expect(plansBehind([gym], now)).toHaveLength(1);
  });
});

describe("the plan's history", () => {
  const history: PlanHistory = {
    id: "cardio", name: null, kind: "cardio", split: "custom", source: "own", status: "active", startDate: "2026-12-01", endedOn: null, endReason: null,
    versions: [], events: [], blocks: [], sessions: [],
  };

  it("says it has no blocks, and where it is by its own week", () => {
    expect(historyStats(history, "2026-12-12")[2].label).toBe("no blocks");
    const rows = historyRows(history, { now: { block: 1, week: 3, blockWeeks: 6, next: "Run", title: "Week 3" }, nameOf: (id) => id });
    expect(rows[0]).toMatchObject({ key: "now", title: "Week 3", line: "Run next" });
  });
});
