// What a finished month's recap says (README → Month recap). The API has the month's numbers and its gaps; this puts them
// into words, with Strength read from the lifts Home's card already loads. What isn't known is left out, never guessed.
import type { DietPhase, RecapDay, RecapMonth, RecapResponse, TrainingNumbersResponse } from "../api";
import { addDays, addMonths, dayMonth, dayNum, diffDays, monthKey, monthName, weekday } from "./dates";
import { formatDecimal, int, kg, roundHalfAwayFromZero, setsLabel, signed } from "./format";
import { ordinal } from "./runWeeks";
import { cardDays, type CardDay } from "./trainingCard";
import { NUMBERS, type TrainingNumbers } from "./trainingNumbers";
import { change as movedBy, countedLifts, lastValue, liftWeights, noiseOf, percentFrom, strengthSeries } from "./trainingPages";
import { kgTo, weightText, type WeightUnit } from "./units";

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

/** "December", with its year once that's a year or more ago. */
export function monthTitle(month: string, today: string): string {
  return month <= addMonths(monthKey(today), -12) ? monthName(month) : monthName(month).split(" ")[0];
}

/** Whether Home offers last month's recap today. */
export const offeredOn = (today: string, numbers: TrainingNumbers = NUMBERS) => dayNum(today) <= numbers.recap.homeDays;

// ---- Strength ----

interface Strength { percent: number; lifts: number }

/** Whether it moved less than the line can tell from day-to-day ups and downs. */
const heldIn = ({ percent, lifts }: Strength, numbers: TrainingNumbers) => Math.abs(percent) < noiseOf(lifts, numbers);

/**
 * Whether a month's lifts can be set against the month before's: enough workouts, no break in it, and none of that
 * length without lifts either, on the way into it, in it or up to its end. The 1st may split one, or runs may fill it.
 */
function comparable(month: RecapMonth, days: readonly CardDay[], numbers: TrainingNumbers): boolean {
  if (month.break || month.workouts < numbers.recap.workouts) return false;
  const [from, end] = [`${month.month}-01`, `${addMonths(month.month, 1)}-01`];
  const lifted = days.filter((day) => day.date < end && Object.keys(day.lifts).length > 0).map((day) => day.date);
  return [...lifted, end].every((date, i, all) => i === 0 || date < from || diffDays(date, all[i - 1]) <= numbers.card.strength.fit.breakDays);
}

/**
 * How far the Strength line moved in a month: its last day in the month against its last in the month before. Read as
 * the line stood when the month ended, so a recap says the same however long after it's opened. Null when the two
 * months can't be compared, or with no reading in the one before.
 */
function strengthIn(month: RecapMonth, training: TrainingNumbersResponse, numbers: TrainingNumbers): Strength | null {
  const to = addDays(`${addMonths(month.month, 1)}-01`, -1);
  const upTo = { ...training, to, lifts: training.lifts.map((lift) => ({ ...lift, points: lift.points.filter((point) => point.date <= to) })) };
  const days = cardDays(upTo);
  if (!comparable(month, days, numbers)) return null;
  const lifts = countedLifts(upTo, numbers);
  const line = strengthSeries(days, liftWeights(null, lifts, training.muscles ?? {}, numbers), numbers);
  const last = (key: string) => lastValue(line.filter((day) => monthKey(day.date) === key))?.value;
  const [before, now] = [last(addMonths(month.month, -1)), last(month.month)];
  return before && now ? { percent: percentFrom(before, now), lifts: lifts.length } : null;
}

/**
 * The lifts whose best est. max moved most against the month before, light days left out. In the month training starts
 * there is no month before, so it's the first time against the best.
 */
