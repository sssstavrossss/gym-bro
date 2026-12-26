// How a food's amount is picked on a touch screen (README, *The amount screen*): the number keys, the plain keypad
// (digits, "." and ⌫) or the tape; lib/pickers.ts says which of them are offered. The keys' rules are here;
// components/NumberKeys.vue and components/Keypad.vue draw the keys and FoodAmountView shows the one in use.

export const FOOD_PICKERS = ["keys", "keypad", "tape"] as const;
export type FoodPicker = (typeof FOOD_PICKERS)[number];

/** The keypad's rows, as on a phone's: 1 2 3 at the top, then ".", 0 and ⌫. */
export const KEYPAD_ROWS = [["1", "2", "3"], ["4", "5", "6"], ["7", "8", "9"], [".", "0", "⌫"]] as const;

/** One press onto a number typed as text: digits, "." and "⌫", capping the whole digits (a leading 0 doesn't count) and the decimals. */
export function typeInto(current: string, key: string, maxInt: number, decimals: number): string {
  if (key === "⌫") return current.length <= 1 ? "" : current.slice(0, -1);
  if (key === ".") return decimals < 1 || current.includes(".") ? current : `${current || "0"}.`;
  if (current.includes(".") && current.split(".")[1].length >= decimals) return current;
  if (!current.includes(".") && current.replace(/^0/, "").length >= maxInt) return current;
  return current === "0" ? key : current + key;
}

/**
 * The amount after a press. A fresh amount (the screen just opened, or a fast button set it) is replaced by the first
 * press: a digit starts it, "." starts "0." and ⌫ clears it to 0. After that, presses type onto it, and an amount
 * emptied by ⌫ reads 0.
 */
export function pressKey(current: string, key: string, fresh: boolean, maxInt: number, decimals: number): string {
  if (fresh) {
    if (key === "⌫") return "0";
    if (key === ".") return decimals < 1 ? "0" : "0.";
    return key;
  }
  return typeInto(current, key, maxInt, decimals) || "0";
}

/**
 * An amount after ×2, ½, + or −: never under 0, with the decimals its unit is typed in. Null when it has more digits
 * than the unit takes, as a press that has no room does nothing.
 */
export function amountAfter(value: number, maxInt: number, decimals: number): number | null {
  const rounded = Math.max(0, Math.round(value * 10 ** decimals) / 10 ** decimals);
  return rounded < 10 ** maxInt ? rounded : null;
}
