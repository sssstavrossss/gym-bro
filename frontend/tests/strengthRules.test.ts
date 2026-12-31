import { describe, expect, it } from "vitest";
import type { CardWeek, DietPhase, LiftTry, TrainingNumbersResponse } from "../src/api";
import { addDays, range } from "../src/lib/dates";
import type { Plan } from "../src/lib/plan";
import { strength, type StrengthFacts } from "../src/rules/strength";

// What the server tells a connected AI about each lift and muscle (README → Connected AIs). Today is Friday 18 December
// 2026, and every lift is done on Mondays and Thursdays.
const TODAY = "2026-12-18";
const MONDAY = "2026-12-14";
const WEEKS = 30;
/** Every muscle inside the aim but the calves. */
const SETS = {
  chest: 12, lats: 11, "middle-back": 11, shoulders: 12, biceps: 10, triceps: 10, abdominals: 10, quadriceps: 12, hamstrings: 10, glutes: 11, calves: 2,
};

/** The est. max a number of weeks back; null in a week it wasn't done. */
type Line = (weeksAgo: number) => number | null;
const climbing: Line = (weeksAgo) => 100 - weeksAgo;
/** Climbed until twelve weeks ago, and the same since. */
const flat: Line = (weeksAgo) => 100 - Math.max(0, weeksAgo - 12);
/** Climbed until ten weeks ago, and less every week since. */
const falling: Line = (weeksAgo) => (weeksAgo > 10 ? 100 - (weeksAgo - 10) : 90 + weeksAgo);
const until = (last: number): Line => (weeksAgo) => (weeksAgo >= last ? 100 : null);

function numbers(lines: Record<string, Line>, over: Partial<TrainingNumbersResponse> = {}): TrainingNumbersResponse {
  const from = addDays(MONDAY, -7 * WEEKS);
  const starts = Array.from({ length: WEEKS + 1 }, (_, index) => addDays(from, 7 * index));
  return {
    range: "all", from, to: TODAY, earliest: from, plan: null, run: { kind: "free", weeks: 0, pauses: 0, thisWeekDone: 0, thisWeekNeeded: 0 },
    weeks: starts.map((start) => ({
      start, workouts: 2, planned: null, needed: 2, met: true, sets: 20, volumeKg: 0, seconds: 0, cardioSeconds: 0, records: 0,
      muscles: Object.fromEntries(Object.entries(SETS).map(([id, sets]) => [id, { sets, days: 2 }])),
    }) as CardWeek),
    lifts: Object.entries(lines).map(([exerciseId, at]) => ({
      exerciseId, bodyWeight: false,
      points: range(from, TODAY).flatMap((date, index) => {
        const value = [0, 3].includes(index % 7) ? at(WEEKS - Math.floor(index / 7)) : null;
        return value == null ? [] : [{ date, value, likely: 2, kg: 80, reps: 8, rir: 2, bodyKg: null }];
      }),
    })),
    names: {}, bigThree: [], picks: [], sex: null, relative: [], vo2: [],
    muscles: Object.fromEntries(Object.keys(lines).map((id) => [id, { main: ["chest"], helping: [], isolation: false }])),
    phases: [], ...over,
  } as TrainingNumbersResponse;
}

const said = (lines: Record<string, Line>, over: Partial<StrengthFacts> = {}, phases: DietPhase[] = []) =>
  strength({ numbers: numbers(lines, { phases }), plans: [], tries: [], events: [], priorities: [], ...over });
const bench = (line: Line, over: Partial<StrengthFacts> = {}, phases: DietPhase[] = []) => said({ bench: line }, over, phases).lifts[0];
const tried = (over: Partial<LiftTry> = {}): LiftTry => ({ exerciseId: "bench", planId: "p", kind: "sets", state: "trying", from: "2026-12-07", until: "2027-01-04", sets: 4, ...over });

