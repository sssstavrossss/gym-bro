import { expect, it } from "vitest";
import {
  amountError,
  amountLabel,
  convertAmount,
  defaultAmount,
  distinctUnits,
  helpingGrams,
  foodFactor,
  hasGramBasis,
  macroFigure,
  macrosForFood,
  parseAmount,
  per100Line,
  scaleStored,
  servingChipLabel,
  servingDefinitionError,
  unitsForEntry,
  unitsForFood,
  type CatalogFood,
} from "../src/lib/foodAmount";

const chicken: CatalogFood = {
  id: "1",
  source: "mvt",
  name: "Fictional kylling fillet",
  nameEn: "Fictional chicken fillet",
  basis: "g",
  nutrientBasis: "per_100",
  kcalPer100: 200,
  proteinPer100: 30,
  fatPer100: 4,
  carbsPer100: 0,
  servingQuantity: 40,
  servingLabel: "porsjon",
  pieceQuantity: 60,
  pieceLabel: "filet",
};

const bar: CatalogFood = {
  ...chicken,
  id: "2",
  source: "custom",
  name: "Fictional serving bar",
  nameEn: null,
  basis: "serving",
  nutrientBasis: "per_serving",
  kcalPer100: 80,
  proteinPer100: 10,
  fatPer100: 2,
  carbsPer100: 3,
  servingQuantity: null,
  servingLabel: null,
  pieceQuantity: null,
  pieceLabel: null,
};

it("accepts a decimal comma or point", () => {
  expect(parseAmount("12,5")).toBe(12.5);
  expect(parseAmount("12.5")).toBe(12.5);
  expect(parseAmount("")).toBe(0);
});

it("rejects 0 and 10,001 g and 51 servings with the server's words", () => {
  expect(amountError(0, "g")).toBe("Enter an amount above 0 and at most 10,000 g.");
  expect(amountError(10001, "g")).toBe("Enter an amount above 0 and at most 10,000 g.");
  expect(amountError(0.5, "g")).toBeNull();
  expect(amountError(10000, "g")).toBeNull();
  expect(amountError(51, "serving")).toBe("Enter an amount above 0 and at most 50 servings.");
  expect(amountError(50, "serving")).toBeNull();
  expect(amountError(50, "piece")).toBeNull();
});

it("offers grams plus a serving or piece only when the food has one", () => {
  expect(unitsForFood(chicken).map((unit) => unit.unit)).toEqual(["g", "serving", "piece"]);
  expect(unitsForFood({ ...chicken, servingQuantity: null, pieceQuantity: null }).map((unit) => unit.unit)).toEqual(["g"]);
  expect(unitsForFood({ ...chicken, basis: "ml" }).map((unit) => unit.unit)).toEqual(["ml", "serving", "piece"]);
  expect(unitsForFood(bar).map((unit) => unit.unit)).toEqual(["serving"]);
});

it("previews label calories from the food", () => {
  expect(macrosForFood(chicken, 150, "g")).toEqual({ kcal: 300, protein: 45, fat: 6, carbs: 0, grams: 150 });
  expect(macrosForFood(chicken, 2, "piece")).toMatchObject({ grams: 120, kcal: 240 });
  expect(macrosForFood(bar, 1, "serving")).toEqual({ kcal: 80, protein: 10, fat: 2, carbs: 3, grams: null });
});

it("keeps one decimal on a fractional macro and no .0 on a whole one", () => {
  expect(macroFigure(0)).toBe("0");
  expect(macroFigure(4)).toBe("4");
  expect(macroFigure(31)).toBe("31");
  expect(macroFigure(10)).toBe("10");
  expect(macroFigure(3.6)).toBe("3.6");
  expect(macroFigure(3.64)).toBe("3.6");
  expect(macroFigure(3.65)).toBe("3.7");
  expect(per100Line({ ...chicken, kcalPer100: 165, proteinPer100: 31, fatPer100: 3.6, carbsPer100: 0 }))
    .toBe("per 100 g · 165 kcal · P31 F3.6 C0");
});

it("does not call an unconfirmed Kassalapp row per 100 g, and millilitres have no gram weight", () => {
  const drink: CatalogFood = {
    ...chicken,
    id: "3",
    source: "kassalapp",
    name: "Oatly Havredrikk",
    nameEn: null,
    basis: null,
    nutrientBasis: "unconfirmed",
    kcalPer100: 48,
    proteinPer100: 1.1,
    fatPer100: 1.5,
    carbsPer100: 7,
    servingQuantity: null,
    pieceQuantity: null,
  };
  expect(per100Line(drink)).toBe("as reported · 48 kcal · P1.1 F1.5 C7");
  expect(per100Line({ ...drink, confirmedBasis: "g" })).toBe("as reported · 48 kcal · P1.1 F1.5 C7");
  expect(unitsForFood(drink).map((unit) => unit.unit)).toEqual(["g", "ml"]);
  expect(macrosForFood(drink, 250, "ml")).toEqual({
    kcal: 120, protein: 2.75, fat: 3.75, carbs: 17.5, grams: null,
  });
  expect(macrosForFood(drink, 100, "g")).toEqual({
    kcal: 48, protein: 1.1, fat: 1.5, carbs: 7, grams: 100,
  });
  expect(unitsForFood({ ...chicken, basis: "ml", servingQuantity: null, pieceQuantity: null }).map((unit) => unit.unit)).toEqual(["ml"]);
});

