// How each lift and muscle is doing, for the server (docs/training.md → The app's rules on the server): the reads
// Progress and an exercise's page show (lib/plateau.ts), what's being tried for a lift and what else could be
// (lib/liftTries.ts), and the sets a week per muscle of Progress's Last 8 weeks card (lib/behind.ts).
import type { LiftTry, LiftTryKind, TrainingNumbersResponse } from "../api";
import { aimExperience, behindOf, behindWeeks, growingFirst, pickLine, setsText } from "../lib/behind";
import { dayMonth, diffDays } from "../lib/dates";
import { awaySpans, type LifeEntry } from "../lib/life";
import { BY_HAND, OVER_ASKS, changeText, overTitle, sentence, tryingDetail, tryingText } from "../lib/liftTries";
import type { Plan } from "../lib/plan";
import { changeSince, flagged, readLifts, readText, rowText, type Kind } from "../lib/plateau";
import { volumeAim } from "../lib/priorities";
import { NUMBERS } from "../lib/trainingNumbers";

export interface StrengthFacts {
  /** The training numbers over everything, as `GET /api/workouts/numbers?range=all` gives them. */
  numbers: TrainingNumbersResponse;
  /** What's used of every running plan, and what's been answered about the lifts, as `GET /api/plan` gives them. */
  plans: readonly Pick<Plan, "kind" | "split" | "experience" | "priorities">[];
  tries: readonly LiftTry[];
  events: readonly LifeEntry[];
  /** Your training's own priorities. */
  priorities: readonly string[];
}

export interface LiftStrength {
  id: string;
  /** Its read, or `away` for one not done in so long that there's nothing to say about it. */
  kind: Kind | "away";
  /** The read in the app's words; null when there's nothing to say yet. */
  says: string | null;
  since: string | null;
  workouts: number | null;
  /** What's being tried in the plan, or has had its weeks and waits for an answer. */
  trying: string | null;
  /** The lift's change since that began, once it waits for an answer. */
  result: string | null;
  /** What else there is to try, for a stuck lift with no answer waiting. The server drops what its plan has no room for. */
  couldTry: { kind: LiftTryKind; text: string }[];
}

export interface WeeklySets {
  /** The weeks of training it's over; with too few, there are no muscles yet. */
  weeks: number;
  aim: { low: number; high: number };
  muscles: { name: string; sets: number; leftBehind: boolean; growingFirst: boolean }[];
  /** The muscle to grow first, and why. */
  says: string | null;
}

export interface Strength { lifts: LiftStrength[]; sets: WeeklySets }

function liftsOf({ numbers, tries }: StrengthFacts): LiftStrength[] {
  const quiet = new Map(tries.filter((item) => item.state === "quiet").map((item) => [item.exerciseId, item.quietUntil]));
  const reads = readLifts(numbers, NUMBERS, new Set(quiet.keys()));
  const { breakDays } = NUMBERS.card.strength.fit;
  return numbers.lifts.map(({ exerciseId: id, points }) => {
    const read = reads[id];
    const kind = read?.kind ?? "few";
    const tried = tries.find((item) => item.exerciseId === id && item.state !== "quiet");
    const over = tried?.state === "over";
    const until = kind === "quiet" && quiet.get(id);
    return {
      id,
      kind: kind === "few" && diffDays(numbers.to, points.at(-1)!.date) > breakDays ? "away" : kind,
      says: until ? `Left alone until ${dayMonth(until)}` : readText(read) || rowText(read) || null,
      since: read?.weeks ? read.since : null,
      workouts: read?.weeks ? read.workouts : null,
      trying: tried ? (over ? `${overTitle(tried)}. ${OVER_ASKS}` : `${sentence(tryingText(tried))}. ${tryingDetail(tried)}`) : null,
      result: over ? changeText(changeSince(numbers, id, tried.from)) : null,
      couldTry: flagged(read) && !over
        ? BY_HAND[read.kind].filter((way) => way.kind !== tried?.kind).map((way) => ({ kind: way.kind, text: `${way.title}: ${way.text.toLowerCase()}` }))
        : [],
    };
  });
}

function setsOf({ numbers, plans, events, priorities }: StrengthFacts): WeeklySets {
  const aim = volumeAim(aimExperience(plans));
  const weeks = behindWeeks(numbers, awaySpans(events, numbers.to));
  const behind = behindOf(numbers.weeks, weeks, aim, growingFirst(plans, priorities));
  return {
    weeks: weeks.length,
    aim: { low: aim.low, high: aim.high },
    muscles: behind?.rows.map((row) => ({ name: row.name, sets: Number(setsText(row.sets)), leftBehind: row.behind, growingFirst: row.growing })) ?? [],
    says: (behind && pickLine(behind)) || null,
  };
}

/** Every lift with an estimated max, the most done first, and the sets a week per muscle. */
export const strength = (facts: StrengthFacts): Strength => ({ lifts: liftsOf(facts), sets: setsOf(facts) });
