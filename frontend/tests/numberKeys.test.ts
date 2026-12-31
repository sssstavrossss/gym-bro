import { reactive } from "vue";
import { describe, expect, it } from "vitest";
import { DIAL_PRESETS, dialSpec, type DialId } from "../src/lib/dial";
import { keyLine, keyNumber, type KeyNumber } from "../src/lib/numberKeys";
import { BEFORE_KEYS, overPicker, pickedFrom, PICKERS } from "../src/lib/pickers";
import { useNumberTray } from "../src/lib/useNumberTray";

type Ask = [id: DialId, value: number | null, more?: { start?: number; min?: number; max?: number }];
/** A row on the keys as the popup makes it: what each number reads, and what it is. */
function row(asks: Ask[], start = 0, kept = (value: number | null) => value) {
  const specs = asks.map(([id, value, more]) => dialSpec(id, { label: id, value, ...more }));
  const values = reactive(asks.map(([, value]) => value));
  const tray = useNumberTray({
    nums: () => specs.map((spec, index) => keyNumber(String(index), spec.label, spec, values[index])),
    put: (key, value) => { values[Number(key)] = kept(value); },
    start,
  });
  const press = (keys: string) => [...keys].forEach((key) => tray.press(key));
  const reads = (index = tray.at) => tray.text(tray.nums[index] as KeyNumber);
  return { tray, values, press, reads };
}

describe("typing a number on the keys", () => {
  it("starts a new number with the first press, then types onto it", () => {
    const { press, reads, values } = row([["quick.kcal", 350]]);
    press("6");
    expect(reads()).toBe("6");
    press("40");
    expect(reads()).toBe("640");
    expect(values[0]).toBe(640);
  });

  it("counts + from 0 for a number just cleared, also where nothing typed means not set", () => {
    const { press, reads, values, tray } = row([["recipe.grams", 500]], 0, (value) => value || null);
    press("⌫");
    expect(values[0]).toBeNull();
    const step = tray.active.step;
    tray.step(1);
    expect(values[0]).toBe(step);
    expect(reads()).toBe(String(step));
  });

  it("shows a number changed elsewhere, not what was typed on it before, and the next press starts it again (#546)", () => {
    const { press, reads, values } = row([["set.rir", 1]]);
    press("2");
    values[0] = 0;
    expect(reads()).toBe("0");
    press("3");
    expect(reads()).toBe("3");
    expect(values[0]).toBe(3);
  });

  it("goes on from what is typed where the screen keeps something else, as not set for 0", () => {
    const { press, reads, values } = row([["set.kg.barbell", 60]], 0, (value) => value || null);
    press("0.");
    expect(values[0]).toBeNull();
    expect(reads()).toBe("0.");
    press("5");
    expect(reads()).toBe("0.5");
    expect(values[0]).toBe(0.5);
  });

  it("reads a weigh-in's digits with the point already in place", () => {
    const { press, reads, values, tray } = row([["body.weight", 83.6]]);
    expect(tray.corner).toBeNull();
    press("824");
    expect(reads()).toBe("82.4");
    expect(values[0]).toBe(82.4);
    press("⌫");
    expect(reads()).toBe("8.2");
  });

  it("reads a clock's digits from the right, and 90 as a minute and a half", () => {
    const { press, reads, values, tray } = row([["rest.heavy", 180]]);
    expect(tray.corner).toBe("00");
    press("230");
    expect(reads()).toBe("2:30");
    expect(values[0]).toBe(150);
    tray.settle();
    press("90");
    expect(reads()).toBe("1:30");
  });

  it("puts a half on and takes it off again", () => {
    const { press, reads, tray, values } = row([["recipe.portions", 4]]);
    expect(tray.corner).toBe("½");
    press("2½");
    expect(reads()).toBe("2½");
    press("3");
    expect(values[0]).toBe(2.5);
    press("⌫");
    expect(reads()).toBe("2");
  });

  it("keeps a point typed on its way to a decimal, and stops at the decimals there are", () => {
    const { press, reads, values } = row([["set.kg.dumbbell", 20]]);
    press("22.");
    expect(reads()).toBe("22.");
    press("555");
    expect(reads()).toBe("22.55");
    expect(values[0]).toBe(22.55);
  });

  it("has no point for whole numbers", () => {
    const { tray } = row([["set.reps", 8]]);
    expect(tray.corner).toBeNull();
  });

  it("does nothing past the most a number can be", () => {
    const { press, reads } = row([["set.reps", 8]]);
    press("201");
    expect(reads()).toBe("20");
  });

  it("starts a time again with a digit that would take it over the most it can be", () => {
    const { press, reads, values } = row([["rest.compound", 120]]);
    press("130");
    expect(reads()).toBe("1:30");
    press("2");
    expect(reads()).toBe("0:02");
    press("00");
    expect(reads()).toBe("2:00");
    // No time starts with a 0: one too many is still nothing.
    press("0");
    expect(reads()).toBe("2:00");
    expect(values[0]).toBe(120);
    press("1000");
    expect(reads()).toBe("10:00");
  });

  it("does nothing past a time's six digits", () => {
    const { press, reads, values, tray } = row([["set.seconds", 3600, { max: 360_000 }]]);
    press("41500");
    expect(reads()).toBe("4:15:00");
    tray.press("00");
    expect(reads()).toBe("4:15:00");
    expect(values[0]).toBe(15_300);
  });

  it("shows every decimal a number has, whatever its step", () => {
    expect(row([["body.weight", 83.65]]).reads()).toBe("83.65");
    expect(row([["food.pieces", 1.25]]).reads()).toBe("1.25");
  });
});

