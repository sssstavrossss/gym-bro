// Home's Training card's own pages (docs/training.md → Training card pages): Strength (your gain, by muscle, with
// the diet phases under it) and This week (six numbers against your usual, then sets per muscle a week). Pure: the card
// hands in the API's answer and its window; every threshold is in shared/training-numbers.json (card.strength,
// card.week).
import type { CardWeek, DietPhase, TrainingNumbersResponse } from "../api";
import type { SeriesDay } from "../components/SeriesChart.vue";
import { addDays, dayMonth, diffDays } from "./dates";
import { muscleLabel } from "./exercises";
import { formatDecimal, signed } from "./format";
import { awayText } from "./progression";
import { fitStrength } from "./strengthFit";
import { kgText, weekBars, weekValue, weekWords, type CardDay, type WeekBar, type WeekPage } from "./trainingCard";
import { NUMBERS, weekStart, type TrainingNumbers } from "./trainingNumbers";

// ---- Strength ----

/** Each lift's muscles, as the API sends them. */
export type LiftMuscles = NonNullable<TrainingNumbersResponse["muscles"]>;

/** The lifts Strength counts: those with a day on its line, from their 4th time (`fit.fromTime`) and not a light one. */
export function countedLifts(answer: Pick<TrainingNumbersResponse, "lifts">, numbers: TrainingNumbers = NUMBERS): string[] {
  const { fromTime } = numbers.card.strength.fit;
  return answer.lifts.filter((lift) => lift.points.slice(fromTime - 1).some((point) => !point.light)).map((lift) => lift.exerciseId);
}

/**
 * Each lift's weight in a muscle's line: 1 where the muscle is a main one, `helping` where the lift helps it. For all
 * muscles (`muscle` null) a compound lift weighs 1 and an isolation one `isolation`. Only `lifts` (the counted ones)
 * are in it.
 */
export function liftWeights(muscle: string | null, lifts: readonly string[], muscles: LiftMuscles, numbers: TrainingNumbers = NUMBERS): Record<string, number> {
  const weights: Record<string, number> = {};
  for (const id of lifts) {
    if (muscle == null) weights[id] = muscles[id]?.isolation ? numbers.card.strength.isolation : 1;
    else if (muscles[id]?.main.includes(muscle)) weights[id] = 1;
    else if (muscles[id]?.helping.includes(muscle)) weights[id] = numbers.card.strength.helping;
  }
  return weights;
}

/** A group's weights (Push, Pull, Legs): each lift at its most over the group's muscles. */
export function groupWeights(group: readonly string[], lifts: readonly string[], muscles: LiftMuscles, numbers: TrainingNumbers = NUMBERS): Record<string, number> {
  const weights: Record<string, number> = {};
  for (const muscle of group) {
    for (const [id, weight] of Object.entries(liftWeights(muscle, lifts, muscles, numbers))) weights[id] = Math.max(weights[id] ?? 0, weight);
  }
  return weights;
}

/** Each lift's best est. max over the days, and the day of it. */
export function liftBests(days: readonly CardDay[]): Map<string, { value: number; date: string }> {
  const best = new Map<string, { value: number; date: string }>();
  for (const day of days) {
    for (const [id, point] of Object.entries(day.lifts)) {
      const held = best.get(id);
      if (!held || point.value > held.value) best.set(id, { value: point.value, date: day.date });
    }
  }
  return best;
}

/**
 * Strength on each day as % of its highest day, read from the lifts in `weights` all at once (lib/strengthFit.ts), so a
 * lift starting or stopping doesn't move the line. Null on a day none of them was done, on a light one, or before their
 * 4th time (`fit.fromTime`). Give it the whole history and slice the window from it: a day then reads the same wherever the
 * window sits.
 */
export function strengthSeries(days: readonly CardDay[], weights: Record<string, number>, numbers: TrainingNumbers = NUMBERS): SeriesDay[] {
  const line = fitStrength(days, weights, numbers.card.strength.fit);
  const top = Math.max(...line.map((value) => value ?? 0));
  return days.map(({ date }, i) => {
    const value = line[i];
    return { date, value: value == null ? null : (value / top) * 100 };
  });
}