describe("each lift", () => {
  it("has its read in the app's words, since when and over how many workouts", () => {
    expect(bench(climbing)).toMatchObject({ id: "bench", kind: "up", says: expect.stringMatching(/^\+\d% in 6 weeks$/), couldTry: [], trying: null });
    expect(bench(flat)).toMatchObject({ kind: "flat", says: expect.stringMatching(/^Flat for about \d+ weeks$/) });
    expect(bench(flat).since).toBe("2026-09-28");
    expect(bench(flat).workouts).toBeGreaterThan(20);
    expect(bench(falling)).toMatchObject({ kind: "slip", says: expect.stringMatching(/^Down \d+% in \d+ weeks$/) });
  });

  it("says what else there is to try only when it's stuck", () => {
    expect(bench(flat).couldTry).toEqual([
      { kind: "sets", text: "Add a set: one more set each time you do it" },
      { kind: "reps", text: "Change the reps: fewer reps with more weight, or more reps with less" },
      { kind: "swap", text: "Swap it for a while: a close movement, then back to this one" },
    ]);
    expect(bench(falling).couldTry.map((way) => way.kind)).toEqual(["easier", "lighter", "reps"]);
  });

  it("says what's being tried, and leaves it out of what else there is", () => {
    const now = bench(flat, { tries: [tried()] });
    expect(now.trying).toBe("Trying 1 more set. From Mon 7 Dec · result on 4 Jan");
    expect(now.couldTry.map((way) => way.kind)).toEqual(["reps", "swap"]);
  });

  it("asks about a try that's over before anything else, with what came of it", () => {
    expect(bench(flat, { tries: [tried({ state: "over", from: "2026-11-16", until: "2026-12-14" })] }))
      .toMatchObject({ kind: "flat", trying: "4 weeks with 1 more set. Keep it, or go back to how it was?", result: "No change since", couldTry: [] });
  });

  it("leaves one the person wants left alone, and says until when", () => {
    expect(bench(flat, { tries: [tried({ kind: "leave", state: "quiet", quietUntil: "2027-01-24" })] }))
      .toMatchObject({ kind: "quiet", says: "Left alone until 24 Jan", trying: null, couldTry: [] });
    // It rises again before that day: then it's just going up.
    expect(bench(climbing, { tries: [tried({ kind: "leave", state: "quiet", quietUntil: "2027-01-24" })] })).toMatchObject({ kind: "up", says: expect.stringContaining("%") });
  });

  it("is held on a cut, and tells one not done lately from one it's too early for", () => {
    expect(bench(flat, {}, [{ kind: "cut", from: "2026-08-01", to: TODAY } as DietPhase])).toMatchObject({ kind: "holding", says: "Holding on your cut", couldTry: [] });
    const { lifts } = said({ bench: climbing, old: until(12), fresh: (weeksAgo) => (weeksAgo < 1 ? 60 : null) });
    expect(lifts.map((lift) => [lift.id, lift.kind, lift.says])).toEqual([["bench", "up", expect.any(String)], ["old", "away", null], ["fresh", "few", null]]);
  });
});

describe("the sets a week", () => {
  const plan = { kind: "gym", split: "custom", experience: "some" } as unknown as Plan;

  it("has every muscle's against the aim, the ones left behind and the one to grow first", () => {
    const { sets } = said({ bench: climbing }, { plans: [plan] });
    expect(sets).toMatchObject({ weeks: 8, says: expect.stringMatching(/^Calves/) });
    expect(sets.aim.high).toBeGreaterThan(sets.aim.low);
    expect(sets.muscles.find((muscle) => muscle.name === "Chest")).toEqual({ name: "Chest", sets: 12, leftBehind: false, growingFirst: false });
    expect(sets.muscles.find((muscle) => muscle.name === "Calves")).toEqual({ name: "Calves", sets: 2, leftBehind: true, growingFirst: false });
  });

  it("doesn't call a muscle grown first left behind", () => {
    const { sets } = said({ bench: climbing }, { plans: [plan], priorities: ["muscle:calves"] });
    expect(sets.muscles.find((muscle) => muscle.name === "Calves")).toMatchObject({ leftBehind: false, growingFirst: true });
  });

  it("has no muscles before there are weeks enough", () => {
    expect(said({ bench: (weeksAgo) => (weeksAgo < 3 ? 100 : null) }).sets).toMatchObject({ weeks: 2, muscles: [], says: null });
  });
});
