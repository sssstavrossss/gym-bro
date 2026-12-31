import { describe, expect, it } from "vitest";
import type { PreviousSets } from "../src/api";
import type { LifeEntry } from "../src/lib/life";
import type { Plan, PlanExercise } from "../src/lib/plan";
import { nextDays, nextWorkouts, type NextWorkoutFacts } from "../src/rules/nextWorkout";

// What the server tells a connected AI to train next (README → Connected AIs). Today is Tuesday 15 December 2026; the
// plan trains Monday, Wednesday and Friday, its last workout was on Friday, and Lower A is heavy on the legs.
const TODAY = "2026-12-15";
const NAMES = ["Lower A", "Upper A", "Lower B"];
const lift = (exerciseId: string, over: Partial<PlanExercise> = {}): PlanExercise => ({ exerciseId, sets: 4, repMin: 6, repMax: 10, seconds: null, restSeconds: 120, ...over });
const gym = (over: Partial<Plan> = {}): Plan => ({
  id: "Gym", kind: "gym", name: "Gym", split: "custom", goal: "muscle", weekdays: [0, 2, 4], minutes: 60, blockWeeks: 6, startDate: "2026-12-07", lastPosition: 2,
  workouts: NAMES.map((name) => ({ id: name, name, minutes: 60, exercises: [lift("squat"), lift("bench")] })),
  loads: Object.fromEntries(NAMES.map((name) => { const load = name === "Lower A" ? "legs" : "none"; return [name, { load, read: load, legs: load === "legs" ? ["squat"] : [] }]; })), ...over,
} as Plan);
const event = (kind: LifeEntry["kind"], from: string, to: string, over: Partial<LifeEntry> = {}): LifeEntry =>
  ({ id: `${kind}-${from}`, kind, from, to, mode: null, equipment: [], minutes: null, joints: [], planDays: {}, answer: null, note: null, ...over });
const done = ["2026-12-07", "2026-12-09", "2026-12-11"].map((date, position) => ({ date, status: "done", planWorkoutId: NAMES[position], sequencePosition: position }));

const all = (over: Partial<NextWorkoutFacts> = {}) => nextWorkouts({ today: TODAY, plans: [gym()], week: [], events: [], done, ...over });
const next = (over: Partial<NextWorkoutFacts> = {}) => all(over)[0];
const said = (over: Partial<NextWorkoutFacts>, life: boolean) => next(over).why.filter((item) => item.life === life).map((item) => item.text);

