// The exercise page's numbers (README → Exercise library → Numbers): a chart card page per record the exercise keeps,
// its three numbers, the read-out of a held day, and the rows under the card (records, best weight for reps,
// workouts). Pure: the page passes the API's answer (`GET /api/workouts/exercises/{id}?range=all`) and today.
import type { ExerciseDay, ExerciseDaySet, ExerciseNumbersResponse } from "../api";
import { distanceText } from "./cardio";
import { compareWithLast, type Verdict } from "./compareLast";
import { dayMonth, range } from "./dates";
import type { ExerciseMeasure } from "./exercises";
import type { StripShape } from "./progressWindow";
import { carriedForward, likelyRange } from "./linesChart";
import { lineStrip } from "./progressWindow";
import { beats, maxText, type ExerciseRecord, type RepRecord } from "./records";
import { NUMBERS, type RecordKind, type TrainingNumbers } from "./trainingNumbers";
import { clock } from "./workout";

type Unit = "kg" | "reps" | "seconds" | "metres" | "pace";

interface PageSpec {
  /** The card's title on this page. */
  title: string;
  /** Its row under Records. */
  record: string;
  unit: Unit;
  /** A whole workout's total, not a set's best: its numbers are Last, Average and Workouts. */
  total?: boolean;
  /** What the ⓘ beside the title says. */
  info: (numbers: TrainingNumbers) => string;
}

const percent = (share: number) => `${Math.round(share * 100)}%`;

/** Every page the card can show, by the record it charts. Which ones an exercise gets comes from what it measures. */
export const EXERCISE_PAGES: Partial<Record<RecordKind, PageSpec>> = {
  estimatedMax: {
    title: "Est. max", record: "Est. max", unit: "kg",
    info: (numbers) => {
      const bands = numbers.estimatedMax.spreads;
      const first = bands[0];
      const last = bands[bands.length - 1];
      return `Each workout's best set: kg × (1 + (reps + reps in reserve) / 30), up to ${numbers.estimatedMax.maxReps} reps. `
        + `The shade is how far off it may be: ±${percent(first.spread)} at ${first.toFailure} reps or fewer to failure, up to ±${percent(last.spread)}. `
        + `Past ${numbers.estimatedMax.roughAbove} it's rough; a heavier set of fewer reps gives a closer number.`;
    },
  },
  heaviest: { title: "Heaviest", record: "Heaviest", unit: "kg", info: () => "The most weight on a working set in each workout. Warm-ups and drop sets don't count." },
  bestSet: { title: "Best set", record: "Best set", unit: "kg", info: () => "The most kg × reps in one working set of each workout." },
  bestSession: {
    title: "Workout volume", record: "Best workout", unit: "kg", total: true,
    info: () => "kg × reps added up over every set that counts in a workout: working and drop sets, not warm-ups.",
  },
  mostReps: { title: "Most reps", record: "Most reps", unit: "reps", info: () => "The most reps in one working set of each workout." },
  mostRepsSession: {
    title: "Reps in a workout", record: "Most in a workout", unit: "reps", total: true,
    info: () => "Reps added up over every set that counts in a workout: working and drop sets, not warm-ups.",
  },
  longestTime: { title: "Longest", record: "Longest", unit: "seconds", info: () => "The longest working set of each workout: a hold, or a run." },
  mostTimeSession: {
    title: "Time in a workout", record: "Most time", unit: "seconds", total: true,
    info: () => "Time added up over every set that counts in a workout.",
  },
  longestDistance: { title: "Farthest", record: "Farthest", unit: "metres", info: () => "The longest distance in one working set of each workout." },
  bestPace: {
    title: "Best pace", record: "Best pace", unit: "pace",
    info: (numbers) => `The fastest pace on a set of ${distanceText(numbers.paceMinMetres)} or more, per km. Lower is faster.`,
  },
};

/** What the trophy on a workout says for a rep record, which has no page. */
const REP_RECORD = "Rep record";

