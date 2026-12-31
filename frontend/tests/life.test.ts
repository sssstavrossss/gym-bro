import { describe, expect, it } from "vitest";
import {
  answeredToast, awaySpans, backOn, busyDays, busyTitle, clash, dueLine, dueTitle, endedToast, fewerLine, followLine, jointWords,
  kitWords, lifeCard, lifeHistory, lifeNext, lifeTag, lifeToday, restedBack, savedToast, shownEvents, sickWords, skipDay, soreDue,
  swapLine, trimmed, waitWords, waitsOn, type LifeEntry,
} from "../src/lib/life";
import { projectDays, targetOf, type LifeSpan, type Plan, type PlanExercise, type UpNext } from "../src/lib/plan";
import { historyRows, type PlanHistory } from "../src/lib/planHistory";
import { weekDiscs } from "../src/lib/train";
import { usualWeeks } from "../src/lib/trainingPages";

// 15 Dec 2026 is a Tuesday; its week starts Monday 14 Dec.
const today = "2026-12-15";

function event(kind: LifeEntry["kind"], from: string, to: string, mode: string | null, extra: Partial<LifeEntry> = {}): LifeEntry {
  return { id: `${kind}-${from}`, kind, from, to, mode, equipment: [], minutes: null, joints: [], planDays: {}, answer: null, note: null, ...extra };
}

const lift = (exerciseId: string, sets: number, restSeconds: number, grow = 0): PlanExercise =>
  ({ exerciseId, sets, repMin: 6, repMax: 10, seconds: null, restSeconds, grow });

// 55 minutes as planned: bench and row are the main lifts, then three accessories.
const exercises = [lift("bench", 4, 180), lift("row", 4, 150), lift("fly", 3, 90), lift("curl", 3, 90), lift("pushdown", 3, 90)];
const next: UpNext = {
  workout: { id: "w1", name: "Upper A", minutes: 55, exercises },
  turnId: "w1", turns: { order: ["w1"], lastPosition: null, last: null, instead: {} },
  position: 0, block: 1, week: 2, rir: 3, usualRir: 3, lighter: false, early: false, easing: false,
  after: { rir: 2, usualRir: 2, lighter: false, easing: false },
};
const plan = { minutes: 60, kind: "gym" };
const calm = { lighter: false, rested: false, busyMinutes: null };