function movedLifts(answer: RecapResponse, training: TrainingNumbersResponse, numbers: TrainingNumbers): Pick<RecapWords, "lifts" | "liftsHint"> {
  const month = answer.month;
  const before = addMonths(month, -1);
  const starts = !training.lifts.some((lift) => lift.points.some((point) => point.date < answer.from));
  const liftsHint = starts ? "est. max, first time to best" : `best est. max, ${shortName(before)} to ${shortName(month)}`;
  if (!comparable(answer.months.at(-1)!, cardDays(training), numbers)) return { lifts: [], liftsHint };
  const lifts = training.lifts.flatMap((lift) => {
    const valuesIn = (key: string) => lift.points.filter((point) => monthKey(point.date) === key && !point.light).map((point) => point.value);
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

/** `run`: its days, when they were in one stretch. */
interface MainPhase { kind: DietPhase["kind"]; text: string; run: { from: string; to: string } | null }

/** The diet most of the month's days were on, the later one when two had as many. */
function mainPhase({ phases, from, to }: RecapResponse): MainPhase | null {
  const daysOn = (kind: DietPhase["kind"]) => phases.filter((phase) => phase.kind === kind).reduce((sum, phase) => sum + diffDays(phase.to, phase.from) + 1, 0);
  const last = phases.at(-1);
  if (!last) return null;
  const kind = phases.reduceRight((most, phase) => (daysOn(phase.kind) > daysOn(most) ? phase.kind : most), last.kind);
  const own = phases.filter((phase) => phase.kind === kind);
  const month = diffDays(to, from) + 1;
  if (daysOn(kind) === month) return { kind, text: `${PHASES[kind]} all month`, run: { from, to } };
  if (own.length > 1) return { kind, text: `${PHASES[kind]} for ${daysOn(kind)} of ${month} days`, run: null };
  const [only] = own;
  const since = only.from === from ? "" : ` from the ${nth(only.from)}`;
  const until = only.to === to ? "" : ` ${since ? "to" : "until"} the ${nth(only.to)}`;
  return { kind, text: `${PHASES[kind]}${since}${until}`, run: only };
}

/** How far the weight moved, in the unit: what its two numbers differ by as the table and the picture show them. */
function movedBetween({ weightChange: change, months, days }: RecapResponse, unit: WeightUnit): number {
  const on = (date: string) => months.find((month) => month.weight?.on === date)?.weight?.kg ?? days.find((day) => day.date === date)?.trendKg;
  const [before, now] = [on(change!.from), on(change!.to)];
  if (before == null || now == null) return kgTo(change!.kg, unit);
  const shown = (value: number) => roundHalfAwayFromZero(kgTo(value, unit), 1);
  return shown(now) - shown(before);
}

const isSteady = (kg: number, numbers: TrainingNumbers) => Math.abs(kg) < numbers.recap.steadyKg;

/**
 * The days a weight change is between, when they aren't the ends of two months: "since 15 Nov", "by the 20th", "from
 * the 9th to the 20th". With no weight in the months before, one that starts in the first days needs no date.
 */
function changeDates({ weightChange: change, months, from, to }: RecapResponse, numbers: TrainingNumbers): string {
  if (!change) return "";
  const early = !months.slice(0, -1).some((month) => month.weight) && change.from >= from && diffDays(change.from, from) < numbers.recap.weight.nearDays;
  const start = early || change.from === addDays(from, -1) ? "" : change.from;
  const end = change.to === to ? "" : change.to;
  if (start && end) return start < from ? `from ${dayMonth(start)} to ${dayMonth(end)}` : `from the ${nth(start)} to the ${nth(end)}`;
  return start ? `since ${dayMonth(start)}` : end ? `by the ${nth(end)}` : "";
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
  const steady = change != null && isSteady(change.kg, numbers);
  const moved = change && (steady ? "weight steady" : `${formatDecimal(Math.abs(movedBetween(answer, unit)), 1)} ${unit} ${change.kg < 0 ? "lighter" : "heavier"}`);
  const weight = moved ? [moved, changeDates(answer, numbers)].filter(Boolean).join(" ") : "";
  if (strength) {
    const held = heldIn(strength, numbers);
    const words = held ? "strength held" : `${Math.round(Math.abs(strength.percent))}% ${strength.percent > 0 ? "stronger" : "weaker"}`;
    if (!change) return upper(`${words}, ${count(now.workouts, "workout")}`);
    // "Lighter, stronger" and "heavier and stronger": a comma where one happened in spite of the other.
    const despite = held || steady || change.kg < 0 === strength.percent > 0;
    return upper(`${weight}${despite ? "," : " and"} ${words}`);
  }
  const trained = trainedText(answer, numbers);
  if (trained && weight) return upper(`${weight}, ${trained}`);
  if (now.workouts && trained) return trained;
  const food = now.kcal == null ? "" : `${tens(now.kcal)} kcal a day`;
  return upper([[weight, food].filter(Boolean).join(" on "), trained].filter(Boolean).join(", ")) || littleOf(now);
}

/** The month's workouts, once there are enough to say something of it, or that they stopped. */
function trainedText(answer: RecapResponse, numbers: TrainingNumbers): string {
  const { workouts } = answer.months.at(-1)!;
  return workouts >= numbers.recap.workouts ? count(workouts, "workout") : stopped(answer) ? "no workouts" : "";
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
  // Over days the phase isn't known to cover, the pace isn't the phase's. It's cut to the month, so days before that aren't.
  else if (!phase || (phase.kind !== "maintain" && phase.run && phase.run.to >= change.to && phase.run.from <= addDays(change.from, 1))) {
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

/** The characters Home's card has room for on its one line at 390px. */
const HOME_LINE = 36;

function homeLine(answer: RecapResponse, strength: Strength | null, unit: WeightUnit, numbers: TrainingNumbers): string | null {
  const now = answer.months.at(-1)!;
  const change = answer.weightChange;
  if (!change && now.kcal == null && now.workouts < numbers.recap.workouts) return null;
  const moved = change && (isSteady(change.kg, numbers) ? "weight steady" : `${signed(movedBetween(answer, unit), 1)} ${unit}`);
  const parts = [
    moved ? [moved, changeDates(answer, numbers)].filter(Boolean).join(" ") : "",
    !strength ? "" : heldIn(strength, numbers) ? "strength held" : `strength ${movedBy(strength.percent)}`,
    trainedText(answer, numbers) || (now.kcal == null ? "" : `${tens(now.kcal)} kcal a day`),
  ].filter(Boolean);
  return upper(parts.reduce((line, part) => (line.length + part.length + 2 > HOME_LINE ? line : `${line}, ${part}`)));
}

/** When the table's two weights are from. */
function weighedOn({ months, from, to }: RecapResponse): string {
  const [before, now] = months.slice(-2).map((month) => month.weight?.on);
  if ((!before || before === addDays(from, -1)) && (!now || now === to)) return "month end";
  return before && now ? `on ${dayMonth(before)} and ${dayMonth(now)}` : `last on ${dayMonth((before ?? now)!)}`;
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
  return [
    ...(last.some((month) => month.weight) ? [row("weight", "Weight", `${unit}, ${weighedOn(answer)}`, (month) => month.weight?.kg, (value) => weightText(value, unit), 1)] : []),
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
    + `Strength is how far your Strength line moved in the month. It isn't compared over ${card.strength.fit.breakDays} days or more without lifts, or with fewer than ${recap.workouts} workouts. A dash is a number not known.`;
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
    text: `${now.weighIns ? `Weighed ${times(now.weighIns)}` : "Not weighed"} in ${monthTitle(now.month, answer.to)}`,
    sub: `Two weigh-ins a week are enough to see your pace in ${next}`,
  };
  const sides = (read: (day: RecapDay) => number | null, first: (day: RecapDay) => boolean): [number, number] | null => {
    const values = (side: boolean) => answer.days.filter((day) => first(day) === side).map(read).filter((value) => value != null);
    const [a, b] = [values(true), values(false)];
    return Math.min(a.length, b.length) < look.sideDays ? null : [average(a), average(b)];
  };
  const kcal = now.kcal == null ? null : sides((day) => day.kcal, (day) => ["Saturday", "Sunday"].includes(weekday(day.date)));
  const over = kcal && (now.targetKcal == null || kcal[0] > now.targetKcal);
  if (phase === "cut" && over && kcal[0] - kcal[1] >= look.weekendKcal) return {
    kind: "food", text: `Weekends ran ${tens(kcal[0] - kcal[1])} kcal over weekdays`, sub: `Without that, about ${tens(kcal[1])} a day`,
  };
  const protein = now.protein == null ? null : sides((day) => day.protein, (day) => day.workouts > 0);
  const short = protein && (now.targetProtein == null || protein[1] < now.targetProtein * (1 - numbers.recap.near));
  if (short && protein[0] - protein[1] >= look.restProtein) return {
    kind: "food",
    text: `Protein ran ${int(protein[0] - protein[1])} g lower on rest days`,
    sub: `${int(protein[1])} g${now.targetProtein == null ? " a day on them" : ` against ${int(now.targetProtein)}`}`,
  };
  return null;
}

/** The recap in words. Without `training` (not loaded, offline) it's a recap with nothing said of strength. */
export function recapWords(answer: RecapResponse, training: TrainingNumbersResponse | null, unit: WeightUnit, today: string, numbers: TrainingNumbers = NUMBERS): RecapWords {
  const now = answer.months.at(-1)!;
  const strengths = answer.months.map((month) => (training ? strengthIn(month, training, numbers) : null));
  const strength = strengths.at(-1)!;
  const next = monthTitle(addMonths(answer.month, 1), answer.to);
  return {
    name: monthTitle(answer.month, today),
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
