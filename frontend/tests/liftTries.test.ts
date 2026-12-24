import { describe, expect, it } from "vitest";
import type { LiftTry, LiftTryExercise, LiftTryOption } from "../src/api";
import { addDays } from "../src/lib/dates";
import { blockEnd, keptText, optionWords, overLine, overTitle, startDay, tryDays, tryingDetail, tryingText, tryingWhen, type ComingDay, type WordsContext } from "../src/lib/liftTries";
import { projectDays, type PlanWorkout } from "../src/lib/plan";

const NAMES: Record<string, string> = {
  bench: "Barbell Bench Press - Medium Grip", dumbbell: "Dumbbell Bench Press - Neutral Grip", wide: "Barbell Bench Press - Wide Grip",
  curl: "Dumbbell Bicep Curl", row: "Bent Over Barbell Row",
};
/** A Friday; the start is the Monday after. */
const context = (over: Partial<WordsContext> = {}): WordsContext => ({
  id: "bench", name: (id) => NAMES[id] ?? id, equipment: (id) => (id === "dumbbell" ? "dumbbell" : "barbell"), muscle: "chest",
  reading: "flat", weeks: 6, today: "2026-12-18", start: { date: "2026-12-21", afterLight: false }, weightFell: false, withoutLight: 12,
  stepWeeks: [], trying: null, lighterOut: false, minutes: () => undefined,
  coming: [coming("2026-12-21", "Upper A"), coming("2026-12-24", "Upper B")], ...over,
});
/** A coming day on Train, in the plan's turn. */
const coming = (date: string, workoutId: string, from?: string) => ({ date, workoutId, position: 0, exerciseIds: ["bench"], ...(from ? { from } : {}) });
const exercise = (over: Partial<LiftTryExercise> = {}): LiftTryExercise => ({ exerciseId: "bench", sets: 3, repMin: 8, repMax: 10, restSeconds: 150, ...over });
const change = (name: string, to: Partial<LiftTryExercise>, minutes = 66) =>
  ({ workoutId: name, name, from: exercise(), to: exercise(to), minutesFrom: 62, minutesTo: minutes });
const option = (over: Partial<LiftTryOption> & Pick<LiftTryOption, "kind">): LiftTryOption => ({ weeks: 4, changes: [], ...over });
const rows = (words: { changes: { name: string; from: string; to: string }[] }) => words.changes.map((row) => `${row.name}: ${row.from} → ${row.to}`);
const sets = option({
  kind: "sets", changes: [change("Upper A", { sets: 4 }), change("Upper B", { sets: 4 })],
  muscle: { id: "chest", setsFrom: 8, setsTo: 10, low: 10, high: 14 },
});

