import { describe, expect, it } from "vitest";
import { lifeNext, type LifeEntry } from "../src/lib/life";
import { projectDays, targetOf, upNext, weekRir, type Plan, type PlannedDay, type PlanExercise, type PlanWorkout, type UpNext } from "../src/lib/plan";
import {
  bestBefore, clockText, comingWeek, legsOut, ownTaper, loggedToast, paceText, passedOut, raceCard, raceHistoryLine, raceLighter, raceMinutes, raceNext,
  raceNote, racePlace, raceSkip, raceSteps, raceTag, raceTitle, raceWaits, raceWindows, resultLine, runsFor, taperShare, whenTo, wouldNest,
  type RacePlan,
} from "../src/lib/race";
import { weekDiscs } from "../src/lib/train";
import { swapNext, type Load } from "../src/lib/sideBySide";
import { NUMBERS } from "../src/lib/trainingNumbers";

// The race: a 10K on Sunday 7 Mar 2027. Its taper starts Thu 25 Feb (10 days), race week Mon 1 Mar, no heavy legs from
// Wed 3 Mar (4 days), the day before Sat 6 Mar, the day after Mon 8 Mar, easy until Wed 10 Mar (3 days).
const DAY = "2027-03-07";

function race(from: string, mode: string, extra: Partial<LifeEntry> = {}): LifeEntry {
  return { id: `race-${from}`, kind: "race", from, to: from, mode, equipment: [], minutes: null, joints: [], planDays: {}, answer: null, note: null, ...extra };
}

const city = race(DAY, "10k", { name: "City 10K" });
const windows = raceWindows([city]);
const lift = (exerciseId: string, sets: number): PlanExercise => ({ exerciseId, sets, repMin: 6, repMax: 10, seconds: null, restSeconds: 120, grow: 0 });
const work = (id: string, name: string, exercises: PlanExercise[], minutes = 60): PlanWorkout => ({ id, name, minutes, exercises });
const upper = work("upper", "Upper A", [lift("bench", 4), lift("row", 4)]);
const lower = work("lower", "Lower A", [lift("squat", 4), lift("rdl", 3)]);
const easyRun = work("easy", "Easy run", [], 60);
const intervals = work("int", "Intervals", [{ exerciseId: "running", sets: 6, repMin: 1, repMax: 1, seconds: 180, restSeconds: 90, grow: 0 }], 45);
const loadOf = (id: string) => (id === "lower" ? "legs" : id === "upper" ? "none" : "easy") as Load;
const next = (workout: PlanWorkout, position = 0): UpNext => ({
  workout, position, turnId: workout.id, turns: { order: [workout.id], lastPosition: null, last: null, instead: {} }, block: 1, week: 1, rir: 3, usualRir: 3, lighter: false, early: false, easing: false,
  after: { rir: 3, usualRir: 3, lighter: false, easing: false },
});

