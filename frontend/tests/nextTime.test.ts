import { describe, expect, it } from "vitest";
import type { PreviousSets } from "../src/api";
import { easeFrom, judged, loadNext, moreNext } from "../src/lib/nextTime";
import { moreLine, suggestionLine } from "../src/lib/progression";

// What to try next time, from the server's "last time" (docs/training.md → Rules).
type SavedSet = PreviousSets["sets"][number];
const set = (over: Partial<SavedSet>): SavedSet => ({ type: "working", kg: null, reps: null, rir: null, seconds: null, metres: null, ...over }) as SavedSet;
const sets = (kg: number, reps: number, rir = 2) => [1, 2, 3].map(() => set({ kg, reps, rir }));
const last = (over: Partial<PreviousSets> = {}): PreviousSets => ({ workoutId: "w1", date: "2026-12-11", sets: sets(80, 10), ...over });
const back = { lastBefore: "2026-11-02", back: "2026-12-14", days: 41, share: 0.8, workoutId: "w0", date: "2026-11-02", sets: sets(100, 8), off: false };
const bench = { category: "strength", equipment: "barbell", measure: "weight_reps", mechanic: "compound" } as const;
const target = { repMin: 6, repMax: 10, rir: 2, easing: false };

describe("the weight to try", () => {
  it("steps up from last time", () => {
    expect(loadNext(last(), bench, target)).toMatchObject({ kind: "up", kg: 82.5 });
  });

  it("starts under the usual weight on the first session back", () => {
    expect(loadNext(last({ back }), bench, target)).toMatchObject({ kind: "back", kg: 80, back: { usualKg: 100, days: 41, first: true } });
  });

  it("is the usual one after Use my usual weights, and still tells what it was eased to", () => {
    const off = last({ back: { ...back, off: true } });
    expect(loadNext(off, bench, target)).toMatchObject({ kind: "up", kg: 82.5 });
    expect(loadNext(off, bench, target, true)).toMatchObject({ kind: "back", kg: 80 });
  });

  it("starts at the weight picked in What to try", () => {
    expect(loadNext(last({ start: { kg: 90, kind: "reps" } as PreviousSets["start"] }), bench, target)).toMatchObject({ kind: "start", kg: 90 });
  });

  // Two lighter workouts, then a usual one: fewer reps was the plan in those.
  describe("after lighter workouts", () => {
    const time = (date: string, done: SavedSet[]) => ({ workoutId: date, date, sets: done });
    const lighter = (normal: PreviousSets["normal"], over: Partial<PreviousSets> = {}) =>
      last({ sets: sets(80, 4, 4), earlier: time("2026-12-09", sets(80, 4, 4)), normal, ...over });

    it("doesn't take them as falling short twice", () => {
      expect(loadNext(last({ sets: sets(80, 4, 4), earlier: time("2026-12-09", sets(80, 4, 4)) }), bench, target)).toMatchObject({ kind: "ease", kg: 72.5 });
      const next = loadNext(lighter([time("2026-12-07", sets(80, 8)), time("2026-12-04", sets(80, 7))]), bench, target);
      expect(next).toMatchObject({ kind: "hold", kg: 80, reps: [9, 9, 9] });
    });

    it("keeps the step up earned before them", () => {
      const next = loadNext(lighter([time("2026-12-07", sets(80, 10))]), bench, target)!;
      expect(next).toMatchObject({ kind: "up", kg: 82.5 });
      expect(suggestionLine(next, target)).toBe("Try 82.5 kg for 8 reps a set, up 2.5: every set reached 10 in your last normal workout");
    });

    it("eases off after falling short in the last two that weren't lighter", () => {
      const short = time("2026-12-07", sets(80, 4, 0));
      expect(loadNext(lighter([short, time("2026-12-04", sets(80, 4, 0))]), bench, target)).toMatchObject({ kind: "ease", kg: 72.5 });
      expect(loadNext(lighter([short]), bench, target)).toMatchObject({ kind: "hold", kg: 80 });
      // With a lighter one between them, last time is one of the two.
      const again = lighter([time("2026-12-11", sets(80, 4, 0)), short], { sets: sets(80, 4, 0), workoutId: "2026-12-11" });
      expect(loadNext(again, bench, target)).toMatchObject({ kind: "ease", kg: 72.5 });
      expect(loadNext(again, bench, target)).not.toHaveProperty("beforeLighter");
    });

    it("stays at the weight before them in one more", () => {
      const again = { ...target, rir: 4, lighter: true, usualRir: 2 };
      expect(loadNext(lighter([time("2026-12-07", sets(80, 8))]), bench, again)).toMatchObject({ kind: "lighter", kg: 80, reps: [6, 6, 6] });
    });

    it("goes by last time when none was a usual one", () => {
      expect(loadNext(lighter([]), bench, target)).toMatchObject({ kind: "hold", kg: 80, reps: [6, 6, 6] });
    });

    it("keeps easing back in when the first ones back were lighter", () => {
      const since = { ...back, back: "2026-12-09" };
      const before = [time("2026-11-02", sets(100, 8))];
      expect(loadNext(lighter(before, { sets: sets(80, 10, 4), back: since }), bench, target)).toMatchObject({ kind: "back", kg: 90 });
      // The usual weights asked for are the ones from before the break.
      expect(loadNext(lighter(before, { sets: sets(80, 10, 4), back: { ...since, off: true } }), bench, target)).toMatchObject({ kind: "hold", kg: 100 });
    });
  });

  it("isn't the first session back once the lift was done since", () => {
    expect(easeFrom(last({ back }))).toMatchObject({ first: true });
    expect(easeFrom(last({ date: "2026-12-14", back }))).toMatchObject({ first: false });
    expect(easeFrom(last())).toBeNull();
    expect(easeFrom(null)).toBeNull();
  });
});

describe("the reps or seconds to try", () => {
  const pullUps = { ...bench, equipment: "body-only", measure: "reps" } as const;
  const range = { repMin: 6, repMax: 10, seconds: null };
  const did = [set({ reps: 8, rir: 2 }), set({ reps: 7, rir: 2 })];

  it("asks a rep more of a body-weight move", () => {
    expect(moreNext({ sets: did, earlier: null }, pullUps, range)).toMatchObject({ kind: "more", reps: [9, 8] });
  });

  it("holds a plank longer", () => {
    expect(moreNext({ sets: [set({ seconds: 40 })], earlier: null }, { ...pullUps, measure: "time" }, null)).toMatchObject({ kind: "more", seconds: [45] });
  });

  it("asks a rep more than in the last workout that wasn't lighter", () => {
    const next = moreNext(judged(last({ sets: [set({ reps: 5, rir: 4 })], normal: [{ workoutId: "w0", date: "2026-12-07", sets: did }] })), pullUps, range)!;
    expect(next).toMatchObject({ kind: "more", reps: [9, 8] });
    expect(moreLine(next)).toBe("Aim for 9, 8 reps, a rep more than in your last normal workout");
  });

  it("has none for a lift with a weight to step, or for cardio", () => {
    expect(moreNext({ sets: sets(80, 8), earlier: null }, bench, range)).toBeNull();
    expect(moreNext({ sets: did, earlier: null }, { ...pullUps, category: "cardio" }, range)).toBeNull();
  });

  it("goes by the plan's range only outside the plan", () => {
    const planned = { repMin: 3, repMax: 7 };
    expect(moreNext({ sets: did, earlier: null }, pullUps, range, planned)?.top).toBe(10);
    expect(moreNext({ sets: did, earlier: null }, pullUps, null, planned)?.top).toBe(7);
  });
});
