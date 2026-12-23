import { describe, expect, it } from "vitest";
import { menuStep } from "../src/lib/menuKeys";

describe("menu arrow keys", () => {
  it("steps up and down a plain menu, round both ends, and ignores left and right", () => {
    expect(menuStep(0, "ArrowDown", 3, null)).toBe(1);
    expect(menuStep(2, "ArrowDown", 3, null)).toBe(0);
    expect(menuStep(0, "ArrowUp", 3, null)).toBe(2);
    expect(menuStep(0, "ArrowRight", 3, null)).toBeNull();
    expect(menuStep(0, "Enter", 3, null)).toBeNull();
  });

  // One row over a grid of 20 cells, five wide: items 1 to 20.
  const grid = { start: 1, cols: 5 };
  it("moves a row at a time up and down the grid and one cell left and right", () => {
    expect(menuStep(0, "ArrowDown", 21, grid)).toBe(1);
    expect(menuStep(3, "ArrowDown", 21, grid)).toBe(8);
    expect(menuStep(8, "ArrowUp", 21, grid)).toBe(3);
    expect(menuStep(3, "ArrowRight", 21, grid)).toBe(4);
    expect(menuStep(3, "ArrowLeft", 21, grid)).toBe(2);
  });

  it("leaves the grid to the row over it, and from the bottom row round to the start", () => {
    expect(menuStep(4, "ArrowUp", 21, grid)).toBe(0);
    expect(menuStep(18, "ArrowDown", 21, grid)).toBe(0);
    expect(menuStep(20, "ArrowRight", 21, grid)).toBe(0);
  });
});
