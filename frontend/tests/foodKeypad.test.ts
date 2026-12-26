import { describe, expect, it } from "vitest";
import { amountAfter, KEYPAD_ROWS, pressKey, typeInto } from "../src/lib/foodKeypad";

const grams = { maxInt: 5, decimals: 1 };
const press = (keys: string[], start = "100", fresh = true, limits = grams) => {
  let text = start;
  let isFresh = fresh;
  for (const key of keys) {
    text = pressKey(text, key, isFresh, limits.maxInt, limits.decimals);
    isFresh = false;
  }
  return text;
};

describe("food keypad", () => {
  it("doubles, halves and steps an amount within what its unit takes", () => {
    expect(amountAfter(85 / 2, grams.maxInt, grams.decimals)).toBe(42.5);
    expect(amountAfter(0.5 / 2, 2, 2)).toBe(0.25);
    expect(amountAfter(4 + 0.25, 3, 2)).toBe(4.25);
    expect(amountAfter(4 - 5, grams.maxInt, grams.decimals)).toBe(0);
    expect(amountAfter(60000 * 2, grams.maxInt, grams.decimals)).toBeNull();
    expect(amountAfter(60 * 2, 2, 2)).toBeNull();
  });

  it("lays its keys out like a phone's", () => {
    expect(KEYPAD_ROWS.flat()).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "⌫"]);
  });

  it("replaces a fresh amount with the first press, then types onto it", () => {
    expect(press(["1", "5", "0"])).toBe("150");
    expect(press(["⌫"])).toBe("0");
    expect(press(["."])).toBe("0.");
    expect(press([".", "5"])).toBe("0.5");
    // Not fresh: onto what's there.
    expect(press(["5"], "12", false)).toBe("125");
    expect(press(["⌫"], "12", false)).toBe("1");
    // Emptied, it reads 0, and the next digit replaces the 0.
    expect(press(["⌫", "⌫", "7"], "12", false)).toBe("7");
  });

  it("caps the whole digits and the decimals by the unit", () => {
    expect(press(["9", "9", "9", "9", "9", "9"])).toBe("99999");
    expect(press(["1", "2", ".", "3", "4"])).toBe("12.3");
    expect(press(["1", ".", "."])).toBe("1.");
    // A count (pieces) takes two whole digits and two decimals.
    expect(press(["1", "2", "3", ".", "2", "5", "5"], "1", true, { maxInt: 2, decimals: 2 })).toBe("12.25");
  });

  it("types like the old keypad", () => {
    expect(typeInto("", ".", 5, 1)).toBe("0.");
    expect(typeInto("0", "4", 5, 1)).toBe("4");
    expect(typeInto("4", "⌫", 5, 1)).toBe("");
    expect(typeInto("12", ".", 5, 0)).toBe("12");
  });
});
