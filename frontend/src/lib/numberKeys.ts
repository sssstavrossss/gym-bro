// The number keys' rules (README, *Picking a number*): digits typed on the app's own keys, as on the food keypad. The
// first press starts a new number and the next ones type onto it. Nothing here draws or remembers: useNumberTray.ts holds
// a row of numbers, components/NumberKeys.vue draws the keys.

import { dialText, tidy, typedValue, type DialFormat, type DialSpec } from "./dial";
import { pressKey } from "./foodKeypad";

/** One number on the keys. */
export interface KeyNumber {
  key: string;
  name: string;
  /** Its name for a screen reader, where `name` needs the number beside it to make sense ("to"). */
  spoken?: string;
  /** Quieter words after its name, cut short where there is no room ("last 60"). */
  note?: string;
  unit: string;
  /** Null: no number yet, so `ghost` shows grey. */
  value: number | null;
  ghost: number;
  min: number;
  max: number;
  step: number;
  format: DialFormat;
  decimals: number;
}

/** A screen's number (`dialSpec`), as the keys take it, with the value it has now. A unit that only repeats the name is left out ("Portions 4"). */
export function keyNumber(key: string, name: string, spec: DialSpec, value: number | null): KeyNumber {
  const { ghost, min, max, step, format, decimals } = spec;
  const unit = spec.unit.toLowerCase() === name.toLowerCase() ? "" : spec.unit;
  return { key, name, unit, value, ghost: ghost ?? spec.value, min, max, step, format, decimals };
}

/** The line about a number as it is now: what it comes to, or its hint. */
export function keyLine(num: KeyNumber, spec: Pick<DialSpec, "hint" | "live">): string {
  if (num.value == null) return spec.hint ?? "";
  // A number half typed ("19" of a birth year) has nothing true to say yet.
  if (num.value < num.min) return "";
  return spec.live?.(num.value) ?? spec.hint ?? "";
}

/** The key left of 0, by what the number needs there. None: 0 is two keys wide. */
export type Corner = "." | "00" | "½" | null;
export function cornerKey(num: Pick<KeyNumber, "format" | "decimals">): Corner {
  switch (num.format) {
    case "clock": return "00";
    case "half": return "½";
    case "tenths": return null;
    case "num": return num.decimals > 0 ? "." : null;
  }
}

/** A number as the keys show it: "82.0" for tenths, "1:30", "2½", else every decimal it has, so nothing is hidden. */
export function keyText(num: Pick<KeyNumber, "format" | "step">, value: number): string {
  const exact = String(tidy(value, num.step));
  switch (num.format) {
    case "clock": return dialText(value, "clock", num.step);
    case "half": return Number.isInteger(value * 2) ? dialText(value, "half", num.step) : exact;
    case "tenths": return Number.isInteger(tidy(value * 10, num.step)) ? value.toFixed(1) : exact;
    case "num": return exact;
  }
}

/** The + and − keys' step: "2.5", ".5", ":30", "½". */
export function stepKeyText(num: Pick<KeyNumber, "format" | "step">): string {
  if (num.format === "clock") return dialText(num.step, "clock", num.step).replace(/^0:/, ":");
  if (num.format === "half" && num.step === 0.5) return "½";
  return String(num.step).replace(/^0\./, ".");
}

/** What is typed onto a number so far, and the number it makes. */
export interface Typed { text: string; value: number }

/**
 * One press. `typed` null starts the number again, and so does a digit that would take a time over the most it can be: a
 * rest's three digits have no room for a fourth, so "200" typed over 1:30 is 2:00. Null back: the key does nothing (over
 * the top, or no room for it).
 */
export function pressNumberKey(num: KeyNumber, typed: string | null, key: string): Typed | null {
  const now = typed ?? "";
  const rubbed = key === "⌫";
  let text: string;
  if (num.format === "num") text = pressKey(now, key, typed === null, String(Math.floor(num.max)).length, num.decimals);
  else if (key === "½") text = now.endsWith(".5") ? now.slice(0, -2) : `${now || "0"}.5`;
  else if (now.endsWith(".5")) {
    if (!rubbed) return null;
    text = now.slice(0, -2);
  } else text = rubbed ? now.slice(0, -1) : (now + key).replace(/^0+/, "");
  if (!rubbed && num.format === "num" && typed !== null && text === now) return null;
  const value = typedNumber(num, text);
  if (value != null && value <= num.max) return { text, value };
  return num.format === "clock" && typed && /^[1-9]$/.test(key) ? pressNumberKey(num, null, key) : null;
}

/** Null: no such number (a time with more than six digits). */
function typedNumber(num: KeyNumber, text: string): number | null {
  if (num.format === "tenths") return Number(text || "0") / 10;
  return typedValue(text || "0", num.format);
}

/** The number being typed as it reads: "8." keeps its point, the others show the number the digits make. */
export function typedText(num: KeyNumber, text: string): string {
  return num.format === "num" ? text || "0" : keyText(num, typedNumber(num, text) ?? 0);
}

/**
 * What a number becomes when it is left. One typed under its least goes back to `before`, unless it is whole kilos typed
 * without their tenth: 82 is 8.2 as it's typed, and 82.0 kg once it's left.
 */
export function leftNumber(num: KeyNumber, before: number | null): number | null {
  if (num.value == null || num.value >= num.min) return num.value;
  const whole = tidy(num.value * 10, 0.1);
  return num.format === "tenths" && whole >= num.min && whole <= num.max ? whole : before;
}

/** One step up or down, held inside the number's range. */
export function stepped(num: KeyNumber, by: 1 | -1): number {
  const next = tidy((num.value ?? num.ghost) + by * num.step, num.step);
  return Math.min(num.max, Math.max(num.min, next));
}