describe("Race day: a race's days", () => {
  it("lays out the taper, race week, the legs days, the day before and after, and the easy days", () => {
    expect(windows).toHaveLength(1);
    expect(windows[0]).toMatchObject({
      id: city.id, day: DAY, type: "10k", title: "City 10K", km: 10, nested: false, skipped: false, raced: false,
      taperFrom: "2027-02-25", weekFrom: "2027-03-01", legsFrom: "2027-03-03", noLegsFrom: "2027-03-03",
      before: "2027-03-06", after: "2027-03-08", easyTo: "2027-03-10",
    });
    expect(raceTitle({ mode: "half", name: "  " })).toBe("Half");
  });

  it("just races inside another race's taper or easy days, and ends on its day when it didn't happen", () => {
    // A 5K two days after is in the 10K's easy days, and the 10K in the 5K's taper: only the 5K just races.
    const parkrun = race("2027-03-09", "5k");
    const both = raceWindows([parkrun, city]);
    expect(both.map((item) => item.day)).toEqual([DAY, "2027-03-09"]);
    expect(both[1]).toMatchObject({ nested: true, taperFrom: null, weekFrom: null, legsFrom: null, noLegsFrom: "2027-03-08" });
    expect(both[0].nested).toBe(false);
    // A 10K on the way to a Marathon, in its taper, just races; the Marathon tapers.
    const big = raceWindows([city, race("2027-03-21", "marathon")]);
    expect(big.map((item) => item.nested)).toEqual([true, false]);
    expect(wouldNest([city], { day: "2027-03-09", type: "5k" }, null)).toBe(true);
    expect(wouldNest([city], { day: "2027-03-09", type: "5k" }, city.id)).toBe(false);
    expect(wouldNest([city], { day: "2027-03-21", type: "marathon" }, null)).toBe(false);
    const skipped = raceWindows([race(DAY, "10k", { answer: "skipped" })])[0];
    expect(skipped).toMatchObject({ skipped: true, easyTo: DAY, after: null });
  });

  it("rests every plan on race day, all but Mobility the day after, and lifting the day before", () => {
    expect(["gym", "hybrid", "cardio", "mobility"].map((kind) => raceWaits(windows, DAY, kind))).toEqual([true, true, true, true]);
    expect(["gym", "cardio", "mobility"].map((kind) => raceWaits(windows, "2027-03-08", kind))).toEqual([true, true, false]);
    expect(["gym", "hybrid", "cardio", "mobility"].map((kind) => raceWaits(windows, "2027-03-06", kind))).toEqual([true, true, false, false]);
    expect(legsOut(windows, "2027-03-02")).toBeNull();
    expect(legsOut(windows, "2027-03-10")?.id).toBe(city.id);
    expect(legsOut(windows, "2027-03-11")).toBeNull();
  });

  it("leaves heavy legs out, puts the race in a Cardio plan's run, and waits around it", () => {
    const gym = raceSkip(windows, "gym", loadOf, "2027-03-01");
    expect(gym("2027-03-03", lower)).toBe("out");
    expect(gym("2027-03-03", upper)).toBe(false);
    expect(gym("2027-03-02", lower)).toBe(false);
    expect(gym("2027-03-06", upper)).toBe("wait");
    const cardio = raceSkip(windows, "cardio", loadOf, "2027-03-01");
    expect(cardio(DAY, easyRun)).toBe("race");
    expect(cardio("2027-03-06", easyRun)).toBe(false);
    // Logged, or a race without a distance: the plan just waits that day.
    expect(raceSkip(raceWindows([race(DAY, "10k", { answer: "raced", seconds: 3160 })]), "cardio", loadOf, DAY)(DAY, easyRun)).toBe("wait");
    expect(raceSkip(raceWindows([race(DAY, "hyrox")]), "cardio", loadOf, "2027-03-01")(DAY, easyRun)).toBe("wait");
    expect(raceSkip(windows, "mobility", loadOf, "2027-03-01")("2027-03-08", easyRun)).toBe(false);
    // A Hybrid plan's run is a run: it isn't left out.
    const tempo = { ...intervals, name: "Tempo run" };
    expect(runsFor("hybrid", tempo)).toBe(true);
    expect(runsFor("hybrid", intervals)).toBe(false);
    expect(raceSkip(windows, "hybrid", loadOf, "2027-03-01")("2027-03-04", tempo)).toBe(false);
  });

  it("moves a plan past the heavy-legs days left out since its last workout, and no others", () => {
    const plan = { kind: "gym", weekdays: [0, 2, 4], workouts: [upper, lower] };
    // Lower A was next from Mon 1 Mar: missed then (it waits), left out Wed 3 Mar (it goes), so Upper A is next.
    expect(passedOut(plan, 1, "2027-03-01", "2027-03-05", windows, loadOf)).toBe(2);
    expect(passedOut(plan, 0, "2027-03-01", "2027-03-05", windows, loadOf)).toBe(0);
    expect(passedOut({ ...plan, kind: "cardio" }, 1, "2027-03-01", "2027-03-05", windows, loadOf)).toBe(1);
    // Upper A was the last one done, at place 3: Lower A's turn is at 4.
    const turns = { order: [upper.id, lower.id], lastPosition: 3, last: upper.id, instead: {} };
    expect(passedOut(plan, 4, "2027-03-01", "2027-03-05", windows, loadOf, undefined, turns)).toBe(5);
  });

  it("keeps the left-out days marked in the coming days when asked, each still taking its place", () => {
    const plan = { workouts: [upper, lower], weekdays: [0, 2, 4] };
    const rule = raceSkip(windows, "gym", loadOf, "2027-03-01");
    const skip = (date: string, _taken: readonly PlannedDay[], workout: PlanWorkout) => {
      const said = rule(date, workout);
      return said === "wait" ? true : said === "out" ? "out" as const : false;
    };
    // Mon 8 Mar, the day after, the plan waits; Lower A is left out on Wed 3 and Wed 10 Mar, each taking its place.
    const kept = projectDays(plan, { position: 1 }, "2027-03-03", false, 2, skip, undefined, true);
    expect(kept.map((day) => [day.date, day.workout.name, day.position, day.out ?? null])).toEqual([
      ["2027-03-03", "Lower A", 1, "legs"],
      ["2027-03-05", "Upper A", 2, null],
      ["2027-03-10", "Lower A", 3, "legs"],
      ["2027-03-12", "Upper A", 4, null],
    ]);
    expect(projectDays(plan, { position: 1 }, "2027-03-03", false, 2, skip).map((day) => day.date)).toEqual(["2027-03-05", "2027-03-12"]);
  });
});

