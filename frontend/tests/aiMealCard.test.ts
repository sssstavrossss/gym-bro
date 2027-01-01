import { describe, expect, it } from "vitest";
import { MEAL, mealCardView, mealNow, type MealAnswer, type PreparedMeal, type Taps } from "../src/lib/aiMealCard";
import { standing, tapNote } from "../src/lib/aiSaving";

type Shown = PreparedMeal["meal"];
type Food = Shown["foods"][number];

const food = (over: Partial<Food>): Food => ({ name: "Food", icon: "apple", amount: 100, unit: "g", kcal: 100, proteinG: 10, ...over });
const EGGS = food({ name: "Eggs", icon: "egg", amount: 2, unit: "piece", grams: 120, kcal: 180, proteinG: 15 });
const BREAD = food({ name: "Sourdough bread", icon: "bread", amount: 1, unit: "slice", grams: 40, kcal: 100, proteinG: 4, guessed: true });
const SOUP = food({ name: "Tomato soup", icon: "soup", amount: 300, unit: "g", kcal: 210, proteinG: 6, from: "estimate" });

const meal = (over: Partial<Shown> = {}): Shown => ({
  id: "meal-1", name: "Breakfast", date: "2027-01-01", time: "08:30", foods: [EGGS, BREAD, SOUP],
  total: { kcal: 490, proteinG: 25 }, dayWithIt: { kcal: 1490, proteinG: 85 }, dayTarget: { kcal: 2200, proteinG: 160 }, ...over,
});
const answer = (over: Partial<MealAnswer> = {}, its: Partial<Shown> = {}): PreparedMeal =>
  ({ today: "2027-01-01", state: "draft", canUndo: false, openAt: "https://app.example/log", ...over, meal: meal(its) });
const view = (over: Partial<MealAnswer> = {}, its: Partial<Shown> = {}, taps: Taps = {}) => mealCardView(answer(over, its), null, taps);
const one = (only: Partial<Food>, taps: Taps = {}, over: Partial<MealAnswer> = {}) => view(over, { foods: [food(only)] }, taps).foods[0];

describe("a meal in the card's words", () => {
  it("says when it was, what's in it, and what the day comes to with it", () => {
    const shown = view();
    expect(shown).toMatchObject({ name: "Breakfast", sub: "Today, 08:30", save: "Log 3 foods", empty: false, day: { name: "Today with it" } });
    expect(shown.foods.map(({ name, amount, energy, by }) => [name, amount, energy, by])).toEqual([
      ["Eggs", "2 pieces", "180 kcal", ""],
      ["Sourdough bread", "1 slice", "100 kcal", "guessed"],
      ["Tomato soup", "300 g", "210 kcal", "estimate"],
    ]);
    expect(shown.sums).toEqual([
      { name: "Calories", meal: "490", day: "1,490", of: "of 2,200" },
      { name: "Protein", meal: "25 g", day: "85", of: "of 160 g" },
    ]);
  });

  it("leaves the target out of a day that has none", () => {
    expect(view({}, { dayTarget: undefined }).sums).toEqual([{ name: "Calories", meal: "490", day: "1,490" }, { name: "Protein", meal: "25 g", day: "85 g" }]);
  });

  it.each([
    ["2026-12-31", "Yesterday, 08:30"],
    ["2027-01-02", "Tomorrow, 08:30"],
    ["2026-12-28", "Mon 28 Dec, 08:30"],
  ])("names the day of a meal on %s", (date, sub) => {
    expect(view({}, { date })).toMatchObject({ sub, day: { name: "Day with it" } });
  });

  it("calls the day by its name alone once the meal is in it", () => {
    const logged = (date: string) => mealCardView(answer({}, { date }), mealNow(answer({ state: "logged" }, { date })), {}).day;
    expect(logged("2027-01-01")).toEqual({ name: "Today", widest: "Today with it" });
    expect(logged("2026-12-28")).toEqual({ name: "That day", widest: "Day with it" });
  });

  it.each<[string, Partial<Food>, string]>([
    ["a half", { amount: 1.5, unit: "slice" }, "1½ slices"],
    ["less than one", { amount: 0.5, unit: "cup" }, "½ cup"],
    ["an odd part", { amount: 1.3, unit: "glass" }, "1.3 glasses"],
    ["a spoon", { amount: 2, unit: "tablespoon" }, "2 tbsp"],
    ["a size before the measure", { amount: 2, unit: "large piece" }, "2 large pieces"],
    ["what comes after a comma", { amount: 2, unit: "cup, chopped" }, "2 cups, chopped"],
    ["another language", { amount: 2, unit: "skive" }, "2 skive"],
    ["a long name, by its start", { amount: 2, unit: "piece (pack size, drained)" }, "2 pieces"],
    ["a name that's long all through, by its weight", { amount: 2, unit: "for a slice of bread", grams: 31 }, "31 g"],
  ])("words an amount with %s", (_, over, words) => {
    expect(one(over).amount).toBe(words);
  });

  it("gives weights in ounces to who uses them, and leaves pieces alone", () => {
    const ounces = { showFoodIn: "oz" };
    expect(one({ amount: 113.4, unit: "g" }, {}, ounces).amount).toBe("4 oz");
    expect(one({ amount: 250, unit: "ml" }, {}, ounces).amount).toBe("8.5 fl oz");
    expect(one({ amount: 2, unit: "piece" }, {}, ounces).amount).toBe("2 pieces");
  });

  it("says what to watch, and what's switched off", () => {
    expect(view({ worthKnowing: ["You already logged Eggs at 08:10."], leftOut: ["what to go easy on"] }).worth)
      .toEqual(["You already logged Eggs at 08:10.", "What to go easy on is off here. You can turn it on in Gym Bro: Settings, Connected AIs."]);
  });
});

