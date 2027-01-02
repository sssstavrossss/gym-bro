import { beforeEach, describe, expect, it } from "vitest";
import type { WorkoutSummary } from "../src/api";
import { addDays, diffDays } from "../src/lib/dates";
import { turnsOf, weekdayOf, type Plan, type PlanWorkout } from "../src/lib/plan";
import type { LifeEntry } from "../src/lib/life";
import { addInTurn, daysText, listInTurn, takeOff, templateClashes, templateLine, templateOf, type Load } from "../src/lib/sideBySide";
import { mergeOrder } from "../src/lib/turns";
import { life } from "../src/state/life";
import { keepPlans, plan } from "../src/state/plan";
import { comingDays, daysCheck, editedWeek, planNext, sidePlans, usualDays, type DaysCheck } from "../src/state/sideBySide";
import { workoutHistory } from "../src/state/workout";

// Edit plan's day picker beside another plan (docs/training.md → Days that avoid clashes): what its days clash with in
// the usual week, which is the week Train's coming days give. Today is Tuesday 15 December 2026 unless a test says.
const MON = "2026-12-14";
const TUE = "2026-12-15";

const LOADS: Record<string, Load> = { "Lower A": "legs", "Long run": "key", "Easy run": "easy" };
const workout = (name: string): PlanWorkout & { load: Load } => ({ id: name, name, minutes: 45, exercises: [], load: LOADS[name] ?? "none" });
const planOf = (id: string, kind: string, weekdays: number[], names: string[], over: Partial<Plan> = {}): Plan => {
  const workouts = names.map(workout);
  return {
    id, kind, name: id, split: "custom", goal: "muscle", weekdays, minutes: 60, blockWeeks: 6, startDate: "2026-11-02", lastPosition: null, workouts,
    loads: Object.fromEntries(workouts.map((item) => [item.id, { load: item.load, read: item.load }])), ...over,
  } as Plan;
};
const gym = (over: Partial<Plan> = {}, names = ["Lower A", "Upper A"]) => planOf("Gym", "gym", [0, 2], names, over);
const run = (weekdays: number[], names = ["Long run"]) => planOf("Running", "cardio", weekdays, names);
const done = (position: number, name: string, date: string) =>
  ({ date, status: "done", planWorkoutId: name, sequencePosition: position }) as WorkoutSummary;

const running = (...plans: Plan[]) => keepPlans({ plans, week: [], tries: [] });
const check = (days: number[], names = ["Lower A", "Upper A"], today = TUE) => daysCheck("Gym", "gym", days, names.map(workout), today);
const lines = (said: DaysCheck | null) => said!.clashes.map(templateLine);
/** The weekday and workout of the plan's coming days, as Train lists them. */
const train = (count: number, today = TUE) =>
  comingDays(plan.plans[0], today, count).map((day) => `${daysText([weekdayOf(day.date)])} ${day.workout.name}`);

