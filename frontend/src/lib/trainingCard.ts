// Home's Training numbers card (docs/training.md → Training numbers card). Pure: the card passes the API's answer
// (`GET /api/workouts/numbers`, a year or everything) and slices its windows from the days this makes. The Strength
// Index and Your lifts' % lines depend on the window, so they're worked out here; everything else comes from the API.
import type { CardLift, CardWeek, LiftPoint, RelativePoint, TrainingNumbersResponse, Vo2Point } from "../api";
import type { SeriesDay } from "../components/SeriesChart.vue";
import { addDays, dayMonth, diffDays, range } from "./dates";
import { formatDecimal, int, signed } from "./format";
import { FOLD, placeWeeks, stripBand, type Span } from "./folds";
import { lineStrip, monthStarts, STRIP_HEIGHT, type StripShape } from "./progressWindow";
import type { ExerciseItem } from "./exercises";
import { carriedForward, type Edges } from "./linesChart";
import { awayText } from "./progression";
import { NUMBERS, weekStart, type TrainingNumbers } from "./trainingNumbers";
import { clock } from "./workout";

/** In the cog's groups' order (Training, Strength, Cardio), which is also the swipe order until pages are moved. */
export const TRAINING_PAGES = ["workouts", "records", "sets", "volume", "time", "index", "bigThree", "relative", "lifts", "vo2", "cardio"] as const;
export type TrainingPage = (typeof TRAINING_PAGES)[number];

/** Off until switched on in the cog; the rest show once they have something to draw. */
export const DEFAULT_HIDDEN: readonly TrainingPage[] = ["relative", "cardio", "records", "sets", "volume", "time"];

export const TRAINING_TITLES: Record<TrainingPage, string> = {
  workouts: "Workouts",
  index: "Strength Index",
  bigThree: "Big three",
  relative: "Strength for your weight",
  lifts: "Your lifts",
  vo2: "Estimated VO2 max",
  cardio: "Cardio a week",
  records: "Records",
  sets: "Sets a week",
  volume: "Volume a week",
  time: "Time a week",
};

/** The cog's groups and each page's line. */
export const TRAINING_GROUPS: readonly { title: string; pages: readonly TrainingPage[] }[] = [
  { title: "Training", pages: ["workouts", "records", "sets", "volume", "time"] },
  { title: "Strength", pages: ["index", "bigThree", "relative", "lifts"] },
  { title: "Cardio", pages: ["vo2", "cardio"] },
];

export const TRAINING_CAPTIONS: Record<TrainingPage, string> = {
  workouts: "Always shown",
  index: "Every lift against its own start",
  bigThree: "Squat, bench and deadlift est. max",
  relative: "The big three for your body weight",
  lifts: "Up to three lifts you pick",
  vo2: "From your best recent run",
  cardio: "Minutes against 150",
  records: "New records a week",
  sets: "Working sets a week",
  volume: "kg × reps a week",
  time: "Time trained a week",
};

