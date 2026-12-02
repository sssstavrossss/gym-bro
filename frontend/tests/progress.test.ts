import { describe, expect, it } from "vitest";
import { stageFill, stagedFill, stepShare } from "../src/lib/progress";

describe("stepShare", () => {
  it("counts whole steps only", () => {
    expect(stepShare(0, 120)).toBe(0);
    expect(stepShare(0.99, 120)).toBe(0);
    expect(stepShare(1, 120)).toBe(1 / 120);
    expect(stepShare(59.5, 120)).toBe(59 / 120);
    expect(stepShare(120, 120)).toBe(1);
  });

  it("takes any step and unit", () => {
    expect(stepShare(2_500, 10_000, 1_000)).toBe(0.2);
    expect(stepShare(7, 20, 5)).toBe(0.25);
    expect(stepShare(7, 20, 0)).toBe(0.35);
  });

  it("keeps to 0–1, and a span with no length is done", () => {
    expect(stepShare(-3, 120)).toBe(0);
    expect(stepShare(500, 120)).toBe(1);
    expect(stepShare(5, 0)).toBe(1);
    expect(stepShare(5, -1)).toBe(1);
    expect(stepShare(NaN, 120)).toBe(1);
    expect(stepShare(5, Infinity)).toBe(1);
  });
});

describe("stageFill", () => {
  it("is empty before its stage, full after, in proportion between", () => {
    expect(stageFill(0.25, [0.5, 1])).toBe(0);
    expect(stageFill(0.5, [0.5, 1])).toBe(0);
    expect(stageFill(0.75, [0.5, 1])).toBe(0.5);
    expect(stageFill(1, [0.5, 1])).toBe(1);
    expect(stageFill(0.3, [0, 0.6])).toBe(0.5);
    expect(stageFill(0.9, [0, 0.6])).toBe(1);
  });

  it("treats a stage with no width as a switch at its point", () => {
    expect(stageFill(0.49, [0.5, 0.5])).toBe(0);
    expect(stageFill(0.5, [0.5, 0.5])).toBe(1);
  });
});

describe("stagedFill", () => {
  it("fills each mark over its own stage", () => {
    expect(stagedFill(0.75, { ring: [0, 1], line: [0.5, 1] })).toEqual({ ring: 0.75, line: 0.5 });
    expect(stagedFill(0.5, { a: [0, 1 / 3], b: [1 / 3, 2 / 3], c: [2 / 3, 1] })).toEqual({ a: 1, b: expect.closeTo(0.5), c: 0 });
  });
});