it("offers a private serving with its gram equivalent and ignores one on a serving-only food", () => {
  const bread: CatalogFood = {
    ...chicken,
    id: "bread",
    name: "Fictional bread",
    servingQuantity: null,
    servingLabel: null,
    pieceQuantity: null,
    pieceLabel: null,
    servings: [
      { id: "a", name: "slice", grams: 35 },
      { id: "b", name: "sandwich", grams: 80 },
    ],
  };
  expect(hasGramBasis(bread)).toBe(true);
  expect(unitsForFood(bread).map((unit) => unit.label)).toEqual(["g", "1 slice = 35 g", "1 sandwich = 80 g"]);
  expect(servingChipLabel("slice", 35)).toBe("1 slice = 35 g");
  expect(macrosForFood(bread, 2, "slice")).toEqual({ kcal: 140, protein: 21, fat: 2.8, carbs: 0, grams: 70 });
  expect(amountLabel(2, "slice")).toBe("2 slices");
  expect(amountLabel(1, "sandwich")).toBe("1 sandwich");
  expect(amountError(51, "slice")).toBe("Enter an amount above 0 and at most 50 servings.");
  expect(amountError(50, "slice")).toBeNull();
  expect(servingDefinitionError("", 35)).toBe("Give the serving a name.");
  expect(servingDefinitionError("grams", 35)).toBe("That name is already a unit. Try slice or sandwich.");
  expect(servingDefinitionError("slice", 0)).toBe("Enter a weight above 0 and at most 10,000 g.");
  expect(servingDefinitionError("slice", 10001)).toBe("Enter a weight above 0 and at most 10,000 g.");
  expect(servingDefinitionError("slice", 35)).toBeNull();
  expect(unitsForFood({ ...bar, servings: [{ id: "x", name: "slice", grams: 35 }] }).map((unit) => unit.unit)).toEqual(["serving"]);
  expect(hasGramBasis(bar)).toBe(false);
  expect(unitsForFood({ ...chicken, basis: "ml", servings: [{ id: "x", name: "glass", grams: 250 }] }).map((unit) => unit.unit))
    .toEqual(["ml", "serving", "piece"]);
});

it("scales an edited entry from its stored grams, not a new piece size", () => {
  const logged = { amount: 2, unit: "piece", grams: 120, kcal: 240, protein: 36, fat: 4.8, carbs: 0 };
  expect(scaleStored(logged, 3, "piece")).toMatchObject({ grams: 180, kcal: 360, protein: 54 });
  expect(scaleStored({ amount: 150, unit: "g", grams: 150, kcal: 300, protein: 45, fat: 6, carbs: 0 }, 300, "g"))
    .toMatchObject({ grams: 300, kcal: 600 });
  expect(scaleStored({ amount: 1, unit: "serving", grams: null, kcal: 80, protein: 10, fat: 2, carbs: 3 }, 2, "serving"))
    .toEqual({ kcal: 160, protein: 20, fat: 4, carbs: 6, grams: null });
  expect(scaleStored({ amount: 250, unit: "ml", grams: null, kcal: 92.5, protein: 2.5, fat: 1.25, carbs: 16.75 }, 500, "ml"))
    .toEqual({ kcal: 185, protein: 5, fat: 2.5, carbs: 33.5, grams: null });
  expect(unitsForEntry(logged).find((unit) => unit.unit === "piece")?.gramsEach).toBe(60);
  const slice = { amount: 1, unit: "slice", grams: 35, kcal: 70, protein: 10.5, fat: 1.4, carbs: 0 };
  expect(scaleStored(slice, 2, "slice")).toMatchObject({ grams: 70, kcal: 140, protein: 21 });
  expect(scaleStored(slice, 70, "g")).toMatchObject({ grams: 70, kcal: 140 });
  expect(unitsForEntry(slice).map((unit) => unit.label)).toEqual(["g", "1 slice = 35 g"]);
  expect(unitsForEntry(slice).find((unit) => unit.unit === "slice")?.gramsEach).toBe(35);
});