it("says which numbers may still get more digits", () => {
  const kept: [number | null, boolean][] = reactive([]);
  const spec = dialSpec("set.kg.barbell", { label: "kg", value: 60 });
  const tray = useNumberTray({ nums: () => [keyNumber("kg", "kg", spec, kept.at(-1)?.[0] ?? 60)], put: (_, value, typing) => { kept.push([value, !!typing]); } });
  tray.press("6");
  tray.press("2");
  tray.step(1);
  expect(kept).toEqual([[6, true], [62, true], [64.5, false]]);
});

describe("+ and −", () => {
  it("go by the number's step and stay in its range", () => {
    const { tray, values } = row([["set.kg.barbell", 100]]);
    expect(tray.stepText).toBe("2.5");
    tray.step(1);
    expect(values[0]).toBe(102.5);
    const low = row([["session.minutes", 7]]);
    low.tray.step(-1);
    expect(low.values[0]).toBe(5);
  });

  it("say their step as the number is written", () => {
    expect(row([["rest.heavy", 180]]).tray.stepText).toBe(":30");
    expect(row([["body.weight", 80]]).tray.stepText).toBe(".1");
  });

  it("count from whole kilos typed without their tenth, and from the number there was under the least", () => {
    const weight = row([["body.weight", 83.6]]);
    weight.press("82");
    weight.tray.step(1);
    expect(weight.values[0]).toBe(82.1);
    const year = row([["body.year", 1988]]);
    year.press("19");
    year.tray.step(-1);
    expect(year.values[0]).toBe(1987);
  });

  it("let the next press start a new number", () => {
    const { tray, press, values } = row([["quick.kcal", 0]]);
    press("35");
    tray.step(1);
    expect(values[0]).toBe(45);
    press("6");
    expect(values[0]).toBe(6);
  });
});

