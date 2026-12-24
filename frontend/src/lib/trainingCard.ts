// Home's Training numbers card (docs/training.md → Training numbers card). Pure: the card passes the API's answer
// (`GET /api/workouts/numbers`, everything) and slices its windows from the days this makes. Its Strength and This week
// pages' own sums are in lib/trainingPages.ts; this has the pages, the days and the weeks.
import type { CardLift, CardWeek, LiftPoint, RelativePoint, TrainingNumbersResponse, Vo2Point } from "../api";
import type { SeriesDay } from "../components/SeriesChart.vue";
import { addDays, range } from "./dates";
import { formatDecimal, int, setsLabel } from "./format";
import { FOLD, placeWeeks, stripBand, type Span } from "./folds";
import { lineStrip, monthStarts, STRIP_HEIGHT, type StripShape } from "./progressWindow";
import { carriedForward, type Edges } from "./linesChart";
import { NUMBERS, weekStart, type TrainingNumbers } from "./trainingNumbers";

/**
 * Strength and This week: the cog's order, which is also the swipe order until pages are moved. Strength is the
 * first, so it never hides (it does when no lift has been done). The Big three and VO2 max were pages here until
 * 2026-12-10; the API still sends them (idea: bring them back on these pages).
 */
export const TRAINING_PAGES = ["strength", "week"] as const;
export type TrainingPage = (typeof TRAINING_PAGES)[number];

/** None start off; each shows once it has something to draw. */
export const DEFAULT_HIDDEN: readonly TrainingPage[] = [];

export const TRAINING_TITLES: Record<TrainingPage, string> = {
  strength: "Strength",
  week: "This week",
};

/** The cog's groups and each page's line. */
export const TRAINING_GROUPS: readonly { title: string; pages: readonly TrainingPage[] }[] = [
  { title: "Training", pages: ["strength", "week"] },
];

export const TRAINING_CAPTIONS: Record<TrainingPage, string> = {
  strength: "Always shown",
  week: "Your week against your usual",
};

const PAGE_INFO: Record<TrainingPage, string> = {
  strength: `How your strength changed over these dates. Each exercise is only compared with itself, so starting or stopping one doesn't move the line, and your first ${NUMBERS.card.strength.fit.fromTime - 1} times on it don't count. Light weeks don't count either, whether your plan set them or your log shows one. Changes too small to tell from day-to-day ups and downs say Steady.`,
  week: `The week against your usual: the average of your last ${NUMBERS.card.week.usual.weeks} whole weeks, whatever the dates, stepping over breaks of ${FOLD.minGapDays / 7} weeks or more. After ${NUMBERS.card.week.usual.freshStartWeeks} weeks or more away it starts again, from ${NUMBERS.card.week.usual.minWeeks} weeks. A week still going is compared by the same day. Tap a number for its weeks on the chart. Effort is the average RIR of your working sets: lower is harder. Under the numbers, each plan's own week: a dot a planned day (filled when done, a ring once its day has passed) and its sets or minutes against what it planned, lighter weeks and days life took out included. Only the plan's workouts count there, and ones you linked to it as extra. The grid is sets per muscle a week, a helping muscle's as half.`,
};
const STRENGTH_BAND = "The band under the chart is your diet: cut, maintain or bulk, from your targets.";
const PROTEIN_INFO: Record<TrainingPage, string> = {
  strength: `The thinner line is your protein: each week's average grams a day, against your dashed target, dotted across a week with fewer than ${NUMBERS.card.protein.minDays} days logged.`,
  week: `Protein is your average grams a day against your own target, and the same per kg of your trend weight. A day is full at ${Math.round(NUMBERS.review.proteinHit * 100)}% of the target or more, lighter when short. Days with nothing logged, or under ${NUMBERS.card.protein.enoughKcal === 0.5 ? "half" : `${Math.round(NUMBERS.card.protein.enoughKcal * 100)}% of`} your calories, don't count, and today counts once it's over. In studies, muscle gains level off at around 1.6 g/kg a day.`,
};

/** A page's ⓘ. The protein sentences only where the card shows protein. */
export function trainingInfo(page: TrainingPage, protein: boolean): string {
  return [PAGE_INFO[page], protein ? PROTEIN_INFO[page] : "", page === "strength" ? STRENGTH_BAND : ""].filter(Boolean).join(" ");
}

/** A day of the card: what each lift, the big three's total and VO2 max read that day (most days have nothing). A run day counts as a workout. */
export interface CardDay {
  date: string;
  lifts: Record<string, LiftPoint>;
  relative: RelativePoint | null;
  vo2: Vo2Point | null;
}

