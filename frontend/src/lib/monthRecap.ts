// What a finished month's recap says (README → Month recap). The API has the month's numbers and its gaps; this puts them
// into words, with Strength read from the lifts Home's card already loads. What isn't known is left out, never guessed.
import type { DietPhase, RecapDay, RecapMonth, RecapResponse, TrainingNumbersResponse } from "../api";
import { addDays, addMonths, dayMonth, dayNum, diffDays, monthKey, monthName, weekday } from "./dates";
import { formatDecimal, int, kg, roundHalfAwayFromZero, setsLabel } from "./format";
import { ordinal } from "./runWeeks";
import { cardDays } from "./trainingCard";
import { NUMBERS, type TrainingNumbers } from "./trainingNumbers";
import { change as movedBy, countedLifts, lastValue, liftWeights, noiseOf, percentFrom, strengthSeries } from "./trainingPages";
import { signedWeight, weightText, type WeightUnit } from "./units";

export interface RecapRow {
  key: "weight" | "kcal" | "protein" | "strength" | "workouts" | "records";
  label: string;
  note: string;
  /** The last months, oldest first; null in one where it isn't known. */
  values: (number | null)[];
  /** Drawn as a line over at least this much. Null draws bars from zero. */
  span: number | null;
  before: string;
  now: string;
}
export interface MovedLift { id: string; name: string; from: string; to: string; change: string; up: boolean }
export interface Look { kind: "strength" | "weigh" | "food"; text: string; sub: string }

export interface RecapWords {
  name: string;
  /** "Dec" and the month before it, "Nov". */
  short: string;
  before: string;
  next: string;
  logged: string;
  headline: string;
  sub: string;
  /** Home's line. Null when too little was logged to offer the recap there. */
  home: string | null;
  rows: RecapRow[];
  lifts: MovedLift[];
  liftsHint: string;
  look: Look | null;
}

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const count = (value: number, word: string) => `${int(value)} ${word}${value === 1 ? "" : "s"}`;
const times = (value: number) => (value === 1 ? "once" : value === 2 ? "twice" : `${value} times`);
const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const tens = (value: number) => int(Math.round(value / 10) * 10);
const nth = (date: string) => ordinal(dayNum(date));

/** "December", with its year once the newest recap is a year or more past it. */
export function monthTitle(month: string, newest: string): string {
  return month <= addMonths(newest, -12) ? monthName(month) : monthName(month).split(" ")[0];
}

/** Whether Home offers last month's recap today. */
export const offeredOn = (today: string, numbers: TrainingNumbers = NUMBERS) => dayNum(today) <= numbers.recap.homeDays;

// ---- Strength ----

interface Strength { percent: number; lifts: number }

/** Whether it moved less than the line can tell from day-to-day ups and downs. */
const heldIn = ({ percent, lifts }: Strength, numbers: TrainingNumbers) => Math.abs(percent) < noiseOf(lifts, numbers);

/**
 * How far the Strength line moved in a month: its last day in the month against its last in the month before. Read as
 * the line stood when the month ended, so a recap says the same however long after it's opened. Null over a break, with
 * few workouts, or with nothing to compare.
 */
function strengthIn(month: RecapMonth, training: TrainingNumbersResponse, numbers: TrainingNumbers): Strength | null {
  if (month.break || month.workouts < numbers.recap.workouts) return null;
  const to = addDays(`${addMonths(month.month, 1)}-01`, -1);
  const upTo = { ...training, to, lifts: training.lifts.map((lift) => ({ ...lift, points: lift.points.filter((point) => point.date <= to) })) };
  const lifts = countedLifts(upTo, numbers);
  const line = strengthSeries(cardDays(upTo), liftWeights(null, lifts, training.muscles ?? {}, numbers), numbers);
  const last = (key: string) => lastValue(line.filter((day) => monthKey(day.date) === key))?.value;
  const [before, now] = [last(addMonths(month.month, -1)), last(month.month)];
  return before && now ? { percent: percentFrom(before, now), lifts: lifts.length } : null;
}