/** The card's pages for an exercise: its records, in their order, that have a page. */
export function pagesFor(measure: ExerciseMeasure, numbers: TrainingNumbers = NUMBERS): RecordKind[] {
  return (numbers.records[measure] ?? []).filter((kind) => EXERCISE_PAGES[kind] != null);
}

export const pageTitle = (kind: RecordKind) => EXERCISE_PAGES[kind]?.title ?? kind;
export const pageInfo = (kind: RecordKind, numbers: TrainingNumbers = NUMBERS) => EXERCISE_PAGES[kind]?.info(numbers) ?? "";

const fmt = (value: number) => value.toLocaleString("en-GB", { maximumFractionDigits: 1 });

/** A value as the pill and the numbers say it: "93 kg", "8 reps", "1:30", "5 km", "5:00 /km". */
export function valueText(kind: RecordKind, value: number): string {
  if (kind === "estimatedMax") return maxText(value);
  switch (EXERCISE_PAGES[kind]?.unit) {
    case "reps": return `${fmt(value)} ${value === 1 ? "rep" : "reps"}`;
    case "seconds": return clock(value);
    case "metres": return distanceText(value);
    case "pace": return `${clock(value)} /km`;
    default: return `${fmt(value)} kg`;
  }
}

/** A y label: the number alone ("80", "1:30", "5"). */
export function axisText(kind: RecordKind, value: number): string {
  switch (EXERCISE_PAGES[kind]?.unit) {
    case "seconds": case "pace": return clock(value);
    case "metres": return value >= 1000 ? fmt(Math.round(value / 100) / 10) : fmt(value);
    default: return fmt(value);
  }
}

/** A change: "+2.5 kg", "−1 rep", "+0:15". */
function changeText(kind: RecordKind, change: number): string {
  const sign = change > 0 ? "+" : change < 0 ? "−" : "";
  const size = Math.abs(change);
  switch (EXERCISE_PAGES[kind]?.unit) {
    case "reps": return `${sign}${fmt(size)}`;
    case "seconds": case "pace": return `${sign}${clock(size)}`;
    case "metres": return `${sign}${distanceText(size)}`;
    default: return `${sign}${Math.round(size * 2) / 2} kg`;
  }
}

/** One day's workouts of the exercise (two on a day are read as one): each record's value, the best set, what it beat. */
export interface DayNumbers {
  date: string;
  values: Partial<Record<RecordKind, number>>;
  best: ExerciseDay["best"];
  beat: RecordKind[];
}

/** A day of the chart's history; most have no workout. `light`: its workout was light on purpose (a lighter week). */
export interface ChartDay { date: string; day: DayNumbers | null; light?: boolean }

/** A light day says nothing of how strong you are, so Est. max keeps it out of its line, numbers and strip. */
const aside = (kind: RecordKind, { light }: ChartDay) => !!light && kind === "estimatedMax";

function merge(a: DayNumbers, b: ExerciseDay): DayNumbers {
  const values = { ...a.values };
  for (const [kind, value] of Object.entries(b.values) as [RecordKind, number][]) {
    const held = values[kind];
    if (held == null || beats(kind, value, held)) values[kind] = value;
  }
  const best = !a.best || (b.best && b.best.estimate.value > a.best.estimate.value) ? b.best ?? a.best : a.best;
  return { date: a.date, values, best, beat: [...new Set([...a.beat, ...b.new])] };
}

/** Every day from the first workout to today, oldest first: the history the card's window slides over. */
export function chartDays(days: readonly ExerciseDay[], today: string, light: ReadonlySet<string> = new Set()): ChartDay[] {
  if (!days.length) return [];
  const byDate = new Map<string, DayNumbers>();
  for (const day of days) {
    const held = byDate.get(day.date);
    byDate.set(day.date, held ? merge(held, day) : { date: day.date, values: { ...day.values }, best: day.best, beat: [...day.new] });
  }
  return range(days[0].date, today).map((date) => {
    const day = byDate.get(date) ?? null;
    return day && light.has(date) ? { date, day, light: true } : { date, day };
  });
}