describe("an amount changed on the card", () => {
  it.each<[string, Partial<Food>, number, number]>([
    ["a helping of meat", { amount: 120 }, 70, 170],
    ["butter", { amount: 10 }, 5, 15],
    ["two eggs", { amount: 2, unit: "piece" }, 1, 3],
    ["one slice", { amount: 1, unit: "slice" }, 0.5, 1.5],
    ["a glass of milk", { amount: 200, unit: "ml" }, 100, 300],
  ])("goes by the step the app has for %s", (_, over, less, more) => {
    expect(one(over)).toMatchObject({ less, more });
  });

  it("keeps the step it began with, so + undoes −", () => {
    expect(one({ amount: 120 }, { 0: 70 })).toMatchObject({ less: 20, more: 120 });
  });

  it("goes by whole ounces for who uses them, and comes back to the same weight", () => {
    const at = (grams: number) => one({ amount: 113.4 }, { 0: grams }, { showFoodIn: "oz" });
    expect(at(113.4)).toMatchObject({ amount: "4 oz", less: 85.05 });
    expect(at(85.05)).toMatchObject({ amount: "3 oz", more: 113.4 });
  });

  it("leaves a food out below its last step, and brings it back", () => {
    expect(one({ amount: 120 }, { 0: 20 }).less).toBe(0);
    expect(one({ amount: 120 }, { 0: 0 })).toMatchObject({ amount: "None", energy: "Left out", less: null, more: 50 });
  });

  it("stops at the most the app takes", () => {
    expect(one({ amount: 49.5, unit: "piece" }).more).toBe(50);
    expect(one({ amount: 50, unit: "piece" }).more).toBeNull();
    expect(one({ amount: 10_000 }).more).toBeNull();
  });

  it("counts in the meal, in the day, and in what's logged", () => {
    const shown = view({}, {}, { 0: 3, 2: 0 });
    expect(shown.sums).toEqual([
      { name: "Calories", meal: "370", day: "1,370", of: "of 2,200" },
      { name: "Protein", meal: "27 g", day: "87", of: "of 160 g" },
    ]);
    expect(shown.saveWith).toEqual({ amounts: [3, 1, 0] });
    expect(shown.save).toBe("Log 2 foods");
  });

  it("isn't a guess any more", () => {
    expect(view().hint).toBe("Guessed amounts: tap − or +, or say it.");
    const shown = view({}, {}, { 1: 1.5 });
    expect([shown.foods[1].by, shown.hint]).toEqual(["", "Something off? Tap − or +, or say it."]);
    expect(view({}, {}, { 2: 350 }).foods[2].by).toBe("estimate");
  });

  it("is told to the AI with all that's in the meal", () => {
    expect(view({}, {}, { 0: 3, 2: 0 }).changed)
      .toBe("The person changed amounts on the card. In it: Eggs 3 piece, Sourdough bread 1 slice. Left out: Tomato soup. It isn't logged yet. If you prepare this meal again, give it these amounts.");
  });

  it("is kept as it was logged, whatever the card had at first", () => {
    const logged = answer({ state: "logged" }, { foods: [{ ...EGGS, amount: 3, kcal: 270 }, BREAD, { ...SOUP, leftOut: true }], total: { kcal: 370, proteinG: 27 }, dayWithIt: { kcal: 1370, proteinG: 87 } });
    const shown = mealCardView(answer(), mealNow(logged), {});
    expect(shown.foods.map(({ amount, energy }) => [amount, energy])).toEqual([["3 pieces", "270 kcal"], ["1 slice", "100 kcal"], ["None", "Left out"]]);
    expect(shown.sums[0]).toMatchObject({ meal: "370", day: "1,370" });
  });
});

