// Every kind of number in the app is one preset here: its unit, its range, our step and two or three others the person
// can pick. A screen asks for a preset and adds what only it knows (the label, a hint, the value now); it never sets
// steps of its own. The picker that opens (README, *Picking a number*) is lib/pickers.ts's choice: the number keys
// (lib/numberKeys.ts, components/NumberPopup.vue), or the number wheel ("the arc", components/NumberDial.vue), numbers
// on a ring round a ✓ on a dark scrim, whose maths are here. The step a person picks on the wheel is remembered per
// preset (state/dialSteps.ts).

import type { ExerciseItem } from "./exercises";
import { BAR_KG, EZ_BAR_KG } from "./warmup";
import { REST, restSeconds, type SetField } from "./workout";

/** "tenths" always has one decimal, so its point needs no key: on the number keys 824 is 82.4. */
export type DialFormat = "num" | "clock" | "half" | "tenths";

export interface DialPreset {
  unit: string;
  min: number;
  max: number;
  /** The steps offered, smallest first. One step means no step chips. */
  steps: readonly number[];
  /** Our pick, until the person picks another. */
  step: number;
  format?: DialFormat;
  /** Where the wheel starts when there is no value yet. */
  start?: number;
  /** Decimals that can be typed on the number keys, when finer than the steps: a scale's 22.5 kg dumbbell, 37.5 g. */
  decimals?: number;
}

export const DIAL_PRESETS = {
  // Body
  // A weigh-in is kept to a tenth of the unit shown, and so is a goal, which moves in halves and wholes.
  "body.weight": { unit: "kg", min: 30, max: 300, steps: [0.1, 0.5, 1], step: 0.1, format: "tenths", start: 80 },
  "body.weight.lb": { unit: "lb", min: 66.2, max: 661.3, steps: [0.1, 0.5, 1, 5], step: 0.1, format: "tenths", start: 175 },
  "body.goal": { unit: "kg", min: 30, max: 300, steps: [0.5, 1, 5], step: 0.5, format: "tenths", start: 75 },
  "body.goal.lb": { unit: "lb", min: 66.2, max: 661.3, steps: [1, 5, 10], step: 1, format: "tenths", start: 165 },
  // A profile: birth year (its range set by this year), height, and the exact macro settings.
  "body.year": { unit: "", min: 1920, max: 2020, steps: [1, 5, 10], step: 1, start: 1990 },
  "body.height.cm": { unit: "cm", min: 100, max: 250, steps: [0.5, 1, 5], step: 1, start: 170 },
  "body.height.ft": { unit: "ft", min: 3, max: 8, steps: [1], step: 1, start: 5 },
  "body.height.in": { unit: "in", min: 0, max: 11.5, steps: [0.5, 1], step: 1, format: "half", start: 7 },
  "profile.protein": { unit: "g/kg", min: 1.2, max: 3, steps: [0.1], step: 0.1, start: 2 },
  "profile.fat": { unit: "%", min: 15, max: 40, steps: [5], step: 5, start: 25 },
  // A food's label, per 100 g (to 1,200 kcal, 100 g) or per serving (to 10,000 kcal, 1,000 g): the screen sets the top.
  "label.kcal": { unit: "kcal", min: 0, max: 10000, steps: [1, 10, 50, 100], step: 1, start: 100 },
  "label.grams": { unit: "g", min: 0, max: 1000, steps: [0.1, 1, 5, 10], step: 1, start: 0, decimals: 2 },
  // Food and water
  // An amount is never 0. Ounces (and fl oz) keep a decimal; pieces, servings and portions go in halves.
  "food.grams": { unit: "g", min: 1, max: 10000, steps: [1, 5, 10, 50], step: 5, start: 100, decimals: 1 },
  "food.ml": { unit: "ml", min: 1, max: 10000, steps: [5, 10, 50, 100], step: 10, start: 250, decimals: 1 },
  "food.oz": { unit: "oz", min: 0.1, max: 352, steps: [0.1, 0.5, 1], step: 0.5, start: 3.5, decimals: 2 },
  "food.pieces": { unit: "pieces", min: 0.5, max: 50, steps: [0.5, 1], step: 1, format: "half", start: 1 },
  // A recipe: its portions, and its finished weight (optional, so 0 leaves it out), in grams or ounces.
  "recipe.portions": { unit: "portions", min: 0.5, max: 100, steps: [0.5, 1], step: 1, format: "half", start: 4 },
  "recipe.grams": { unit: "g", min: 0, max: 10000, steps: [10, 50, 100, 500], step: 50, start: 1000, decimals: 1 },
  "recipe.oz": { unit: "oz", min: 0, max: 352, steps: [0.5, 1, 5, 10], step: 1, start: 35 },
  // Quick Add: calories (0 works them out from the macros) and a macro's grams, to the half gram.
  "quick.kcal": { unit: "kcal", min: 0, max: 10000, steps: [1, 10, 50, 100], step: 10, start: 300 },
  "quick.grams": { unit: "g", min: 0, max: 1000, steps: [0.5, 1, 5, 10], step: 1, start: 20 },
  "water.ml": { unit: "ml", min: 0, max: 3000, steps: [50, 100, 250], step: 250, start: 250 },
  // A set's load, by the kit
  "set.kg.barbell": { unit: "kg", min: 0, max: 500, steps: [1.25, 2.5, 5, 10], step: 2.5, start: 20 },
  "set.kg.dumbbell": { unit: "kg", min: 0, max: 100, steps: [1, 2, 4], step: 2, start: 10, decimals: 2 },
  "set.kg.kettlebell": { unit: "kg", min: 0, max: 100, steps: [2, 4], step: 4, start: 16, decimals: 2 },
  "set.kg.machine": { unit: "kg", min: 0, max: 500, steps: [1, 2.5, 5], step: 2.5, start: 20, decimals: 2 },
  "set.kg.body": { unit: "kg", min: 0, max: 200, steps: [1.25, 2.5, 5], step: 2.5, start: 0 },
  // The rest of a set
  "set.reps": { unit: "reps", min: 0, max: 200, steps: [1], step: 1, start: 8 },
  "set.rir": { unit: "RIR", min: 0, max: 10, steps: [1], step: 1, start: 2 },
  "set.seconds": { unit: "min", min: 0, max: 7200, steps: [1, 5, 15, 60], step: 5, format: "clock", start: 60 },
  "set.metres": { unit: "m", min: 0, max: 50000, steps: [10, 50, 100, 500], step: 100, start: 1000 },
  // A workout logged as just the session: how long it took, in minutes (Log it, and a plan workout's usual time).
  "session.minutes": { unit: "min", min: 5, max: 600, steps: [1, 5, 15], step: 5, start: 45 },
  // Its distance, optional, for a run or a ride (Log it): the six-week review compares pace.
  "session.km": { unit: "km", min: 0.1, max: 200, steps: [0.1, 0.5, 1], step: 0.1, start: 5, decimals: 2 },
  // Rest between sets: a heavy leg lift starts longer and moves in bigger steps than an arm curl.
  "rest.heavy": { unit: "min", min: 0, max: 600, steps: [15, 30, 60], step: 30, format: "clock", start: 180 },
  "rest.compound": { unit: "min", min: 0, max: 600, steps: [15, 30, 60], step: 15, format: "clock", start: 120 },
  "rest.isolation": { unit: "min", min: 0, max: 600, steps: [5, 15, 30], step: 15, format: "clock", start: 90 },
} as const satisfies Record<string, DialPreset>;

