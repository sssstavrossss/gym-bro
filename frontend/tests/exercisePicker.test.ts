import { describe, expect, it } from "vitest";
import type { ExerciseItem } from "../src/lib/exercises";
import { inferDay, PICKER_FILTER, pickerResults, pickerTitle, rankPicks, shortName, trayFilter, trayPages } from "../src/lib/exercisePicker";

const item = (id: string, primaryMuscles: string[], extra: Partial<ExerciseItem> = {}): ExerciseItem => ({
  id, name: id.replace(/-/g, " "), category: "strength", equipment: "barbell", level: "beginner", mechanic: null, force: null,
  measure: "weight_reps", primaryMuscles, secondaryMuscles: [], images: 2, ...extra,
});

const bench = item("barbell-bench-press-medium-grip", ["chest"]);
const flyes = item("dumbbell-flyes", ["chest"], { equipment: "dumbbell" });
const press = item("dumbbell-shoulder-press", ["shoulders"], { equipment: "dumbbell" });
const pushdown = item("triceps-pushdown", ["triceps"], { equipment: "cable" });
const row = item("bent-over-barbell-row", ["middle-back"]);
const curl = item("barbell-curl", ["biceps"]);
const squat = item("barbell-squat", ["quadriceps"]);
const stretch = item("chest-stretch", ["chest"], { category: "stretching", equipment: "none" });
const odd = item("aaa-chest-thing", ["chest"], { images: 0 });
const library = [bench, flyes, press, pushdown, row, curl, squat, stretch, odd];

describe("inferDay", () => {
  it("reads the day from the main muscles so far", () => {
    expect(inferDay([bench, press])).toBe("push");
    expect(inferDay([row, curl])).toBe("pull");
    expect(inferDay([bench, row])).toBe("upper");
    expect(inferDay([squat])).toBe("legs");
    expect(inferDay([squat, bench])).toBe("full");
  });
  it("is full body with nothing to go by", () => {
    expect(inferDay([])).toBe("full");
    expect(inferDay([null, undefined])).toBe("full");
  });
});

describe("rankPicks", () => {
  it("puts what you've done first, the latest first, then the common lifts, and those without a photo last", () => {
    const ranked = rankPicks([odd, flyes, bench, press], ["dumbbell-shoulder-press", "dumbbell-flyes"]).map((each) => each.id);
    expect(ranked).toEqual(["dumbbell-shoulder-press", "dumbbell-flyes", "barbell-bench-press-medium-grip", "aaa-chest-thing"]);
  });
});