describe("the day picker's clashes", () => {
  beforeEach(() => {
    workoutHistory.rows = [];
    workoutHistory.state = "ready";
    life.events = [];
  });

  it("reads the days the workouts come on after a missed one", () => {
    // Lower A on Monday and Upper A on Wednesday last week; this Monday's Lower A was missed, so it comes on Wednesday.
    workoutHistory.rows = [done(1, "Upper A", "2026-12-09"), done(0, "Lower A", "2026-12-07")];
    running(gym({ lastPosition: 1 }), run([1]));
    expect(train(2)).toEqual(["Wed Lower A", "Mon Upper A"]);
    expect(lines(check([0, 2]))).toEqual([]);
    running(gym({ lastPosition: 1 }), run([3]));
    expect(lines(check([0, 2]))).toEqual(["Wed Lower A → Thu Long run"]);
  });

  it("goes on from the turn the server says saving leaves", () => {
    // Lower B was the last one done and goes with these days. Lower A is the one left like it, so Upper A comes next.
    workoutHistory.rows = [done(1, "Lower B", "2026-12-10"), done(0, "Lower A", "2026-12-07")];
    running(gym({ weekdays: [0, 2, 3], lastPosition: 2 }, ["Upper A", "Lower A", "Lower B"]), run([1]));
    const workouts = ["Upper A", "Lower A"].map(workout);
    const turns = { order: ["Upper A", "Lower A", "Lower B"], last: "Lower B", instead: {} };
    expect(lines(daysCheck("Gym", "gym", [0, 2], workouts, MON, turns))).toEqual([]);
    expect(lines(daysCheck("Gym", "gym", [0, 2], workouts, MON, { ...turns, last: "Upper A" }))).toEqual(["Mon Lower A → Tue Long run"]);
  });

  it("reads them after a change of days", () => {
    // Three a week for a week, then two: the fourth workout, Upper A, comes on the first of the new days.
    workoutHistory.rows = [done(2, "Lower A", "2026-12-11")];
    running(gym({ lastPosition: 2, pastDays: [{ until: 3, days: 3 }] }), run([1]));
    expect(train(2, MON)).toEqual(["Mon Upper A", "Wed Lower A"]);
    expect(lines(check([0, 2], undefined, MON))).toEqual([]);
  });

  it("reads them with a lighter week taken early", () => {
    workoutHistory.rows = [done(2, "Lower A", MON)];
    running(gym({ lastPosition: 2, lighterPlaces: [1] }), run([1]));
    expect(train(2)).toEqual(["Wed Upper A", "Mon Lower A"]);
    expect(lines(check([0, 2]))).toEqual(["Mon Lower A → Tue Long run"]);
  });

  it("leaves out what's just this week: a moved workout", () => {
    keepPlans({
      plans: [gym(), run([3])], tries: [],
      week: [{ id: "c", week: MON, planId: "Gym", kind: "move", position: 0, from: MON, to: TUE }],
    });
    expect(train(2, MON)).toEqual(["Tue Lower A", "Wed Upper A"]);
    expect(lines(check([0, 2], undefined, MON))).toEqual([]);
    expect(lines(check([1, 3], undefined, MON))).toEqual([]);
  });

  it("follows the turn the edited workouts will take", () => {
    // Lower A, Upper A, Lower B and Upper B; Upper A was the last one done. Without Lower B, Upper B comes next.
    const four = ["Lower A", "Upper A", "Rows", "Upper B"];
    workoutHistory.rows = [done(5, "Upper A", "2026-12-11"), done(4, "Lower A", "2026-12-10")];
    running(gym({ lastPosition: 5, weekdays: [0, 1, 3, 4] }, four), run([5]));
    const after = ["Lower A", "Upper A", "Upper B"];
    // Mon Upper B, Wed Lower A, Fri Upper A.
    expect(lines(check([0, 2, 4], after, MON))).toEqual([]);
    running(gym({ lastPosition: 5, weekdays: [0, 1, 3, 4] }, four), run([3]));
    expect(lines(check([0, 2, 4], after, MON))).toEqual(["Wed Lower A → Thu Long run"]);
  });

  it("keeps the turn when the workout done last was dropped before", () => {
    // Rows was the first and only one done, then dropped: Lower A is next, and a workout added at the end comes later.
    running(gym({ lastPosition: 0, turns: { order: ["Rows", "Lower A", "Upper A"], last: "Rows", instead: {} } }), run([1]));
    expect(lines(check([0, 2, 4], ["Lower A", "Upper A", "Upper B"], MON))).toEqual(["Mon Lower A → Tue Long run"]);
  });

  it("has nothing more today once a workout of the plan is done, one dropped since too", () => {
    workoutHistory.rows = [done(2, "Rows", MON)];
    running(gym({ lastPosition: 2, turns: { order: ["Lower A", "Upper A", "Rows"], last: "Rows", instead: {} } }), run([1]));
    expect(train(2, MON)).toEqual(["Wed Lower A", "Mon Upper A"]);
  });

  it("needs no history to know whose turn it is", () => {
    workoutHistory.state = "loading";
    LOADS["Lower B"] = "legs";
    // Upper B was the last one done, so the new Lower B comes next.
    const three = ["Lower A", "Upper A", "Upper B"];
    running(gym({ lastPosition: 2, weekdays: [0, 2, 4] }, three), run([1]));
    expect(lines(check([0, 1, 2, 4], [...three, "Lower B"], "2026-12-20"))).toEqual(["Mon Lower B → Tue Long run", "Tue: Lower A and Long run"]);
  });

  it("starts from the first workout when none of the plan's is left", () => {
    workoutHistory.rows = [done(4, "Lower A", "2026-12-11")];
    running(gym({ lastPosition: 4 }), run([1]));
    LOADS["New legs"] = "legs";
    expect(lines(check([0, 2], ["New legs", "New upper"], MON))).toEqual(["Mon New legs → Tue Long run"]);
  });

  it("has the days Train gives next week once they're saved", () => {
    const move = { id: "c", week: MON, planId: "Gym", kind: "move" as const, position: 6, from: MON, to: TUE };
    let clashes = 0;
    for (const week of [[], [move]]) {
      for (let last = 0; last < 6; last++) {
        for (let at = 0; at < 7; at++) {
          for (const days of [[0, 2], [0, 3], [1, 4], [3, 6], [0, 2, 4], [5]]) {
            const today = addDays(MON, at);
            const plans = (weekdays: number[]) => keepPlans({ plans: [gym({ lastPosition: last, weekdays }), run([1, 4])], week, tries: [] });
            workoutHistory.rows = [done(last, ["Lower A", "Upper A"][last % 2], addDays(today, -1))];
            plans([0, 2]);
            const said = check(days, undefined, today)!.clashes.filter((clash) => clash.kind === "before").map((clash) => clash.a.day);
            plans(days);
            const legs = comingDays(plan.plans[0], today, 14).filter((day) => day.date >= "2026-12-21" && day.date <= "2026-12-27" && day.workout.name === "Lower A");
            expect(said, `${week.length} ${last} ${today} ${days}`).toEqual(legs.map((day) => weekdayOf(day.date)).filter((day) => [1, 4].includes(day + 1)));
            clashes += said.length;
          }
        }
      }
    }
    expect(clashes).toBeGreaterThan(50);
  });

  const race = (day: string, mode: string) => ({ id: "race", kind: "race", from: day, to: day, mode, equipment: [], joints: [], planDays: {} }) as unknown as LifeEntry;

  it("names the usual week's clashes with nothing changed, a circuit before a race too", () => {
    LOADS.Stations = "legs";
    const circuit = { exerciseId: "wall-balls", sets: 3, format: "for_time" } as PlanWorkout["exercises"][number];
    const names = ["Lower A", "Upper A", "Stations"];
    const workouts = names.map((name) => ({ ...workout(name), exercises: name === "Stations" ? [circuit] : [] }));
    let clashes = 0;
    for (const mode of ["10k", "marathon", "hyrox"]) {
      for (let last = 0; last < 6; last++) {
        for (let at = 0; at < 14; at++) {
          const today = addDays(MON, at);
          for (const ago of [1, 4]) {
            life.events = [race("2026-12-20", mode)];
            workoutHistory.rows = [done(last, names[last % 3], addDays(today, -ago))];
            running({ ...gym({ kind: "hybrid", lastPosition: last, weekdays: [0, 2, 4] }, names), workouts }, run([1, 3]));
            const usual = templateClashes(sidePlans(today).map((each) => templateOf(each, plan.week, today)));
            expect(lines(daysCheck("Gym", "hybrid", [0, 2, 4], workouts, today)), `${mode} ${last} ${today} ${ago}`).toEqual(usual.map(templateLine));
            clashes += usual.length;
          }
        }
      }
    }
    expect(clashes).toBeGreaterThan(50);
  });

  it("reads the plan as the kind a new goal makes it", () => {
    LOADS.Stations = "legs";
    const circuit = { exerciseId: "wall-balls", sets: 3, format: "for_time" } as PlanWorkout["exercises"][number];
    const stations = { ...workout("Stations"), exercises: [circuit] };
    // The Monday before a race on Wednesday leaves out a Gym plan's heavy legs, but not a Hybrid plan's circuit.
    life.events = [race("2026-12-23", "10k")];
    running(gym({}, ["Stations", "Upper A"]), run([1]));
    expect(lines(daysCheck("Gym", "gym", [0, 2], [stations, workout("Upper A")], MON))).toEqual([]);
    expect(lines(daysCheck("Gym", "hybrid", [0, 2], [stations, workout("Upper A")], MON))).toEqual(["Mon Stations → Tue Long run"]);
  });

  it("leaves out the plan it takes over from", () => {
    running(gym(), planOf("Hyrox", "hybrid", [1], ["Long run"]), run([6]));
    expect(lines(check([0, 2], undefined, MON))).toEqual(["Mon Lower A → Tue Long run"]);
    expect(daysCheck("Gym", "hybrid", [0, 2], ["Lower A", "Upper A"].map(workout), MON)).toMatchObject({ clashes: [], others: ["Running"] });
  });

  it("offers days that have no clash once they're picked, around a race too", () => {
    let offered = 0;
    for (const events of [[], [race("2026-12-20", "10k")]]) {
      life.events = events;
      for (const last of [0, 1]) {
        for (let at = 0; at < 14; at++) {
          const today = addDays(MON, at);
          for (const ago of [1, 9]) {
            workoutHistory.rows = [done(last, ["Lower A", "Upper A"][last], addDays(today, -ago))];
            for (let runs = 0; runs < 7; runs++) {
              running(gym({ lastPosition: last }), run([runs]));
              for (const days of [[0, 2], [0, 3], [1, 4], [3, 6]]) {
                const said = check(days, undefined, today)!;
                if (!said.suggest.length) continue;
                expect(lines(check(said.suggest, undefined, today)), `${events.length} ${last} ${today} ${ago} ${runs} ${days}`).toEqual([]);
                offered++;
              }
            }
          }
        }
      }
    }
    expect(offered).toBeGreaterThan(50);
  });

  it("offers days beside two plans that clash with each other", () => {
    LOADS.Stations = "legs";
    // Hyrox on Friday and the run on Saturday clash whatever the gym's days are.
    running(gym(), planOf("Hyrox", "hybrid", [4], ["Stations"]), run([1, 5]));
    expect(check([0, 2], undefined, MON)).toMatchObject({ suggest: [2, 3], others: ["Hyrox", "Running"] });
    expect(lines(check([0, 2], undefined, MON))).toEqual(["Mon Lower A → Tue Long run"]);
    expect(lines(check([2, 3], undefined, MON))).toEqual([]);
  });
});

