// Stuck lifts (docs/training.md → Stuck lifts; issue #330): which lifts and muscles haven't got stronger for some weeks
// of training, read from the same line as Home's Strength chart (lib/strengthFit.ts). Every threshold is in
// shared/training-numbers.json → plateau; the functions only read it. Never blaming: a lift is flat, not failing.
import type { DietPhase, TrainingNumbersResponse } from "../api";
import { addDays, dayMonth, diffDays } from "./dates";
import { muscleLabel } from "./exercises";
import { signed } from "./format";
import { cardDays, type CardDay } from "./trainingCard";
import { countedLifts, liftWeights, noiseOf, strengthSeries } from "./trainingPages";
import { NUMBERS, weekStart, type TrainingNumbers } from "./trainingNumbers";

/**
 * `few` is too early to say, `back` is catching up after a break, `holding` is no gain while cutting, `quiet` is
 * flat or going down but answered: not to be brought up.
 */
export type Kind = "up" | "flat" | "slip" | "holding" | "back" | "few" | "quiet";

export interface Read {
  kind: Kind;
  /** flat, slip and holding: how long, in weeks of training; back: weeks since you came back. */
  weeks: number;
  /** The change since `since`, in percent. back: what you're at, as % of before the break. */
  change: number;
  /** The day it's counted from. */
  since: string;
  /** Workouts since then, light ones left out; back: from that day on. */
  workouts: number;
  /** It's down by more than day-to-day ups and downs. */
  dropped?: boolean;
}

/** The two the app flags. */
export type Stuck = Read & { kind: "flat" | "slip" };
export const flagged = (read: Read | undefined): read is Stuck => read?.kind === "flat" || read?.kind === "slip";

export interface Reads {
  lifts: Record<string, Read>;
  muscles: Record<string, Read>;
}

interface History {
  days: readonly CardDay[];
  today: string;
  phases: readonly DietPhase[];
  /** The first days of the light weeks: a week with any lift's light day in it. */
  light: readonly string[];
}

type Line = { date: string; value: number }[];
const valueOn = (line: Line, date: string) => {
  for (let i = line.length - 1; i >= 0; i--) if (line[i].date <= date) return line[i];
  return undefined;
};

