import { beforeEach, describe, expect, it } from "vitest";
import { addDays, diffDays } from "../src/lib/dates";
import type { LifeEntry } from "../src/lib/life";
import { startsLine, weekdayOf, type Plan, type PlanKindId, type PlanWorkout } from "../src/lib/plan";
import type { PlanHistory } from "../src/lib/planHistory";
import type { Load } from "../src/lib/sideBySide";
import { life } from "../src/state/life";
import { keepPlans, plan } from "../src/state/plan";
import { againFirst, comingDays, planNext, scratchStart, startingDays } from "../src/state/sideBySide";
import { workoutHistory } from "../src/state/workout";

// A new plan's setup against the plan once started (#503; README → The plan on Train): the days it shows are the ones
// Train gives, whatever day it starts on.
const MON = "2026-12-14";
const LOADS: Record<string, Load> = { "Lower A": "legs", "Lower B": "legs" };
const workout = (name: string): PlanWorkout & { load: Load } => ({ id: name, name, minutes: 45, exercises: [], load: LOADS[name] ?? "none" });

/** Train with this plan just started, its workouts in the order they were saved. */
function start(kind: PlanKindId, weekdays: number[], workouts: (PlanWorkout & { load: Load })[], today: string): Plan {
  keepPlans({
    plans: [{
      id: "New", kind, name: "New", split: "custom", goal: "muscle", weekdays, minutes: 60, blockWeeks: 6, startDate: today, lastPosition: null, workouts,
      loads: Object.fromEntries(workouts.map((item) => [item.id, { load: item.load, read: item.load }])),
    } as unknown as Plan],
    week: [],
    tries: [],
  });
  return plan.plans[0];
}

const event = (kind: string, mode: string, from: string, to = from) =>
  ({ id: `${kind}-${from}`, kind, mode, from, to, equipment: [], joints: [], planDays: {} }) as unknown as LifeEntry;
const said = (days: readonly { date: string; workout: PlanWorkout }[]) => days.map((day) => `${day.date} ${day.workout.name}`);
const week = Array.from({ length: 7 }, (_, at) => addDays(MON, at));

beforeEach(() => {
  workoutHistory.rows = [];
  workoutHistory.state = "ready";
  life.events = [];
});

describe("a built plan's days before it starts", () => {
  const SPLITS: [number[], string[]][] = [
    [[0, 1, 3, 5], ["Upper A", "Lower A", "Upper B", "Lower B"]],
    [[0, 2, 4], ["Upper A", "Lower A"]],
    [[1, 5], ["Upper A", "Lower A", "Upper B", "Lower B"]],
  ];
  const shown = (weekdays: number[], names: string[], today: string) =>
    startingDays({ kind: "gym", weekdays, workouts: names.map(workout) }, today).filter((day) => !day.out);

  it("are the ones Train gives once it has, whatever today is", () => {
    for (const [weekdays, names] of SPLITS) {
      for (const today of week) {
        const days = shown(weekdays, names, today);
        const train = comingDays(start("gym", weekdays, names.map(workout), today), today, weekdays.length);
        expect(said(days), `${weekdays} ${today}`).toEqual(said(train));
        // It opens with its first workout, and every day of the week has one.
        expect(days[0].workout.name).toBe("Upper A");
        expect(days.map((day) => weekdayOf(day.date)).sort()).toEqual(weekdays);
      }
    }
  });

  it("start on Saturday when that's the first day to come", () => {
    expect(said(shown([0, 1, 3, 5], ["Upper A", "Lower A", "Upper B", "Lower B"], "2026-12-18")))
      .toEqual(["2026-12-19 Upper A", "2026-12-21 Lower A", "2026-12-22 Upper B", "2026-12-24 Lower B"]);
  });

  it("go around days away and a race, as Train's do", () => {
    for (const events of [
      [event("away", "none", "2026-12-16", "2026-12-20")],
      [event("sick", "rest", "2026-12-18")],
      [event("race", "10k", "2026-12-23")],
      [event("race", "marathon", "2026-12-27")],
    ]) {
      life.events = events;
      for (const [weekdays, names] of SPLITS) {
        for (const today of week) {
          const train = comingDays(start("gym", weekdays, names.map(workout), today), today, weekdays.length);
          expect(said(shown(weekdays, names, today)), `${events[0].id} ${weekdays} ${today}`).toEqual(said(train));
        }
      }
    }
  });
});

