import { describe, expect, it } from "vitest";
import { projectDays, upNext, type PlanExercise, type PlanWorkout, type UpNext } from "../src/lib/plan";
import {
  clashesOf, daysWithout, fixOptions, legsNext, loadCaption, loadOptions, nameLoad, pairLine, readLine, replaces, sameDayTips, swapNext,
  templateClashes, templateLine, templateOf, tipLine, weekItems, weekly, weekShape, withChange, type SidePlan, type WeekChange,
} from "../src/lib/sideBySide";

// Plans side by side (docs/training.md → Plans side by side): the week across plans, its clashes, and what Fix offers.
// The week of Monday 14 December 2026; today is the Monday unless a test says.
const MON = "2026-12-14";
const TUE = "2026-12-15";
const WED = "2026-12-16";
const THU = "2026-12-17";

const ex = (exerciseId: string, sets = 3): PlanExercise => ({ exerciseId, sets, repMin: 6, repMax: 10, seconds: null, restSeconds: 120 });
const workout = (id: string, name: string, exercises: PlanExercise[] = []): PlanWorkout => ({ id, name, minutes: 45, exercises });

const lowerA = workout("lower", "Lower A", [ex("squat", 4), ex("rdl", 3), ex("curl", 3)]);
const upperA = workout("upper", "Upper A", [ex("bench", 4), ex("row", 4)]);
const longRun = workout("long", "Long run");
const easyRun = workout("easy", "Easy run");

/** Lower A (heavy legs) Mon, Upper A Wed; the run plan's Long run (a key run) Tue, Easy run Thu. */
const gym = (over: Partial<SidePlan> = {}): SidePlan => ({
  id: "gym", name: "Upper / Lower", kind: "gym", weekdays: [0, 2], workouts: [lowerA, upperA], position: 0, doneToday: false, done: [],
  loads: { lower: { load: "legs", read: "legs", sets: 7, legs: ["squat", "rdl"] }, upper: { load: "none", read: "none", sets: 0 } },
  ...over,
});
const run = (over: Partial<SidePlan> = {}): SidePlan => ({
  id: "run", name: "Running", kind: "cardio", weekdays: [1, 3], workouts: [longRun, easyRun], position: 0, doneToday: false, done: [],
  loads: { long: { load: "key", read: "key", longest: true }, easy: { load: "easy", read: "easy", word: "easy" } },
  ...over,
});
const change = (over: Partial<WeekChange>): WeekChange => ({ id: "c", week: MON, planId: "gym", kind: "keep", position: 0, ...over });

describe("this week across plans", () => {
  it("places each plan's coming workouts, and finds heavy legs the day before a key run", () => {
    const items = weekItems([gym(), run()], [], MON);
    expect(items.map((item) => `${item.date} ${item.name} ${item.load}`)).toEqual([
      `${MON} Lower A legs`, `${WED} Upper A none`, `${TUE} Long run key`, `${THU} Easy run easy`,
    ]);
    const clashes = clashesOf(items, [], MON);
    expect(clashes.map((clash) => clash.kind)).toEqual(["before"]);
    expect(pairLine(clashes[0])).toBe("Mon Lower A → Tue Long run");
  });

  it("places them in the plan's turn", () => {
    const turns = { order: ["lower", "upper"], lastPosition: 3, last: "lower", instead: {} };
    expect(weekItems([gym({ position: 4, turns })], [], MON).map((item) => `${item.date} ${item.name}`)).toEqual([`${MON} Upper A`, `${WED} Lower A`]);
  });

  it("finds the other rules, each only between plans", () => {
    const same = clashesOf(weekItems([gym(), run({ weekdays: [0, 3] })], [], MON), [], MON);
    expect(same.map((clash) => [clash.kind, clash.a.planId])).toEqual([["same", "gym"]]);
    expect(pairLine(same[0])).toBe("Mon: Lower A and Long run");
    const legs = { load: "legs" as const, read: "legs" as const, legs: ["squat"] };
    const hyrox = run({ id: "hyrox", kind: "hybrid", weekdays: [1], loads: { long: legs, easy: legs } });
    expect(clashesOf(weekItems([gym(), hyrox], [], MON), [], MON).map((clash) => clash.kind)).toEqual(["legs2"]);
    expect(clashesOf(weekItems([gym({ weekdays: [0] }), run({ id: "a", weekdays: [0] })], [], MON), [], MON).map((clash) => clash.kind)).toEqual(["same"]);
    const runs = run({ id: "run2", weekdays: [2], loads: { long: { load: "key", read: "key" }, easy: { load: "key", read: "key" } } });
    expect(clashesOf(weekItems([run(), runs], [], MON), [], MON).map((clash) => clash.kind)).toEqual(["key2"]);
    // Two of one plan's workouts never clash.
    expect(clashesOf(weekItems([gym({ weekdays: [0, 1], workouts: [lowerA, lowerA] })], [], MON), [], MON)).toEqual([]);
  });

  it("leaves out what's past, both done, and pairs kept this week", () => {
    const both = [
      gym({ position: 1, done: [{ date: MON, workoutId: "lower", position: 0 }] }),
      run({ position: 1, done: [{ date: TUE, workoutId: "long", position: 0 }] }),
    ];
    expect(weekItems(both, [], WED).filter((item) => item.done)).toHaveLength(2);
    expect(clashesOf(weekItems(both, [], WED), [], WED)).toEqual([]);
    const done = gym({ position: 1, done: [{ date: MON, workoutId: "lower", position: 0 }] });
    const items = weekItems([done, run()], [], TUE);
    expect(clashesOf(items, [], TUE).map((clash) => [clash.a.done, clash.b.date])).toEqual([[true, TUE]]);
    const keep = change({ planId: "run", position: 0, otherPlanId: "gym", other: 0 });
    expect(clashesOf(items, [keep], TUE)).toEqual([]);
    expect(clashesOf(items, [{ ...keep, week: "2026-12-07" }], TUE)).toHaveLength(1);
  });

  it("tips on heavy legs and an easy run on one day: not a clash", () => {
    const items = weekItems([gym(), run({ weekdays: [0, 3], workouts: [easyRun, longRun] })], [], MON);
    expect(clashesOf(items, [], MON)).toEqual([]);
    expect(sameDayTips(items, MON)).toEqual([MON]);
    expect(tipLine([MON, THU])).toBe("Mon and Thu: lift first, then run, or 6 hours apart.");
    expect(tipLine([])).toBe("");
  });
});

