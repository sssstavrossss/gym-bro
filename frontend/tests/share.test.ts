import { describe, expect, it } from "vitest";
import { dayNote, type LibraryPlan } from "../src/lib/library";
import { droppedOwn, planLine, type PlanExercise, type PlanWorkout } from "../src/lib/plan";
import { historyRows, type PlanHistory } from "../src/lib/planHistory";
import {
  copiedText,
  exerciseText,
  growsWords,
  libraryLink,
  linkLine,
  parseLink,
  planText,
  sharedAsLibrary,
  sharedFor,
  sharedHow,
  sharedName,
  shareLink,
  shareWhat,
  startedLine,
  type SharedPlan,
  type TextPlan,
} from "../src/lib/share";

// Sharing a plan (docs/training.md → Sharing a plan): links, the plan as text, and a shared plan on the library's page.
const nameOf = (id: string) => ({ bench: "Barbell Bench Press - Medium Grip", row: "Seated Cable Row", fly: "Face Pull", raise: "Lateral Raise", plank: "Plank", squat: "Barbell Squat", run: "Running, Treadmill" })[id] ?? id;
const dayMonth = (iso: string) => ({ "2026-12-03": "3 Dec", "2026-12-17": "17 Dec" })[iso] ?? iso;

const ex = (exerciseId: string, over: Partial<PlanExercise> = {}): PlanExercise => ({ exerciseId, sets: 3, repMin: 8, repMax: 12, seconds: null, restSeconds: 90, ...over });
const workout = (name: string, exercises: PlanExercise[], minutes = 55): PlanWorkout => ({ id: name, name, minutes, exercises });

const UPPER = workout("Upper A", [ex("bench", { repMin: 6, repMax: 10 }), ex("row"), ex("raise", { sets: 2, repMin: 12, repMax: 20 }), ex("fly", { sets: 2, repMin: 12, repMax: 20, superset: true })], 58);
const LOWER = workout("Lower A", [ex("squat", { repMin: 5, repMax: 8, lean: 1, grow: 1, sets: 4 }), ex("plank", { repMin: null, repMax: null, seconds: 45 }), ex("bench", { added: true })]);

const PLAN: TextPlan = {
  name: "Upper / Lower", kind: "gym", goal: "muscle", weekdays: [0, 1, 3, 4], minutes: 60, blockWeeks: 6, lighterWeek: true,
  priorities: ["group:legs"], workouts: [UPPER, LOWER],
};

describe("links", () => {
  it("makes a plan's link and a library page's", () => {
    expect(shareLink("k7Gm2xQ9aBc4", "https://gym.example")).toBe("https://gym.example/p/k7Gm2xQ9aBc4");
    expect(libraryLink("start-running", "https://gym.example")).toBe("https://gym.example/library/start-running");
  });

  it("reads the path a link opened the app on, and nothing else", () => {
    expect(parseLink("/p/k7Gm2xQ9aBc4")).toEqual({ kind: "share", token: "k7Gm2xQ9aBc4" });
    expect(parseLink("/p/k7Gm2xQ9aBc4/")).toEqual({ kind: "share", token: "k7Gm2xQ9aBc4" });
    expect(parseLink("/library/strength-3")).toEqual({ kind: "library", id: "strength-3" });
    expect(parseLink("/p/short")).toBeNull();
    expect(parseLink("/p/k7Gm2xQ9aBc4x")).toBeNull();
    expect(parseLink("/library/Bad_Id")).toBeNull();
    expect(parseLink("/train")).toBeNull();
    expect(parseLink("")).toBeNull();
  });
});

describe("the share menu", () => {
  it("says what goes and what stays", () => {
    expect(shareWhat(false)).toBe("Its workouts, days and rules, fitted to whoever opens it. Your weights, history and notes stay yours.");
    expect(shareWhat(true)).toBe("Opens this page for them, fitted to them.");
  });

  it("says when the link was made and how many started from it", () => {
    expect(linkLine({ token: "t", createdAt: "x", started: 0 }, "2026-12-03", dayMonth)).toBe("Link made 3 Dec");
    expect(linkLine({ token: "t", createdAt: "x", started: 2 }, "2026-12-03", dayMonth)).toBe("Link made 3 Dec · 2 started from it");
  });
});

