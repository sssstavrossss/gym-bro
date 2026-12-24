import { describe, expect, it } from "vitest";
import type { LiftTry, LiftTryExercise, LiftTryOption } from "../src/api";
import { keptText, optionWords, overLine, overTitle, startDay, tryingDetail, tryingText, tryingWhen, type WordsContext } from "../src/lib/liftTries";

const NAMES: Record<string, string> = { bench: "Bench Press", dumbbell: "Dumbbell Bench Press - Neutral Grip" };
/** A Friday; the start is the Monday after. */
const context = (over: Partial<WordsContext> = {}): WordsContext => ({
  id: "bench", name: (id) => NAMES[id] ?? id, equipment: (id) => (id === "dumbbell" ? "dumbbell" : "barbell"), muscle: "chest",
  reading: "flat", weeks: 6, today: "2026-12-18", start: { date: "2026-12-21", afterLight: false }, weightFell: false, withoutLight: 12, planRir: 2, ...over,
});
const exercise = (over: Partial<LiftTryExercise> = {}): LiftTryExercise => ({ exerciseId: "bench", sets: 3, repMin: 8, repMax: 10, restSeconds: 150, ...over });
const change = (name: string, day: number, to: Partial<LiftTryExercise>, minutes = 66) =>
  ({ workoutId: name, name, day, from: exercise(), to: exercise(to), minutesFrom: 62, minutesTo: minutes });
const option = (over: Partial<LiftTryOption> & Pick<LiftTryOption, "kind">): LiftTryOption => ({ weeks: 4, changes: [], ...over });
const sets = option({
  kind: "sets", changes: [change("Upper A", 0, { sets: 4 }), change("Upper B", 3, { sets: 4 })],
  muscle: { id: "chest", setsFrom: 8, setsTo: 10, low: 10, high: 14 },
});

describe("the things to try", () => {
  it("words another set from what each workout goes to", () => {
    const words = optionWords(sets, context());
    expect(words.title).toBe("Add a set");
    expect(words.text).toBe("Bench Press 3 → 4 sets both days: 10 chest sets a week");
    expect(words.why).toContain("Your chest gets 8 sets a week and your aim is 10\u2060–\u206014.");
    expect(words.why).toContain("for about 6 weeks");
    expect(words.changes.map((row) => `${row.name}: ${row.from} → ${row.to}`)).toEqual([
      "Mon · Upper A: 3 sets → 4 sets", "Thu · Upper B: 3 sets → 4 sets", "Chest a week: 8 sets → 10 sets", "Each workout: 62 min → 66 min",
    ]);
    expect([words.starts, words.ends, words.span, words.done]).toEqual(["Mon 21 Dec", "Mon 18 Jan: keep it or go back", "4 weeks", "4 sets from Monday"]);
  });

  it("says a start after a light week, and doesn't promise one day's minutes for all", () => {
    const words = optionWords(
      { ...sets, changes: [change("Upper A", 0, { sets: 4 }), change("Upper B", 3, { sets: 4 }, 70)] },
      context({ start: { date: "2027-01-04", afterLight: true } }),
    );
    expect(words.starts).toBe("Mon 4 Jan, after your light week");
    expect(words.changes.some((row) => row.name === "Each workout")).toBe(false);
    expect(words.done).toBe("4 sets from 4 Jan");
  });

  it("words another rep range with its weight and rest", () => {
    const to = { repMin: 5, repMax: 7, restSeconds: 180 };
    const words = optionWords(option({ kind: "reps", changes: [change("Upper A", 0, to), change("Upper B", 3, to)], kg: { from: 70, to: 75 } }), context());
    expect(words.text).toBe("5–7 instead of 8–10, with more weight");
    expect(words.why).toContain("Heavier sets of fewer reps");
    expect(words.changes).toEqual([{ name: "Reps a set", from: "8–10", to: "5–7" }, { name: "Weight", from: "70 kg", to: "75 kg" }, { name: "Rest", from: "2:30", to: "3:00" }]);
    expect(words.rest).toBe("Both days change. Sets and every other exercise stay as they are.");
  });

  it("words a swap by the kit that changes, dumbbells each", () => {
    const words = optionWords(option({ kind: "swap", swapTo: "dumbbell", kg: { from: 70, to: 26 }, changes: [change("Upper A", 0, { exerciseId: "dumbbell" })] }), context({ name: (id) => (id === "bench" ? "Barbell Bench Press" : NAMES[id]) }));
    expect(words.text).toBe("Dumbbell Bench Press, then back to this one");
    expect(words.changes).toEqual([{ name: "Mon · Upper A", from: "Barbell", to: "Dumbbell" }, { name: "Weight", from: "70 kg", to: "26 kg each" }]);
    expect(words.ends).toBe("Mon 18 Jan: Barbell Bench Press is back");
  });

  it("words easier sets without blame, and a lighter week with its blocks", () => {
    const easier = optionWords(option({ kind: "easier", kg: { from: 70, to: 62.5 }, effort: { from: 0, to: 2 } }), context({ reading: "slip", weightFell: true }));
    expect(easier.title).toBe("Leave 2 reps in reserve");
    expect(easier.why).toBe("Your last sets had 0 reps left where your plan says 2, and the weight has gone down since. A step back lets you do good sets again and climb from there.");
    expect(easier.ends).toBe("Mon 18 Jan, by itself");
    const lighter = optionWords(option({ kind: "lighter", weeks: 1, position: 12 }), context({ blocks: { after: 3, was: "2027-01-18", now: "2026-12-28" } }));
    expect(lighter.why).toBe("You haven't had a light week in 12 weeks. A lift that goes down like this is often just tired.");
    expect(lighter.changes.at(-1)).toEqual({ name: "Next block", from: "Mon 18 Jan", to: "Mon 28 Dec" });
    expect([lighter.span, lighter.ends]).toEqual(["1 week", "Sun 27 Dec, then block 4"]);
  });

  it("starts on the next day with the lift, past a light week", () => {
    const days = [
      { date: "2026-12-21", position: 4, exerciseIds: ["bench"] }, { date: "2026-12-22", position: 5, exerciseIds: ["squat"] },
      { date: "2026-12-28", position: 6, exerciseIds: ["bench"] },
    ];
    expect(startDay(days, "bench", () => false)).toEqual({ date: "2026-12-21", afterLight: false });
    expect(startDay(days, "bench", (position) => position < 6)).toEqual({ date: "2026-12-28", afterLight: true });
    expect(startDay(days, "bench", () => false, 5)).toEqual({ date: "2026-12-22", afterLight: false });
    expect(startDay(days, "curl", () => false)).toBeNull();
  });
});

describe("while trying", () => {
  const tried = (over: Partial<LiftTry> = {}): LiftTry => ({ exerciseId: "bench", kind: "sets", state: "trying", from: "2026-12-21", until: "2027-01-18", sets: 4, ...over });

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
    expect(keptText(tried(), "")).toBe("4 sets stay in your plan");
    expect(keptText(tried({ kind: "swap" }), "Dumbbell Bench Press - Neutral Grip")).toBe("Dumbbell Bench Press stays in your plan");
  });
});
