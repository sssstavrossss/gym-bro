// The words of the things to try for a stuck lift (docs/training.md → Stuck lifts), made from what the server says each
// one does. Never blaming, and nothing here changes anything: the weights and minutes are the server's.
import type { LiftReading, LiftTry, LiftTryExercise, LiftTryKind, LiftTryOption } from "../api";
import { addDays, dayMonth, diffDays } from "./dates";
import { shortName } from "./exercisePicker";
import { muscleLabel } from "./exercises";
import { setsByWeek } from "./growth";
import { WEEKDAYS, blockAt, easesIn, weekRir, weekdayOf, type BlockShape, type Plan, type PlanWorkout, type PlannedDay } from "./plan";
import { listed } from "./priorities";
import { dayShort } from "./sideBySide";

const kgText = (kg: number) => `${Number(kg.toFixed(2))} kg`;
const plural = (count: number, word: string) => `${Number(count.toFixed(1))} ${word}${count === 1 ? "" : "s"}`;
const restText = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
const rangeText = (item: Pick<LiftTryExercise, "repMin" | "repMax">) => (item.repMin === item.repMax ? `${item.repMin}` : `${item.repMin}–${item.repMax}`);
/** "3", or "3–5" when they differ. */
function spanText(values: readonly number[]): string {
  const [low, high] = [Math.min(...values), Math.max(...values)];
  return low === high ? `${low}` : `${low}–${high}`;
}
/** "Mon 21 Dec". */
const day = (date: string) => `${dayShort(date)} ${dayMonth(date)}`;
/** "from today", "from Monday", "from 4 Jan". */
function fromText(date: string, today: string): string {
  const away = diffDays(date, today);
  if (away <= 0) return "from today";
  return away < 7 ? `from ${WEEKDAYS[weekdayOf(date)]}` : `from ${dayMonth(date)}`;
}
/** The one value when every item has it, else null. */
const shared = <T>(values: readonly T[]) => (values.length && values.every((value) => value === values[0]) ? values[0] : null);
/** An exercise's name without its grip or kit in brackets: "Barbell Bench Press - Medium Grip" → "Barbell Bench Press". */
export const plainName = (name: string) => name.replace(/ - .*$/, "").replace(/\s*\(.*\)$/, "");

// ---- When ----

export interface ComingDay {
  date: string;
  /** The day it's on otherwise, when it moved just for a week. */
  from?: string;
  workoutId: string;
  position: number;
  exerciseIds: readonly string[];
}
export interface Start { date: string; afterLight: boolean }

/**
 * A plan's coming days for its tries: what's done on each, and the workout whose turn it is, which a swap this week
 * doesn't change. The turn of one the plan has dropped is the workout's that takes it.
 */
export const tryDays = (plan: Pick<Plan, "workouts">, days: readonly PlannedDay[]): ComingDay[] => days.map((day) => ({
  date: day.date, ...(day.from ? { from: day.from } : {}), position: day.position,
  workoutId: plan.workouts.find((item) => item.id === day.turnId)?.id ?? day.workout.id,
  exerciseIds: day.workout.exercises.map((item) => item.exerciseId),
}));

/**
 * When a try starts: the plan's next day with the lift, past a lighter week it's in (`isLight`), or for a lighter week
 * the place it starts at. `ids` are the lift and, while a swap is running, what's in its place. Null when no coming day
 * has it.
 */
export function startDay(days: readonly ComingDay[], ids: readonly string[], isLight: (position: number) => boolean, position?: number | null): Start | null {
  if (position != null) {
    const at = days.find((item) => item.position >= position);
    return at ? { date: at.date, afterLight: false } : null;
  }
  const with_ = days.filter((item) => item.exerciseIds.some((id) => ids.includes(id)));
  const at = with_.find((item) => !isLight(item.position));
  return at ? { date: at.date, afterLight: at !== with_[0] } : null;
}

export interface BlockEnd {
  /** The block after the lighter week, as the plan will number it. */
  next: number;
  /** The reps in reserve asked for in the week it takes. */
  rir: number;
  /** The next block's first day as the plan is, and with the lighter week. */
  was: string | null;
  now: string | null;
}