/**
 * A page's points in the window, as SeriesChart takes them. Est. max carries the estimate's range: all of it is
 * possible, and the likely part is `likelyShare` of it (the Training numbers card's setting, so the two agree). A light
 * day's is a pale dot off the line (`light`).
 */
export function seriesOf(kind: RecordKind, window: readonly ChartDay[], numbers: TrainingNumbers = NUMBERS) {
  return window.map((at) => {
    const { date, day } = at;
    if (aside(kind, at)) return { date, value: null, light: day?.values[kind] ?? null };
    const value = day?.values[kind] ?? null;
    const band = kind === "estimatedMax" && value != null ? day?.best?.estimate ?? null : null;
    const likely = band && value != null ? likelyRange(value, band.low, band.high, numbers.card.likelyShare) : null;
    return {
      date, value, low: band?.low ?? null, high: band?.high ?? null,
      likelyLow: likely?.low ?? null, likelyHigh: likely?.high ?? null, record: !!day?.beat.includes(kind),
    };
  });
}

/** The strip: each day carries the last workout's value forward, so the miniature is one line, broken where the chart's is. */
export function stripOf(kind: RecordKind, strip: readonly ChartDay[]): StripShape {
  const dates = strip.map((day) => day.date);
  const values = strip.map((at) => {
    const { day } = at;
    const value = aside(kind, at) ? null : day?.values[kind];
    if (value == null) return null;
    const estimate = kind === "estimatedMax" ? day?.best?.estimate : null;
    return { value, spread: estimate ? (estimate.high - estimate.low) / 2 : null };
  });
  return lineStrip(dates, carriedForward(dates, values).map((point) => point ?? { value: null, spread: null }));
}

export interface Stat { label: string; value: string; sub: string }

/** A page's three numbers over the window: Now (or Last), the change and the best; for a total, Last, Average, Workouts. */
export function statsOf(kind: RecordKind, window: readonly ChartDay[], records: readonly ExerciseRecord[]): Stat[] {
  const done = window.flatMap((at) => (!aside(kind, at) && at.day?.values[kind] != null ? [{ date: at.day.date, value: at.day.values[kind]!, estimate: at.day.best?.estimate ?? null }] : []));
  const last = done[done.length - 1];
  const first = done[0];
  const now: Stat = kind === "estimatedMax" && last?.estimate
    ? { label: "Now", value: maxText(last.estimate.value), sub: `${Math.round(last.estimate.low)}–${Math.round(last.estimate.high)}${last.estimate.rough ? " · rough" : ""}` }
    : { label: "Last", value: last ? valueText(kind, last.value) : "–", sub: last ? dayMonth(last.date) : "none in range" };
  if (EXERCISE_PAGES[kind]?.total) {
    const average = done.length ? done.reduce((sum, row) => sum + row.value, 0) / done.length : null;
    return [
      now,
      { label: "Average", value: average == null ? "–" : valueText(kind, Math.round(average)), sub: "a workout" },
      { label: "Workouts", value: String(done.length), sub: "in this range" },
    ];
  }
  const record = records.find((row) => row.kind === kind);
  return [
    now,
    { label: "Change", value: done.length > 1 ? changeText(kind, last.value - first.value) : "–", sub: done.length > 1 ? `since ${dayMonth(first.date)}` : "needs 2 workouts" },
    { label: "Best", value: record ? valueText(kind, record.value) : "–", sub: record ? dayMonth(record.date) : "none yet" },
  ];
}

