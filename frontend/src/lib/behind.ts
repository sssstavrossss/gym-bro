// Muscles left behind (docs/training.md → Muscles left behind; issue #345): each muscle's sets a week over your
// usual's weeks, the ones left behind, pairs that drifted apart, and the one muscle to grow first. Every threshold is
// in shared/training-numbers.json → behind; the functions only read it. Never red, never shaming: a muscle is "left
// behind", a pair "gets about 3 sets for every 10".
import type { CardWeek, TrainingNumbersResponse } from "../api";
import { formatDecimal } from "./format";
import { foldDays } from "./folds";
import { kindOfPlan, type Plan } from "./plan";
import { muscleName, musclesOf, picksOf } from "./priorities";
import { cardDays, trainedDay } from "./trainingCard";
import { NUMBERS, weekStart, type TrainingNumbers } from "./trainingNumbers";
import { usualWeeks, type Break } from "./trainingPages";

export interface Aim { low: number; high: number }

/** A muscle (a priorities.muscles row) over the weeks: its average sets a week and what it's tagged. */
export interface BehindRow {
  /** The priorities.muscles id ("hamstrings", "back"), what Priorities picks. */
  id: string;
  name: string;
  /** Sets a week on average (the most of the row's muscles' each week, as Home's grid). */
  sets: number;
  /** Weeks under the aim. */
  under: number;
  /** A plan grows it first (Priorities). */
  growing: boolean;
  /** It had sets, but never as a main muscle: only from other lifts. */
  helping: boolean;
  /** One of `never`: traps, forearms, lower back, which other lifts work. Shown, never flagged. */
  minor: boolean;
  behind: boolean;
  /** Its average against the middle muscle's; null for a minor one or with nothing trained. */
  share: number | null;
}

export interface BehindPair {
  ids: [string, string];
  names: [string, string];
  sets: [number, number];
  /** The smaller side is under `pairWithin` of the bigger. */
  drifted: boolean;
}

/** The one muscle to grow first, and why: left behind, or the smaller side of a pair that drifted. */
export interface BehindPick { id: string; name: string; why: "behind" | "pair"; pair: BehindPair | null }

export interface Behind {
  /** How many weeks it's over (your usual's). */
  weeks: number;
  aim: Aim;
  /** The middle (median) muscle's sets a week, over the ones that can be left behind. */
  middle: number;
  rows: BehindRow[];
  pairs: BehindPair[];
  pick: BehindPick | null;
}

/** The experience the aim is for: the first Gym or Hybrid plan's, as /workouts/muscles does; else the first plan's; null is Some experience. */
export const aimExperience = (plans: readonly Pick<Plan, "kind" | "split" | "experience">[]) =>
  (plans.find((plan) => ["gym", "hybrid"].includes(kindOfPlan(plan))) ?? plans[0])?.experience ?? null;

/** The muscles grown first: any plan's priorities and Your training's (picked, not yet in a plan, still counts). */
export const growingFirst = (plans: readonly Pick<Plan, "priorities">[], picked: readonly string[]): string[] =>
  [...new Set(picksOf([...plans.flatMap((plan) => plan.priorities ?? []), ...picked]).flatMap((pick) => musclesOf(pick)))];

/**
 * The weeks it's over: your usual's for this week (lib/trainingPages.ts `usualWeeks`), newest first. Breaks are runs
 * of 14 days or more without a lift or a run (lib/folds), as Home's card folds them; `away` are the days plans waited
 * (lib/life.ts `awaySpans`).
 */
export function behindWeeks(answer: TrainingNumbersResponse, away: readonly Break[], numbers: TrainingNumbers = NUMBERS): string[] {
  const days = cardDays(answer);
  const { folds } = foldDays(days, (day) => !trainedDay(day), () => 6);
  return usualWeeks(weekStart(answer.to, numbers), days.find(trainedDay)?.date ?? null, folds, numbers, away);
}