/** What a lighter week from `position` does to the plan's block. */
export function blockEnd(
  plan: Pick<Plan, "easeIn" | "lighterWeek"> & BlockShape, position: number, days: readonly ComingDay[],
): BlockEnd {
  const { block, week } = blockAt(position, plan);
  const over = position + Math.max(1, plan.weekdays.length);
  return {
    next: block + 1,
    rir: weekRir(week, plan.blockWeeks, easesIn(plan, block), plan.lighterWeek !== false),
    was: days.find((item) => blockAt(item.position, plan).block > block)?.date ?? null,
    now: days.find((item) => item.position >= over)?.date ?? null,
  };
}

// ---- The options ----

export interface Row { name: string; from: string; to: string }

export interface OptionWords {
  kind: LiftTryKind;
  title: string;
  /** Its line in the list. */
  text: string;
  why: string;
  changes: Row[];
  /** Said under the changes: what ends, what stays, and why others move. */
  rest: string;
  /** How long it lasts, in the page's head. */
  span: string;
  starts: string;
  ends: string;
  /** Said under the dates when a light week comes first, else "". */
  light: string;
  /** The toast after Confirm. */
  done: string;
}

export interface WordsContext {
  id: string;
  /** An exercise's name from the library. */
  name: (id: string) => string;
  equipment: (id: string) => string | null | undefined;
  /** The lift's main muscle, or null. */
  muscle: string | null;
  reading: LiftReading;
  /** How long the line has been flat or going down, 0 when it isn't either now. */
  weeks: number;
  today: string;
  start: Start;
  /** The plan's coming days, as on Train. */
  coming: readonly ComingDay[];
  /** The weight has gone down since the line's top. */
  weightFell: boolean;
  /** Weeks since the last light week, when that's long enough to say. */
  withoutLight: number | null;
  /** The weeks the plan's block adds sets in; none when nothing in it grows. */
  stepWeeks: readonly number[];
  /** What's being tried for the lift now, which another try ends. */
  trying: LiftTry | null;
  /** The lighter week being tried comes out of the plan. */
  lighterOut: boolean;
  /** Each workout's minutes in the plan as it is, with what's being tried still in it. */
  minutes: (workoutId: string) => number | undefined;
  /** For a lighter week. */
  block?: BlockEnd | null;
}

type Changes = LiftTryOption["changes"];

const shortOf = (ctx: WordsContext, id: string) => shortName(ctx.name(id)) || ctx.name(id);
/**
 * "Mon": the first day a workout comes on once the try starts. Null with none coming, or when another workout has that
 * day first, as with fewer days a week than workouts.
 */
function dayOf(workoutId: string, ctx: WordsContext): string | null {
  const days = ctx.coming.filter((item) => item.date >= ctx.start.date).map((item) => ({ workoutId: item.workoutId, day: dayShort(item.from ?? item.date) }));
  const at = days.find((item) => item.workoutId === workoutId);
  return at && days.find((item) => item.day === at.day) === at ? at.day : null;
}
const changeName = (change: Changes[number], ctx: WordsContext) => [dayOf(change.workoutId, ctx), change.name].filter(Boolean).join(" · ");

/** An exercise's sets over the block: "3", or "3–5" when the plan adds some on the way. */
const setsSpan = (item: LiftTryExercise, ctx: WordsContext) => spanText(setsByWeek(item, ctx.stepWeeks));
const setsText = (item: LiftTryExercise | null, ctx: WordsContext) => {
  const sets = item ? setsSpan(item, ctx) : "0";
  return `${sets} ${sets === "1" ? "set" : "sets"}`;
};
const moved = (rows: readonly Row[]) => rows.filter((row) => row.from !== row.to);

/** What moved of one thing: a row called `all` when every workout goes the same way, else one for each. */
function ownRows(changes: Changes, ctx: WordsContext, all: string, each: string, text: (item: LiftTryExercise) => string): Row[] {
  const rows = moved(changes.map((item) => ({ name: `${changeName(item, ctx)}${each}`, from: text(item.from), to: text(item.to) })));
  return rows.length === changes.length && shared(rows.map((row) => `${row.from} ${row.to}`)) != null ? [{ ...rows[0], name: all }] : rows;
}
const minutesRow = (changes: Changes, ctx: WordsContext): Row => ({
  name: "Each workout",
  from: `${spanText(changes.map((item) => ctx.minutes(item.workoutId) ?? item.minutesFrom))} min`,
  to: `${spanText(changes.map((item) => item.minutesTo))} min`,
});

