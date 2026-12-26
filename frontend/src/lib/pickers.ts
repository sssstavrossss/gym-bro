// Which picker each number opens on a touch screen (README, *Picking a number*). Every picker the app has stays in the
// code; what opens where is a value here, so going back, or trying another, is a change to this file only.

import type { DialId } from "./dial";
import type { FoodPicker } from "./foodKeypad";
import type { SetPicker } from "./setDock";

/** A kind of number: the first word of its preset's id in lib/dial.ts ("body.height.cm" is a body number). */
export type NumberKind = DialId extends infer Id ? (Id extends `${infer Kind}.${string}` ? Kind : never) : never;

/** A place that has more than one picker: the ones it offers and the one it starts on. Its switch shows only with two or more. */
export interface Choice<Picker extends string> {
  offer: readonly Picker[];
  start: Picker;
}

export interface Pickers {
  /**
   * What opens over the screen when a number is tapped: "keys" is the app's number keys (NumberPopup.vue), "wheel" is
   * the number wheel (NumberDial.vue).
   */
  over: Record<NumberKind, "keys" | "wheel">;
  /** A food's amount, on its own screen: "keys" is the number keys with ×2 ½ + −, "keypad" the plain keypad, "tape" the gram tape. */
  food: Choice<FoodPicker>;
  /** The weigh-in, in its sheet: the number keys, or the wheel set into it (InlineDial.vue). */
  weighIn: "keys" | "wheel";
  /** The goal weight's sheet: its own keys, or a tap on the number opens what `over` says. */
  goal: "keys" | "over";
  /** Quick add: one run on the keys under its numbers, or a tap on a number opens what `over` says. */
  quick: "keys" | "over";
  /** A recipe's numbers: one run on the keys at the bottom of its form, or a tap on a number opens what `over` says. */
  recipe: "keys" | "over";
  /** A plan workout's sets, reps and rest: − and + with a tap on the number opening the keys, or − and + alone. */
  plan: "keys" | "steps";
  /** A live workout's set, on its dock: strips, the pad, or the number keys. */
  set: Choice<SetPicker>;
  /** The side the keys' + − and Next column is on: "left" mirrors it for a left thumb. */
  hand: "right" | "left";
}

export const PICKERS: Pickers = {
  over: {
    body: "keys", profile: "keys", label: "keys", food: "keys", recipe: "keys", quick: "keys", water: "keys", set: "keys", session: "keys", rest: "keys",
  },
  food: { offer: ["keys"], start: "keys" },
  weighIn: "keys",
  goal: "keys",
  quick: "keys",
  recipe: "keys",
  plan: "keys",
  set: { offer: ["strips", "pad", "keys"], start: "pad" },
  hand: "right",
};

/** Every number as it was picked before the keys. Copy a value from here to put one place back. */
export const BEFORE_KEYS: Pickers = {
  over: {
    body: "wheel", profile: "wheel", label: "wheel", food: "wheel", recipe: "wheel", quick: "wheel", water: "wheel", set: "wheel", session: "wheel", rest: "wheel",
  },
  food: { offer: ["keypad", "tape"], start: "keypad" },
  weighIn: "wheel",
  goal: "over",
  quick: "over",
  recipe: "over",
  plan: "steps",
  set: { offer: ["strips", "pad"], start: "pad" },
  hand: "right",
};

/** For tests of the pickers before the keys: `sessionStorage["gymbro-pickers"] = "before"` puts them back in that tab. */
const OVERRIDE_KEY = "gymbro-pickers";

export function pickers(): Pickers {
  try {
    if (sessionStorage.getItem(OVERRIDE_KEY) === "before") return BEFORE_KEYS;
  } catch { /* no storage: the app's own */ }
  return PICKERS;
}

/** The picker in use where there is a choice: the one this person saved, while it is offered. */
export function pickedFrom<Picker extends string>(choice: Choice<Picker>, saved: string | null | undefined): Picker {
  return choice.offer.find((picker) => picker === saved) ?? choice.start;
}

export function overPicker(id: DialId): "keys" | "wheel" {
  return pickers().over[id.slice(0, id.indexOf(".")) as NumberKind];
}