/** A day the card's ranges count: a lift or a run (the API's VO2 max is on run days). 14 days or more without one fold. */
export const trainedDay = (day: CardDay) => Object.keys(day.lifts).length > 0 || !!day.vo2;

/** Every day from the answer's first to today, oldest first: the history the card's window slides over. */
export function cardDays(answer: TrainingNumbersResponse): CardDay[] {
  const byDate = new Map<string, CardDay>();
  const at = (date: string) => {
    let day = byDate.get(date);
    if (!day) byDate.set(date, (day = { date, lifts: {}, relative: null, vo2: null }));
    return day;
  };
  for (const lift of answer.lifts) for (const point of lift.points) at(point.date).lifts[lift.exerciseId] = point;
  for (const point of answer.relative) at(point.date).relative = point;
  for (const point of answer.vo2) at(point.date).vo2 = point;
  return range(answer.from, answer.to).map((date) => byDate.get(date) ?? { date, lifts: {}, relative: null, vo2: null });
}

// ---- Pages with a week each ----

/** What a week can be read as: This week's numbers (lib/trainingPages.ts), and records. */
export type WeekPage = "workouts" | "cardio" | "records" | "sets" | "volume" | "time" | "effort";

/** A week's value: minutes for cardio and time, the average RIR for effort (0 with none). */
export function weekValue(page: WeekPage, week: CardWeek): number {
  switch (page) {
    case "workouts": return week.workouts;
    case "cardio": return week.cardioSeconds / 60;
    case "records": return week.records;
    case "sets": return week.sets;
    case "volume": return week.volumeKg;
    case "time": return week.seconds / 60;
    case "effort": return week.rir ?? 0;
  }
}

/** The week's line: the workouts it needs, or the weekly cardio minutes. */
export function weekTarget(page: WeekPage, week: CardWeek, numbers: TrainingNumbers = NUMBERS): number | null {
  if (page === "workouts") return week.needed;
  if (page === "cardio") return numbers.card.cardioMinutesAWeek;
  return null;
}

export interface WeekBar { start: string; value: number; target: number | null; met: boolean; now: boolean }

/** The weeks that overlap the window, each with its value and line; the current week is `now`, and short of its line isn't a miss yet. */
export function weekBars(page: WeekPage, weeks: readonly CardWeek[], from: string, to: string, today: string, numbers: TrainingNumbers = NUMBERS): WeekBar[] {
  const first = weekStart(from, numbers);
  const current = weekStart(today, numbers);
  return weeks
    .filter((week) => week.start >= first && week.start <= to)
    .map((week) => {
      const value = weekValue(page, week);
      const target = weekTarget(page, week, numbers);
      const met = page === "workouts" ? week.met : target == null || value >= target;
      return { start: week.start, value, target, met, now: week.start === current };
    });
}

// ---- Which pages show ----

/** Whether a page has anything to say in the loaded history; one with nothing hides. Strength says when its line starts. */
export function hasData(page: TrainingPage, answer: TrainingNumbersResponse): boolean {
  if (page === "strength") return answer.lifts.some((row) => row.points.length > 0);
  return true;
}

// ---- Words ----

export const kgText = (value: number) => `${formatDecimal(Math.round(value * 2) / 2, 1).replace(/\.0$/, "")} kg`;

/** A week's value in words: "3 workouts", "14 sets", "1h 05", "RIR 1.8", "12.4 t". */
export function weekWords(page: WeekPage, value: number): string {
  if (page === "workouts") return `${value} ${value === 1 ? "workout" : "workouts"}`;
  if (page === "records") return `${value} ${value === 1 ? "record" : "records"}`;
  if (page === "sets") return setsLabel(value);
  if (page === "volume") return `${formatDecimal(value / 1000, 1)} t`;
  if (page === "effort") return value ? `RIR ${formatDecimal(value, 1)}` : "no RIR";
  if (page === "time") return hoursText(value);
  return `${int(value)} min`;
}

/** Minutes as "1h 05", or "45 min" under an hour. */
export function hoursText(minutes: number): string {
  const whole = Math.round(minutes);
  return whole < 60 ? `${whole} min` : `${Math.floor(whole / 60)}h ${String(whole % 60).padStart(2, "0")}`;
}

/**
 * The weeks a week page's numbers count: not those wholly inside a folded gap (README → Gaps fold on Home's charts).
 * They aren't drawn, and an average over half a year's break would say nothing about the weeks you trained.
 */
export function weeksOutsideGaps<T extends { start: string }>(bars: readonly T[], gaps: readonly { start: string; end: string }[]): T[] {
  return bars.filter((bar) => !gaps.some((gap) => bar.start >= gap.start && addDays(bar.start, 6) <= gap.end));
}