describe("Race day: the next workout", () => {
  const cardio = { kind: "cardio", weekdays: [1, 3, 5], blockWeeks: 0, minutes: 60, workouts: [easyRun, intervals] };
  const gym = { kind: "gym", weekdays: [0, 2, 4], blockWeeks: 4, minutes: 60, workouts: [upper, lower, upper] };

  it("tapers runs from about 80% to half", () => {
    expect(taperShare(10, 10)).toBeCloseTo(0.8);
    expect(taperShare(6, 10)).toBeCloseTo(0.65);
    expect(taperShare(2, 10)).toBeCloseTo(0.5);
    expect(raceMinutes(36.7)).toBe(35);
    expect(raceMinutes(4)).toBe(NUMBERS.race.minMinutes);
  });

  it("shortens a run in the taper, and an interval session loses repeats at the same pace", () => {
    const made = raceNext(next(easyRun), cardio, "2027-03-02", windows, "easy", null);
    expect(made.race).toEqual({ role: "taper", title: "City 10K", line: "35 min, was 60 · taper", minutes: { now: 35, was: 60 } });
    expect(made.workout.minutes).toBe(35);
    const hard = raceNext(next(intervals), cardio, "2027-03-02", windows, "easy", null);
    expect(hard.race?.line).toBe("4 × 3 min, was 6 · taper, same pace");
    expect(hard.workout.exercises[0]).toMatchObject({ sets: 4, seconds: 180 });
    const repeat = (seconds: number) => raceNext(next({ ...intervals, exercises: [{ ...intervals.exercises[0], seconds }] }), cardio, "2027-03-02", windows, "easy", null).race?.line?.split(",")[0];
    expect([30, 90, 20, 75].map(repeat)).toEqual(["4 × ½ min", "4 × 1½ min", "4 × 20 s", "4 × 75 s"]);
  });

  it("makes the day before 15 minutes easy, and the easy days about half", () => {
    const before = raceNext(next(intervals), cardio, "2027-03-06", windows, "easy", null);
    expect(before.race).toEqual({ role: "before", title: "City 10K", line: "15 min easy · the day before", minutes: { now: 15, was: 45 } });
    expect(before.workout.minutes).toBe(15);
    const easy = raceNext(next(easyRun), cardio, "2027-03-09", windows, "easy", null);
    expect(easy.race?.line).toBe("30 min, was 60 · easy after the race");
    const after = next(easyRun);
    expect(raceNext(after, cardio, "2027-03-11", windows, "easy", null)).toBe(after);
    expect(raceNext(after, cardio, null, windows, "easy", null)).toBe(after);
  });

  it("lifts at half the sets in race week: the block's lighter week when it's due soon, else an extra one", () => {
    // Position 6 of 3 a week is week 3 of 4: the lighter week, a week early, with a new block after.
    expect(raceLighter(gym, 6, "2027-03-03", windows)).toBe(true);
    // As the plan has it before the race, its next turn is in week 4, the lighter one.
    const due = { ...next(upper, 6), week: 3, after: { rir: 4, usualRir: 1, lighter: true, easing: false } };
    const early = raceNext(due, gym, "2027-03-03", windows, "none", null);
    expect(early).toMatchObject({ lighter: true, early: true, block: 1, week: 3, rir: weekRir(4, 4, false), race: { role: "week", title: "City 10K" } });
    expect(racePlace(early)).toBe(", for the race");
    // Taken now, its next turn is in that new block.
    expect(early.after).toEqual({ rir: weekRir(1, 4, false), usualRir: weekRir(1, 4, false), lighter: false, easing: false });
    // With two workouts on three days, it comes round once more in the lighter week.
    const two = { ...gym, easeIn: false, workouts: [upper, lower] };
    expect(raceNext(due, two, "2027-03-03", windows, "none", null).after.lighter).toBe(true);
    // Swapped with the next place, Lower A's next turn counts from its own place: in the new block.
    const swapped = swapNext(upNext({ ...two, lastPosition: 5 })!, two, { moves: [], swaps: { 6: 7, 7: 6 } });
    expect(raceNext(swapped, two, "2027-03-03", windows, "none", null)).toMatchObject({ workout: { name: "Lower A" }, early: true, after: { rir: weekRir(1, 4, false), lighter: false } });
    // Week 1: an extra lighter week, the block goes on after.
    expect(raceLighter(gym, 0, "2027-03-03", windows)).toBe(false);
    const extra = raceNext(next(upper, 0), gym, "2027-03-03", windows, "none", null);
    expect(extra).toMatchObject({ lighter: true, early: false, rir: 4 });
    // Before race week, nothing.
    expect(raceNext(next(upper, 6), gym, "2027-02-26", windows, "none", null).race).toBeUndefined();
  });

  it("makes the first legs workout back after a Half a third lighter", () => {
    const half = raceWindows([race(DAY, "half")]);
    // The Half's easy days end Fri 12 Mar.
    const back = raceNext(next(lower, 9), gym, "2027-03-15", half, "legs", null);
    expect(back.race).toEqual({ role: "back", title: "Half" });
    expect(raceTag(back)).toBe(" · lighter, first legs back");
    expect(back.workout.exercises.map((item) => item.sets)).toEqual([3, 2]);
    expect(back.rir).toBe(3 + NUMBERS.life.lighterRir);
    // Lighter for the weights to try too, so none goes up.
    expect(back.workout.exercises.map((item) => targetOf(item, back).lighter)).toEqual([true, true]);
    // Legs done since: back to normal. After a 10K, none.
    expect(raceNext(next(lower, 9), gym, "2027-03-15", half, "legs", "2027-03-13").race).toBeUndefined();
    expect(raceNext(next(lower, 9), gym, "2027-03-12", windows, "legs", null).race).toBeUndefined();
  });

  it("makes the first legs workout back lighter once, whatever else would", () => {
    const back = raceNext(next(lower, 9), gym, "2027-03-15", raceWindows([race(DAY, "half")]), "legs", null);
    const calm = { lighter: false, rested: false, busyMinutes: null, date: "2027-03-15" };
    expect(lifeNext(back, gym, { ...calm, lighter: true })).toBe(back);
    expect(lifeNext(back, gym, { ...calm, rested: true })).toBe(back);
    const span = { from: "2027-03-15", to: "2027-03-20" };
    expect(lifeNext(back, { ...gym, lifeEase: [{ ...span, exercises: ["squat"] }] } as Plan, calm)).toBe(back);
    // Away with other kit: the server's own exercises, still a third fewer sets.
    const kit = work("lower", "Lower A", [lift("goblet", 4), lift("rdl", 3)]);
    const away = lifeNext(back, { ...gym, life: [{ ...span, equipment: ["dumbbells"], minutes: 60, joints: [], workouts: [{ ...kit, bike: false }] }] } as unknown as Plan, calm);
    expect(away.workout.exercises.map((item) => [item.exerciseId, item.sets])).toEqual([["goblet", 3], ["rdl", 2]]);
    expect(away.rir).toBe(back.rir);
  });

  it("keeps the repeats a taper left when Not 100%", () => {
    const sick = { lighter: true, rested: false, busyMinutes: null };
    const setsOf = (made: UpNext) => made.workout.exercises.map((item) => item.sets);
    const taper = raceNext(next({ ...intervals, exercises: [...intervals.exercises, lift("lunge", 3)] }), cardio, "2027-03-02", windows, "easy", null);
    expect(taper.race?.line).toContain("4 × 3 min, was 6");
    expect(setsOf(taper)).toEqual([4, 3]);
    // The taper took nothing from the lunges, so those are a third fewer.
    expect(setsOf(lifeNext(taper, cardio, { ...sick, date: "2027-03-02" }))).toEqual([4, 2]);
    // With no race near, both are.
    expect(setsOf(lifeNext(next(intervals), cardio, { ...sick, date: "2027-01-05" }))).toEqual([4]);
  });

  it("says what's coming under Up next", () => {
    const coming: PlannedDay[] = [
      { date: "2027-03-03", workout: lower, position: 1, out: "legs" },
      { date: "2027-03-05", workout: upper, position: 2 },
    ];
    expect(raceNote("gym", coming, windows, "2027-03-02")).toBe("Lower A on Wed is left out; upper days carry on.");
    expect(raceNote("gym", [], windows, "2027-03-09")).toBe("No heavy legs until Wed 10 Mar.");
    expect(raceNote("gym", [], windows, DAY)).toBe("Tomorrow every plan rests. No heavy legs until Wed 10 Mar.");
    const runs: PlannedDay[] = [
      { date: "2027-03-04", workout: intervals, position: 3 },
      { date: "2027-03-06", workout: easyRun, position: 4 },
      { date: DAY, workout: intervals, position: 5, out: "race" },
    ];
    expect(raceNote("cardio", runs, windows, "2027-03-03")).toBe("Sat: 15 minutes easy, the day before. Sun: the race, as Sunday's intervals.");
    // The day before is next: its own line says so.
    expect(raceNote("cardio", runs.slice(1), windows, "2027-03-05")).toBe("Sun: the race, as Sunday's intervals.");
    expect(raceNote("cardio", [], windows, "2027-03-09")).toBe("Back to plan from Thu 11 Mar.");
    expect(raceNote("gym", coming, windows, "2027-02-01")).toBe("");
  });
});

