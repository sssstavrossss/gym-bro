import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The Undo on a ghost's, a tool's or a move's toast (state/workout.ts `undoTo`), on the real store.
vi.mock("../src/device/restCue", () => ({ prepareRestCue: () => {}, restEndCue: () => {}, scheduleRestEnd: () => {}, cancelRestEnd: () => {} }));

import { discardWorkout, removeSet, startWorkout, toggleDone, undoTo, workout } from "../src/state/workout";
import { ui } from "../src/ui";
import { emptySet, type DraftExercise, type DraftSet } from "../src/lib/workout";

const T0 = Date.parse("2026-12-20T18:00:00Z");
const at = (seconds: number) => new Date(T0 + seconds * 1000);
const todo = (): DraftSet => ({ ...emptySet(), kg: 100, reps: 5 });
const lift = (key: string, sets: number): DraftExercise => ({ key, exerciseId: key, sets: Array.from({ length: sets }, todo), rest: 120 });
const active = () => workout.active!;
const sets = (key: string) => active().exercises.find((each) => each.key === key)!.sets;
const copy = () => JSON.parse(JSON.stringify(active().exercises)) as DraftExercise[];

beforeAll(() => {
  vi.stubGlobal("window", globalThis);
});

beforeEach(() => {
  discardWorkout();
  startWorkout(at(0));
  active().exercises = [lift("squat", 3), lift("row", 2)];
  toggleDone("squat", 0, at(0));
});

describe("Undo after a change to the workout", () => {
  it("brings the change back and keeps a set ticked off since", () => {
    const before = copy();
    removeSet("row", 1);
    const undo = undoTo(before);
    toggleDone("squat", 1, at(3));
    undo.run();
    expect(sets("row")).toHaveLength(2);
    expect(sets("squat").map((each) => !!each.doneAt)).toEqual([true, true, false]);
  });

  it("changes nothing, and says so, when sets were added or removed since", () => {
    const before = copy();
    removeSet("row", 1);
    const undo = undoTo(before);
    removeSet("squat", 2);
    undo.run();
    expect([sets("squat").length, sets("row").length]).toEqual([2, 1]);
    expect(ui.toasts.at(-1)).toMatchObject({ text: "Not undone: the workout has changed since.", error: true });
  });
});
