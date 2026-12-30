import { describe, expect, it } from "vitest";
import type { ExerciseDay, ExerciseDaySet, WorkoutSummary } from "../src/api";
import { recordsOf, type RecordSet } from "../src/lib/records";
import type { DraftSet } from "../src/lib/workout";
import {
  againstLine, beforeFromDays, beforeFromPrevious, doneRow, lastSameDay, muscleRows, nextLine, proteinLine, recordCard, recordGain, recordValue,
  runLine, tilesOf, verdictTag, weekLine, type DoneInput,
} from "../src/lib/workoutDone";

const AT = "2026-12-03T18:00:00Z";
const lift = (kg: number | null, reps: number, type: DraftSet["type"] = "working", rir: number | null = 1): DraftSet => ({ type, kg, reps, rir, seconds: null, metres: null, doneAt: AT });
const run = (metres: number, seconds: number): DraftSet => ({ type: "working", kg: null, reps: null, rir: null, seconds, metres, doneAt: AT });
const compare = (sets: DraftSet[]) => sets.map((set) => ({ ...set, done: true }));
const records = (sets: DraftSet[]) => recordsOf(sets.map((set): RecordSet => ({ ...set, done: true, workoutId: "last", date: "2026-11-26" })), "weight_reps");

function input(name: string, sets: DraftSet[], last: DraftSet[] | null | undefined, measure: DoneInput["measure"] = "weight_reps"): DoneInput {
  return {
    key: name, exerciseId: name.toLowerCase().replace(/ /g, "-"), name, measure, sets,
    last: last == null ? last : compare(last),
    before: last == null ? last : measure === "weight_reps" ? records(last) : null,
    next: "",
  };
}

function row(id: string, date: string, extra: Partial<WorkoutSummary> = {}): WorkoutSummary {
  return {
    id, kind: "strength", date, name: "Push A", status: "done", startedAt: `${date}T17:00:00Z`, endedAt: `${date}T17:56:00Z`,
    planWorkoutId: "p", sequencePosition: 0, updatedAt: date, exercises: [], sets: 15, volumeKg: 4890, ...extra,
  };
}

describe("workout done: the tiles", () => {
  it("says each tile's change against last time, and nothing with nothing to compare", () => {
    const now = { minutes: 52, sets: 16, volumeKg: 5240, metres: 0 };
    expect(tilesOf(now, { minutes: 56, sets: 15, volumeKg: 4890, metres: 0 })).toEqual([
      { key: "time", label: "Time", value: "52 min", change: "−4 min", up: false },
      { key: "sets", label: "Sets", value: "16", change: "+1", up: true },
      { key: "volume", label: "Volume", value: "5,240 kg", change: "+350 kg", up: true },
    ]);
    expect(tilesOf(now, null).map((tile) => tile.change)).toEqual(["", "", ""]);
    // Without both times last time, the time can't be compared.
    expect(tilesOf(now, { minutes: null, sets: 16, volumeKg: 5240, metres: 0 }).map((tile) => tile.change)).toEqual(["–", "Same", "Same"]);
  });

  it("shows a run's distance where a lift shows volume, and both when the workout has both", () => {
    const runs = tilesOf({ minutes: 27, sets: 1, volumeKg: 0, metres: 5200 }, { minutes: 28, sets: 1, volumeKg: 0, metres: 5000 });
    expect(runs.map((tile) => [tile.key, tile.value, tile.change])).toEqual([["time", "27 min", "−1 min"], ["sets", "1", "Same"], ["distance", "5.2 km", "+200 m"]]);
    expect(tilesOf({ minutes: 75, sets: 6, volumeKg: 1000, metres: 2000 }, null).map((tile) => tile.key)).toEqual(["time", "sets", "volume", "distance"]);
    expect(tilesOf({ minutes: 75, sets: 6, volumeKg: 1000, metres: 0 }, null)[0].value).toBe("1 h 15 min");
  });

  it("compares with the last time of the same plan day before this workout, never a skipped one", () => {
    const rows = [
      row("now", "2026-12-03"),
      row("other", "2026-12-01", { planWorkoutId: "q", name: "Legs A" }),
      row("skipped", "2026-11-29", { status: "skipped" }),
      row("last", "2026-11-26"),
      row("older", "2026-11-19"),
    ];
    const found = lastSameDay(rows, { id: "now", date: "2026-12-03", startedAt: "2026-12-03T17:00:00Z", planWorkoutId: "p" });
    expect(found?.id).toBe("last");
    expect(againstLine(found!)).toBe("Against Push A on 26 Nov");
    // A free workout has no plan day to compare with, and a first plan day none before it.
    expect(lastSameDay(rows, { id: "now", date: "2026-12-03", startedAt: null, planWorkoutId: null })).toBeNull();
    expect(lastSameDay(rows, { id: "older", date: "2026-11-19", startedAt: "2026-11-19T17:00:00Z", planWorkoutId: "p" })).toBeNull();
    // Twice on a day: the earlier start.
    const twice = [row("late", "2026-12-03", { startedAt: "2026-12-03T19:00:00Z" }), row("early", "2026-12-03", { startedAt: "2026-12-03T08:00:00Z" })];
    expect(lastSameDay(twice, { id: "late", date: "2026-12-03", startedAt: "2026-12-03T19:00:00Z", planWorkoutId: "p" })?.id).toBe("early");
  });
});