describe("Life events: the next workout", () => {
  it("leaves the workout alone when nothing is on", () => {
    expect(lifeNext(next, plan, calm)).toBe(next);
    // A lighter week is lighter already: Not 100% adds nothing to it.
    const week6 = { ...next, week: 6, lighter: true };
    expect(lifeNext(week6, plan, { ...calm, lighter: true })).toBe(week6);
  });

  it("is a third fewer sets and 2 more reps in reserve while Not 100%, weights kept", () => {
    const made = lifeNext(next, plan, { ...calm, lighter: true });
    expect(made.workout.exercises.map((item) => item.sets)).toEqual([3, 3, 2, 2, 2]);
    expect(made.rir).toBe(5);
    expect(made.life).toEqual({ lighter: "sick", busy: false, dropped: [], kit: false, joints: [], bike: false, eased: [] });
    expect(made.workout.minutes).toBeLessThan(55);
    expect(lifeTag(made)).toBe(" · lighter, not 100%");
    // The first workout back after resting is the same, and says so.
    expect(lifeTag(lifeNext(next, plan, { ...calm, rested: true }))).toBe(" · lighter, first back");
  });

  it("drops accessories from the end to fit a busy week's minutes; the main lifts keep their sets", () => {
    const made = lifeNext(next, plan, { ...calm, busyMinutes: 40 });
    expect(made.workout.exercises.map((item) => item.exerciseId)).toEqual(["bench", "row", "fly"]);
    expect(made.workout.exercises.slice(0, 2).map((item) => item.sets)).toEqual([4, 4]);
    expect(made.workout.minutes).toBe(40);
    expect(made.life).toMatchObject({ lighter: null, busy: true, dropped: ["curl", "pushdown"] });
    expect(lifeTag(made)).toBe(" · busy week");
    // Never below the main lifts, however short.
    expect(trimmed(exercises, 5, 60).map((item) => item.exerciseId)).toEqual(["bench", "row"]);
    // Busy and Not 100% together.
    expect(lifeTag(lifeNext(next, plan, { lighter: true, rested: false, busyMinutes: 40 }))).toBe(" · lighter, not 100% · busy week");
  });

  it("holds a priority step that falls in a busy week; steps already taken stay", () => {
    const growing = { ...next, week: 3, stepWeeks: [3, 5], workout: { ...next.workout, exercises: [lift("bench", 4, 180), lift("fly", 3, 90, 1)] } };
    const roomy = { ...calm, busyMinutes: 90 };
    expect(lifeNext(growing, plan, roomy).workout.exercises.map((item) => [item.sets, item.grow])).toEqual([[4, 0], [3, 0]]);
    expect(lifeNext({ ...growing, week: 5 }, plan, roomy).workout.exercises[1].sets).toBe(4);
    // Not busy, the step comes as planned.
    expect(lifeNext(growing, plan, { ...calm, lighter: true }).workout.exercises[1].sets).toBe(Math.round(4 * 0.67));
  });

  it("keeps a Cardio or Mobility plan's workouts on a busy week", () => {
    expect(lifeNext(next, { minutes: 30, kind: "cardio" }, { ...calm, busyMinutes: 20 })).toBe(next);
  });

  it("reads today's events", () => {
    const events = [event("sick", "2026-12-14", "2026-12-16", "lighter"), event("busy", "2026-12-14", "2026-12-20", "short", { minutes: 40 })];
    expect(lifeToday(events, today, null)).toEqual({ lighter: true, rested: false, busyMinutes: 40, date: today });
    expect(lifeToday(events, "2026-12-21", null)).toEqual({ lighter: false, rested: false, busyMinutes: null, date: "2026-12-21" });
  });

  it("makes the first workout back after resting lighter, only until one is done and within two weeks", () => {
    const events = [event("sick", "2026-12-10", "2026-12-12", "rest")];
    expect(restedBack(events, today, "2026-12-08")).toBe(true);
    expect(restedBack(events, today, null)).toBe(true);
    expect(restedBack(events, today, "2026-12-14")).toBe(false);
    expect(restedBack(events, "2026-12-30", "2026-12-08")).toBe(false);
    // Still resting: not back yet.
    expect(restedBack(events, "2026-12-11", "2026-12-08")).toBe(false);
  });
});

describe("Life events: the days", () => {
  const weekly = { workouts: [next.workout, { ...next.workout, id: "w2", name: "Lower A" }], weekdays: [0, 1, 3, 4] } as unknown as Plan;

  it("waits on Away and resting days, and picks up after them", () => {
    const events = [event("away", "2026-12-16", "2026-12-18", "none"), event("sick", "2026-12-19", "2026-12-20", "rest"), event("sick", "2026-12-22", "2026-12-23", "lighter")];
    expect(waitsOn(events, "2026-12-17")?.kind).toBe("away");
    expect(waitsOn(events, "2026-12-22")).toBeNull();
    expect(backOn(events, "2026-12-16")).toBe("2026-12-21");
    expect(backOn(events, today)).toBeNull();
    const days = projectDays(weekly, { position: 4 }, today, false, 3, skipDay(events, "p1", today, 1));
    expect(days.map((day) => [day.date, day.position])).toEqual([["2026-12-15", 4], ["2026-12-21", 5], ["2026-12-22", 6]]);
    expect(waitWords(events, ["2026-12-15", "2026-12-16", "2026-12-19"])).toEqual({ "2026-12-16": "away", "2026-12-19": "resting" });
  });

  it("keeps a busy week's fewer days, counting the ones done already", () => {
    const events = [event("busy", "2026-12-14", "2026-12-20", "fewer", { planDays: { p1: 2 } })];
    expect(busyDays(events, "p1", "2026-12-17")).toBe(2);
    expect(busyDays(events, "p2", "2026-12-17")).toBeNull();
    expect(busyDays(events, "p1", "2026-12-21")).toBeNull();
    // Monday done: one more this week, then next week as usual.
    const days = projectDays(weekly, { position: 1 }, today, false, 3, skipDay(events, "p1", today, 1));
    expect(days.map((day) => day.date)).toEqual(["2026-12-15", "2026-12-21", "2026-12-22"]);
    // Nothing done yet: both days kept.
    expect(projectDays(weekly, { position: 0 }, today, false, 3, skipDay(events, "p1", today, 0)).map((day) => day.date))
      .toEqual(["2026-12-15", "2026-12-17", "2026-12-21"]);
  });

  it("marks This week's waiting days", () => {
    const week = weekDiscs(today, [], ["2026-12-14"], [], { "2026-12-15": "away", "2026-12-16": "away" });
    expect(week[0]).toMatchObject({ state: "done" });
    expect(week[1]).toMatchObject({ state: "away", label: "Tue 15 Dec, away, today" });
    expect(week[2]).toMatchObject({ state: "away", label: "Wed 16 Dec, away" });
  });

  it("leaves weeks the plans waited out of your usual, never as a fresh start", () => {
    const events = [event("away", "2026-11-16", "2026-11-22", "none"), event("sick", "2026-12-01", "2026-12-02", "lighter")];
    const away = awaySpans(events, "2026-11-30");
    expect(away).toEqual([{ start: "2026-11-16", end: "2026-11-22", days: 7 }]);
    const usual = usualWeeks("2026-11-30", "2026-09-07", [], undefined, away);
    expect(usual).toHaveLength(8);
    expect(usual.slice(0, 2)).toEqual(["2026-11-23", "2026-11-09"]);
  });
});

