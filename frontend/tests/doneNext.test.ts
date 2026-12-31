import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PreviousSets } from "../src/api";
import type { ExerciseItem } from "../src/lib/exercises";
import { targetOf, type PlanExercise, type UpNext } from "../src/lib/plan";
import { emptySet, type DraftSet } from "../src/lib/workout";
import { exercises } from "../src/state/exercises";
import { doneNext, workout } from "../src/state/workout";

// The "Next:" line under each exercise on Workout done (state/workout.ts `doneNext`), on a legs day aiming for 2 in reserve.
vi.mock("../src/device/restCue", () => ({ prepareRestCue: () => {}, restEndCue: () => {}, scheduleRestEnd: () => {}, cancelRestEnd: () => {} }));

const lift = (exerciseId: string): PlanExercise => ({ exerciseId, sets: 3, repMin: 5, repMax: 8, seconds: null, restSeconds: 180 });
const sets = (over: Partial<DraftSet>): DraftSet[] => [1, 2].map(() => ({ ...emptySet(), type: "working", ...over }));
const next = (exerciseId: string, done: DraftSet[], day: Partial<UpNext>) =>
  doneNext({ exerciseId, target: targetOf(lift(exerciseId), { rir: 2, usualRir: 2, ...day }) }, done);

const race = { rir: 4, race: { role: "back", title: "City Marathon" } } as Partial<UpNext>;
const rested = { rir: 4, life: { lighter: "rested", busy: false, dropped: [] } } as Partial<UpNext>;

beforeAll(() => {
  vi.stubGlobal("window", globalThis);
  exercises.items = [
    { id: "squat", name: "Squat", category: "strength", equipment: "barbell", measure: "weight_reps", mechanic: "compound" },
    { id: "pistol", name: "Pistol squat", category: "strength", equipment: "body-only", measure: "reps", mechanic: "compound" },
  ] as unknown as ExerciseItem[];
});
beforeEach(() => { workout.before = {}; });

describe("the next time after a lighter workout", () => {
  const after = (rir: number, lighter = false) => ({ after: { rir, usualRir: rir, lighter, easing: false } });
  const sick = { rir: 4, life: { lighter: "sick", busy: false, dropped: [] } } as Partial<UpNext>;
  const done = () => sets({ kg: 100, reps: 6, rir: 4 });

  it("aims at the new block's first week after a lighter week", () => {
    const next3 = doneNext({ exerciseId: "squat", target: targetOf(lift("squat"), { rir: 3, usualRir: 3 }) }, done());
    expect(next("squat", done(), { rir: 4, usualRir: 1, lighter: true, ...after(3) })).toBe(next3);
    // The week it stands in for asks for less in reserve, which reads as another next time.
    expect(next("squat", done(), { rir: 4, usualRir: 1, lighter: true, ...after(1) })).not.toBe(next3);
  });

  it("aims at the week after, not this one, when Not 100%", () => {
    expect(next("squat", done(), { ...sick, ...after(1) })).toBe(doneNext({ exerciseId: "squat", target: targetOf(lift("squat"), { rir: 1, usualRir: 1 }) }, done()));
  });

  it("stays lighter when the plan's next one is in its lighter week", () => {
    expect(next("squat", done(), { ...sick, ...after(4, true) })).toBe(next("squat", done(), { rir: 4, usualRir: 2, lighter: true, ...after(4, true) }));
    expect(next("squat", done(), { ...sick, ...after(4, true) })).toMatch(/^Next: 100 kg × /);
  });

  it("starts at the weight a stuck lift's try gave it, which the lighter workout left waiting", () => {
    workout.before = { squat: { workoutId: "w0", date: "2026-12-20", sets: sets({ kg: 100, reps: 6, rir: 3 }), start: { kg: 80, kind: "easier" } } as unknown as PreviousSets };
    expect(next("squat", done(), { ...sick, ...after(3) })).toBe("Next: 80 kg × 8");
    // Lighter again next time, it waits on.
    expect(next("squat", done(), { ...sick, ...after(4, true) })).toMatch(/^Next: 100 kg × /);
    // A usual workout has started at it already.
    expect(next("squat", sets({ kg: 80, reps: 8, rir: 2 }), {})).not.toBe("Next: 80 kg × 8");
  });
});

describe("the next time after the first workout back", () => {
  it.each([["a race", race], ["resting", rested]])("is a usual one again after %s", (_name, day) => {
    expect(next("squat", sets({ kg: 100, reps: 6 }), day)).toBe("Next: 100 kg × 7");
    expect(next("squat", sets({ kg: 100, reps: 6 }), day)).toBe(next("squat", sets({ kg: 100, reps: 6 }), {}));
    expect(next("pistol", sets({ reps: 6 }), day)).toBe("Next: 7 reps");
  });

  it("closes part of a break's gap when it went well", () => {
    const back = { lastBefore: "2026-11-23", back: "2026-12-16", days: 23, share: 0.9, workoutId: "w0", date: "2026-11-23", sets: sets({ kg: 100, reps: 8, rir: 2 }), off: false };
    workout.before = { squat: { workoutId: "w0", date: "2026-11-23", sets: sets({ kg: 100, reps: 8, rir: 2 }), back } as unknown as PreviousSets };
    expect(next("squat", sets({ kg: 90, reps: 8, rir: 4 }), race)).toMatch(/^Next: 95 kg × /);
  });
});
