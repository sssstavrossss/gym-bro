import { describe, expect, it } from "vitest";
import { defaultAnswers, type Plan, type PlanWorkout } from "../src/lib/plan";
import { emptySet, fromSaved, toRequest, type DraftWorkout } from "../src/lib/workout";
import {
  asksLink,
  effortName,
  effortOf,
  effortPick,
  historyRowLine,
  linkChoices,
  linkPlan,
  linkToast,
  logNote,
  logOf,
  logsSession,
  logTag,
  planLogToast,
  sessionDayLabel,
  sessionLine,
  sessionText,
  sessionTimes,
  workoutKindOf,
} from "../src/lib/workoutLog";

// Logging and links (docs/training.md → Logging and links): what a plan workout logs, how it felt, and counting a
// free workout for a plan.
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

const gym = make({ id: "gym", split: "upper_lower", kind: "gym" });
const hyrox = make({ id: "hyrox", split: "hyrox", kind: "hybrid", log: "session", startDate: "2026-12-05" });
const run = { id: "w1", name: "Run", minutes: 50, exercises: [] } as unknown as PlanWorkout;

describe("what a plan workout logs", () => {
  it("follows the plan unless the workout has its own way; an older plan logs every set", () => {
    expect(logOf(gym, run)).toBe("sets");
    expect(logOf(hyrox, run)).toBe("session");
    expect(logOf(hyrox, { log: "sets" })).toBe("sets");
    expect(logOf({}, { log: null })).toBe("sets");
    expect(logsSession(hyrox, { workout: run })).toBe(true);
    expect(logsSession(gym, { workout: run })).toBe(false);
  });

  it("says the usual time and where the way comes from", () => {
    expect(sessionLine(run)).toBe("~50 min · just the session");
    expect(sessionLine({ ...run, sessionMinutes: 35 })).toBe("~35 min · just the session");
    expect(logTag(hyrox, run)).toBe("Just the session · as the plan");
    expect(logTag(hyrox, { log: "sets" })).toBe("Every set · its own");
    expect(logNote("Hyrox", "session", "session")).toBe("As the plan: Hyrox logs just the session. It follows the plan if that changes.");
    expect(logNote("Hyrox", "session", "sets")).toBe("Its own: every set, whatever Hyrox logs.");
    expect(planLogToast("Hyrox", "session")).toBe("Hyrox logs just the session");
  });
});

describe("how it felt", () => {
  it("keeps 1, 5 and 10, and picks them as text", () => {
    expect([1, 5, 10, 7, null].map(effortName)).toEqual(["Easy", "Steady", "Hard", "", ""]);
    expect(effortPick(10)).toBe("10");
    expect(effortPick(7)).toBe("");
    expect(effortOf("5")).toBe(5);
    expect(effortOf("")).toBeNull();
  });
});

describe("Log it", () => {
  it("ends now today, and at noon plus the time on an earlier day", () => {
    const now = new Date("2026-12-12T18:00:00Z");
    expect(sessionTimes("2026-12-12", "2026-12-12", 45, now)).toEqual({ startedAt: "2026-12-12T17:15:00.000Z", endedAt: "2026-12-12T18:00:00.000Z" });
    const earlier = sessionTimes("2026-12-10", "2026-12-12", 30, now);
    expect(Date.parse(earlier.endedAt) - Date.parse(earlier.startedAt)).toBe(30 * 60_000);
    expect(new Date(earlier.startedAt).getHours()).toBe(12);
  });

  it("names the day", () => {
    const short = (day: string) => `D${day.slice(-2)}`;
    expect(sessionDayLabel("2026-12-12", "2026-12-12", short, "2026-12-11")).toBe("Today, D12");
    expect(sessionDayLabel("2026-12-11", "2026-12-12", short, "2026-12-11")).toBe("Yesterday, D11");
    expect(sessionDayLabel("2026-12-09", "2026-12-12", short, "2026-12-11")).toBe("D09");
  });
});

