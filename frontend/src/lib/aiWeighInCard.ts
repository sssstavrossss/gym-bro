// The weigh-in card a chat shows (README → Connected AIs → Cards): a weigh-in put together by talking, as
// prepare_weigh_in answers it, and where it lands in the last 30 days. aiSaving.ts has what the card says and offers
// once it's logged, taken back or outdated.
import { dayMonth, dayWords, diffDays, fullDay, weekdayShort } from "./dates";
import { formatDecimal, roundHalfAwayFromZero } from "./format";
import type { Savable, SavingNow, SavingWords } from "./aiSaving";
import { kgTo, weightText, weightUnitOf, type WeightUnit } from "./units";
import { plotOf, type TrendDay, type WeightGraphDay } from "./weightTrend";

interface Reading { date: string; kg: number }
interface Trend extends Reading { plusMinusKg: number }

interface ShownWeighIn extends Reading {
  id: string;
  /** The weigh-in before its day. */
  lastBefore?: Reading;
  trendBefore?: Trend;
  trendWithIt?: Trend;
  /** It comes after a long break. */
  trendStartsOver?: boolean;
  expectedKg?: number;
  takesThePlace?: boolean;
}

/** The server leaves out what's null. */
type GraphDay = Pick<WeightGraphDay, "date" | "realWeighIn" | "measured"> & Partial<WeightGraphDay>;

/** The part of prepare_weigh_in's answer (server `AiWeighInAnswer`) the card uses. The tools it calls answer the same. */
export interface WeighInAnswer {
  today: string;
  showWeightsIn?: string;
  state: "draft" | "logged" | "replaced" | "changed" | "older" | "late";
  says?: string;
  /** What to ask before it's logged: the number is far from the others. */
  asks?: string;
  canUndo: boolean;
  /** Missing for one Gym Bro doesn't keep any more. */
  weighIn?: ShownWeighIn;
  /** The app's weight graph with this weigh-in in it. */
  graph?: GraphDay[];
  openAt?: string;
}

export type PreparedWeighIn = WeighInAnswer & { weighIn: ShownWeighIn };

export interface WeighInNow extends SavingNow {
  answer: WeighInAnswer;
}

const STATES: Record<WeighInAnswer["state"], SavingNow["state"]> = {
  draft: "draft", logged: "saved", changed: "saved", replaced: "replaced", older: "older", late: "changed",
};

const wordsOf = ({ asks, says }: WeighInAnswer) => [asks, says].filter((line) => line !== undefined);

export function weighInNow(answer: WeighInAnswer): WeighInNow {
  const { state, canUndo, weighIn } = answer;
  const says = wordsOf(answer);
  return {
    state: STATES[state],
    says,
    canUndo,
    told: weighIn && [`It's ${weightWords(weighIn.kg, unitOf(answer))} for ${shortDay(weighIn.date)}.`, ...(state === "draft" ? says : [])].join(" "),
    answer,
  };
}

export interface WeighInCardView extends Savable {
  prepared: PreparedWeighIn;
  number: string;
  unit: WeightUnit;
  /** Next to the number: "0.7 kg less than Wed 30 Dec". */
  change?: string;
  graph?: { days: TrendDay[]; weighIns: Reading[]; day: string; notLogged: number | null };
  trend?: { give: string; from?: string; to: string };
  expected?: string;
}

/** The weigh-in as Gym Bro has it now. */
export function weighInCardView(prepared: PreparedWeighIn, now: WeighInNow | null): WeighInCardView {
  const latest = now?.answer ?? prepared;
  const shown = isKept(latest) ? latest : prepared;
  const { weighIn, graph } = shown;
  const unit = unitOf(shown);
  const words = weightWords(weighIn.kg, unit);
  const inLog = now?.state === "saved" || now?.state === "replaced";
  const named = dayWords(weighIn.date, latest.today);
  return {
    prepared,
    name: "Weigh-in",
    sub: [named, fullDay(weighIn.date)].filter(Boolean).join(", "),
    key: { weighIn: weighIn.id },
    saveWith: latest.asks ? { sure: true } : undefined,
    save: latest.asks ? `Yes, log ${words}` : weighIn.takesThePlace ? `Log ${words} instead` : `Log ${words}`,
    asks: latest.asks,
    worth: [],
    onceSaved: wordsOf(prepared),
    hint: "Wrong number or day? Say it.",
    openAt: latest.openAt,
    number: weightText(weighIn.kg, unit),
    unit,
    change: changeOf(weighIn, latest.today, unit),
    graph: graph && { ...pictured(graph, weighIn.date, inLog), day: weighIn.date, notLogged: inLog ? null : weighIn.kg },
    trend: trendOf(weighIn, unit),
    expected: weighIn.expectedKg === undefined ? undefined : `about ${weightWords(weighIn.expectedKg, unit)}`,
  };
}