/** A history's lines by their weights, each worked out once: the map, the groups and a picked muscle share them. */
export function strengthLines(days: readonly CardDay[], numbers: TrainingNumbers = NUMBERS): (weights: Record<string, number>) => SeriesDay[] {
  const lines = new Map<string, SeriesDay[]>();
  return (weights) => {
    const key = JSON.stringify(weights);
    const line = lines.get(key) ?? strengthSeries(days, weights, numbers);
    lines.set(key, line);
    return line;
  };
}

export const lastValue = (series: readonly SeriesDay[]) => [...series].reverse().find((day) => day.value != null) ?? null;
export const firstValue = (series: readonly SeriesDay[]) => series.find((day) => day.value != null) ?? null;

/** "+3%", "−2%", "0%": a change in percent. */
export const change = (value: number) => `${signed(Math.round(value), 0)}%`;

/** How far `value` is from `base`, in percent. */
export const percentFrom = (base: number, value: number) => (value / base - 1) * 100;

/**
 * How the chart reads a value: as the change since the first one in the dates, like the big number. With none in the
 * dates its line only passes through them, so there it's the change since the last one `before`.
 */
export function gainSince(window: readonly SeriesDay[], before?: { value: number }): (value: number) => number {
  const base = firstValue(window)?.value ?? before?.value;
  return (value) => (base ? percentFrom(base, value) : 0);
}
/** The change, in percent, that a line read from `lifts` lifts can't tell from day-to-day ups and downs. */
export function noiseOf(lifts: number, numbers: TrainingNumbers = NUMBERS): number {
  const { share, few, fewLifts } = numbers.card.strength.steady;
  return (lifts <= fewLifts ? few : share) * 100;
}
/** A change as the Strength page says it in a row: "+4%", or "steady" under the noise. */
export const movedText = (percent: number, lifts: number, numbers: TrainingNumbers = NUMBERS) =>
  Math.abs(percent) < noiseOf(lifts, numbers) ? "steady" : change(percent);
/** The same as its big number: "+13%" or "Steady". */
export const gainText = (percent: number, lifts: number, numbers: TrainingNumbers = NUMBERS) =>
  Math.abs(percent) < noiseOf(lifts, numbers) ? "Steady" : change(percent);

/** The body map's shade for a muscle's % of best: idle with none (or none lately), else a step darker at each tone. */
export type Tone = "idle" | "t1" | "t2" | "t3" | "t4";
export function toneOf(value: number | null, numbers: TrainingNumbers = NUMBERS): Tone {
  if (value == null) return "idle";
  const steps = numbers.card.strength.tones.filter((tone) => value >= tone).length;
  return (["t1", "t2", "t3", "t4"] as const)[Math.min(3, steps)];
}

/**
 * Each muscle's % of best now, for the map: its line's last value, or null when it has none or its last is older than
 * `staleAfterDays`. `lineOf` is the history's (`strengthLines`).
 */
export function muscleShares(
  lineOf: (weights: Record<string, number>) => readonly SeriesDay[],
  muscleIds: readonly string[],
  lifts: readonly string[],
  muscles: LiftMuscles,
  today: string,
  numbers: TrainingNumbers = NUMBERS,
): Record<string, number | null> {
  return Object.fromEntries(muscleIds.map((muscle) => {
    const last = lastValue(lineOf(liftWeights(muscle, lifts, muscles, numbers)));
    return [muscle, last && diffDays(today, last.date) <= numbers.card.staleAfterDays ? last.value : null];
  }));
}

/** The last day a lift with `muscle` as a main one was done, or null. */
export function lastTrained(days: readonly CardDay[], muscle: string, muscles: LiftMuscles): string | null {
  for (let i = days.length - 1; i >= 0; i--) if (Object.keys(days[i].lifts).some((id) => muscles[id]?.main.includes(muscle))) return days[i].date;
  return null;
}

/**
 * The big lift a muscle's line is read without: of the lifts in it (`weights`), the most done main compound one, when it
 * was last done more than `withoutDays` ago while another went on. The line can't say how that lift is. It's named
 * when its last day is in the dates shown: before them it has no part in the line, and after them it was still done.
 */