describe("the next workout", () => {
  it("is the plan's own on a plain day", () => {
    expect(next()).toMatchObject({
      plan: "Gym", kind: "gym", workout: "Lower A", on: "2026-12-16", already: null, block: 1, week: 2, weeks: 6, lighterWeek: false,
      minutes: 60, plannedMinutes: null, sets: 8, plannedSets: null, why: [], notToday: [],
      comingDays: [{ on: "2026-12-18", workout: "Upper A" }, { on: "2026-12-21", workout: "Lower B" }],
    });
    expect(next().exercises[0]).toMatchObject({ id: "squat", sets: 4, plannedSets: null, reps: "6–10", restSeconds: 120, lighter: false, tryKg: null });
  });

  it("says when today's was done or skipped", () => {
    const today = (...statuses: string[]) => next({
      plans: [gym({ lastPosition: 2 + statuses.length })],
      done: [...done, ...statuses.map((status, index) => ({ date: TODAY, status, planWorkoutId: NAMES[index], sequencePosition: 3 + index }))],
    });
    expect(today("done")).toMatchObject({ workout: "Upper A", already: "done", on: "2026-12-16" });
    expect(today("skipped")).toMatchObject({ workout: "Upper A", already: "skipped", on: "2026-12-16" });
    expect(today("skipped", "done")).toMatchObject({ workout: "Lower B", already: "done" });
    expect(next({ done: [...done, { date: TODAY, status: "done", planWorkoutId: "Another plan's", sequencePosition: 0 }] }).already).toBeNull();
  });

  it("puts the plan that comes first first", () => {
    const daily = gym({ id: "Other", name: "Other", weekdays: [1] });
    expect(all({ plans: [gym(), daily] }).map((item) => `${item.plan} ${item.on}`)).toEqual(["Other 2026-12-15", "Gym 2026-12-16"]);
  });

  it("halves a lighter week's sets, which the plan does too", () => {
    const week = next({ plans: [gym({ lastPosition: 17, weekdays: [0, 2, 4] })] });
    expect(week).toMatchObject({ week: 1, block: 2 });
    const lighter = next({ plans: [gym({ lastPosition: 14 })] });
    expect(lighter).toMatchObject({ week: 6, lighterWeek: true, sets: 4, plannedSets: null, minutes: null, plannedMinutes: null, why: [] });
  });

  it("has your own rest before the plan's", () => {
    expect(next({ rests: { bench: 90 } }).exercises.map((item) => item.restSeconds)).toEqual([120, 90]);
  });

  it("counts a finisher and a circuit as Train does", () => {
    const finisher = [lift("squat"), lift("swing", { format: "emom", minutes: 10, sets: 10 }), lift("row", { superset: true, sets: 10 })];
    const circuit = [lift("squat", { format: "for_time" }), lift("row", { superset: true })];
    const having = (exercises: PlanExercise[]) => next({ plans: [gym({ workouts: NAMES.map((name) => ({ id: name, name, minutes: 45, exercises })) })] });
    expect(having(finisher)).toMatchObject({ sets: 4, exercises: [{ inReserve: 3 }, { format: "emom", minutes: 10, inReserve: null }, { joined: true, inReserve: null }] });
    expect(having(circuit).sets).toBeNull();
  });

  // A lighter week, and a Not 100% day in week 2: an EMOM keeps a round each minute, 12 here, though the plan stores 10.
  it.each([
    ["an ordinary day", {}, [], [4, 12, 12], 4],
    ["a lighter week", { lastPosition: 14 }, [], [2, 12, 12], 2],
    ["a Not 100% day", {}, [event("sick", "2026-12-14", "2026-12-20", { mode: "lighter" })], [3, 12, 12], 3],
  ] as const)("counts an EMOM's rounds on %s", (_, over, events, sets, total) => {
    const exercises = [lift("squat"), lift("swing", { format: "emom", minutes: 12, sets: 10 }), lift("row", { superset: true, sets: 10 })];
    const workout = next({ plans: [gym({ workouts: NAMES.map((name) => ({ id: name, name, minutes: 45, exercises })), ...over })], events: [...events] });
    expect(workout.exercises.map((item) => item.sets)).toEqual(sets);
    expect(workout.exercises.slice(1).map((item) => item.plannedSets)).toEqual([null, null]);
    expect(workout.sets).toBe(total);
  });

  it("has no minutes with nothing to do in it yet", () => {
    expect(next({ plans: [gym({ workouts: NAMES.map((name) => ({ id: name, name, minutes: 60, exercises: [] })) })] })).toMatchObject({ minutes: null, plannedMinutes: null, sets: null, exercises: [] });
  });
});