describe("Race day: your time", () => {
  const raced = (seconds: number, day = DAY, id = "a") => race(day, "10k", { id, answer: "raced", seconds });

  it("reads a time as a clock and a pace", () => {
    expect(clockText(3160)).toBe("52:40");
    expect(clockText(7083)).toBe("1:58:03");
    expect(paceText(3160, 10)).toBe("5:16 /km");
  });

  it("says when it beats your best of that kind", () => {
    const all = raceWindows([raced(3250, "2026-10-04", "before"), raced(3160)]);
    const now = all.find((item) => item.id === "a")!;
    expect(bestBefore(now, all)).toBe(3250);
    expect(resultLine(now, all)).toBe("10 km · 5:16 /km · your best 10K, was 54:10");
    expect(loggedToast(now, 3160, all)).toBe("10K in 52:40 · 5:16 /km · your best 10K");
    expect(loggedToast(now, 3300, all)).toBe("10K in 55:00 · 5:30 /km");
    expect(loggedToast(now, null, all)).toBe("10K logged, no time");
    expect(raceHistoryLine(now, all, "2027-03-08")).toBe("52:40 · 10 km · 5:16 /km · best 10K");
    expect(raceHistoryLine({ ...now, skipped: true, raced: false }, all, "2027-03-08")).toBe("Didn't race: nothing logged");
  });
});