export const TRAINING_INFO: Record<TrainingPage, string> = {
  workouts: "Workouts done each week against your plan's days, or 2 a week with no plan. A skipped workout doesn't count.",
  index: "Each lift's estimated max against its own first in these dates, averaged by how often you did it. Lifts done once here are left out. It shows the trend, not a weight.",
  bigThree: "The estimated max of each, from your best set that day. Tap a name to see its range: darker is likely, fainter is possible.",
  relative: "The big three's latest estimated maxes added up, over your trend weight. The line is the change in DOTS, which allows for heavier people lifting more per kg. A lift counts for 8 weeks after you last did it.",
  lifts: "Each lift's estimated max against its own first in these dates. A body-weight move counts its share of your trend weight as the load.",
  vo2: "Worked out from your best run of 1.5 km or more in the 28 days before, with Daniels' running formula. Easy runs read low, so the best one counts. The range grows as that run gets older.",
  cardio: "Minutes of cardio each week. 150 a week of moderate activity is the WHO's guide.",
  records: "New records each week, across every exercise, against all your workouts before.",
  sets: "Working sets done each week.",
  volume: "kg × reps each week, every set that counts.",
  time: "Time trained each week, from start to end of each workout.",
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

export type WeekPage = "workouts" | "cardio" | "records" | "sets" | "volume" | "time";
export const WEEK_PAGES: readonly WeekPage[] = ["workouts", "cardio", "records", "sets", "volume", "time"];
export const isWeekPage = (page: TrainingPage): page is WeekPage => (WEEK_PAGES as readonly string[]).includes(page);

/** A week's value on a page: minutes for cardio and time. */
export function weekValue(page: WeekPage, week: CardWeek): number {
  switch (page) {
    case "workouts": return week.workouts;
    case "cardio": return week.cardioSeconds / 60;
    case "records": return week.records;
    case "sets": return week.sets;
    case "volume": return week.volumeKg;
    case "time": return week.seconds / 60;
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

/** A lift's change from its first in the window, in %, on the window's days. No range: it's a trend. */
export function percentSeries(window: readonly CardDay[], exerciseId: string): SeriesDay[] {
  const base = window.find((day) => day.lifts[exerciseId])?.lifts[exerciseId]?.value;
  return window.map(({ date, lifts }) => {
    const point = lifts[exerciseId];
    return point && base ? { date, value: (point.value / base - 1) * 100 } : { date, value: null };
  });
}

/**
 * The Strength Index on the window's days: each lift done at least `indexMinWorkouts` times in the window, its latest
 * est. max against its first, averaged with each weighted by how many times it was done; as a % change. A day gets a
 * value when one of those lifts was done on it.
 */
export function strengthIndex(window: readonly CardDay[], numbers: TrainingNumbers = NUMBERS): SeriesDay[] {
  const counts = new Map<string, number>();
  for (const day of window) for (const id of Object.keys(day.lifts)) counts.set(id, (counts.get(id) ?? 0) + 1);
  const counted = [...counts].filter(([, count]) => count >= numbers.card.indexMinWorkouts);
  const base = new Map<string, number>();
  const latest = new Map<string, number>();
  return window.map(({ date, lifts }) => {
    let done = false;
    for (const [id] of counted) {
      const point = lifts[id];
      if (!point) continue;
      done = true;
      if (!base.has(id)) base.set(id, point.value);
      latest.set(id, point.value);
    }
    if (!done) return { date, value: null };
    let sum = 0;
    let weight = 0;
    for (const [id, count] of counted) {
      const now = latest.get(id);
      if (now == null) continue;
      sum += (now / base.get(id)!) * count;
      weight += count;
    }
    return { date, value: (sum / weight - 1) * 100 };
  });
}

/** How many lifts the Strength Index counts in the window. */
export function indexLifts(window: readonly CardDay[], numbers: TrainingNumbers = NUMBERS): number {
  const counts = new Map<string, number>();
  for (const day of window) for (const id of Object.keys(day.lifts)) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts.values()].filter((count) => count >= numbers.card.indexMinWorkouts).length;
}

/**
 * Strength for your weight on the window's days: the change in DOTS from the window's first (× body weight without a
 * sex), in %, with its range (its likely share either way, twice that possible).
 */
export function relativeSeries(window: readonly CardDay[]): SeriesDay[] {
  const score = (point: RelativePoint) => point.dots ?? point.ratio;
  const first = window.find((day) => day.relative)?.relative;
  return window.map(({ date, relative }) => {
    if (!relative || !first) return { date, value: null };
    const base = score(first);
    const at = (share: number) => ((score(relative) * (1 + share)) / base - 1) * 100;
    return {
      date, value: at(0),
      likelyLow: at(-relative.likely), likelyHigh: at(relative.likely), low: at(-2 * relative.likely), high: at(2 * relative.likely),
    };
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
    case "workouts": return true;
    case "index": return answer.lifts.some((row) => row.points.length >= numbers.card.indexMinWorkouts);
    case "bigThree": return answer.bigThree.some(lift);
    case "relative": return answer.relative.length > 0;
    case "lifts": return answer.picks.some(lift);
    case "vo2": return answer.vo2.length > 0;
    case "cardio": return answer.weeks.some((week) => week.cardioSeconds > 0);
    case "records": return answer.weeks.some((week) => week.records > 0);
    case "sets": return answer.weeks.some((week) => week.sets > 0);
    case "volume": return answer.weeks.some((week) => week.volumeKg > 0);
    case "time": return answer.weeks.some((week) => week.seconds > 0);
  }
}

/** The lines a lines page draws: the big three, or Your lifts with something to draw. */
export function pageLines(page: "bigThree" | "lifts", answer: TrainingNumbersResponse, numbers: TrainingNumbers = NUMBERS): string[] {
  const ids = page === "bigThree" ? answer.bigThree : answer.picks;
  return ids.filter((id) => answer.lifts.some((row) => row.exerciseId === id)).slice(0, numbers.card.lines);
}

// ---- Words ----

export const pct = (value: number) => `${signed(value, 1)}%`;
export const kgText = (value: number) => `${formatDecimal(Math.round(value * 2) / 2, 1).replace(/\.0$/, "")} kg`;

function weekWords(page: WeekPage, value: number): string {
  if (page === "workouts") return `${value} ${value === 1 ? "workout" : "workouts"}`;
  if (page === "records") return `${value} ${value === 1 ? "record" : "records"}`;
  if (page === "sets") return `${value} ${value === 1 ? "set" : "sets"}`;
  if (page === "volume") return `${int(value)} kg`;
  return `${int(value)} min`;
}

/**
 * The weeks a week page's numbers count: not those wholly inside a folded gap (README → Gaps fold on Home's charts).
 * They aren't drawn, and an average over half a year's break would say nothing about the weeks you trained.
 */
export function weeksOutsideGaps<T extends { start: string }>(bars: readonly T[], gaps: readonly { start: string; end: string }[]): T[] {
  return bars.filter((bar) => !gaps.some((gap) => bar.start >= gap.start && addDays(bar.start, 6) <= gap.end));
}

/** A page's y label text. */
export function axisText(page: TrainingPage, raw: number): string {
  // A scale's zero can come out as -0 or a hair under it, which would read "-0".
  const value = Math.abs(raw) < 1e-9 ? 0 : raw;
  if (page === "index" || page === "relative" || page === "lifts") return `${value > 0 ? "+" : ""}${int(value)}%`;
  if (page === "volume") return value >= 1000 ? `${formatDecimal(value / 1000, 1).replace(/\.0$/, "")}k` : int(value);
  return int(value);
}

export interface Stat { label: string; value: string; sub: string }

const lastOf = (days: readonly SeriesDay[]) => [...days].reverse().find((day) => day.value != null) ?? null;

/** A week page's three numbers: this week (or the window's last), the average a week, and the weeks that reached the line or the total. */
export function weekStats(page: WeekPage, bars: readonly WeekBar[], run: TrainingNumbersResponse["run"] | null, atNow: boolean): Stat[] {
  const last = bars[bars.length - 1];
  const full = bars.filter((bar) => !bar.now);
  const average = full.length ? full.reduce((sum, bar) => sum + bar.value, 0) / full.length : null;
  const first: Stat = last
    ? { label: last.now ? "This week" : "Last week shown", value: weekWords(page, last.value), sub: last.target != null ? `of ${int(last.target)}` : dayMonth(last.start) }
    : { label: "This week", value: "–", sub: "" };
  const second: Stat = { label: "Average", value: average == null ? "–" : weekWords(page, Math.round(average)), sub: "a full week" };
  if (page === "workouts" && run && atNow) {
    return [first, second, { label: run.kind === "plan" ? "Weeks on plan" : "Active weeks", value: String(run.weeks), sub: "in a row" }];
  }
  if (page === "workouts" || page === "cardio") {
    const met = full.filter((bar) => bar.met).length;
    return [first, second, { label: "Reached", value: `${met} of ${full.length}`, sub: page === "cardio" ? "weeks at 150 min" : "weeks" }];
  }
  const total = bars.reduce((sum, bar) => sum + bar.value, 0);
  return [first, second, { label: "In these dates", value: weekWords(page, total), sub: `${bars.length} ${bars.length === 1 ? "week" : "weeks"}` }];
}

/** A single-line page's three numbers. */
export function lineStats(page: "index" | "relative" | "vo2", window: readonly CardDay[], series: readonly SeriesDay[], numbers: TrainingNumbers = NUMBERS): Stat[] {
  const now = lastOf(series);
  const values = series.flatMap((day) => (day.value == null ? [] : [day.value]));
  const best = values.length ? Math.max(...values) : null;
  if (page === "index") {
    return [
      { label: "Now", value: now ? pct(now.value!) : "–", sub: now ? "since the first here" : "needs 2 workouts a lift" },
      { label: "Best", value: best == null ? "–" : pct(best), sub: "in these dates" },
      { label: "Lifts", value: String(indexLifts(window, numbers)), sub: "counted" },
    ];
  }
  if (page === "relative") {
    const point = [...window].reverse().find((day) => day.relative)?.relative ?? null;
    return [
      { label: "Now", value: point ? `${formatDecimal(point.ratio, 2)}×` : "–", sub: "body weight" },
      { label: point?.dots != null ? "DOTS" : "Change", value: point?.dots != null ? int(point.dots) : now ? pct(now.value!) : "–", sub: point ? `${kgText(point.totalKg)} total` : "" },
      { label: "Change", value: now ? pct(now.value!) : "–", sub: point?.dots != null ? "in DOTS" : "× body weight" },
    ];
  }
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
 * A lines page's numbers, which are also its key: one a pick (the Big three always shows all three), each with its
 * line's last value in the window and its line's colour (the pick's place). With more than one line in the window,
 * each line's stat picks it (`focus`); a pick with nothing here says so and picks nothing.
 */
export function linesStats(
  page: "bigThree" | "lifts",
  picks: readonly string[],
  window: readonly CardDay[],
  names: Record<string, string>,
  focus: string | null,
  colors: readonly string[],
  numbers: TrainingNumbers = NUMBERS,
): LineStat[] {
  const rows = picks.slice(0, numbers.card.lines).map((id, index) => {
    const series = page === "bigThree" ? liftSeries(window, id) : percentSeries(window, id);
    return { id, color: colors[index], now: lastOf(series) };
  });
  const lines = rows.filter((row) => row.now).length;
  return rows.map(({ id, color, now }): LineStat => ({
    label: shortName(names[id] ?? id),
    value: now ? (page === "bigThree" ? kgText(now.value!) : pct(now.value!)) : "–",
    sub: !now ? "none here" : page === "bigThree" ? "est. max" : "since the first here",
    color,
    ...(now && lines > 1 ? { line: id, pressed: focus === id } : {}),
  }));
}

/** A library name short enough for a key or a stat: "Barbell Squat" → "Squat", "Barbell Bench Press - Medium Grip" → "Bench Press". */
export function shortName(name: string): string {
  return name.replace(/\s*[-–(].*$/, "").replace(/^(Barbell|Dumbbell|Smith Machine|Cable|Machine)\s+/i, "").trim() || name;
}

/** The held day's words on a page. */
export function readoutText(page: TrainingPage, day: CardDay, week: CardWeek | null, names: Record<string, string>, lines: readonly string[]): string {
  const date = dayMonth(day.date);
  if (isWeekPage(page)) return week ? `Week of ${dayMonth(week.start)} · ${weekWords(page, weekValue(page, week))}` : `${date} · no workouts`;
  if (page === "vo2") return day.vo2 ? `${date} · ${formatDecimal(day.vo2.value, 1)} (±${formatDecimal(day.vo2.likely, 1)})` : `${date} · no run`;
  if (page === "relative") return day.relative ? `${date} · ${formatDecimal(day.relative.ratio, 2)}× body weight` : `${date} · no workout`;
  const done = lines.filter((id) => day.lifts[id]);
  if (page === "index") return Object.keys(day.lifts).length ? `${date} · ${Object.keys(day.lifts).length} lifts` : `${date} · no workout`;
  if (!done.length) return `${date} · no workout`;
  return `${date} · ${done.map((id) => `${shortName(names[id] ?? id)} ${kgText(day.lifts[id].value)}`).join(" · ")}`;
}

// ---- Strips ----

/**
 * A page's strip. A week page draws a bar a week, fainter when short of its line, with the line dashed; the others a
 * line that carries each day's last value forward, so the miniature is one line, broken where the chart's is. `folds`
 * are the strip's folded gaps, in its days: the week bars keep clear of them.
 */
export function stripOf(page: TrainingPage, strip: readonly CardDay[], weeks: readonly CardWeek[], lines: readonly string[], numbers: TrainingNumbers = NUMBERS, folds: readonly Span[] = []): StripShape {
  const dates = strip.map((day) => day.date);
  if (isWeekPage(page)) return weekStrip(page, dates, weeks, numbers, STRIP_HEIGHT, folds);
  let series: readonly SeriesDay[];
  if (page === "index") series = strengthIndex(strip, numbers);
  else if (page === "relative") series = relativeSeries(strip);
  else if (page === "vo2") series = vo2Series(strip);
  else series = lines[0] ? (page === "bigThree" ? liftSeries(strip, lines[0]) : percentSeries(strip, lines[0])) : [];
  return lineStrip(dates, carriedForward(dates, dates.map((_, index) => series[index]?.value ?? null)).map((value) => ({ value, spread: null })));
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
 * value (Your lifts' %) counts its edges from it too.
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

/** When Strength for your weight or VO2 max says why it's blank or wide, after a break or before it's had enough. */
export const REASONS = {
  /** No value in this many days reads as blank (VO2 max's own look-back). */
  blankAfterDays: NUMBERS.card.vo2.lookBackDays,
  /** A likely range of this share or more either way reads as wide. */
  wideLikely: 0.05,
  /** A VO2 max from a run this many days old or more reads as wide. */
  runOldDays: 14,
};

/** A short reason for a stat's subtitle and a long one, in lines, for the chart when it has nothing to draw. */
export interface Reason { kind: "blank" | "wide"; short: string; long: string[] }

const lower = (name: string) => name.charAt(0).toLowerCase() + name.slice(1);
const listed = (names: readonly string[], word: string) => (names.length < 3 ? names.join(` ${word} `) : `${names.slice(0, -1).join(", ")} ${word} ${names[names.length - 1]}`);

/**
 * Why Strength for your weight and VO2 max are blank or wide now, and each big-three lift's last day ("last 30 May"):
 * - Strength for your weight is blank when it has had no value lately and a big-three lift is past its 8 weeks
 *   ("waiting on deadlift"); wide when its likely range is wide;
 * - VO2 max is blank with no run of the distance in its look-back ("last run 30 May"); wide when it's from a run two
 *   weeks old or more, as easier runs since don't count ("from 8 Nov's run").
 */
export function breakReasons(answer: TrainingNumbersResponse, numbers: TrainingNumbers = NUMBERS, cfg = REASONS): { relative: Reason | null; vo2: Reason | null; lifts: Record<string, string> } {
  const to = answer.to;
  const latest = (id: string) => answer.lifts.find((row) => row.exerciseId === id)?.points.at(-1)?.date ?? null;
  const name = (id: string) => lower(shortName(answer.names[id] ?? id));
  const weeks = (days: number) => Math.round(days / 7);

  let relative: Reason | null = null;
  const lastRelative = answer.relative.at(-1);
  const stale = answer.bigThree.filter((id) => {
    const day = latest(id);
    return !day || diffDays(to, day) > numbers.card.staleAfterDays;
  });
  if ((!lastRelative || diffDays(to, lastRelative.date) > cfg.blankAfterDays) && stale.length) {
    const since = stale.map(latest).filter((day): day is string => !!day).sort()[0];
    relative = {
      kind: "blank",
      short: `waiting on ${listed(stale.map(name), "and")}`,
      long: [`No ${listed(stale.map(name), "or")} since ${since ? dayMonth(since) : "you started"}`, `All three count within ${weeks(numbers.card.staleAfterDays)} weeks`],
    };
  } else if (lastRelative && diffDays(to, lastRelative.date) <= cfg.blankAfterDays && lastRelative.likely >= cfg.wideLikely) {
    relative = { kind: "wide", short: "wide for now", long: ["Wide: few lifts or weigh-ins to go on yet", "It narrows as you log"] };
  }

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
  return { relative, vo2, lifts };
}

export type { CardLift };

// ---- Picks (the cog's Big three and Your lifts) ----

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
