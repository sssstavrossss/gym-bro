// The words of the things to try for a stuck lift (docs/training.md → Stuck lifts), made from what the server says each
// one does. Never blaming, and nothing here changes anything: the weights and minutes are the server's.
import type { LiftReading, LiftTry, LiftTryKind, LiftTryOption } from "../api";
import { addDays, dayMonth, diffDays } from "./dates";
import { shortName } from "./exercisePicker";
import { muscleLabel } from "./exercises";
import { WEEKDAYS, weekdayOf } from "./plan";
import { dayShort } from "./sideBySide";

const kgText = (kg: number) => `${Number(kg.toFixed(2))} kg`;
const setsText = (sets: number) => `${Number(sets.toFixed(1))} ${sets === 1 ? "set" : "sets"}`;
const restText = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
const rangeText = (item: { repMin: number | null; repMax: number | null }) => `${item.repMin}–${item.repMax}`;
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

export interface ComingDay { date: string; position: number; exerciseIds: readonly string[] }
export interface Start { date: string; afterLight: boolean }

/**
 * When a try starts: the plan's next day with the lift, past a lighter week it's in (`isLight`), or for a lighter week
 * the place it starts at. Null when no coming day has it.
 */
export function startDay(days: readonly ComingDay[], id: string, isLight: (position: number) => boolean, position?: number | null): Start | null {
  if (position != null) {
    const at = days.find((item) => item.position >= position);
    return at ? { date: at.date, afterLight: false } : null;
  }
  const with_ = days.filter((item) => item.exerciseIds.includes(id));
  const at = with_.find((item) => !isLight(item.position));
  return at ? { date: at.date, afterLight: at !== with_[0] } : null;
}

// ---- The options ----

export interface OptionWords {
  kind: LiftTryKind;
  title: string;
  /** Its line in the list. */
  text: string;
  why: string;
  changes: { name: string; from: string; to: string }[];
  /** Said under the changes. */
  rest: string;
  /** How long it lasts, in the page's head. */
  span: string;
  starts: string;
  ends: string;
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
  /** The weight has gone down since the line's top. */
  weightFell: boolean;
  /** Weeks since the last light week. */
  withoutLight: number | null;
  /** The plan's reps in reserve now. */
  planRir: number | null;
  /** For a lighter week: the block it starts after, and when the next one started before and after. */
  blocks?: { after: number; was: string | null; now: string | null } | null;
}

const changeName = (change: LiftTryOption["changes"][number]) =>
  (change.day == null ? change.name : `${dayShort(addDays("2024-01-01", change.day))} · ${change.name}`);

function setsWords(option: LiftTryOption, ctx: WordsContext, lift: string): Partial<OptionWords> {
  const { changes, muscle } = option;
  const from = shared(changes.map((item) => item.from.sets));
  const to = shared(changes.map((item) => item.to.sets));
  const days = changes.length === 1 ? "" : changes.length === 2 ? " both days" : ` all ${changes.length} days`;
  const name = muscle ? muscleLabel(muscle.id).toLowerCase() : "";
  const aim = muscle ? `${muscle.low}\u2060–\u2060${muscle.high}` : "";
  const why = !muscle ? "The first thing to try is a little more of it."
    : `Your ${name} gets ${setsText(muscle.setsFrom)} a week${muscle.setsFrom < muscle.low ? ` and your aim is ${aim}` : `, with an aim of ${aim}`}. `
      + `${ctx.weeks ? `It's had the same work for about ${ctx.weeks} weeks, so the` : "The"} first thing to try is a little more of it.`;
  const minutes = shared(changes.map((item) => `${item.minutesFrom} ${item.minutesTo}`));
  return {
    title: "Add a set",
    text: (from != null && to != null ? `${lift} ${from} → ${to} sets${days}` : "One more set in each workout with it")
      + (muscle ? `: ${Number(muscle.setsTo.toFixed(1))} ${name} sets a week` : ""),
    why,
    changes: [
      ...changes.map((item) => ({ name: changeName(item), from: setsText(item.from.sets), to: setsText(item.to.sets) })),
      ...(muscle ? [{ name: `${muscleLabel(muscle.id)} a week`, from: setsText(muscle.setsFrom), to: setsText(muscle.setsTo) }] : []),
      ...(minutes ? [{ name: "Each workout", from: `${changes[0].minutesFrom} min`, to: `${changes[0].minutesTo} min` }] : []),
    ],
    rest: "Weight, reps and every other exercise stay as they are.",
    done: to != null ? `${to} sets ${fromText(ctx.start.date, ctx.today)}` : `one more set ${fromText(ctx.start.date, ctx.today)}`,
  };
}