/** Other exercises whose sets or reps move with it. */
function otherRows(option: LiftTryOption, ctx: WordsContext): Row[] {
  return (option.others ?? []).flatMap(({ workoutId, name, from, to }) => {
    const who = `${shortOf(ctx, (from ?? to)!.exerciseId)}, ${dayOf(workoutId, ctx) ?? name}`;
    return moved([
      { name: who, from: setsText(from, ctx), to: setsText(to, ctx) },
      ...(from && to ? [{ name: `${who}, reps`, from: rangeText(from), to: rangeText(to) }] : []),
    ]);
  });
}
/** Why other exercises move, and their rests, which get no rows. */
function othersText({ others }: LiftTryOption): string {
  if (!others?.length) return "";
  const rests = others.flatMap(({ from, to }) => (from && to && from.restSeconds !== to.restSeconds ? [{ id: from.exerciseId, by: Math.sign(to.restSeconds - from.restSeconds) }] : []));
  const count = new Set(rests.map((item) => item.id)).size;
  const by = shared(rests.map((item) => item.by));
  const how = by == null ? "changes" : by < 0 ? "gets shorter" : "gets longer";
  const text = count ? `Rest on ${count === 1 ? "another exercise" : `${count} other exercises`} ${how}. ` : "";
  return `${text}Your plan grows some muscles first, so what's around them moves with it.`;
}

/** "Weight, reps and every other exercise stay as they are." */
function stayText(items: readonly string[]): string {
  if (!items.length) return "";
  return `${sentence(listed(items))} ${items.length === 1 && !items[0].endsWith("s") ? "stays as it is" : "stay as they are"}.`;
}

/** What's being tried now ends when something else is confirmed. */
function endingText(option: LiftTryOption, { trying, lighterOut, ...ctx }: WordsContext): string {
  if (!trying || trying.kind === option.kind) return "";
  if (trying.kind === "sets") return "The extra set you're trying comes out.";
  if (trying.kind === "reps") return `The ${trying.reps ? `${rangeText(trying.reps)} ` : ""}reps you're trying go back to what they were.`;
  if (trying.kind === "swap") return `The swap you're trying ends, so ${plainName(ctx.name(ctx.id))} is back.`;
  if (trying.kind === "easier") return "The easier sets you're trying end.";
  return lighterOut ? "The lighter week you're trying comes out of your plan." : "";
}

type Words = Omit<OptionWords, "kind" | "span" | "starts" | "ends" | "light" | "rest"> & {
  /** What this one leaves as it is, or says of its own. */
  rest: string;
  ends?: string;
};
const endDay = (option: LiftTryOption, ctx: WordsContext) => addDays(ctx.start.date, option.weeks * 7);

type Own = "weight" | "sets" | "reps";
const OTHERS = "every other exercise";
/**
 * What may go back when something being tried ends, so it isn't said to stay. A change to the plan's exercises takes back
 * what moved around it too.
 */
const GOES_BACK: Partial<Record<LiftTry["kind"], readonly string[]>> = {
  sets: ["sets", OTHERS], reps: ["reps", "weight", OTHERS], swap: [OTHERS], easier: ["weight"],
};
const goingBack = (option: LiftTryOption, { trying }: WordsContext) => (trying && trying.kind !== option.kind && GOES_BACK[trying.kind]) || [];

/** What an option leaves as it is: `own` of the lift's, and the other exercises unless some move with it. */
function stays(option: LiftTryOption, ctx: WordsContext, own: readonly Own[]): string {
  const back = goingBack(option, ctx);
  return stayText([...own, ...(option.others?.length ? [] : [OTHERS])].filter((item) => !back.includes(item)));
}

