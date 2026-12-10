// Home's Training numbers card (docs/training.md → Training numbers card). Pure: the card passes the API's answer
// (`GET /api/workouts/numbers`, everything) and slices its windows from the days this makes. Its Strength and This week
// pages' own sums are in lib/trainingPages.ts; this has the pages, the weeks, the Big three and VO2 max.
import type { CardLift, CardWeek, LiftPoint, RelativePoint, TrainingNumbersResponse, Vo2Point } from "../api";
import type { SeriesDay } from "../components/SeriesChart.vue";
import { addDays, dayMonth, diffDays, range } from "./dates";
import { formatDecimal, int, setsLabel, signed } from "./format";
import { FOLD, placeWeeks, stripBand, type Span } from "./folds";
import { lineStrip, monthStarts, STRIP_HEIGHT, type StripShape } from "./progressWindow";
import type { ExerciseItem } from "./exercises";
import { carriedForward, type Edges } from "./linesChart";
import { awayText } from "./progression";
import { NUMBERS, weekStart, type TrainingNumbers } from "./trainingNumbers";
import { clock } from "./workout";

/**
 * Strength and This week, then the Big three and VO2 max: the cog's order, which is also the swipe order until pages
 * are moved. Strength is the first, so it never hides (it does when there's no lift to draw).
 */
export const TRAINING_PAGES = ["strength", "week", "bigThree", "vo2"] as const;
export type TrainingPage = (typeof TRAINING_PAGES)[number];

/** None start off; each shows once it has something to draw. */
export const DEFAULT_HIDDEN: readonly TrainingPage[] = [];

export const TRAINING_TITLES: Record<TrainingPage, string> = {
  strength: "Strength",
  week: "This week",
  bigThree: "Big three",
  vo2: "Estimated VO2 max",
};

/** The cog's groups and each page's line. */
export const TRAINING_GROUPS: readonly { title: string; pages: readonly TrainingPage[] }[] = [
  { title: "Training", pages: ["strength", "week"] },
  { title: "More", pages: ["bigThree", "vo2"] },
];

export const TRAINING_CAPTIONS: Record<TrainingPage, string> = {
  strength: "Always shown",
  week: "Your week against your usual",
  bigThree: "Squat, bench and deadlift est. max",
  vo2: "From your best recent run",
};

export const TRAINING_INFO: Record<TrainingPage, string> = {
  strength: "Each lift's estimated max against its own best, averaged over the lifts that work a muscle: its main lifts fully, the ones that help it by half. 100% is your best. A lift counts once you've done it twice, and for 8 weeks after you last did it. Tap a muscle for its own line and lifts; tap anywhere else for all of them. The band under the chart is your diet: cut, maintain or bulk, from your targets.",
  week: "The week against your usual: the average of the full weeks in these dates, leaving out weeks inside a break. Tap a number for its weeks on the chart. Effort is the average RIR of your working sets: lower is harder. The grid is sets per muscle a week, a helping muscle's as half.",
  bigThree: "The estimated max of each, from your best set that day. Tap a name to see its range: darker is likely, fainter is possible.",
  vo2: "Worked out from your best run of 1.5 km or more in the 28 days before, with Daniels' running formula. Easy runs read low, so the best one counts. The range grows as that run gets older.",
};

/** A day of the card: what each lift, the big three and VO2 max read that day (most days have nothing). */
export interface CardDay {
  date: string;
  lifts: Record<string, LiftPoint>;
  relative: RelativePoint | null;
  vo2: Vo2Point | null;
}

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

// ---- Lines ----

/** The likely and possible range around a value, from how far off it likely is (possible is twice that). */
function ranged(value: number, likely: number): Pick<SeriesDay, "low" | "high" | "likelyLow" | "likelyHigh"> {
  return { likelyLow: value - likely, likelyHigh: value + likely, low: value - 2 * likely, high: value + 2 * likely };
}

