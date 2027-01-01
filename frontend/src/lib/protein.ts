// Protein on Home's Training card (docs/training.md → Training card pages): This week's tile and its weeks as bars. The
// API works each week out (`weeks[].protein`); this only words and places it.
import type { CardWeek, WeekProtein } from "../api";
import { addDays, dayMonth, weekdayShort } from "./dates";
import { formatDecimal, int } from "./format";
import { NO_FULL_DAY } from "./progressCard";
import type { LineWeek } from "./proteinLine";
import type { WeekBar } from "./trainingCard";
import { NUMBERS, weekStart, type TrainingNumbers } from "./trainingNumbers";

/** Whether any week says how its protein went. An answer saved before it was sent has none. */
export const hasProtein = (weeks: readonly CardWeek[]) => weeks.some((week) => week.protein);

/** Each week with protein, as the chart's line reads it. */
export const lineWeeks = (weeks: readonly CardWeek[]): LineWeek[] => weeks.flatMap((week) =>
  (week.protein ? [{ start: week.start, grams: week.protein.grams, target: week.protein.target }] : []));

/** A week's average reached: at `proteinHit` of its target or more, as a day is. */
export const reached = (protein: WeekProtein, numbers: TrainingNumbers = NUMBERS) =>
  protein.grams != null && protein.grams >= protein.target * numbers.review.proteinHit;

const perKg = (protein: WeekProtein) => (protein.perKg == null ? "" : `${formatDecimal(protein.perKg, 1)} g/kg`);
/** Why a week has no average: this week's days aren't over, an older one had too few. */
const whyNone = (current: boolean) => (current ? NO_FULL_DAY : "not enough logged");

/** A week's bar day: its state from the server, and how tall it stands. */
export interface TileDay { state: WeekProtein["days"][number]["state"]; letter: string; px: number }

export interface ProteinTileText {
  value: string;
  /** Beside the value: per kg, or why there's no average. */
  sub: string;
  target: string;
  /** The dashed target's height over the bars' foot; null without one. */
  targetPx: number | null;
  days: TileDay[];
  label: string;
}

/**
 * This week's protein tile for the shown week: the average, per kg and target, and seven day bars under the target, the
 * week's first day first. `current` is the week still going. A week before the first target has nothing to say.
 */
export function proteinTile(start: string, protein: WeekProtein | null, current: boolean, height: number): ProteinTileText {
  const target = protein?.target ?? null;
  // The tallest day sets the scale, with the target a little under the top.
  const top = Math.max((target ?? 0) * 1.12, ...(protein?.days ?? []).map((day) => day.grams ?? 0), 1);
  const px = (grams: number) => Math.round((grams / top) * height);
  const states = protein?.days ?? Array.from({ length: 7 }, () => ({ grams: null, state: "none" as const }));
  const days = states.map((day, at) => ({
    state: day.state,
    letter: weekdayShort(addDays(start, at)).charAt(0),
    px: day.state === "hit" || day.state === "short" || day.state === "today" ? px(day.grams ?? 0) : 0,
  }));
  const grams = protein?.grams ?? null;
  const sub = protein && grams != null ? perKg(protein) : whyNone(current);
  const logged = states.filter((day) => day.state === "hit" || day.state === "short").length;
  const hit = states.filter((day) => day.state === "hit").length;
  const aim = target == null ? null : grams == null ? `target ${int(target)} g a day` : `${int(grams)} of ${int(target)} g a day`;
  const label = ["Protein", aim, sub, target == null || !logged ? null : `reached on ${hit} of ${logged} ${logged === 1 ? "day" : "days"} logged`]
    .filter(Boolean).join(", ");
  return {
    value: grams == null ? "–" : `${int(grams)} g`,
    sub,
    target: target == null ? "" : `target ${int(target)} g`,
    targetPx: target == null ? null : px(target),
    days,
    label,
  };
}

/** The weeks that overlap the window as bars, each against its own target. */
export function proteinBars(weeks: readonly CardWeek[], from: string, to: string, today: string, numbers: TrainingNumbers = NUMBERS): WeekBar[] {
  const first = weekStart(from, numbers);
  return weeks
    .filter((week) => week.protein && week.start >= first && week.start <= to)
    .map((week) => ({
      start: week.start,
      value: week.protein!.grams ?? 0,
      target: week.protein!.target,
      met: reached(week.protein!, numbers),
      now: week.start === weekStart(today, numbers),
    }));
}

/** A held week on the protein chart: "Week of 7 Dec · 148 g a day, 1.8 g/kg". */
export function proteinWords(start: string, protein: WeekProtein | null | undefined, current: boolean): string {
  const grams = protein?.grams;
  const said = protein && grams != null ? [`${int(grams)} g a day`, perKg(protein)].filter(Boolean).join(", ") : whyNone(current);
  return `Week of ${dayMonth(start)} · ${said}`;
}
