import { beforeEach, describe, expect, it, vi } from "vitest";

// An exercise added to a workout gets a key no exercise there has had (#432), on the real store. Each test loads the
// store afresh, so its key count starts at 0, as it does when the app opens.
vi.mock("../src/device/restCue", () => ({ prepareRestCue: () => {}, restEndCue: () => {}, scheduleRestEnd: () => {}, cancelRestEnd: () => {} }));

const sets = {
  w1: [
    { block: 1, exerciseId: "bench", type: "working", kg: 80, reps: 5, rir: null, seconds: null, metres: null, doneAt: "2026-12-18T18:00:00Z" },
    { block: 2, exerciseId: "row", type: "working", kg: 60, reps: 8, rir: null, seconds: null, metres: null, doneAt: "2026-12-18T18:05:00Z" },
  ],
  w2: [
    { block: 1, exerciseId: "dip", type: "working", kg: 0, reps: 10, rir: null, seconds: null, metres: null, doneAt: "2026-12-18T18:10:00Z" },
  ],
};
/** Lets a test hold an exercise's "last time" on its way, to open a past workout meanwhile. */
const gate: { wait: Promise<void> | null } = { wait: null };
vi.mock("../src/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/api")>()),
  getPreviousSets: async () => {
    if (gate.wait) await gate.wait;
    return {};
  },
  getWorkout: async (id: "w1" | "w2") => ({ id, date: "2026-12-18", name: "Pull", startedAt: null, endedAt: null, status: "done", sets: sets[id] }),
}));

const kept = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
  removeItem: (key: string) => void kept.delete(key),
});

const todo = (kg: number) => ({ type: "working", kg, reps: 5, rir: null, seconds: null, metres: null, doneAt: null });
/** A workout in progress, kept on the phone when the app closed: keys e1 to e3. */
function liveOnThePhone() {
  kept.set("gymbro-workout:a", JSON.stringify({
    id: "live", date: "2026-12-21", startedAt: null, endedAt: null, name: null, restEndsAt: null, restFor: 0,
    exercises: [
      { key: "e1", exerciseId: "squat", sets: [todo(100)] },
      { key: "e2", exerciseId: "press", sets: [todo(50)] },
      { key: "e3", exerciseId: "deadlift", sets: [todo(140)] },
    ],
  }));
}

async function openApp() {
  vi.resetModules();
  // The store is loaded with no window, as the other store tests load it, and given one after.
  delete (globalThis as { window?: unknown }).window;
  const store = await import("../src/state/workout");
  vi.stubGlobal("window", globalThis);
  store.useWorkoutAccount("a");
  return store;
}

beforeEach(() => {
  kept.clear();
  gate.wait = null;
});

describe("An exercise added to a workout", () => {
  it("in a past one gets a key of its own, so its numbers stay on it", async () => {
    const { addExercise, openPast, setValue, workout } = await openApp();
    expect(await openPast("w1")).toBe(true);
    const key = await addExercise("squat");
    const exercises = () => workout.past!.draft.exercises;
    expect(new Set(exercises().map((each) => each.key)).size).toBe(3);
    setValue(key, 0, "kg", 50);
    expect(exercises().find((each) => each.exerciseId === "squat")!.sets[0].kg).toBe(50);
    expect(exercises().find((each) => each.exerciseId === "bench")!.sets[0].kg).toBe(80);
  });

  it("never gets the key of one just taken out, whose Undo may still bring it back", async () => {
    liveOnThePhone();
    const live = await openApp();
    live.removeExercise("e3");
    expect(await live.addExercise("curl")).not.toBe("e3");

    const past = await openApp();
    await past.openPast("w1");
    past.removeExercise("e2");
    expect(await past.addExercise("curl")).not.toBe("e2");
  });

  it("to the live workout keeps its own key when a past one opens while it's on its way", async () => {
    liveOnThePhone();
    const { addExercise, openPast, workout } = await openApp();
    let arrive!: () => void;
    gate.wait = new Promise((resolve) => (arrive = resolve));
    const adding = addExercise("curl");
    gate.wait = null;
    await openPast("w2");
    arrive();
    await adding;
    const keys = workout.active!.exercises.map((each) => each.key);
    expect(new Set(keys).size, keys.join()).toBe(4);
  });
});