describe("Life events: the words", () => {
  const plans = [{ id: "p1", name: "Upper / Lower" }, { id: "p2", name: "Easy runs" }];

  it("titles the card by kind, with when and how it ends", () => {
    const away = event("away", "2026-12-20", "2026-12-27", "none");
    expect(lifeCard(away, today)).toEqual({ title: "Away · 20 – 27 Dec", sub: "No training · every plan waits", when: "Starts in 5 days", end: "Cancel" });
    expect(lifeCard(away, "2026-12-22")).toMatchObject({ when: "Day 3 of 8", end: "I'm back" });
    expect(lifeCard(event("sick", "2026-12-14", "2026-12-16", "lighter"), today)).toMatchObject({
      sub: "A third fewer sets, 2 more reps in reserve", when: "Day 2 of 3", end: "I'm better",
    });
    expect(lifeCard(event("sick", today, today, "rest"), today).title).toBe("Not 100% · resting today");
    expect(lifeCard(event("busy", "2026-12-14", "2026-12-20", "short", { minutes: 40 }), today)).toMatchObject({
      title: "Busy this week", sub: "40-min workouts: main lifts keep their sets", end: "End early",
    });
    expect(lifeCard(event("busy", "2026-12-21", "2026-12-27", "fewer", { planDays: { p1: 2, p2: 1 } }), today, plans)).toMatchObject({
      title: "Busy next week", sub: "Fewer days: Upper / Lower 2 days, Easy runs 1", when: "Starts in 6 days",
    });
    expect(busyTitle("2026-12-28", today)).toBe("Busy · 28 Dec – 3 Jan");
    expect(fewerLine({ p2: 1 }, plans)).toBe("Easy runs 1 day");
  });

  it("shows the events on now first, then the ones coming", () => {
    const events = [event("busy", "2026-12-21", "2026-12-27", "short"), event("sick", "2026-12-14", "2026-12-16", "lighter"), event("away", "2026-12-01", "2026-12-05", "none")];
    expect(shownEvents(events, today).map((item) => item.kind)).toEqual(["sick", "busy"]);
  });

  it("says what ending and saving did", () => {
    expect(endedToast(event("away", "2026-12-14", "2026-12-20", "none"), today)).toBe("Welcome back");
    expect(endedToast(event("sick", "2026-12-14", "2026-12-20", "rest"), today)).toBe("Glad you're better");
    expect(endedToast(event("busy", today, "2026-12-20", "short"), today)).toBe("Cancelled");
    expect(endedToast(event("busy", "2026-12-21", "2026-12-27", "short"), today)).toBe("Cancelled");
    expect(savedToast({ kind: "away", from: "2026-12-20", to: "2026-12-27", mode: "none" }, today)).toBe("Away 20 – 27 Dec");
    expect(savedToast({ kind: "sick", from: today, to: "2026-12-17", mode: "rest" }, today)).toBe("Resting for 3 days");
    expect(savedToast({ kind: "sick", from: today, to: today, mode: "lighter" }, today)).toBe("Lighter today");
    expect(savedToast({ kind: "busy", from: "2026-12-21", to: "2026-12-27", mode: "fewer" }, today)).toBe("Busy next week");
    expect([sickWords(1), sickWords(3), sickWords(7)]).toEqual(["today", "for 3 days", "for a week"]);
    expect(followLine(1, ["Upper / Lower"])).toBe("Your plan follows it: Upper / Lower.");
    expect(followLine(2, ["Upper / Lower", "Easy runs", "Stretch"])).toBe("Every plan follows these: Upper / Lower, Easy runs and Stretch.");
    expect(followLine(1, [])).toBe("");
  });

  it("finds one of the same kind on the same days, besides the one changed", () => {
    const events = [event("away", "2026-12-20", "2026-12-27", "none")];
    expect(clash(events, { kind: "away", from: "2026-12-27", to: "2026-12-30" }, null)?.id).toBe("away-2026-12-20");
    expect(clash(events, { kind: "away", from: "2026-12-27", to: "2026-12-30" }, "away-2026-12-20")).toBeNull();
    expect(clash(events, { kind: "sick", from: "2026-12-21", to: "2026-12-22" }, null)).toBeNull();
    expect(clash(events, { kind: "away", from: "2026-12-28", to: "2026-12-30" }, null)).toBeNull();
  });

  it("puts the events in a plan's time on its History, past tense, with the note", () => {
    const events = [
      event("away", "2026-11-16", "2026-11-22", "none", { note: "Lisbon" }),
      event("sick", "2026-12-14", "2026-12-16", "rest"),
      event("busy", "2026-12-21", "2026-12-27", "short", { minutes: 40 }),
      event("away", "2026-10-01", "2026-10-05", "none"),
    ];
    const rows = lifeHistory(events, "2026-11-02", today, today);
    expect(rows).toEqual([
      { key: "laway-2026-11-16", icon: "plane", on: "2026-11-16", note: "Lisbon", title: "Away · 16 – 22 Nov", line: "No training: every plan waited, then picked up where it was" },
      { key: "lsick-2026-12-14", icon: "thermo", on: "2026-12-14", note: null, title: "Not 100% · 14 – 16 Dec", line: "Resting: every plan waits" },
    ]);
    const history = {
      id: "p1", name: null, split: "upper_lower", kind: "gym", source: "built", status: "active", startDate: "2026-11-02", endedOn: null,
      versions: [{ number: 1, fromDate: "2026-11-02", fromPosition: 0, reason: "started", workoutId: null, content: null }],
      events: [], blocks: [{ block: 1, from: "2026-11-02", to: "2026-12-13", done: 20, skipped: 0 }], sessions: [],
    } as unknown as PlanHistory;
    const shown = historyRows(history, { nameOf: (id) => id, life: rows });
    expect(shown.find((row) => row.key === "laway-2026-11-16")).toMatchObject({ icon: "plane", date: "16 Nov", note: "Lisbon" });
    // Newest first: the rest in December sits above the November trip.
    const keys = shown.map((row) => row.key);
    expect(keys.indexOf("lsick-2026-12-14")).toBeLessThan(keys.indexOf("laway-2026-11-16"));
  });
});