/**
 * The lifts whose best est. max moved most against the month before. In the month training starts there is no month
 * before, so it's the first time against the best.
 */
function movedLifts(answer: RecapResponse, training: TrainingNumbersResponse, numbers: TrainingNumbers): Pick<RecapWords, "lifts" | "liftsHint"> {
  const month = answer.month;
  const before = addMonths(month, -1);
  const starts = !training.lifts.some((lift) => lift.points.some((point) => point.date < answer.from));
  const liftsHint = starts ? "est. max, first time to best" : `best est. max, ${shortName(before)} to ${shortName(month)}`;
  if (answer.months.at(-1)!.break) return { lifts: [], liftsHint };
  const lifts = training.lifts.flatMap((lift) => {
    const valuesIn = (key: string) => lift.points.filter((point) => monthKey(point.date) === key).map((point) => point.value);
    const now = valuesIn(month);
    const old = starts ? now.slice(0, 1) : valuesIn(before);
    return now.length && old.length ? [{ lift, from: Math.max(...old), to: Math.max(...now) }] : [];
  });
  return {
    lifts: lifts
      .map(({ lift, from, to }) => ({ id: lift.exerciseId, name: training.names[lift.exerciseId] ?? lift.exerciseId, from, to, percent: percentFrom(from, to) }))
      .filter((lift) => Math.abs(lift.percent) >= numbers.sameWithin * 100)
      .sort((a, b) => Math.abs(b.percent) - Math.abs(a.percent))
      .slice(0, numbers.recap.lifts)
      .map(({ id, name, from, to, percent }) => ({ id, name, from: kg(from), to: kg(to), change: movedBy(percent), up: percent > 0 })),
    liftsHint,
  };
}

// ---- Words ----

const shortName = (month: string) => monthName(month).slice(0, 3);
const PHASES: Record<DietPhase["kind"], string> = { cut: "Cut", bulk: "Bulk", maintain: "Maintenance" };

/** The diet phase most of the month was in, the later one when two are as long. */
function mainPhase({ phases, from, to }: RecapResponse): { kind: DietPhase["kind"]; text: string } | null {
  const days = (phase: DietPhase) => diffDays(phase.to, phase.from);
  const [first, ...rest] = phases;
  if (!first) return null;
  const main = rest.reduce((longest, phase) => (days(phase) >= days(longest) ? phase : longest), first);
  const since = main.from === from ? "" : ` from the ${nth(main.from)}`;
  const until = main.to === to ? "" : ` ${since ? "to" : "until"} the ${nth(main.to)}`;
  return { kind: main.kind, text: `${PHASES[main.kind]}${since || until ? `${since}${until}` : " all month"}` };
}

/** The days a weight change is between, when they aren't the ends of two months: "since 15 Nov", "from the 9th by the 20th". */
function changeDates({ weightChange: change, from, to }: RecapResponse, numbers: TrainingNumbers): string {
  if (!change) return "";
  const early = change.from >= from && diffDays(change.from, from) < numbers.recap.weight.nearDays;
  const since = change.from < from ? `since ${dayMonth(change.from)}` : `from the ${nth(change.from)}`;
  return [early || change.from === addDays(from, -1) ? "" : since, change.to === to ? "" : `by the ${nth(change.to)}`].filter(Boolean).join(" ");
}

/**
 * One sentence for the month: a break first, as it explains the rest; else the weight, then what says whether it worked,
 * strength or how much you trained or ate.
 */
