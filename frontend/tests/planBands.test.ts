import { describe, expect, it } from "vitest";
import type { PlanBlocks } from "../src/api";
import { addDays } from "../src/lib/dates";
import {
  dayBands, foldCut, heldBand, liftingPlans, piecesOf, planBands, plansOf, segName, stripRow, tintsOf, type Band,
} from "../src/lib/planBands";
import type { PlanBlock } from "../src/lib/planHistory";

const TODAY = "2026-12-18";
const block = (n: number, from: string, to: string, done: number, verdict: string | null = null): PlanBlock => ({ block: n, from, to, done, skipped: 0, verdict, seen: false });
const plan = (id: string, values: Partial<PlanBlocks>): PlanBlocks => ({
  id, name: null, kind: "gym", split: "upper-lower", status: "ended", main: false, startDate: "2026-01-01", endedOn: null, blocks: [], ...values,
});
const FULL = plan("fb", {
  name: "Full body", status: "ended",
  blocks: [block(1, "2026-07-06", "2026-08-07", 14, "worked"), block(2, "2026-08-10", "2026-09-11", 13, "flat")],
});
const UL = plan("ul", {
  name: "Upper / Lower", status: "active", main: true,
  blocks: [block(1, "2026-09-28", "2026-10-30", 19, "worked"), block(2, "2026-11-02", "2026-12-04", 17, "mixed"), block(3, "2026-12-07", "2026-12-17", 7)],
});
const days = (from: string, to: string) => {
  const out: string[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) out.push(date);
  return out;
};
/** A measure that's 5px a character, so the tests don't need a canvas. */
const five = (text: string) => text.length * 5;

describe("planBands", () => {
  it("runs a block to the day before the next one's first, and a running plan's last block to today", () => {
    const bands = planBands([FULL, UL], TODAY);
    expect(bands.map((band) => [band.key, band.from, band.to, band.current])).toEqual([
      ["fb:1", "2026-07-06", "2026-08-09", false],
      ["fb:2", "2026-08-10", "2026-09-11", false],
      ["ul:1", "2026-09-28", "2026-11-01", false],
      ["ul:2", "2026-11-02", "2026-12-06", false],
      ["ul:3", "2026-12-07", TODAY, true],
    ]);
    expect(bands[0]).toMatchObject({ name: "Full body", part: "Block 1", short: "1", verdict: "worked" });
  });

  it("names a Cardio plan's 6 weeks by their weeks and stops them at today", () => {
    const runs = plan("run", {
      name: null, kind: "cardio", split: "custom", status: "active",
      blocks: [block(1, "2026-10-05", "2026-11-15", 18, "kept"), block(2, "2026-11-16", "2026-12-27", 6)],
    });
    const bands = planBands([runs], TODAY);
    expect(bands.map((band) => [band.part, band.short, band.from, band.to])).toEqual([
      ["Weeks 1–6", "1–6", "2026-10-05", "2026-11-15"],
      ["Weeks 7–12", "7–12", "2026-11-16", TODAY],
    ]);
    expect(bands[0].name).toBe("Cardio");
  });

  it("keeps the plans an exercise was done from, and Home's Gym and Hybrid ones", () => {
    const runs = plan("run", { kind: "cardio" });
    expect(plansOf([FULL, UL, runs], [{ planId: "ul" }, { planId: null }, {}]).map((item) => item.id)).toEqual(["ul"]);
    expect(liftingPlans([FULL, runs, plan("hy", { kind: "hybrid" })]).map((item) => item.id)).toEqual(["fb", "hy"]);
  });
});

describe("dayBands", () => {
  const bands = planBands([FULL, UL], TODAY);
  it("puts each day in its block, and none where no plan ran", () => {
    const dates = days("2026-09-10", "2026-09-30");
    const got = dayBands(dates, bands);
    expect(got[0]?.key).toBe("fb:2");
    expect(got[1]?.key).toBe("fb:2");
    expect(got[2]).toBeNull();
    expect(got.at(-1)?.key).toBe("ul:1");
  });

  it("gives a day two plans share to the one with more workouts in its block, then Main", () => {
    const side = plan("side", { name: "Arms", status: "active", blocks: [block(1, "2026-12-01", "2026-12-17", 30)] });
    const both = planBands([UL, side], TODAY);
    expect(dayBands(["2026-12-10"], both)[0]?.planId).toBe("side");
    const even = plan("even", { name: "Arms", status: "active", blocks: [block(1, "2026-12-01", "2026-12-17", 7)] });
    expect(dayBands(["2026-12-10"], planBands([even, UL], TODAY))[0]?.planId).toBe("ul");
  });

  it("leaves a folded gap's days, its first and last too, out", () => {
    const dates = days("2026-12-01", "2026-12-10");
    const got = dayBands(dates, bands, foldCut([{ from: 4, to: 6 }], dates));
    expect(got.map((band) => (band ? band.block : 0))).toEqual([2, 2, 2, 0, 0, 0, 0, 3, 3, 3]);
  });
});