function repsWords(option: LiftTryOption, ctx: WordsContext): Partial<OptionWords> {
  const { changes, kg } = option;
  const from = shared(changes.map((item) => rangeText(item.from)));
  const to = shared(changes.map((item) => rangeText(item.to)));
  const heavier = changes[0].to.repMin! < changes[0].from.repMin!;
  const weight = kg && kg.to !== kg.from ? `, with ${kg.to > kg.from ? "more" : "less"} weight` : "";
  const rest = (item: { restSeconds: number }) => restText(item.restSeconds);
  const restFrom = shared(changes.map((item) => rest(item.from)));
  const restTo = shared(changes.map((item) => rest(item.to)));
  const then = ctx.reading === "slip" ? "Your line has been going down" : `You've done ${from ?? "these"} reps at about the same weight${ctx.weeks ? ` for ${ctx.weeks} weeks` : ""}`;
  return {
    title: "Change the reps",
    text: from && to ? `${to} instead of ${from}${weight}` : "Another rep range in each workout with it",
    why: `${then}. ${heavier
      ? "Heavier sets of fewer reps train your strength more directly, and give you new numbers to climb on."
      : "Lighter sets of more reps are a different kind of work, and give you new numbers to climb on."}`,
    changes: [
      ...(from && to ? [{ name: "Reps a set", from, to }] : changes.map((item) => ({ name: changeName(item), from: rangeText(item.from), to: rangeText(item.to) }))),
      ...(kg ? [{ name: "Weight", from: kgText(kg.from), to: kgText(kg.to) }] : []),
      ...(restFrom && restTo && restFrom !== restTo ? [{ name: "Rest", from: restFrom, to: restTo }] : []),
    ],
    rest: `${changes.length > 1 ? `${changes.length === 2 ? "Both" : `All ${changes.length}`} days change. ` : ""}Sets and every other exercise stay as they are.`,
    done: `${to ? `${to} reps` : "other reps"} ${fromText(ctx.start.date, ctx.today)}`,
  };
}

function swapWords(option: LiftTryOption, ctx: WordsContext): Partial<OptionWords> {
  const to = plainName(ctx.name(option.swapTo!));
  const from = plainName(ctx.name(ctx.id));
  // "Barbell" → "Dumbbell" when the kit is all that differs, so the rows stay short.
  const [kitFrom, ...restFrom] = from.split(" ");
  const [kitTo, ...restTo] = to.split(" ");
  const kitOnly = restFrom.length > 0 && restFrom.join(" ") === restTo.join(" ");
  const each = ctx.equipment(option.swapTo!) === "dumbbell" ? " each" : "";
  const muscle = ctx.muscle ? muscleLabel(ctx.muscle).toLowerCase() : "the muscle";
  return {
    title: "Swap it for a while",
    text: `${to}, then back to this one`,
    why: `A close movement keeps your ${muscle} working while you leave this one alone. ${from} keeps its line and its best, and goes on from there when it's back.`,
    changes: [
      ...option.changes.map((item) => ({ name: changeName(item), from: kitOnly ? kitFrom : from, to: kitOnly ? kitTo : to })),
      ...(option.kg ? [{ name: "Weight", from: kgText(option.kg.from), to: `${kgText(option.kg.to)}${each}` }] : []),
    ],
    rest: "Sets, reps and every other exercise stay as they are.",
    done: `${to} ${fromText(ctx.start.date, ctx.today)}`,
  };
}

function easierWords(option: LiftTryOption, ctx: WordsContext): Partial<OptionWords> {
  const { kg, effort } = option;
  const hard = effort && effort.to - effort.from >= 0.5;
  return {
    title: effort && hard ? `Leave ${effort.to} reps in reserve` : "Start a little lighter",
    text: kg ? `Start at ${kgText(kg.to)} and climb again from there` : "Start a little lighter and climb again",
    why: `${hard ? `Your last sets had ${effort.from} reps left where your plan says ${effort.to}${ctx.weightFell ? ", and the weight has gone down since" : ""}. ` : ""}A step back lets you do good sets again and climb from there.`,
    changes: [
      ...(kg ? [{ name: "Weight", from: kgText(kg.from), to: kgText(kg.to) }] : []),
      ...(effort && hard ? [{ name: "Reps in reserve", from: `${effort.from}`, to: `${effort.to}` }] : []),
    ],
    rest: "Sets, reps and every other exercise stay as they are.",
    done: `${kg ? kgText(kg.to) : "lighter"} ${fromText(ctx.start.date, ctx.today)}`,
  };
}