describe("Fix's days for every week", () => {
  beforeEach(() => {
    workoutHistory.rows = [];
    workoutHistory.state = "ready";
    life.events = [];
    LOADS.Stations = "legs";
  });

  it("offers days that avoid the clash, or says how full the week is", () => {
    running(gym(), run([1]));
    expect(usualDays("Running", MON)).toEqual({ now: [1], best: [2], workouts: 3, legs: 1 });
    running(gym({ weekdays: [0, 1, 2, 3, 4, 5, 6] }, ["Lower A"]), run([1]));
    expect(usualDays("Running", MON)).toEqual({ now: [1], best: [], workouts: 8, legs: 7 });
  });

  it("offers them beside two plans that clash with each other", () => {
    running(gym(), planOf("Hyrox", "hybrid", [1], ["Stations"]), run([2]));
    expect(usualDays("Running", MON)).toMatchObject({ now: [2], best: [3] });
  });

  it("is only for a plan with a clash every week", () => {
    // Lower A and Hyrox's legs clash every week; the run is clear of both.
    running(gym(), planOf("Hyrox", "hybrid", [1], ["Stations"]), run([4]));
    expect(usualDays("Running", MON)).toBeNull();
    expect(usualDays("Hyrox", MON)).toEqual({ now: [1], best: [2], workouts: 4, legs: 2 });
    // Three days for two workouts: next week's Lower A is the day before the run, and the week after's isn't.
    running(gym({ weekdays: [0, 2, 4] }), run([3]));
    expect(usualDays("Running", MON)).toBeNull();
  });
});