/** The rest of the lift's own rows, past what an option is about, and what stays. */
function besides(option: LiftTryOption, ctx: WordsContext, about: readonly Own[]): { rows: Row[]; stay: string } {
  const sets = about.includes("sets") ? [] : ownRows(option.changes, ctx, "Sets", ", sets", (item) => setsText(item, ctx));
  const reps = about.includes("reps") ? [] : ownRows(option.changes, ctx, "Reps a set", ", reps", rangeText);
  const same = { weight: true, sets: !sets.length, reps: !reps.length };
  return {
    rows: [...sets, ...reps, ...ownRows(option.changes, ctx, "Rest", ", rest", (item) => restText(item.restSeconds)), ...otherRows(option, ctx), ...moved(option.changes.length ? [minutesRow(option.changes, ctx)] : [])],
    stay: stays(option, ctx, (["weight", "sets", "reps"] as const).filter((item) => same[item] && !about.includes(item))),
  };
}

function setsWords(option: LiftTryOption, ctx: WordsContext): Words {
  const { changes, muscle } = option;
  const grows = changes.some(({ to }) => setsByWeek(to, ctx.stepWeeks).length > 1);
  const from = shared(changes.map((item) => setsSpan(item.from, ctx)));
  const to = shared(changes.map((item) => setsSpan(item.to, ctx)));
  const days = changes.length === 1 ? "" : ` on ${changes.length} days`;
  const name = muscle ? muscleLabel(muscle.id).toLowerCase() : "";
  // The plan adds sets on the way, so a week's count is the first one's.
  const week = ctx.stepWeeks.length ? "in week 1" : "a week";
  const { rows, stay } = besides(option, ctx, ["sets"]);
  return {
    title: "Add a set",
    text: (from != null && to != null ? `${shortOf(ctx, ctx.id)} ${from} → ${to} sets${days}` : "One more set in each workout with it")
      + (muscle ? `: ${Number(muscle.setsTo.toFixed(1))} ${name} sets ${week}` : ""),
    why: `${muscle ? `Your plan gives your ${name} ${plural(muscle.setsFrom, "set")} ${week}, and your aim is ${muscle.low}\u2060–\u2060${muscle.high}. ` : ""}`
      + `${ctx.weeks ? `It's had the same work for about ${plural(ctx.weeks, "week")}, so the` : "The"} first thing to try is a little more of it.`,
    changes: [
      ...changes.map((item) => ({ name: changeName(item, ctx), from: setsText(item.from, ctx), to: setsText(item.to, ctx) })),
      ...(muscle ? [{ name: `${muscleLabel(muscle.id)} ${week}`, from: plural(muscle.setsFrom, "set"), to: plural(muscle.setsTo, "set") }] : []),
      ...rows,
    ],
    rest: [stay, grows ? "Your plan still adds sets through the block." : ""].join(" "),
    done: `${to != null && !grows ? `${to} sets` : "one more set"} ${fromText(ctx.start.date, ctx.today)}`,
  };
}

function repsWords(option: LiftTryOption, ctx: WordsContext): Words {
  const { changes, kg } = option;
  const from = shared(changes.map((item) => rangeText(item.from)));
  const to = shared(changes.map((item) => rangeText(item.to)));
  const range = ownRows(changes, ctx, "Reps a set", "", rangeText);
  const way = shared(changes.filter((item) => rangeText(item.from) !== rangeText(item.to)).map((item) => (item.to.repMin! < item.from.repMin! ? "heavier" : "lighter")));
  const weight = kg && kg.to !== kg.from ? `, with ${kg.to > kg.from ? "more" : "less"} weight` : "";
  const then = ctx.reading === "slip" ? "Your line has been going down"
    : `You've done ${from ?? "these"} reps at about the same weight${ctx.weeks ? ` for ${plural(ctx.weeks, "week")}` : ""}`;
  const { rows, stay } = besides(option, ctx, ["weight", "reps"]);
  return {
    title: "Change the reps",
    text: from && to ? `${to} instead of ${from}${weight}` : `Another rep range in each workout with it${weight}`,
    why: `${then}. ${way === "heavier" ? "Heavier sets of fewer reps train your strength more directly, and give"
      : way === "lighter" ? "Lighter sets of more reps are a different kind of work, and give"
        : "Heavier sets on some days and lighter ones on others are a different kind of work, and give"} you new numbers to climb on.`,
    changes: [...range, ...(kg ? [{ name: "Weight", from: kgText(kg.from), to: kgText(kg.to) }] : []), ...rows],
    rest: [range.length === 1 && changes.length > 1 ? `${changes.length} days change.` : "", stay].join(" "),
    done: `${to ? `${to} reps` : "other reps"} ${fromText(ctx.start.date, ctx.today)}`,
  };
}