function headlineOf(answer: RecapResponse, strength: Strength | null, unit: WeightUnit, numbers: TrainingNumbers): string {
  const now = answer.months.at(-1)!;
  const off = now.break;
  if (off?.after) return `A ${off.days}-day break, then ${count(off.after, "workout")}`;
  if (off?.before) return `${count(off.before, "workout")}, then ${count(off.days, "day")} off`;

  const change = answer.weightChange;
  const steady = change != null && Math.abs(change.kg) < numbers.recap.steadyKg;
  const moved = change && (steady ? "weight steady" : `${weightText(Math.abs(change.kg), unit)} ${unit} ${change.kg < 0 ? "lighter" : "heavier"}`);
  const weight = moved ? [moved, changeDates(answer, numbers)].filter(Boolean).join(" ") : "";
  if (strength) {
    const held = heldIn(strength, numbers);
    const words = held ? "strength held" : `${Math.round(Math.abs(strength.percent))}% ${strength.percent > 0 ? "stronger" : "weaker"}`;
    if (!change) return upper(`${words}, ${count(now.workouts, "workout")}`);
    // "Lighter, stronger" and "heavier and stronger": a comma where one happened in spite of the other.
    const despite = held || steady || change.kg < 0 === strength.percent > 0;
    return upper(`${weight}${despite ? "," : " and"} ${words}`);
  }
  const trained = now.workouts >= numbers.recap.workouts ? count(now.workouts, "workout") : stopped(answer) ? "no workouts" : "";
  if (trained && weight) return upper(`${weight}, ${trained}`);
  if (now.workouts && trained) return trained;
  const food = now.kcal == null ? "" : `${tens(now.kcal)} kcal a day`;
  return upper([[weight, food].filter(Boolean).join(" on "), trained].filter(Boolean).join(", ")) || littleOf(now);
}

/** No workouts in the month after some in the one before. */
function stopped({ months }: RecapResponse): boolean {
  return !months.at(-1)!.workouts && !!months.at(-2)?.workouts;
}

/** The month's headline when nothing in it is enough for a number. */
function littleOf(month: RecapMonth): string {
  return upper([
    month.workouts ? count(month.workouts, "workout") : "",
    month.foodDays ? `food logged on ${count(month.foodDays, "day")}` : "",
    month.weighIns ? `weighed ${times(month.weighIns)}` : "",
  ].filter(Boolean).join(", "));
}

/** The phase, and its pace against the one it was set for or why there is none. */
function subOf(answer: RecapResponse, unit: WeightUnit): string {
  const { weightChange: change } = answer;
  const weighed = answer.months.at(-1)!.weighIns;
  const phase = mainPhase(answer);
  let pace = "";
  if (!weighed) pace = "not weighed";
  else if (!change) pace = `weighed ${times(weighed)}, not enough for a change`;
  else if (phase?.kind !== "maintain") {
    const rate = (value: number) => weightText(Math.abs(value), unit, 2);
    const aim = change.aimKgPerWeek;
    pace = `${rate(change.kgPerWeek)} ${unit} a week`;
    if (aim && roundHalfAwayFromZero(aim)) {
      // The other way than planned needs saying: the two numbers alone would look alike.
      pace = change.kgPerWeek * aim < 0
        ? `${change.kgPerWeek < 0 ? "down" : "up"} ${pace}, you aimed for ${rate(aim)} ${aim < 0 ? "down" : "up"}`
        : `${pace}, you aimed for ${rate(aim)}`;
    }
  }
  return upper([phase?.text ?? "", pace].filter(Boolean).join(" · "));
}

function homeLine(answer: RecapResponse, strength: Strength | null, unit: WeightUnit, numbers: TrainingNumbers): string | null {
  const now = answer.months.at(-1)!;
  const change = answer.weightChange;
  if (!change && now.kcal == null && now.workouts < numbers.recap.workouts) return null;
  return upper([
    change ? [`${signedWeight(change.kg, unit)} ${unit}`, changeDates(answer, numbers)].filter(Boolean).join(" ") : "",
    !strength ? "" : heldIn(strength, numbers) ? "strength held" : `strength ${movedBy(strength.percent)}`,
    now.workouts ? count(now.workouts, "workout") : now.kcal == null ? "" : `${int(now.kcal)} kcal a day`,
  ].filter(Boolean).join(", "));
}

