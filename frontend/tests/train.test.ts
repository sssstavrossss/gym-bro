import { describe, expect, it } from "vitest";
import { lastWorkout, repeatName, startText, trainCards, weekDiscs, type TrainInput } from "../src/lib/train";
import { startingSets } from "../src/lib/workout";

const first: TrainInput = { active: false, planState: "ready", hasPlan: false, historyState: "ready", historyRows: 0, waiting: 0 };

describe("trainCards", () => {
  it("shows a first visit the start, Make a plan and an empty History", () => {
    expect(trainCards(first)).toEqual({ inProgress: false, start: true, makePlan: true, history: true });
  });

  it("holds History back while it loads, so nothing jumps, unless a workout is waiting to send", () => {
    for (const historyState of ["idle", "loading"] as const) {
      expect(trainCards({ ...first, historyState })).toMatchObject({ history: false });
    }
    expect(trainCards({ ...first, historyState: "loading", waiting: 1 })).toMatchObject({ history: true });
  });

  it("keeps History up when it fails to load, to say so", () => {
    expect(trainCards({ ...first, historyState: "failed" })).toMatchObject({ history: true });
  });

  it("drops Make a plan with a plan, or until the plan has loaded", () => {
    expect(trainCards({ ...first, hasPlan: true })).toMatchObject({ makePlan: false });
    expect(trainCards({ ...first, planState: "loading" })).toMatchObject({ makePlan: false });
    expect(trainCards({ ...first, planState: "failed" })).toMatchObject({ makePlan: false });
  });

  it("swaps the start for the workout in progress", () => {
    expect(trainCards({ ...first, active: true })).toMatchObject({ inProgress: true, start: false });
  });
});

describe("startText", () => {
  it("names the card by whether there is a plan, and offers Describe only when it works", () => {
    expect(startText(false, true)).toEqual({ title: "Quick start", caption: "Live: add exercises as you go, or describe it" });
    expect(startText(false, false).caption).toBe("Live: add exercises as you go and tick off each set");
    expect(startText(true, true)).toEqual({ title: "Quick start", caption: "Live, off the plan: add exercises as you go, or describe it" });
    expect(startText(true, false).caption).toBe("Live, off the plan: add exercises as you go");
  });

  it("offers the last workout again when there is one", () => {
    expect(startText(true, true, { name: "Lower B", exercises: [{ exerciseId: "barbell-squat" }] }).caption).toBe("Live, as you go: empty, describe it, or repeat Lower B");
    expect(startText(false, false, { name: null, exercises: [{ exerciseId: "plank" }] })).toEqual({ title: "Quick start", caption: "Live, as you go: empty, or repeat your last workout" });
  });
});

describe("lastWorkout", () => {
  const row = (name: string | null, status: string, exercises: string[], date = "2026-12-28") => ({ id: `w-${name}`, name, date, status, exercises });
  const draft = (name: string | null, ids: string[], date = "2026-12-28", skipped?: boolean) => ({ name, date, exercises: ids.map((exerciseId) => ({ exerciseId, sets: [{ type: "working" }] })), skipped });

  it("takes the newest done workout by its id and exercises, skipping skips and empty ones", () => {
    expect(lastWorkout([], [row("Upper A", "skipped", []), row(null, "done", []), row("Lower B", "done", ["barbell-squat", "plank", "plank"]), row("Upper B", "done", ["pullups"])]))
      .toEqual({ name: "Lower B", workoutId: "w-Lower B", exercises: [{ exerciseId: "barbell-squat" }, { exerciseId: "plank" }] });
    expect(lastWorkout([], [])).toBeNull();
  });

  it("takes one still waiting to send whole, the last one of the latest day", () => {
    const pending = [draft("Old", ["plank"]), draft(null, ["run", "run", "plank"]), draft("Skip", [], "2026-12-29", true)];
    expect(lastWorkout(pending, [row("Lower B", "done", ["barbell-squat"])])).toEqual({ name: null, exercises: pending[1].exercises });
    expect(lastWorkout([draft("New", ["run"]), draft("Logged later", ["plank"], "2026-12-20")], [])).toMatchObject({ name: "New" });
  });

  it("isn't one that waits from before a saved one", () => {
    const refused = draft("Refused", ["plank"], "2026-12-20");
    expect(lastWorkout([refused], [row("Lower B", "done", ["barbell-squat"])])).toMatchObject({ name: "Lower B" });
    expect(lastWorkout([refused], [row("Lower B", "skipped", [])])).toMatchObject({ name: "Refused" });
  });

  it("names an unnamed workout for the button", () => {
    expect(repeatName({ name: null, exercises: [{ exerciseId: "plank" }] })).toBe("your last workout");
    expect(repeatName({ name: "Leg day", exercises: [{ exerciseId: "plank" }] })).toBe("Leg day");
  });
});

describe("weekDiscs", () => {
  // Thursday 26 November 2026: the week is Mon 23 to Sun 29.
  const today = "2026-11-26";
  const coming = [{ date: "2026-11-26", workout: { name: "Upper A" } }, { date: "2026-11-28", workout: { name: "Lower A" } }, { date: "2026-11-30", workout: { name: "Upper B" } }];

  it("runs Monday to Sunday with what each day held or holds", () => {
    const week = weekDiscs(today, coming, ["2026-11-23"], ["2026-11-24"]);
    expect(week.map((day) => day.date)).toEqual(["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29"]);
    expect(week.map((day) => day.letter).join("")).toBe("MTWTFSS");
    expect(week.map((day) => day.state)).toEqual(["done", "skipped", "rest", "today", "rest", "planned", "rest"]);
    expect(week[3]).toMatchObject({ number: 26, workout: "Upper A", label: "Thu 26 Nov, Upper A, today" });
    expect(week.map((day) => day.label)).toEqual([
      "Mon 23 Nov, trained", "Tue 24 Nov, skipped", "Wed 25 Nov", "Thu 26 Nov, Upper A, today", "Fri 27 Nov, rest day", "Sat 28 Nov, Lower A", "Sun 29 Nov, rest day",
    ]);
  });

  it("marks today done once a workout is, and a day off as plain today", () => {
    expect(weekDiscs(today, coming.slice(1), [today], [])[3]).toMatchObject({ state: "done", label: "Thu 26 Nov, trained" });
    expect(weekDiscs(today, [], [], [])[3]).toMatchObject({ state: "today", workout: null, label: "Thu 26 Nov, today" });
  });

  it("starts the week on Monday when today is Sunday or Monday", () => {
    expect(weekDiscs("2026-11-29", [], [], [])[0].date).toBe("2026-11-23");
    expect(weekDiscs("2026-11-30", [], [], [])[0].date).toBe("2026-11-30");
  });
});

describe("startingSets", () => {
  it("matches last time's working sets, 1 to 10, else 3 (1 for cardio)", () => {
    const sets = (types: string[]) => ({ sets: types.map((type) => ({ type })) });
    expect(startingSets(sets(["warmup", "working", "working"]), false)).toBe(2);
    expect(startingSets(sets(["warmup"]), false)).toBe(1);
    expect(startingSets(sets(Array(14).fill("working")), false)).toBe(10);
    expect(startingSets(null, false)).toBe(3);
    expect(startingSets(undefined, true)).toBe(1);
  });
});