export function liftGone(
  answer: Pick<TrainingNumbersResponse, "lifts">,
  weights: Record<string, number>,
  muscles: LiftMuscles,
  dates: { from: string; to: string },
  today: string,
  numbers: TrainingNumbers = NUMBERS,
): { id: string; since: string; now: string[] } | null {
  // The answer lists the most done first.
  const lifts = answer.lifts.filter((lift) => weights[lift.exerciseId]).map((lift) => ({ id: lift.exerciseId, since: lift.points.at(-1)!.date }));
  const old = (lift: { since: string }) => diffDays(today, lift.since) > numbers.card.strength.withoutDays;
  const big = lifts.find((lift) => weights[lift.id] === 1 && !muscles[lift.id]?.isolation);
  if (!big || big.since < dates.from || big.since > dates.to) return null;
  if (!old(big) || lifts.every(old)) return null;
  return { ...big, now: lifts.filter((lift) => !old(lift) && weights[lift.id] === 1).map((lift) => lift.id) };
}

/** What a line without its big lift is read from: "Leg Extensions", "3 other lifts", or only "helping lifts". */
export function readFrom(now: readonly string[], names: Record<string, string>): string {
  if (!now.length) return "helping lifts";
  return now.length === 1 ? names[now[0]] ?? now[0] : `${now.length} other lifts`;
}

export interface StrengthSummary {
  /** The change over the dates shown: "+13%", "Steady", or "–" with no value in them. */
  gain: string;
  /** The first day it's counted from, "" with no gain. */
  since: string;
  /** Where the dates' last value stands against the highest day there has been, "" with no gain. */
  best: string;
  note: string;
}

/**
 * The Strength page's summary beside the map: the change from the first value in the dates shown to the last, where
 * that last one stands against your best, and a note. A picked muscle's note is its week ("2× this week · 9 sets") or
 * when it was last trained; with all muscles, how you're doing against before your last break. `full` is % of its
 * highest day (`strengthSeries`), and `lifts` how many lifts the line is read from.
 */
export function strengthSummary(
  args: {
    window: readonly SeriesDay[];
    full: readonly SeriesDay[];
    lifts: number;
    muscle: string | null;
    /** This week's (the calendar week's) row. */
    week: CardWeek | null;
    lastTrained: string | null;
    today: string;
    /** The last folded gap: its first day and its length as shown ("3w"). */
    gap: { start: string; short: string } | null;
  },
  numbers: TrainingNumbers = NUMBERS,
): StrengthSummary {
  const { window, full, lifts, muscle, week, today, gap } = args;
  const start = firstValue(window);
  const end = lastValue(window);
  let note = "";
  if (muscle) {
    const row = week?.muscles?.[muscle];
    if (row && row.sets > 0) {
      const sets = Math.round(row.sets * 2) / 2;
      note = `${row.days}× this week · ${formatDecimal(sets, 1).replace(/\.0$/, "")} ${sets === 1 ? "set" : "sets"}`;
    } else if (args.lastTrained) {
      const days = diffDays(today, args.lastTrained);
      note = `Last trained ${days < 14 ? `${days} ${days === 1 ? "day" : "days"}` : awayText(days)} ago`;
    } else note = "Not trained yet";
  } else if (gap && end && end.date > gap.start) {
    const before = [...full].reverse().find((day) => day.value != null && day.date < gap.start);
    if (before?.value) {
      const kept = Math.round((end.value! / before.value) * 100);
      note = kept >= 100 ? `${change(kept - 100)} on before your ${gap.short} break` : `Back to ${kept}% of before your ${gap.short} break`;
    }
  }
  if (!start || !end) return { gain: "–", since: "", best: "", note };
  const gain = gainText(percentFrom(start.value!, end.value!), lifts, numbers);
  return { gain, since: `since ${dayMonth(start.date)}`, best: underBest(full, end.value!, lifts, numbers), note };
}

/** "At your best", "Close to your best" (under the noise), or "9% under your best (2 Nov)". */
function underBest(full: readonly SeriesDay[], value: number, lifts: number, numbers: TrainingNumbers): string {
  const under = 100 - value;
  if (under < 100 - numbers.card.strength.atBest) return "At your best";
  if (under < noiseOf(lifts, numbers)) return "Close to your best";
  const top = full.find((day) => day.value === 100);
  // The date stays whole when the line takes two.
  return `${Math.round(under)}% under your best${top ? ` (${dayMonth(top.date).replace(" ", "\u00a0")})` : ""}`;
}

/** A line's change over the window in a row's words ("+4%", "steady"), or "–" with fewer than one value. */
export function windowChange(window: readonly SeriesDay[], lifts: number, numbers: TrainingNumbers = NUMBERS): string {
  const a = firstValue(window);
  const b = lastValue(window);
  return a && b ? movedText(percentFrom(a.value!, b.value!), lifts, numbers) : "–";
}