/** This month beside the one before. What was logged in neither has no row. */
function rowsOf(answer: RecapResponse, strengths: (Strength | null)[], unit: WeightUnit): RecapRow[] {
  const { months } = answer;
  const now = months.at(-1)!;
  const last = months.slice(-2);
  const logged = months.map((month) => month.foodDays + month.weighIns + month.workouts > 0);
  const row = (key: RecapRow["key"], label: string, note: string, read: (month: RecapMonth, index: number) => number | null | undefined, text: (value: number) => string, span: number | null = null): RecapRow => {
    // A month with nothing logged is unknown, not a month of zeros.
    const values = months.map((month, index) => (logged[index] ? read(month, index) ?? null : null));
    const say = (value: number | null | undefined) => (value == null ? "–" : text(value));
    return { key, label, note, values, span, before: say(values.at(-2)), now: say(values.at(-1)) };
  };
  const target = (value: number | null) => (value == null ? "" : `, target ${int(value)}`);
  const from = now.weight && now.weight.on !== answer.to ? `last on ${dayMonth(now.weight.on)}` : "month end";
  return [
    ...(last.some((month) => month.weight) ? [row("weight", "Weight", `${unit}, ${from}`, (month) => month.weight?.kg, (value) => weightText(value, unit), 1)] : []),
    ...(last.some((month) => month.foodDays) ? [
      row("kcal", "Calories", `a day${target(now.targetKcal)}`, (month) => month.kcal, int, 400),
      row("protein", "Protein", `g a day${target(now.targetProtein)}`, (month) => month.protein, int, 40),
    ] : []),
    ...(last.some((month) => month.workouts) ? [
      row("strength", "Strength", "change in the month", (_, index) => strengths[index]?.percent, movedBy),
      row("workouts", "Workouts", setsLabel(now.sets), (month) => month.workouts, int),
      row("records", "Records", "new bests", (month) => month.records, int),
    ] : []),
  ];
}

/** The sheet's ⓘ. */
export function recapInfo(numbers: TrainingNumbers = NUMBERS): string {
  const { recap, card } = numbers;
  return `Weight is your trend at the end of the month against the end of the month before. With no weigh-in within ${recap.weight.nearDays} days of the end, it's read on your last one. `
    + `Calories and protein are averages of the days you logged, once there are ${recap.foodDays}. `
    + `Strength is how far your Strength line moved in the month. It isn't compared over a break of ${card.strength.fit.breakDays} days or more, or with fewer than ${recap.workouts} workouts. A dash is a number not known.`;
}

/** At most one thing to try next month: the first of these that holds. */
function lookOf(answer: RecapResponse, next: string, numbers: TrainingNumbers): Look | null {
  const now = answer.months.at(-1)!;
  const { look } = numbers.recap;
  const phase = mainPhase(answer)?.kind;
  if (now.break && (now.workouts || stopped(answer))) return {
    kind: "strength",
    text: now.break.after ? `Strength counts again from ${next}` : "Strength counts again once you're back",
    sub: "The break is left out, as on your Strength line",
  };
  if (phase && phase !== "maintain" && now.weighIns < look.weighIns) return {
    kind: "weigh",
    text: `${now.weighIns ? `Weighed ${times(now.weighIns)}` : "Not weighed"} in ${monthTitle(now.month, now.month)}`,
    sub: `Two weigh-ins a week are enough to see your pace in ${next}`,
  };
  const sides = (read: (day: RecapDay) => number | null, first: (day: RecapDay) => boolean): [number, number] | null => {
    const values = (side: boolean) => answer.days.filter((day) => first(day) === side).map(read).filter((value) => value != null);
    const [a, b] = [values(true), values(false)];
    return Math.min(a.length, b.length) < look.sideDays ? null : [average(a), average(b)];
  };
  const kcal = now.kcal == null ? null : sides((day) => day.kcal, (day) => ["Saturday", "Sunday"].includes(weekday(day.date)));
  if (phase === "cut" && kcal && kcal[0] - kcal[1] >= look.weekendKcal) return {
    kind: "food", text: `Weekends ran ${tens(kcal[0] - kcal[1])} kcal over weekdays`, sub: `Without that, about ${tens(kcal[1])} a day`,
  };
  const protein = now.protein == null ? null : sides((day) => day.protein, (day) => day.workouts > 0);
  if (protein && protein[0] - protein[1] >= look.restProtein) return {
    kind: "food",
    text: `Protein ran ${int(protein[0] - protein[1])} g lower on rest days`,
    sub: `${int(protein[1])} g${now.targetProtein == null ? " a day on them" : ` against ${int(now.targetProtein)}`}`,
  };
  return null;
}