export type DialId = keyof typeof DIAL_PRESETS;

/** Everything a picker needs for one number. */
export interface DialSpec {
  id: DialId;
  label: string;
  hint?: string;
  /** A small icon before the hint (the gauge before reps in reserve's). */
  hintIcon?: string;
  unit: string;
  value: number;
  /** What the number keys show grey while there is no number yet, and count + and − from; null once there is one. */
  ghost: number | null;
  min: number;
  max: number;
  steps: readonly number[];
  step: number;
  /** Decimals that can be typed on the number keys. */
  decimals: number;
  /** Where a step the person picks is kept: the preset, or one food on it (`foodStepKey`). */
  stepKey: string;
  format: DialFormat;
  /** A line that follows the number as it changes ("0.3 kg under trend", "150 g · 248 kcal"). */
  live?: (value: number) => string;
  /** A number to go back to besides where it opened, named ("Usual 1:45"): a chip in the hint's place. */
  back?: { label: string; value: number };
}

/**
 * One number to pick: the preset plus what the screen knows. `value` null has no number yet: the wheel starts at
 * `start`, the screen's own or the preset's, and the keys show the screen's own, else 0 (or the preset's where 0 can't be).
 * `remembered` is the step this person last kept (under `stepKey`); it wins while it is still one on offer. Else
 * `step`, the screen's natural step for this number (a food's, `helpingStep`), when the preset offers it; else ours.
 */