/** One line: the lifts in `weights`, of which `main` are the ones that count as training it. */
function readLine(history: History, weights: Record<string, number>, main: readonly string[], numbers: TrainingNumbers): Read {
  const cfg = numbers.plateau;
  const { breakDays } = numbers.card.strength.fit;
  const { today, light } = history;
  const ids = Object.keys(weights);
  const days = history.days.filter((day) => ids.some((id) => day.lifts[id]));
  /** A light day is still training, so it doesn't make a break, but it isn't one of the workouts read. */
  const trained = days.filter((day) => main.some((id) => day.lifts[id])).map((day) => day.date);
  const workouts = days.filter((day) => main.some((id) => day.lifts[id] && !day.lifts[id].light)).map((day) => day.date);
  const lightIn = (from: string, to: string) => light.filter((start) => start > from && start <= to).length;
  /** `weeks` of training before `day`: a light week in between takes it a week further back. */
  const before = (day: string) => {
    let weeks = cfg.weeks;
    while (weeks < cfg.weeks + lightIn(addDays(day, -7 * weeks), day)) weeks++;
    return addDays(day, -7 * weeks);
  };
  const from = before(today);
  const few: Read = { kind: "few", weeks: 0, change: 0, since: from, workouts: workouts.filter((date) => date > from).length };
  // Not done for longer than a break: you're on one now, so there's nothing to say.
  const latest = trained.at(-1);
  if (!latest || diffDays(today, latest) > breakDays) return few;

  /** Where the last break ended: the first day done again, and how many came before. */
  let resumed = trained.length - 1;
  while (resumed > 0 && diffDays(trained[resumed], trained[resumed - 1]) <= breakDays) resumed--;
  const back = resumed > 0 ? trained[resumed] : "";
  const lineOn = (day: string): Line => strengthSeries(days.filter((item) => item.date <= day), weights, numbers)
    .flatMap(({ date, value }) => (value == null ? [] : [{ date, value }]));
  const whole = lineOn(today);
  // What you lifted before your last break is no top to have fallen from.
  const line = whole.filter((point) => point.date >= back);
  if (back > from) {
    const left = valueOn(whole, trained[resumed - 1]);
    const now = line.at(-1);
    if (!left || !now) return few;
    const change = (now.value / left.value) * 100;
    // Caught up, and too early to say more.
    if (Math.round(change) >= 100) return few;
    return {
      kind: "back", weeks: Math.max(1, Math.round(diffDays(today, back) / 7)), change, since: back,
      workouts: workouts.filter((date) => date >= back).length,
    };
  }
  if (few.workouts < cfg.workouts) return few;

  // Each read, a week apart, has to say it hasn't risen.
  for (let week = 0; week < cfg.reads; week++) {
    const day = addDays(today, -7 * week);
    const points = week ? lineOn(day).filter((point) => point.date >= back) : line;
    const end = valueOn(points, day);
    const start = valueOn(points, before(day));
    if (!end || !start) return few;
    const rise = end.value / start.value - 1;
    if (rise >= cfg.rise) return { ...few, kind: "up", weeks: cfg.weeks, change: rise * 100, since: start.date };
  }

  const now = line.at(-1)!;
  const noise = noiseOf(ids.length, numbers) / 100;
  const highest = (points: Line) => points.reduce((best, point) => (point.value >= best.value ? point : best));
  const start = valueOn(line, from)!;
  const under = (value: number) => now.value < value * (1 - noise);
  /** Before these weeks, a top counts back to where the line was last clearly under today's: it has climbed since then. */
  let climbed = line.indexOf(start);
  while (climbed > 0 && line[climbed - 1].value >= now.value * (1 - noise)) climbed--;
  const top = highest(line.slice(climbed));
  const fallen = under(top.value);
  /** Flat counts from the first day close to the best of the days it has been about here, or from where the weeks start. */
  const flatSince = () => {
    let first = line.length - 1;
    while (first > 0 && Math.abs(line[first - 1].value / now.value - 1) <= noise) first--;
    const here = line.slice(first);
    const near = here.find((point) => point.value >= highest(here).value / (1 + cfg.rise))!;
    return near.date < start.date ? near : start;
  };
  const counted = fallen ? top : flatSince();

  // On a cut for most of it, or of the weeks looked at when it's longer, until the cut is out of those weeks: read from
  // the cut's first day, as what came before isn't the cut's. Flat after a cut that was most of it counts from its end.
  const looked = counted.date > from ? counted.date : from;
  const cutsPast = (day: string) => history.phases.filter((phase) => phase.kind === "cut" && phase.to > day);
  const mostly = (cuts: readonly DietPhase[], day: string) =>
    cuts.reduce((sum, phase) => sum + diffDays(phase.to, phase.from > day ? phase.from : day), 0) > diffDays(today, day) / 2;
  const recent = cutsPast(looked);
  const holding = mostly(recent, looked) || mostly(recent, counted.date);
  const over = cutsPast(counted.date);
  const readFrom = holding ? recent.map((phase) => phase.from).sort()[0]
    : !fallen && mostly(over, counted.date) ? over.map((phase) => phase.to).sort().at(-1)!
      : counted.date;
  const since = readFrom > counted.date ? valueOn(line, readFrom)! : counted;
  const change = now.value / since.value - 1;
  const onCut: Kind = change >= cfg.rise ? "up" : "holding";
  return {
    kind: holding ? onCut : fallen ? "slip" : "flat",
    weeks: Math.max(1, Math.round(diffDays(today, since.date) / 7) - lightIn(since.date, today)),
    change: change * 100,
    since: since.date,
    workouts: workouts.filter((date) => date > since.date).length,
    dropped: holding ? under(since.value) : fallen,
  };
}

/** The first days of the light weeks: a week with any lift's light day in it. */
export const lightStarts = (answer: TrainingNumbersResponse, numbers: TrainingNumbers = NUMBERS): string[] =>
  [...new Set(answer.lifts.flatMap((lift) => lift.points.filter((point) => point.light).map((point) => weekStart(point.date, numbers))))].sort();

/**
 * How far a lift's own line has moved since something began on `from`, as a percent: from its last reading before that
 * day, or its first one when there's none. Null with no reading since.
 */