describe("History's line", () => {
  const times = { startedAt: "2026-12-12T17:00:00Z", endedAt: "2026-12-12T17:55:00Z" };
  it("says the time for just the session, and adds how it felt", () => {
    expect(sessionText(times)).toBe("55 min · just the session");
    expect(sessionText({ startedAt: null, endedAt: null })).toBe("Just the session");
    expect(historyRowLine({ sets: 0, ...times, effort: 5 }, "unused")).toBe("55 min · just the session · Steady");
    expect(historyRowLine({ sets: 12, ...times, effort: 10 }, "Squat · 12 sets")).toBe("Squat · 12 sets · Hard");
    expect(historyRowLine({ sets: 0, status: "skipped", ...times }, "Skipped")).toBe("Skipped");
  });
});

describe("counting a free workout for a plan", () => {
  const plans = [gym, hyrox];

  it("offers a plan whose kind takes it and that had started by the day", () => {
    expect(linkPlan({ kind: "strength", date: "2026-12-12" }, plans)?.id).toBe("gym");
    expect(linkPlan({ kind: "cardio", date: "2026-12-12" }, plans)?.id).toBe("hyrox");
    expect(linkPlan({ kind: "cardio", date: "2026-12-04" }, plans)).toBeNull();
    expect(linkPlan({ kind: "mobility", date: "2026-12-12" }, plans)).toBeNull();
    expect(linkPlan({ kind: "strength", date: "2026-12-12", status: "skipped" }, plans)).toBeNull();
    // From a plan already: nothing to offer, unless it was counted as the plan's workout (to change the answer).
    expect(linkPlan({ kind: "strength", date: "2026-12-12", planWorkoutId: "x" }, plans)).toBeNull();
    expect(linkPlan({ kind: "strength", date: "2026-12-12", planWorkoutId: "x", planLink: "instead", planId: "gym" }, plans)?.id).toBe("gym");
    expect(linkPlan({ kind: "cardio", date: "2026-12-12", planLink: "extra", planId: "hyrox" }, plans)?.id).toBe("hyrox");
  });

  it("offers a counted workout to the plan it was counted for, not the first that takes its kind", () => {
    const run: Plan = { ...hyrox, id: "run", kind: "cardio" };
    const counted = { kind: "cardio", date: "2026-12-12", planWorkoutId: "x", planLink: "instead", planId: "hyrox" } as const;
    expect(linkPlan(counted, [run, hyrox])?.id).toBe("hyrox");
    // Its plan has ended: nothing to change it to.
    expect(linkPlan(counted, [run])).toBeNull();
  });

  it("offers no other plan to one counted for a plan that was deleted", () => {
    expect(linkPlan({ kind: "strength", date: "2026-12-12", planWorkoutId: "x", planLink: "instead", planId: null }, plans)).toBeNull();
    expect(linkPlan({ kind: "strength", date: "2026-12-12", planLink: "extra", planId: null }, plans)).toBeNull();
    // Kept out of plans: it can still be counted for one.
    expect(linkPlan({ kind: "strength", date: "2026-12-12", planLink: "none", planId: null }, plans)?.id).toBe("gym");
  });

  it("asks only while unanswered", () => {
    expect(asksLink({ kind: "strength", date: "2026-12-12" }, plans)).toBe(true);
    expect(asksLink({ kind: "strength", date: "2026-12-12", planLink: "none" }, plans)).toBe(false);
    expect(asksLink({ kind: "strength", date: "2026-12-12", planWorkoutId: "x" }, plans)).toBe(false);
  });

  it("lists the three choices, naming what's next", () => {
    const next = { workout: { name: "Lower A" } as PlanWorkout };
    expect(linkChoices(gym, next, "Upper B", null).map((item) => [item.value, item.title, item.line])).toEqual([
      ["instead", "As Lower A", "Counts as Upper / Lower's next workout. Upper B is next after it."],
      ["extra", "As an extra", "Counts in Upper / Lower's totals. Lower A stays next."],
      ["none", "Not part of a plan", "Just a workout. It isn't offered again."],
    ]);
    expect(linkChoices(gym, null, null, null).map((item) => item.value)).toEqual(["extra", "none"]);
    expect(linkChoices(gym, next, "Upper B", { name: "Upper A" })[0].title).toBe("As Upper A");
    expect(linkToast("instead", gym, "Lower A")).toBe("Counted as Lower A");
    expect(linkToast("extra", gym, null)).toBe("Counted as an extra for Upper / Lower");
    expect(linkToast("none", gym, null)).toBe("Kept out of plans");
  });

  it("names no workout for one counted as a workout the plan has dropped since", () => {
    const next = { workout: { name: "Lower A" } as PlanWorkout };
    expect(linkChoices(gym, next, "Upper B", { name: null }).map((item) => [item.value, item.title, item.line])).toEqual([
      ["instead", "As one of its workouts", "Upper / Lower has dropped that workout since."],
      ["extra", "As an extra", "Counts in Upper / Lower's totals."],
      ["none", "Not part of a plan", "Just a workout. It isn't offered again."],
    ]);
  });

  it("reads a workout's kind from its exercises as the server does", () => {
    expect(workoutKindOf([])).toBe("strength");
    expect(workoutKindOf(["cardio"])).toBe("cardio");
    expect(workoutKindOf(["cardio", "strength"])).toBe("hybrid");
    expect(workoutKindOf(["stretching", null])).toBe("mobility");
    expect(workoutKindOf(["strength", "stretching"])).toBe("strength");
  });
});

