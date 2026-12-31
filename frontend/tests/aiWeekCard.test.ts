import { describe, expect, it } from "vitest";
import { weekCardView, type Bar, type ShownWeek } from "../src/lib/aiWeekCard";
import { addDays } from "../src/lib/dates";

type Day = Partial<ShownWeek["days"][number]>;
type Case = Partial<Omit<ShownWeek, "days">> & { days?: Day[] };

const meal = (kcal: number, proteinG: number): Day => ({ kcal, kcalTarget: 2300, proteinG, proteinTargetG: 160 });
const averages = (kcal: number, proteinG: number, target: { kcal: number; proteinG: number } | null = { kcal: 2300, proteinG: 160 }) => ({ averages: { eaten: { kcal, proteinG }, ...(target && { target }) } });
const plan = (workoutsDone: number, name = "Full body", workoutsPlanned = 4) => ({ name, workoutsPlanned, workoutsDone });

/** Monday 21 to Sunday 27 December 2026, seen on Tuesday the 29th. */
function week(given: Case = {}): ShownWeek {
  const weekStart = given.weekStart ?? "2026-12-21";
  return {
    today: "2026-12-29", weekStart, weekEnd: addDays(weekStart, 6), weekIsOver: true, before: {}, ...given,
    days: Array.from({ length: 7 }, (_, at) => ({ date: addDays(weekStart, at), ...given.days?.[at] })),
  };
}

const row = (given: ShownWeek, label: string) => weekCardView(given).rows.find((one) => one.label === label)!;
const bars = (given: ShownWeek, label: string) => (row(given, label).graph as { bars: (Bar | null)[] }).bars;

