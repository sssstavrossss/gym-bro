import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";

// The live workout's rest on the real stores (state/workout.ts, state/restTimer.ts), with the device's sound and buzz
// (device/restCue.ts) counted instead of played.
const cue = vi.hoisted(() => ({ sounded: 0 }));
vi.mock("../src/device/restCue", () => ({
  prepareRestCue: () => {},
  restEndCue: () => { cue.sounded++; },
  scheduleRestEnd: () => {},
  cancelRestEnd: () => {},
}));

import { discardWorkout, pauseWorkout, removeSet, resumeWorkout, setRunningRest, shiftRest, startWorkout, toggleDone, workout } from "../src/state/workout";
import { startRestTimer } from "../src/state/restTimer";
import { emptySet, restLeft, type DraftExercise, type DraftSet } from "../src/lib/workout";

const T0 = Date.parse("2026-12-20T18:00:00Z");
const at = (seconds: number) => new Date(T0 + seconds * 1000);
const todo = (): DraftSet => ({ ...emptySet(), kg: 100, reps: 5 });
/** A lift with its own 2:00 rest. */
const lift = (key: string, sets: number): DraftExercise => ({ key, exerciseId: key, sets: Array.from({ length: sets }, todo), rest: 120 });
const active = () => workout.active!;
/** What the rest row shows: seconds left, by the sheet's clock (held at the pause while paused). */
const shown = (now: number) => restLeft(active(), active().pausedAt ? Date.parse(active().pausedAt!) : now);

beforeAll(() => {
  vi.stubGlobal("window", globalThis);
});

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  discardWorkout();
  startWorkout(at(0));
  cue.sounded = 0;
  active().exercises = [lift("squat", 3)];
  toggleDone("squat", 0, at(0));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a rest with no set left to do", () => {
  it("ends, quietly, when the sets after it are deleted", async () => {
    startRestTimer();
    await nextTick();
    removeSet("squat", 2);
    removeSet("squat", 1);
    await nextTick();
    vi.advanceTimersByTime(121_000);
    expect({ restEndsAt: active().restEndsAt, sounded: cue.sounded }).toEqual({ restEndsAt: null, sounded: 0 });
  });
});

describe("the rest while the workout is paused", () => {
  it("ends in place on its ✓ after a long pause, and stays over once resumed", () => {
    pauseWorkout(at(30));
    shiftRest(null, at(150));
    expect(shown(T0 + 150_000)).toBe(0);
    resumeWorkout(at(160));
    expect(shown(T0 + 160_000)).toBe(0);
  });

  it("ends in place on its ✓ after a short pause", () => {
    pauseWorkout(at(30));
    shiftRest(null, at(40));
    expect(shown(T0 + 40_000)).toBe(0);
  });

  it("is over at once when set shorter than it had run when paused", () => {
    pauseWorkout(at(90));
    setRunningRest(60, at(150));
    expect({ restFor: active().restFor, left: shown(T0 + 150_000) }).toEqual({ restFor: 60, left: 0 });
  });

  it("takes 15 s more from where it held", () => {
    pauseWorkout(at(30));
    shiftRest(15, at(600));
    expect(shown(T0 + 600_000)).toBe(105);
  });
});