/** What a held finger reads on `index` of the window: the workout on or before that day, or the day itself. */
export function readoutOf(kind: RecordKind, window: readonly ChartDay[], index: number): { date: string; text: string } | null {
  const at = window[index];
  if (!at) return null;
  for (let i = index; i >= 0; i--) {
    const day = window[i].day;
    const value = day?.values[kind];
    if (day == null || value == null) continue;
    const best = day.best;
    if (aside(kind, window[i])) {
      return { date: day.date, text: [dayMonth(day.date), maxText(value), best && `${fmt(best.kg)} × ${best.reps}`, "light week"].filter(Boolean).join(" · ") };
    }
    const text = kind === "estimatedMax" && best
      ? `${dayMonth(day.date)} · ${maxText(value)} (${Math.round(best.estimate.low)}–${Math.round(best.estimate.high)}) · ${fmt(best.kg)} × ${best.reps}`
      : `${dayMonth(day.date)} · ${valueText(kind, value)}`;
    return { date: day.date, text };
  }
  return { date: at.date, text: `${dayMonth(at.date)} · no workout` };
}

/** A record's row under Records; `page` is its page on the card, or −1 without one. */
export interface RecordRow { kind: RecordKind; label: string; value: string; sub: string; page: number }

function recordSub(record: ExerciseRecord): string {
  const set = record.kg != null && record.reps != null ? `${fmt(record.kg)} × ${record.reps}` : "";
  switch (record.kind) {
    case "estimatedMax": case "bestSet": return set;
    case "heaviest": return record.reps != null ? `for ${record.reps} ${record.reps === 1 ? "rep" : "reps"}` : "";
    case "bestSession": return "kg × reps, all sets";
    case "mostReps": return "in a set";
    case "mostRepsSession": case "mostTimeSession": return "all sets";
    case "bestPace": return record.metres != null && record.seconds != null ? `${distanceText(record.metres)} in ${clock(record.seconds)}` : "";
    default: return "in a set";
  }
}

export function recordRows(records: readonly ExerciseRecord[], pages: readonly RecordKind[]): RecordRow[] {
  return records.flatMap((record) => {
    const spec = EXERCISE_PAGES[record.kind];
    if (!spec) return [];
    const sub = [recordSub(record), dayMonth(record.date)].filter(Boolean).join(" · ");
    return [{ kind: record.kind, label: spec.record, value: valueText(record.kind, record.value), sub, page: pages.indexOf(record.kind) }];
  });
}

/** Best weight for reps, with a run of rep counts that share a weight and a day as one row ("1–10 reps"). */
export interface RepRow { from: number; to: number; kg: number; setReps: number; date: string }

export function repRows(rows: readonly RepRecord[]): RepRow[] {
  const out: RepRow[] = [];
  for (const row of rows) {
    const held = out[out.length - 1];
    if (held && held.kg === row.kg && held.date === row.date && held.to === row.reps - 1) held.to = row.reps;
    else out.push({ from: row.reps, to: row.reps, kg: row.kg, setReps: row.setReps, date: row.date });
  }
  return out;
}

export const repsText = (reps: number) => `${reps} ${reps === 1 ? "rep" : "reps"}`;
export const repLabel = (row: RepRow) => (row.from === row.to ? repsText(row.from) : `${row.from}–${row.to} reps`);

/** A greyed row under Best weight for reps: what the est. max puts on a rep count no set has reached yet. */
export interface RepEstimate { reps: number; kg: number; rough: boolean }

/**
 * The weight for each rep count in `repEstimatesAt` past the most reps done (up to `repRecordsUpTo`), from the est.
 * max record by Epley the other way round (max × 30 / (30 + reps)), to failure. Rounded down to 0.5 kg, and never
 * more than the record for the most reps done: more reps can't be put at more weight than fewer reps were.
 */
export function repEstimates(repRecords: readonly RepRecord[], records: readonly ExerciseRecord[], numbers: TrainingNumbers = NUMBERS): RepEstimate[] {
  const max = records.find((record) => record.kind === "estimatedMax")?.value;
  const top = repRecords.reduce<RepRecord | null>((held, row) => (!held || row.reps > held.reps ? row : held), null);
  if (max == null || max <= 0 || !top) return [];
  return numbers.repEstimatesAt
    .filter((reps) => reps > top.reps && reps <= numbers.repRecordsUpTo)
    .map((reps) => ({
      reps,
      kg: Math.min(top.kg, Math.floor(((max * 30) / (30 + reps)) * 2) / 2),
      rough: reps > numbers.estimatedMax.roughAbove,
    }));
}