/** The diet phases over the window's days, as runs of one phase each, in px; days without a phase have none. */
export function phaseRuns(dates: readonly string[], phases: readonly DietPhase[], perDay: number): { kind: DietPhase["kind"]; left: number; width: number }[] {
  const runs: { kind: DietPhase["kind"] | null; left: number; width: number }[] = [];
  dates.forEach((date, index) => {
    const kind = phases.find((phase) => date >= phase.from && date <= phase.to)?.kind ?? null;
    const prev = runs.at(-1);
    if (prev && prev.kind === kind) prev.width += perDay;
    else runs.push({ kind, left: index * perDay, width: perDay });
  });
  return runs.filter((run): run is { kind: DietPhase["kind"]; left: number; width: number } => run.kind != null);
}

export const PHASE_NAMES: Record<DietPhase["kind"], string> = { cut: "Cut", maintain: "Maintain", bulk: "Bulk" };

/**
 * The Strength page's diet row: how strength went through your last cut or bulk ("+4%", "steady": its end against the
 * last day before it), "Cutting since 9 Nov" while it's still going; with neither, since you started maintaining; with
 * no targets, none. `lifts` is how many the line is read from.
 */
export function phaseRow(full: readonly SeriesDay[], phases: readonly DietPhase[], lifts: number, numbers: TrainingNumbers = NUMBERS): { label: string; value: string } {
  const valued = (phase: DietPhase) => full.some((day) => day.value != null && day.date >= phase.from && day.date <= phase.to);
  const phase = [...phases].reverse().find((item) => item.kind !== "maintain" && valued(item)) ?? [...phases].reverse().find(valued);
  if (!phase) return { label: phases.length ? "Diet phases" : "Diet phases from your targets", value: "–" };
  const inside = full.filter((day) => day.value != null && day.date >= phase.from && day.date <= phase.to);
  const end = inside.at(-1)!;
  const start = [...full].reverse().find((day) => day.value != null && day.date < phase.from) ?? inside[0];
  // The last phase runs to today, so it's still going.
  const going = phase === phases.at(-1);
  const dates = `${dayMonth(phase.from)} – ${dayMonth(phase.to)}`;
  const value = movedText(percentFrom(start.value!, end.value!), lifts, numbers);
  if (phase.kind === "cut") return { label: going ? `Cutting since ${dayMonth(phase.from)}` : `Through your cut (${dates})`, value };
  if (phase.kind === "bulk") return { label: going ? `Bulking since ${dayMonth(phase.from)}` : `Through your bulk (${dates})`, value };
  return { label: `Maintaining since ${dayMonth(phase.from)}`, value };
}

export interface LiftRow { id: string; name: string; sub: string; best: string }

/**
 * A picked muscle's lifts: its heaviest-weighted, then most done, three; each with its est. max now (and the day of it,
 * once that's over `withoutDays` old) and its best. Now is the last normal day, as a light one reads low on purpose.
 */
export function liftRows(
  weights: Record<string, number>,
  days: readonly CardDay[],
  bests: ReadonlyMap<string, { value: number }>,
  names: Record<string, string>,
  today: string,
  count = 3,
  numbers: TrainingNumbers = NUMBERS,
): LiftRow[] {
  const done = (id: string) => days.filter((day) => day.lifts[id]).length;
  return Object.entries(weights)
    .sort((a, b) => b[1] - a[1] || done(b[0]) - done(a[0]))
    .slice(0, count)
    .map(([id]) => {
      const latest = [...days].reverse();
      const day = latest.find((day) => day.lifts[id] && !day.lifts[id].light) ?? latest.find((day) => day.lifts[id]);
      const best = bests.get(id);
      const old = day && diffDays(today, day.date) > numbers.card.strength.withoutDays;
      const sub = day ? `${kgText(day.lifts[id].value)} est. max${old ? ` · ${dayMonth(day.date)}` : ""}` : "";
      return { id, name: names[id] ?? id, sub, best: best ? `best ${kgText(best.value)}` : "–" };
    });
}

// ---- This week ----

