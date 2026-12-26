import { describe, expect, it } from "vitest";
import { FOOD_KEYS, FOOD_TAPE, fastAmounts, keyAmounts, sizesFirst, snapTo, tapeMarks, tapeScale, typicalGrams, type TapeSize } from "../src/lib/foodTape";
import type { UnitChoice } from "../src/lib/foodAmount";

const size = (unit: string, word: string, each: number): TapeSize => ({ unit, name: () => word, each });

describe("the tape's tick", () => {
  it("makes a helping about fifteen ticks, so 1 g matters for oil and not for chicken", () => {
    expect(tapeScale(10, "metric").tick).toBe(FOOD_TAPE.steps.metric[0]);
    expect(tapeScale(56, "metric").tick).toBe(2);
    expect(tapeScale(150, "metric").tick).toBe(10);
    expect(tapeScale(500, "metric").tick).toBe(25);
    expect(tapeScale(2000, "metric").tick).toBe(50);
  });

  it("looks the same for every food: a tick every 12 px, longer every 5, a number every 10", () => {
    const oil = tapeScale(10, "metric");
    const beer = tapeScale(500, "metric");
    expect(oil.ppu * oil.tick).toBe(FOOD_TAPE.px);
    expect(beer.ppu * beer.tick).toBe(FOOD_TAPE.px);
    expect(beer).toMatchObject({ mid: 125, major: 250 });
  });

  it("goes by tenths of an ounce and up with Food set to oz, and counts halves without a weight", () => {
    expect(tapeScale(0.4, "oz").tick).toBe(0.1);
    expect(tapeScale(5.3, "oz").tick).toBe(0.25);
    expect(tapeScale(1, "count")).toMatchObject({ tick: 0.5, major: 1 });
  });

  it("snaps to the nearest tick and never below 0", () => {
    expect(snapTo(113, 2)).toBe(114);
    expect(snapTo(112.6, 2)).toBe(112);
    expect(snapTo(-4, 10)).toBe(0);
    expect(snapTo(1.3, 0.5)).toBe(1.5);
  });
});

describe("usual helpings by name (#265)", () => {
  it("match a word at the start of a word, in Norwegian or English", () => {
    expect(typicalGrams("Olivenolje")).toBeNull();
    expect(typicalGrams("Olje, raps")).toBe(10);
    expect(typicalGrams("Kokt ris", null)).toBe(180);
    expect(typicalGrams("Øl, pils")).toBe(500);
    expect(typicalGrams("Ukjent", "Chicken breast")).toBe(150);
    expect(typicalGrams("Kokosmelk")).toBeNull();
    expect(typicalGrams(null, undefined)).toBeNull();
  });
});

describe("the food's sizes", () => {
  const units: UnitChoice[] = [
    { unit: "g", label: "g", gramsEach: 1 },
    { unit: "serving", label: "porsjon", gramsEach: 150 },
    { unit: "piece", label: "stk", gramsEach: 56 },
    { unit: "slice", label: "1 slice = 35 g", gramsEach: 35, named: true },
  ];

  it("leave out grams, and put last time's unit first, then a piece, then a serving", () => {
    expect(sizesFirst(units).map((unit) => unit.unit)).toEqual(["piece", "serving", "slice"]);
    expect(sizesFirst(units, "slice").map((unit) => unit.unit)).toEqual(["slice", "piece", "serving"]);
    expect(sizesFirst([{ unit: "serving", label: "serving", gramsEach: null }])).toEqual([]);
  });
});

describe("marks on the tape", () => {
  it("mark 1, 2, 3… of the first size while they sit far enough apart", () => {
    const scale = tapeScale(56, "metric");
    const marks = tapeMarks(scale, size("piece", "stk", 56), null, null);
    expect(marks.slice(0, 3).map((mark) => [mark.value, mark.label])).toEqual([[56, "1 stk"], [112, "2 stk"], [168, "3 stk"]]);
  });

  it("leave out sizes that would crowd the tape", () => {
    const scale = tapeScale(200, "metric");
    expect(tapeMarks(scale, size("piece", "stk", 3), null, null)).toEqual([]);
  });

  it("join last time to the size it lands on, or mark it alone", () => {
    const scale = tapeScale(56, "metric");
    expect(tapeMarks(scale, size("piece", "stk", 56), null, 112).find((mark) => mark.value === 112)?.label).toBe("2 stk · last");
    expect(tapeMarks(scale, size("piece", "stk", 56), null, 90).find((mark) => mark.key === "last")?.value).toBe(90);
  });

  it("mark the usual helping of a food with no size", () => {
    expect(tapeMarks(tapeScale(10, "metric"), null, 10, null)).toEqual([{ key: "usual", value: 10, label: "usual" }]);
  });
});