export function changeSince(answer: TrainingNumbersResponse, id: string, from: string, numbers: TrainingNumbers = NUMBERS): number | null {
  const line = strengthSeries(cardDays(answer).filter((day) => day.lifts[id]), { [id]: 1 }, numbers)
    .flatMap(({ date, value }) => (value == null ? [] : [{ date, value }]));
  const then = valueOn(line, addDays(from, -1)) ?? line[0];
  const now = line.at(-1);
  return then && now && now.date >= from ? (now.value / then.value - 1) * 100 : null;
}

const historyOf = (answer: TrainingNumbersResponse, numbers: TrainingNumbers): History => ({
  days: cardDays(answer),
  today: answer.to,
  phases: answer.phases ?? [],
  light: lightStarts(answer, numbers),
});

/** Every lift Strength counts. One in `quiet` isn't called stuck. */
export function readLifts(
  answer: TrainingNumbersResponse, numbers: TrainingNumbers = NUMBERS, quiet: ReadonlySet<string> = new Set(), history = historyOf(answer, numbers),
): Record<string, Read> {
  return Object.fromEntries(countedLifts(answer, numbers).map((id): [string, Read] => {
    const read = readLine(history, { [id]: 1 }, [id], numbers);
    // A muscle only flagged because of a quiet lift then isn't either: nothing of its lifts is flat any more.
    return [id, quiet.has(id) && flagged(read) ? { ...read, kind: "quiet" } : read];
  }));
}

/**
 * Every lift Strength counts, and every muscle with something to say: one is only flat or slipping when a lift mainly
 * for it is stuck too, so a muscle's line can't say what none of its lifts does. Muscles whose own lifts are all moving
 * aren't read at all.
 */
export function readAll(answer: TrainingNumbersResponse, numbers: TrainingNumbers = NUMBERS, quiet: ReadonlySet<string> = new Set()): Reads {
  const history = historyOf(answer, numbers);
  const lifts = readLifts(answer, numbers, quiet, history);
  const counted = Object.keys(lifts);
  const muscles = answer.muscles ?? {};
  const ids = [...new Set(counted.flatMap((id) => muscles[id]?.main ?? []))];
  return {
    lifts,
    muscles: Object.fromEntries(ids.flatMap((muscle): [string, Read][] => {
      const main = counted.filter((id) => muscles[id]?.main.includes(muscle));
      if (!main.some((id) => flagged(lifts[id]) || lifts[id].kind === "holding")) return [];
      const own = readLine(history, liftWeights(muscle, counted, muscles, numbers), main, numbers);
      const unbacked = flagged(own) && !main.some((id) => flagged(lifts[id]));
      return [[muscle, unbacked ? { ...own, kind: "up" } : own]];
    })),
  };
}

/** The first stuck lift of a workout's `ids`: one going down before a flat one, then in the workout's order. */
export function stuckIn(ids: readonly string[], lifts: Readonly<Record<string, Read>>): { id: string; read: Stuck } | null {
  const stuck = ids.flatMap((id) => {
    const read = lifts[id];
    return flagged(read) ? [{ id, read }] : [];
  });
  return stuck.find((item) => item.read.kind === "slip") ?? stuck[0] ?? null;
}

// ---- Words ----

const percent = (change: number) => Math.abs(Math.round(change));
const weeksText = (weeks: number) => `${weeks} ${weeks === 1 ? "week" : "weeks"}`;

/** "Flat for about 6 weeks", "Down 5% in 6 weeks", "Holding on your cut". "" when there's nothing to say. */
export function readText(read: Read | undefined): string {
  if (read?.kind === "flat") return `Flat for about ${weeksText(read.weeks)}`;
  if (read?.kind === "slip") return `Down ${percent(read.change)}% in ${weeksText(read.weeks)}`;
  if (read?.kind === "holding") return read.dropped ? `Down ${percent(read.change)}% on your cut` : "Holding on your cut";
  if (read?.kind === "back") return `At ${Math.round(read.change)}% of before your break`;
  return "";
}

