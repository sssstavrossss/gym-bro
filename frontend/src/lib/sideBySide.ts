// Plans side by side (docs/training.md → Plans side by side). The server reads what each workout is next to other
// plans (heavy legs, a key run, easy or neither) and keeps the main plan and this week's fixes; here the app finds the
// clashes between plans across this week, words them, and works out what Fix offers. Nothing changes by itself.
import { addDays, diffDays } from "./dates";
import { WEEKDAYS, effortAt, madeLighter, projectDays, weekdayOf, weekSets, workoutsFrom, type EffortShape, type Plan, type PlannedDay, type PlanWorkout, type UpNext } from "./plan";
import { estimateMinutes } from "./planEdit";
import { listed } from "./priorities";
import { NUMBERS, weekStart, type TrainingNumbers } from "./trainingNumbers";
import type { PlanTurns } from "./turns";

/** What a workout is next to other plans: heavy legs, a key run, an easy run, or neither. */
export type Load = "legs" | "key" | "easy" | "none";

/**
 * How a workout reads (server `WorkoutLoad`): `load` is what counts (set by hand, else read), `read` what the rules
 * read from it, with the facts behind it; `legs` is which of its exercises are the squats, hinges and lunges.
 */
export interface WorkoutLoad {
  load: Load;
  read: Load;
  sets?: number;
  word?: string | null;
  repeats?: number | null;
  metres?: number | null;
  longest?: boolean;
  legs?: string[] | null;
}

export type WeekChangeKind = "move" | "swap" | "lighter" | "keep";

/** A fix to this week, as `POST /api/plan/week` takes it. */
export interface WeekChangeBody {
  planId: string;
  kind: WeekChangeKind;
  /** The plan's place in the sequence it's about. */
  position: number;
  /** A swap's other place, or Keep both's place in the other plan. */
  other?: number | null;
  otherPlanId?: string | null;
  /** A move: from one of the plan's days to a day it doesn't train. */
  from?: string | null;
  to?: string | null;
}

/** A fix as the server keeps it: just for the week it was made in. */
export interface WeekChange extends WeekChangeBody {
  id: string;
  /** The first day of its week. */
  week: string;
}

/** This week's moves and swaps for one plan, as `projectDays` takes them. */
export interface PlanWeekShape {
  moves: readonly { from: string; to: string }[];
  /** A place's partner: the workout there is the partner's. */
  swaps: Readonly<Record<number, number>>;
}

export type ClashKind = "before" | "same" | "legs2" | "key2" | "legsSame";

/** "Heavy legs", "Key run": a workout's tag on the plan's sheet. */
export const LOAD_WORDS: Record<Load, string> = { legs: "Heavy legs", key: "Key run", easy: "Easy", none: "Not heavy" };

/** The clash in a few words, on its line in Up next and over Fix. */
export const CLASH_SHORT: Record<ClashKind, string> = {
  before: "Heavy legs the day before a key run",
  same: "Heavy legs and a key run on one day",
  legs2: "Legs two days running",
  key2: "Key runs two days running",
  legsSame: "Two legs workouts on one day",
};

/** Why it matters, in Fix's tip. */
export const CLASH_WHY: Record<ClashKind, string> = {
  before: "Squats, hinges and lunges leave the legs tired for a day or two, so the run feels harder and goes slower.",
  same: "Done together, the run and the lift both come out worse. With 6 hours or more between them it's better, a day apart best.",
  legs2: "Legs worked hard need about 48 hours. Two plans can each be fine alone and still stack up.",
  key2: "Two hard runs back to back: the second one suffers, and so does recovery.",
  legsSame: "Two plans' legs work on one day is a lot for one session's worth of recovery.",
};

/** What a workout is, after its name in Fix's week: nothing for neither. */
export const ITEM_WORDS: Record<Load, string> = { legs: "heavy legs", key: "key run", easy: "easy", none: "" };

/** The research behind the clashes (docs/training.md → Plans side by side), behind Fix's tip. */
export const CLASH_RESEARCH = "Lifting and running together don't cost muscle or strength over weeks (Schumann 2022, 43 studies), but heavy "
  + "leg work makes running harder for 24–48 hours, less so as you get used to it (Doma 2019). Strength and hard running are best a day "
  + "apart; 6 hours is the least (Robineau 2016). On one day, lifting first helps leg strength (Eddens 2018). Coaches say the same: no "
  + "hard legs the day before a key run.";