describe("this week's fixes", () => {
  it("moves a workout to another day, just this week", () => {
    const week = weekShape([change({ kind: "move", from: MON, to: TUE }), change({ kind: "move", from: MON, to: TUE, week: "2026-12-07" })], "gym", MON);
    expect(week.moves).toEqual([{ from: MON, to: TUE }]);
    const days = projectDays({ workouts: [lowerA, upperA], weekdays: [0, 2] }, { position: 0 }, MON, false, 3, undefined, week);
    expect(days.map((day) => [day.date, day.workout.name, day.from ?? null])).toEqual([[TUE, "Lower A", MON], [WED, "Upper A", null], ["2026-12-21", "Lower A", null]]);
  });

  it("swaps two places this week, and the next workout follows it", () => {
    const week = weekShape([change({ kind: "swap", position: 0, other: 1 })], "gym", MON);
    expect(week.swaps).toEqual({ 0: 1, 1: 0 });
    const days = projectDays({ workouts: [lowerA, upperA], weekdays: [0, 2] }, { position: 0 }, MON, false, 2, undefined, week);
    expect(days.map((day) => day.workout.name)).toEqual(["Upper A", "Lower A"]);
    const plan = { workouts: [lowerA, upperA], weekdays: [0, 2], blockWeeks: 6, easeIn: false, lastPosition: null };
    const next = upNext(plan)!;
    // Upper A comes in Lower A's turn.
    expect(swapNext(next, plan, week)).toMatchObject({ workout: { name: "Upper A" }, turnId: "lower" });
    expect(swapNext(next, plan, { moves: [], swaps: {} })).toBe(next);
    // The last of week 5 with the first of week 6, the lighter one: Lower A, done early, comes round next in the new block.
    const early = swapNext(upNext({ ...plan, lastPosition: 8 })!, plan, { moves: [], swaps: { 9: 10, 10: 9 } });
    expect(early).toMatchObject({ position: 9, workout: { name: "Lower A" }, after: { rir: 3, lighter: false } });
    // Upper A done in it, then Lower A in Upper A's, though this week's swap is still there.
    const second = upNext({ ...plan, lastPosition: 0, turns: { order: ["lower", "upper"], last: "lower", instead: { upper: "lower" } } })!;
    expect(swapNext(second, plan, week)).toMatchObject({ position: 1, workout: { name: "Lower A" }, turnId: "upper" });
  });

  it("makes the legs lighter: a third fewer sets of them, the rest kept", () => {
    const next = { workout: lowerA, position: 0, block: 1, week: 2, rir: 2, lighter: false, early: false, easing: false } as UpNext;
    const plan = { id: "gym", minutes: 60, loads: gym().loads };
    expect(legsNext(next, plan, [], MON)).toBe(next);
    const light = legsNext(next, plan, [change({ kind: "lighter" })], MON);
    expect(light.workout.exercises.map((item) => item.sets)).toEqual([3, 2, 3]);
    expect(light.life?.legs).toEqual(["squat", "rdl"]);
    // Not again in a workout that's lighter already: a lighter week, Not 100%, or the first legs back after a race.
    for (const over of [{ lighter: true }, { life: { lighter: "sick" } }, { race: { role: "back" } }] as Partial<UpNext>[]) {
      const already = { ...next, ...over };
      expect(legsNext(already, plan, [change({ kind: "lighter" })], MON)).toBe(already);
    }
  });

  it("replaces a change on the same place, as the server does", () => {
    const a = change({ kind: "swap", position: 0, other: 1 });
    const b = change({ kind: "swap", position: 1, other: 2 });
    expect(replaces(b, a)).toBe(true);
    expect(replaces(change({ kind: "lighter", position: 3 }), a)).toBe(false);
    expect(withChange([a, change({ kind: "lighter" })], b).map((row) => row.kind)).toEqual(["lighter", "swap"]);
  });
});

