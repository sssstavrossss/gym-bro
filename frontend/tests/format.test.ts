import { describe, expect, it } from "vitest";
import { kg, roundHalfAwayFromZero, setsLabel, signed } from "../src/lib/format";

describe("one decimal half away from zero", () => {
  it("rounds the halfway trends the server shows", () => {
    expect(kg(80.05)).toBe("80.1");
    expect(kg(80.35)).toBe("80.4");
    expect(kg(80.55)).toBe("80.6");
    expect(kg(80.85)).toBe("80.9");
  });

  it("rounds a negative delta away from zero and leaves a non-midpoint", () => {
    expect(kg(-0.05)).toBe("-0.1");
    expect(signed(-0.05)).toBe("−0.1");
    expect(roundHalfAwayFromZero(-0.05)).toBeCloseTo(-0.1);
    expect(kg(80.04)).toBe("80.0");
  });
});

describe("set counts", () => {
  it("go to the nearest half, as a drop set counts half (and a helping muscle's half again)", () => {
    expect(setsLabel(1)).toBe("1 set");
    expect(setsLabel(0.5)).toBe("0.5 sets");
    expect(setsLabel(3.5)).toBe("3.5 sets");
    expect(setsLabel(1.25)).toBe("1.5 sets");
    expect(setsLabel(12)).toBe("12 sets");
  });
});
