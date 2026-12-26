import { describe, expect, it } from "vitest";
import {
  aimText, applyFast, lastTimeSet, estMax, fastColumns, fastGrid, kgAtMax, liveLine, missingText, revealBy, rirTop, SET_DOCK, sameEffortReps, stripHint,
} from "../src/lib/setDock";
import { BEFORE_KEYS, pickedFrom, PICKERS } from "../src/lib/pickers";

const labels = (grid: ReturnType<typeof fastGrid>) => grid.map((row) => row.map((each) => each?.label ?? null));

describe("set dock", () => {
  it("is the pad until another picker is saved, and the pad again when that one isn't offered", () => {
    expect(PICKERS.set.offer).toEqual(["strips", "pad", "keys"]);
    expect(pickedFrom(PICKERS.set, undefined)).toBe("pad");
    expect(pickedFrom(PICKERS.set, "wheel")).toBe("pad");
    expect(pickedFrom(PICKERS.set, "strips")).toBe("strips");
    expect(pickedFrom(PICKERS.set, "keys")).toBe("keys");
    expect(pickedFrom(BEFORE_KEYS.set, "keys")).toBe("pad");
  });

  it("estimates the max with the reps left in reserve, and finds the same effort a step heavier", () => {
    expect(estMax(60, 9, 1)).toBe(80);
    expect(estMax(60, 9, null)).toBeCloseTo(78);
    expect(estMax(null, 9, 1)).toBeNull();
    expect(estMax(60, 0, 1)).toBeNull();
    // 60 × 9 at RIR 1 is an 80 kg max; at 62.5 kg that's 7.4 → 7 reps.
    expect(sameEffortReps(60, 9, 1, 62.5)).toBe(7);
    expect(sameEffortReps(100, 1, 0, 200)).toBe(1);
    expect(kgAtMax(80, 9, 1)).toBeCloseTo(60);
  });

  it("says the est. max against last time, or the reps without kg", () => {
    expect(liveLine({ kg: 60, reps: 9, rir: 1 }, null)).toBe("Est. max 80 kg");
    expect(liveLine({ kg: 60, reps: 9, rir: 1 }, { kg: 60, reps: 9, rir: 1 })).toBe("Est. max 80 kg · same");
    expect(liveLine({ kg: 66, reps: 9, rir: 1 }, { kg: 60, reps: 9, rir: 1 })).toBe("Est. max 88 kg · +10%");
    expect(liveLine({ kg: 54, reps: 9, rir: 1 }, { kg: 60, reps: 9, rir: 1 })).toBe("Est. max 72 kg · −10%");
    expect(liveLine({ reps: 9, rir: 1 }, { reps: 8 })).toBe("+1 on last");
    expect(liveLine({ reps: 7, rir: 1 }, { reps: 8 })).toBe("−1 on last");
    expect(liveLine({ reps: 8, rir: 1 }, { reps: 8 })).toBe("Same as last");
    expect(liveLine({ reps: 8 }, null)).toBe("");
  });

  it("has a step up on the top row, a step down under it, and the long buttons last", () => {
    const grid = fastGrid({ kg: 60, reps: 9, rir: 1 }, { kg: 57.5, reps: 10, rir: 2 }, 2.5);
    expect(labels(grid)).toEqual([
      ["+2.5 kg", "+1 rep", "+1 RIR", "≈ 62.5 × 7"],
      ["−2.5 kg", "−1 rep", "−1 RIR", "Last 57.5 × 10"],
    ]);
    expect(fastColumns(grid)).toBe(`1fr 1fr 1fr ${SET_DOCK.longColumn}`);
    expect(applyFast(grid[0][3]!, { kg: 60, reps: 9, rir: 1 })).toEqual({ kg: 62.5, reps: 7, rir: 1 });
    expect(applyFast(grid[1][3]!, { kg: 60, reps: 9, rir: 1 })).toEqual({ kg: 57.5, reps: 10, rir: 2 });
  });

  it("dims a button that can't go further, in its place", () => {
    const grid = fastGrid({ kg: 0, reps: 1, rir: SET_DOCK.rirMax }, null, 2.5);
    const off = grid.flat().filter((each) => each?.off).map((each) => each!.key);
    expect(off.sort()).toEqual(["kg-", "last", "reps-", "rir+"]);
    expect(applyFast(grid[0][2]!, { kg: 0, reps: 1, rir: 5 })).toEqual({ kg: 0, reps: 1, rir: 5 });
    expect(grid[1][3]!.label).toBe("Last —");
    const floor = fastGrid({ kg: 20, reps: 5, rir: 0 }, null, 2.5);
    expect(floor[1][2]).toMatchObject({ key: "rir-", off: true });
  });

  it("steps from where the pickers stand while a number isn't picked, but has no effort to keep (#519)", () => {
    const stands = { kg: 20, reps: 8, rir: 2 };
    const grey = fastGrid(stands, null, 2.5, { kg: null, reps: 8, rir: null });
    expect(grey[0][0]).toMatchObject({ key: "kg+", kg: 22.5 });
    expect(grey[0][3]).toEqual({ key: "same", label: "≈ —", off: true });
    // Picked: the effort counts no reps in reserve nobody picked.
    expect(fastGrid(stands, null, 2.5, { kg: 20, reps: 8, rir: null })[0][3]).toMatchObject({ label: `≈ 22.5 × ${sameEffortReps(20, 8, null, 22.5)}` });
    expect(liveLine({ kg: null, reps: 8, rir: 2 }, null)).toBe("");
  });

  it("says what Log leaves out, never RIR (#519)", () => {
    const missing = (fields: Parameters<typeof missingText>[0], picked: Record<string, number | null>) => missingText(fields, (field) => picked[field]);
    const lift = ["kg", "reps", "rir"] as const;
    expect(missing(lift, { kg: null, reps: null, rir: null })).toBe("empty");
    expect(missing(lift, { kg: null, reps: 8, rir: null })).toBe("no kg");
    expect(missing(lift, { kg: 20, reps: null, rir: 2 })).toBe("no reps");
    expect(missing(lift, { kg: 0, reps: 8, rir: null })).toBe("");
    expect(missing(["seconds"], { seconds: null })).toBe("no time");
    expect(missing(["metres", "seconds"], { metres: null, seconds: 60 })).toBe("no distance");
  });

  it("stops RIR at 5, or at a higher one the set has or had (#519)", () => {
    expect(rirTop(null, 2, undefined)).toBe(SET_DOCK.rirMax);
    expect(rirTop(2, 7)).toBe(7);
    const grid = fastGrid({ kg: 65, reps: 6, rir: 7 }, { kg: 65, reps: 6, rir: 7 }, 2.5);
    expect(grid[0][2]).toMatchObject({ key: "rir+", off: true });
    expect(grid[1][2]).toMatchObject({ key: "rir-", rir: 6 });
    expect(applyFast(grid[1][3]!, { kg: 60, reps: 8, rir: 2 })).toEqual({ kg: 65, reps: 6, rir: 7 });
  });

  it("without kg has reps and RIR, last time over an empty spot", () => {
    const grid = fastGrid({ reps: 8, rir: 2 }, { reps: 7, rir: 1 }, 2.5);
    expect(labels(grid)).toEqual([["+1 rep", "+1 RIR", "Last 7"], ["−1 rep", "−1 RIR", null]]);
    expect(fastColumns(grid)).toBe(`1fr 1fr ${SET_DOCK.longColumn}`);
    expect(applyFast(grid[0][2]!, { reps: 8, rir: 2 })).toEqual({ reps: 7, rir: 1 });
  });

  it("keeps each strip's hint to one short line", () => {
    expect(stripHint("kg", "Total, with the 20 kg bar", undefined)).toBe("Total, 20 kg bar");
    expect(stripHint("kg", undefined, undefined)).toBe("kg");
    expect(stripHint("reps", undefined, aimText(6, 10))).toBe("Aim 6–10");
    expect(stripHint("reps", undefined, aimText(8, 8))).toBe("Aim 8");
    expect(stripHint("reps", undefined, aimText(null, 8))).toBe("Reps");
    expect(stripHint("rir", undefined, undefined)).toBe("0 is all-out");
  });

  it("takes last time's set of the same kind and place", () => {
    const sets = [{ type: "warmup" }, { type: "working" }, { type: "working" }, { type: "drop" }];
    const last = [{ type: "warmup", kg: 20 }, { type: "working", kg: 60 }, { type: "working", kg: 62.5 }, { type: "drop", kg: 40 }];
    expect(lastTimeSet(sets, 0, last)?.kg).toBe(20);
    expect(lastTimeSet(sets, 2, last)?.kg).toBe(62.5);
    expect(lastTimeSet(sets, 3, last)?.kg).toBe(40);
    expect(lastTimeSet([...sets, { type: "working" }], 4, last)).toBeNull();
    expect(lastTimeSet(sets, 1, null)).toBeNull();
  });

  it("scrolls a row to its place in the room only when it isn't well in view", () => {
    const room = { top: 100, bottom: 500 };
    // Mid-room already, but centring is asked for: nothing to move.
    expect(revealBy({ top: 280, height: 40 }, room, 0.5, true)).toBe(0);
    // Well in view: left where it is.
    expect(revealBy({ top: 140, height: 40 }, room, 0.5)).toBe(0);
    // Under the tools: up to the middle.
    expect(revealBy({ top: 480, height: 40 }, room, 0.5)).toBe(200);
    // Above the room: down to a third.
    expect(revealBy({ top: 20, height: 40 }, room, 0.3)).toBe(-180);
    expect(revealBy({ top: 20, height: 40 }, { top: 100, bottom: 100 }, 0.5)).toBe(0);
  });
});
