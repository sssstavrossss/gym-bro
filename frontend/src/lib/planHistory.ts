// A plan as a record over time (docs/training.md, Plan history): what the server keeps (versions, events, blocks and
// the workouts done from it), and the lines the plan sheet's History and Past plans show from it.
import { prioritiesSummary, samePriorities } from "./priorities";
import { dayMonth, diffDays, spanLabel } from "./dates";
import { blockTitle, historyWell, isPeriodKind } from "./blockReview";
import type { LifeHistoryRow } from "./life";
import type { RunWeekDone } from "./runWeeks";
import type { PlanShare } from "./share";
import { blockAt, goalLabel, planName, scratchKind, splitLabel, takenPlan, workoutChangeLines, workoutChanges, type PastDays, type PlanGoal, type PlanWorkout, type Split } from "./plan";

/** A version's whole plan, as saved (server `PlanContent`). */
export interface PlanContent {
  format: number;
  name: string | null;
  log: string;
  goal: PlanGoal;
  weekdays: number[];
  minutes: number;
  experience: string;
  equipment: string[];
  goEasy: string[];
  easeIn: boolean;
  split: Split;
  warmUp: boolean;
  coolDown: boolean;
  blockWeeks: number;
  lighterWeek: boolean;
  workouts: PlanWorkout[];
  /** What it grew first (lib/priorities.ts); absent is Balanced. */
  priorities?: string[];
  /** The blocks before its first (`Plan.blocksBefore`); absent is none. */
  blocksBefore?: number;
  /** The days a week before these (`Plan.pastDays`); absent is none. */
  pastDays?: PastDays[];
}

/** Why a version was saved: made, Edit plan or Your training, one workout edited, back after a break, or that undone. */
export type VersionReason = "started" | "answers" | "workout" | "return" | "undo";

export interface PlanVersion {
  number: number;
  fromDate: string;
  fromPosition: number;
  reason: VersionReason | string;
  /** The workout edited, for a `workout` version. */
  workoutId: string | null;
  /** Null when the server can't read it (a newer format). */
  content: PlanContent | null;
}

export interface PlanEvent {
  kind: "lighter" | "return" | "ended" | string;
  on: string;
  position: number | null;
  /** A return's answer (again, pickup); an end's reason (stopped, replaced). */
  detail: string | null;
}

export interface PlanBlock {
  block: number;
  from: string;
  to: string;
  done: number;
  skipped: number;
  /** Its review's verdict once the block is over (docs/training.md → Block review); a Cardio or Mobility plan's have none. */
  verdict?: string | null;
  /** Its review was opened. */
  seen?: boolean;
}

export interface PlanSession {
  id: string;
  date: string;
  name: string | null;
  status: "done" | "skipped" | string;
  planWorkoutId: string | null;
  position: number | null;
  version: number | null;
  block: number | null;
  week: number | null;
}

/** `GET /api/plans/{id}/history`. */
export interface PlanHistory {
  id: string;
  name: string | null;
  kind: string;
  split: Split;
  /** built, own, again (Use again) or library (Pick a plan). */
  source: string;
  status: "active" | "ended" | string;
  startDate: string;
  endedOn: string | null;
  endReason: "stopped" | "replaced" | string | null;
  versions: PlanVersion[];
  events: PlanEvent[];
  blocks: PlanBlock[];
  sessions: PlanSession[];
  /** A written Cardio plan's weeks as each was done (lib/runWeeks.ts). */
  weeks?: RunWeekDone[] | null;
}

/** A plan's name, as the server has it for the plan that replaced one. */
export interface PlanNameOf {
  name: string | null;
  split: Split;
}

/** `GET /api/plans/past`: an ended plan. */
export interface PastPlan {
  id: string;
  name: string | null;
  kind: string;
  split: Split;
  goal: PlanGoal;
  weekdays: number[];
  minutes: number;
  startDate: string;
  endedOn: string | null;
  endReason: "stopped" | "replaced" | string | null;
  done: number;
  skipped?: number;
  versions: number;
  replacedBy?: PlanNameOf | null;
  /** Its live share link (lib/share.ts): a past plan shares as it ended. */
  share?: PlanShare | null;
}