/** "Mon". */
export const dayShort = (date: string): string => WEEKDAYS[weekdayOf(date)].slice(0, 3);
/** "Mon Tue Thu Fri", the days in week order. */
export const daysText = (days: readonly number[]): string => [...days].sort((a, b) => a - b).map((day) => WEEKDAYS[day % 7].slice(0, 3)).join(" ");

const inWeek = (change: { week?: string }, week: string) => (change.week ?? week) === week;

/** This week's moves and swaps for a plan (changes from another week don't count). */
export function weekShape(
  changes: readonly (WeekChangeBody & { week?: string })[],
  planId: string,
  today: string,
  numbers: TrainingNumbers = NUMBERS,
): PlanWeekShape {
  const week = weekStart(today, numbers);
  const mine = changes.filter((change) => change.planId === planId && inWeek(change, week));
  const moves = mine.flatMap((change) => (change.kind === "move" && change.from && change.to ? [{ from: change.from, to: change.to }] : []));
  const swaps: Record<number, number> = {};
  for (const change of mine) {
    if (change.kind !== "swap" || change.other == null) continue;
    swaps[change.position] = change.other;
    swaps[change.other] = change.position;
  }
  return { moves, swaps };
}

/** The next workout with this week's swap: at a swapped place, the partner's workout. */
export function swapNext(next: UpNext, plan: Pick<Plan, "workouts"> & EffortShape, shape: PlanWeekShape): UpNext {
  const partner = shape.swaps[next.position];
  if (partner == null) return next;
  return { ...next, ...workoutsFrom(plan.workouts, next.turns, shape.swaps)(next.position), ownPosition: partner, after: effortAt(plan, partner + plan.workouts.length) };
}

/**
 * Lighter legs (Fix): the squats, hinges and lunges a third fewer sets and 2 more reps in reserve, weights kept, as Not
 * 100% does to every exercise. Not again in a workout that's lighter already (`madeLighter`). Unchanged, the
 * same object comes back.
 */
export function legsNext(
  next: UpNext,
  plan: { id: string; minutes: number; loads?: Record<string, WorkoutLoad> },
  changes: readonly (WeekChangeBody & { week?: string })[],
  today: string,
  numbers: TrainingNumbers = NUMBERS,
): UpNext {
  const week = weekStart(today, numbers);
  const asked = changes.some((change) => change.planId === plan.id && change.kind === "lighter" && change.position === next.position && inWeek(change, week));
  if (!asked || madeLighter(next)) return next;
  const eased = new Set(next.life?.eased ?? []);
  const legs = (plan.loads?.[next.workout.id]?.legs ?? [])
    .filter((id) => !eased.has(id) && next.workout.exercises.some((item) => item.exerciseId === id));
  if (!legs.length) return next;
  // The week's sets made plain, as life does, then the legs ones fewer.
  const steps = next.stepWeeks ?? [];
  const exercises = next.workout.exercises.map((item) => {
    const sets = weekSets(item, false, next.week, steps, numbers);
    return { ...item, sets: legs.includes(item.exerciseId) ? Math.max(1, Math.round(sets * numbers.life.lighterSets)) : sets, grow: 0 };
  });
  return {
    ...next,
    workout: { ...next.workout, exercises, minutes: estimateMinutes(exercises, plan.minutes) },
    life: { lighter: null, busy: false, dropped: [], ...next.life, legs },
  };
}

// --- A workout's tag, in its editor ---------------------------------------------------------------------------------

/** The choices in a workout's editor: Gym heavy legs or not, Cardio a key run or easy, Hybrid any of the three. */
export function loadOptions(kind: string, info: Pick<WorkoutLoad, "load" | "read"> | null): { value: Load; label: string }[] {
  if (kind === "cardio") return [{ value: "key", label: LOAD_WORDS.key }, { value: "easy", label: LOAD_WORDS.easy }];
  if (kind !== "hybrid") return [{ value: "legs", label: LOAD_WORDS.legs }, { value: "none", label: LOAD_WORDS.none }];
  // Hybrid's third is neither: easy or none, whichever it is (or reads as), so picking it keeps what's read.
  const neither = info && (info.load === "easy" || info.load === "none") ? info.load : info?.read === "easy" ? "easy" : "none";
  return [{ value: "legs", label: LOAD_WORDS.legs }, { value: "key", label: LOAD_WORDS.key }, { value: neither, label: LOAD_WORDS.none }];
}

