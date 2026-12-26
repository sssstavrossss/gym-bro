import type { UnitChoice } from "./foodAmount";

/**
 * The amount tape's rules (README *The amount screen*), in one place so a setting changes values, not logic.
 *
 * The amount is a weight (g, ml, or oz with Food set to oz) on a tape that slides under a needle. What one tick is
 * worth follows the food: about `ticksPerHelping` ticks make a helping, so oil goes by 1 g, an egg by 2 g, chicken by
 * 10 g and a 500 ml beer by 25 ml, and every food's tape looks the same. A food with no weight at all (nutrients per
 * serving, a recipe portion logged without one) counts in halves instead.
 */
export const FOOD_TAPE = {
  /** A tick is the largest of these that fits `ticksPerHelping` times into a helping. */
  steps: { metric: [1, 2, 5, 10, 25, 50], oz: [0.1, 0.25, 0.5, 1, 2] },
  ticksPerHelping: 15,
  /** A tick every `px`; a longer one every `midEvery` ticks and a number every `labelEvery`. */
  px: 12,
  midEvery: 5,
  labelEvery: 10,
  /** Counting servings or portions: halves, a longer tick and a number on every whole one. */
  count: { step: 0.5, px: 34, midEvery: 2, labelEvery: 2 },
  /** The food's size is marked at 1, 2, 3… of it while the marks are at least this far apart. */
  markMinPx: 60,
  marksUpTo: 20,
  /** Fast buttons: last time, then these many of each size; a food with no size gets these shares of a helping. */
  fastCounts: [1, 2],
  fastShares: [0.5, 1, 2],
  /** The tape's far end, in the shown unit. */
  max: { metric: 5000, oz: 176, count: 99 },
  /**
   * A food with no size of its own (#265) gets a usual helping by words in its name (Norwegian and English, matched
   * at the start of a word); it starts there, marks it and ticks by it. Anything else counts a helping as `fallback`.
   */
  typical: [
    { words: ["olje", "oil"], grams: 10 },
    { words: ["smør", "butter", "margarin"], grams: 10 },
    { words: ["salt", "krydder", "pepper"], grams: 2 },
    { words: ["sukker", "sugar", "honning", "honey", "syltetøy", "jam"], grams: 15 },
    { words: ["ost", "cheese"], grams: 20 },
    { words: ["øl", "beer", "pils"], grams: 500 },
    { words: ["melk", "milk", "juice", "vann", "water", "brus"], grams: 250 },
    { words: ["kylling", "chicken", "kjøtt", "meat", "biff", "beef", "laks", "salmon", "fisk", "fish", "torsk", "cod"], grams: 150 },
    { words: ["ris", "rice", "pasta", "spagetti", "spaghetti", "poteter", "potatoes"], grams: 180 },
  ],
  fallback: 100,
} as const;

/** On the number keys the buttons are this many of the tape's, then this many amounts the food was logged at before. */
export const FOOD_KEYS = { fast: 2, earlier: 3 } as const;

export interface TapeScale {
  /** One tick, in the shown unit. */
  tick: number;
  /** Pixels per shown unit. */
  ppu: number;
  mid: number;
  major: number;
  max: number;
}

export interface TapeMark {
  key: string;
  value: number;
  label: string;
}

export interface FastAmount {
  id: string;
  label: string;
  /** Quieter, after the label: the weight of a count ("112 g") or "last time". */
  detail: string;
  /** In the shown unit. */
  value: number;
}

/** A size on the tape: its words for a count ("1 stk", "2 slices") and its weight in the shown unit. */
export interface TapeSize {
  unit: string;
  name: (count: number) => string;
  each: number;
}

const isWeight = (unit: string) => unit === "g" || unit === "ml";
const round = (value: number, places = 2) => Math.round(value * 10 ** places) / 10 ** places;

/** The usual helping in grams for a food with no size, by the words in its name; null when none matches. */
export function typicalGrams(...names: (string | null | undefined)[]): number | null {
  const text = names.filter(Boolean).join(" ").toLocaleLowerCase();
  if (!text) return null;
  const row = FOOD_TAPE.typical.find((item) => item.words.some((word) => new RegExp(`(^|[^\\p{L}])${word}`, "u").test(text)));
  return row ? row.grams : null;
}

/** The tape for a helping in the shown unit; `count` for servings or portions with no weight. */
export function tapeScale(helping: number, kind: "metric" | "oz" | "count"): TapeScale {
  if (kind === "count") {
    const { step, px, midEvery, labelEvery } = FOOD_TAPE.count;
    return { tick: step, ppu: px / step, mid: step * midEvery, major: step * labelEvery, max: FOOD_TAPE.max.count };
  }
  const steps = FOOD_TAPE.steps[kind];
  const target = helping / FOOD_TAPE.ticksPerHelping;
  const tick = [...steps].reverse().find((step) => step <= target) ?? steps[0];
  return { tick, ppu: FOOD_TAPE.px / tick, mid: round(tick * FOOD_TAPE.midEvery), major: round(tick * FOOD_TAPE.labelEvery), max: FOOD_TAPE.max[kind] };
}