describe("workout done: each exercise against its own last time", () => {
  const bench = input("Barbell Bench Press", [lift(65, 12), lift(65, 11), lift(65, 10)], [lift(65, 10), lift(65, 10), lift(65, 10)]);
  const incline = input("Incline Dumbbell Press", [lift(26, 10), lift(26, 10)], [lift(24, 10), lift(24, 10)]);

  it("tags what changed the way it went: the weight when it moved, else the reps", () => {
    expect(doneRow(bench).tag).toEqual({ text: "+3 reps", tone: "up" });
    expect(doneRow(incline).tag).toEqual({ text: "+2 kg", tone: "up" });
    expect(doneRow(input("Press", [lift(40, 8), lift(40, 8)], [lift(40, 8), lift(40, 8)])).tag).toEqual({ text: "Same", tone: "same" });
    expect(doneRow(input("Dips", [lift(null, 10), lift(null, 9), lift(null, 9)], [lift(null, 10), lift(null, 10), lift(null, 10)], "reps")).tag).toEqual({ text: "−2 reps", tone: "down" });
    expect(doneRow(input("Run", [run(5000, 1440)], [run(5000, 1500)], "distance_time")).tag).toEqual({ text: "Faster", tone: "up" });
    expect(doneRow(input("Lunges", [lift(16, 10)], null)).tag).toEqual({ text: "First time", tone: "first" });
    // Last time not known (offline with nothing kept): no tag rather than a wrong one.
    expect(doneRow(input("Lunges", [lift(16, 10)], undefined)).tag).toBeNull();
    expect(verdictTag(null, false)).toBeNull();
  });

  it("names the records it set, in the announce order, and the line of its sets", () => {
    const done = doneRow(bench);
    expect(done.records.map((record) => record.kind)).toEqual(["estimatedMax", "bestSet", "bestSession"]);
    expect(done.record).toBe("Est. max");
    expect(done.line).toBe("65 kg × 12, 11, 10");
    // The first time sets a baseline, not a record.
    expect(doneRow(input("Lunges", [lift(16, 10)], null)).records).toEqual([]);
  });

  it("announces one record across the workout, the first exercise on a tie, and names the others", () => {
    const rows = [doneRow(input("Press", [lift(40, 8)], [lift(40, 8)])), doneRow(bench), doneRow(incline)];
    expect(recordCard(rows)).toEqual({
      exerciseId: "barbell-bench-press", title: "New est. max · Barbell Bench Press", value: "93 kg", gain: "up 4 kg",
      also: ["Est. max · Incline Dumbbell Press 35.5 kg"],
    });
    expect(recordCard([rows[0]])).toBeNull();
  });

  it("says a record's value and gain in its units", () => {
    expect(recordValue({ kind: "repRecord", value: 26, was: 24, reps: 10 })).toBe("26 kg × 10");
    expect(recordGain({ kind: "repRecord", value: 26, was: 24, reps: 10 })).toBe("up 2 kg");
    expect(recordGain({ kind: "bestPace", value: 312, was: 320 })).toBe("0:08 faster");
    expect(recordGain({ kind: "mostReps", value: 12, was: 10 })).toBe("up 2 reps");
    // An estimate that rounds to the same half kilo isn't "up 0 kg".
    expect(recordGain({ kind: "estimatedMax", value: 82.67, was: 82.5 })).toBe("");
  });

  it("says next time's aim from the suggestion", () => {
    expect(nextLine({ kind: "up", kg: 67.5, change: 2.5, reps: [10, 10, 10], more: false, lastKg: 65 }, null)).toBe("Next: 67.5 kg × 10");
    expect(nextLine({ kind: "hold", kg: 65, change: 0, reps: [10, 9], more: true, lastKg: 65 }, null)).toBe("Next: 65 kg × 10, 9");
    expect(nextLine(null, { kind: "more", reps: [9, 9], last: [8, 8], top: 15 })).toBe("Next: 9 reps");
    expect(nextLine(null, { kind: "more", seconds: [35, 35], last: [30, 30], top: 90 })).toBe("Next: 35 s");
    expect(nextLine(null, { kind: "top", reps: [15, 15], last: [15, 15], top: 15 })).toBe("Next: a harder version");
    expect(nextLine(null, null)).toBe("");
  });
});

