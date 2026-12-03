import { describe, expect, it } from "vitest";
import cases from "../../shared/training-numbers.cases.json";
import { compareWithLast, type CompareSet } from "../src/lib/compareLast";
import type { ExerciseMeasure } from "../src/lib/exercises";
import { estimate, newRecords, recordsOf, topRecord, type RecordSet, type ScoredSet } from "../src/lib/records";
import { NUMBERS, weekStart, type TrainingNumbers } from "../src/lib/trainingNumbers";

// The worked examples in shared/training-numbers.cases.json, which the API's WorkoutNumbersTests checks too.

const sets = (rows: readonly unknown[]) => rows as RecordSet[];

describe("the shared cases", () => {
  it("estimate a max with its range", () => {
    for (const row of cases.estimates) expect(estimate(row.set as ScoredSet)).toEqual(row.expect);
  });

  it("start weeks", () => {
    for (const row of cases.weekStarts) expect(weekStart(row.day)).toBe(row.expect);
  });

  it("find each exercise's records", () => {
    for (const row of cases.records) {
      const found = recordsOf(sets(row.sets), row.measure as ExerciseMeasure);
      expect(found.records.map(({ kind, value, workoutId }) => ({ kind, value, workoutId })), row.name).toEqual(row.expect.records);
      expect(found.repRecords.map(({ reps, kg, workoutId }) => ({ reps, kg, workoutId })), row.name).toEqual(row.expect.repRecords);
    }
  });
});

describe("settings, not rules", () => {
  it("a week can start on Sunday", () => {
    expect(weekStart("2026-12-03", { ...NUMBERS, weekStartsOn: 6 })).toBe("2026-11-29");
  });

  it("a lower rep limit and rough line change the estimate", () => {
    const strict: TrainingNumbers = { ...NUMBERS, estimatedMax: { ...NUMBERS.estimatedMax, maxReps: 10, roughAbove: 5 } };
    expect(estimate({ type: "working", kg: 65, reps: 12, rir: 1 }, strict)).toBeNull();
    expect(estimate({ type: "working", kg: 100, reps: 5, rir: 2 }, strict)?.rough).toBe(true);
  });
});

// Bench press from the shared cases: four workouts, the last one on 3 December.
const bench = sets(cases.records[0].sets);
const lastId = bench[bench.length - 1].workoutId;
const before = recordsOf(bench.filter((set) => set.workoutId !== lastId), "weight_reps");
const last = bench.filter((set) => set.workoutId === lastId);

describe("new records", () => {
  it("lists every record a workout sets, in the announce order, and announces the first", () => {
    const found = newRecords(last, before, "weight_reps");
    // Heaviest is a tie (65 kg on 26 Nov), so it isn't one.
    expect(found.map((record) => record.kind)).toEqual(["estimatedMax", "repRecord", "bestSet", "bestSession"]);
    expect(found[0]).toEqual({ kind: "estimatedMax", value: 93.17, was: 91.67 });
    // 65 × 12 beats 62.5 kg, the best for 12 reps before.
    expect(found[1]).toEqual({ kind: "repRecord", value: 65, was: 62.5, reps: 12 });
    expect(topRecord(found)?.kind).toBe("estimatedMax");
  });

  it("follows the announce order it's given", () => {
    const volumeFirst: TrainingNumbers = { ...NUMBERS, announce: ["bestSession", ...NUMBERS.announce.filter((kind) => kind !== "bestSession")] };
    expect(topRecord(newRecords(last, before, "weight_reps", volumeFirst))?.kind).toBe("bestSession");
  });

  it("isn't one the first time, nor for a kind never held", () => {
    expect(newRecords(last, null, "weight_reps")).toEqual([]);
    const noWeight = { records: [], repRecords: [] };
    expect(newRecords(last, noWeight, "weight_reps")).toEqual([]);
  });

  it("counts a faster pace as better", () => {
    const run = (workoutId: string, seconds: number, metres: number): RecordSet => ({ workoutId, date: "2026-11-21", type: "working", done: true, kg: null, reps: null, rir: null, seconds, metres });
    const held = recordsOf([run("a", 1650, 5000)], "distance_time");
    const found = newRecords([run("b", 1500, 5000)], held, "distance_time");
    expect(found).toEqual([{ kind: "bestPace", value: 300, was: 330 }]);
  });
});

const lift = (kg: number, reps: number, rir: number | null = 1, type: ScoredSet["type"] = "working"): CompareSet => ({ type, kg, reps, rir, done: true, seconds: null, metres: null });

describe("compared with last time", () => {
  it("goes by the best set's estimated max, so more weight for fewer reps can be the same", () => {
    // 26 Nov against 19 Nov: 2.5 kg more, 6 reps fewer, est. max 91 against 91.67 (−0.7%, inside ±1%).
    const heavier = compareWithLast([lift(65, 10, 2), lift(65, 9), lift(65, 8)], [lift(62.5, 12, 2), lift(62.5, 11), lift(62.5, 10)], "weight_reps");
    expect(heavier).toMatchObject({ verdict: "same", by: "estimatedMax", kg: 2.5, reps: -6, sets: 0, estimatedMax: -0.0073 });

    // 3 Dec against 26 Nov: the same weight, 6 reps more.
    const more = compareWithLast([lift(65, 12), lift(65, 11), lift(65, 10, 0)], [lift(65, 10, 2), lift(65, 9), lift(65, 8)], "weight_reps");
    expect(more).toMatchObject({ verdict: "up", by: "estimatedMax", kg: 0, reps: 6 });
  });

  it("leaves out warm-ups and sets not ticked off, and is null without a set either time", () => {
    const now = [lift(40, 10, null, "warmup"), lift(60, 10), { ...lift(100, 1), done: false }];
    expect(compareWithLast(now, [lift(60, 10)], "weight_reps")).toMatchObject({ verdict: "same", kg: 0, reps: 0, sets: 0 });
    expect(compareWithLast([], [lift(60, 10)], "weight_reps")).toBeNull();
  });

  it("goes by reps, time, or distance then pace, for what the exercise measures", () => {
    const reps = (count: number): CompareSet => ({ type: "working", kg: null, reps: count, rir: null, done: true, seconds: null, metres: null });
    expect(compareWithLast([reps(8), reps(8)], [reps(8), reps(7)], "reps")).toMatchObject({ verdict: "up", by: "reps", reps: 1 });

    const hold = (seconds: number): CompareSet => ({ type: "working", kg: null, reps: null, rir: null, done: true, seconds, metres: null });
    expect(compareWithLast([hold(60)], [hold(75)], "time")).toMatchObject({ verdict: "down", by: "seconds", seconds: -15 });

    const run = (seconds: number, metres: number): CompareSet => ({ type: "working", kg: null, reps: null, rir: null, done: true, seconds, metres });
    // About the same distance (5,020 m against 5,000), faster: up on pace.
    expect(compareWithLast([run(1550, 5020)], [run(1650, 5000)], "distance_time")).toMatchObject({ verdict: "up", by: "pace", metres: 20 });
    // Further, slower: up on distance.
    expect(compareWithLast([run(2400, 7000)], [run(1650, 5000)], "distance_time")).toMatchObject({ verdict: "up", by: "metres" });
  });

  it("calls a change inside the setting's share the same", () => {
    const wide: TrainingNumbers = { ...NUMBERS, sameWithin: 0.05 };
    expect(compareWithLast([lift(65, 12)], [lift(65, 10)], "weight_reps", wide)?.verdict).toBe("same");
    expect(compareWithLast([lift(65, 12)], [lift(65, 10)], "weight_reps")?.verdict).toBe("up");
  });
});
