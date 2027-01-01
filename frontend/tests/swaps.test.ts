import { describe, expect, it } from "vitest";
import {
  growAsk, growDone, growPick, keptLine, picksFor, startingPicks, swapKey, swapsIntro, swapsSub, swapsTitle, swapsToast, swapWhy, type ReviewSwaps,
} from "../src/lib/swaps";

const item = (workout: string, from: string, to: string, swapped = false) => ({
  workoutId: workout, workout, from, to, slot: "verticalPull", fromKit: "cable", kit: "bar", swapped,
});

const offer = (over: Partial<ReviewSwaps> = {}): ReviewSwaps => ({
  block: 2,
  state: null,
  count: 0,
  open: true,
  items: [item("Upper A", "wide-grip-lat-pulldown", "chin-up"), item("Lower A", "split-squat-with-dumbbells", "barbell-walking-lunge")],
  kept: ["barbell-bench-press-medium-grip", "bent-over-barbell-row"],
  goEasy: [],
  ...over,
});

describe("accessory swaps", () => {
  it("words the review's row as it's answered", () => {
    expect(swapsTitle(offer())).toBe("Swap 2 accessories for block 2?");
    expect(swapsSub(offer())).toBe("Main lifts stay. A new angle every block helps a muscle grow evenly.");
    expect(swapsTitle(offer({ state: "swapped", count: 1 }))).toBe("1 accessory swapped for block 2");
    expect(swapsSub(offer({ state: "swapped", count: 1 }))).toBe("Change it until block 2's first workout");
    expect(swapsTitle(offer({ state: "swapped", count: 0 }))).toBe("No swaps left for block 2");
    expect(swapsTitle(offer({ state: "kept" }))).toBe("Block 2 keeps every exercise");
    expect(swapsSub(offer({ state: "kept", open: false }))).toBe("Block 2 has started");
  });

  it("says why each swap, by its movement and kit", () => {
    expect(swapWhy({ slot: "verticalPull", fromKit: "cable", kit: "bar" })).toBe("same pull, on the bar");
    expect(swapWhy({ slot: "sideDelts", fromKit: "dumbbell", kit: "cable" })).toBe("same side raise, cable");
    expect(swapWhy({ slot: "rearDelts", fromKit: "dumbbell", kit: "dumbbell" })).toBe("same rear delt move, a new angle");
    expect(swapWhy({ slot: "somethingNew", fromKit: "dumbbell", kit: "machine" })).toBe("same movement, machine");
  });

  it("names the go-easy areas and the main lifts kept", () => {
    expect(swapsIntro([])).toBe("Each workout keeps its main lifts. An accessory swaps for the next one for the same movement, on your equipment.");
    expect(swapsIntro(["knees", "lower-back"])).toMatch(/on your equipment and away from your knees and lower back\.$/);
    const names: Record<string, string> = { "barbell-bench-press-medium-grip": "Bench Press", "bent-over-barbell-row": "Barbell Row" };
    expect(keptLine(offer().kept, (id) => names[id] ?? id)).toBe("Kept: Bench Press, Barbell Row, and the rest.");
    expect(keptLine([], (id) => id)).toBe("");
  });

  it("starts with every offer, or the ones swapped, and sends the picks", () => {
    expect([...startingPicks(offer())]).toEqual(["Upper A:wide-grip-lat-pulldown", "Lower A:split-squat-with-dumbbells"]);
    const answered = offer({ state: "swapped", count: 1, items: [item("Upper A", "wide-grip-lat-pulldown", "chin-up", true), item("Lower A", "split-squat-with-dumbbells", "barbell-walking-lunge")] });
    expect([...startingPicks(answered)]).toEqual(["Upper A:wide-grip-lat-pulldown"]);
    expect([...startingPicks(offer({ state: "kept" }))]).toEqual([]);
    expect(picksFor(offer(), new Set([swapKey(offer().items[1])]))).toEqual([{ workoutId: "Lower A", exerciseId: "split-squat-with-dumbbells" }]);
    expect(swapsToast(3, 2)).toBe("3 swaps for block 2");
    expect(swapsToast(1, 2)).toBe("1 swap for block 2");
    expect(swapsToast(0, 2)).toBe("Block 2 keeps every exercise");
  });
});

describe("Apply on a muscle under its aim", () => {
  it("adds the muscle, or takes the last muscle's place past the limit", () => {
    expect(growPick("hamstrings", ["group:chest"])).toEqual({ values: ["group:chest", "muscle:hamstrings"], pick: { kind: "muscle", id: "hamstrings" }, replaced: null });
    // The lats are back's.
    expect(growPick("lats", [])?.values).toEqual(["muscle:back"]);
    const four = ["muscle:chest", "muscle:biceps", "muscle:triceps", "muscle:calves"];
    expect(growPick("hamstrings", four)).toEqual({
      values: ["muscle:chest", "muscle:biceps", "muscle:triceps", "muscle:hamstrings"],
      pick: { kind: "muscle", id: "hamstrings" },
      replaced: { kind: "muscle", id: "calves" },
    });
  });

  it("offers nothing for a muscle already growing or not on the lists", () => {
    expect(growPick("hamstrings", ["muscle:hamstrings"])).toBeNull();
    expect(growPick("hamstrings", ["group:legs"])).toBeNull();
    expect(growPick("hamstrings", ["area:lower"])).toBeNull();
    expect(growPick("neck", [])).toBeNull();
  });

  it("asks, then says what it did", () => {
    const line = "Hamstrings got 8 sets a week, under the 10–14 aim. 2 sets more of Seated Leg Curl a week would close it.";
    expect(growAsk(line, { kind: "muscle", id: "hamstrings" }, 2)).toBe("Hamstrings got 8 sets a week, under the 10–14 aim. Grow hamstrings first in block 2?");
    expect(growDone({ kind: "muscle", id: "hamstrings" }, 2, { kind: "muscle", id: "biceps" })).toBe("Hamstrings grow first in block 2, in place of biceps.");
    expect(growDone({ kind: "muscle", id: "chest" }, 3, null)).toBe("Chest grows first in block 3.");
  });
});
