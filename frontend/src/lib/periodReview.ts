// A Cardio or Mobility plan's review of 6 weeks (docs/training.md → Block review, F3): what the server judged, worded
// for the review sheet. The server holds the rules (Training/PeriodReview.cs); this only says them.
import { blockTitle, paceSpan, periodWeeks, type BlockReview, type ReviewBody, type ReviewTip, type ReviewTone, type ReviewVerdict } from "./blockReview";
import { paceUnit } from "./cardio";
import { addDays, dayMonth, spanLabel } from "./dates";
import { muscleLabel } from "./exercises";
import { NUMBERS } from "./trainingNumbers";
import { shortDay } from "./workout";

/** A plan workout over the 6 weeks: done of planned, Hard days, how it felt, and with distance and time its pace then and now. */
export interface PeriodWorkout {
  id: string;
  name: string;
  done: number;
  planned: number;
  hard: number;
  effortFrom: number | null;
  effortTo: number | null;
  /** The exercise that went furthest, for its pace unit; null when nothing had a distance and a time. */
  exerciseId: string | null;
  fromMetres: number | null;
  fromPace: number | null;
  toMetres: number | null;
  toPace: number | null;
  change: number | null;
  tone: ReviewTone | string;
  /** Why it went up: faster, further, easier. */
  reason: "faster" | "further" | "easier" | string | null;
}

/** GET /api/plans/{id}/blocks/{n}/review for a Cardio or Mobility plan: `block` is the period, weeks 1–6 for 1. */
export interface PeriodReview {
  planId: string;
  name: string | null;
  kind: "cardio" | "mobility" | string;
  log: "sets" | "session" | string;
  block: number;
  from: string;
  to: string;
  weeks: number;
  verdict: ReviewVerdict | string;
  done: number;
  planned: number;
  skipped: number;
  /** Minutes a week on average, start to end, and the plan's from its workouts' usual times. */
  minutes: number;
  planMinutes: number;
  effortFrom: number | null;
  effortTo: number | null;
  judged: number;
  up: number;
  held: number;
  down: number;
  workouts: PeriodWorkout[];
  weekMinutes: { week: number; minutes: number; done: number }[];
  /** A Mobility plan's areas: each main muscle its holds work, and in how many of the sessions done. */
  areas: { muscle: string; sessions: number }[];
  body: ReviewBody;
  next: { block: number; starts: string | null } | null;
  tip: ReviewTip | null;
  answer: number | null;
}

export type AnyReview = BlockReview | PeriodReview;
export const isPeriod = (review: AnyReview): review is PeriodReview => review.kind === "cardio" || review.kind === "mobility";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const pct = (share: number) => `${Math.round(share * 1000) / 10}%`;
const share = (value: number) => (value === 0.5 ? "half" : pct(value));
/** "a, b and c". */
const listed = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const unitOf = (review: Pick<PeriodReview, "kind">) => (review.kind === "mobility" ? "session" : "workout");

/** The weeks compared, first and last, half the weeks at most: "1–2" and "5–6". */
export function periodWindows(review: Pick<PeriodReview, "weeks">): { first: string; last: string } | null {
  const window = Math.min(NUMBERS.review.windowWeeks, Math.floor(review.weeks / 2));
  if (window <= 0) return null;
  const span = (from: number, to: number) => (from >= to ? `${to}` : `${from}–${to}`);
  return { first: span(1, window), last: span(review.weeks - window + 1, review.weeks) };
}
const windowsText = (review: Pick<PeriodReview, "weeks">) => {
  const windows = periodWindows(review);
  return windows ? `weeks ${windows.first} → ${windows.last}` : "";
};

/** How a workout felt, from the 1/5/10 answers averaged: Easy, Steady or Hard. */
export function feltWord(effort: number | null): string {
  if (effort == null) return "";
  return effort <= 3 ? "Easy" : effort <= 7 ? "Steady" : "Hard";
}
const easier = (from: number | null, to: number | null) => from != null && to != null && from - to >= NUMBERS.review.easierBy;

/** The sheet's title and subline: "Weeks 1–6" over "Running · 2 Nov – 13 Dec". */
export const periodTitle = (review: Pick<PeriodReview, "block" | "kind">) => blockTitle(review.block, review.kind);
export const periodSub = (planName: string, review: Pick<PeriodReview, "from" | "to">) =>
  `${planName} · ${review.from === review.to ? dayMonth(review.from) : spanLabel(review.from, review.to)}`;