/** A cardio workout not saved yet, by its name: a key run by a word in it ("Long run", "Tempo"), else easy. */
export function nameLoad(name: string, numbers: TrainingNumbers = NUMBERS): Load {
  const words = new Set(name.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean));
  return numbers.sideBySide.keyWords.some((word) => words.has(word)) ? "key" : "easy";
}

/** "Read from the workout: 10 sets of squats, hinges and lunges." or "Set by you. Read from the workout, it would be easy." */
export function readLine(info: WorkoutLoad, picked: Load): string {
  if (picked !== info.read) return `Set by you. Read from the workout, it would be ${LOAD_WORDS[info.read].toLowerCase()}.`;
  const named = info.word ? `“${info.word}” in its name` : "";
  const sets = info.sets ?? 0;
  const why = info.read === "legs" ? `${sets} sets of squats, hinges and lunges`
    : info.read === "key" ? [named, info.repeats && info.metres ? `repeats of ${info.repeats} × ${info.metres >= 1000 ? `${info.metres / 1000} km` : `${info.metres} m`}` : "", info.longest ? "the plan's longest" : ""].filter(Boolean).join(", ") || "a key run"
    : info.read === "easy" ? named || "not long, and nothing hard in it"
    : sets > 0 ? `only ${sets} sets of squats, hinges and lunges` : "no squats, hinges or lunges";
  return `Read from the workout: ${why}.`;
}

/** What the tag means, under the choices: by the plan's kind, so it never changes length as you pick. */
export function loadCaption(kind: string, numbers: TrainingNumbers = NUMBERS): string {
  const legs = `Heavy legs is ${numbers.sideBySide.legsSets} or more sets of squats, hinges and lunges.`;
  const key = "A key run is a long run, intervals, tempo, hills or repeats.";
  if (kind === "cardio") return `${key} Heavy legs stay off the day before it and the day itself.`;
  if (kind === "hybrid") return `${legs} ${key} Each is kept a day away from the other plans' hard days.`;
  return `${legs} It's kept a day or two away from other plans' key runs and legs days.`;
}

// --- This week across the plans ------------------------------------------------------------------------------------

/** One running plan, as the week is worked out from it. */
export interface SidePlan {
  id: string;
  name: string;
  /** gym, hybrid, cardio or mobility. */
  kind: string;
  weekdays: readonly number[];
  workouts: readonly PlanWorkout[];
  /** Whose turn it is (lib/turns.ts); from the first of them without. */
  turns?: PlanTurns;
  loads: Readonly<Record<string, WorkoutLoad>>;
  /** Its next place in the sequence. */
  position: number;
  doneToday: boolean;
  /** Days life takes out (lib/life.ts `skipDay`), and a race's (lib/race.ts `raceSkip`). */
  skip?: (date: string, taken: readonly PlannedDay[], workout: PlanWorkout) => boolean | "out" | "race";
  /** Its workouts done (or waiting to send) lately. */
  done: readonly { date: string; workoutId: string; position: number | null }[];
}

/** A plan's workout on a day this week, done or coming. */
export interface SideItem {
  key: string;
  planId: string;
  date: string;
  /** Its place in the plan's sequence; null for an old workout saved without one. */
  position: number | null;
  workoutId: string;
  name: string;
  /** What counts next to other plans: lighter legs aren't heavy. */
  load: Load;
  light: boolean;
  /** Moved here from this day, just this week. */
  from: string | null;
  done: boolean;
}

