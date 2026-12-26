// Which picker each number opens on a touch screen (README, *Picking a number*). Every picker the app has stays in the
// code; what opens where is a value here, so going back, or trying another, is a change to this file only.

import type { DialId } from "./dial";

/** A kind of number: the first word of its preset's id in lib/dial.ts ("body.height.cm" is a body number). */
export type NumberKind = DialId extends infer Id ? (Id extends `${infer Kind}.${string}` ? Kind : never) : never;

export interface Pickers {
  /**
   * What opens over the screen when a number is tapped: "keys" is the app's number keys (NumberPopup.vue), "wheel" is
   * the number wheel (NumberDial.vue).
   */
  over: Record<NumberKind, "keys" | "wheel">;
  /** The side the keys' + − and Next column is on: "left" mirrors it for a left thumb. */
  hand: "right" | "left";
}

export const PICKERS: Pickers = {
  over: {
    body: "keys", profile: "keys", label: "keys", food: "keys", recipe: "keys", quick: "keys", water: "keys", set: "keys", session: "keys", rest: "keys",
  },
  hand: "right",
};

/** Every number as it was picked before the keys. Copy a value from here to put one place back. */
export const BEFORE_KEYS: Pickers = {
  over: {
    body: "wheel", profile: "wheel", label: "wheel", food: "wheel", recipe: "wheel", quick: "wheel", water: "wheel", set: "wheel", session: "wheel", rest: "wheel",
  },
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

export function overPicker(id: DialId): "keys" | "wheel" {
  return pickers().over[id.slice(0, id.indexOf(".")) as NumberKind];
}