describe("the request", () => {
  const base: DraftWorkout = { id: "w1", date: "2026-12-12", startedAt: "2026-12-12T17:00:00.000Z", endedAt: "2026-12-12T17:50:00.000Z", name: null, exercises: [], restEndsAt: null, restFor: 0 };

  it("sends the kind only with no sets, and notes and how it felt", () => {
    const body = toRequest({ ...base, kind: "cardio", notes: "  easy legs ", effort: 1 }, "Europe/Oslo");
    expect(body).toMatchObject({ kind: "cardio", notes: "easy legs", effort: 1, planLink: null, planId: null });
    const sets = toRequest({ ...base, kind: "cardio", exercises: [{ key: "e1", exerciseId: "squat", sets: [emptySet()] }] }, "Europe/Oslo");
    expect(sets.kind).toBeNull();
    expect(sets.notes).toBeNull();
  });

  it("sends a link only when it fits: instead with a plan workout, extra with a plan and no workout", () => {
    const plan = { workoutId: "pw", position: 3 } as NonNullable<DraftWorkout["plan"]>;
    expect(toRequest({ ...base, plan, planLink: "instead" }, "UTC").planLink).toBe("instead");
    expect(toRequest({ ...base, planLink: "instead" }, "UTC").planLink).toBeNull();
    expect(toRequest({ ...base, planLink: "extra", linkPlanId: "gym" }, "UTC")).toMatchObject({ planLink: "extra", planId: "gym" });
    expect(toRequest({ ...base, planLink: "extra" }, "UTC").planLink).toBeNull();
    expect(toRequest({ ...base, planLink: "none" }, "UTC")).toMatchObject({ planLink: "none", planId: null });
  });

  it("reads them back from a saved workout", () => {
    const draft = fromSaved({ id: "w9", date: "2026-12-12", name: null, startedAt: null, endedAt: null, sets: [], kind: "cardio", notes: "n", effort: 10, planLink: "extra", plan: { id: "hyrox" } });
    expect(draft).toMatchObject({ kind: "cardio", notes: "n", effort: 10, planLink: "extra", linkPlanId: "hyrox" });
  });

  it("keeps the plan a counted one was counted for, and sends only its place", () => {
    const draft = fromSaved({ id: "w9", date: "2026-12-12", name: null, startedAt: null, endedAt: null, sets: [], planWorkoutId: "pw", sequencePosition: 3, planLink: "instead", plan: { id: "hyrox" } });
    expect(draft).toMatchObject({ planLink: "instead", linkPlanId: "hyrox" });
    expect(toRequest(draft, "UTC")).toMatchObject({ planLink: "instead", planId: null, planWorkoutId: "pw", sequencePosition: 3 });
  });
});
