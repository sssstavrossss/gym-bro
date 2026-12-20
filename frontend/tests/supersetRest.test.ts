import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// A superset's rest on the real store (state/workout.ts): one number for the round, shown and changed as one. The
// rests a person keeps per exercise (state/exerciseRests.ts) are kept in memory here.
const kept = vi.hoisted(() => new Map<string, number>());
vi.mock("../src/state/exerciseRests", () => ({
  rememberedRest: (id: string) => kept.get(id) ?? null,
  rememberRest: (id: string, seconds: number | null) => {
    if (seconds == null) kept.delete(id);
    else kept.set(id, seconds);
  },
}));
vi.mock("../src/device/restCue", () => ({
  prepareRestCue: () => {},
  restEndCue: () => {},
  scheduleRestEnd: () => {},
  cancelRestEnd: () => {},
}));

import { discardWorkout, exerciseRest, runRest, setExerciseRest, startWorkout, toggleDone, workout } from "../src/state/workout";
import { emptySet, type DraftExercise } from "../src/lib/workout";
import type { PlanTarget } from "../src/lib/plan";

const T0 = Date.parse("2026-12-20T18:00:00Z");
const at = (seconds: number) => new Date(T0 + seconds * 1000);
/** An exercise whose usual rest is `usual` seconds (the plan's), with three sets of 100 × 5 to do. */
const lift = (key: string, usual: number, superset = false): DraftExercise => ({
  key, exerciseId: key, superset, target: { restSeconds: usual } as PlanTarget,
  sets: Array.from({ length: 3 }, () => ({ ...emptySet(), kg: 100, reps: 5 })),
});
const active = () => workout.active!;
const ex = (key: string) => active().exercises.find((each) => each.key === key)!;
/** Ticks round `n` (0-based) of the bench + curl superset: the rest it starts. */
function round(n: number): number | null {
  toggleDone("bench", n, at(n * 300));
  toggleDone("curl", n, at(n * 300 + 60));
  return active().restEndsAt ? active().restFor : null;
}

beforeAll(() => {
  vi.stubGlobal("window", globalThis);
});

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  kept.clear();
  discardWorkout();
  startWorkout(at(0));
  active().exercises = [lift("bench", 180), lift("curl", 105, true)];
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a superset's rest", () => {
  it("reads the round's, the longest of its exercises', from either one, and runs that long", () => {
    expect([runRest(active().exercises, ex("bench")), runRest(active().exercises, ex("curl"))]).toEqual([180, 180]);
    expect(round(0)).toBe(180);
  });

  it("changes for the whole round, from either exercise", () => {
    setExerciseRest("curl", 120);
    expect(runRest(active().exercises, ex("bench"))).toBe(120);
    expect(round(0)).toBe(120);
  });

  it("brings down an exercise longer than the new one, even when it isn't the one changed", () => {
    active().exercises = [lift("bench", 105), lift("curl", 180, true)];
    setExerciseRest("bench", 60);
    expect(round(0)).toBe(60);
    expect([kept.get("bench"), kept.get("curl")]).toEqual([60, 60]);
  });

  it("leaves a shorter exercise its own rest for when it's done alone", () => {
    setExerciseRest("bench", 120);
    expect(exerciseRest(ex("curl"))).toBe(105);
    expect([kept.get("bench"), kept.has("curl")]).toEqual([120, false]);
  });

  it("goes back to the usual, the longest usual in it, and forgets every one's own", () => {
    setExerciseRest("bench", 60);
    setExerciseRest("curl", 180);
    expect(round(0)).toBe(180);
    expect([exerciseRest(ex("bench")), exerciseRest(ex("curl")), kept.size]).toEqual([180, 105, 0]);
  });
});

describe("an exercise on its own", () => {
  it("takes the rest set, and keeps it from now on", () => {
    active().exercises = [lift("bench", 180)];
    setExerciseRest("bench", 150);
    expect([runRest(active().exercises, ex("bench")), kept.get("bench")]).toEqual([150, 150]);
  });
});