describe("pickerResults", () => {
  const push = { ...PICKER_FILTER, day: "push" as const };
  it("with nothing picked: what you've done for the day first, then the day's muscles, no stretches, nothing twice", () => {
    const ids = pickerResults(library, push, ["triceps-pushdown", "barbell-squat"], new Set()).map((each) => each.id);
    expect(ids[0]).toBe("triceps-pushdown");
    expect(ids).toContain("barbell-bench-press-medium-grip");
    expect(ids).toContain("dumbbell-shoulder-press");
    expect(ids).not.toContain("barbell-squat");
    expect(ids).not.toContain("chest-stretch");
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("leaves out what the workout has, except from a search", () => {
    const have = new Set([bench.id]);
    expect(pickerResults(library, push, [], have).map((each) => each.id)).not.toContain(bench.id);
    expect(pickerResults(library, { ...push, muscle: "chest" }, [], have).map((each) => each.id)).not.toContain(bench.id);
    expect(pickerResults(library, { ...push, query: "bench" }, [], have).map((each) => each.id)).toContain(bench.id);
  });
  it("narrows by muscle, kit and from", () => {
    expect(pickerResults(library, { ...push, muscle: "chest", kit: "dumbbell" }, [], new Set()).map((each) => each.id)).toEqual(["dumbbell-flyes"]);
    expect(pickerResults(library, { ...push, from: "done" }, ["dumbbell-flyes", "barbell-curl"], new Set()).map((each) => each.id)).toEqual(["dumbbell-flyes"]);
    expect(pickerResults(library, { ...push, muscle: "chest", from: "new" }, ["dumbbell-flyes"], new Set()).map((each) => each.id)).not.toContain("dumbbell-flyes");
  });
  it("searches the whole library, past the day's muscles, stretches too", () => {
    expect(pickerResults(library, { ...push, query: "squat" }, [], new Set()).map((each) => each.id)).toEqual(["barbell-squat"]);
    expect(pickerResults(library, { ...push, query: "chest" }, [], new Set()).map((each) => each.id)).toContain("chest-stretch");
  });
});

describe("pickerTitle", () => {
  const push = { ...PICKER_FILTER, day: "push" as const };
  it("says what the list is", () => {
    expect(pickerTitle(push, 20, null)).toBe("For your push day");
    expect(pickerTitle(push, 20, "Shoulder Press")).toBe("Before Shoulder Press");
    expect(pickerTitle({ ...push, muscle: "chest", kit: "barbell" }, 12, "Shoulder Press")).toBe("Chest · Barbell · 12");
    expect(pickerTitle({ ...push, from: "new" }, 3, null)).toBe("new to you · 3");
    expect(pickerTitle({ ...push, query: "row" }, 1, null)).toBe("1 found");
    expect(pickerTitle({ ...push, query: "row" }, 4, null)).toBe("4 found");
    expect(pickerTitle({ ...push, query: "row", muscle: "chest" }, 0, null)).toBe("0 found · Chest");
  });
});

describe("shortName", () => {
  it("keeps what tells exercises apart in a small cell", () => {
    expect(shortName("Barbell Bench Press - Medium Grip")).toBe("Bench Press");
    expect(shortName("Dumbbell Shoulder Press")).toBe("Shoulder Press");
    expect(shortName("Pullups (Neutral)")).toBe("Pullups");
  });
});

describe("trayPages", () => {
  it("has the day's page, one for each of its muscles, Recent and New to you, each without what the workout has", () => {
    const pages = trayPages(library, "push", ["dumbbell-flyes", "barbell-curl"], new Set(["barbell-bench-press-medium-grip"]));
    expect(pages.map((page) => `${page.id}:${page.label}`)).toEqual(["day:Push day", "chest:Chest", "shoulders:Shoulders", "triceps:Triceps", "recent:Recent", "new:New to you"]);
    const of = (id: string) => pages.find((page) => page.id === id)!.picks.map((each) => each.id);
    // Yours for the day first; no stretches, nothing the workout has.
    expect(of("day")[0]).toBe("dumbbell-flyes");
    expect(of("day")).not.toContain("barbell-bench-press-medium-grip");
    expect(of("day")).not.toContain("chest-stretch");
    expect(of("chest")).toEqual(["dumbbell-flyes", "aaa-chest-thing"]);
    // Recent is anything done, newest first, whatever the day.
    expect(of("recent")).toEqual(["dumbbell-flyes", "barbell-curl"]);
    expect(of("new")).not.toContain("dumbbell-flyes");
  });

  it("keeps to five a page, names a full body day plainly, and leaves out a page with nothing on it", () => {
    const many = Array.from({ length: 9 }, (_, at) => item(`squat-${at}`, ["quadriceps"]));
    const pages = trayPages([...library, ...many], "full", [], new Set());
    expect(pages[0].label).toBe("Full body");
    expect(pages.every((page) => page.picks.length <= 5)).toBe(true);
    expect(pages.map((page) => page.id)).not.toContain("recent");
  });
});

describe("trayFilter", () => {
  it("opens the picker on the page's own list", () => {
    expect(trayFilter("day", "push")).toEqual({ day: "push" });
    expect(trayFilter("chest", "push")).toEqual({ day: "push", muscle: "chest" });
    expect(trayFilter("recent", "full")).toEqual({ day: "full", from: "done" });
    expect(trayFilter("new", "legs")).toEqual({ day: "legs", from: "new" });
  });
  it("the tools' page leaves it as it is", () => {
    expect(trayFilter("tools", "push")).toEqual({});
    expect(trayFilter("nope", "push")).toEqual({});
  });
});