it("shows one chip when a food has the same portion as a serving and a piece", () => {
  const twice = { ...chicken, servingQuantity: 150, servingLabel: "porsjon", pieceQuantity: 150, pieceLabel: "Porsjon" };
  expect(distinctUnits(unitsForFood(twice)).map((unit) => unit.unit)).toEqual(["g", "serving"]);
  expect(distinctUnits(unitsForFood(twice), "piece").map((unit) => unit.unit)).toEqual(["g", "piece"]);
  expect(distinctUnits(unitsForFood(chicken)).map((unit) => unit.unit)).toEqual(["g", "serving", "piece"]);
  expect(distinctUnits(unitsForFood({ ...twice, pieceQuantity: 120 })).map((unit) => unit.unit)).toEqual(["g", "serving", "piece"]);
});

it("keeps the same amount of food when the unit changes", () => {
  const gram = { unit: "g", label: "g", gramsEach: 1 };
  const portion = { unit: "serving", label: "porsjon", gramsEach: 150 };
  expect(convertAmount(600, gram, portion)).toBe("4");
  expect(convertAmount(225, gram, portion)).toBe("1.5");
  expect(convertAmount(500, gram, portion)).toBe("1");
  expect(convertAmount(500, gram, portion, true)).toBe("3.33");
  expect(convertAmount(3.33, portion, gram, true)).toBe("500");
  expect(convertAmount(4, portion, gram)).toBe("600");
  expect(convertAmount(2, portion, { unit: "serving", label: "bar", gramsEach: null })).toBe("1");
});

it("gives one factor for macros and the rest of the panel", () => {
  // Per 100 g: a serving is its grams over 100.
  expect(foodFactor(chicken, 150, "g")).toEqual({ factor: 1.5, grams: 150 });
  expect(foodFactor(chicken, 2, "serving")).toEqual({ factor: 0.8, grams: 80 });
  // Per serving: the count itself, with no weight.
  expect(foodFactor(bar, 2, "serving")).toEqual({ factor: 2, grams: null });
  expect(foodFactor(chicken, 0, "g")).toBeNull();
  expect(foodFactor(chicken, 1, "cup")).toBeNull();
  expect(macrosForFood(chicken, 2, "serving")).toEqual({ kcal: 160, protein: 24, fat: 3.2, carbs: 0, grams: 80 });
});

it("starts a food on a helping: a serving you added, its portion, a piece, then 100 g", () => {
  const plain = { ...chicken, servingQuantity: null, servingLabel: null, pieceQuantity: null, pieceLabel: null };
  // Butter's 10 g tub, an egg: one piece.
  const butter = { ...plain, name: "Smør", pieceQuantity: 10, pieceLabel: "beger" };
  expect(defaultAmount(butter)).toEqual({ amount: "1", unit: "piece" });
  // A portion comes before a piece.
  expect(defaultAmount(chicken)).toEqual({ amount: "1", unit: "serving" });
  // A serving this person added comes first.
  expect(defaultAmount({ ...chicken, servings: [{ id: "s", name: "slice", grams: 35 }] })).toEqual({ amount: "1", unit: "slice" });
  // A whole turkey is a piece, not a helping.
  expect(defaultAmount({ ...plain, pieceQuantity: 6000, pieceLabel: "piece" })).toEqual({ amount: "100", unit: "g" });
  expect(defaultAmount({ ...plain, pieceQuantity: 500, pieceLabel: "piece" })).toEqual({ amount: "1", unit: "piece" });
  // Nothing to go by: 100 g, or 100 ml for a drink; a glass when it has one.
  expect(defaultAmount(plain)).toEqual({ amount: "100", unit: "g" });
  expect(defaultAmount({ ...plain, basis: "ml" })).toEqual({ amount: "100", unit: "ml" });
  expect(defaultAmount({ ...plain, basis: "ml", pieceQuantity: 200, pieceLabel: "glass" })).toEqual({ amount: "1", unit: "piece" });
  // Per serving only, and unconfirmed labels, as before.
  expect(defaultAmount({ ...chicken, nutrientBasis: "per_serving" })).toEqual({ amount: "1", unit: "serving" });
  expect(defaultAmount({ ...chicken, nutrientBasis: "unconfirmed" })).toEqual({ amount: "100", unit: "g" });
});

it("knows the grams of the helping a food starts on", () => {
  const plain = { ...chicken, servingQuantity: null, servingLabel: null, pieceQuantity: null, pieceLabel: null };
  expect(helpingGrams({ ...plain, pieceQuantity: 10, pieceLabel: "beger" })).toBe(10);
  expect(helpingGrams(chicken)).toBe(40);
  expect(helpingGrams(plain)).toBeNull();
  expect(helpingGrams({ ...chicken, nutrientBasis: "per_serving" })).toBeNull();
});