describe("fast buttons", () => {
  it("give one and two of each size with its weight", () => {
    const items = fastAmounts({ sizes: [size("piece", "stk", 56)], last: null, helping: 56, tick: 2, unitWord: "g", counting: false });
    expect(items.map((item) => [item.label, item.detail, item.value])).toEqual([["1 stk", "56 g", 56], ["2 stk", "112 g", 112]]);
  });

  it("lead with last time, which replaces a button with the same amount", () => {
    const items = fastAmounts({ sizes: [size("piece", "stk", 56)], last: { value: 112, label: "2 stk" }, helping: 56, tick: 2, unitWord: "g", counting: false });
    expect(items.map((item) => `${item.label} · ${item.detail}`)).toEqual(["2 stk · last time", "1 stk · 56 g"]);
  });

  it("give a food with no size half, one and two helpings in grams", () => {
    expect(fastAmounts({ sizes: [], last: null, helping: 10, tick: 1, unitWord: "g", counting: false }).map((item) => item.label)).toEqual(["5 g", "10 g", "20 g"]);
    expect(fastAmounts({ sizes: [], last: null, helping: 100, tick: 5, unitWord: "g", counting: false }).map((item) => item.value)).toEqual([50, 100, 200]);
  });

  it("count one and two servings for a food with no weight", () => {
    expect(fastAmounts({ sizes: [], last: null, helping: 1, tick: 0.5, unitWord: "serving", counting: true }).map((item) => item.label)).toEqual(["1 serving", "2 serving"]);
  });
});

describe("the buttons over the number keys", () => {
  const egg = { unit: "piece", name: (n: number) => (n === 1 ? "stk" : "stk"), each: 56 };
  const was = (...values: number[]) => values.map((value) => ({ value, label: `${value} g` }));

  it("are last time and one of the food's size, then what it was logged at before", () => {
    const fast = fastAmounts({ sizes: [egg], last: { value: 112, label: "2 stk" }, helping: 56, tick: 2, unitWord: "g", counting: false });
    expect(keyAmounts(fast, was(168, 90)).map((item) => item.label)).toEqual(["2 stk", "1 stk", "168 g", "90 g"]);
  });

  it("leave out the shares of a helping, which ×2 and ½ do", () => {
    const fast = fastAmounts({ sizes: [], last: { value: 170, label: "170 g" }, helping: 150, tick: 10, unitWord: "g", counting: false });
    expect(keyAmounts(fast, was(200)).map((item) => item.label)).toEqual(["170 g", "200 g"]);
    expect(keyAmounts(fastAmounts({ sizes: [], last: null, helping: 150, tick: 10, unitWord: "g", counting: false }), [])).toEqual([]);
  });

  it("offer a size once, though its button is to the gram and the logged one isn't", () => {
    const odd = size("stk", "stk", 56.4);
    const fast = fastAmounts({ sizes: [odd], last: { value: 112.8, label: "2 stk" }, helping: 56, tick: 2, unitWord: "g", counting: false });
    expect(keyAmounts(fast, [{ value: 56.4, label: "1 stk" }]).map((item) => item.label)).toEqual(["2 stk", "1 stk"]);
  });

  it("offer an amount once, and only so many of the earlier ones", () => {
    const fast = fastAmounts({ sizes: [egg], last: { value: 112, label: "2 stk" }, helping: 56, tick: 2, unitWord: "g", counting: false });
    const items = keyAmounts(fast, was(112, 56, 200, 200, 210, 220, 230));
    expect(items.map((item) => item.value)).toEqual([112, 56, 200, 210, 220]);
    expect(items).toHaveLength(FOOD_KEYS.fast + FOOD_KEYS.earlier);
  });
});