/** The rule behind the verdict, for its ⓘ. */
export function periodRule(review: Pick<PeriodReview, "kind" | "judged">): string {
  const r = NUMBERS.review;
  const done = `${review.kind === "mobility" ? "Sessions" : "Workouts"} done against the plan's over the ${r.periodWeeks} weeks: ${pct(r.keptUp)} or more is kept it up, ${share(r.minDone)} or more on and off, under ${share(r.minDone)} mostly missed.`;
  if (review.kind === "mobility") return done;
  if (review.judged === 0) return `${done} With distance and time logged, it compares pace instead.`;
  return `Each workout's pace in the first two weeks against the last two: ${pct(r.up)} faster or more is up, ${pct(r.down)} slower down. `
    + `${pct(r.further)} further at about the same pace is up too, and so is the same pace felt a level easier. `
    + `It worked when half or more moved on and at most ${r.maxDown === 1 ? "one" : r.maxDown} slowed. Under ${share(r.minDone)} the workouts done is too little to tell.`;
}

/** A workout's line in the reason: "Easy run got 4% faster", "Long run went 3.2 km further", "Intervals held". */
function workoutPhrase(item: PeriodWorkout): string {
  const by = item.change != null ? Math.abs(Math.round(item.change * 100)) : 0;
  if (item.tone === "down") return `${item.name} slowed ${by}%`;
  if (item.tone === "held") return `${item.name} held`;
  if (item.reason === "further" && item.fromMetres != null && item.toMetres != null) return `${item.name} went ${km(item.toMetres - item.fromMetres)} further`;
  if (item.reason === "easier") return `${item.name} felt easier at the same pace`;
  return `${item.name} got ${by}% faster`;
}
const km = (metres: number) => `${(Math.round(metres / 100) / 10).toLocaleString("en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`;

/** The verdict's reason, under it. */
export function periodReason(review: PeriodReview): string {
  const unit = unitOf(review);
  const doneOf = `${review.done} of ${plural(review.planned, unit)}`;
  if (review.verdict === "little") {
    return `${doneOf} ${review.done === 1 ? "was" : "were"} done. Six weeks need at least ${share(NUMBERS.review.minDone)} to say whether they moved on.`;
  }
  if (review.judged > 0) {
    const judged = review.workouts.filter((item) => item.tone !== "few");
    const phrases = listed(judged.map(workoutPhrase));
    if (review.verdict === "worked") {
      const head = review.up === review.judged && review.judged > 1 ? `All ${review.judged} moved on` : `${review.up} of ${review.judged} moved on`;
      return `${head}: ${phrases}.`;
    }
    return `${phrases}.`;
  }
  // How much was done: the usual week, and how it felt by the end.
  const counts = review.weekMinutes.map((week) => week.done);
  const usual = mode(counts);
  const days = review.planned > 0 && review.weeks > 0 ? Math.round(review.planned / review.weeks) : 0;
  const tail = easier(review.effortFrom, review.effortTo) ? ", and the same minutes felt easier by the end"
    : review.verdict === "kept" && usual === days ? `, most weeks all ${days}`
    : review.verdict !== "kept" && usual != null && days > 0 ? `. Most weeks had ${usual} of the ${days}` : "";
  return `${doneOf} done${tail}.`;
}
function mode(values: number[]): number | null {
  if (!values.length) return null;
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
}

/** The three tiles: done, minutes a week against the plan's, how it felt. */
export function periodTiles(review: PeriodReview): { key: string; value: string; label: string }[] {
  const windows = periodWindows(review);
  const better = easier(review.effortFrom, review.effortTo);
  const felt = better ? "Easier" : feltWord(review.effortTo ?? review.effortFrom) || "–";
  return [
    { key: "done", value: `${review.done} of ${review.planned}`, label: `${unitOf(review)}s done` },
    { key: "minutes", value: `${review.minutes} min`, label: `a week, plan ${review.planMinutes}` },
    { key: "felt", value: felt, label: better && windows ? `how it felt by weeks ${windows.last}` : "how it felt" },
  ];
}

/** Every workout logged a distance in km units: they're runs (or walks), so the section says Runs. */
const allRuns = (review: PeriodReview) =>
  review.workouts.some((item) => item.exerciseId) && review.workouts.every((item) => !item.exerciseId || paceUnit(item.exerciseId) === "km");

/** Cardio's workouts section: runs with their pace or distance then and now, or each workout done and how it felt. */
export function workoutSection(review: PeriodReview): { title: string; hint: string; rows: { id: string; name: string; span: string; tag: string; tone: string }[] } | null {
  if (review.kind !== "cardio" || !review.workouts.length) return null;
  const windows = windowsText(review);
  if (review.workouts.some((item) => item.exerciseId)) {
    return {
      title: allRuns(review) ? "Runs" : "Workouts",
      hint: windows,
      rows: review.workouts.map((item) => ({ id: item.id, name: item.name, ...paceRow(item) })),
    };
  }
  return {
    title: "Workouts",
    hint: windows ? `done · how it felt, ${windows}` : "done · how it felt",
    rows: review.workouts.map((item) => {
      const a = feltWord(item.effortFrom);
      const b = feltWord(item.effortTo);
      return { id: item.id, name: item.name, span: a && b && a !== b ? `${a} → ${b}` : b || a, tag: `${item.done} of ${item.planned}`, tone: "held" };
    }),
  };
}