describe("Race day: the card", () => {
  it("counts down, then asks on the day, then says how it went", () => {
    expect(whenTo("2027-02-01", DAY)).toBe("in 5 weeks");
    expect(whenTo("2027-03-04", DAY)).toBe("in 3 days");
    expect(raceCard(windows[0], windows, "2027-02-01")).toEqual({
      title: "City 10K · Sun 7 Mar", when: "in 5 weeks", subs: ["10K · the taper starts Thu 25 Feb"], state: "ahead",
    });
    expect(raceCard(windows[0], windows, "2027-03-02").subs[0]).toBe("Race week: lifting at half the sets, runs about half. No heavy legs from Wed 3 Mar.");
    expect(raceCard(windows[0], windows, DAY)).toMatchObject({ title: "City 10K · today", when: "Good luck", state: "ask" });
    expect(raceCard(windows[0], windows, "2027-03-08")).toMatchObject({ when: "How did it go?", state: "ask" });
    const done = raceWindows([race(DAY, "10k", { name: "City 10K", answer: "raced", seconds: 3160 })]);
    expect(raceCard(done[0], done, "2027-03-08")).toEqual({
      title: "City 10K · 52:40", when: "Sun", subs: ["10 km · 5:16 /km", "Easy until Wed 10 Mar: easy runs, no heavy legs."], state: "raced",
    });
    const off = raceWindows([race(DAY, "10k", { answer: "skipped" })]);
    expect(raceCard(off[0], off, DAY)).toMatchObject({ title: "10K · didn't race", state: "skipped" });
  });

  it("flags the race's day and dashes a day whose heavy legs are left out on the week strip", () => {
    const week = weekDiscs("2027-03-04", [], [], [], {}, { races: { [DAY]: "City 10K" }, out: ["2027-03-05"] });
    expect(week[6]).toMatchObject({ date: DAY, race: "City 10K", out: false, label: "Sun 7 Mar, City 10K" });
    expect(week[4]).toMatchObject({ race: null, out: true, label: "Fri 5 Mar, rest day, heavy legs left out" });
  });
});