/** The recap in words. Without `training` (not loaded, offline) it's a recap with nothing said of strength. */
export function recapWords(answer: RecapResponse, training: TrainingNumbersResponse | null, unit: WeightUnit, numbers: TrainingNumbers = NUMBERS): RecapWords {
  const now = answer.months.at(-1)!;
  const strengths = answer.months.map((month) => (training ? strengthIn(month, training, numbers) : null));
  const strength = strengths.at(-1)!;
  const next = monthTitle(addMonths(answer.month, 1), answer.month);
  return {
    name: monthTitle(answer.month, answer.available[0] ?? answer.month),
    short: shortName(answer.month),
    before: shortName(addMonths(answer.month, -1)),
    next,
    logged: now.foodDays ? `${now.foodDays} of ${answer.days.length} days logged` : "No food logged",
    headline: headlineOf(answer, strength, unit, numbers),
    sub: subOf(answer, unit),
    home: homeLine(answer, strength, unit, numbers),
    rows: rowsOf(answer, strengths, unit),
    ...(training ? movedLifts(answer, training, numbers) : { lifts: [], liftsHint: "" }),
    look: lookOf(answer, next, numbers),
  };
}

// ---- The month's picture ----

/** `day` 0 is the last day of the month before. */
export interface WeightPoint { day: number; kg: number; measured: boolean }

/** The weight line from where the month before ended to the last day it's known. Days it isn't known on are missing. */
export function weightPoints({ days, trendBefore }: RecapResponse): WeightPoint[] {
  const known = days.flatMap((day, index) => (day.trendKg == null ? [] : [{ day: index + 1, kg: day.trendKg, measured: day.measured }]));
  return trendBefore == null || !known.length ? known : [{ day: 0, kg: trendBefore, measured: days[0].measured }, ...known];
}

export type FoodCell = "near" | "off" | "none";
export function foodCell({ kcal, targetKcal }: RecapDay, numbers: TrainingNumbers = NUMBERS): FoodCell {
  if (kcal == null) return "none";
  return targetKcal != null && Math.abs(kcal - targetKcal) > numbers.recap.near * targetKcal ? "off" : "near";
}

/** What the picture shows, for a screen reader. */
export function shapeLabel(answer: RecapResponse, unit: WeightUnit): string {
  const now = answer.months.at(-1)!;
  const points = weightPoints(answer);
  const near = answer.days.filter((day) => foodCell(day) === "near").length;
  const shown = (value: number) => `${weightText(value, unit)} ${unit}`;
  return [
    points.length ? `Weight ${shown(points[0].kg)} to ${shown(points.at(-1)!.kg)}` : "Not weighed",
    now.workouts ? count(now.workouts, "workout") : "",
    now.foodDays ? `food logged on ${count(now.foodDays, "day")}, ${near} within ${formatDecimal(NUMBERS.recap.near * 100, 0)}% of the target` : "",
  ].filter(Boolean).join(", ");
}
