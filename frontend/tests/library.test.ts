import { describe, expect, it } from "vitest";
import {
  builtSplits,
  dayNote,
  defaultDays,
  easyWords,
  fitLine,
  fitTitle,
  fittedWords,
  kitWords,
  levelNote,
  libraryName,
  pickLine,
  rowLine,
  spread,
  startDay,
  startText,
  thirdStat,
  youLine,
  type LibraryChange,
  type LibraryPlan,
} from "../src/lib/library";
import { defaultAnswers, planLine, type Plan, type PlanWorkout } from "../src/lib/plan";
import { historyRows, type PlanHistory } from "../src/lib/planHistory";

// The plan library (docs/training.md → The plan library): the server fits a written plan; these word it.
const workout = (name: string, minutes = 50): PlanWorkout => ({ id: name, name, minutes, exercises: [] });

const library = (over: Partial<LibraryPlan> = {}, changes: LibraryChange[] = [], poor: string[] = []): LibraryPlan => ({
  id: "first-steps",
  kind: "gym",
  name: "First steps",
  goal: "muscle",
  level: "new",
  days: 3,
  sample: [0, 2, 4],
  minutes: 50,
  for: "New to lifting.",
  how: "Two full-body workouts take turns.",
  priorities: [],
  log: "sets",
  weeks: null,
  fit: { workouts: [workout("Full body A"), workout("Full body B")], changes, minutes: 50, poor },
  ...over,
});

const make = (over: Partial<Plan>): Plan => ({
  ...defaultAnswers(),
  id: "p",
  split: "upper_lower",
  blockWeeks: 6,
  startDate: "2026-12-01",
  updatedAt: "2026-12-01T00:00:00Z",
  workouts: [],
  lastPosition: null,
  ...over,
} as Plan);

const NAMES: Record<string, string> = {
  "leg-press": "Leg Press",
  "goblet-squat": "Goblet Squat",
  "barbell-bench-press-medium-grip": "Barbell Bench Press - Medium Grip",
  "front-squat-clean-grip": "Front Squat (Clean Grip)",
  "face-pull": "Face Pull",
  "plank": "Plank",
  "sled-push": "Sled Push",
};
const nameOf = (id: string) => NAMES[id] ?? id;

describe("words", () => {
  it("says what kit was missing and which joint", () => {
    expect(kitWords(["machine"])).toBe("no machines");
    expect(kitWords(["machine", "cable"])).toBe("no machines or cables");
    expect(kitWords([])).toBe("not in your kit");
    expect(easyWords("knees")).toBe("easy on knees");
    expect(easyWords("lower-back")).toBe("easy on lower back");
  });

  it("shortens exercise names", () => {
    expect(libraryName("Barbell Bench Press - Medium Grip")).toBe("Barbell Bench Press");
    expect(libraryName("Front Squat (Clean Grip)")).toBe("Front Squat");
    expect(libraryName("Rowing, Stationary")).toBe("Rowing, Stationary");
  });

  it("says Pick a plan's line by kind", () => {
    expect(pickLine("gym", 5)).toBe("5 written plans, fitted to your kit and time");
    expect(pickLine("hybrid", 1)).toBe("1 written plan, fitted to your kit and time");
    expect(pickLine("mobility", 2)).toBe("2 written plans, fitted to your days and time");
    expect(pickLine("cardio", null)).toBe("Written plans, fitted to your kit and time");
  });

  it("shows the block, a Cardio plan's weeks, or Mobility's review", () => {
    expect(thirdStat({ kind: "gym" })).toEqual({ label: "Block", value: "6 weeks" });
    expect(thirdStat({ kind: "cardio", weeks: ["a", "b", "c"] })).toEqual({ label: "Weeks", value: "3" });
    expect(thirdStat({ kind: "mobility" })).toEqual({ label: "Review", value: "Every 6 weeks" });
  });

  it("adds Go easy on to the using line", () => {
    const training = { minutes: 45, experience: "some" as const, equipment: ["home" as const], goEasy: ["knees" as const, "lower-back" as const], warmUp: false, coolDown: false, priorities: [] };
    expect(youLine(training)).toBe("Home gym · 45 min · Some experience · easy on lower back and knees");
    expect(youLine({ ...training, goEasy: [] })).toBe("Home gym · 45 min · Some experience");
  });
});