describe("a plan from scratch started mid-week", () => {
  const WEEKS: [number[], string[]][] = [
    [[3, 6], ["Run", "Long run"]],
    [[0, 2, 5], ["Easy run", "Intervals", "Long run"]],
    [[4], ["Swim"]],
  ];

  it("has each workout on the day its setup gave it, from the first day to come", () => {
    for (const kind of ["cardio", "mobility"] as const) {
      for (const [days, names] of WEEKS) {
        for (const today of week) {
          const { order, first } = scratchStart(kind, days, names.map(workout), today);
          const train = start(kind, days, order, today);
          const coming = comingDays(train, today, 3 * days.length);
          const say = `${kind} ${days} ${today}`;
          for (const day of coming) expect(day.workout.name, `${say} ${day.date}`).toBe(names[days.indexOf(weekdayOf(day.date))]);
          expect(said([first!]), say).toEqual(said(coming.slice(0, 1)));
          expect(first!.workout.id, say).toBe(planNext(train, [], today)!.workout.id);
          expect(diffDays(first!.date, today), say).toBeLessThan(7);
        }
      }
    }
  });

  it("starts with Sunday's long run on a Friday", () => {
    const { order, first } = scratchStart("cardio", [3, 6], ["Run", "Long run"].map(workout), "2026-12-18");
    expect(order.map((item) => item.name)).toEqual(["Long run", "Run"]);
    expect(said([first!])).toEqual(["2026-12-20 Long run"]);
  });

  it("starts on the first day back, and past a race that takes the run's place", () => {
    const runs = () => ["Run", "Long run"].map(workout);
    // Away over Sunday: Thursday's run opens it.
    life.events = [event("away", "none", "2026-12-19", "2026-12-21")];
    expect(said([scratchStart("cardio", [3, 6], runs(), "2026-12-18").first!])).toEqual(["2026-12-24 Run"]);
    // A race on Sunday is that day's run, so the plan's own start on Thursday, still on their days.
    life.events = [event("race", "10k", "2026-12-20")];
    const { order, first } = scratchStart("cardio", [3, 6], runs(), "2026-12-18");
    expect(said([first!])).toEqual(["2026-12-24 Run"]);
    expect(said(comingDays(start("cardio", [3, 6], order, "2026-12-18"), "2026-12-18", 2))).toEqual(["2026-12-24 Run", "2026-12-27 Long run"]);
  });

  it("opens with that day's own workout, whatever days it has and whenever a race comes", () => {
    const wrong: string[] = [];
    for (let set = 1; set < 128; set++) {
      const days = week.map((_, day) => day).filter((day) => set & (1 << day));
      const workouts = days.map((day) => workout(`Day ${day}`));
      for (const today of week) {
        for (const race of week.map((_, at) => addDays(today, at))) {
          life.events = [event("race", "10k", race)];
          const { order, first } = scratchStart("cardio", days, workouts, today);
          if (first!.workout.name !== `Day ${weekdayOf(first!.date)}`) wrong.push(`${days} from ${today}, race ${race}: ${said([first!])}`);
          if (set % 16 === 5) expect(said(comingDays(start("cardio", days, order, today), today, 1))).toEqual(said([first!]));
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("lists its workouts from the one it opens with, though a race takes a turn before it", () => {
    life.events = [event("race", "10k", "2026-12-20")];
    const { order, first, comes } = scratchStart("cardio", [0, 3, 6], ["Run", "Ride", "Long run"].map(workout), "2026-12-19");
    expect(said([first!])).toEqual(["2026-12-24 Ride"]);
    expect(order.map((item) => item.name)).toEqual(["Run", "Ride", "Long run"]);
    expect(comes.map((item) => item.name)).toEqual(["Ride", "Long run", "Run"]);
  });

  it("keeps the order it has with no day to come", () => {
    life.events = [event("away", "none", MON, "2029-01-01")];
    const { order, first } = scratchStart("cardio", [3, 6], ["Run", "Long run"].map(workout), MON);
    expect(order.map((item) => item.name)).toEqual(["Run", "Long run"]);
    expect(first).toBeNull();
  });
});

describe("a past plan from scratch used again", () => {
  const DAYS = [1, 3, 6];
  const [run, tempo, long] = ["Run", "Tempo", "Long run"].map(workout);
  const past = (workouts: PlanWorkout[], firstDay: number | null, kind = "cardio") =>
    ({ kind, firstDay, versions: [{ content: null }, { content: { weekdays: DAYS, workouts } }] }) as unknown as PlanHistory;
  /** Train once the server has the plan's turns from `first`. */
  const again = (workouts: (PlanWorkout & { load: Load })[], first: string, today: string) => {
    const at = workouts.findIndex((item) => item.id === first);
    return start("cardio", DAYS, [...workouts.slice(at), ...workouts.slice(0, at)], today);
  };

  it("puts each workout back on its day, whatever today is and whichever its turns began with", () => {
    for (const [workouts, firstDay] of [[[run, tempo, long], 1], [[tempo, long, run], 3], [[long, run, tempo], 6]] as const) {
      for (const today of week) {
        const first = againFirst(past([...workouts], firstDay), today)!;
        const days = comingDays(again([...workouts], first, today), today, 3);
        expect(Object.fromEntries(days.map((day) => [day.workout.name, weekdayOf(day.date)])), today).toEqual({ Run: 1, Tempo: 3, "Long run": 6 });
      }
    }
  });

  it("goes around a race that takes a turn first", () => {
    const friday = addDays(MON, 4);
    life.events = [event("race", "10k", "2026-12-20")];
    const first = againFirst(past([run, tempo, long], 1), friday)!;
    expect(said(comingDays(again([run, tempo, long], first, friday), friday, 3))).toEqual(["2026-12-22 Run", "2026-12-24 Tempo", "2026-12-27 Long run"]);
  });

  it("starts with its first when it only has an order", () => {
    expect(againFirst(past([run, tempo, long], null), MON)).toBeNull();
    expect(againFirst(past([run, tempo, long], null, "gym"), MON)).toBeNull();
  });
});

describe("the line under a new plan's workouts", () => {
  const line = (date: string, name = "Long run") => startsLine({ date, workout: workout(name) }, "2026-12-18");

  it("says when it starts and with what", () => {
    expect(line("2026-12-18")).toBe("Starts today with Long run, then on in this order, week after week.");
    expect(line("2026-12-19")).toBe("Starts tomorrow with Long run, then on in this order, week after week.");
    expect(line("2026-12-20")).toBe("Starts on Sunday with Long run, then on in this order, week after week.");
    // A week or more away, a weekday alone could be this one.
    expect(line("2027-01-03")).toBe("Starts on Sun 3 Jan with Long run, then on in this order, week after week.");
  });

  it("leaves out what it doesn't have", () => {
    expect(line("2026-12-20", " ")).toBe("Starts on Sunday, then on in this order, week after week.");
    expect(startsLine(null, "2026-12-18")).toBe("Then on in this order, week after week.");
  });
});