describe("why it differs from the plan", () => {
  it("is lighter while Not 100%", () => {
    const events = [event("sick", "2026-12-14", "2026-12-20", { mode: "lighter" })];
    expect(next({ events })).toMatchObject({ sets: 6, plannedSets: 8, exercises: [{ sets: 3, plannedSets: 4 }, { sets: 3, plannedSets: 4 }] });
    expect(next({ events }).plannedMinutes).toBe(60);
    expect(said({ events }, true)).toEqual(["Not 100% until Sun 20 Dec: fewer sets, and more reps left in reserve"]);
    expect(said({ events }, false)).toEqual([]);
  });

  it("waits while resting", () => {
    const events = [event("sick", "2026-12-14", "2026-12-17", { mode: "rest" })];
    expect(next({ events }).on).toBe("2026-12-18");
    expect(said({ events }, true)[0]).toBe("Every plan waits until Fri 18 Dec");
    // What Train says of the days only once it's back.
    const race = event("race", "2026-12-27", "2026-12-27", { mode: "10k", name: "City 10K" });
    const week = [{ planId: "Gym", week: "2026-12-14", kind: "move", position: 3, from: "2026-12-18", to: "2026-12-19" }] as unknown as NextWorkoutFacts["week"];
    expect(next({ events: [...events, race], week }).why.map((item) => item.text)).toEqual(["Every plan waits until Fri 18 Dec"]);
  });

  it("drops what doesn't fit a busy day", () => {
    const events = [event("busy", "2026-12-14", "2026-12-20", { mode: "short", minutes: 20 })];
    const plans = [gym({ workouts: NAMES.map((name) => ({ id: name, name, minutes: 60, exercises: [lift("squat"), lift("bench"), lift("curl"), lift("raise")] })) })];
    expect(next({ events, plans })).toMatchObject({ sets: 8, plannedSets: 16, notToday: ["curl", "raise"] });
    expect(said({ events, plans }, true)).toEqual(["Busy: fitted to 20 minutes"]);
  });

  it("has other exercises away from the gym, with no planned sets of their own", () => {
    const life = [{ from: "2026-12-14", to: "2026-12-20", equipment: ["dumbbells"], minutes: null, joints: [], workouts: [{ id: "Lower A", minutes: 40, exercises: [lift("goblet"), lift("bench")], swaps: [] }] }] as Plan["life"];
    const events = [event("away", "2026-12-14", "2026-12-20", { mode: "kit", equipment: ["dumbbells"] })];
    expect(next({ events, plans: [gym({ life })] })).toMatchObject({ exercises: [{ id: "goblet", plannedSets: null }, { id: "bench" }], notToday: ["squat"] });
    expect(said({ events, plans: [gym({ life })] }, true)).toEqual(["Away: made for dumbbells"]);
  });

  it("gives up sets to another plan, which isn't about life", () => {
    const across = { with: ["Hyrox"], aim: { low: 10, high: 14 }, muscles: [], off: [{ workout: "Lower A", exerciseId: "squat", sets: 4 }] } as unknown as Plan["across"];
    const plans = [gym({ across }), gym({ id: "Hyrox", name: "Hyrox", kind: "hybrid", weekdays: [6] })];
    expect(next({ plans })).toMatchObject({ sets: 4, plannedSets: 8, notToday: ["squat"] });
    expect(said({ plans }, false)).toEqual(["4 sets fewer with Hyrox"]);
  });

  it("tells a fix for this week: moved, swapped or lighter legs", () => {
    const change = (over: object) => [{ planId: "Gym", week: "2026-12-14", ...over }] as unknown as NextWorkoutFacts["week"];
    const moved = change({ kind: "move", position: 3, from: "2026-12-16", to: "2026-12-17" });
    expect(next({ week: moved }).on).toBe("2026-12-17");
    expect(said({ week: moved }, false)).toEqual(["Moved from Wed, just this week"]);
    const swapped = change({ kind: "swap", position: 3, other: 4 });
    expect(next({ week: swapped })).toMatchObject({ workout: "Upper A", sets: 8, plannedSets: null });
    expect(said({ week: swapped }, false)).toEqual(["In Lower A's place, just this week"]);
    // Its other half takes the turn left over, or its own when the first was done without the swap.
    const second = (turns: Plan["turns"]) => ({ week: swapped, plans: [gym({ lastPosition: 3, turns })] });
    const left = { order: NAMES, last: "Lower A", instead: { "Upper A": "Lower A" } } as unknown as Plan["turns"];
    expect(next(second(left)).workout).toBe("Lower A");
    expect(said(second(left), false)).toEqual(["In Upper A's place, just this week"]);
    const own = { order: NAMES, last: "Lower A", instead: {} } as unknown as Plan["turns"];
    expect(next(second(own)).workout).toBe("Upper A");
    expect(said(second(own), false)).toEqual([]);
    const legs = change({ kind: "lighter", position: 3 });
    expect(next({ week: legs }).exercises).toMatchObject([{ id: "squat", sets: 3, plannedSets: 4, lighter: true }, { id: "bench", sets: 4, plannedSets: null, lighter: false }]);
    expect(said({ week: legs }, false)).toEqual(["Lighter legs, so it doesn't clash with another plan"]);
  });

  it("is lighter in race week, and leaves heavy legs out", () => {
    const events = [event("race", "2026-12-20", "2026-12-20", { mode: "10k", name: "City 10K" })];
    const race = next({ events });
    expect(race).toMatchObject({ workout: "Upper A", lighterWeek: true, sets: 4, plannedSets: 8 });
    expect(race.why.every((item) => item.life)).toBe(true);
    expect(race.why.map((item) => item.text)).toEqual(["Race week (City 10K): a lighter week", "Lower A on Wed is left out; upper days carry on."]);
  });

  it("asks how to go on after a break", () => {
    expect(said({ plans: [gym({ back: { days: 35, lastWorkout: "2026-11-10", choice: null } })] }, false)[0]).toMatch(/^5 weeks since your last workout .* Train asks first/);
    expect(said({ plans: [gym({ back: { days: 35, lastWorkout: "2026-11-10", choice: "pickup" } })] }, false)).toEqual([]);
  });
});