describe("Edit plan's list for a Cardio plan", () => {
  const RUNS = ["Easy run", "Intervals", "Long run"];
  const DAYS = [0, 2, 5];
  const runner = (over: Partial<Plan> = {}, weekdays = DAYS, names = RUNS) => ({ ...run(weekdays, names), ...over });
  const edited = (days: number[], workouts: PlanWorkout[], today: string) =>
    editedWeek("Running", "cardio", days, workouts.map((item) => ({ ...item, load: "easy" as const })), today)!;
  const list = (days: number[], names: string[], today: string) =>
    edited(days, names.map(workout), today).week.map((item) => `${daysText([item.day])} ${item.workout.name}`);
  /** Train's coming days in the week `weeks` after this one. */
  const later = (today: string, weeks: number) => {
    const from = addDays(MON, 7 * (Math.floor(diffDays(today, MON) / 7) + weeks));
    return comingDays(plan.plans[0], today, 21).filter((day) => day.date >= from && day.date < addDays(from, 7))
      .map((day) => `${daysText([weekdayOf(day.date)])} ${day.workout.name}`);
  };

  beforeEach(() => {
    workoutHistory.rows = [];
    workoutHistory.state = "ready";
    life.events = [];
  });

  it("moves every workout on with a missed day", () => {
    // Monday's Easy run was missed, so it comes on Wednesday.
    running(runner());
    expect(list(DAYS, RUNS, MON)).toEqual(["Mon Easy run", "Wed Intervals", "Sat Long run"]);
    expect(list(DAYS, RUNS, TUE)).toEqual(["Mon Long run", "Wed Easy run", "Sat Intervals"]);
    expect(edited(DAYS, RUNS.map(workout), TUE).next).toBe("Easy run");
  });

  it("has the days and the next workout Train has, whatever was done and when", () => {
    for (let last = 0; last < 6; last++) {
      for (let at = 0; at < 14; at++) {
        for (const ago of [0, 1, 4, 9]) {
          const today = addDays(MON, at);
          workoutHistory.rows = [done(last, RUNS[last % 3], addDays(today, -ago))];
          running(runner({ lastPosition: last }));
          expect(list(DAYS, RUNS, today), `${last} ${today} ${ago}`).toEqual(later(today, 1));
          expect(edited(DAYS, RUNS.map(workout), today).next).toBe(planNext(plan.plans[0], [], today)!.workout.id);
        }
      }
    }
  });

  it("has each workout once while a swap has yet to come", () => {
    // Intervals was done in the Easy run's turn: the Easy run comes in its place this round, and in its own from the next.
    running(runner({ lastPosition: 0, turns: { order: RUNS, last: "Easy run", instead: { Intervals: "Easy run" } } }));
    expect(later(MON, 0)).toEqual(["Mon Easy run", "Wed Long run", "Sat Easy run"]);
    expect(list(DAYS, RUNS, MON)).toEqual(["Mon Intervals", "Wed Long run", "Sat Easy run"]);
    expect(later(MON, 1)).toEqual(list(DAYS, RUNS, MON));
  });

  it("goes on past days away, and with none coming at all", () => {
    const away = (to: string) => [{ id: "away", kind: "away", mode: "none", from: MON, to, equipment: [], joints: [], planDays: {} }] as unknown as LifeEntry[];
    running(runner());
    // Back on Thursday week: the Easy run comes that Saturday.
    life.events = away("2026-12-23");
    expect(list(DAYS, RUNS, MON)).toEqual(["Mon Intervals", "Wed Long run", "Sat Easy run"]);
    life.events = away("2029-01-01");
    expect(train(3, MON)).toEqual([]);
    expect(list(DAYS, RUNS, MON)).toEqual(["Mon Easy run", "Wed Intervals", "Sat Long run"]);
  });

  it("keeps the others on their days when one goes or comes", () => {
    const added = workout("New run");
    let kept = 0;
    let turned = 0;
    for (const last of [null, 0, 1, 2, 4]) {
      for (let at = 0; at < 7; at++) {
        for (const ago of [0, 1, 4]) {
          const today = addDays(MON, at);
          const say = `${last} ${today} ${ago}`;
          workoutHistory.rows = last === null ? [] : [done(last, RUNS[last % 3], addDays(today, -ago))];
          running(runner({ lastPosition: last }));
          const had = edited(DAYS, RUNS.map(workout), today).week;
          for (const gone of had) {
            const rest = RUNS.filter((name) => name !== gone.workout.id);
            expect(list(DAYS.filter((day) => day !== gone.day), rest, today), say)
              .toEqual(had.filter((item) => item !== gone).map((item) => `${daysText([item.day])} ${item.workout.name}`));
          }
          for (const day of [1, 3, 4, 6]) {
            const days = [...DAYS, day].sort((a, b) => a - b);
            const names = addInTurn(RUNS.map(workout), added, had, (workouts) => edited(days, workouts, today).week).map((item) => item.name);
            const now = list(days, names, today);
            const others = had.map((item) => `${daysText([item.day])} ${item.workout.name}`);
            const moved = others.filter((item) => !now.includes(item));
            // Saved, Train has the same.
            running(runner({ lastPosition: last, turns: turnsOf(plan.plans[0]) }, days, names));
            expect(now, say).toEqual(later(today, 1));
            running(runner({ lastPosition: last }));
            // The new day comes after all the others and the last one done has the last turn: that one takes the new day.
            const from = weekdayOf(today) + (last !== null && ago === 0 ? 1 : 0);
            const comes = (on: number) => (on - from + 7) % 7;
            if (last !== null && DAYS.every((on) => comes(on) < comes(day))) {
              expect(moved.map((item) => item.slice(4)), say).toEqual([RUNS[last % 3]]);
              expect(now, say).toContain(`${daysText([day])} ${RUNS[last % 3]}`);
              turned++;
            } else {
              expect(moved, say).toEqual([]);
              expect(now, say).toContain(`${daysText([day])} New run`);
              kept++;
            }
          }
        }
      }
    }
    expect([kept > 200, turned > 50]).toEqual([true, true]);
  });

  describe("a day moved: one on, one off", () => {
    type Row = PlanWorkout & { load: Load; added?: boolean; gone?: boolean };
    /** Edit plan's list as it opens and as its days are turned on and off, the way the sheet does. */
    const sheet = (today: string) => {
      const [current] = plan.plans;
      let on = [...current.weekdays];
      let rows: Row[] = listInTurn(current.workouts.map((item) => workout(item.id)), turnsOf(current).order, workout);
      const week = (at = on, list = rows) => editedWeek("Running", "cardio", at, list, today)!;
      const turnOff = (day: number) => {
        rows = takeOff(rows, week().week.find((item) => item.day === day)!.workout.id);
        on = on.filter((item) => item !== day);
      };
      const turnOn = (day: number) => {
        const grown = [...on, day].sort((a, b) => a - b);
        rows = addInTurn(rows, { ...workout("New run"), added: true }, week().week, (list) => week(grown, list).week);
        on = grown;
      };
      const said = () => week().week.map((item) => `${daysText([item.day])} ${item.workout.name}`);
      /** Train's days once it's saved: the plan has the workouts left, and the turns as the server keeps them. */
      const saved = () => {
        const { lastPosition, turns } = plan.plans[0];
        const order = mergeOrder(rows.map((item) => item.id), turnsOf(plan.plans[0]).order);
        running(runner({ lastPosition, turns: { ...(turns ?? turnsOf(plan.plans[0])), order } }, on, rows.filter((item) => !item.gone).map((item) => item.id)));
        return later(today, 1);
      };
      return { turnOn, turnOff, said, saved, next: () => week().next };
    };

    /** A day on and one off, in either order, in one save or in two. */
    const STEPS = [["on", "off"], ["off", "on"], ["on", "save", "off"], ["off", "save", "on"]];
    const moved = (steps: string[], off: number, on: number, today: string) => {
      let edit = sheet(today);
      for (const step of steps) {
        if (step === "on") edit.turnOn(on);
        else if (step === "off") edit.turnOff(off);
        else {
          edit.saved();
          edit = sheet(today);
        }
      }
      return edit;
    };

    it("puts the new workout on the new day when the old one had the workout done last", () => {
      // Long run was done yesterday, Sunday.
      for (const steps of STEPS) {
        workoutHistory.rows = [done(2, "Long run", addDays(MON, -1))];
        running(runner({ lastPosition: 2 }, [1, 3, 6]));
        const edit = moved(steps, 6, 0, MON);
        expect(edit.said(), steps.join()).toEqual(["Mon New run", "Tue Easy run", "Thu Intervals"]);
        expect(edit.next()).toBe("New run");
        expect(edit.saved()).toEqual(edit.said());
      }
    });

    it("keeps the others on their days, whichever day goes and whatever was done", () => {
      let kept = 0;
      let turned = 0;
      for (const last of [null, 0, 1, 2, 4]) {
        for (let at = 0; at < 7; at++) {
          for (const ago of [0, 1, 4]) {
            const today = addDays(MON, at);
            workoutHistory.rows = last === null ? [] : [done(last, RUNS[last % 3], addDays(today, -ago))];
            for (const off of DAYS) {
              for (const on of [1, 3, 4, 6]) {
                for (const steps of STEPS) {
                  running(runner({ lastPosition: last }));
                  const had = sheet(today).said();
                  const edit = moved(steps, off, on, today);
                  const now = edit.said();
                  const say = `${last} ${today} ${ago} ${off} to ${on} ${steps.join()}`;
                  const others = had.filter((item) => !item.startsWith(daysText([off])) && !now.includes(item));
                  expect(edit.saved(), say).toEqual(now);
                  // The workout done last has the last turn of all, so it takes a new day that comes after the others.
                  if (others.length) {
                    expect(others.map((item) => item.slice(4)), say).toEqual([RUNS[last! % 3]]);
                    turned++;
                  } else {
                    kept++;
                  }
                }
              }
            }
          }
        }
      }
      expect([kept > 4000, turned < 800]).toEqual([true, true]);
      // Thousands of moves: past the usual 5 s on a slow machine.
    }, 30_000);
  });

  it("starts again today with every workout replaced, whatever was done today", () => {
    // As Train does with the plan saved: none of its workouts is left, so the first one comes on the next of its days.
    workoutHistory.rows = [done(0, "Easy run", MON)];
    running(runner({ lastPosition: 0 }));
    const fresh = edited(DAYS, ["Ride", "Swim", "Walk"].map(workout), MON);
    running(runner({ lastPosition: null, turns: { order: ["Ride", "Swim", "Walk"], last: null, instead: {} } }, DAYS, ["Ride", "Swim", "Walk"]));
    expect(later(MON, 0)).toEqual(["Mon Ride", "Wed Swim", "Sat Walk"]);
    expect(fresh.week.map((item) => `${daysText([item.day])} ${item.workout.name}`)).toEqual(later(MON, 1));
    expect(fresh.next).toBe("Ride");
  });
});