/** A run's row: "6:12 → 5:58 /km" and "4% faster", "8.0 → 11.2 km" and "further", or "1 day only". */
export function paceRow(item: PeriodWorkout): { span: string; tag: string; tone: string } {
  if (item.tone === "few" || item.fromPace == null || item.toPace == null) {
    return { span: "", tag: item.done <= 1 ? "1 day only" : "too few", tone: "few" };
  }
  const pace = paceSpan(item.fromPace, item.toPace, item.exerciseId);
  if (item.tone === "up" && item.reason === "further" && item.fromMetres != null && item.toMetres != null) {
    return { span: `${km(item.fromMetres).replace(" km", "")} → ${km(item.toMetres)}`, tag: "further", tone: "up" };
  }
  if (item.tone === "up" && item.reason === "easier") return { span: pace, tag: "easier", tone: "up" };
  const by = Math.abs(Math.round((item.change ?? 0) * 100));
  return { span: pace, tag: item.tone === "held" ? "held" : `${by}% ${item.tone === "down" ? "slower" : "faster"}`, tone: item.tone };
}

/** A bar row: its label, value, share of the scale, and whether it reached the plan. */
export interface PeriodBar { key: string; label: string; value: string; pct: number; hit: boolean; low: boolean }

/** Minutes each week on a bar, with the plan's minutes as a line. */
export function minuteBars(review: PeriodReview): { bars: PeriodBar[]; aim: number } {
  const scale = Math.max(review.planMinutes * 1.2, ...review.weekMinutes.map((week) => week.minutes), 1);
  const first = (review.block - 1) * NUMBERS.review.periodWeeks;
  return {
    aim: review.planMinutes / scale,
    bars: review.weekMinutes.map((week) => ({
      key: String(week.week),
      label: `Week ${first + week.week}`,
      value: `${week.minutes} min`,
      pct: week.minutes / scale,
      hit: week.minutes >= review.planMinutes,
      low: week.minutes < review.planMinutes,
    })),
  };
}

/** A Mobility plan's areas: each in how many of the sessions done, a rare one marked. */
export function areaBars(review: PeriodReview): PeriodBar[] {
  const scale = Math.max(1, review.done);
  return review.areas.map((area) => {
    const low = area.sessions < review.done * NUMBERS.review.rareShare;
    return { key: area.muscle, label: muscleLabel(area.muscle), value: `${area.sessions} of ${review.done}`, pct: area.sessions / scale, hit: !low, low };
  });
}

/** What the next 6 weeks do: the same days, and when the next review comes. */
export function periodNext(review: Pick<PeriodReview, "next" | "kind">): string {
  const next = review.next;
  if (!next) return "The plan ended with these weeks.";
  const what = review.kind === "mobility" ? "the same days" : "the same days and workouts";
  const ends = next.starts ? addDays(next.starts, 7 * NUMBERS.review.periodWeeks - 1) : null;
  return `Weeks ${periodWeeks(next.block)} carry on with ${what}.${ends ? ` The next review comes after ${shortDay(ends)}.` : ""}`;
}

/** The one tip, worded, and whether Edit plan goes with it. */
export function periodTip(review: Pick<PeriodReview, "tip" | "kind" | "weeks">): { line: string; edit: boolean } | null {
  const tip = review.tip;
  if (!tip) return null;
  const value = tip.value ?? 0;
  const count = tip.count ?? 0;
  const workout = tip.workout ?? "it";
  const windows = periodWindows(review);
  switch (tip.kind) {
    case "fewerDays":
      return { line: `About ${value} of your ${count} days a week happened. A ${value}-day plan would fit those weeks.`, edit: true };
    case "shorter":
      return { line: `Shorter might stick: ${value} minutes a ${unitOf(review)} instead of ${count}.`, edit: true };
    case "hardSlowed":
      return { line: `${workout} slowed and felt Hard on ${count} of ${value} days. Easing off for a few weeks usually brings it back.`, edit: false };
    case "rareArea": {
      const area = tip.muscle ? muscleLabel(tip.muscle) : "An area";
      return { line: `${area} came up in ${count} of ${value} sessions. A hold for ${area.toLowerCase()} in ${workout} would even it out.`, edit: true };
    }
    case "moreTime":
      return { line: `Every workout felt Easy or Steady${windows ? ` in weeks ${windows.last}` : ""}. ${value} more minutes on ${workout} would move it on.`, edit: true };
    case "logDistance":
      return { line: "Log distance and time, and the next review can say whether you got faster.", edit: true };
    default:
      return null;
  }
}