describe("Fix", () => {
  it("offers the plan that gives way two changes, the main plan one, then Keep both", () => {
    const plans = [gym(), run()];
    const [clash] = clashesOf(weekItems(plans, [], MON), [], MON);
    const options = fixOptions(clash, { plans, changes: [], today: MON, main: "gym" });
    expect(options.map((option) => [option.title, option.side])).toEqual([
      ["Long run on Wed", true], ["Swap Long run and Easy run", true], ["Lighter legs on Mon", false], ["Keep both", false],
    ]);
    expect(options[0].line).toBe("Just this week. Wed has Upper A too, which is fine, and Lower A is then 2 days before.");
    expect(options[0].change).toEqual({ planId: "run", kind: "move", position: 0, from: TUE, to: WED });
    expect(options[1].line).toBe("Easy run on Tue, Long run on Thu. Just this week; then the order carries on.");
    expect(options[2].line).toBe("Lower A keeps its day: a third fewer sets of squats, hinges and lunges and 2 more reps in reserve, weights kept. Just this week.");
    expect(options[3].change).toEqual({ planId: "run", kind: "keep", position: 0, otherPlanId: "gym", other: 0 });
    // Each fix leaves no clash.
    for (const option of options) {
      const changes = withChange([] as WeekChange[], { ...option.change, id: "x", week: MON });
      expect(clashesOf(weekItems(plans, changes, MON), changes, MON)).toEqual([]);
    }
  });

  it("swaps within one round of the workouts", () => {
    // Two workouts on four days: the Easy run after the Long run, not the one a round later.
    const plans = [gym(), run({ weekdays: [1, 2, 3, 5] })];
    const [clash] = clashesOf(weekItems(plans, [], MON), [], MON);
    const swaps = fixOptions(clash, { plans, changes: [], today: MON, main: "gym" }).filter((option) => option.change.kind === "swap");
    expect(swaps.map((option) => option.change)).toEqual([{ planId: "run", kind: "swap", position: 0, other: 1 }]);
  });

  it("has the other plan keep both when the one that gives way is done", () => {
    const plans = [gym({ position: 1, done: [{ date: MON, workoutId: "lower", position: 0 }] }), run()];
    const [clash] = clashesOf(weekItems(plans, [], TUE), [], TUE);
    const options = fixOptions(clash, { plans, changes: [], today: TUE, main: "run" });
    expect(options.map((option) => option.title)).toEqual(["Swap Long run and Easy run", "Keep both"]);
    expect(options[1].change).toEqual({ planId: "run", kind: "keep", position: 0, otherPlanId: "gym", other: 0 });
  });
});