describe("fitted to you", () => {
  it("has nothing to say about a plan that fits", () => {
    const plan = library();
    expect(fitTitle(plan)).toBe("Nothing to change");
    expect(fitLine(plan)).toBe("Fits your kit and time");
    expect(rowLine(plan)).toBe("~50 min · New to lifting · Fits your kit and time");
    expect(fittedWords(plan, 50, nameOf)).toEqual({ lines: [], dropped: "", swaps: 0, out: 0 });
  });

  it("lists swaps once, and what time left out", () => {
    const plan = library({}, [
      { workout: "Full body B", from: "leg-press", to: "goblet-squat", why: "kit", need: ["machine"] },
      { workout: "Full body C", from: "leg-press", to: "goblet-squat", why: "kit", need: ["machine"] },
      { workout: "Full body A", from: "front-squat-clean-grip", to: "goblet-squat", why: "easy", joint: "knees" },
      { workout: "Full body A", from: "sled-push", to: null, why: "kit", need: ["stations"] },
      { workout: "Full body A", from: "face-pull", to: null, why: "time" },
      { workout: "Full body B", from: "plank", to: null, why: "time" },
      { workout: "Full body B", from: "face-pull", to: null, why: "time" },
    ]);
    const words = fittedWords(plan, 45, nameOf);
    expect(words.lines).toEqual([
      "Leg Press → Goblet Squat · no machines",
      "Front Squat → Goblet Squat · easy on knees",
      "Sled Push left out · no stations",
    ]);
    expect(words.dropped).toBe("Left out to fit 45 min: Face Pull · Plank");
    expect(fitTitle(plan)).toBe("Fitted to you");
    expect(fitLine(plan)).toBe("3 swaps · 4 left out for you");
  });

  it("says rounds cut, runs on the bike, and a poor fit", () => {
    const circuit = library({}, [{ workout: "Stations", from: "sled-push", to: null, why: "rounds", rounds: 3 }]);
    expect(fittedWords(circuit, 25, nameOf).lines).toEqual(["Stations: 3 rounds to fit 25 min"]);
    expect(fitLine(circuit)).toBe("1 left out for you");

    const runs = library({ kind: "cardio", weeks: ["1", "2"] }, [{ workout: "Easy run", from: null, to: null, why: "bike", joint: "knees" }]);
    expect(fittedWords(runs, 30, nameOf).lines).toEqual(["Runs go on the bike for the same minutes · easy on knees"]);
    expect(fitLine(runs)).toBe("On the bike for you");
    expect(rowLine(runs)).toBe("~50 min · 2 weeks · On the bike for you");
    expect(fitLine(library({ kind: "cardio" }))).toBe("Fits as written");

    const poor = library({}, [], ["Full body A"]);
    expect(fitTitle(poor)).toBe("Not a good fit");
    expect(fitLine(poor)).toBe("Most of it needs other kit");

    const holds = library({ kind: "mobility", fit: { workouts: [workout("Desk reset", 10)], changes: [], minutes: 10, poor: [] } });
    expect(rowLine(holds)).toBe("~10 min · Fits: no kit needed");
  });

  it("warns someone new off a plan for a year or more", () => {
    expect(levelNote({ kind: "gym", level: "experienced" }, "new")).toMatch(/^Made for a year or more/);
    expect(levelNote({ kind: "gym", level: "experienced" }, "some")).toBe("");
    expect(levelNote({ kind: "gym", level: "some" }, "new")).toBe("");
  });
});