describe("the week card", () => {
  it("puts a week next to the one before", () => {
    const shown = weekCardView(week({
      food: averages(2290, 129.4), weight: { weighIns: 3, trend: { kg: 80.94, plusMinusKg: 0.31 } }, training: { workoutsDone: 3, plans: [plan(3)] },
      before: { food: averages(2210, 156), weight: { weighIns: 4, trend: { kg: 81.2, plusMinusKg: 0.3 } }, training: { workoutsDone: 4, plans: [plan(4)] } },
      days: [meal(2210, 158), meal(2260, 162), meal(2190, 155), meal(3050, 104), meal(2980, 98), meal(2240, 160), meal(2150, 129)],
      openAt: "https://app.gymbro.example/progress",
    }));
    expect({ ...shown, rows: shown.rows.map(({ label, hint, before, now }) => [label, hint, before, now]) }).toEqual({
      title: "21 – 27 Dec", sub: "Next to the week before", heads: ["Before", "Week"],
      rows: [
        ["Weight trend", "± 0.3 kg", "81.2", "80.9 kg"],
        ["Food a day", "target 2,300 kcal", "2,210", "2,290"],
        ["Protein a day", "target 160 g", "156", "129 g"],
        ["Workouts", "Full body", "4 of 4", "3 of 4"],
      ],
      off: null, key: "Dashed: your target. Paler: off target.", openAt: "https://app.gymbro.example/progress",
    });
  });

  it("draws each day against its own target, and pales what Home calls off target", () => {
    const given = week({ food: averages(2400, 150), days: [meal(2300, 160), meal(2500, 120), { ...meal(2000, 160), kcalTarget: 2000 }, meal(4600, 200)] });
    expect(bars(given, "Food a day").slice(0, 4)).toEqual([{ look: "on", level: 0.5 }, { look: "off", level: 2500 / 4600 }, { look: "on", level: 0.5 }, { look: "off", level: 1 }]);
    expect(row(given, "Food a day").graph).toMatchObject({ aim: 0.5 });
    // Protein is a least: more is on target too.
    expect(bars(given, "Protein a day").slice(0, 4).map((bar) => bar!.look)).toEqual(["on", "off", "on", "on"]);
  });

  it("tells a day with nothing logged from a fast, and doesn't call a day still to come either", () => {
    const given = week({ food: averages(2240, 150), days: [meal(2210, 151), {}, { fasting: true }, meal(2340, 163), meal(2190, 149), meal(2200, 150), meal(2210, 150)] });
    expect(weekCardView(given)).toMatchObject({ sub: "5 of 7 days have food logged", key: "A dash: nothing logged, so not counted." });
    expect(bars(given, "Food a day").map((bar) => bar?.look)).toEqual(["on", "dash", "dash", "on", "on", "on", "on"]);
    expect(row(given, "Food a day").said).toBe("Mon 2,210, Tue nothing logged, Wed fasting, Thu 2,340, Fri 2,190, Sat 2,200, Sun 2,210");
    expect(weekCardView(week({ food: {} })).sub).toBe("No food logged");
  });

  it("leaves today open in the running week", () => {
    const running = (today: string, days: Day[]) => week({ today, weekStart: "2026-12-28", weekIsOver: false, food: averages(2240, 160), days });
    const given = running("2026-12-31", [meal(2240, 161), meal(2310, 158), meal(2190, 164), meal(860, 52)]);
    expect(weekCardView(given)).toMatchObject({ title: "This week so far", sub: "Monday to Wednesday, today not counted", heads: ["Last", "So far"], key: "Outlined: today, still open." });
    expect(bars(given, "Food a day").map((bar) => bar?.look)).toEqual(["on", "on", "on", "open", undefined, undefined, undefined]);
    expect(row(given, "Food a day").said).toBe("Mon 2,240, Tue 2,310, Wed 2,190, today so far 860");

    expect(weekCardView(running("2026-12-29", [meal(2240, 161)])).sub).toBe("Monday, today not counted");
    expect(weekCardView(running("2026-12-30", [meal(2240, 161)])).sub).toBe("1 of 2 days have food logged, today not counted");
  });

  it("has a target but no average on a Monday", () => {
    const given = week({ today: "2026-12-28", weekStart: "2026-12-28", weekIsOver: false, food: {}, days: [meal(500, 30)] });
    expect(weekCardView(given).sub).toBe("Just started, today not counted");
    expect(row(given, "Food a day")).toMatchObject({ hint: "target 2,300 kcal", before: "–", now: "–" });
  });

  it("draws food without a target against its own biggest day", () => {
    const given = week({ food: averages(1500, 90, null), days: [{ kcal: 1000, proteinG: 80 }, { kcal: 2000, proteinG: 100 }, ...Array.from({ length: 5 }, () => ({ fasting: true }))] });
    expect(row(given, "Food a day")).toMatchObject({ hint: "no target", graph: { aim: null } });
    expect(bars(given, "Food a day").slice(0, 2)).toEqual([{ look: "on", level: 0.5 }, { look: "on", level: 1 }]);
  });

  it("says weights in pounds when the app does, and why there is no trend", () => {
    expect(row(week({ showWeightsIn: "lb", weight: { weighIns: 2, trend: { kg: 80, plusMinusKg: 0.3 } }, before: { weight: { weighIns: 2, trend: { kg: 81, plusMinusKg: 0.3 } } } }), "Weight trend"))
      .toMatchObject({ hint: "± 0.7 lb", hintSaid: "give or take 0.7 lb", before: "178.6", now: "176.4 lb" });
    expect(row(week({ weight: { weighIns: 0 } }), "Weight trend")).toMatchObject({ hint: "no weigh-in", before: "–", now: "–", graph: { points: [] } });
    expect(row(week({ weight: { weighIns: 1 } }), "Weight trend").hint).toBe("too few weigh-ins");
  });

  it("keeps a steady weight flat", () => {
    const given = week({ weight: { weighIns: 2, trend: { kg: 80.1, plusMinusKg: 0.3 } }, days: [{ trendKg: 80 }, {}, { trendKg: 80.1 }] });
    const { graph } = row(given, "Weight trend");
    expect(graph.kind === "line" && graph.points.map(({ day, level }) => [day, Math.round(level * 100)])).toEqual([[0, 0], [2, 25]]);
  });

  it("counts workouts against the plans, and the others beside them", () => {
    const workouts = (workoutsDone: number, ...plans: ReturnType<typeof plan>[]) => {
      const { hint, now } = row(week({ training: { workoutsDone, plans } }), "Workouts");
      return [hint, now];
    };
    expect(workouts(3, plan(3))).toEqual(["Full body", "3 of 4"]);
    expect(workouts(5, plan(2), plan(1, "Easy runs", 2))).toEqual(["and 2 more", "3 of 6"]);
    expect(workouts(3, plan(2), plan(1, "Easy runs", 2))).toEqual(["2 plans", "3 of 6"]);
    expect(workouts(2)).toEqual(["no plan", "2"]);
  });

  it("shows what is left of the plan where nothing was done that day", () => {
    const given = week({ training: { workoutsDone: 2, plans: [plan(2)] }, days: [{ workoutsDone: 1 }, { workoutsLeft: 1 }, {}, { workoutsDone: 1, workoutsLeft: 1 }], leftOut: ["food", "weight"] });
    expect(row(given, "Workouts")).toMatchObject({ graph: { dots: ["done", "left", null, "done", null, null, null] }, said: "Mon done, Tue planned, Thu done" });
    expect(weekCardView(given)).toMatchObject({
      sub: "Next to the week before", key: "Outlined: planned, not done.",
      off: "Food and weight are off here. You can turn them on in Gym Bro: Settings, Connected AIs.",
    });
    expect(weekCardView(week({ food: {}, leftOut: ["training"] })).off).toBe("Training is off here. You can turn it on in Gym Bro: Settings, Connected AIs.");
  });

  it("tells the year once it isn't this one", () => {
    expect(weekCardView(week({ weekStart: "2026-12-28", today: "2027-01-05" })).title).toBe("28 Dec 2026 – 3 Jan 2027");
    expect(weekCardView(week({ weekStart: "2025-12-15" })).title).toBe("15 – 21 Dec 2025");
  });
});