/** One workout in the list: its sets in short ("65 × 12 · 11 · 10"), its headline value, and its trophy. */
export interface WorkoutRow {
  workoutId: string;
  date: string;
  sets: string;
  value: string;
  /** The record it set that a workout announces (the first in the announce order), or "". */
  record: string;
  /** Against the workout before it, on the newest row only: "Up from 26 Nov". */
  against: string;
  verdict: Verdict | null;
}

function setsText(done: readonly ExerciseDaySet[], measure: ExerciseMeasure): string {
  const shown = done.filter((set) => set.type !== "warmup");
  const main = shown.filter((set) => set.type === "working");
  const drops = shown.length - main.length;
  const list = main.length ? main : shown;
  let text: string;
  switch (measure) {
    case "reps": text = `${list.map((set) => set.reps ?? 0).join(" · ")} reps`; break;
    case "time": text = list.map((set) => clock(set.seconds ?? 0)).join(" · "); break;
    case "distance_time": text = list.map((set) => [set.metres != null ? distanceText(set.metres) : null, set.seconds != null ? clock(set.seconds) : null].filter(Boolean).join(" in ")).join(" · "); break;
    case "weight_distance": text = list.map((set) => `${fmt(set.kg ?? 0)} kg × ${distanceText(set.metres ?? 0)}`).join(" · "); break;
    default: {
      const kg = list[0]?.kg;
      text = list.every((set) => set.kg === kg)
        ? `${fmt(kg ?? 0)} × ${list.map((set) => set.reps ?? 0).join(" · ")}`
        : list.map((set) => `${fmt(set.kg ?? 0)}×${set.reps ?? 0}`).join(" · ");
    }
  }
  return drops && main.length ? `${text} + ${drops === 1 ? "drop" : `${drops} drops`}` : text;
}

const compareSets = (done: readonly ExerciseDaySet[]) => done.map((set) => ({ ...set, done: true }));
const VERDICT_WORDS: Record<Verdict, string> = { up: "Up", same: "Same as", down: "Down" };

/** The window's workouts, newest first. `all` is every workout (for the newest one's comparison with the one before). */
export function workoutRows(all: readonly ExerciseDay[], from: string, to: string, measure: ExerciseMeasure, numbers: TrainingNumbers = NUMBERS): WorkoutRow[] {
  const headline = pagesFor(measure, numbers)[0];
  const newest = all[all.length - 1];
  const before = all[all.length - 2];
  const comparison = newest && before ? compareWithLast(compareSets(newest.done), compareSets(before.done), measure, numbers) : null;
  const order = (kind: RecordKind) => (numbers.announce.indexOf(kind) < 0 ? numbers.announce.length : numbers.announce.indexOf(kind));
  return all
    .filter((day) => day.date >= from && day.date <= to)
    .reverse()
    .map((day) => {
      const top = [...day.new].sort((a, b) => order(a) - order(b))[0];
      const value = headline != null ? day.values[headline] : undefined;
      const isNewest = day === newest && comparison != null;
      return {
        workoutId: day.workoutId,
        date: day.date,
        sets: setsText(day.done, measure),
        value: value == null ? "" : valueText(headline, value),
        record: top == null ? "" : top === "repRecord" ? REP_RECORD : EXERCISE_PAGES[top]?.record ?? "",
        against: isNewest ? `${VERDICT_WORDS[comparison.verdict]} ${comparison.verdict === "same" ? "" : "from "}${dayMonth(before.date)}` : "",
        verdict: isNewest ? comparison.verdict : null,
      };
    });
}

/** Whether the answer has anything to chart. */
export const hasNumbers = (answer: ExerciseNumbersResponse | null) => !!answer && answer.days.length > 0;