describe("days", () => {
  it("spreads days as far apart as they go", () => {
    expect(spread([0, 1, 2, 3, 4, 5, 6], 3)).toEqual([0, 3, 6]);
    expect(spread([1, 3, 5], 2)).toEqual([1, 5]);
    expect(spread([1, 3], 5)).toEqual([1, 3]);
  });

  it("opens on the kind's days, the plan's own week, or free days", () => {
    const plan = library();
    expect(defaultDays(plan, [])).toEqual([0, 2, 4]);
    expect(defaultDays(plan, [make({ kind: "gym", weekdays: [1, 3, 5] })])).toEqual([1, 3, 5]);
    expect(defaultDays(plan, [make({ kind: "gym", weekdays: [1, 3, 5, 6] })])).toEqual([0, 2, 4]);
    // A Hybrid plan has Monday: three of the free days, spread.
    expect(defaultDays(plan, [make({ kind: "hybrid", split: "hyrox", weekdays: [0, 5] })])).toEqual([1, 3, 6]);
    // Too few free days: its own week, sharing.
    expect(defaultDays(plan, [make({ kind: "hybrid", split: "hyrox", weekdays: [0, 1, 2, 3, 4] })])).toEqual([0, 2, 4]);
  });

  it("says what more or fewer days do to a plan that takes turns", () => {
    const plan = library();
    expect(dayNote(plan, [0, 2, 4], [])).toBe("Made for 3 days.");
    expect(dayNote(plan, [0, 1, 3, 4], [])).toBe("Made for 3 days. With 4, the workouts keep taking turns, so each comes round more often.");
    expect(dayNote(plan, [0, 3], [])).toBe("Made for 3 days. With 2, each comes round less often.");
    const hyrox = make({ kind: "hybrid", split: "hyrox", weekdays: [4, 5] });
    expect(dayNote(plan, [0, 2, 4], [hyrox])).toBe("Made for 3 days. Fri would have both: fine, if you have the time.");
  });

  it("says what more or fewer days do to a workout a day", () => {
    const one = library({ kind: "cardio", days: 3, fit: { workouts: [workout("Run / walk", 30)], changes: [], minutes: 30, poor: [] } });
    expect(dayNote(one, [1, 3], [])).toBe("Made for 3 days. With 2, Run / walk comes twice a week.");
    expect(dayNote(one, [1], [])).toBe("Made for 3 days. With 1, Run / walk comes once a week.");
    expect(dayNote(one, [0, 1, 3, 5], [])).toBe("Made for 3 days. With 4, Run / walk comes 4 times a week.");
    const three = library({ kind: "cardio", days: 3, fit: { workouts: [workout("Easy run"), workout("Steady run"), workout("Long run")], changes: [], minutes: 45, poor: [] } });
    expect(dayNote(three, [1, 6], [])).toBe("Made for 3 days. With 2, Steady run is left out.");
    expect(dayNote(three, [6], [])).toBe("Made for 3 days. With 1, Steady run and Long run are left out.");
    expect(dayNote(three, [0, 1, 3, 6], [])).toBe("Made for 3 days. With 4, Easy run comes twice a week.");
    expect(dayNote(three, [0, 1, 3, 4, 6], [])).toBe("Made for 3 days. With 5, Easy run and Steady run come twice a week.");
  });

  it("says when it starts, and what it replaced", () => {
    expect(startDay([0, 2, 4], 2)).toBe("today");
    expect(startDay([0, 2, 4], 3)).toBe("Fri");
    expect(startDay([0, 2, 4], 5)).toBe("Mon");
    expect(startText("First steps", "Thu", null)).toBe("First steps starts Thu");
    expect(startText("First steps", "today", "Upper / Lower")).toBe("First steps starts today · Upper / Lower is under Past plans");
  });
});

describe("built from your answers", () => {
  it("lists Gym's splits and Hybrid's Hyrox, and none for the others", () => {
    expect(builtSplits("gym").map((item) => item.split)).toEqual(["full_body", "upper_lower", "ppl_upper_lower", "push_pull_legs"]);
    expect(builtSplits("hybrid").map((item) => item.split)).toEqual(["hyrox"]);
    expect(builtSplits("cardio")).toEqual([]);
  });
});

describe("a plan from the library", () => {
  it("says where it came from, not its split", () => {
    expect(planLine({ goal: "muscle", split: "custom", weekdays: [0, 2, 4], minutes: 50, source: "library" })).toBe("Muscle · 3 days · 50 min · from the library");
    expect(planLine({ goal: "fitness", split: "custom", weekdays: [1, 3, 6], minutes: 30, kind: "cardio", source: "library" })).toBe("Cardio · 3 days · ~30 min · from the library");
  });

  it("starts from the library in its history", () => {
    const history = {
      id: "p", name: "First steps", split: "custom", kind: "gym", source: "library", status: "active", startDate: "2026-12-16", endedOn: null, endReason: null,
      versions: [{ number: 1, fromDate: "2026-12-16", fromPosition: 0, reason: "started", workoutId: null, content: { goal: "muscle", split: "custom", weekdays: [0, 2, 4], minutes: 50, workouts: [] } }],
      events: [], blocks: [], sessions: [],
    } as unknown as PlanHistory;
    const started = historyRows(history, { nameOf }).find((row) => row.icon === "play");
    expect(started?.title).toBe("Started from the library");
    expect(started?.line).toBe("Muscle · 3 days · 50 min");
  });
});
