import { describe, expect, it } from "vitest";
import type { CardWeek, LiftPoint, TrainingNumbersResponse } from "../src/api";
import { addDays } from "../src/lib/dates";
import { liftChecks, weeksWithoutLight, type CheckFacts } from "../src/lib/liftChecks";
import type { Read } from "../src/lib/plateau";

const TODAY = "2026-12-18";
const MONDAY = "2026-12-14";
const SINCE = "2026-11-02";

/** A Monday point a week for `count` weeks, the latest last. */
const points = (count: number, at: (weeksAgo: number) => Partial<LiftPoint> = () => ({})): LiftPoint[] =>
  Array.from({ length: count }, (_, index) => {
    const weeksAgo = count - 1 - index;
    return { date: addDays(MONDAY, -7 * weeksAgo), value: 100, likely: 2, kg: 70, reps: 8, rir: 2, bodyKg: null, ...at(weeksAgo) };
  });

const weeks = (sets: number, protein?: { grams: number; target: number }): CardWeek[] =>
  Array.from({ length: 16 }, (_, index) => ({
    start: addDays(MONDAY, -7 * index), muscles: { chest: { sets, days: 2 } },
    ...(protein ? { protein: { ...protein, perKg: null, counted: 7, days: [] } } : {}),
  })) as unknown as CardWeek[];

function facts(over: Partial<CheckFacts> & { lift?: LiftPoint[]; week?: CardWeek[]; phases?: TrainingNumbersResponse["phases"] } = {}): CheckFacts {
  const answer = {
    to: TODAY, lifts: [{ exerciseId: "bench", bodyWeight: false, points: over.lift ?? points(12) }],
    weeks: over.week ?? weeks(8, { grams: 163, target: 150 }), muscles: { bench: { main: ["chest"], helping: [] } }, phases: over.phases ?? [],
  } as unknown as TrainingNumbersResponse;
  const read: Read = { kind: "flat", weeks: 6, change: 0, since: SINCE, workouts: 12 };
  return { answer, id: "bench", read, planRir: 2, counted: [addDays(MONDAY, -7), addDays(MONDAY, -14)], aim: { low: 10, high: 14 }, lighterOff: false, ...over };
}

const rows = (over?: Parameters<typeof facts>[0]) => liftChecks(facts(over)).map((row) => `${row.name}: ${row.text}${row.tag ? ` [${row.tag}]` : ""}`);
const slip: Read = { kind: "slip", weeks: 8, change: -6, since: SINCE, workouts: 14, dropped: true };

describe("what your log says", () => {
  it("lists what the weeks show, tagging only what stands out", () => {
    expect(rows()).toEqual([
      "Trained it: 12 workouts in 6 weeks",
      "Effort: 2 reps left, as planned",
      "Chest sets: 8 a week, aim 10–14 [low]",
      "Weight: 70 kg × 8 all along [same]",
      "Food: 163 g protein, not on a cut",
    ]);
  });

  it("counts the light weeks left out, or says there's been none for long on a lift going down", () => {
    expect(rows({ lift: points(12, (ago) => (ago === 2 ? { light: true } : {})) })).toContain("Light weeks: 1 in that time, not counted");
    expect(rows({ read: slip })).toContain("Light weeks: None in 11 weeks [none]");
    expect(rows({ read: slip, lighterOff: true })).toContain("Light weeks: Off in your plan, 11 weeks without [none]");
    // Flat, or a light week lately: nothing to say.
    expect(rows().some((row) => row.startsWith("Light"))).toBe(false);
    expect(rows({ read: { ...slip, since: MONDAY }, lift: points(12, (ago) => (ago === 3 ? { light: true } : {})) }).some((row) => row.startsWith("Light"))).toBe(false);
    expect(weeksWithoutLight(facts().answer, "bench")).toBe(11);
  });

  it("says effort too hard or easy from a whole rep off, and nothing when none was logged", () => {
    expect(rows({ lift: points(12, () => ({ rir: 0 })) })).toContain("Effort: 0 reps left, your plan says 2 [too hard]");
    expect(rows({ lift: points(12, () => ({ rir: 3 })) })).toContain("Effort: 3 reps left, your plan says 2 [easy]");
    expect(rows({ planRir: null })).toContain("Effort: 2 reps left on your sets");
    expect(rows({ lift: points(12, () => ({ rir: null })) }).some((row) => row.startsWith("Effort"))).toBe(false);
  });

  it("says what fell in the weight", () => {
    const later = (change: Partial<LiftPoint>) => points(12, (ago) => (ago < 2 ? change : {}));
    expect(rows({ read: slip, lift: later({ kg: 65 }) })).toContain("Weight: 65 kg, down from 70 kg [down]");
    expect(rows({ read: slip, lift: later({ reps: 6 }) })).toContain("Weight: 70 kg, for fewer reps [down]");
    expect(rows({ lift: later({ reps: 9 }) })).toContain("Weight: 70 kg × 8–9 all along [same]");
  });

  it("says protein under the target and a cut, and leaves food out with none logged", () => {
    expect(rows({ week: weeks(12, { grams: 120, target: 150 }) })).toContain("Food: 120 g protein, not on a cut [low]");
    expect(rows({ phases: [{ kind: "cut", from: "2026-10-01", to: TODAY }] })).toContain("Food: 163 g protein, on a cut");
    expect(rows({ week: weeks(12) }).some((row) => row.startsWith("Food"))).toBe(false);
  });
});