/** Every plan's workouts this week: the ones done, then the coming ones with this week's fixes. */
export function weekItems(
  plans: readonly SidePlan[],
  changes: readonly (WeekChangeBody & { week?: string })[],
  today: string,
  numbers: TrainingNumbers = NUMBERS,
): SideItem[] {
  const monday = weekStart(today, numbers);
  const sunday = addDays(monday, 6);
  return plans.flatMap((plan) => {
    const lighter = new Set(changes.filter((change) => change.planId === plan.id && change.kind === "lighter" && inWeek(change, monday)).map((change) => change.position));
    const nameOf = (id: string) => plan.workouts.find((item) => item.id === id)?.name ?? "Workout";
    const item = (workoutId: string, date: string, position: number | null, done: boolean, from: string | null): SideItem => {
      const read = plan.loads[workoutId]?.load ?? "none";
      const light = read === "legs" && position != null && lighter.has(position);
      return { key: `${plan.id}:${position ?? `${date}:${workoutId}`}`, planId: plan.id, date, position, workoutId, name: nameOf(workoutId), load: light ? "none" : read, light, from, done };
    };
    const done = plan.done.filter((row) => row.date >= monday && row.date <= sunday && row.date <= today)
      .map((row) => item(row.workoutId, row.date, row.position, true, null));
    const coming = projectDays(plan, plan, today, plan.doneToday, 7, plan.skip, weekShape(changes, plan.id, today, numbers))
      .filter((day) => day.date <= sunday)
      .map((day) => item(day.workout.id, day.date, day.position, false, day.from ?? null));
    return [...done, ...coming];
  });
}

/** Two workouts of different plans that don't sit well: `a` first (or the legs one, on one day). */
export interface Clash {
  key: string;
  kind: ClashKind;
  a: SideItem;
  b: SideItem;
}

/** The rule two loads break, `gap` days apart (b after a); null when they're fine. */
function ruleOf(a: Load, b: Load, gap: number): ClashKind | null {
  if (gap === 1) {
    if (a === "legs" && b === "key") return "before";
    if (a === "legs" && b === "legs") return "legs2";
    if (a === "key" && b === "key") return "key2";
  } else if (gap === 0) {
    if (a === "legs" && b === "key") return "same";
    if (a === "legs" && b === "legs") return "legsSame";
  }
  return null;
}

/** On one day a pair is looked at once: the legs one first by a key run, else the plan with the lower id first. */
function once(a: { planId: string; load: Load }, b: { planId: string; load: Load }): boolean {
  if (a.load === "key" && b.load === "legs") return true;
  return !(a.load === "legs" && b.load === "key") && a.planId > b.planId;
}

/** Keep both said for this pair, this week. */
function kept(changes: readonly (WeekChangeBody & { week?: string })[], a: SideItem, b: SideItem, week: string): boolean {
  const pair = (one: SideItem, two: SideItem) => changes.some((change) => change.kind === "keep" && inWeek(change, week)
    && change.planId === one.planId && change.position === one.position && change.otherPlanId === two.planId && change.other === two.position);
  return a.position != null && b.position != null && (pair(a, b) || pair(b, a));
}

/**
 * The clashes this week (docs/training.md → Plans side by side): only between different plans, from today on and not
 * both done, without the ones kept. Heavy legs the day before a key run, or on its day; legs two days running, or two
 * on one day; key runs two days running.
 */
export function clashesOf(
  items: readonly SideItem[],
  changes: readonly (WeekChangeBody & { week?: string })[],
  today: string,
  numbers: TrainingNumbers = NUMBERS,
): Clash[] {
  const rules = numbers.sideBySide.rules;
  const week = weekStart(today, numbers);
  const out: Clash[] = [];
  for (const a of items) {
    for (const b of items) {
      if (a.planId === b.planId) continue;
      const gap = diffDays(b.date, a.date);
      if (gap === 0 && once(a, b)) continue;
      const kind = ruleOf(a.load, b.load, gap);
      if (!kind || !rules.includes(kind) || b.date < today || (a.done && b.done) || kept(changes, a, b, week)) continue;
      out.push({ key: `${a.key}>${b.key}`, kind, a, b });
    }
  }
  const order = (kind: ClashKind) => rules.indexOf(kind);
  return out.sort((x, y) => (x.a.date < y.a.date ? -1 : x.a.date > y.a.date ? 1 : 0) || (x.b.date < y.b.date ? -1 : x.b.date > y.b.date ? 1 : 0) || order(x.kind) - order(y.kind));
}

/** "Tue Lower A → Wed Long run", or "Sat: Lower B and Long run". */
export function pairLine(clash: Pick<Clash, "a" | "b">): string {
  const { a, b } = clash;
  return a.date === b.date ? `${dayShort(a.date)}: ${a.name} and ${b.name}` : `${dayShort(a.date)} ${a.name} → ${dayShort(b.date)} ${b.name}`;
}