/** A value on the tape: the nearest tick, never below 0. */
export function snapTo(value: number, tick: number): number {
  return Math.max(0, round(Math.round(value / tick) * tick));
}

/**
 * The food's sizes with a weight (pieces, servings, the person's own servings): the unit logged last time first,
 * then a piece, then a serving, then own servings in their order.
 */
export function sizesFirst(units: readonly UnitChoice[], lastUnit?: string | null): UnitChoice[] {
  const rank = (unit: UnitChoice) => (unit.unit === lastUnit ? 0 : unit.unit === "piece" ? 1 : unit.unit === "serving" ? 2 : 3);
  return units.filter((unit) => !isWeight(unit.unit) && unit.gramsEach).sort((a, b) => rank(a) - rank(b));
}

/**
 * Marks on the tape: 1, 2, 3… of the first size while they sit `markMinPx` apart (a food with no size: its usual
 * helping, "usual"), and last time ("2 stk · last" when it lands on one).
 */
export function tapeMarks(scale: TapeScale, size: TapeSize | null, usual: number | null, last: number | null): TapeMark[] {
  const marks: TapeMark[] = [];
  if (size && size.each * scale.ppu >= FOOD_TAPE.markMinPx) {
    for (let n = 1; n <= FOOD_TAPE.marksUpTo; n++) marks.push({ key: `size${n}`, value: snapTo(n * size.each, scale.tick), label: `${n} ${size.name(n)}` });
  } else if (!size && usual != null) {
    marks.push({ key: "usual", value: snapTo(usual, scale.tick), label: "usual" });
  }
  if (last != null) {
    const same = marks.find((mark) => Math.abs(mark.value - last) < scale.tick / 2);
    if (same) same.label = `${same.label} · last`;
    else marks.push({ key: "last", value: snapTo(last, scale.tick), label: "last" });
  }
  return marks;
}

/**
 * Fast buttons under the tape: last time first ("2 stk · last time", "170 g · last time"), then 1 and 2 of each size
 * with its weight ("1 stk · 56 g"); a food with no size gets ½, 1 and 2 of a helping, and a counted food 1 and 2.
 * One that says the same as last time is left out.
 */
export function fastAmounts(options: {
  sizes: readonly TapeSize[];
  /** Last time, in the shown unit, and in its own words when it was a size ("2 stk"). */
  last: { value: number; label: string } | null;
  helping: number;
  tick: number;
  /** The shown unit's word: "g", "ml", "oz", or the serving's word when counting. */
  unitWord: string;
  counting: boolean;
}): FastAmount[] {
  const { sizes, last, helping, tick, unitWord, counting } = options;
  const word = (value: number) => `${round(value, 1)} ${unitWord}`;
  const out: FastAmount[] = [];
  if (counting) {
    for (const n of FOOD_TAPE.fastCounts) out.push({ id: `count:${n}`, label: `${n} ${unitWord}`, detail: "", value: n });
  } else if (sizes.length) {
    for (const size of sizes) {
      for (const n of FOOD_TAPE.fastCounts) {
        out.push({ id: `${size.unit}:${n}`, label: `${n} ${size.name(n)}`, detail: word(snapWeight(n * size.each, unitWord)), value: snapWeight(n * size.each, unitWord) });
      }
    }
  } else {
    for (const share of FOOD_TAPE.fastShares) {
      const value = snapTo(share * helping, tick);
      if (value > 0 && !out.some((item) => item.value === value)) out.push({ id: `share:${share}`, label: word(value), detail: "", value });
    }
  }
  if (!last) return out;
  const lead: FastAmount = { id: "last", label: last.label, detail: "last time", value: last.value };
  return [lead, ...out.filter((item) => !sameAmount(item, last))];
}

/**
 * The buttons over the number keys: ×2 and ½ are keys there, so the shares of a helping make room for the amounts this
 * food was logged at before. An amount already on a button isn't offered twice.
 */
export function keyAmounts(fast: readonly FastAmount[], earlier: readonly { value: number; label: string }[]): FastAmount[] {
  const out = fast.filter((item) => !item.id.startsWith("share:")).slice(0, FOOD_KEYS.fast);
  const most = out.length + FOOD_KEYS.earlier;
  for (const { value, label } of earlier) {
    if (out.length < most && !out.some((item) => sameAmount(item, { value, label }))) out.push({ id: `earlier:${label}`, label, detail: "", value });
  }
  return out;
}

/** A size's button is to the whole gram and a logged one isn't, so 1 stk of 56 g and of 56.4 g are the same by name. */
function sameAmount(a: { value: number; label: string }, b: { value: number; label: string }): boolean {
  return a.label === b.label || Math.abs(a.value - b.value) < 1e-6;
}

/** A size's weight to a whole gram or ml, or a tenth of an ounce. */
function snapWeight(value: number, unitWord: string): number {
  return unitWord === "g" || unitWord === "ml" ? Math.round(value) : round(value, 1);
}
