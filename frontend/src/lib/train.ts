// Which cards the Train page shows (views/TrainView.vue), the week under Up next, and the workout Repeat starts again.
// Pure, so the rules are tested.
import { addDays, parse } from "./dates";
import { weekdayOf } from "./plan";
import type { TimedState } from "./timed";

export type LoadState = "idle" | "loading" | "ready" | "failed";

export interface TrainInput {
  /** A workout is going on this phone. */
  active: boolean;
  /** The plan's load state, and whether there is one. */
  planState: LoadState;
  hasPlan: boolean;
  /** Workout history's load state and how many rows it has, with finished ones still waiting to send. */
  historyState: LoadState;
  historyRows: number;
  waiting: number;
}

export interface TrainCards {
  /** "Workout in progress" with Resume, at the top. */
  inProgress: boolean;
  /** Quick start: a workout off the plan, empty, described or repeated. Not while one runs. */
  start: boolean;
  /** Make a plan, once the plan has loaded and there is none. */
  makePlan: boolean;
  /** History, once it has loaded (empty, it says what goes in it; failed, it says so), or with a workout waiting to send. */
  history: boolean;
}

/** Which cards show. Your training, Import and Explore always do; the order is the page's. */
export function trainCards(input: TrainInput): TrainCards {
  return {
    inProgress: input.active,
    start: !input.active,
    makePlan: input.planState === "ready" && !input.hasPlan,
    history: input.historyState === "ready" || input.historyState === "failed" || input.historyRows > 0 || input.waiting > 0,
  };
}

/** The Quick start card's title and caption: a workout off the plan, added to as you go. `repeat` names the workout Repeat starts again (null: unnamed), when there is one. */
export function startText(hasPlan: boolean, canDescribe: boolean, repeat?: RepeatSource | null): { title: string; caption: string } {
  const title = "Quick start";
  if (repeat) {
    const again = `repeat ${repeatName(repeat)}`;
    return { title, caption: canDescribe ? `Live, as you go: empty, describe it, or ${again}` : `Live, as you go: empty, or ${again}` };
  }
  if (hasPlan) return { title, caption: canDescribe ? "Live, off the plan: add exercises as you go, or describe it" : "Live, off the plan: add exercises as you go" };
  return { title, caption: canDescribe ? "Live: add exercises as you go, or describe it" : "Live: add exercises as you go and tick off each set" };
}

/** The row under Quick start, for a workout done already (Log a workout). */
export const DONE_ALREADY = { title: "Done already", caption: "Log a workout with its day and times" } as const;

/** An exercise as Repeat copies it: its sets' kinds, and whether it's joined to the one before or on the clock. */
export interface RepeatExercise {
  exerciseId: string;
  /** Missing when only the ids are known (a history row): the copy then gets as many sets as last time. */
  sets?: readonly { type: string }[];
  superset?: boolean;
  timed?: Pick<TimedState, "format" | "minutes" | "every"> | null;
}

/** A workout Repeat can start again: its name and its exercises in order, and the saved one's id to read the rest from. */
export interface RepeatSource {
  name: string | null;
  exercises: readonly RepeatExercise[];
  workoutId?: string;
}

/**
 * The last workout done (not skipped), by its day: one still waiting to send, whole, or a saved one, by its ids. Of the
 * same day, the waiting one. One without exercises can't be repeated.
 */
export function lastWorkout(
  pending: readonly { name: string | null; date: string; exercises: readonly RepeatExercise[]; skipped?: boolean }[],
  rows: readonly { id: string; name: string | null; date: string; status: string; exercises: readonly string[] }[],
): RepeatSource | null {
  const row = rows.find((item) => item.status === "done" && item.exercises.length);
  const draft = pending.filter((item) => !item.skipped && item.exercises.length).reduce<(typeof pending)[number] | null>((last, item) => (last && last.date > item.date ? last : item), null);
  if (draft && !(row && row.date > draft.date)) return { name: draft.name, exercises: draft.exercises };
  return row ? { name: row.name, workoutId: row.id, exercises: unique(row.exercises).map((exerciseId) => ({ exerciseId })) } : null;
}

/** "Lower B", or "your last workout" for one without a name. */
export function repeatName(source: RepeatSource): string {
  return source.name ?? "your last workout";
}

function unique(ids: readonly string[]): string[] {
  return [...new Set(ids)];
}

export type DiscState = "done" | "skipped" | "today" | "planned" | "rest" | "away";

export interface WeekDisc {
  date: string;
  /** "M" … "S". */
  letter: string;
  /** The day of the month. */
  number: number;
  state: DiscState;
  /** The plan workout that falls on it, today or later. */
  workout: string | null;
  /** What a screen reader says: "Thu 26 Nov, Upper A, today". */
  label: string;
  /** A race on it (lib/race.ts), not called off: its title. The disc is a flag. */
  race: string | null;
  /** A plan's heavy-legs workout is left out on it for a race: a short dash under the disc. */
  out: boolean;
}

const LETTERS = ["M", "T", "W", "T", "F", "S", "S"];
const DAY_FORMAT = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });

/**
 * This week, Monday to Sunday, for Up next: a day with a workout done is done, one with only a skip is skipped,
 * today is today, and a coming day with a plan workout on it (lib/plan.ts `projectDays`) is planned. A day the plans
 * wait (`waiting`, lib/life.ts `waitWords`: "away" or "resting") is away: a dash, not a miss. The rest are rest.
 * Race day (docs/training.md → Race day): a race's day is a flag (`races`: its title by date), and a day whose
 * heavy-legs workout is left out for it has a dash (`out`).
 */
export function weekDiscs(
  today: string,
  coming: readonly { date: string; workout: { name: string } }[],
  done: readonly string[],
  skipped: readonly string[],
  waiting: Readonly<Record<string, string>> = {},
  marks: { races?: Readonly<Record<string, string>>; out?: readonly string[] } = {},
): WeekDisc[] {
  const monday = addDays(today, -weekdayOf(today));
  return LETTERS.map((letter, index) => {
    const date = addDays(monday, index);
    const workout = date >= today ? coming.find((day) => day.date === date)?.workout.name ?? null : null;
    const state: DiscState = done.includes(date) ? "done"
      : skipped.includes(date) ? "skipped"
      : waiting[date] ? "away"
      : date === today ? "today"
      : workout ? "planned" : "rest";
    const said = state === "done" ? "trained"
      : state === "skipped" ? "skipped"
      : state === "away" ? (date === today ? `${waiting[date]}, today` : waiting[date])
      : state === "today" ? [workout, "today"].filter(Boolean).join(", ")
      : workout ?? (date > today ? "rest day" : "");
    const race = marks.races?.[date] ?? null;
    const out = !!marks.out?.includes(date);
    const words = [race ? (state === "done" ? `${race}, raced` : state === "today" ? `${race}, today` : race) : said, out ? "heavy legs left out" : ""].filter(Boolean).join(", ");
    const day = DAY_FORMAT.format(parse(date)).replace(",", "");
    return { date, letter, number: parse(date).getDate(), state, workout, label: words ? `${day}, ${words}` : day, race, out };
  });
}