export const TILES = ["workouts", "sets", "time", "effort", "cardio", "volume"] as const satisfies readonly WeekPage[];
export type Tile = (typeof TILES)[number];
export const TILE_LABELS: Record<Tile, string> = { workouts: "Workouts", sets: "Hard sets", time: "Time", effort: "Effort", cardio: "Cardio", volume: "Volume" };

/** Each tile's weeks in the window. */
export function tileBars(weeks: readonly CardWeek[], from: string, to: string, today: string, numbers: TrainingNumbers = NUMBERS): Record<Tile, WeekBar[]> {
  return Object.fromEntries(TILES.map((tile) => [tile, weekBars(tile, weeks, from, to, today, numbers)])) as Record<Tile, WeekBar[]>;
}

/** A break as your usual reads it: a fold's first and last empty days, and how many days it ran (lib/folds). */
export interface Break { start: string; end: string; days: number }

/**
 * The weeks your usual is the average of (docs/training.md → Your usual), newest first: up to `usual.weeks` whole
 * weeks before the shown one. A week counts with whatever it had, a small or an empty one too (a week off isn't a
 * break). It doesn't when it touches a break (14 or more days without a workout, a fold): one wholly inside, or the
 * half-week you left or came back in. Nor does a week from before `firstDay` (your first workout), which is part of
 * one. A break of `usual.freshStartWeeks` or longer starts your usual afresh: no week before it counts. Shorter ones
 * are stepped over, but never more than `usual.lookBackWeeks` back. A week that touches days the plans waited (`away`,
 * lib/life.ts `awaySpans`: Away, Not 100% resting) is stepped over too, however long: it never starts your usual afresh.
 */
export function usualWeeks(shown: string, firstDay: string | null, breaks: readonly Break[], numbers: TrainingNumbers = NUMBERS, away: readonly Break[] = []): string[] {
  const cfg = numbers.card.week.usual;
  if (!firstDay) return [];
  const fresh = [...breaks].reverse().find((gap) => gap.end < shown && gap.days >= cfg.freshStartWeeks * 7);
  const out: string[] = [];
  for (let back = 1; back <= cfg.lookBackWeeks && out.length < cfg.weeks; back++) {
    const start = addDays(shown, -7 * back);
    const end = addDays(start, 6);
    if (start < firstDay || (fresh && start <= fresh.end)) break;
    if ([...breaks, ...away].some((gap) => start <= gap.end && end >= gap.start)) continue;
    out.push(start);
  }
  return out;
}

export interface TileRow { tile: Tile; label: string; value: string; sub: string; trend: "up" | "down" | "same" }

/**
 * The six numbers for the shown week against your usual: the average of the `usual` weeks (`usualWeeks`), once there
 * are `usual.minWeeks` of them. With `soFar` (the shown week is still going) a usual week's totals are its totals by
 * the same weekday; effort is an average, so it takes the whole week, and only weeks that logged a RIR. Within
 * `usualWithin` of it reads as usual. Effort is lower when harder, so it says harder or easier.
 */
export function weekTiles(weeks: readonly CardWeek[], shown: string, usual: readonly string[], soFar: boolean, numbers: TrainingNumbers = NUMBERS): TileRow[] {
  const cfg = numbers.card.week;
  const byStart = new Map(weeks.map((week) => [week.start, week]));
  const shownWeek = byStart.get(shown);
  const counted = usual.map((start) => byStart.get(start)).filter((week): week is CardWeek => week != null);
  const enough = counted.length >= cfg.usual.minWeeks;
  return TILES.map((tile) => {
    const now = shownWeek ? weekValue(tile, shownWeek) : 0;
    const valueOf = (week: CardWeek) => weekValue(tile, soFar && tile !== "effort" && week.soFar ? { ...week, ...week.soFar } : week);
    const list = counted.filter((week) => tile !== "effort" || week.rir).map(valueOf);
    const usualValue = enough && list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : null;
    const same = usualValue == null || Math.abs(now - usualValue) <= usualValue * cfg.usualWithin || (tile === "effort" && !now);
    const trend = same ? "same" : now > usualValue! ? "up" : "down";
    let sub: string;
    if (usualValue == null) sub = "no usual yet";
    else if (tile === "effort") sub = !now ? `usual ${weekWords(tile, usualValue)}` : same ? "as usual" : now < usualValue ? "harder" : "easier";
    else sub = `usual ${tileValue(tile, tile === "workouts" ? Math.round(usualValue) : usualValue)}`;
    return { tile, label: TILE_LABELS[tile], value: tileValue(tile, now), sub, trend };
  });
}