describe("a Cardio plan", () => {
  const run = (over: Partial<Plan> = {}) => gym({
    kind: "cardio", weekdays: [1, 3], lastPosition: null, log: "session",
    workouts: [{ id: "Easy run", name: "Easy run", minutes: 30, exercises: [], weeks: [{ minutes: 25, km: null }, { minutes: 32, warmUp: 5, reps: 6, on: 3, off: 1.5 }] }] as unknown as Plan["workouts"],
    weeks: { week: 2, of: 2, done: 0, per: 2, again: false, hard: null, finished: null, kept: false, next: null, counted: [] }, loads: {}, ...over,
  });

  it("has this week's session, and no sets", () => {
    expect(next({ plans: [run()], done: [] })).toMatchObject({
      block: null, week: 2, weeks: 2, minutes: 32, plannedMinutes: null, sets: null, plannedSets: null, exercises: [], session: "6 × (3 min run, 1½ min walk) · ~32 min",
    });
  });

  it("counts its weeks by the calendar without weeks of its own", () => {
    const plain = run({ weeks: null, workouts: [{ id: "Easy run", name: "Easy run", minutes: 30, exercises: [] }] });
    expect(next({ plans: [plain], done: [] })).toMatchObject({ week: 2, weeks: null, minutes: 30, session: null });
  });

  it.each(["sets", "session"])("has the race's minutes for a run near one, logged by %s, whatever else is up", (log) => {
    const events = [event("race", "2026-12-20", "2026-12-20", { mode: "10k", name: "City 10K" }), event("sick", "2026-12-14", "2026-12-20", { mode: "lighter" })];
    const easy = { id: "Easy run", name: "Easy run", minutes: 40, exercises: [lift("run", { sets: 1, repMin: null, repMax: null, seconds: 2400, restSeconds: 0 })] };
    const tapered = next({ plans: [run({ log, weeks: null, workouts: [easy] } as Partial<Plan>)], done: [], events });
    expect(tapered.why.map((item) => item.text)).toContain("City 10K: 25 min, was 40 · taper");
    expect(tapered).toMatchObject({ minutes: 25, plannedMinutes: 40 });
  });

  it("keeps a session's minutes in a lighter week, and has no run when its exercises are logged", () => {
    const session = gym({ kind: "hybrid", log: "session", lastPosition: 14 });
    expect(next({ plans: [session] })).toMatchObject({ lighterWeek: true, minutes: 60, plannedMinutes: null });
    expect(next({ plans: [{ ...session, log: "sets" }] })).toMatchObject({ lighterWeek: true, minutes: null });
  });
});

