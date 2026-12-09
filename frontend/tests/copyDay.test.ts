import { describe, expect, it } from "vitest";
import { copiedLine, copiedName, COPY_DAY, dayLine, doneDays, planDays, shortExercise } from "../src/lib/copyDay";

const row = (id: string, name: string | null, date: string, exercises: string[], status = "done") => ({ id, name, date, status, exercises });
const label = (date: string) => `day ${date}`;

describe("Copy a day", () => {
  it("lists workouts done newest first, one per name, without skipped or empty ones", () => {
    const rows = [
      row("w5", "Push day", "2026-12-05", ["bench", "press", "bench"]),
      row("w4", "Legs", "2026-12-02", ["squat"]),
      row("w3", "push day", "2026-11-29", ["bench"]),
      row("w2", null, "2026-11-28", ["row"]),
      row("w1", "Pull", "2026-11-27", ["row"], "skipped"),
      row("w0", "Empty", "2026-11-26", []),
    ];
    expect(doneDays(rows, label)).toEqual([
      { id: "w5", kind: "done", name: "Push day", when: "day 2026-12-05", exercises: ["bench", "press"] },
      { id: "w4", kind: "done", name: "Legs", when: "day 2026-12-02", exercises: ["squat"] },
      { id: "w2", kind: "done", name: "Workout", when: "day 2026-11-28", exercises: ["row"], unnamed: true },
    ]);
  });

  it("lists a workout with no name as Workout, one per set of exercises, and names it by its day in the toast", () => {
    const rows = [
      row("q3", null, "2026-12-08", ["bench", "row"]),
      row("q2", "  ", "2026-12-06", ["row", "bench"]),
      row("q1", null, "2026-12-04", ["squat"]),
    ];
    const days = doneDays(rows, label);
    expect(days.map((each) => [each.id, each.name])).toEqual([["q3", "Workout"], ["q1", "Workout"]]);
    expect(copiedName(days[0])).toBe("day 2026-12-08's workout");
    expect(copiedName({ id: "p", kind: "done", name: "Push day", when: "Fri 5 Dec", exercises: [] })).toBe("Push day");
  });

  it("stops at the card's days and More days…", () => {
    const rows = Array.from({ length: 30 }, (_, i) => row(`w${i}`, `Day ${i}`, "2026-12-01", ["bench"]));
    expect(doneDays(rows, label)).toHaveLength(COPY_DAY.shown + COPY_DAY.more);
    expect(doneDays(rows, label, 2).map((each) => each.id)).toEqual(["w0", "w1"]);
  });

  it("lists the plan's days from the next one, marked Up next, and leaves out empty ones", () => {
    const workouts = [
      { id: "a", name: "Upper A", exercises: [{ exerciseId: "bench" }] },
      { id: "b", name: "Lower A", exercises: [{ exerciseId: "squat" }, { exerciseId: "squat" }] },
      { id: "c", name: "Own", exercises: [] },
    ];
    expect(planDays(workouts, "b")).toEqual([
      { id: "b", kind: "plan", name: "Lower A", when: "Up next", exercises: ["squat"] },
      { id: "a", kind: "plan", name: "Upper A", when: "", exercises: ["bench"] },
    ]);
    expect(planDays(workouts, null).map((each) => each.id)).toEqual(["a", "b"]);
  });

  it("shortens names for a day's line", () => {
    expect(shortExercise("Barbell Bench Press - Medium Grip")).toBe("Barbell Bench Press");
    expect(shortExercise("Dumbbell Bench Press")).toBe("DB Bench Press");
    expect(shortExercise("Incline Dumbbell Flyes")).toBe("Incline DB Flyes");
    const names: Record<string, string> = { a: "Barbell Squat", b: "Dumbbell Lunges - Walking" };
    expect(dayLine(["a", "b"], (id) => names[id])).toBe("Barbell Squat, DB Lunges");
  });

  it("says what was copied, and what was in already", () => {
    expect(copiedLine("Push day", 5, 0)).toBe("Copied Push day · 5 exercises");
    expect(copiedLine("Push day", 1, 2)).toBe("Copied Push day · 1 exercise (2 already in)");
    expect(copiedLine("Push day", 0, 3)).toBe("Push day's exercises are in the workout already");
  });
});