/** A tile's number: "3", "14", "1h 05", "RIR 1.8", "35 min", "12.4 t". */
export function tileValue(tile: Tile, value: number): string {
  if (tile === "workouts" || tile === "sets") return formatDecimal(Math.round(value * 2) / 2, 1).replace(/\.0$/, "");
  return weekWords(tile, value);
}

/**
 * The shown week's dates and how many weeks its usual is from ("1 – 7 Dec · usual: 8 weeks"); short of `minWeeks`,
 * how far it's got ("usual: 1 of 3 weeks"). `toDay` names the weekday a week still going is compared to ("to Wed").
 */
export function weekPeriod(shown: string, usual: number, toDay: string | null = null, numbers: TrainingNumbers = NUMBERS): string {
  const end = addDays(shown, 6);
  const dates = shown.slice(0, 7) === end.slice(0, 7) ? `${Number(shown.slice(8))} – ${dayMonth(end)}` : `${dayMonth(shown)} – ${dayMonth(end)}`;
  const min = numbers.card.week.usual.minWeeks;
  const weeks = usual < min ? `${usual} of ${min} weeks` : `${usual} ${usual === 1 ? "week" : "weeks"}`;
  return `${dates} · ${toDay ? `to ${toDay}, ` : ""}usual: ${weeks}`;
}

/** The week the window ends in, which This week's numbers and grid show. */
export const shownWeek = (last: string, numbers: TrainingNumbers = NUMBERS) => weekStart(last, numbers);

// ---- The grid: sets per muscle a week ----

/** A grid row's name: "Back" for the lats and middle back, "Core" for the abs, short names where the library's are long. */
const ROW_NAMES: Record<string, string> = { "lats,middle-back": "Back", quadriceps: "Quads", abdominals: "Core" };
export const rowName = (muscles: readonly string[]) => ROW_NAMES[muscles.join()] ?? muscleLabel(muscles[0]);

export type GridCol = { kind: "week"; start: string } | { kind: "gap"; short: string };
export interface GridRow { name: string; cells: (number | null)[]; days: number }
export type Heat = "h0" | "h1" | "h2" | "h3" | "h4";

/**
 * Sets per muscle a week over the `gridWeeks` weeks to the shown one, from your first week on. A week wholly inside a
 * folded gap is left out, and a run of them is one narrow column with the gap's length. A row with more than one
 * muscle takes its most; its days are the shown week's days it was a main muscle.
 */
export function muscleGrid(
  weeks: readonly CardWeek[],
  shown: string,
  gaps: readonly { start: string; end: string; short: string }[],
  numbers: TrainingNumbers = NUMBERS,
): { cols: GridCol[]; rows: GridRow[] } {
  const cfg = numbers.card.week;
  const byStart = new Map(weeks.map((week) => [week.start, week]));
  const first = weeks[0]?.start ?? shown;
  const cols: GridCol[] = [];
  for (let i = cfg.gridWeeks - 1; i >= 0; i--) {
    const start = addDays(shown, -7 * i);
    if (start < first) continue;
    const gap = gaps.find((fold) => start >= fold.start && addDays(start, 6) <= fold.end);
    if (!gap) cols.push({ kind: "week", start });
    else if (cols.at(-1)?.kind !== "gap") cols.push({ kind: "gap", short: gap.short });
  }
  const setsOf = (start: string, muscle: string) => byStart.get(start)?.muscles?.[muscle]?.sets ?? 0;
  const rows = cfg.gridRows.map((muscles) => ({
    name: rowName(muscles),
    cells: cols.map((col) => (col.kind === "gap" ? null : Math.max(...muscles.map((muscle) => setsOf(col.start, muscle))))),
    days: Math.max(...muscles.map((muscle) => byStart.get(shown)?.muscles?.[muscle]?.days ?? 0)),
  }));
  return { cols, rows };
}

/** A cell's shade: none, then a step darker at each of `heat`'s sets. */
export function heatOf(sets: number, numbers: TrainingNumbers = NUMBERS): Heat {
  if (sets <= 0) return "h0";
  return (["h1", "h2", "h3", "h4"] as const)[Math.min(3, numbers.card.week.heat.filter((step) => sets >= step).length)];
}