/** Each kind's disc on Train and in Past plans. */
export const KIND_ICONS: Record<string, string> = { gym: "dumbbell", hybrid: "bolt", cardio: "pulse", mobility: "stretch" };
export const kindIcon = (kind: string | undefined) => KIND_ICONS[kind ?? "gym"] ?? "dumbbell";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** "1 day", "4 days", "6 weeks": how long from one day to another, both counted. */
export function lengthLabel(from: string, to: string): string {
  const days = Math.max(0, diffDays(to, from));
  if (days < 7) return plural(days + 1, "day");
  return plural(Math.floor(days / 7), "week");
}

/** "3 Nov – 7 Dec", "3 – 19 Nov", or just "12 Dec" for one day. */
export function dateSpan(from: string, to: string): string {
  return from === to ? dayMonth(from) : spanLabel(from, to);
}

/** "Ended by you", "Replaced by Upper / Lower", "Replaced". */
export function endLine(reason: string | null, replacedBy?: PlanNameOf | null): string {
  if (reason === "replaced") return replacedBy ? `Replaced by ${planName(replacedBy)}` : "Replaced by a new plan";
  return "Ended by you";
}

/** "3 Nov – 7 Dec" for a past plan, or "3 Nov – today" while it's going. */
export function spanOf(start: string, end: string | null): string {
  return end ? dateSpan(start, end) : `${dayMonth(start)} – today`;
}

/** A past plan's row: "13 Oct – 2 Nov · 3 weeks · 8 done · 1 skipped". */
export function pastLine(plan: PastPlan, today: string): string {
  const end = plan.endedOn ?? today;
  const skipped = plan.skipped ?? 0;
  return [dateSpan(plan.startDate, end), lengthLabel(plan.startDate, end), `${plan.done} done`, ...(skipped ? [`${skipped} skipped`] : [])].join(" · ");
}

/** Under Past plans on Train: "Full body, My summer split and 2 more". */
export function pastNames(plans: readonly Pick<PastPlan, "name" | "split">[]): string {
  const names = plans.slice(0, 2).map(planName);
  const more = plans.length - names.length;
  return more > 0 ? `${names.join(", ")} and ${more} more` : names.join(" and ");
}

/** The three numbers at the top of History: how long, done and skipped, versions and blocks. */
export function historyStats(history: PlanHistory, today: string): { value: string; label: string }[] {
  const end = history.endedOn ?? today;
  const done = history.sessions.filter((row) => row.status === "done").length;
  const skipped = history.sessions.filter((row) => row.status === "skipped").length;
  const blocks = Math.max(1, history.blocks.length);
  return [
    { value: lengthLabel(history.startDate, end), label: history.endedOn ? dateSpan(history.startDate, history.endedOn) : `since ${dayMonth(history.startDate)}` },
    { value: `${done} done`, label: `${skipped} skipped` },
    // A Cardio or Mobility plan has no blocks (docs/training.md → Cardio and Mobility plans).
    { value: plural(history.versions.length, "version"), label: scratchKind(history.kind) ? "no blocks" : plural(blocks, "block") },
  ];
}

/** How a plan's history starts, by where it came from (server `PlanSources`). */
const STARTED: Record<string, string> = {
  again: "Started again",
  library: "Started from the library",
  shared: "Started from a shared plan",
  imported: "Started from an imported plan",
  workouts: "Started from your workouts",
};

const onOff = (label: string, on: boolean) => `${label} ${on ? "on" : "off"}`;
const dayCount = (days: number) => plural(days, "day");

