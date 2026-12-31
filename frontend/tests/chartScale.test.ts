import { describe, expect, it } from "vitest";
import { axisBounds, axisMarks, axisStepKg, changeBounds } from "../src/lib/chartScale";
import { evenAxisLabels } from "../src/lib/progressChart";

describe("chart axis", () => {
  it("uses 0.5 kg steps until the visible range is more than 3 kg", () => {
    expect(axisStepKg(80, 83)).toBe(0.5);
    expect(axisStepKg(80, 83.01)).toBe(1);
    const tight = axisBounds([83, 84]);
    expect(tight.hi - tight.lo).toBeLessThanOrEqual(3);
    expect(axisMarks(tight.lo, tight.hi).map((mark, index, marks) => index === 0 ? null : marks[index - 1] - mark).filter((step) => step != null)).toEqual([0.5, 0.5]);
  });

  it("centres a flat reading on the value itself", () => {
    const flat = axisBounds([83.6]);
    expect(flat.flat).toBe(true);
    expect((flat.lo + flat.hi) / 2).toBeCloseTo(83.6, 5);
    expect(axisMarks(flat.lo, flat.hi, flat.flat)).toEqual([84.1, 83.6, 83.1]);
    expect(axisBounds([83, 84]).flat).toBe(false);
    expect(axisBounds([83, 83.1]).flat).toBe(false);
    expect(axisBounds([83.6, 83.64]).flat).toBe(true);
    expect(axisBounds([]).flat).toBe(false);
  });

  it("uses 1 kg steps when the visible range is more than 3 kg", () => {
    const wide = axisBounds([80, 90]);
    expect(wide.hi - wide.lo).toBeGreaterThan(3);
    expect(axisStepKg(wide.lo, wide.hi)).toBe(1);
    const marks = axisMarks(wide.lo, wide.hi);
    expect(marks.length).toBeGreaterThan(2);
    for (let index = 1; index < marks.length; index += 1) {
      expect(marks[index - 1] - marks[index]).toBe(1);
    }
  });
});

describe("the axis of a change from 0", () => {
  const labels = ({ lo, hi, flat }: ReturnType<typeof changeBounds>) => evenAxisLabels(lo, hi, flat).map((mark) => mark + 0);

  it("has 0 at the bottom, with all the spare room over it", () => {
    for (const values of [[0], [0, 0.4, 0.2], [0, 3, 8]]) expect(labels(changeBounds(values, 10))).toEqual([10, 5, 0]);
    expect(labels(changeBounds([0, 12, 24], 10))).toEqual([20, 10, 0]);
  });

  it("opens room under 0 only for a line that went there", () => {
    const { lo, hi } = changeBounds([0, -3, -1], 10);
    expect([lo, hi]).toEqual([-3.5, 7.5]);
    expect(labels(changeBounds([0, -12, -20], 10))).toEqual([0, -10, -20]);
  });

  it("makes room for the words under a stretch, and names nothing under 0 for it", () => {
    const share = 0.2;
    const height = (value: number, { lo, hi }: ReturnType<typeof changeBounds>) => (hi - value) / (hi - lo);
    for (const top of [0, 8, 24, 60]) {
      const low = changeBounds([0, top], 10, { at: 0, share });
      expect(height(0, low)).toBeCloseTo(1 - share, 5);
      expect(Math.min(...labels(low))).toBe(0);
    }
    // A fall whose scale has one round ten inside it still says where 0 is.
    expect(labels(changeBounds([0, 7, -6], 10, { at: -6, share }))).toEqual([5, 0, -5]);
    // A stretch high up has the room already.
    expect(changeBounds([0, 16], 10, { at: 15, share })).toEqual(changeBounds([0, 16], 10));
  });
});