describe("stripRow", () => {
  const bands = planBands([FULL, UL], TODAY);

  it("runs the plan's name from its first block and labels the blocks after it, with their verdicts' icons", () => {
    const dates = days("2026-09-28", TODAY);
    const { segs, names } = stripRow(piecesOf(dayBands(dates, bands)), 4, five);
    expect(names.map((name) => name.text)).toEqual(["Upper / Lower"]);
    expect(segs.map((seg) => [seg.band.key, seg.label, seg.icon])).toEqual([
      ["ul:1", "", "climb"],
      ["ul:2", "Block 2", "gauge"],
      ["ul:3", "Block 3", null],
    ]);
  });

  it("says which block a window starts partway through, and shortens the words as blocks narrow", () => {
    const dates = days("2026-11-20", TODAY);
    const wide = stripRow(piecesOf(dayBands(dates, bands)), 12, five);
    expect(wide.names[0].text).toBe("Upper / Lower · Block 2");
    // From 2 Nov: block 3's 12 days start past the name, with room for "3" but not "Block 3".
    const from = days("2026-11-02", TODAY);
    const narrow = stripRow(piecesOf(dayBands(from, bands)), 2.2, five);
    expect(narrow.names[0].text).toBe("Upper / Lower");
    expect(narrow.segs.map((seg) => seg.label)).toEqual(["", "3"]);
  });

  it("drops a name that doesn't fit, and lays segments out on the plot's days", () => {
    const dates = days("2026-07-06", TODAY);
    const { segs, names } = stripRow(piecesOf(dayBands(dates, bands)), 0.5, five);
    expect(names.every((name) => name.text === "")).toBe(true);
    // No name, so block 1 says its number where it fits; no room for an icon.
    expect(segs[0]).toMatchObject({ left: 0, width: 35 * 0.5, label: "1", icon: null });
  });

  it("gives a block a gap splits its words once, its icon at its end, and no name over the gap", () => {
    const dates = days("2026-10-01", "2026-12-06");
    const pieces = piecesOf(dayBands(dates, bands, foldCut([{ from: 40, to: 46 }], dates)));
    expect(pieces.map((piece) => piece.band.key)).toEqual(["ul:1", "ul:2", "ul:2"]);
    const { segs, names } = stripRow(pieces, 8, five);
    expect(names).toHaveLength(2);
    expect(names[1].text).toBe("Upper / Lower · Block 2");
    expect(segs[1].icon).toBeNull();
    expect(segs[2].icon).toBe("gauge");
    expect(segs.filter((seg) => seg.label).length).toBeLessThanOrEqual(1);
  });
});

describe("the tint and the held block", () => {
  const bands = planBands([FULL, UL], TODAY);
  const dates = days("2026-09-28", TODAY);
  const list = dayBands(dates, bands);
  const pieces = piecesOf(list);

  it("tints blocks 1, 3, 5… and the held one", () => {
    expect(tintsOf(pieces, dates.length, null).map((tint) => tint.key)).toEqual(["ul:1:0", "ul:3:70"]);
    const held = heldBand(dates, list, "2026-11-20") as Band;
    expect(held.key).toBe("ul:2");
    const tints = tintsOf(pieces, dates.length, held);
    expect(tints.map((tint) => [tint.key, tint.held])).toEqual([["ul:1:0", false], ["ul:2:35", true], ["ul:3:70", false]]);
    expect(tints[0].left).toBe(0);
    expect(tints[0].width).toBeCloseTo(35 / dates.length);
  });

  it("holds nothing outside the window or a plan", () => {
    expect(heldBand(dates, list, "2026-01-01")).toBeNull();
    expect(heldBand(dates, list, null)).toBeNull();
  });

  it("says each block's name, how it went, and what a tap opens", () => {
    expect(segName(bands[3])).toBe("Upper / Lower, Block 2: Mixed. Open its review");
    expect(segName(bands[4])).toBe("Upper / Lower, Block 3, now. Open the plan");
  });
});
