import { beforeAll, describe, expect, it, vi } from "vitest";

// An exercise added to a past workout opened to edit gets a key of its own (#432), on the real store.
vi.mock("../src/device/restCue", () => ({ prepareRestCue: () => {}, restEndCue: () => {}, scheduleRestEnd: () => {}, cancelRestEnd: () => {} }));
vi.mock("../src/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/api")>()),
  getPreviousSets: async () => ({}),
  getWorkout: async (id: string) => ({
    id, date: "2026-12-18", name: "Pull", startedAt: null, endedAt: null, status: "done",
    sets: [
      { block: 1, exerciseId: "bench", type: "working", kg: 80, reps: 5, rir: null, seconds: null, metres: null, doneAt: "2026-12-18T18:00:00Z" },
      { block: 2, exerciseId: "row", type: "working", kg: 60, reps: 8, rir: null, seconds: null, metres: null, doneAt: "2026-12-18T18:05:00Z" },
    ],
  }),
}));

import { addExercise, discardWorkout, openPast, setValue, workout } from "../src/state/workout";

beforeAll(() => {
  vi.stubGlobal("window", globalThis);
});

describe("Adding an exercise to a past workout", () => {
  it("gives it a key of its own, so its numbers stay on it", async () => {
    discardWorkout();
    expect(await openPast("w1")).toBe(true);
    const key = await addExercise("squat");
    const exercises = () => workout.past!.draft.exercises;
    expect(new Set(exercises().map((each) => each.key)).size).toBe(3);
    setValue(key, 0, "kg", 50);
    expect(exercises().find((each) => each.exerciseId === "squat")!.sets[0].kg).toBe(50);
    expect(exercises().find((each) => each.exerciseId === "bench")!.sets[0].kg).toBe(80);
  });
});