describe("workout done: last time, from what the phone has", () => {
  it("takes last time from previous, kept at the finish", () => {
    expect(beforeFromPrevious(undefined)).toEqual({ last: undefined, before: undefined });
    expect(beforeFromPrevious(null)).toEqual({ last: null, before: null });
    const kept = beforeFromPrevious({
      workoutId: "w", date: "2026-11-26", records: { records: [], repRecords: [] },
      sets: [{ exerciseId: "bench", block: 0, type: "working", kg: 60, reps: 10, rir: 1, seconds: null, metres: null, calories: null, doneAt: null }],
    });
    expect(kept.last?.[0]).toMatchObject({ kg: 60, done: false });
    expect(kept.before).toEqual({ records: [], repRecords: [] });
  });

  it("takes a saved workout's from the exercise's days: the day before it, and the records before it", () => {
    const set = (kg: number, reps: number): ExerciseDaySet => ({ type: "working", kg, reps, rir: 1, seconds: null, metres: null });
    const day = (workoutId: string, date: string, done: ExerciseDaySet[]) => ({ workoutId, date, done } as unknown as ExerciseDay);
    const days = [day("a", "2026-11-19", [set(60, 8), set(60, 8)]), day("b", "2026-11-26", [set(65, 5)]), day("c", "2026-12-01", [set(62.5, 10)])];
    const b = beforeFromDays(days, "b", "weight_reps")!;
    expect(b.last).toEqual([{ ...set(60, 8), done: true }, { ...set(60, 8), done: true }]);
    expect(b.before?.records.find((record) => record.kind === "heaviest")?.value).toBe(60);
    expect(beforeFromDays(days, "a", "weight_reps")).toEqual({ last: null, before: { records: [], repRecords: [] } });
    expect(beforeFromDays(days, "z", "weight_reps")).toBeUndefined();
  });
});

describe("workout done: the week", () => {
  it("says the week and the run, on a plan and without one", () => {
    const plan = { kind: "plan" as const, weeks: 3, thisWeekDone: 3, thisWeekNeeded: 4 };
    expect(weekLine(plan)).toBe("3 of 4 this week");
    expect(runLine(plan)).toBe("3 weeks on plan");
    expect(weekLine({ kind: "free", weeks: 5, thisWeekDone: 2, thisWeekNeeded: 2 })).toBe("2 workouts this week");
    expect(runLine({ kind: "free", weeks: 5, thisWeekDone: 2, thisWeekNeeded: 2 })).toBe("5 active weeks");
    expect(weekLine({ kind: "free", weeks: 1, thisWeekDone: 1, thisWeekNeeded: 2 })).toBe("1 workout this week");
    expect(runLine({ kind: "free", weeks: 1, thisWeekDone: 1, thisWeekNeeded: 2 })).toBe("1 active week");
    expect(runLine({ kind: "plan", weeks: 0, thisWeekDone: 1, thisWeekNeeded: 4 })).toBe("");
  });

  it("lists the workout's main muscles, most sets first and three at most, with the week's sets against the target", () => {
    const ex = (muscle: string, sets: DraftSet[]) => ({ primaryMuscles: [muscle], sets });
    const rows = muscleRows([
      ex("chest", [lift(65, 10), lift(65, 10), lift(65, 10)]),
      ex("shoulders", [lift(40, 8), lift(40, 8), lift(40, 8)]),
      ex("chest", [lift(20, 10, "warmup"), lift(26, 10), lift(26, 10)]),
      ex("triceps", [lift(null, 10), lift(null, 10), lift(null, 10)]),
      ex("biceps", [lift(12, 10)]),
    ], { target: { low: 10, high: 14 }, muscles: [{ muscle: "chest", sets: 12 }, { muscle: "shoulders", sets: 8 }, { muscle: "triceps", sets: 15.5 }] });
    expect(rows).toEqual([
      { muscle: "chest", line: "12 of 10–14 sets", pct: 1, hit: true, over: false },
      { muscle: "shoulders", line: "8 of 10–14 sets", pct: 0.8, hit: false, over: false },
      { muscle: "triceps", line: "15.5 of 10–14 sets", pct: 1, hit: false, over: true },
    ]);
  });

  it("says today's protein against the target", () => {
    expect(proteinLine(95.4, 160)).toBe("Protein 95 of 160 g today");
    expect(proteinLine(40, null)).toBe("Protein 40 g today");
  });
});