describe("Life events: with what's there and sore", () => {
  const on = { ...calm, date: today };
  const span = (extra: Partial<LifeSpan>): LifeSpan => ({ from: "2026-12-14", to: "2026-12-20", equipment: [], minutes: null, joints: [], workouts: [], ...extra });
  // Upper A with dumbbells: bench and row swapped, the accessories kept.
  const dumbbells = [lift("db-bench", 4, 150), lift("db-row", 4, 120), lift("fly", 3, 90), lift("curl", 3, 90), lift("pushdown", 3, 90)];
  const away = span({
    equipment: ["dumbbells", "bodyweight"], minutes: 40,
    workouts: [{ id: "w1", minutes: 50, exercises: dumbbells, swaps: [{ from: "bench", to: "db-bench" }, { from: "row", to: "db-row" }] }],
  });

  it("takes the workout as the kit remakes it, fitted to the minutes away", () => {
    const made = lifeNext(next, { ...plan, life: [away] }, on);
    expect(made.workout.exercises.map((item) => item.exerciseId)).toEqual(["db-bench", "db-row", "fly"]);
    expect(made.workout.minutes).toBeLessThanOrEqual(40);
    expect(made.life).toMatchObject({ kit: true, joints: [], dropped: ["curl", "pushdown"] });
    expect(lifeTag(made)).toBe(" · with what's there");
    // A workout the kit can do as planned is still fitted to the minutes.
    const other = { ...next, workout: { ...next.workout, id: "w2" } };
    expect(lifeNext(other, { ...plan, life: [away] }, on).workout.exercises.map((item) => item.exerciseId)).toEqual(["bench", "row", "fly"]);
    // Outside its days, nothing changes.
    expect(lifeNext(next, { ...plan, life: [away] }, { ...calm, date: "2026-12-21" })).toBe(next);
  });

  it("swaps what loads a sore joint, and puts a run logged as a session on the bike", () => {
    const sore = span({ joints: ["knees"], workouts: [{ id: "w1", minutes: 40, exercises: exercises.slice(1), swaps: [{ from: "bench", to: null }] }] });
    const made = lifeNext(next, { ...plan, life: [sore] }, on);
    expect(made.workout.exercises.map((item) => item.exerciseId)).toEqual(["row", "fly", "curl", "pushdown"]);
    expect(made.workout.minutes).toBeLessThan(55);
    expect(lifeTag(made)).toBe(" · easy on knees");
    const run = { ...next, workout: { id: "r1", name: "Easy run", minutes: 40, exercises: [] } };
    const bike = lifeNext(run, { minutes: 40, kind: "cardio", life: [span({ joints: ["knees", "ankles"], workouts: [{ id: "r1", minutes: 40, exercises: [], swaps: [], bike: true }] })] }, on);
    expect(bike.workout.minutes).toBe(40);
    expect(lifeTag(bike)).toBe(" · on the bike · easy on knees and ankles");
  });

  it("makes what a Sore or hurt swapped lighter for the week after, the rest as planned", () => {
    const eased = lifeNext(next, { ...plan, lifeEase: [{ from: today, to: "2026-12-21", exercises: ["bench", "squat"] }] }, on);
    expect(eased.workout.exercises.map((item) => item.sets)).toEqual([3, 4, 3, 3, 3]);
    expect(eased.life?.eased).toEqual(["bench"]);
    expect(eased.rir).toBe(3);
    expect(targetOf(eased.workout.exercises[0], eased)).toMatchObject({ rir: 5, lighter: true });
    expect(targetOf(eased.workout.exercises[1], eased)).toMatchObject({ rir: 3 });
    expect(targetOf(eased.workout.exercises[1], eased).lighter).toBeUndefined();
    expect(lifeTag(eased)).toBe(" · lighter, back in");
    // Not 100% makes it all lighter already.
    expect(lifeNext(next, { ...plan, lifeEase: [{ from: today, to: "2026-12-21", exercises: ["bench"] }] }, { ...on, lighter: true }).life?.eased).toEqual([]);
  });

  it("lists what changes in a workout for the sheets", () => {
    const nameOf = (id: string) => id.toUpperCase();
    expect(swapLine(next.workout, away.workouts[0], 40, 60, nameOf)).toBe("BENCH → DB-BENCH · ROW → DB-ROW · − CURL · − PUSHDOWN · ~55 → ~40 min");
    expect(swapLine(next.workout, { id: "w1", minutes: 50, exercises: exercises.slice(1), swaps: [{ from: "bench", to: null }] }, null, 60, nameOf)).toMatch(/^− BENCH · ~55 → ~\d+ min$/);
    expect(swapLine(next.workout, null, 90, 60, nameOf)).toBe("No change");
    // A swap the minutes drop again is left out, once.
    expect(swapLine(next.workout, away.workouts[0], 10, 60, nameOf)).toBe("BENCH → DB-BENCH · ROW → DB-ROW · − FLY · − CURL · − PUSHDOWN · ~55 → ~30 min");
    const late = { ...away.workouts[0], exercises: [lift("bench", 4, 180), lift("row", 4, 150), lift("fly", 3, 90), lift("curl", 3, 90), lift("db-press", 3, 90)], swaps: [{ from: "pushdown", to: "db-press" }] };
    expect(swapLine(next.workout, late, 40, 60, nameOf)).toBe("− PUSHDOWN · − CURL · ~55 → ~40 min");
    expect(swapLine(next.workout, { id: "w1", minutes: 40, exercises: [], swaps: [], bike: true }, null, 60, nameOf)).toBe("On the bike, the same minutes");
  });

  it("asks if it's better from its last day until answered, for two weeks", () => {
    const knees = event("sore", "2026-12-02", today, null, { joints: ["knees"] });
    expect(soreDue(knees, today)).toBe(true);
    expect(soreDue(knees, "2026-12-14")).toBe(false);
    expect(soreDue(knees, "2026-12-29")).toBe(true);
    expect(soreDue(knees, "2026-12-30")).toBe(false);
    expect(soreDue({ ...knees, answer: "yes" }, today)).toBe(false);
    expect(shownEvents([knees], "2026-12-20").map((item) => item.kind)).toEqual(["sore"]);
    expect(dueTitle(knees)).toBe("Knees better?");
    expect(dueLine(knees, today)).toBe("Two weeks of going easy end today. If they're fine, what was swapped comes back, lighter for a week.");
    expect(dueLine(knees, "2026-12-17")).toBe("Two weeks of going easy ended Tue, 15 Dec. If they're fine, what was swapped comes back, lighter for a week.");
    // From four weeks, it says to see someone.
    const back = event("sore", "2026-11-18", today, null, { joints: ["lower-back"] });
    expect(dueTitle(back)).toBe("Lower back better?");
    expect(dueLine(back, today)).toBe("Four weeks of going easy end today. If it's fine, what was swapped comes back, lighter for a week. If it isn't better, see a doctor or physio.");
    expect(dueLine(event("sore", "2026-12-09", today, null, { joints: ["wrists"] }), today)).toMatch(/^A week of going easy ends today\./);
    expect(answeredToast(knees, "yes", today)).toBe("Knees back in, lighter for a week");
    expect(answeredToast(knees, "more", "2026-12-22")).toBe("A week more, until Tue, 22 Dec");
    expect(answeredToast({ joints: ["knees", "ankles"] }, "keep", today)).toBe("Knees and ankles added to Go easy on");
  });

  it("words the card, the toast and History for kit and joints", () => {
    expect([jointWords(["ankles", "knees"]), kitWords(["bodyweight", "dumbbells"])]).toEqual(["knees and ankles", "dumbbells and body weight"]);
    expect(lifeCard(event("away", "2026-12-20", "2026-12-27", "kit", { equipment: ["dumbbells", "bodyweight"], minutes: 40 }), today).sub)
      .toBe("Training with dumbbells and body weight · 40 min");
    expect(lifeCard(event("sore", "2026-12-14", "2026-12-27", null, { joints: ["knees"] }), today)).toEqual({
      title: "Easy on knees · until Sun, 27 Dec", sub: "What loads them is swapped; runs go on the bike", when: "Day 2 of 14", end: "Better now",
    });
    expect(lifeCard(event("sore", "2026-12-14", "2026-12-27", null, { joints: ["lower-back"] }), today).sub).toBe("What loads it is swapped");
    expect(savedToast({ kind: "sore", from: today, to: "2026-12-28", mode: null, joints: ["knees", "ankles"] }, today)).toBe("Going easy on knees and ankles");
    const rows = lifeHistory([
      event("sore", "2026-11-16", "2026-11-29", null, { joints: ["knees"], answer: "yes", note: "Stairs" }),
      event("sore", "2026-12-01", "2026-12-07", null, { joints: ["lower-back"], answer: "keep" }),
      event("sore", "2026-12-10", "2026-12-20", null, { joints: ["knees"] }),
      event("away", "2026-12-08", "2026-12-09", "kit", { equipment: ["kettlebells"], minutes: 30 }),
    ], "2026-11-02", today, today);
    expect(rows.map((row) => [row.title, row.line])).toEqual([
      ["Easy on knees · 16 – 29 Nov", "What loaded them was swapped · better: back in, lighter for a week"],
      ["Easy on lower back · 1 – 7 Dec", "What loaded it was swapped · going easy for good"],
      ["Easy on knees · 10 – 20 Dec", "What loads them is swapped"],
      ["Away · 8 – 9 Dec", "Trained with kettlebells"],
    ]);
  });
});