/** What Edit plan or Your training changed between two versions: "45 → 60 min · 3 → 4 days · warm-up on". */
export function answerChanges(was: PlanContent, now: PlanContent): string[] {
  const lines: string[] = [];
  if (was.goal !== now.goal) lines.push(`${goalLabel(was.goal)} → ${goalLabel(now.goal)}`);
  if (was.split !== now.split) lines.push(`${splitLabel(was.split)} → ${splitLabel(now.split)}`);
  const days = (list: number[]) => [...list].sort((a, b) => a - b).join(",");
  if (was.weekdays.length !== now.weekdays.length) lines.push(`${dayCount(was.weekdays.length)} → ${dayCount(now.weekdays.length)}`);
  else if (days(was.weekdays) !== days(now.weekdays)) lines.push("Other days");
  if (was.minutes !== now.minutes) lines.push(`${was.minutes} → ${now.minutes} min`);
  if (was.experience !== now.experience) lines.push("Experience");
  const same = (a: readonly string[], b: readonly string[]) => [...a].sort().join() === [...b].sort().join();
  if (!same(was.equipment, now.equipment)) lines.push("Equipment");
  if (!same(was.goEasy, now.goEasy)) lines.push("Go easy on");
  if (was.warmUp !== now.warmUp) lines.push(onOff("warm-up", now.warmUp));
  if (was.coolDown !== now.coolDown) lines.push(onOff("cool-down", now.coolDown));
  if (was.easeIn !== now.easeIn) lines.push(onOff("ease in", now.easeIn));
  if (was.lighterWeek !== now.lighterWeek) lines.push(onOff("lighter week", now.lighterWeek));
  if (!samePriorities(was.priorities, now.priorities)) lines.push(`${prioritiesSummary(was.priorities)} → ${prioritiesSummary(now.priorities)}`);
  return lines;
}

/** One workout before and after: "+ Chin-up · − Pulldown", "~45 → ~50 min". */
function workoutLine(was: PlanWorkout | undefined, now: PlanWorkout, nameOf: (id: string) => string): string {
  if (!was) return "Added";
  const lines = workoutChangeLines(workoutChanges([was], [now])[0], nameOf).filter((line) => line !== "No change");
  if (was.name !== now.name) lines.unshift(`Was ${was.name}`);
  return lines.join(" · ") || "Its rest or reps";
}

/** One row of History, newest first. */
export interface HistoryRow {
  key: string;
  icon: string;
  /** "Now", or "3 Nov". */
  date: string;
  title: string;
  line: string;
  /** A block's summary under it. */
  well?: string;
  /** A block over with a verdict: its summary opens its review instead (lib/blockReview.ts → historyWell). */
  review?: { block: number; title: string; sub: string };
  /** The version this row saved, to See it. */
  version?: number;
  /** "12 workouts with it". */
  used?: string;
  now?: boolean;
  /** A life event's note (lib/life.ts `lifeHistory`). */
  note?: string | null;
}

/** Where the active plan is, for History's first row. */
export interface HistoryNow {
  block: number;
  week: number;
  blockWeeks: number;
  next: string;
  /** Instead of "Block 1 · week 2 of 6": "Week 3", for a plan without blocks. */
  title?: string;
}

const blockSummary = (block: PlanBlock, kind?: string | null) => `${blockTitle(block.block, kind)} · ${dateSpan(block.from, block.to)} · ${block.done} done, ${block.skipped} skipped`;
/** A block (a Cardio or Mobility plan's 6 weeks) summed up: its review to open once it has a verdict, else its summary. */
const summed = (block: PlanBlock, kind?: string | null): Pick<HistoryRow, "well" | "review"> =>
  block.verdict ? { review: { block: block.block, ...historyWell({ ...block, verdict: block.verdict }, kind) } } : { well: blockSummary(block, kind) };

/**
 * History's rows, newest first: where the plan is now, each version with what it changed, each block as it began
 * (with the one before it summed up), lighter weeks taken early, breaks, life events in its time (`life`), and the end.
 */