const isKept = (answer: WeighInAnswer): answer is PreparedWeighIn => !!answer.weighIn;

function trendOf({ trendBefore, trendWithIt, trendStartsOver }: ShownWeighIn, unit: WeightUnit): WeighInCardView["trend"] {
  if (!trendWithIt) return undefined;
  return {
    give: `± ${weightWords(trendWithIt.plusMinusKg, unit)}`,
    from: trendStartsOver ? "starts over at" : trendBefore && `${weightText(trendBefore.kg, unit)} →`,
    to: weightWords(trendWithIt.kg, unit),
  };
}

/** Counted from the two numbers as they're shown, so it adds up for who reads them. */
function changeOf({ date, kg, lastBefore, trendStartsOver }: ShownWeighIn, today: string, unit: WeightUnit): string | undefined {
  if (!lastBefore) return undefined;
  if (trendStartsOver) return `${Math.floor(diffDays(date, lastBefore.date) / 7)} weeks since the last one`;
  const shown = (of: number) => roundHalfAwayFromZero(kgTo(of, unit), 1);
  const change = roundHalfAwayFromZero(shown(kg) - shown(lastBefore.kg), 1);
  const than = dayWords(lastBefore.date, today)?.toLowerCase() ?? shortDay(lastBefore.date);
  return change === 0 ? `The same as ${than}` : `${formatDecimal(Math.abs(change))} ${unit} ${change < 0 ? "less" : "more"} than ${than}`;
}

/**
 * The app's graph, once it's logged. Until then the stretch it would change is dashed: from the weigh-in before it to
 * the one after it.
 */
function pictured(graph: GraphDay[], day: string, inLog: boolean) {
  const series = graph.map((point) => ({ trendKg: null, weighInKg: null, bandKg: null, ...point }));
  if (inLog) return plotOf(series);
  const at = series.findIndex((point) => point.date === day);
  const before = series.slice(0, at).map((point) => point.realWeighIn).lastIndexOf(true);
  const after = series.findIndex((point, place) => place > at && point.realWeighIn);
  return plotOf(series.map((point, place) => (place > before && (after < 0 || place < after) ? { ...point, measured: false } : point)));
}

const unitOf = (answer: WeighInAnswer) => weightUnitOf(answer.showWeightsIn);
const weightWords = (kg: number, unit: WeightUnit) => `${weightText(kg, unit)} ${unit}`;
const shortDay = (date: string) => `${weekdayShort(date)} ${dayMonth(date)}`;

export const WEIGH_IN: SavingWords = {
  tools: { save: "log_weigh_in", undo: "undo_weigh_in", check: "check_weigh_in" },
  to: "log",
  tags: { draft: "Not logged", saved: "Logged", replaced: "Replaced", older: "Older", changed: "Out of date" },
  save: "Log",
  saving: "Logging…",
  ask: ["Ask again"],
  byHand: "Log it in Gym Bro, with the + button.",
  trouble: {
    save: {
      refused: "That didn't get through, and nothing was logged. Try again in a moment. If it keeps happening, see that Prepare meals and weigh-ins is on in Gym Bro: Settings, Connected AIs.",
      silent: "Gym Bro didn't answer, so it may not be logged. Try again in a moment. It never logs twice.",
    },
    undo: {
      refused: "That didn't work, and it's still in your log. Try again in a moment.",
      silent: "Gym Bro didn't answer, so it may still be in your log. Try again in a moment.",
    },
  },
  asked: { sent: "Asked. Go on in the chat.", refused: "The chat didn't take that. Ask there for the weigh-in again." },
  told: { saved: "The weigh-in is logged.", not: "The weigh-in isn't logged." },
};