export function dialSpec(
  id: DialId,
  what: {
    label: string; hint?: string; hintIcon?: string; value: number | null; start?: number; min?: number; max?: number; live?: (value: number) => string; unit?: string;
    step?: number | null; stepKey?: string; back?: { label: string; value: number };
  },
  remembered: number | null = null,
): DialSpec {
  const preset: DialPreset = DIAL_PRESETS[id];
  const min = what.min ?? preset.min;
  const max = what.max ?? preset.max;
  const value = clamp(what.value ?? what.start ?? preset.start ?? min, min, max);
  return {
    id,
    label: what.label,
    hint: what.hint,
    hintIcon: what.hintIcon,
    // A word only, never the steps: a serving's name ("slice"), or fl oz on the ounce wheel.
    unit: what.unit ?? preset.unit,
    value,
    ghost: what.value != null ? null : what.start != null || min > 0 ? value : 0,
    min,
    max,
    steps: preset.steps,
    step: remembered != null && preset.steps.includes(remembered) ? remembered : what.step != null && preset.steps.includes(what.step) ? what.step : preset.step,
    stepKey: what.stepKey ?? id,
    decimals: preset.decimals ?? Math.max(...preset.steps.map(places)),
    format: preset.format ?? "num",
    live: what.live,
    back: what.back,
  };
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const places = (n: number) => (String(n).split(".")[1] ?? "").length;

/** Rounds away float dust: 0.1 + 0.2 is 0.3 here. */
export function tidy(n: number, step: number): number {
  return +n.toFixed(Math.max(places(step), 2));
}

/**
 * The values on the wheel are whole steps from the value it opened on (or the value when the step changed), down to the
 * minimum and up to the maximum, so changing the step never moves the value. Index 0 is the lowest.
 */
export interface Wheel { first: number; step: number; count: number }
export function wheel(anchor: number, step: number, min: number, max: number): Wheel {
  const first = tidy(anchor - Math.floor((anchor - min) / step + 1e-9) * step, step);
  const count = Math.max(1, Math.floor((max - first) / step + 1e-9) + 1);
  return { first, step, count };
}
export const valueAt = (w: Wheel, index: number): number => tidy(w.first + clamp(Math.round(index), 0, w.count - 1) * w.step, w.step);
/** The index of the step nearest a value. */
export const indexOf = (w: Wheel, value: number): number => clamp(Math.round((value - w.first) / w.step), 0, w.count - 1);

/** "1:30" for a clock, "2½" for halves, else the number with as many decimals as the finer of the step and the anchor. */
export function dialText(value: number, format: DialFormat, step: number, anchor = value): string {
  if (format === "clock") {
    const s = Math.round(value);
    return s >= 3600
      ? `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`
      : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }
  if (format === "half") {
    const whole = Math.floor(value + 1e-9);
    const half = value - whole >= 0.5 - 1e-9 ? "½" : "";
    return whole ? `${whole}${half}` : half || "0";
  }
  // 83.65 picked on the 0.05 step keeps its two decimals on the 0.1 step; 100 on the 2.5 step stays "100".
  const decimals = Math.min(2, Math.max(places(step), places(tidy(anchor, step))));
  return step < 1 && !Number.isInteger(step * 2) ? value.toFixed(decimals) : String(tidy(value, step));
}

/** A step chip's words: "15 s", "1 min", "½", "2.5". */
export function stepText(step: number, format: DialFormat): string {
  if (format === "clock") return step >= 60 ? `${step / 60} min` : `${step} s`;
  if (format === "half" && step === 0.5) return "½";
  return String(step);
}

// The ring: the value picked sits at the top, the others round it, smaller and fainter little by little towards the ends.
export const ARC_RADIUS = 170;
/** Degrees between numbers: longer numbers sit further apart, so 83.65 has the room 1:30 has. */
export function arcGap(text: string): number {
  const n = text.length;
  return n <= 3 ? 20 : n === 4 ? 22 : n === 5 ? 27 : 31;
}
/** Where a number `offset` steps from the middle sits on the ring, and how big and faint it is. */
export function arcPlace(offset: number, gap: number, radius = ARC_RADIUS): { x: number; y: number; scale: number; opacity: number } {
  const angle = offset * gap;
  const rad = (angle * Math.PI) / 180;
  const t = Math.min(1, Math.abs(angle) / 84);
  return {
    x: radius * Math.sin(rad),
    y: -radius * Math.cos(rad),
    scale: 0.5 + 0.85 * (1 - t) ** 1.3,
    opacity: Math.abs(angle) > 88 ? 0 : Math.max(0, 1 - 0.9 * t ** 1.1),
  };
}
/** How many steps a tap `x` px from the ring's middle is, for a tap that goes to the number tapped. */
export function arcSteps(x: number, gap: number, radius = ARC_RADIUS): number {
  return Math.round((Math.asin(clamp(x / radius, -1, 1)) * 180) / Math.PI / gap);
}

/**
 * Digits typed on a keyboard while the wheel is open: a number, or for a clock digits read from the right (230 → 2:30),
 * like a microwave. Null when it isn't a number yet.
 */
export function typedValue(text: string, format: DialFormat): number | null {
  const trimmed = text.trim().replace(",", ".");
  if (format === "clock") {
    if (!/^\d{1,6}$/.test(trimmed)) return null;
    const digits = trimmed.padStart(6, "0");
    return Number(digits.slice(0, 2)) * 3600 + Number(digits.slice(2, 4)) * 60 + Number(digits.slice(4));
  }
  if (!/^\d+(\.\d*)?$/.test(trimmed)) return null;
  return Number(trimmed);
}

// ---- Training ----

/** The load preset for the kit. */
export function loadDial(equipment: string | null | undefined): DialId {
  switch (equipment) {
    case "barbell": case "ez-bar": return "set.kg.barbell";
    case "dumbbell": return "set.kg.dumbbell";
    case "kettlebell": return "set.kg.kettlebell";
    case "bodyweight": case "none": return "set.kg.body";
    default: return "set.kg.machine";
  }
}

/**
 * What a set's kg means, by the kit, said on the kg wheel's hint line (README *Picking the numbers*): a bar's weight is
 * the whole bar, the bar included, as the plate maths and the warm-ups count it; a dumbbell's is one of them.
 */
export const LOAD_MEANS: Readonly<Partial<Record<string, string>>> = {
  barbell: `Total, with the ${BAR_KG} kg bar`,
  "ez-bar": `Total, with the ${EZ_BAR_KG} kg bar`,
  dumbbell: "One dumbbell",
};

/** "Total, with the 20 kg bar" on a barbell; nothing where the kit says it already (a machine's stack). */
export function loadMeaning(equipment: string | null | undefined): string | undefined {
  return equipment ? LOAD_MEANS[equipment] : undefined;
}

type RestItem = Pick<ExerciseItem, "category" | "mechanic" | "measure" | "primaryMuscles" | "equipment">;

/** The rest preset, by the rest's group (lib/workout `restSeconds`): 3:00 heavy lifts, 2:30 other compounds, else shorter. */
export type RestDialId = "rest.heavy" | "rest.compound" | "rest.isolation";
export function restDial(item: RestItem | null | undefined): RestDialId {
  const seconds = item ? restSeconds(item) : REST.isolation;
  return seconds >= REST.heavy ? "rest.heavy" : seconds >= REST.compound ? "rest.compound" : "rest.isolation";
}

/** The preset for one field of a set. */
export function fieldDial(field: SetField, equipment: string | null | undefined): DialId {
  switch (field) {
    case "kg": return loadDial(equipment);
    case "reps": return "set.reps";
    case "rir": return "set.rir";
    case "seconds": return "set.seconds";
    case "metres": return "set.metres";
  }
}

/** A weigh-in's or a goal's wheel, in the unit the person shows weights in. */
export function weightDial(kind: "weight" | "goal", unit: "kg" | "lb"): DialId {
  if (kind === "weight") return unit === "lb" ? "body.weight.lb" : "body.weight";
  return unit === "lb" ? "body.goal.lb" : "body.goal";
}

/** Quick Add's wheel for a field: calories, or a macro's grams. */
export function quickDial(field: "kcal" | "p" | "f" | "c"): DialId {
  return field === "kcal" ? "quick.kcal" : "quick.grams";
}

/** An amount's wheel by the unit it is shown in: "g", "ml", "oz", "fl oz", or a count (a piece, a serving, a portion). */
export function amountDial(shown: string, count: boolean): DialId {
  if (count) return "food.pieces";
  if (shown === "oz" || shown === "fl oz") return "food.oz";
  return shown === "ml" ? "food.ml" : "food.grams";
}

/**
 * A food's natural step: the one on offer closest to half its helping (the smaller of two as close), so a helping is
 * two turns. Butter's 10 g goes by 5, a 150 g chicken portion by 50, a 3 g teaspoon by 1. Null with no helping.
 */
export function helpingStep(steps: readonly number[], helping: number | null | undefined): number | null {
  if (!(helping != null && helping > 0) || !steps.length) return null;
  const half = helping / 2;
  return steps.reduce((best, step) => (Math.abs(step - half) < Math.abs(best - half) - 1e-9 ? step : best), steps[0]);
}

/** Where the step picked for one food is kept: each food has its own, so butter on 1 g leaves rice alone. */
export function foodStepKey(id: DialId, foodId: string | null | undefined): string {
  return foodId ? `${id}:${foodId}` : id;
}

/** The number `by` along a row of `count` on the wheel (`openDialRow`), round from the last to the first and back. */
export function alongRow(at: number, by: number, count: number): number {
  if (count <= 0) return 0;
  return (((at + by) % count) + count) % count;
}
