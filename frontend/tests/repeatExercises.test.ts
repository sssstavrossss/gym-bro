import { describe, expect, it } from "vitest";
import { repeatExercises } from "../src/lib/workout";

const keys = () => { let n = 0; return () => `k${++n}`; };
const sets = (...types: string[]) => types.map((type) => ({ type }));

describe("repeatExercises", () => {
  it("copies the order and each set's kind, empty and not ticked off", () => {
    const copy = repeatExercises([
      { exerciseId: "bench", sets: sets("warmup", "working", "working", "drop") },
      { exerciseId: "plank", sets: sets("working") },
    ], keys(), () => 3);
    expect(copy.map((exercise) => exercise.exerciseId)).toEqual(["bench", "plank"]);
    expect(copy[0].sets.map((set) => set.type)).toEqual(["warmup", "working", "working", "drop"]);
    expect(copy[0].sets.every((set) => set.kg == null && set.reps == null && set.doneAt == null)).toBe(true);
    expect(copy.map((exercise) => exercise.key)).toEqual(["k1", "k2"]);
  });

  it("keeps supersets joined and a block on the clock, not started and without its score", () => {
    const copy = repeatExercises([
      { exerciseId: "row", sets: sets("working"), timed: { format: "amrap", minutes: 12, every: 1 } },
      { exerciseId: "pullups", sets: sets("working"), superset: true },
      { exerciseId: "curl", sets: sets("working") },
    ], keys(), () => 3);
    expect(copy[0].timed).toEqual({ format: "amrap", minutes: 12, every: 1, startedAt: null, endedAt: null, reps: null, seconds: null });
    expect(copy[1].superset).toBe(true);
    expect(copy[1].timed).toBeUndefined();
    expect(copy[2].superset).toBeUndefined();
  });

  it("gives an exercise known only by its id as many sets as asked for", () => {
    const copy = repeatExercises([{ exerciseId: "squat" }, { exerciseId: "run" }], keys(), (id) => (id === "run" ? 1 : 2));
    expect(copy.map((exercise) => exercise.sets.length)).toEqual([2, 1]);
    expect(copy[0].sets[0].type).toBe("working");
  });

  it("leaves out an exercise it doesn't know; the next one joined to it starts the run, clock and all", () => {
    const copy = repeatExercises([
      { exerciseId: "gone", sets: sets("working"), timed: { format: "emom", minutes: 10, every: 2 } },
      { exerciseId: "row", sets: sets("working"), superset: true },
      { exerciseId: "pullups", sets: sets("working"), superset: true },
    ], keys(), () => 3, (id) => id !== "gone");
    expect(copy.map((exercise) => exercise.exerciseId)).toEqual(["row", "pullups"]);
    expect(copy[0].superset).toBeUndefined();
    expect(copy[0].timed?.format).toBe("emom");
    expect(copy[1].superset).toBe(true);
  });

  it("doesn't copy a plan's target, a part or a rest", () => {
    const [copy] = repeatExercises([{ exerciseId: "bench", sets: sets("working"), ...({ target: { repMin: 8 }, part: "warmup", rest: 90 } as object) }], keys(), () => 3);
    expect(copy).toEqual({ key: "k1", exerciseId: "bench", sets: [{ type: "working", kg: null, reps: null, rir: null, seconds: null, metres: null, doneAt: null }] });
  });

  it("copies a drop set with nothing to drop from as a working set (#452)", () => {
    const copy = repeatExercises([
      { exerciseId: "bench", sets: sets("drop", "drop", "warmup", "drop") },
      { exerciseId: "row", sets: sets("warmup", "working", "drop", "drop") },
    ], keys(), () => 3);
    expect(copy.map((exercise) => exercise.sets.map((set) => set.type))).toEqual([
      ["working", "drop", "warmup", "working"],
      ["warmup", "working", "drop", "drop"],
    ]);
  });
});
