import { describe, expect, it } from "vitest";
import type { PreviousSets } from "../src/api";
import { easeFrom, loadNext, moreNext } from "../src/lib/nextTime";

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
    expect(moreNext(did, pullUps, range)).toMatchObject({ kind: "more", reps: [9, 8] });
  });

  it("holds a plank longer", () => {
    expect(moreNext([set({ seconds: 40 })], { ...pullUps, measure: "time" }, null)).toMatchObject({ kind: "more", seconds: [45] });
  });

  it("has none for a lift with a weight to step, or for cardio", () => {
    expect(moreNext(sets(80, 8), bench, range)).toBeNull();
    expect(moreNext(did, { ...pullUps, category: "cardio" }, range)).toBeNull();
  });

  it("goes by the plan's range only outside the plan", () => {
    const planned = { repMin: 3, repMax: 7 };
    expect(moreNext(did, pullUps, range, planned)?.top).toBe(10);
    expect(moreNext(did, pullUps, null, planned)?.top).toBe(7);
  });
});
