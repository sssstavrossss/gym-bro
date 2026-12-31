// The week card a chat shows (README → Connected AIs → Cards): what show_week answers, put into the card's words and
// graphs. Averages and trends come from the server; only what is on target is judged here, as on Home.
import { int } from "./format";
import { spanLabel, weekday, weekdayShort } from "./dates";
import { macroStatus } from "./macros";
import { weightText, weightUnitOf } from "./units";

/**
 * The part of show_week's answer (server `AiShownWeek`) the card uses. A chat opened again gives the newest card the
 * answer it got back then, so a field added later must be optional. What is switched off or unknown is left out.
 */
export interface ShownWeek extends WeekParts {
  today: string;
  showWeightsIn?: string;
  leftOut?: string[];
  weekStart: string;
  weekEnd: string;
  weekIsOver: boolean;
  days: ShownDay[];
  before: WeekParts;
  openAt?: string;
}

interface WeekParts {
  food?: { averages?: { eaten: { kcal: number; proteinG: number }; target?: { kcal: number; proteinG: number } } };
  weight?: { trend?: { kg: number; plusMinusKg: number } };
  training?: { workoutsDone: number; plans: { name: string; workoutsPlanned: number; workoutsDone: number }[] };
}

interface ShownDay {
  date: string;
  kcal?: number;
  kcalTarget?: number;
  proteinG?: number;
  proteinTargetG?: number;
  fasting?: boolean;
  trendKg?: number;
  workoutsDone?: number;
  workoutsLeft?: number;
}

/** A day's bar, its `level` from 0 to 1. A day that is over with nothing logged is a dash. */
export type Bar = { look: "on" | "off" | "open"; level: number } | { look: "dash" };

/** Seven days, Monday first; null is a day with nothing to draw. */
export type Graph =
  | { kind: "line"; points: { day: number; level: number }[] }
  | { kind: "bars"; bars: (Bar | null)[]; aim: number | null }
  | { kind: "dots"; dots: ("done" | "left" | null)[] };

export interface WeekRow {
  label: string;
  hint: string;
  hintSaid?: string;
  before: string;
  now: string;
  graph: Graph;
  /** The graph in words, for a screen reader. */
  said: string;
}

/** A line whose end goes when there's no room for all of it. */
export type Line = [text: string, more: string];

export interface WeekCardView {
  title: Line;
  sub: Line;
  /** Over the week before and this one. */
  heads: [string, string];
  rows: WeekRow[];
  /** What is switched off, and where to switch it on. */
  off: string | null;
  key: string;
  openAt: string | null;
}

/** The line under the title that only holds while the week before is on the card. */
export const BESIDE = "Next to the week before";
const NONE = "–";
/** The least the weight line's height stands for, in kg, so a steady week stays flat. */
const LEAST_KG = 0.4;

export function weekCardView(week: ShownWeek): WeekCardView {
  const rows = [weightRow(week), kcalRow(week), proteinRow(week), workoutsRow(week)].filter((row) => row !== null);
  return {
    title: titleOf(week),
    sub: subOf(week),
    heads: week.weekIsOver ? ["Before", "Week"] : ["Last", "So far"],
    rows,
    off: offLine(week.leftOut ?? []),
    key: keyOf(week, rows.map((row) => row.graph)),
    openAt: week.openAt ?? null,
  };
}

/** A chat can be read again much later, so the running week has its dates too, and one of another year has the year. */
function titleOf({ weekStart, weekEnd, weekIsOver, today }: ShownWeek): Line {
  const span = spanLabel(weekStart, weekEnd);
  if (!weekIsOver) return ["This week", `, ${span}`];
  const year = weekEnd.slice(0, 4);
  return [span, year === today.slice(0, 4) ? "" : ` ${year}`];
}

function subOf(week: ShownWeek): Line {
  if (!week.food) return [BESIDE, ""];
  const over = week.days.filter((day) => day.date < week.today);
  const logged = over.filter((day) => day.kcal !== undefined).length;
  const today = week.weekIsOver ? "" : ", today not counted";
  if (over.some((day) => day.kcal === undefined && !day.fasting)) {
    return [logged ? `Food on ${logged} of ${over.length} days` : "No food logged", today];
  }
  if (week.weekIsOver) return [BESIDE, ""];
  if (!over.length) return ["Just started", today];
  return [`${over.length === 1 ? "" : "Monday to "}${weekday(over[over.length - 1].date)}`, today];
}

function weightRow({ weight, before, days, showWeightsIn }: ShownWeek): WeekRow | null {
  if (!weight) return null;
  const unit = weightUnitOf(showWeightsIn);
  const { trend } = weight;
  const sure = trend && `${weightText(trend.plusMinusKg, unit)} ${unit}`;
  const known = days.flatMap((day, at) => (day.trendKg === undefined ? [] : [{ day: at, date: day.date, kg: day.trendKg }]));
  const low = Math.min(...known.map((day) => day.kg));
  const span = Math.max(LEAST_KG, Math.max(...known.map((day) => day.kg)) - low);
  return {
    label: "Weight trend",
    hint: sure ? `± ${sure}` : "no weigh-in",
    hintSaid: sure && `give or take ${sure}`,
    before: before.weight?.trend ? weightText(before.weight.trend.kg, unit) : NONE,
    now: trend ? `${weightText(trend.kg, unit)} ${unit}` : NONE,
    graph: { kind: "line", points: known.map(({ day, kg }) => ({ day, level: (kg - low) / span })) },
    said: known.map(({ date, kg }) => `${weekdayShort(date)} ${weightText(kg, unit)}`).join(", "),
  };
}