describe("copy as text", () => {
  it("words an exercise: reps, a hold, a distance", () => {
    expect(exerciseText(ex("bench", { repMin: 6, repMax: 10 }), "Bench")).toBe("Bench 3 × 6–10");
    expect(exerciseText(ex("bench", { repMin: 5, repMax: 5 }), "Bench")).toBe("Bench 3 × 5");
    expect(exerciseText(ex("plank", { repMin: null, repMax: null, seconds: 45 }), "Plank")).toBe("Plank 3 × 45 s");
    expect(exerciseText(ex("run", { sets: 1, repMin: null, repMax: null, seconds: 1800 }), "Run")).toBe("Run 30 min");
    expect(exerciseText(ex("run", { sets: 1, repMin: null, repMax: null, metres: 5000 }), "Run")).toBe("Run 5 km");
    expect(exerciseText(ex("row", { repMin: null, repMax: null }), "Row")).toBe("Row 3 sets");
  });

  it("writes the plan in plain lines: an ordinary week, supersets on one line, no link without one", () => {
    expect(planText(PLAN, nameOf, null)).toBe([
      "Upper / Lower · a Gym plan",
      "4 days a week · ~60 min · build muscle",
      "6-week blocks, the last one lighter · grows legs first",
      "",
      "Upper A · ~58 min",
      "• Barbell Bench Press 3 × 6–10",
      "• Seated Cable Row 3 × 8–12",
      "• Lateral Raise 2 × 12–20 + Face Pull 2 × 12–20 (superset)",
      "",
      // Growth's extra set and what a priority brought in stay out: the sets are an ordinary week's.
      "Lower A · ~55 min",
      "• Barbell Squat 3 × 5–8",
      "• Plank 3 × 45 s",
    ].join("\n"));
  });

  it("puts the link last when the plan has one", () => {
    const text = planText(PLAN, nameOf, "https://gym.example/p/k7Gm2xQ9aBc4");
    expect(text.split("\n").slice(-2)).toEqual(["", "Open it in Gym Bro: https://gym.example/p/k7Gm2xQ9aBc4"]);
  });

  it("words a circuit on the clock, and no blocks for Cardio", () => {
    const circuit = workout("Engine", [ex("row", { format: "emom", minutes: 10 }), ex("fly", { superset: true }), ex("raise", { superset: true })], 30);
    const text = planText({ ...PLAN, lighterWeek: false, priorities: [], workouts: [circuit] }, nameOf, null);
    expect(text).toContain("6-week blocks\n");
    expect(text).toContain("• Seated Cable Row 3 × 8–12 + Face Pull 3 × 8–12 + Lateral Raise 3 × 8–12 (EMOM 10 min)");
    const cardio = planText({ name: "Cardio", kind: "cardio", goal: "fitness", weekdays: [1, 3], minutes: 30, workouts: [workout("Easy run", [ex("run", { sets: 1, repMin: null, repMax: null, seconds: 1800 })], 30)] }, nameOf, null);
    expect(cardio.split("\n").slice(0, 3)).toEqual(["Cardio · a Cardio plan", "2 days a week · ~30 min", ""]);
  });

  it("lists a plan by weeks week by week", () => {
    const run = { ...workout("Run", [], 30), weeks: [{ minutes: 29, reps: 8, on: 1, off: 2 }, { minutes: 30, reps: 7, on: 2, off: 2 }] };
    const plan: TextPlan = { name: "Start running", kind: "cardio", goal: "fitness", weekdays: [0, 2, 4], minutes: 30, workouts: [run, run, run] };
    const lines = planText(plan, nameOf, null).split("\n");
    expect(lines.slice(3)).toHaveLength(2);
    expect(lines[3]).toMatch(/^Week 1 · /);
    expect(copiedText(plan)).toBe("Copied · Start running as text, 2 weeks");
    expect(copiedText(PLAN)).toBe("Copied · Upper / Lower as text, 2 workouts");
  });

  it("words what grows first", () => {
    expect(growsWords([])).toBe("");
    expect(growsWords(["group:legs", "muscle:biceps"])).toBe("grows legs and biceps first");
    expect(growsWords(["area:upper", "group:legs"])).toBe("grows legs first and leans toward upper body");
  });
});

const fit = (workouts: PlanWorkout[]) => ({ workouts, changes: [], minutes: 58, poor: [] });
const SHARED: SharedPlan = {
  token: "k7Gm2xQ9aBc4", kind: "gym", name: null, split: "upper_lower", goal: "muscle", log: "sets", weekdays: [4, 0, 1, 3], minutes: 60,
  blockWeeks: 6, lighterWeek: true, priorities: ["group:legs"], library: null, weeks: null, fit: fit([UPPER, LOWER, { ...UPPER, id: "u2" }]),
};

