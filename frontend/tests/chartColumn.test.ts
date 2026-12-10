import { describe, expect, it } from "vitest";
import { fitColumn, Y_AXIS } from "../src/lib/chartColumn";

describe("fitColumn", () => {
  it("fits the widest label plus the gap", () => {
    expect(fitColumn([14, 21, 7])).toBe(21 + Y_AXIS.gap);
  });
  it("rounds a fractional width up, so the label never clips", () => {
    expect(fitColumn([20.2])).toBe(21 + Y_AXIS.gap);
  });
  it("keeps a lone short label at the minimum", () => {
    expect(fitColumn([7])).toBe(Y_AXIS.min);
  });
  it("lets a wide label take more than the old fixed column", () => {
    expect(fitColumn([32])).toBe(38);
  });
  it("has nothing to fit without labels", () => {
    expect(fitColumn([])).toBeNull();
    expect(fitColumn([0, 0])).toBeNull();
  });
  it("reads its numbers from the config", () => {
    expect(fitColumn([10], { fallback: 30, gap: 2, min: 4 })).toBe(12);
  });
});