describe("Race day: the sheet's steps", () => {
  const runs: RacePlan = {
    name: "10K plan", kind: "cardio", weekdays: [1, 3, 5], blockWeeks: 0,
    coming: [
      { date: "2027-02-27", workout: easyRun, position: 1 },
      { date: "2027-03-02", workout: easyRun, position: 2 },
      { date: "2027-03-04", workout: intervals, position: 3 },
      { date: "2027-03-06", workout: easyRun, position: 4 },
      { date: DAY, workout: intervals, position: 5 },
    ],
  };
  const lifts: RacePlan = {
    name: "Upper / Lower", kind: "gym", weekdays: [0, 2, 4], blockWeeks: 4,
    coming: [{ date: "2027-03-01", workout: upper, position: 6 }, { date: "2027-03-03", workout: lower, position: 7 }],
  };

  it("lists what each plan does, by date", () => {
    const steps = raceSteps({ type: "10k", day: DAY, title: "City 10K", nested: false }, [runs, lifts], "2027-02-01");
    expect(steps.map((step) => [step.date, step.title])).toEqual([
      ["2027-02-25", "Taper, 10 days"],
      ["2027-03-01", "Race week: lifting lighter"],
      ["2027-03-03", "No heavy legs"],
      ["2027-03-06", "The day before"],
      [DAY, "City 10K"],
      ["2027-03-08", "The day after: rest"],
      ["2027-03-09", "Easy until Wed 10 Mar"],
      ["2027-03-11", "Back to plan"],
    ]);
    expect(steps[0].lines).toEqual(["10K plan: runs step down to about half on the same days.", "Easy run 60 → 45 → 35 min", "Intervals 6 → 3 repeats, same pace"]);
    expect(steps[1].lines).toEqual(["Upper / Lower: half the sets, weights kept.", "It's block 1's lighter week, a week early: block 2 starts after."]);
    expect(steps[3].lines).toEqual(["Easy run is 15 minutes easy instead. No lifting."]);
    expect(steps[4]).toMatchObject({ race: true, lines: ["Nothing else planned. In 10K plan it counts as that day's intervals. Log your time after."] });
    expect(steps[7].quiet).toBe(true);
  });

  it("starts the taper today on short notice, and a race inside another's days just races", () => {
    const short = raceSteps({ type: "10k", day: DAY, title: "City 10K", nested: false }, [runs], "2027-03-03");
    expect(short[0]).toMatchObject({ date: "2027-03-03", title: "Taper from today, 4 days · short" });
    const nested = raceSteps({ type: "5k", day: DAY, title: "5K", nested: true }, [runs, lifts], "2027-02-01");
    expect(nested.map((step) => step.title)).toEqual(["No heavy legs", "The day before", "5K", "The day after: rest", "Easy", "Back to plan"]);
  });
});

