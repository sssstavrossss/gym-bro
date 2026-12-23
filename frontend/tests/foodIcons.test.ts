import { describe, expect, it } from "vitest";
import { FOOD_ICONS, foodIconKey, foodIconLabel, foodIconName } from "../src/lib/foodIcons";
import { ICONS } from "../src/lib/icons";

describe("food icons", () => {
  it("offers the contract's 19 kinds and Other, each with a drawing of its own", () => {
    const keys = FOOD_ICONS.map((icon) => icon.key);
    expect([...keys].sort()).toEqual([
      "alcohol", "bread", "cheese", "dish", "drink", "egg", "fat", "fish", "fruit", "grain",
      "hot", "meat", "milk", "nut", "other", "poultry", "protein", "sauce", "sweet", "veg",
    ]);
    const drawings = keys.map((key) => ICONS[foodIconName(key)]);
    expect(drawings.every(Boolean)).toBe(true);
    expect(new Set(drawings).size).toBe(keys.length);
  });

  it("draws the knife and fork for Other and for anything it doesn't know", () => {
    for (const key of ["other", undefined, null, "", "pizza"]) {
      expect(foodIconName(key)).toBe("food");
      expect(foodIconKey(key)).toBe("other");
      expect(foodIconLabel(key)).toBe("Other");
    }
  });

  it("names a known kind", () => {
    expect(foodIconName("fish")).toBe("food-fish");
    expect(foodIconLabel("fish")).toBe("Fish and seafood");
  });
});