/** Days from today with heavy legs in one plan and an easy run in another: not a clash, a tip on the order. */
export function sameDayTips(items: readonly SideItem[], today: string): string[] {
  const days = [...new Set(items.filter((item) => item.date >= today).map((item) => item.date))].sort();
  return days.filter((date) => {
    const here = items.filter((item) => item.date === date && !item.done);
    return here.some((legs) => legs.load === "legs" && here.some((run) => run.load === "easy" && run.planId !== legs.planId));
  });
}

/** "Tue and Thu: lift first, then run, or 6 hours apart." */
export function tipLine(days: readonly string[], numbers: TrainingNumbers = NUMBERS): string {
  return days.length ? `${listed(days.map(dayShort))}: lift first, then run, or ${numbers.sideBySide.apartHours} hours apart.` : "";
}

// --- Fix -----------------------------------------------------------------------------------------------------------

/** The changes a new one replaces (server `SideBySide.Replaces`): the same move, a swap touching a place, the same lighter or keep. */
export function replaces(change: WeekChangeBody, row: WeekChangeBody): boolean {
  if (row.planId !== change.planId || row.kind !== change.kind) return false;
  switch (change.kind) {
    case "move": return row.position === change.position || row.from === change.from;
    case "swap": return row.position === change.position || row.other === change.position || row.position === change.other || row.other === change.other;
    case "keep": return row.position === change.position && row.otherPlanId === change.otherPlanId && row.other === change.other;
    default: return row.position === change.position;
  }
}

/** The week's changes with a new one: those it replaces go. */
export function withChange<T extends WeekChangeBody>(changes: readonly T[], change: T): T[] {
  return [...changes.filter((row) => !(row.planId === change.planId && replaces(change, row))), change];
}

/** One way to fix a clash: a title and a line on its radio, and the button's label. */
export interface FixOption {
  id: string;
  title: string;
  line: string;
  label: string;
  /** From the plan that gives way. */
  side: boolean;
  change: WeekChangeBody;
}

export interface FixContext {
  plans: readonly SidePlan[];
  changes: readonly (WeekChangeBody & { week?: string })[];
  today: string;
  /** The main plan's id. */
  main: string | null;
}

/** "a third fewer sets", from Not 100%'s share of the sets. */
function fewerWords(numbers: TrainingNumbers): string {
  const cut = 1 - numbers.life.lighterSets;
  if (Math.abs(cut - 1 / 3) < 0.05) return "a third fewer sets";
  if (Math.abs(cut - 1 / 2) < 0.05) return "half the sets";
  if (Math.abs(cut - 1 / 4) < 0.05) return "a quarter fewer sets";
  return `${Math.round(cut * 100)}% fewer sets`;
}

/** "the day before", "2 days after", "the same day": where `other` is from the day moved to. */
function apart(to: string, other: string): string {
  const gap = diffDays(to, other);
  if (gap === 0) return "the same day";
  if (Math.abs(gap) === 1) return `the day ${gap > 0 ? "before" : "after"}`;
  return `${Math.abs(gap)} days ${gap > 0 ? "before" : "after"}`;
}

/**
 * What Fix offers on a clash (docs/training.md → Plans side by side), each just for this week and only if it leaves
 * fewer clashes: the plan that gives way first, two of its changes (moving its workout to a free day between its
 * others, swapping it with another of its workouts this week, or lighter legs); then one from the main plan, the least
 * change to it first; then Keep both.
 */