const median = (values: readonly number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/**
 * Each muscle's sets a week over the `counted` weeks (`behindWeeks`) against `aim`, the ones left behind, the pairs,
 * and the pick. `growing` are the priorities.muscles ids a plan grows first. Null under `minWeeks` weeks.
 */
export function behindOf(
  weeks: readonly CardWeek[],
  counted: readonly string[],
  aim: Aim,
  growing: readonly string[],
  numbers: TrainingNumbers = NUMBERS,
): Behind | null {
  const cfg = numbers.behind;
  if (counted.length < cfg.minWeeks) return null;
  const byStart = new Map(weeks.map((week) => [week.start, week]));
  const of = (start: string, muscles: readonly string[], key: "sets" | "days") =>
    Math.max(0, ...muscles.map((muscle) => byStart.get(start)?.muscles?.[muscle]?.[key] ?? 0));
  const base = numbers.priorities.muscles.map(({ id, muscles }) => {
    const perWeek = counted.map((start) => of(start, muscles, "sets"));
    const sets = perWeek.reduce((sum, value) => sum + value, 0) / counted.length;
    const mainDays = counted.reduce((sum, start) => sum + of(start, muscles, "days"), 0);
    return {
      id,
      name: muscleName(id),
      sets,
      under: perWeek.filter((value) => value < aim.low).length,
      growing: growing.includes(id),
      helping: sets > 0 && mainDays === 0,
      minor: cfg.never.includes(id),
    };
  });
  const middle = median(base.filter((row) => !row.minor).map((row) => row.sets));
  const most = Math.ceil(cfg.mostWeeks * counted.length - 1e-9);
  const rows: BehindRow[] = base.map((row) => {
    const share = !row.minor && middle > 0 ? row.sets / middle : null;
    const behind = share != null && !row.growing && row.under >= most && row.sets < aim.low && share < cfg.share;
    return { ...row, share, behind };
  });
  const rowOf = (id: string) => rows.find((row) => row.id === id);
  const pairs: BehindPair[] = cfg.pairs.flatMap(([a, b]) => {
    const one = rowOf(a);
    const two = rowOf(b);
    if (!one || !two) return [];
    const big = Math.max(one.sets, two.sets);
    return [{ ids: [a, b], names: [one.name, two.name], sets: [one.sets, two.sets], drifted: big > 0 && Math.min(one.sets, two.sets) < cfg.pairWithin * big }];
  });
  return { weeks: counted.length, aim, middle, rows, pairs, pick: pickOf(rows, pairs) };
}

/** The muscle furthest behind; else the smaller side of the pair furthest apart, unless it's grown first already. */
function pickOf(rows: readonly BehindRow[], pairs: readonly BehindPair[]): BehindPick | null {
  const furthest = rows.filter((row) => row.behind).sort((a, b) => a.share! - b.share!)[0];
  if (furthest) return { id: furthest.id, name: furthest.name, why: "behind", pair: null };
  const apart = pairs
    .filter((pair) => pair.drifted)
    .map((pair) => ({ pair, side: pair.sets[0] <= pair.sets[1] ? 0 : 1, ratio: Math.min(...pair.sets) / Math.max(...pair.sets) }))
    .filter((item) => !rows.find((row) => row.id === item.pair.ids[item.side])?.growing)
    .sort((a, b) => a.ratio - b.ratio)[0];
  return apart ? { id: apart.pair.ids[apart.side], name: apart.pair.names[apart.side], why: "pair", pair: apart.pair } : null;
}

/** The bars' full length (past the aim's top and the most sets), and where the aim's band sits on it, as 0–1. */
export function behindScale(behind: Pick<Behind, "rows" | "aim">): { scale: number; left: number; width: number } {
  const { low, high } = behind.aim;
  const scale = Math.max(high + 2, ...behind.rows.map((row) => row.sets));
  return { scale, left: low / scale, width: (high - low) / scale };
}

/** The priorities.muscles id of one of Home's grid rows (card.week.gridRows), by its library muscles. */
export function rowIdOf(muscles: readonly string[], numbers: TrainingNumbers = NUMBERS): string | null {
  return numbers.priorities.muscles.find((item) => item.muscles.length === muscles.length && item.muscles.every((muscle) => muscles.includes(muscle)))?.id ?? null;
}

/** The ids left behind, for the rings on Priorities' chips and Home's grid. */
export const behindIds = (behind: Behind | null): string[] => behind?.rows.filter((row) => row.behind).map((row) => row.id) ?? [];

// ---- Words ----

/** Sets a week to the half: "3", "8.5", "0". */
export const setsText = (value: number) => formatDecimal(Math.round(value * 2) / 2, 1).replace(/\.0$/, "");

/** A row's tag, under its name: "Growing first", "Left behind" (with the ring), "Only from other lifts", or none. */
export function tagOf(row: BehindRow): { text: string; ring: boolean } | null {
  if (row.growing) return { text: "Growing first", ring: false };
  if (row.behind) return { text: "Left behind", ring: true };
  if (row.helping) return { text: "Only from other lifts", ring: false };
  return null;
}

/** How far under the middle muscle, in words a person says: "under half", "under two thirds". */
function underWords(share: number): string {
  if (share < 0.5) return "under half what your other muscles get";
  if (share < 2 / 3) return "under two thirds of what your other muscles get";
  return "less than your other muscles get";
}

/** "Hamstrings get about 3 sets for every 10 of Quads": the smaller side against the bigger, out of 10. */
export function pairWords(pair: BehindPair): string {
  const small = pair.sets[0] <= pair.sets[1] ? 0 : 1;
  const big = 1 - small;
  const out = pair.sets[big] > 0 ? Math.round((pair.sets[small] / pair.sets[big]) * 10) : 0;
  return `${pair.names[small]} get about ${out} sets for every 10 of ${pair.names[big]}`;
}

/** A pair's line under its bar: "About even", or how far apart. */
export const pairLine = (pair: BehindPair) => (pair.drifted ? pairWords(pair) : "About even");

/** "Chest · Back" and "11 · 8.5 a week". */
export const pairName = (pair: BehindPair) => pair.names.join(" · ");
export const pairSets = (pair: BehindPair) => `${pair.sets.map(setsText).join(" · ")} a week`;

/** The suggestion's line: why this muscle. */
export function pickLine(behind: Behind): string {
  const pick = behind.pick;
  if (!pick) return "";
  if (pick.why === "pair" && pick.pair) return `${pairWords(pick.pair)}, over your last ${behind.weeks} weeks.`;
  const row = behind.rows.find((item) => item.id === pick.id)!;
  return `${row.name} got about ${setsText(row.sets)} sets a week over your last ${behind.weeks} weeks: under the ${behind.aim.low}–${behind.aim.high} aim, and ${underWords(row.share ?? 0)}.`;
}

/** The suggestion's button: "Grow hamstrings first". */
export const growLabel = (pick: BehindPick) => `Grow ${pick.name.toLowerCase()} first`;

/** A left-behind muscle in Priorities: "About 3 sets a week for 8 weeks". */
export const behindLine = (row: BehindRow, weeks: number) => `About ${setsText(row.sets)} sets a week for ${weeks} weeks`;

/** The card's sub line: "Sets a week per muscle · aim 10–14 (some experience)". */
export function behindSub(aim: Aim, experience: string | null): string {
  const who = experience === "new" ? "new" : experience === "experienced" ? "experienced" : "some experience";
  return `Sets a week per muscle · aim ${aim.low}–${aim.high} (${who})`;
}

/** Before there are `minWeeks` weeks: how many there are. */
export function notYetLine(weeks: number, numbers: TrainingNumbers = NUMBERS): string {
  return `Shows once you have ${numbers.behind.minWeeks} weeks of training to look back on (${weeks} so far).`;
}

const pct = (share: number) => `${Math.round(share * 100)}%`;

/** The card's ⓘ. */
export function behindInfo(numbers: TrainingNumbers = NUMBERS): string {
  const cfg = numbers.behind;
  const never = cfg.never.map((id, index) => (index ? muscleName(id).toLowerCase() : muscleName(id)));
  const neverText = never.length > 1 ? `${never.slice(0, -1).join(", ")} and ${never.at(-1)}` : never[0];
  const neverLine = neverText ? ` ${neverText} ${never.length > 1 ? "are" : "is"} never flagged, as other lifts work them, nor a muscle you grow first.` : "";
  return `Each muscle's working sets a week, on average over the same weeks as your usual (the last ${numbers.card.week.usual.weeks} whole weeks, stepping over breaks and days away). A main muscle counts the set, a helping one half. A muscle is left behind when it was under the aim in most of those weeks and gets under ${pct(cfg.share)} of what your middle muscle gets, so a plan that keeps every muscle a little under the aim flags nothing.${neverLine} A pair drifts when one side gets under ${pct(cfg.pairWithin)} of the other's.`;
}

/** The line Home's grid ⓘ adds, for its rings. */
export const RING_INFO = "A ring by a muscle: left behind lately (Progress → Strength → Last 8 weeks).";