describe("a shared plan, opened", () => {
  it("is named by its split when it has no name of its own", () => {
    expect(sharedName(SHARED)).toBe("Upper / Lower");
    expect(sharedName({ ...SHARED, name: "Summer split" })).toBe("Summer split");
    expect(sharedName({ ...SHARED, kind: "cardio", split: "custom" })).toBe("Cardio");
  });

  it("words what it is and how it works", () => {
    expect(sharedFor(SHARED)).toBe("Build muscle · two upper days and two lower days");
    expect(sharedFor({ ...SHARED, split: "custom" })).toBe("Build muscle · 2 workouts");
    expect(sharedFor({ ...SHARED, kind: "cardio", split: "custom" })).toBe("Cardio · 2 workouts");
    expect(sharedHow(SHARED)).toBe("Upper A and Lower A take turns. 6-week blocks, the last one lighter. It grows legs first: more sets there in each step week.");
    expect(sharedHow({ ...SHARED, lighterWeek: false, priorities: [], log: "session" })).toBe("Upper A and Lower A take turns. 6-week blocks. Its workouts log just the session.");
    expect(sharedHow({ ...SHARED, kind: "mobility", fit: fit([workout("Hips", []), workout("Calves", [])]) })).toBe("A workout for each of its days: Hips and Calves.");
  });

  it("shows as a library page: its own words, or the library plan's when it's shared as written", () => {
    const page = sharedAsLibrary(SHARED, null);
    expect(page).toMatchObject({ id: "shared:k7Gm2xQ9aBc4", name: "Upper / Lower", level: "some", days: 4, sample: [0, 1, 3, 4], next: null });
    const written = { id: "start-running", name: "Start running", level: "new", for: "From the sofa to 30 minutes.", how: "Run and walk in turns." } as LibraryPlan;
    const asWritten = sharedAsLibrary({ ...SHARED, kind: "cardio", library: "start-running", weeks: 9 }, written);
    expect(asWritten).toMatchObject({ id: "start-running", name: "Start running", level: "new", for: "From the sofa to 30 minutes.", how: "Run and walk in turns.", weeks: 9 });
  });

  it("was made for the days it was shared with", () => {
    expect(dayNote(sharedAsLibrary(SHARED, null), [0, 1, 3, 4], [], true)).toBe("Made for 4 days, the days it was shared with.");
    expect(dayNote(sharedAsLibrary(SHARED, null), [0, 2, 4], [], true)).toBe("Made for 4 days, the days it was shared with. With 3, each comes round less often.");
  });

  it("says when you started it", () => {
    expect(startedLine("2026-12-03", dayMonth)).toBe("You started it on 3 Dec. It's your plan now, and it doesn't change when theirs does.");
  });
});

describe("a plan started from a link", () => {
  it("says so where a library plan says it's from the library", () => {
    expect(planLine({ goal: "muscle", split: "custom", weekdays: [0, 1, 3, 4], minutes: 60, source: "shared" })).toBe("Muscle · 4 days · 60 min · shared with you");
  });

  it("keeps all its workouts on a change of days", () => {
    expect(droppedOwn({ split: "custom", source: "shared", workouts: [UPPER, LOWER] }, "custom", 1)).toEqual([]);
    expect(droppedOwn({ split: "custom", source: "own", workouts: [UPPER, LOWER] }, "custom", 1)).toEqual(["Lower A"]);
  });

  it("starts its history from a shared plan", () => {
    const history = {
      id: "p", name: "Upper / Lower", split: "custom", kind: "gym", source: "shared", status: "active", startDate: "2026-12-17", endedOn: null, endReason: null,
      versions: [{ number: 1, fromDate: "2026-12-17", fromPosition: 0, reason: "started", workoutId: null, content: { goal: "muscle", split: "custom", weekdays: [0, 1, 3, 4], minutes: 60, workouts: [] } }],
      events: [], blocks: [], sessions: [],
    } as unknown as PlanHistory;
    const started = historyRows(history, { nameOf }).find((row) => row.icon === "play");
    expect(started?.title).toBe("Started from a shared plan");
    expect(started?.line).toBe("Muscle · 4 days · 60 min");
  });
});