describe("an empty number", () => {
  it("shows grey what the screen starts it on, else 0, else a likely one where 0 can't be", () => {
    expect(row([["quick.kcal", null, { start: 520 }]]).reads()).toBe("520");
    expect(row([["quick.grams", null]]).reads()).toBe("0");
    expect(row([["body.year", null]]).reads()).toBe("1990");
  });

  it("stays empty when it is passed over, and + counts from the grey number", () => {
    const { tray, values } = row([["quick.kcal", 640], ["quick.grams", null], ["quick.grams", null]]);
    tray.go(1);
    tray.go(1);
    expect(values).toEqual([640, null, null]);
    tray.step(1);
    expect(values).toEqual([640, null, 1]);
  });

  it("is empty again once everything typed is deleted, but a number there was becomes 0", () => {
    const empty = row([["quick.grams", null]]);
    empty.press("4⌫");
    expect(empty.values[0]).toBeNull();
    const had = row([["quick.grams", 30]]);
    had.press("⌫");
    expect(had.values[0]).toBe(0);
  });

  it("can be emptied after going on to another number and back", () => {
    const { tray, press, values } = row([["quick.grams", null], ["quick.grams", null]]);
    press("4");
    tray.go(1);
    tray.go(1);
    press("⌫");
    expect(values[0]).toBeNull();
  });

  it("keeps the point of a decimal while its digits are deleted", () => {
    const { press, values } = row([["label.grams", null]]);
    press("0.5⌫7");
    expect(values[0]).toBe(0.7);
  });
});

describe("leaving a number", () => {
  it("goes back to what it was when it's under the least it can be", () => {
    const { tray, press, values } = row([["body.year", 1988], ["body.height.cm", null]]);
    press("19");
    tray.go(1);
    expect(values[0]).toBe(1988);
    press("18");
    tray.go(1);
    expect(values[1]).toBeNull();
  });

  it("reads whole kilos typed without their tenth", () => {
    const { tray, press, values } = row([["body.weight", 83.6]]);
    press("82");
    expect(values[0]).toBe(8.2);
    tray.settle();
    expect(values[0]).toBe(82);
  });

  it("goes round the row, and the first press there starts that number", () => {
    const { tray, press, values } = row([["quick.kcal", null], ["quick.grams", null]]);
    press("640");
    tray.go(1);
    press("42");
    tray.go(1);
    expect(tray.at).toBe(0);
    press("5");
    expect(values).toEqual([5, 42]);
  });
});

describe("a real keyboard", () => {
  it("types the same keys, with the point skipped where it's fixed", () => {
    const { tray, values } = row([["body.weight", 83.6]]);
    for (const key of ["8", "2", ".", "4"]) expect(tray.hardwareKey(key)).toBe(true);
    expect(values[0]).toBe(82.4);
    tray.hardwareKey("ArrowUp");
    expect(values[0]).toBe(82.5);
    expect(tray.hardwareKey("a")).toBe(false);
  });
});

describe("a screen's number on the keys", () => {
  it("keeps its unit, unless that only repeats the name", () => {
    expect(keyNumber("flour", "Flour", dialSpec("recipe.grams", { label: "Flour", value: 200 }), 200).unit).toBe("g");
    expect(keyNumber("portions", "Portions", dialSpec("recipe.portions", { label: "Portions", value: 4 }), 4).unit).toBe("");
  });
});

describe("the line about a number", () => {
  it("is what the number comes to, its hint while it's empty, and nothing while it's half typed", () => {
    const spec = dialSpec("body.year", { label: "Birth year", value: null, hint: "Sets your burn", live: (year) => `Born ${year}` });
    const line = (value: number | null) => keyLine(keyNumber("year", "Born", spec, value), spec);
    expect(line(null)).toBe("Sets your burn");
    expect(line(19)).toBe("");
    expect(line(1990)).toBe("Born 1990");
  });
});

describe("which picker opens", () => {
  it("is the keys for every number the app has, and every one of them can go back to the wheel", () => {
    for (const id of Object.keys(DIAL_PRESETS) as DialId[]) expect(overPicker(id)).toBe("keys");
    expect(Object.keys(BEFORE_KEYS)).toEqual(Object.keys(PICKERS));
    expect(Object.keys(BEFORE_KEYS.over)).toEqual(Object.keys(PICKERS.over));
  });

  it("is the one a person saved where there is a choice, while it is offered", () => {
    const choice = { offer: ["keypad", "tape"], start: "keypad" } as const;
    expect(pickedFrom(choice, "tape")).toBe("tape");
    expect(pickedFrom(choice, null)).toBe("keypad");
    expect(pickedFrom(PICKERS.food, "tape")).toBe("keys");
  });
});