function lighterWords(ctx: WordsContext): Partial<OptionWords> {
  const tired = "A lift that goes down like this is often just tired.";
  const { blocks } = ctx;
  return {
    title: "Take a lighter week",
    text: "Half the sets on every exercise, then a new block",
    why: ctx.withoutLight ? `You haven't had a light week in ${ctx.withoutLight} weeks. ${tired}` : tired,
    changes: [
      { name: "Sets, every exercise", from: "all", to: "half" },
      ...(ctx.planRir != null && ctx.planRir !== 4 ? [{ name: "Reps in reserve", from: `${ctx.planRir}`, to: "4" }] : []),
      ...(blocks?.was && blocks.now && blocks.was !== blocks.now ? [{ name: "Next block", from: day(blocks.was), to: day(blocks.now) }] : []),
    ],
    rest: "Weights stay as they are.",
    done: `a lighter week ${fromText(ctx.start.date, ctx.today)}`,
  };
}

/** `text` with a capital, for a line that starts with it. */
export const sentence = (text: string) => text.replace(/^./, (first) => first.toUpperCase());

export function optionWords(option: LiftTryOption, ctx: WordsContext): OptionWords {
  const full = ctx.name(ctx.id);
  const lift = shortName(full) || full;
  const words = option.kind === "sets" ? setsWords(option, ctx, lift)
    : option.kind === "reps" ? repsWords(option, ctx)
      : option.kind === "swap" ? swapWords(option, ctx)
        : option.kind === "easier" ? easierWords(option, ctx) : lighterWords(ctx);
  const end = addDays(ctx.start.date, option.weeks * 7);
  const ends = option.kind === "lighter"
    ? `${day(addDays(end, -1))}${ctx.blocks ? `, then block ${ctx.blocks.after + 1}` : ""}`
    : option.kind === "easier" ? `${day(end)}, by itself`
      : option.kind === "swap" ? `${day(end)}: ${plainName(full)} is back` : `${day(end)}: keep it or go back`;
  return {
    ...(words as Omit<OptionWords, "kind" | "span" | "starts" | "ends">),
    kind: option.kind,
    span: option.weeks === 1 ? "1 week" : `${option.weeks} weeks`,
    starts: `${day(ctx.start.date)}${ctx.start.afterLight ? ", after your light week" : ""}`,
    ends,
  };
}

/** The things to try by hand, for a lift that's in no plan. */
export const BY_HAND: Record<LiftReading, { title: string; text: string }[]> = {
  flat: [
    { title: "Add a set", text: "One more set each time you do it" },
    { title: "Change the reps", text: "Fewer reps with more weight, or more reps with less" },
    { title: "Swap it for a while", text: "A close movement, then back to this one" },
  ],
  slip: [
    { title: "Start a little lighter", text: "Take some weight off and climb again from there" },
    { title: "Take a lighter week", text: "Half the sets for a week" },
    { title: "Change the reps", text: "Fewer reps with more weight, or more reps with less" },
  ],
};

// ---- While trying, and after ----

/** "1 more set", "5–7 reps", "a swap"; "another set" and "other reps" when workouts differ. */
export function tryName(tried: Pick<LiftTry, "kind" | "sets" | "reps">): string {
  if (tried.kind === "sets") return tried.sets == null ? "another set" : "1 more set";
  if (tried.kind === "reps") return tried.reps ? `${tried.reps.repMin}–${tried.reps.repMax} reps` : "other reps";
  if (tried.kind === "swap") return "a swap";
  return tried.kind === "easier" ? "easier sets" : "a lighter week";
}
export const tryingText = (tried: LiftTry) => `trying ${tryName(tried)}`;
/** How far along it is: "from Mon 21 Dec", then "4 weeks done". */
export const tryingWhen = (tried: LiftTry) =>
  (tried.state === "over" ? `${Math.round(diffDays(tried.until, tried.from) / 7)} weeks done` : `from ${day(tried.from)}`);
/** The second line under the chart while trying: when it started, and what happens when. */
export function tryingDetail(tried: LiftTry): string {
  const end = dayMonth(tried.until);
  const then = tried.kind === "swap" ? `back on ${end}` : tried.kind === "easier" || tried.kind === "lighter" ? `ends ${end}` : `result on ${end}`;
  return `From ${day(tried.from)} · ${then}`;
}
export const overTitle = (tried: LiftTry) => `${Math.round(diffDays(tried.until, tried.from) / 7)} weeks with ${tryName(tried)}`;
/** `change`: the lift's own line since the try began, in percent. */
export function overLine(change: number | null): string {
  const since = change == null || Math.abs(change) < 1 ? "No change" : `${change > 0 ? "Up" : "Down"} ${Math.abs(Math.round(change))}%`;
  return `${since} since. Keep it, or go back to how it was?`;
}
/** The toast after Keep it. `swapped`: the name of what a swap brought in. */
export function keptText(tried: LiftTry, swapped: string): string {
  if (tried.kind === "swap") return `${plainName(swapped)} stays in your plan`;
  if (tried.kind === "reps") return `${tried.reps ? `${tried.reps.repMin}–${tried.reps.repMax}` : "the new"} reps stay in your plan`;
  return tried.sets == null ? "the extra set stays in your plan" : `${tried.sets} sets stay in your plan`;
}