export function fixOptions(clash: Clash, context: FixContext, numbers: TrainingNumbers = NUMBERS): FixOption[] {
  const { plans, changes, today, main } = context;
  const monday = weekStart(today, numbers);
  const sunday = addDays(monday, 6);
  const items = weekItems(plans, changes, today, numbers);
  const count = (list: readonly (WeekChangeBody & { week?: string })[]) => clashesOf(weekItems(plans, list, today, numbers), list, today, numbers).length;
  const before = count(changes);
  const helps = (change: WeekChangeBody) => count(withChange(changes, change)) < before;
  const out: FixOption[] = [];
  const order = [clash.a, clash.b].sort((x, y) => Number(y.planId !== main) - Number(x.planId !== main));
  for (const item of order) {
    const plan = plans.find((each) => each.id === item.planId);
    if (!plan || item.done || item.position == null || item.date < today) continue;
    const side = item.planId !== main;
    const other = item === clash.a ? clash.b : clash.a;
    const mine: Record<"move" | "swap" | "light", FixOption | null> = { move: null, swap: null, light: null };
    const position = item.position;

    // Move: to a day this week the plan doesn't train, between its workouts either side, nearest first (later on a tie).
    const theirs = items.filter((each) => each.planId === plan.id && each.key !== item.key).map((each) => each.date);
    const after = theirs.filter((date) => date < item.date).sort().at(-1) ?? null;
    const until = theirs.filter((date) => date > item.date).sort()[0] ?? null;
    const origin = item.from ?? item.date;
    if (origin >= today) {
      for (const step of [1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) {
        const to = addDays(item.date, step);
        if (to < today || to < monday || to > sunday || (after && to <= after) || (until && to >= until) || to === origin) continue;
        if (plan.weekdays.includes(weekdayOf(to))) continue;
        const change: WeekChangeBody = { planId: plan.id, kind: "move", position, from: origin, to };
        if (!helps(change)) continue;
        const there = items.filter((each) => each.date === to && each.planId !== plan.id).map((each) => each.name);
        const day = dayShort(to);
        mine.move = {
          id: `move:${item.key}`, side, change, title: `${item.name} on ${day}`, label: `Move ${item.name} to ${day}`,
          line: `Just this week. ${there.length ? `${day} has ${listed(there)} too, which is fine` : `${day} is free`}, and ${other.name} is then ${apart(to, other.date)}.`,
        };
        break;
      }
    }

    // Swap: with another of the plan's workouts this week that isn't the same kind, if the plan keeps its legs days apart.
    const swaps = items.filter((each) => each.planId === plan.id && each.key !== item.key && !each.done && each.position != null && each.date >= today
      && each.load !== item.load && each.from == null && Math.abs(each.position - position) < Math.max(1, Math.min(new Set(plan.weekdays).size, plan.workouts.length)));
    for (const partner of swaps) {
      const change: WeekChangeBody = { planId: plan.id, kind: "swap", position, other: partner.position };
      const next = withChange(changes, change);
      const legs = weekItems([plan], next, today, numbers).filter((each) => each.load === "legs").map((each) => each.date).sort();
      if (legs.some((date, at) => at > 0 && diffDays(date, legs[at - 1]) <= 1) || !helps(change)) continue;
      mine.swap = {
        id: `swap:${item.key}`, side, change, title: `Swap ${item.name} and ${partner.name}`, label: `Swap ${item.name} and ${partner.name}`,
        line: `${partner.name} on ${dayShort(item.date)}, ${item.name} on ${dayShort(partner.date)}. Just this week; then the order carries on.`,
      };
      break;
    }

    // Lighter legs: the workout keeps its day.
    if (item.load === "legs" && (plan.loads[item.workoutId]?.legs?.length ?? 0) > 0) {
      const day = dayShort(item.date);
      mine.light = {
        id: `light:${item.key}`, side, change: { planId: plan.id, kind: "lighter", position }, title: `Lighter legs on ${day}`, label: `Lighter legs on ${day}`,
        line: `${item.name} keeps its day: ${fewerWords(numbers)} of squats, hinges and lunges and ${numbers.life.lighterRir} more reps in reserve, weights kept. Just this week.`,
      };
    }

    // The plan that gives way moves first; the main plan changes least first.
    const ranked = side ? [mine.move, mine.swap, mine.light] : [mine.light, mine.swap, mine.move];
    out.push(...ranked.filter((option): option is FixOption => !!option).slice(0, side ? numbers.sideBySide.sideOptions : numbers.sideBySide.mainOptions));
  }

  // Keep both: said by the plan that gives way, or the other when its workout is done already.
  const giver = order[0];
  const taker = giver === clash.a ? clash.b : clash.a;
  const [by, beside] = giver.done ? [taker, giver] : [giver, taker];
  if (!by.done && by.position != null && beside.position != null) {
    out.push({
      id: "keep", side: false, title: "Keep both", label: "Keep both", line: "Nothing changes, and this line goes for this week.",
      change: { planId: by.planId, kind: "keep", position: by.position, otherPlanId: beside.planId, other: beside.position },
    });
  }
  return out;
}

/** The plan that gives way on a clash: the one that isn't main (the first, when neither is). */
export function giverOf(clash: Pick<Clash, "a" | "b">, main: string | null): string {
  return clash.a.planId !== main ? clash.a.planId : clash.b.planId;
}

// --- The usual week: days that avoid clashes -------------------------------------------------------------------------

/** The workout on each of a plan's days, in weekday order (0 = Monday). */
export type PlanWeek = { day: number; workout: PlanWorkout }[];

/**
 * A plan's usual week: next week's, as its coming days on Train give it (`projectDays`), without this week's fixes, the
 * days life and races take out, and a swap still to come. Which workout comes on which day follows from what was done
 * and when, not from the places in the sequence: a day missed moves every workout after it to the next of the days.
 */
export function usualWeek(
  plan: SidePlan,
  changes: readonly (WeekChangeBody & { week?: string })[],
  today: string,
  numbers: TrainingNumbers = NUMBERS,
): PlanWeek {
  const nextWeek = addDays(weekStart(today, numbers), 7);
  // Eight days reach past this week, whatever it still has.
  const first = projectDays(plan, plan, today, plan.doneToday, 8, plan.skip, weekShape(changes, plan.id, today, numbers))
    .find((day) => day.date >= nextWeek) ?? { date: nextWeek, position: plan.position };
  // Whole rounds later, once the workouts a swap left in others' turns have come (lib/turns.ts `comingTurns`).
  const position = first.position + plan.workouts.length * (plan.turns?.order.length ?? 0);
  return projectDays(plan, { position, turns: plan.turns }, first.date, false, new Set(plan.weekdays).size)
    .map(({ date, workout }) => ({ day: weekdayOf(date), workout }))
    .sort((a, b) => a.day - b.day);
}

/**
 * Edit plan's workouts with one taken off: a saved one stays in the list as `gone`, since the plan's turns need to
 * know where it stood (lib/turns.ts `mergeOrder`), and one just `added` goes.
 */
export const takeOff = <T extends { id: string; added?: boolean; gone?: boolean }>(workouts: readonly T[], id: string): T[] =>
  workouts.flatMap((item) => (item.id !== id ? item : item.added ? [] : { ...item, gone: true }));

/**
 * Edit plan's workouts as it opens: the plan's in the turns' `order`, with the ones it dropped in earlier saves where
 * they stood, as `takeOff` leaves them.
 */
export const listInTurn = <T extends { id: string; gone?: boolean }>(workouts: readonly T[], order: readonly string[], dropped: (id: string) => T): T[] =>
  order.map((id) => workouts.find((item) => item.id === id) ?? { ...dropped(id), gone: true });

/**
 * A plan's workouts, in the order they take turns, with one `added` for a day it now trains on too: where the fewest
 * others change their day from the week they had, the latest such place. It comes on that day, unless none of its turns
 * does: the workout done last keeps the last turn of all.
 */
export function addInTurn<T extends { id: string }>(workouts: readonly T[], added: T, had: PlanWeek, weekOf: (workouts: T[]) => PlanWeek): T[] {
  const was = new Map(had.map((item) => [item.workout.id, item.day]));
  const placed = [...workouts, added].map((_, back) => {
    const at = workouts.length - back;
    return [...workouts.slice(0, at), added, ...workouts.slice(at)];
  });
  const moved = placed.map((list) => weekOf(list).filter((item) => item.workout.id !== added.id && was.get(item.workout.id) !== item.day).length);
  return placed[moved.indexOf(Math.min(...moved))];
}

/** A plan's usual week as the clash rules read it. */
export interface TemplatePlan {
  id: string;
  name: string;
  kind: string;
  /** In order, 0 = Monday. */
  days: number[];
  /** The loads of the workouts its days take, in the same order. */
  loads: Load[];
  names: string[];
}

export function templateOf(
  plan: SidePlan,
  changes: readonly (WeekChangeBody & { week?: string })[],
  today: string,
  numbers: TrainingNumbers = NUMBERS,
): TemplatePlan {
  const week = usualWeek(plan, changes, today, numbers);
  return {
    id: plan.id, name: plan.name, kind: plan.kind, days: week.map((item) => item.day),
    loads: week.map((item) => plan.loads[item.workout.id]?.load ?? "none"), names: week.map((item) => item.workout.name),
  };
}

/** A clash in the usual week: days from 0 (Monday), a Sunday's run into next Monday as 6 → 7. */
export interface TemplateClash {
  kind: ClashKind;
  a: { planId: string; day: number; name: string };
  b: { planId: string; day: number; name: string };
}

/** The clashes in a usual week, Sunday into Monday too. */
export function templateClashes(list: readonly TemplatePlan[], numbers: TrainingNumbers = NUMBERS): TemplateClash[] {
  const rules = numbers.sideBySide.rules;
  const items = list.flatMap((plan) => plan.days.map((day, at) => ({ planId: plan.id, day, load: plan.loads[at] ?? "none", name: plan.names[at] ?? "Workout" })));
  const wrapped = [...items, ...items.filter((item) => item.day === 0).map((item) => ({ ...item, day: 7 }))];
  const out: TemplateClash[] = [];
  for (const a of wrapped) {
    for (const b of wrapped) {
      if (a.planId === b.planId || a.day > 6) continue;
      const gap = b.day - a.day;
      if (gap === 0 && once(a, b)) continue;
      const kind = ruleOf(a.load, b.load, gap);
      if (kind && rules.includes(kind)) out.push({ kind, a: { planId: a.planId, day: a.day, name: a.name }, b: { planId: b.planId, day: b.day, name: b.name } });
    }
  }
  return out.sort((x, y) => x.a.day - y.a.day || x.b.day - y.b.day);
}

/** One plan's clashes with the others in the usual week. The others' with each other are left out: no days of its own change those. */
export function clashesWith(mine: TemplatePlan, others: readonly TemplatePlan[], numbers: TrainingNumbers = NUMBERS): TemplateClash[] {
  return templateClashes([mine, ...others], numbers).filter((clash) => clash.a.planId === mine.id || clash.b.planId === mine.id);
}

/** "Sun Long run → Mon Lower A", or "Sat: Lower B and Long run". */
export function templateLine(clash: TemplateClash): string {
  const day = (value: number) => WEEKDAYS[value % 7].slice(0, 3);
  return clash.a.day === clash.b.day ? `${day(clash.a.day)}: ${clash.a.name} and ${clash.b.name}` : `${day(clash.a.day)} ${clash.a.name} → ${day(clash.b.day)} ${clash.b.name}`;
}

/**
 * Days for a plan with no clash beside the others' usual weeks: as many days, the fewest workouts moved, then the
 * nearest. Empty when no days do it.
 */
export function daysWithout(
  weekdays: readonly number[],
  /** The plan's usual week if it went on with other days. */
  usual: (weekdays: number[]) => TemplatePlan,
  others: readonly TemplatePlan[],
  numbers: TrainingNumbers = NUMBERS,
): number[] {
  const was = [...new Set(weekdays)].sort((a, b) => a - b);
  if (!was.length) return [];
  const combos: number[][] = [];
  const pick = (from: number, chosen: number[]) => {
    if (chosen.length === was.length) return void combos.push(chosen);
    for (let day = from; day < 7; day++) pick(day + 1, [...chosen, day]);
  };
  pick(0, []);
  const moved = (days: readonly number[]) => days.filter((day, at) => day !== was[at]).length;
  const reach = (days: readonly number[]) => days.reduce((sum, day, at) => sum + Math.abs(day - was[at]), 0);
  return combos
    .sort((x, y) => moved(x) - moved(y) || reach(x) - reach(y))
    .find((days) => !clashesWith(usual(days), others, numbers).length) ?? [];
}

/** The week repeats: every plan's days take a whole number of rounds of its workouts, and nothing moved or swapped this week. */
export function weekly(plans: readonly Pick<SidePlan, "id" | "weekdays" | "workouts">[], changes: readonly (WeekChangeBody & { week?: string })[], today: string, numbers: TrainingNumbers = NUMBERS): boolean {
  const week = weekStart(today, numbers);
  return plans.every((plan) => plan.workouts.length > 0 && plan.weekdays.length % plan.workouts.length === 0)
    && !changes.some((change) => (change.kind === "move" || change.kind === "swap") && inWeek(change, week));
}