/** A week chart's y label text: volume in thousands, effort to a tenth. */
export function axisText(page: WeekPage, raw: number): string {
  // A scale's zero can come out as -0 or a hair under it, which would read "-0".
  const value = Math.abs(raw) < 1e-9 ? 0 : raw;
  if (page === "volume") return value >= 1000 ? `${formatDecimal(value / 1000, 1).replace(/\.0$/, "")}k` : int(value);
  if (page === "effort") return formatDecimal(value, 1);
  return int(value);
}

// ---- Strips ----

/** A line's strip: each day's last value carried forward, so the miniature is one line, broken where the chart's is. */
export function seriesStrip(dates: readonly string[], series: readonly Pick<SeriesDay, "value">[]): StripShape {
  return lineStrip(dates, carriedForward(dates, dates.map((_, index) => series[index]?.value ?? null)).map((value) => ({ value, spread: null })));
}

/**
 * A bar a calendar week across the strip's days (x in days), scaled to the tallest week or line. Placed as on the
 * chart (`placeWeeks`): at its week's middle, one width for all, clear of every folded gap's band, so a band's length
 * never sits on a bar; the line runs over the week's own days.
 */
export function barStrip(dates: readonly string[], rows: readonly Omit<WeekBar, "now">[], height = STRIP_HEIGHT, folds: readonly Span[] = []): StripShape {
  const months = monthStarts(dates);
  if (!dates.length) return { line: "", band: "", bars: [], target: "", months };
  const cfg = FOLD.strip;
  const perDay = FOLD.plotW / dates.length;
  const bands = folds.map((band) => stripBand(band, perDay));
  const byStart = new Map(rows.map((row) => [row.start, row]));
  const shown = placeWeeks(rows.map((row) => row.start), dates, bands, 7 * cfg.barOfWeek, cfg.clearPx / perDay, cfg.apartPx / perDay, cfg.minPx / perDay)
    .map((slot) => ({ slot, row: byStart.get(slot.start)! }));
  const top = Math.max(1, ...shown.map(({ row }) => row.value * 1.05), ...shown.map(({ row }) => (row.target ?? 0) * 1.2));
  const h = (value: number) => Number(((value / top) * (height - 3)).toFixed(2));
  const bars = shown.flatMap(({ slot, row }) => (row.value > 0 ? [{ x: slot.x, w: slot.w, h: h(row.value), off: !row.met }] : []));
  const target = shown
    .filter(({ slot, row }) => row.target != null && row.target > 0 && slot.to > slot.from)
    .map(({ slot, row }) => `M${slot.from},${Number((height - h(row.target!)).toFixed(2))}H${slot.to}`)
    .join("");
  return { line: "", band: "", bars, target, months };
}

/** `barStrip` of one of This week's numbers. */
export function weekStrip(page: WeekPage, dates: readonly string[], weeks: readonly CardWeek[], numbers: TrainingNumbers = NUMBERS, height = STRIP_HEIGHT, folds: readonly Span[] = []): StripShape {
  const rows = weeks.map((week) => {
    const value = weekValue(page, week);
    const target = weekTarget(page, week, numbers);
    return { start: week.start, value, target, met: page === "workouts" ? week.met : target == null || value >= target };
  });
  return barStrip(dates, rows, height, folds);
}

/**
 * A line's nearest value outside the window on each side (README → Gaps fold on Home's charts), at its day index from
 * the window's first day, so it runs on to the plot's edges. `from` is the window's first day in `history`; `make`
 * works a line out of some days and `has` says which days have a value. A line that counts from the window's first
 * value counts its edges from it too.
 */
export function lineEdges(history: readonly CardDay[], from: number, length: number, make: (days: CardDay[]) => readonly SeriesDay[], has: (day: CardDay) => boolean): Edges {
  const to = from + length;
  let back = -1;
  for (let i = from - 1; i >= 0; i--) if (has(history[i])) { back = i; break; }
  let ahead = -1;
  for (let i = to; i < history.length; i++) if (has(history[i])) { ahead = i; break; }
  const base = history.slice(from, to).find(has) ?? (back >= 0 ? history[back] : undefined);
  const at = (i: number) => {
    const point = make(base && base !== history[i] ? [base, history[i]] : [history[i]]).at(-1);
    return point?.value == null ? undefined : { ...point, at: i - from, date: history[i].date, value: point.value };
  };
  return { before: back >= 0 ? at(back) : undefined, after: ahead >= 0 ? at(ahead) : undefined };
}

export type { CardLift };