/** A lift's est. max in kg on the window's days, with its range. */
export function liftSeries(window: readonly CardDay[], exerciseId: string): SeriesDay[] {
  return window.map(({ date, lifts }) => {
    const point = lifts[exerciseId];
    return point ? { date, value: point.value, ...ranged(point.value, point.likely) } : { date, value: null };
  });
}

/** Estimated VO2 max on the window's days, with its range. */
export function vo2Series(window: readonly CardDay[]): SeriesDay[] {
  return window.map(({ date, vo2 }) => (vo2 ? { date, value: vo2.value, ...ranged(vo2.value, vo2.likely) } : { date, value: null }));
}

// ---- Which pages show ----

/** Whether a page has anything to draw in the loaded history; a page with nothing hides. */
export function hasData(page: TrainingPage, answer: TrainingNumbersResponse, numbers: TrainingNumbers = NUMBERS): boolean {
  const lift = (id: string) => answer.lifts.some((row) => row.exerciseId === id && row.points.length > 0);
  switch (page) {
    case "strength": return answer.lifts.some((row) => row.points.length >= numbers.card.strength.minWorkouts);
    case "week": return true;
    case "bigThree": return answer.bigThree.some(lift);
    case "vo2": return answer.vo2.length > 0;
  }
}

/** The lines the Big three draws: those with something to draw. */
export function pageLines(answer: TrainingNumbersResponse, numbers: TrainingNumbers = NUMBERS): string[] {
  return answer.bigThree.filter((id) => answer.lifts.some((row) => row.exerciseId === id)).slice(0, numbers.card.lines);
}

// ---- Words ----

export const pct = (value: number) => `${signed(value, 1)}%`;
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

export interface Stat { label: string; value: string; sub: string }

const lastOf = (days: readonly SeriesDay[]) => [...days].reverse().find((day) => day.value != null) ?? null;

/** VO2 max's three numbers. */
export function vo2Stats(window: readonly CardDay[]): Stat[] {
  const point = [...window].reverse().find((day) => day.vo2)?.vo2 ?? null;
  return [
    { label: "Now", value: point ? formatDecimal(point.value, 1) : "–", sub: point ? `±${formatDecimal(point.likely, 1)} ml/kg/min` : "no run" },
    { label: "5 km", value: point ? clock(point.fiveKSeconds) : "–", sub: "flat out, about" },
    { label: "From", value: point ? dayMonth(point.runDate) : "–", sub: point ? `${formatDecimal(point.metres / 1000, 1)} km in ${clock(point.seconds)}` : "" },
  ];
}

/** A stat that can also be a lines page's key: its line's colour, and the line it picks. */
export interface LineStat extends Stat { color?: string; line?: string; pressed?: boolean }

/**
 * The Big three's numbers, which are also its key: one a lift (it always shows all three), each with its
 * line's last value in the window and its line's colour (the pick's place). With more than one line in the window,
 * each line's stat picks it (`focus`); a pick with nothing here says so and picks nothing.
 */
export function linesStats(
  picks: readonly string[],
  window: readonly CardDay[],
  names: Record<string, string>,
  focus: string | null,
  colors: readonly string[],
  numbers: TrainingNumbers = NUMBERS,
): LineStat[] {
  const rows = picks.slice(0, numbers.card.lines).map((id, index) => {
    return { id, color: colors[index], now: lastOf(liftSeries(window, id)) };
  });
  const lines = rows.filter((row) => row.now).length;
  return rows.map(({ id, color, now }): LineStat => ({
    label: shortName(names[id] ?? id),
    value: now ? kgText(now.value!) : "–",
    sub: now ? "est. max" : "none here",
    color,
    ...(now && lines > 1 ? { line: id, pressed: focus === id } : {}),
  }));
}