export function historyRows(
  history: PlanHistory,
  options: { now?: HistoryNow | null; nameOf: (id: string) => string; replacedBy?: PlanNameOf | null; life?: readonly LifeHistoryRow[] },
): HistoryRow[] {
  type Dated = HistoryRow & { on: string; rank: number; order: number };
  const rows: Dated[] = [];
  const { nameOf } = options;
  const versions = [...history.versions].sort((a, b) => a.number - b.number);
  const latest = versions.at(-1)?.number;
  const usedBy = (number: number) => {
    const count = history.sessions.filter((row) => row.version === number && row.status === "done").length;
    if (count) return plural(count, "workout") + " with it";
    return number === latest && history.status === "active" ? "No workouts with it yet" : "No workouts with it";
  };
  // A break's answer and the version it made are one row.
  const returnVersions = new Map(versions.filter((item) => item.reason === "return").map((item) => [item.fromDate, item]));
  const contentAt = (date: string) => [...versions].reverse().find((item) => item.fromDate <= date && item.content)?.content ?? versions.find((item) => item.content)?.content ?? null;

  // The lighter weeks taken early up to a place in a version's sequence. Starting again gives the workouts new ids.
  const lighterBy = (position: number, content: PlanContent) => history.events
    .filter((event) => event.kind === "lighter" && event.position != null && event.position <= position)
    .filter((event) => contentAt(event.on)?.workouts.some((item) => content.workouts.some((other) => other.id === item.id)))
    .map((event) => event.position!)
    .sort((a, b) => a - b);

  versions.forEach((version, index) => {
    const before = versions[index - 1]?.content;
    const content = version.content;
    const base = { key: `v${version.number}`, date: dayMonth(version.fromDate), on: version.fromDate, version: version.number, used: usedBy(version.number), order: version.number };
    if (index === 0 || version.reason === "started") {
      const title = STARTED[history.source] ?? "Started";
      const taken = takenPlan(history.source);
      rows.push({ ...base, icon: "play", title, line: content ? planLine(content, taken) : "", rank: 9 });
      return;
    }
    if (version.reason === "return" && history.events.some((event) => event.kind === "return" && event.on === version.fromDate)) return;
    if (version.reason === "workout" && content) {
      const workout = content.workouts.find((item) => item.id === version.workoutId);
      const was = before?.workouts.find((item) => item.id === version.workoutId);
      if (workout) {
        rows.push({ ...base, icon: "edit", title: `You changed ${workout.name}`, line: workoutLine(was, workout, nameOf), rank: 1 });
        return;
      }
    }
    const answers = before && content ? answerChanges(before, content) : [];
    const workouts = before && content ? workoutsLine(before.workouts, content.workouts) : "";
    const line = [...answers, ...(workouts ? [workouts] : [])].join(" · ");
    if (version.reason === "swaps") {
      const swapped = (content?.workouts ?? []).flatMap((workout) => workout.exercises.filter((item) => item.swappedFrom).map((item) => `${nameOf(item.swappedFrom!)} → ${nameOf(item.exerciseId)}`));
      rows.push({ ...base, icon: "swap", title: swapped.length ? "Accessories swapped" : "Swaps undone", line: swapped.join(" · ") || "Back to how it was", rank: 1 });
    } else if (version.reason === "return") rows.push({ ...base, icon: "undo", title: "Back after a break", line: line || "The block started again", rank: 1 });
    else if (version.reason === "undo") rows.push({ ...base, icon: "undo", title: "Change undone", line: line || "Back to how it was", rank: 1 });
    else if (version.reason === "try") rows.push({ ...base, icon: "edit", title: "Trying something for a lift", line: line || "Its workouts changed", rank: 1 });
    else if (version.reason === "tryBack") rows.push({ ...base, icon: "undo", title: "A try taken back", line: line || "Back to how it was", rank: 1 });
    else rows.push({ ...base, icon: "user", title: "You changed the plan", line: line || "Its workouts were made again", rank: 1 });
  });

  history.events.forEach((event, index) => {
    const base = { key: `e${index}`, date: dayMonth(event.on), on: event.on, order: index };
    const content = contentAt(event.on);
    if (event.kind === "lighter") {
      const at = event.position != null && content ? blockAt(event.position, { ...content, lighterPlaces: lighterBy(event.position, content) }) : null;
      rows.push({ ...base, icon: "feather", title: "Lighter week, taken early", line: at ? `In block ${at.block}, week ${at.week}: a new block after it` : "A new block after it", rank: 2 });
    } else if (event.kind === "return") {
      const version = event.detail === "again" ? returnVersions.get(event.on) : undefined;
      rows.push({
        ...base, icon: "undo", title: "Back after a break", rank: 2,
        line: event.detail === "again" ? "Started the block again, easing in" : "Picked up where you left off",
        ...(version ? { version: version.number, used: usedBy(version.number) } : {}),
      });
    } else if (event.kind === "weekAgain") {
      rows.push({ ...base, icon: "refresh", title: `Week ${event.detail} again`, line: "Its sessions start over", rank: 2 });
    } else if (event.kind === "weeksKept") {
      const of = weeksOf(content);
      rows.push({ ...base, icon: "refresh", title: "Keep it up", line: of ? `Week ${of} goes on repeating` : "The last week goes on repeating", rank: 2 });
    } else if (event.kind === "ended") {
      const last = history.blocks.at(-1);
      rows.push({ ...base, icon: "flag", title: endLine(event.detail, options.replacedBy), line: "", ...(last ? summed(last, history.kind) : {}), rank: 0 });
    }
  });

  // A plan that follows its weeks (docs/training.md → The plan library → Weeks): each week as it was done.
  (history.weeks ?? []).forEach((week, index) => {
    const of = weeksOf(contentAt(week.on));
    const line = `${plural(week.sessions, "session")}${week.hard ? ` · ${week.hard} felt hard` : ""}`;
    const last = week.week === of && !week.again;
    rows.push({ key: `w${index}`, icon: last ? "flag" : "check", date: dayMonth(week.on), on: week.on, title: last ? `All ${of} weeks done` : `Week ${week.week} done${week.again ? " again" : ""}`, line, rank: 3, order: index });
  });

  // Life events (docs/training.md → Life events): Away, Not 100%, Busy in the plan's time, each with its note.
  (options.life ?? []).forEach((event, index) => {
    rows.push({ key: event.key, icon: event.icon, date: dayMonth(event.on), on: event.on, title: event.title, line: event.line, note: event.note, rank: 4, order: index });
  });

  // A block began (a Cardio or Mobility plan's next 6 weeks): the one before it summed up. The first began with the plan.
  const period = isPeriodKind(history.kind);
  history.blocks.forEach((block, index) => {
    const before = history.blocks[index - 1];
    if (!before) return;
    const line = period ? (history.kind === "mobility" ? "Same days" : "Same days and workouts") : "";
    rows.push({ key: `b${block.block}`, icon: "layers", date: dayMonth(block.from), on: block.from, title: `${blockTitle(block.block, history.kind)} began`, line, ...summed(before, history.kind), rank: 3, order: block.block });
  });

  rows.sort((a, b) => (a.on !== b.on ? (a.on < b.on ? 1 : -1) : a.rank !== b.rank ? a.rank - b.rank : b.order - a.order));
  const out: HistoryRow[] = rows.map(({ on: _on, rank: _rank, order: _order, ...row }) => row);
  const now = options.now;
  if (now && history.status === "active") {
    // The block just over, before the next one has a workout: its review sits under Now until then.
    const last = history.blocks.at(-1);
    // A Cardio or Mobility plan's 6 weeks are last until the next begin by the calendar, so a verdict means it's over.
    const over = last?.verdict && (period || (!now.title && now.block > last.block)) ? { review: summed(last, history.kind).review } : {};
    out.unshift({ key: "now", icon: "flag", date: "Now", title: now.title ?? `Block ${now.block} · week ${now.week} of ${now.blockWeeks}`, line: `${now.next} next`, now: true, ...over });
  }
  return out;
}

/** How many weeks a version's workouts follow (0: none). */
const weeksOf = (content: PlanContent | null) => Math.max(0, ...(content?.workouts ?? []).map((item) => item.weeks?.length ?? 0));

/** "Upper A and Lower B made again", when Edit plan remade them. */
function workoutsLine(was: readonly PlanWorkout[], now: readonly PlanWorkout[]): string {
  const changed = now.filter((item) => {
    const old = was.find((workout) => workout.id === item.id);
    return !old || JSON.stringify(old.exercises) !== JSON.stringify(item.exercises) || old.name !== item.name;
  });
  if (!changed.length && was.length === now.length) return "";
  if (changed.length === now.length) return "workouts made again";
  return `${changed.map((item) => item.name).join(", ")} changed`;
}

/** "Muscle · Upper / Lower · 4 days · 45 min", as a version had it; a plan from the library has no split to show. */
function planLine(content: PlanContent, library = false): string {
  const days = content.weekdays.length;
  const split = content.split === "hyrox" || library ? [] : [splitLabel(content.split)];
  return [goalLabel(content.goal), ...split, dayCount(days), `${content.minutes} min`].join(" · ");
}