function swapWords(option: LiftTryOption, ctx: WordsContext): Words {
  const names = [ctx.name(ctx.id), ctx.name(option.swapTo!)];
  // Two grips of one movement are told apart by the grip.
  const [from, to] = plainName(names[0]) === plainName(names[1]) ? names : names.map(plainName);
  // "Barbell" → "Dumbbell" when the kit is all that differs, so the rows stay short.
  const [kitFrom, ...restFrom] = from.split(" ");
  const [kitTo, ...restTo] = to.split(" ");
  const kitOnly = restFrom.length > 0 && restFrom.join(" ") === restTo.join(" ");
  const each = ctx.equipment(option.swapTo!) === "dumbbell" ? " each" : "";
  const muscle = ctx.muscle ? muscleLabel(ctx.muscle).toLowerCase() : "the muscle";
  const { rows, stay } = besides(option, ctx, ["weight"]);
  return {
    title: "Swap it for a while",
    text: `${to}, then back to this one`,
    why: `A close movement keeps your ${muscle} working while you leave this one alone. ${from} keeps its line and its best, and goes on from there when it's back.`,
    changes: [
      ...option.changes.map((item) => ({ name: changeName(item, ctx), from: kitOnly ? kitFrom : from, to: kitOnly ? kitTo : to })),
      ...(option.kg ? [{ name: "Weight", from: kgText(option.kg.from), to: `${kgText(option.kg.to)}${each}` }] : []),
      ...rows,
    ],
    rest: stay,
    ends: `${day(endDay(option, ctx))}: ${from} is back`,
    done: `${to} ${fromText(ctx.start.date, ctx.today)}`,
  };
}

function easierWords(option: LiftTryOption, ctx: WordsContext): Words {
  const { kg, effort } = option;
  const hard = effort != null && effort.planned - effort.from >= 0.5;
  const leave = hard && effort.to > effort.from ? effort : null;
  return {
    title: leave ? `Leave ${plural(leave.to, "rep")} in reserve` : "Start a little lighter",
    text: kg ? `Start at ${kgText(kg.to)} and climb again from there` : "Start a little lighter and climb again",
    why: `${hard ? `Your last sets had ${plural(effort.from, "rep")} left where your plan said ${effort.planned}${ctx.weightFell ? ", and the weight has gone down since" : ""}. ` : ""}A step back lets you do good sets again and climb from there.`,
    changes: [
      ...(kg ? [{ name: "Weight", from: kgText(kg.from), to: kgText(kg.to) }] : []),
      ...(leave ? [{ name: "Reps in reserve", from: `${leave.from}`, to: `${leave.to}` }] : []),
    ],
    rest: stays(option, ctx, ["sets", "reps"]),
    ends: `${day(endDay(option, ctx))}, by itself`,
    done: `${kg ? kgText(kg.to) : "lighter"} ${fromText(ctx.start.date, ctx.today)}`,
  };
}

function lighterWords(option: LiftTryOption, ctx: WordsContext): Words {
  const tired = "A lift that goes down like this is often just tired.";
  const { block } = ctx;
  return {
    title: "Take a lighter week",
    text: "Half the sets on every exercise, then a new block",
    why: ctx.withoutLight ? `You haven't had a light week in ${plural(ctx.withoutLight, "week")}. ${tired}` : tired,
    changes: [
      { name: "Sets, every exercise", from: "all", to: "half" },
      ...(block ? [{ name: "Reps in reserve", from: `${block.rir}`, to: "4" }] : []),
      ...(block?.was && block.now ? [{ name: "Next block", from: day(block.was), to: day(block.now) }] : []),
    ],
    rest: goingBack(option, ctx).includes("weight") ? "" : "Weights stay as they are.",
    ends: `${day(addDays(endDay(option, ctx), -1))}${block ? `, then block ${block.next}` : ""}`,
    done: `a lighter week ${fromText(ctx.start.date, ctx.today)}`,
  };
}

/** `text` with a capital, for a line that starts with it. */
export const sentence = (text: string) => text.replace(/^./, (first) => first.toUpperCase());

