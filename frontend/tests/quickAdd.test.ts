import { describe, expect, it } from "vitest";
import { quickFill, quickLine, type QuickNumbers } from "../src/lib/quickAdd";

const quick = (some: Partial<QuickNumbers>): QuickNumbers => ({ kcal: null, p: null, f: null, c: null, ...some });

describe("the line over Quick add's keys", () => {
  it("says what the macros come to while there are no calories", () => {
    expect(quickLine(quick({}))).toBe("Leave kcal at 0 and P · F · C work it out");
    expect(quickLine(quick({ p: 42, f: 18, c: 70 }))).toBe("P · F · C make 610 kcal");
  });
  it("leaves the macros optional", () => {
    expect(quickLine(quick({ kcal: 1640 }))).toBe("1,640 kcal, macros optional");
  });
  it("compares typed calories with the macros", () => {
    expect(quickLine(quick({ kcal: 640, p: 42, f: 18 }))).toBe("P · F · C make 330 kcal · 310 left");
    expect(quickLine(quick({ kcal: 620, p: 42, f: 18, c: 70 }))).toBe("P · F · C make 610 kcal, matches");
    expect(quickLine(quick({ kcal: 595, p: 42, f: 18, c: 70 }))).toBe("P · F · C make 610 kcal · 15 over");
  });
});

describe("the grams that use up the calories left", () => {
  it("is for the one macro still empty, by its own calories a gram", () => {
    expect(quickFill(quick({ kcal: 640, p: 42, f: 18 }), "c")).toBe(78);
    expect(quickFill(quick({ kcal: 640, p: 42, c: 70 }), "f")).toBe(21);
  });
  it("is not offered with another macro empty, on a number already there, or with nothing left", () => {
    expect(quickFill(quick({ kcal: 640, p: 42 }), "f")).toBeNull();
    expect(quickFill(quick({ kcal: 640, p: 42, f: 18 }), "p")).toBeNull();
    expect(quickFill(quick({ kcal: 300, p: 42, f: 18 }), "c")).toBeNull();
    expect(quickFill(quick({ p: 42, f: 18 }), "c")).toBeNull();
  });
});