function kcalRow(week: ShownWeek): WeekRow | null {
  return week.food ? foodRow(week, "Food a day", "kcal", "kcal", (parts) => parts.food?.averages?.eaten.kcal, week.food.averages?.target?.kcal, (day) => [day.kcal, day.kcalTarget]) : null;
}

function proteinRow(week: ShownWeek): WeekRow | null {
  return week.food ? foodRow(week, "Protein a day", "p", "g", (parts) => parts.food?.averages?.eaten.proteinG, week.food.averages?.target?.proteinG, (day) => [day.proteinG, day.proteinTargetG]) : null;
}

/** Each day's bar is drawn against that day's own target, so one line stands for all of them when the target changed. */
function foodRow(
  week: ShownWeek, label: string, kind: "kcal" | "p", unit: string,
  average: (parts: WeekParts) => number | undefined, averageTarget: number | undefined,
  read: (day: ShownDay) => [eaten: number | undefined, target: number | undefined],
): WeekRow {
  const days = week.days.map((day) => ({ day, eaten: read(day)[0], target: read(day)[1] }));
  const target = averageTarget ?? days[days.length - 1].target;
  const share = (eaten: number, own: number | undefined) => eaten / (own || target || 1);
  const most = Math.max(target ? 1 : 0, ...days.map(({ eaten, target: own }) => (eaten === undefined ? 0 : share(eaten, own)))) || 1;
  const bar = ({ day, eaten, target: own }: (typeof days)[number]): Bar | null => {
    if (eaten === undefined) return day.date < week.today ? { look: "dash" } : null;
    const level = share(eaten, own) / most;
    if (day.date === week.today) return { look: "open", level };
    return { look: own && macroStatus(kind, eaten, own) !== "hit" ? "off" : "on", level };
  };
  const said = ({ day, eaten }: (typeof days)[number]): string[] => {
    if (eaten !== undefined) return [`${day.date === week.today ? "today so far" : weekdayShort(day.date)} ${int(eaten)}`];
    return day.date < week.today ? [`${weekdayShort(day.date)} ${day.fasting ? "fasting" : "nothing logged"}`] : [];
  };
  const shown = (value: number | undefined) => (value === undefined ? NONE : int(value));
  const now = average(week);
  return {
    label,
    hint: target ? `target ${int(target)} ${unit}` : "no target",
    before: shown(average(week.before)),
    now: now !== undefined && kind === "p" ? `${int(now)} g` : shown(now),
    graph: { kind: "bars", bars: days.map(bar), aim: target ? 1 / most : null },
    said: days.flatMap(said).join(", "),
  };
}

function workoutsRow({ training, before, days }: ShownWeek): WeekRow | null {
  if (!training) return null;
  const { plans } = training;
  const { done, of } = planned(training);
  const others = of ? training.workoutsDone - done : 0;
  return {
    label: "Workouts",
    hint: !plans.length ? "no plan" : others > 0 ? `and ${others} more` : plans.length > 1 ? `${plans.length} plans` : plans[0].name,
    before: before.training ? doneText(before.training) : NONE,
    now: doneText(training),
    graph: { kind: "dots", dots: days.map((day) => (day.workoutsDone ? "done" : day.workoutsLeft ? "left" : null)) },
    said: days.flatMap((day) => (day.workoutsDone ? [`${weekdayShort(day.date)} done`] : day.workoutsLeft ? [`${weekdayShort(day.date)} planned`] : [])).join(", "),
  };
}

type Training = NonNullable<WeekParts["training"]>;

/** A plan's workouts past what it planned are not another plan's. */
function planned({ plans }: Training): { done: number; of: number } {
  return { done: plans.reduce((sum, plan) => sum + Math.min(plan.workoutsDone, plan.workoutsPlanned), 0), of: plans.reduce((sum, plan) => sum + plan.workoutsPlanned, 0) };
}

function doneText(training: Training): string {
  const { done, of } = planned(training);
  return of ? `${done} of ${of}` : String(training.workoutsDone);
}

/** What is switched off for the AI, and where to switch it on; null when nothing is. */
export function offLine(leftOut: string[]): string | null {
  if (!leftOut.length) return null;
  const names = leftOut.join(" and ");
  return `${names[0].toUpperCase()}${names.slice(1)} ${leftOut.length > 1 ? "are" : "is"} off here. You can turn ${leftOut.length > 1 ? "them" : "it"} on in Gym Bro: Settings, Connected AIs.`;
}

/** One line has room for one mark: the one most likely to be misread. */
function keyOf(week: ShownWeek, graphs: Graph[]): string {
  const bars = graphs.flatMap((graph) => (graph.kind === "bars" ? graph.bars : []));
  const dashes = week.days.filter((day) => day.date < week.today && day.kcal === undefined);
  if (bars.some((bar) => bar?.look === "dash")) return `A dash: ${dashes.every((day) => day.fasting) ? "fasting" : "not logged"}, not counted.`;
  if (bars.some((bar) => bar?.look === "open")) return "Outlined: today, still open.";
  if (graphs.some((graph) => graph.kind === "bars" && graph.aim !== null)) return "Dashed: target. Paler: off target.";
  if (graphs.some((graph) => graph.kind === "dots" && graph.dots.includes("left"))) return `Outlined: planned, not done${week.weekIsOver ? "" : " yet"}.`;
  return "";
}