/** A library name short enough for a key or a stat: "Barbell Squat" → "Squat", "Barbell Bench Press - Medium Grip" → "Bench Press". */
export function shortName(name: string): string {
  return name.replace(/\s*[-–(].*$/, "").replace(/^(Barbell|Dumbbell|Smith Machine|Cable|Machine)\s+/i, "").trim() || name;
}

/** The held day's words on the Big three or VO2 max; a week's on This week. */
export function readoutText(page: "bigThree" | "vo2", day: CardDay, names: Record<string, string>, lines: readonly string[]): string {
  const date = dayMonth(day.date);
  if (page === "vo2") return day.vo2 ? `${date} · ${formatDecimal(day.vo2.value, 1)} (±${formatDecimal(day.vo2.likely, 1)})` : `${date} · no run`;
  const done = lines.filter((id) => day.lifts[id]);
  if (!done.length) return `${date} · no workout`;
  return `${date} · ${done.map((id) => `${shortName(names[id] ?? id)} ${kgText(day.lifts[id].value)}`).join(" · ")}`;
}

// ---- Strips ----

/** A line's strip: each day's last value carried forward, so the miniature is one line, broken where the chart's is. */
export function seriesStrip(dates: readonly string[], series: readonly Pick<SeriesDay, "value">[]): StripShape {
  return lineStrip(dates, carriedForward(dates, dates.map((_, index) => series[index]?.value ?? null)).map((value) => ({ value, spread: null })));
}

/** The Big three's strip (its first line) or VO2 max's. */
export function stripOf(page: "bigThree" | "vo2", strip: readonly CardDay[], lines: readonly string[]): StripShape {
  const dates = strip.map((day) => day.date);
  return seriesStrip(dates, page === "vo2" ? vo2Series(strip) : lines[0] ? liftSeries(strip, lines[0]) : []);
}

/**
 * A bar a calendar week across the strip's days (x in days), scaled to the tallest week or line. Placed as on the
 * chart (`placeWeeks`): at its week's middle, one width for all, clear of every folded gap's band, so a band's length
 * never sits on a bar; the line runs over the week's own days.
 */
export function weekStrip(page: WeekPage, dates: readonly string[], weeks: readonly CardWeek[], numbers: TrainingNumbers = NUMBERS, height = STRIP_HEIGHT, folds: readonly Span[] = []): StripShape {
  const months = monthStarts(dates);
  if (!dates.length) return { line: "", band: "", bars: [], target: "", months };
  const cfg = FOLD.strip;
  const perDay = FOLD.plotW / dates.length;
  const bands = folds.map((band) => stripBand(band, perDay));
  const byStart = new Map(weeks.map((week) => [week.start, week]));
  const shown = placeWeeks(weeks.map((week) => week.start), dates, bands, 7 * cfg.barOfWeek, cfg.clearPx / perDay, cfg.apartPx / perDay, cfg.minPx / perDay).map((slot) => {
    const week = byStart.get(slot.start)!;
    return { slot, week, value: weekValue(page, week), target: weekTarget(page, week, numbers) };
  });
  const top = Math.max(1, ...shown.map((row) => row.value * 1.05), ...shown.map((row) => (row.target ?? 0) * 1.2));
  const h = (value: number) => Number(((value / top) * (height - 3)).toFixed(2));
  const bars = shown.flatMap((row) => (row.value > 0 ? [{
    x: row.slot.x,
    w: row.slot.w,
    h: h(row.value),
    off: page === "workouts" ? !row.week.met : row.target != null && row.value < row.target,
  }] : []));
  const target = shown
    .filter((row) => row.target != null && row.target > 0 && row.slot.to > row.slot.from)
    .map((row) => `M${row.slot.from},${Number((height - h(row.target!)).toFixed(2))}H${row.slot.to}`)
    .join("");
  return { line: "", band: "", bars, target, months };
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

// ---- Why a number is blank or wide (README → Training numbers on Home) ----

/** When VO2 max says why it's blank or wide, after a break or before it's had enough. */
export const REASONS = {
  /** No value in this many days reads as blank (VO2 max's own look-back). */
  blankAfterDays: NUMBERS.card.vo2.lookBackDays,
  /** A VO2 max from a run this many days old or more reads as wide. */
  runOldDays: 14,
};

/** A short reason for a stat's subtitle and a long one, in lines, for the chart when it has nothing to draw. */
export interface Reason { kind: "blank" | "wide"; short: string; long: string[] }

/**
 * Why VO2 max is blank or wide now, and each big-three lift's last day ("last 30 May"). VO2 max is blank with no run
 * of the distance in its look-back ("last run 30 May"); wide when it's from a run two weeks old or more, as easier runs
 * since don't count ("from 8 Nov's run").
 */
export function breakReasons(answer: TrainingNumbersResponse, numbers: TrainingNumbers = NUMBERS, cfg = REASONS): { vo2: Reason | null; lifts: Record<string, string> } {
  const to = answer.to;
  const latest = (id: string) => answer.lifts.find((row) => row.exerciseId === id)?.points.at(-1)?.date ?? null;
  const weeks = (days: number) => Math.round(days / 7);

  let vo2: Reason | null = null;
  const lastVo2 = answer.vo2.at(-1);
  const km = formatDecimal(numbers.card.vo2.minMetres / 1000, 1);
  if (!lastVo2 || diffDays(to, lastVo2.date) >= cfg.blankAfterDays) {
    const since = lastVo2 ? dayMonth(lastVo2.runDate) : null;
    vo2 = {
      kind: "blank",
      short: since ? `last run ${since}` : "no run yet",
      long: [since ? `No run of ${km} km or more since ${since}` : `No run of ${km} km or more yet`, `It uses your best run in ${weeks(numbers.card.vo2.lookBackDays)} weeks`],
    };
  } else {
    const old = diffDays(to, lastVo2.runDate);
    if (old >= cfg.runOldDays) {
      vo2 = { kind: "wide", short: `from ${dayMonth(lastVo2.runDate)}'s run`, long: [`Wide: from your run on ${dayMonth(lastVo2.runDate)}, ${awayText(old)} old`, "Easier runs since don't count"] };
    }
  }

  const lifts: Record<string, string> = {};
  for (const id of answer.bigThree) {
    const day = latest(id);
    if (day) lifts[id] = `last ${dayMonth(day)}`;
  }
  return { vo2, lifts };
}

export type { CardLift };

// ---- Picks (the cog's Big three; the API keeps Your lifts) ----

export type PickSlot = "bigThree" | "lifts";

/**
 * Why an exercise can't go in a slot's place, or "" when it can. The big three are lifts with weight and reps; Your
 * lifts may also be a body-weight move the card knows the share of, and are outside the big three. The server checks
 * the same (`Training/CardPicks.cs`).
 */
export function pickProblem(
  slot: PickSlot,
  index: number,
  item: Pick<ExerciseItem, "id" | "measure"> | undefined,
  bigThree: readonly string[],
  lifts: readonly string[],
  numbers: TrainingNumbers = NUMBERS,
): string {
  if (!item) return "That exercise isn't in the library.";
  if (slot === "bigThree") {
    if (item.measure !== "weight_reps") return "The big three are lifts with weight and reps.";
    if (bigThree.some((id, at) => id === item.id && at !== index)) return "That lift is already in the big three.";
    return "";
  }
  if (item.measure !== "weight_reps" && !(item.measure === "reps" && numbers.bodyWeightShares[item.id] != null)) return "That one has no weight to chart.";
  if (bigThree.includes(item.id)) return "That lift is in the big three.";
  if (lifts.some((id, at) => id === item.id && at !== index)) return "That lift is already picked.";
  return "";
}

/** The list with `id` in place `index`, or added at the end when `index` is past it. */
export function placePick(list: readonly string[], index: number, id: string): string[] {
  return index >= list.length ? [...list, id] : list.map((item, at) => (at === index ? id : item));
}