describe("the usual week", () => {
  const usual = (plan: SidePlan) => templateOf(plan, [], MON);
  const templates = () => [usual(gym()), usual(run())];

  it("finds clashes in it, Sunday into Monday too", () => {
    expect(templateClashes(templates()).map(templateLine)).toEqual(["Mon Lower A → Tue Long run"]);
    const wrap = templateClashes([usual(gym({ weekdays: [6], workouts: [lowerA] })), usual(run({ weekdays: [0], workouts: [longRun] }))]);
    expect(wrap.map(templateLine)).toEqual(["Sun Lower A → Mon Long run"]);
  });

  it("starts at the workout the plan's turn has there", () => {
    expect(usual(gym()).names).toEqual(["Lower A", "Upper A"]);
    expect(usual(gym({ position: 4, turns: { order: ["lower", "upper"], lastPosition: 3, last: "lower", instead: {} } })).names).toEqual(["Upper A", "Lower A"]);
  });

  it("is next week as its coming days give it, by weekday", () => {
    const names = (plan: SidePlan, today: string, changes: WeekChange[] = []) => templateOf(plan, changes, today).names;
    // Monday missed: Lower A comes on Wednesday and Upper A next Monday.
    expect(names(gym(), TUE)).toEqual(["Upper A", "Lower A"]);
    // Done today, the next one is on Wednesday.
    expect(names(gym({ position: 1, doneToday: true }), MON)).toEqual(["Lower A", "Upper A"]);
    // A swap is only for this week.
    expect(names(gym(), MON, [change({ kind: "swap", position: 0, other: 1 })])).toEqual(["Lower A", "Upper A"]);
    // Away until next Tuesday: Lower A waits for that Wednesday, and Upper A has the Mondays.
    expect(templateOf(gym({ skip: (date) => date <= "2026-12-22" }), [], MON)).toMatchObject({ days: [0, 2], names: ["Upper A", "Lower A"], loads: ["none", "legs"] });
  });

  it("finds as many days with no clash, moving the fewest", () => {
    expect(daysWithout([1, 3], (weekdays) => usual(run({ weekdays })), [usual(gym())])).toEqual([2, 3]);
    // Seven days of legs and key runs: no days do it.
    const full = usual(gym({ weekdays: [0, 1, 2, 3, 4, 5, 6], workouts: [lowerA] }));
    expect(daysWithout([1, 3], (weekdays) => usual(run({ weekdays })), [full])).toEqual([]);
  });

  it("finds them beside two plans that clash with each other", () => {
    // Lower A on Monday and the Long run on Tuesday clash; a second legs plan is clear of both from Wednesday on.
    const hyrox = (weekdays: number[]) => usual(gym({ id: "hyrox", weekdays, workouts: [lowerA] }));
    expect(daysWithout([0], hyrox, [usual(gym()), usual(run())])).toEqual([2]);
  });

  it("repeats only when each plan's days take whole rounds and nothing moved this week", () => {
    expect(weekly([gym(), run()], [], MON)).toBe(true);
    expect(weekly([gym({ weekdays: [0, 2, 4] }), run()], [], MON)).toBe(false);
    expect(weekly([gym(), run()], [change({ kind: "move", from: MON, to: TUE })], MON)).toBe(false);
    expect(weekly([gym(), run()], [change({ kind: "move", from: MON, to: TUE, week: "2026-12-07" })], MON)).toBe(true);
    expect(weekly([gym(), run()], [change({ kind: "lighter" })], MON)).toBe(true);
  });
});

describe("a workout's tag", () => {
  it("offers what fits the plan's kind", () => {
    expect(loadOptions("gym", null).map((option) => option.label)).toEqual(["Heavy legs", "Not heavy"]);
    expect(loadOptions("cardio", null).map((option) => option.value)).toEqual(["key", "easy"]);
    expect(loadOptions("hybrid", { load: "easy", read: "easy" }).map((option) => option.value)).toEqual(["legs", "key", "easy"]);
    expect(loadOptions("hybrid", { load: "legs", read: "none" }).map((option) => option.value)).toEqual(["legs", "key", "none"]);
  });

  it("says why it reads as it does, or that it's set by hand", () => {
    expect(readLine({ load: "legs", read: "legs", sets: 7 }, "legs")).toBe("Read from the workout: 7 sets of squats, hinges and lunges.");
    expect(readLine({ load: "key", read: "key", word: "tempo" }, "key")).toBe("Read from the workout: “tempo” in its name.");
    expect(readLine({ load: "key", read: "key", repeats: 6, metres: 800 }, "key")).toBe("Read from the workout: repeats of 6 × 800 m.");
    expect(readLine({ load: "key", read: "key", longest: true }, "key")).toBe("Read from the workout: the plan's longest.");
    expect(readLine({ load: "none", read: "none", sets: 3 }, "none")).toBe("Read from the workout: only 3 sets of squats, hinges and lunges.");
    expect(readLine({ load: "legs", read: "none" }, "legs")).toBe("Set by you. Read from the workout, it would be not heavy.");
  });

  it("explains the tag by the plan's kind, so picking never changes its length", () => {
    expect(loadCaption("gym")).toBe("Heavy legs is 6 or more sets of squats, hinges and lunges. It's kept a day or two away from other plans' key runs and legs days.");
    expect(loadCaption("cardio")).toBe("A key run is a long run, intervals, tempo, hills or repeats. Heavy legs stay off the day before it and the day itself.");
  });

  it("reads a new run by its name", () => {
    expect(nameLoad("Long run")).toBe("key");
    expect(nameLoad("Run/walk")).toBe("easy");
  });
});