/** The second line under a lift's chart. `best`: a day since was a new best, though the line didn't follow. */
export function detailText(read: Read | undefined, best = false): string {
  const count = read && `${read.workouts} ${read.workouts === 1 ? "workout" : "workouts"}`;
  if (read?.kind === "flat") return `${count}, ${best ? "no lasting change" : "no new best"}`;
  if (read?.kind === "slip") return `${count} since ${best ? "then" : "your best"}`;
  if (read?.kind === "holding") return read.dropped ? "A small drop is normal while you lose weight." : "Keeping your strength is the goal while you lose weight.";
  if (read?.kind === "back") return `Back ${weeksText(read.weeks)}. It isn't called flat while you catch up.`;
  return "";
}

/** Under the sheet's verdict: "No change since 12 Oct · 11 workouts"; after a break, "Since 7 Dec · 5 workouts". */
export function sinceText(read: Read): string {
  const change = read.kind === "back" ? "Since" : `${Math.abs(read.change) < 0.05 ? "No change" : `${signed(read.change, 1)}%`} since`;
  return `${change} ${dayMonth(read.since)} · ${read.workouts} ${read.workouts === 1 ? "workout" : "workouts"}`;
}

/** The same in a few words, beside a name: "flat 6 weeks", "down 5%". */
export const shortText = (read: Stuck) => (read.kind === "flat" ? `flat ${weeksText(read.weeks)}` : `down ${percent(read.change)}%`);

/** A lift's row on Progress, under its group's heading. "" when it's too early to say: the row reads as it always has. */
export function rowText(read: Read | undefined): string {
  if (read?.kind === "up") return `${signed(Math.round(read.change), 0)}% in ${weeksText(read.weeks)}`;
  if (read?.kind === "flat") return `about ${weeksText(read.weeks)}`;
  if (read?.kind === "slip") return `down ${percent(read.change)}% since ${dayMonth(read.since)}`;
  if (read?.kind === "holding") return read.dropped ? `down ${percent(read.change)}% since ${dayMonth(read.since)}` : `no change since ${dayMonth(read.since)}`;
  if (read?.kind === "back") return `${Math.round(read.change)}% of before`;
  return "";
}

/** Up next's line: "Bench Press flat for about 6 weeks". */
export const nextText = (name: string, read: Stuck) => `${name} ${readText(read).replace(/^./, (first) => first.toLowerCase())}`;

/** Beside Home's map: "Chest flat 6 weeks", "Chest flat 6 weeks, and 2 more". "" with none. */
export function mapNote(ids: readonly string[], muscles: Readonly<Record<string, Read>>): string {
  const [first] = ids;
  const read = muscles[first];
  if (!flagged(read)) return "";
  return `${muscleLabel(first)} ${shortText(read)}${ids.length > 1 ? `, and ${ids.length - 1} more` : ""}`;
}

/** The map's hatched muscles said in words, for a screen reader: "Chest flat 6 weeks, Triceps down 5%." */
export const mapWords = (ids: readonly string[], muscles: Readonly<Record<string, Read>>) =>
  ids.flatMap((id) => {
    const read = muscles[id];
    return flagged(read) ? [`${muscleLabel(id)} ${shortText(read)}`] : [];
  }).join(", ");

const GROUPS: readonly { kind: Kind; title: string }[] = [
  { kind: "slip", title: "Going down" },
  { kind: "flat", title: "Flat" },
  { kind: "holding", title: "Holding on your cut" },
  { kind: "back", title: "Catching up after your break" },
  { kind: "up", title: "Moving up" },
  { kind: "quiet", title: "Quiet for now" },
  { kind: "few", title: "Too early to say" },
];

/** Progress's lifts under what each is doing, the ones to look at first; an empty group is left out. */
export function liftGroups<T>(rows: readonly T[], kindOf: (row: T) => Kind): { kind: Kind; title: string; rows: T[] }[] {
  return GROUPS.map((group) => ({ ...group, rows: rows.filter((row) => kindOf(row) === group.kind) })).filter((group) => group.rows.length);
}

/** Progress's ⓘ: how flat is worked out. */
export function plateauInfo(numbers: TrainingNumbers = NUMBERS): string {
  const { weeks, rise, reads } = numbers.plateau;
  const again = reads < 2 ? "" : `, ${reads === 2 ? "twice" : `${reads} times`} in a row a week apart`;
  return `A lift is flat when its line rose less than ${Math.round(rise * 100)}% over ${weeksText(weeks)} of training${again}. Light weeks are left out. Each day's best set counts, as kg × (1 + (reps + reps in reserve) / 30).`;
}