// An imported plan that ends with its own race (docs/training.md → Weeks from an import): Easy runs Wed, a shakeout
// Sat, the long run Sun; week 3 is its taper and the race.
describe("Race day: a plan that writes its own taper", () => {
  const easy: PlanWorkout = { ...work("easy", "Easy run", [], 40), weeks: [{ minutes: 40 }, { minutes: 45 }, { minutes: 30, easier: true }] };
  const shake: PlanWorkout = { ...work("shake", "Shakeout run", [], 20), weeks: [{ minutes: 20 }, { minutes: 25 }, { minutes: 20, words: "20 min easy with 4 strides", easier: true }] };
  const long: PlanWorkout = { ...work("long", "Long run", [], 90), weeks: [{ minutes: 90, km: 15 }, { minutes: 100, km: 16 }, { minutes: 130, km: 21.1, race: true, easier: true }] };
  const workouts = [easy, shake, long];
  const cardio = { kind: "cardio", weekdays: [2, 5, 6], blockWeeks: 0, minutes: 60, workouts };

  it("keeps its easier weeks, and the day before in the race's week only", () => {
    expect(ownTaper(workouts, 3)).toBe(true);
    expect(ownTaper(workouts, 2)).toBe(false);
    expect(ownTaper(workouts, 3, true)).toBe(true);
    expect(ownTaper(workouts, 2, true)).toBe(false);
    // No race at the end, or no weeks: Race day tapers as for any plan.
    expect(ownTaper([easy, shake], 3)).toBe(false);
    expect(ownTaper([easyRun], 3)).toBe(false);
    expect(ownTaper(undefined, 3)).toBe(false);
    expect(ownTaper(workouts, null)).toBe(false);
  });

  it("finds the week a coming session falls in, as if each is done", () => {
    const at = { week: 2, of: 3, done: 1, per: 3 };
    expect([0, 1, 2, 3, 9].map((k) => comingWeek(at, k))).toEqual([2, 2, 3, 3, 3]);
    expect(comingWeek(null, 0)).toBeNull();
  });

  it("leaves the next run as written in its own taper, and tapers the weeks before", () => {
    const kept = next(easy);
    expect(raceNext(kept, cardio, "2027-03-03", windows, "easy", null, 3)).toBe(kept);
    expect(raceNext(kept, cardio, "2027-03-03", windows, "easy", null, 2).race?.role).toBe("taper");
    const before = next(shake);
    expect(raceNext(before, cardio, "2027-03-06", windows, "easy", null, 3)).toBe(before);
    expect(raceNext(before, cardio, "2027-03-06", windows, "easy", null, 2).race).toMatchObject({ role: "before", line: "15 min easy · the day before" });
  });

  it("says so in the sheet's steps and under Up next", () => {
    const weeks = { week: 2, of: 3, done: 1, per: 3, again: false, hard: null, finished: null, kept: false, next: null };
    const plan: RacePlan = {
      name: "Half plan", kind: "cardio", weekdays: [2, 5, 6], blockWeeks: 0, workouts, weeks,
      coming: [
        { date: "2027-02-27", workout: shake, position: 1 },
        { date: "2027-02-28", workout: long, position: 2 },
        { date: "2027-03-03", workout: easy, position: 3 },
        { date: "2027-03-06", workout: shake, position: 4 },
        { date: DAY, workout: long, position: 5 },
      ],
    };
    const steps = raceSteps({ type: "10k", day: DAY, title: "City 10K", nested: false }, [plan], "2027-02-20");
    expect(steps[0].lines).toEqual([
      "Half plan: week 3 is its own taper, kept as written. Runs in other weeks step down to about half.",
      "Shakeout run 25 → 20 min",
      "Long run 100 → 70 min",
    ]);
    expect(steps.find((step) => step.title === "The day before")?.lines).toEqual(["Shakeout run is “20 min easy with 4 strides”, as the plan writes it."]);
    const coming: PlannedDay[] = [{ date: "2027-03-06", workout: shake, position: 4 }, { date: DAY, workout: long, position: 5, out: "race" }];
    expect(raceNote("cardio", [{ date: "2027-03-03", workout: easy, position: 3 }, ...coming], windows, "2027-03-02", () => true)).toBe("Sun: the race, as Sunday's long run.");
    expect(raceNote("cardio", [{ date: "2027-03-03", workout: easy, position: 3 }, ...coming], windows, "2027-03-02")).toBe("Sat: 15 minutes easy, the day before. Sun: the race, as Sunday's long run.");
  });
});