describe("where a meal stands", () => {
  const ALL = { canCall: true, canOpen: true };
  const at = (now: MealAnswer, can = ALL, taps: Taps = {}) => standing(MEAL, mealCardView(answer(), mealNow(now), taps), { now: mealNow(now), doing: null, word: "" }, can);

  it.each<[MealAnswer["state"], boolean, string, string[]]>([
    ["draft", false, "Not logged", ["Log 3 foods"]],
    ["logged", true, "Logged", ["Undo", "Open in Gym Bro"]],
    ["changed", false, "Logged", ["Open in Gym Bro"]],
    ["replaced", false, "Replaced", ["Log 3 foods"]],
    ["older", false, "Older", ["Log 3 foods"]],
    ["stale", false, "Out of date", ["Ask again"]],
    ["blocked", false, "Out of date", ["Open in Gym Bro"]],
  ])("%s", (state, canUndo, tag, acts) => {
    const stands = at(answer({ state, canUndo }));
    expect([stands.tag, stands.acts.map((act) => act.words.join(""))]).toEqual([tag, acts]);
  });

  it("has nothing to log once every food is left out", () => {
    const [log] = at(answer(), ALL, { 0: 0, 1: 0, 2: 0 }).acts;
    expect(log).toMatchObject({ words: ["Nothing to log"], off: true });
  });

  it("names what the button does", () => {
    expect(view({}, { foods: [EGGS] }).save).toBe("Log it");
    expect(view({}, { takesThePlace: true }).save).toBe("Log this instead");
  });

  it("asks for the same meal again, with the amounts it has now", () => {
    expect(view({}, {}, { 0: 3, 2: 0 }).again).toBe("Put that meal together again: Breakfast, today at 08:30, with Eggs (3 pieces) and Sourdough bread (1 slice).");
    expect(view({}, { date: "2026-12-28", foods: [EGGS] }).again).toBe("Put that meal together again: Breakfast, on 28 Dec at 08:30, with Eggs (2 pieces).");
    expect(view({}, { takesThePlace: true, foods: [EGGS] }).again).toBe("Put that meal together again, in place of what I logged: Breakfast, today at 08:30, with Eggs (2 pieces).");
  });

  it("says where to log it in a chat that passes no taps on", () => {
    expect(at(answer(), { canCall: false, canOpen: true })).toMatchObject({ notes: ["Log it in Gym Bro, with the + button."], acts: [{ is: "open" }] });
  });

  it("still shows the meal once Gym Bro doesn't keep it any more", () => {
    const gone = mealNow({ today: "2027-04-20", state: "older", says: "This one isn't kept any more.", canUndo: false });
    expect(mealCardView(answer(), gone, {})).toMatchObject({ name: "Breakfast", sub: "Fri 1 Jan, 08:30" });
  });

  it("tells the AI what was logged, as the person changed it", () => {
    const logged = answer({ state: "logged", says: "In your log. Undo takes it out again." }, { foods: [{ ...EGGS, amount: 3 }, { ...SOUP, leftOut: true }] });
    expect(tapNote(MEAL, "save", mealNow(logged))).toBe("The person tapped Log on the card. The meal is logged. In it: Eggs 3 piece. Left out: Tomato soup. In your log. Undo takes it out again.");
    expect(tapNote(MEAL, "undo", mealNow(answer()))).toBe("The person tapped Undo on the card. The meal isn't logged.");
    expect(tapNote(MEAL, "undo", mealNow(answer({}, { takesThePlace: true })))).toBe("The person tapped Undo on the card. The meal isn't logged. What they logged before it is back in the log.");
  });
});