describe("the things to try", () => {
  it("words another set from what each workout goes to", () => {
    const words = optionWords(sets, context());
    expect(words.title).toBe("Add a set");
    expect(words.text).toBe("Bench Press 3 → 4 sets on 2 days: 10 chest sets a week");
    expect(words.why).toContain("Your plan gives your chest 8 sets a week, and your aim is 10\u2060–\u206014.");
    expect(words.why).toContain("for about 6 weeks");
    expect(rows(words)).toEqual([
      "Mon · Upper A: 3 sets → 4 sets", "Thu · Upper B: 3 sets → 4 sets", "Chest a week: 8 sets → 10 sets", "Each workout: 62 min → 66 min",
    ]);
    expect(words.rest).toBe("Weight, reps and every other exercise stay as they are.");
    expect([words.starts, words.ends, words.span, words.done]).toEqual(["Mon 21 Dec", "Mon 18 Jan: keep it or go back", "4 weeks", "4 sets from Monday"]);
  });

  it("names the day each workout comes on from the start", () => {
    const names = (days: ComingDay[]) => rows(optionWords(sets, context({ coming: days }))).slice(0, 2).map((row) => row.split(":")[0]);
    // A missed day turned them round; the days before the start don't count.
    expect(names([coming("2026-12-18", "Upper A"), coming("2026-12-21", "Upper B"), coming("2026-12-24", "Upper A")])).toEqual(["Thu · Upper A", "Mon · Upper B"]);
    // Moved just for a week, it keeps its own day.
    expect(names([coming("2026-12-22", "Upper A", "2026-12-21"), coming("2026-12-24", "Upper B")])).toEqual(["Mon · Upper A", "Thu · Upper B"]);
    // No day coming, or on a day another workout has first: its name alone.
    expect(names([coming("2026-12-21", "Upper A")])).toEqual(["Mon · Upper A", "Upper B"]);
    expect(names([coming("2026-12-21", "Upper A"), coming("2026-12-28", "Upper B")])).toEqual(["Mon · Upper A", "Upper B"]);
    // Swapped just for a week, each keeps its own day, and the exercises are those done on it.
    const workouts = ["Upper A", "Upper B"].map((name): PlanWorkout => ({ id: name, name, minutes: 45, exercises: [{ exerciseId: name } as PlanWorkout["exercises"][number]] }));
    const plan = { workouts, weekdays: [0, 3] };
    const swapped = tryDays(plan, projectDays(plan, { position: 0 }, "2026-12-21", false, 4, undefined, { moves: [], swaps: { 0: 1, 1: 0 } }));
    expect(names(swapped)).toEqual(["Mon · Upper A", "Thu · Upper B"]);
    expect(swapped[0].exerciseIds).toEqual(["Upper B"]);
    // Swapped with one the plan has dropped since: its own day is the one it comes on.
    const turns = { order: ["Upper A", "Upper B", "Arms"], lastPosition: 1, last: "Upper B", instead: { Arms: "Upper B" } };
    expect(names(tryDays(plan, projectDays(plan, { position: 2, turns }, "2026-12-21", false, 4)))).toEqual(["Thu · Upper A", "Mon · Upper B"]);
  });

  it("says a start after a light week, and each workout's minutes when they differ", () => {
    const words = optionWords(
      { ...sets, changes: [change("Upper A", { sets: 4 }), change("Upper B", { sets: 4 }, 70)] },
      context({ start: { date: "2027-01-04", afterLight: true } }),
    );
    expect(words.starts).toBe("Mon 4 Jan, after your light week");
    expect(words.light).toBe("The light week before it has the change already, at half the sets.");
    expect(rows(words)).toContain("Each workout: 62 min → 66–70 min");
    expect(words.done).toBe("4 sets from 4 Jan");
  });

  it("words another rep range with its weight and rest", () => {
    const to = { repMin: 5, repMax: 7, restSeconds: 180 };
    const words = optionWords(option({ kind: "reps", changes: [change("Upper A", to), change("Upper B", to)], kg: { from: 70, to: 75 } }), context());
    expect(words.text).toBe("5–7 instead of 8–10, with more weight");
    expect(words.why).toContain("Heavier sets of fewer reps");
    expect(rows(words)).toEqual(["Reps a set: 8–10 → 5–7", "Weight: 70 kg → 75 kg", "Rest: 2:30 → 3:00", "Each workout: 62 min → 66 min"]);
    expect(words.rest).toBe("2 days change. Sets and every other exercise stay as they are.");
  });

  it("words a swap by the kit that changes, dumbbells each", () => {
    const words = optionWords(option({ kind: "swap", swapTo: "dumbbell", kg: { from: 70, to: 26 }, changes: [change("Upper A", { exerciseId: "dumbbell" })] }), context());
    expect(words.text).toBe("Dumbbell Bench Press, then back to this one");
    expect(rows(words)).toEqual(["Mon · Upper A: Barbell → Dumbbell", "Weight: 70 kg → 26 kg each", "Each workout: 62 min → 66 min"]);
    expect(words.ends).toBe("Mon 18 Jan: Barbell Bench Press is back");
  });

  it("tells two grips of one lift apart by the grip", () => {
    const words = optionWords(option({ kind: "swap", swapTo: "wide", changes: [change("Upper A", { exerciseId: "wide" }, 62)] }), context());
    expect(words.text).toBe("Barbell Bench Press - Wide Grip, then back to this one");
    expect(rows(words)).toEqual(["Mon · Upper A: Barbell Bench Press - Medium Grip → Barbell Bench Press - Wide Grip"]);
    expect(words.ends).toBe("Mon 18 Jan: Barbell Bench Press - Medium Grip is back");
  });

  it("says all that moves in the lift's own workouts, and only calls the rest unchanged", () => {
    const words = optionWords(option({
      kind: "reps",
      changes: [change("Upper A", { repMin: 5, repMax: 7, restSeconds: 180 }), { ...change("Upper B", {}), from: exercise({ repMin: 12, repMax: 15, sets: 4 }), to: exercise({ repMin: 5, repMax: 7, sets: 3 }) }],
    }), context());
    expect(rows(words)).toEqual([
      "Mon · Upper A: 8–10 → 5–7", "Thu · Upper B: 12–15 → 5–7", "Thu · Upper B, sets: 4 sets → 3 sets", "Mon · Upper A, rest: 2:30 → 3:00", "Each workout: 62 min → 66 min",
    ]);
    expect(words.rest).toBe("Every other exercise stays as it is.");
  });

  it("says what else moves when the plan grows some muscles first", () => {
    const other = (id: string, from: Partial<LiftTryExercise> | null, to: Partial<LiftTryExercise> | null, workoutId = "Upper B") =>
      ({ workoutId, name: workoutId, from: from && exercise({ exerciseId: id, ...from }), to: to && exercise({ exerciseId: id, ...to }) });
    const words = optionWords({
      ...sets, others: [other("curl", {}, { sets: 2 }), other("row", { restSeconds: 150 }, { restSeconds: 135 }), other("curl", null, { sets: 1 }, "Upper C")],
    }, context());
    expect(rows(words).slice(3, 5)).toEqual(["Bicep Curl, Thu: 3 sets → 2 sets", "Bicep Curl, Upper C: 0 sets → 1 set"]);
    expect(words.rest).toBe("Weight and reps stay as they are. Rest on another exercise gets shorter. Your plan grows some muscles first, so what's around them moves with it.");
  });

  it("shows the sets the block grows through, not just the first week's", () => {
    const grown = (name: string) => ({ ...change(name, {}), from: exercise({ grow: 1 }), to: exercise({ sets: 4, grow: 1 }) });
    const words = optionWords({ ...sets, changes: [grown("Upper A"), grown("Upper B")] }, context({ stepWeeks: [3, 5] }));
    expect(words.text).toBe("Bench Press 3–5 → 4–6 sets on 2 days: 10 chest sets in week 1");
    expect(rows(words).slice(0, 3)).toEqual(["Mon · Upper A: 3–5 sets → 4–6 sets", "Thu · Upper B: 3–5 sets → 4–6 sets", "Chest in week 1: 8 sets → 10 sets"]);
    expect(words.rest).toContain("Your plan still adds sets through the block.");
    expect(words.done).toBe("one more set from Monday");
    // Out of the plan's hands, it no longer grows.
    const fixed = optionWords({ ...sets, changes: [{ ...change("Upper A", {}), from: exercise({ grow: 1 }), to: exercise({ sets: 4 }) }] }, context({ stepWeeks: [3, 5] }));
    expect(fixed.text).toMatch(/^Bench Press 3–5 → 4 sets: /);
    expect(fixed.rest).not.toContain("adds sets");
  });

  it("says heavier or lighter only when every day goes that way", () => {
    const to = (repMin: number, repMax: number) => ({ repMin, repMax });
    const why = (...changes: LiftTryOption["changes"]) => optionWords(option({ kind: "reps", changes }), context()).why;
    const lighter = { ...change("Upper B", {}), from: exercise(to(5, 7)), to: exercise(to(8, 10)) };
    expect(why(change("Upper A", to(5, 7)))).toMatch(/Heavier sets of fewer reps .* give you new numbers to climb on\.$/);
    expect(why(lighter)).toMatch(/Lighter sets of more reps .* give you new numbers to climb on\.$/);
    expect(why(change("Upper A", to(5, 7)), lighter)).toMatch(/Heavier sets on some days and lighter ones on others .* give you new numbers to climb on\.$/);
  });

  it("says first that what's being tried ends", () => {
    const trying = (over: Partial<LiftTry>): LiftTry => ({ exerciseId: "bench", planId: "plan", kind: "reps", state: "trying", from: "2026-12-01", until: "2026-12-29", ...over });
    const rest = (over: Partial<LiftTry>, more: Partial<WordsContext> = {}) => optionWords(sets, context({ trying: trying(over), ...more })).rest;
    expect(rest({ reps: { repMin: 5, repMax: 7 } })).toMatch(/^The 5–7 reps you're trying go back to what they were\.$/);
    expect(rest({ kind: "swap", swapTo: "dumbbell" })).toMatch(/^The swap you're trying ends, so Barbell Bench Press is back\. Weight and reps stay as they are\.$/);
    expect(rest({ kind: "easier" })).toMatch(/^The easier sets you're trying end\. Reps and every other exercise stay as they are\.$/);
    expect(rest({ kind: "lighter" }, { lighterOut: true })).toMatch(/^The lighter week you're trying comes out of your plan\. /);
    // It has been, or the same one again: nothing ends.
    expect(rest({ kind: "lighter" })).toMatch(/^Weight,/);
    expect(rest({ kind: "sets" })).toMatch(/^Weight,/);
    // A lighter week leaves the weights alone, but not one a try had set.
    const lighter = (over?: Partial<LiftTry>) => optionWords(option({ kind: "lighter", weeks: 1, position: 12 }), context({ trying: over ? trying(over) : null })).rest;
    expect(lighter()).toBe("Weights stay as they are.");
    expect(lighter({ kind: "sets" })).toBe("The extra set you're trying comes out. Weights stay as they are.");
    expect(lighter({ kind: "easier" })).toBe("The easier sets you're trying end.");
    expect(lighter({ reps: { repMin: 5, repMax: 7 } })).toBe("The 5–7 reps you're trying go back to what they were.");
  });

  it("counts each workout's minutes from the plan as it is, with what's being tried in it", () => {
    const swap = option({ kind: "swap", swapTo: "wide", changes: [change("Upper A", { exerciseId: "wide" }, 62)] });
    expect(rows(optionWords(swap, context()))).not.toContain("Each workout: 66 min → 62 min");
    expect(rows(optionWords(swap, context({ minutes: () => 66 })))).toContain("Each workout: 66 min → 62 min");
  });

  it("words easier sets without blame, and a lighter week with its blocks", () => {
    const easier = optionWords(option({ kind: "easier", kg: { from: 70, to: 62.5 }, effort: { from: 0, planned: 2, to: 2 } }), context({ reading: "slip", weightFell: true }));
    expect(easier.title).toBe("Leave 2 reps in reserve");
    expect(easier.why).toBe("Your last sets had 0 reps left where your plan said 2, and the weight has gone down since. A step back lets you do good sets again and climb from there.");
    expect(easier.ends).toBe("Mon 18 Jan, by itself");
    const lighter = optionWords(option({ kind: "lighter", weeks: 1, position: 12 }), context({ block: { next: 4, rir: 2, was: "2027-01-18", now: "2026-12-28" } }));
    expect(lighter.why).toBe("You haven't had a light week in 12 weeks. A lift that goes down like this is often just tired.");
    expect(rows(lighter)).toEqual(["Sets, every exercise: all → half", "Reps in reserve: 2 → 4", "Next block: Mon 18 Jan → Mon 28 Dec"]);
    expect([lighter.span, lighter.ends]).toEqual(["1 week", "Sun 27 Dec, then block 4"]);
    expect(optionWords(option({ kind: "lighter", weeks: 1, position: 12 }), context({ withoutLight: null })).why).toBe("A lift that goes down like this is often just tired.");
  });

  it("holds the last sets against that day's plan, and asks for more in reserve only when the plan does next", () => {
    const words = (effort: LiftTryOption["effort"]) => optionWords(option({ kind: "easier", kg: { from: 70, to: 62.5 }, effort }), context({ reading: "slip" }));
    // As planned that day, though the next week asks for more.
    expect(words({ from: 1, planned: 1, to: 3 }).title).toBe("Start a little lighter");
    expect(words({ from: 1, planned: 1, to: 3 }).why).toBe("A step back lets you do good sets again and climb from there.");
    expect(words({ from: 1, planned: 3, to: 1 }).title).toBe("Start a little lighter");
    expect(words({ from: 1, planned: 3, to: 1 }).why).toMatch(/^Your last sets had 1 rep left where your plan said 3\. /);
    expect(rows(words({ from: 1, planned: 3, to: 2 }))).toEqual(["Weight: 70 kg → 62.5 kg", "Reps in reserve: 1 → 2"]);
    expect(optionWords(option({ kind: "easier" }), context({ start: { date: "2027-01-04", afterLight: true } })).light).toBe("The light week before it stays as it is.");
  });

  it("starts a new block right after a lighter week, whatever came before", () => {
    // Four days a week, a day a place; blocks of six weeks, the last one lighter.
    const plan = { weekdays: [0, 1, 3, 4], blockWeeks: 6, easeIn: false, lighterWeek: true };
    const days = (from: number) => Array.from({ length: 32 }, (_, index) => ({ date: addDays("2026-12-21", index), position: from + index, workoutId: "Upper A", exerciseIds: ["bench"] }));
    expect(blockEnd(plan, 8, days(8))).toEqual({ next: 2, rir: 2, was: addDays("2026-12-21", 16), now: addDays("2026-12-21", 4) });
    // One was taken at 8 already, so the block now ends at 36.
    expect(blockEnd({ ...plan, lighterPlaces: [8] }, 20, days(20))).toMatchObject({ was: addDays("2026-12-21", 16), now: addDays("2026-12-21", 4) });
    // The first week of a plan eased into asks for 4 already, as does the first after Start the block again.
    expect(blockEnd({ ...plan, easeIn: true }, 0, days(0)).rir).toBe(4);
    expect(blockEnd({ ...plan, easeIn: true, blocksBefore: 1 }, 0, days(0))).toMatchObject({ next: 3, rir: 4 });
  });

  it("starts on the next day with the lift, past a light week", () => {
    const days = [
      { ...coming("2026-12-21", "Upper A"), position: 4 }, { ...coming("2026-12-22", "Lower A"), position: 5, exerciseIds: ["squat"] },
      { ...coming("2026-12-28", "Upper A"), position: 6 },
    ];
    expect(startDay(days, ["bench"], () => false)).toEqual({ date: "2026-12-21", afterLight: false });
    expect(startDay(days, ["bench"], (position) => position < 6)).toEqual({ date: "2026-12-28", afterLight: true });
    expect(startDay(days, ["bench"], () => false, 5)).toEqual({ date: "2026-12-22", afterLight: false });
    expect(startDay(days, ["curl"], () => false)).toBeNull();
    // A swap running has the other exercise in its place.
    expect(startDay(days, ["curl", "squat"], () => false)).toEqual({ date: "2026-12-22", afterLight: false });
  });
});

describe("while trying", () => {
  const tried = (over: Partial<LiftTry> = {}): LiftTry => ({ exerciseId: "bench", planId: "plan", kind: "sets", state: "trying", from: "2026-12-21", until: "2027-01-18", sets: 4, ...over });

  it("says what's being tried, from when, and what comes next", () => {
    expect(tryingText(tried())).toBe("trying 1 more set");
    expect(tryingText(tried({ sets: null }))).toBe("trying another set");
    expect(tryingText(tried({ kind: "reps", reps: null }))).toBe("trying other reps");
    expect(tryingText(tried({ kind: "reps", reps: { repMin: 5, repMax: 7 } }))).toBe("trying 5–7 reps");
    expect(tryingWhen(tried())).toBe("from Mon 21 Dec");
    expect(tryingDetail(tried())).toBe("From Mon 21 Dec · result on 18 Jan");
    expect(tryingDetail(tried({ kind: "swap" }))).toBe("From Mon 21 Dec · back on 18 Jan");
    expect(tryingDetail(tried({ kind: "easier" }))).toBe("From Mon 21 Dec · ends 18 Jan");
  });

  it("asks once it's over, with what the line did", () => {
    expect(overTitle(tried({ state: "over" }))).toBe("4 weeks with 1 more set");
    expect(tryingWhen(tried({ state: "over" }))).toBe("4 weeks done");
    expect(overLine(2.2)).toBe("Up 2% since. Keep it, or go back to how it was?");
    expect(overLine(-3)).toBe("Down 3% since. Keep it, or go back to how it was?");
    expect(overLine(0.6)).toBe("No change since. Keep it, or go back to how it was?");
    // Not done since, or only in light weeks.
    expect(overLine(null)).toBe("Keep it, or go back to how it was?");
    expect(keptText(tried(), "")).toBe("the extra set stays in your plan");
    expect(keptText(tried({ kind: "reps", reps: { repMin: 5, repMax: 7 } }), "")).toBe("5–7 reps stay in your plan");
    expect(keptText(tried({ kind: "swap" }), "Dumbbell Bench Press - Neutral Grip")).toBe("Dumbbell Bench Press stays in your plan");
  });
});