const WORDS: Record<LiftTryKind, (option: LiftTryOption, ctx: WordsContext) => Words> = {
  sets: setsWords, reps: repsWords, swap: swapWords, easier: easierWords, lighter: lighterWords,
};

export function optionWords(option: LiftTryOption, ctx: WordsContext): OptionWords {
  const words = WORDS[option.kind](option, ctx);
  return {
    ends: `${day(endDay(option, ctx))}: keep it or go back`,
    ...words,
    changes: moved(words.changes),
    rest: [endingText(option, ctx), words.rest.trim(), othersText(option)].filter(Boolean).join(" "),
    kind: option.kind,
    span: plural(option.weeks, "week"),
    starts: `${day(ctx.start.date)}${ctx.start.afterLight ? ", after your light week" : ""}`,
    // The plan changes at once, but a weight to start at waits for its day.
    light: !ctx.start.afterLight ? "" : option.changes.length ? "The light week before it has the change already, at half the sets." : "The light week before it stays as it is.",
  };
}

/** The things to try by hand, for a lift that's in no plan, and what each is as an option in one. */
export const BY_HAND: Record<LiftReading, { kind: LiftTryKind; title: string; text: string }[]> = {
  flat: [
    { kind: "sets", title: "Add a set", text: "One more set each time you do it" },
    { kind: "reps", title: "Change the reps", text: "Fewer reps with more weight, or more reps with less" },
    { kind: "swap", title: "Swap it for a while", text: "A close movement, then back to this one" },
  ],
  slip: [
    { kind: "easier", title: "Start a little lighter", text: "Take some weight off and climb again from there" },
    { kind: "lighter", title: "Take a lighter week", text: "Half the sets for a week" },
    { kind: "reps", title: "Change the reps", text: "Fewer reps with more weight, or more reps with less" },
  ],
};

// ---- While trying, and after ----

/** "1 more set", "5–7 reps", "a swap"; "another set" and "other reps" when workouts differ. */
export function tryName(tried: Pick<LiftTry, "kind" | "sets" | "reps">): string {
  if (tried.kind === "sets") return tried.sets == null ? "another set" : "1 more set";
  if (tried.kind === "reps") return tried.reps ? `${rangeText(tried.reps)} reps` : "other reps";
  if (tried.kind === "swap") return "a swap";
  return tried.kind === "easier" ? "easier sets" : "a lighter week";
}
export const tryingText = (tried: LiftTry) => `trying ${tryName(tried)}`;
const weeksOf = (tried: LiftTry) => plural(Math.round(diffDays(tried.until, tried.from) / 7), "week");
/** How far along it is: "from Mon 21 Dec", then "4 weeks done". */
export const tryingWhen = (tried: LiftTry) =>
  (tried.state === "over" ? `${weeksOf(tried)} done` : `from ${day(tried.from)}`);
/** The second line under the chart while trying: when it started, and what happens when. */
export function tryingDetail(tried: LiftTry): string {
  const end = dayMonth(tried.until);
  const then = tried.kind === "swap" ? `back on ${end}` : tried.kind === "easier" || tried.kind === "lighter" ? `ends ${end}` : `result on ${end}`;
  return `From ${day(tried.from)} · ${then}`;
}
export const overTitle = (tried: LiftTry) => `${weeksOf(tried)} with ${tryName(tried)}`;
/** The lift's own line since the try began, in percent; null is no reading since. */
export const changeText = (change: number | null) =>
  (change == null ? null : `${Math.abs(change) < 1 ? "No change" : `${change > 0 ? "Up" : "Down"} ${Math.abs(Math.round(change))}%`} since`);
export const OVER_ASKS = "Keep it, or go back to how it was?";
export function overLine(change: number | null): string {
  const since = changeText(change);
  return since ? `${since}. ${OVER_ASKS}` : OVER_ASKS;
}
/** The toast after Keep it. `swapped`: the name of what a swap brought in. */
export function keptText(tried: LiftTry, swapped: string): string {
  if (tried.kind === "swap") return `${plainName(swapped)} stays in your plan`;
  return tried.kind === "reps" ? `${tried.reps ? rangeText(tried.reps) : "the new"} reps stay in your plan` : "the extra set stays in your plan";
}