describe("what to try", () => {
  const items = { bench: { category: "strength", equipment: "barbell", measure: "weight_reps", mechanic: "compound" }, squat: { category: "strength", equipment: "body-only", measure: "reps", mechanic: "compound" } } as unknown as NextWorkoutFacts["items"];
  const sets = (over: object) => [1, 2, 3].map(() => ({ type: "working", kg: null, reps: null, rir: 3, seconds: null, metres: null, ...over }));
  const last = (over: object, extra: object = {}) => ({ workoutId: "w1", date: "2026-12-11", sets: sets(over), ...extra }) as unknown as PreviousSets;
  const previous = { bench: last({ kg: 80, reps: 10 }), squat: last({ reps: 7 }) };

  it("is a weight and reps for each of today's sets, or just reps", () => {
    const [squat, bench] = next({ previous, items }).exercises;
    expect(bench).toMatchObject({ tryKg: 82.5, tryWhy: null });
    expect(bench.tryReps).toHaveLength(4);
    expect(squat).toMatchObject({ tryKg: null, tryReps: [8, 8, 8, 8] });
  });

  it("stays at last time's weight on a lighter day", () => {
    const events = [event("sick", "2026-12-14", "2026-12-20", { mode: "lighter" })];
    const bench = next({ events, previous, items }).exercises[1];
    expect(bench.tryKg).toBe(80);
    expect(bench.tryReps).toHaveLength(3);
  });

  it("counts reps in reserve nobody wrote down as the week had them, on a lighter day", () => {
    const events = [event("sick", "2026-12-14", "2026-12-20", { mode: "lighter" })];
    const unsaid = { bench: last({ kg: 80, reps: 8, rir: null }) };
    expect(next({ events, previous: unsaid, items }).exercises[1].tryReps).toEqual([6, 6, 6]);
    // The block's own lighter week comes after its hardest week.
    expect(next({ plans: [gym({ lastPosition: 14 })], previous: unsaid, items }).exercises[1].tryReps).toEqual([5, 5]);
  });

  it("stays at last time's weight on the first legs workout after a race", () => {
    const events = [event("race", "2026-12-06", "2026-12-06", { mode: "half", name: "City Half" })];
    const back = next({ events, previous, items, done: done.slice(1) });
    expect(back.why.map((item) => item.text)).toEqual(["First legs workout back after a race (City Half): fewer sets, and more reps left in reserve"]);
    expect(back.exercises[1]).toMatchObject({ tryKg: 80, tryReps: [8, 8, 8] });
  });

  it("says when it eases back in", () => {
    const back = { lastBefore: "2026-11-02", back: "2026-12-14", days: 41, share: 0.8, workoutId: "w0", date: "2026-11-02", sets: sets({ kg: 100, reps: 8 }), off: false };
    const bench = next({ previous: { bench: last({ kg: 100, reps: 8 }, { back }) }, items }).exercises[1];
    expect(bench).toMatchObject({ tryKg: 80, tryWhy: "Easing back in after 5 weeks without it; the usual weight is 100 kg" });
  });

  it.each([
    ["a race", event("race", "2026-12-06", "2026-12-06", { mode: "half" }), done.slice(1)],
    ["resting", event("sick", "2026-11-16", "2026-12-13", { mode: "rest" }), []],
  ])("eases back in on the first workout after %s too, when it was long enough", (_name, off, since) => {
    const back = { lastBefore: "2026-11-15", back: "2026-12-16", days: 30, share: 0.9, workoutId: "w0", date: "2026-11-15", sets: sets({ kg: 100, reps: 8 }), off: false };
    const first = next({ events: [off], previous: { bench: last({ kg: 100, reps: 8 }, { back }) }, items, done: since });
    expect(first.why.map((item) => item.text).join()).toContain("back after");
    expect(first.exercises[1]).toMatchObject({ sets: 3, plannedSets: 4, tryKg: 90, tryReps: [8, 8, 8], tryWhy: "Easing back in after 4 weeks without it; the usual weight is 100 kg" });
  });
});

describe("the next day of each workout", () => {
  const days = (over: Partial<NextWorkoutFacts> = {}) => nextDays({ today: TODAY, plans: [gym()], week: [], events: [], done, ...over }).map((day) => `${day.on.slice(5)} ${day.workoutId}`);

  it("is the one Train has it on", () => {
    expect(days()).toEqual(["12-16 Lower A", "12-18 Upper A", "12-21 Lower B"]);
  });

  it("is there for more workouts than the plan trains a week", () => {
    expect(days({ plans: [gym({ weekdays: [2] })] })).toEqual(["12-16 Lower A", "12-23 Upper A", "12-30 Lower B"]);
  });

  it("follows this week's moves, and days away", () => {
    expect(days({ week: [{ planId: "Gym", week: "2026-12-14", kind: "move", position: 3, from: "2026-12-16", to: "2026-12-17" }] })[0]).toBe("12-17 Lower A");
    expect(days({ events: [event("away", "2026-12-14", "2026-12-20", { mode: "none" })] })[0]).toBe("12-21 Lower A");
  });

  it("puts the plans' workouts in one order", () => {
    const other = gym({ id: "Other", weekdays: [3], workouts: [{ id: "Run", name: "Run", minutes: 30, exercises: [] }], loads: {}, lastPosition: null });
    expect(days({ plans: [gym(), other] })).toEqual(["12-16 Lower A", "12-17 Run", "12-18 Upper A", "12-21 Lower B"]);
  });
});
