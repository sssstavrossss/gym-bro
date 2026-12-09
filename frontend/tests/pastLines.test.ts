import { describe, expect, it } from "vitest";
import { emptySet, pastLines, pastMinutes, type DraftExercise } from "../src/lib/workout";

const exercise = (done: boolean[]): DraftExercise => ({
  key: "k", exerciseId: "barbell-squat", sets: done.map((tick) => ({ ...emptySet("working"), doneAt: tick ? "2026-12-08T18:10:00.000Z" : null })),
} as DraftExercise);

describe("a workout logged afterwards", () => {
  it("says what to do while empty", () => {
    expect(pastLines({ exercises: [] })).toEqual({ status: "Done before · tick the sets you did", foot: "Add what you did, or copy a day", save: "Save to History" });
  });
  it("says only ticked sets are saved before any is ticked", () => {
    const lines = pastLines({ exercises: [exercise([false, false])] });
    expect(lines.status).toBe("Done before · 0 of 2 sets ticked");
    expect(lines.foot).toBe("Tick each set you did. Only ticked sets are saved.");
    expect(lines.save).toBe("Save to History");
  });
  it("counts what Save keeps and what's left out", () => {
    expect(pastLines({ exercises: [exercise([true, true, false])] })).toEqual({ status: "Done before · 2 of 3 sets ticked", foot: "1 not ticked is left out", save: "Save 2 sets to History" });
    expect(pastLines({ exercises: [exercise([true])] })).toEqual({ status: "Done before · 1 of 1 set ticked", foot: "Every set is ticked", save: "Save 1 set to History" });
  });
  it("says how long it took when it has times", () => {
    expect(pastMinutes("2026-12-08T17:00:00.000Z", "2026-12-08T18:05:00.000Z")).toBe("65 min");
    expect(pastMinutes("2026-12-08T17:00:00.000Z", null)).toBe("");
  });
});
