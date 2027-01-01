// What the cards with something to save share (README → Connected AIs → Cards): each shows something an AI prepared,
// which a tap on the card puts in the plan or the log and another takes back. The sentences about what saving changes
// come from the server, which decides whether it can be saved.
import { offLine } from "./aiWeekCard";

/** How it stands (server `AiDraftNow`), as saving, taking back and checking it answer. */
export interface SavingNow {
  /** `replaced` was saved, until a correction took its place. */
  state: "draft" | "saved" | "replaced" | "older" | "changed";
  says: string[];
  /** The first day of each workout, null with none in sight. */
  firstOn?: (string | null)[];
  canUndo: boolean;
  /** What else the AI is told after a tap: what was saved, as the person changed it, or what undoing it put back. */
  told?: string;
}

/** What the card is busy with for the person. */
export type Doing = "save" | "undo";

/** What a card that saves something shows of it. */
export interface Savable {
  name: string;
  sub: string;
  /** What its tools are called with. */
  key: Record<string, string>;
  /** What saving it is told besides. */
  saveWith?: object;
  /** What the button that saves it says, when that isn't the same for every one. */
  save?: string;
  /** There's nothing in it to save. */
  empty?: boolean;
  /** It looks wrong, so this is asked first. Gym Bro says it among its words, and the button that saves it steps back. */
  asks?: string;
  worth: string[];
  onceSaved: string[];
  /** Said while Gym Bro has nothing to say about it. */
  hint?: string;
  /** Asks the AI for the same thing again, in the person's words. Missing when asking won't help. */
  again?: string;
  openAt?: string;
}

/** The words one card has for it. */
export interface SavingWords {
  tools: Record<Doing | "check", string>;
  /** Where it's saved. What's saved to the same place can leave it behind. */
  to: "plan" | "log";
  /** Only a card whose corrections take its place is ever `replaced`. */
  tags: Record<Exclude<SavingNow["state"], "replaced">, string> & { replaced?: string };
  save: string;
  saving: string;
  ask: Act["words"];
  /** Where to do it in a chat that passes no taps on. */
  byHand: string;
  /** What a tap that didn't work says. After silence nobody knows whether it did, and both can be asked for twice. */
  trouble: Record<Doing, { refused: string; silent: string }>;
  asked: { sent: string; refused: string };
  /** What the AI is told once it is, or isn't, in the plan. */
  told: { saved: string; not: string };
}

export interface Act {
  is: "save" | "undo" | "open" | "ask";
  /** The end of it goes when there's no room for all. */
  words: [string, string?];
  main?: boolean;
  /** It's shown and can't be tapped. */
  off?: boolean;
}

export interface Standing {
  tag: string;
  notes: string[];
  acts: Act[];
  /** It can't be saved any more, so it steps back. */
  past: boolean;
}

interface Now {
  /** What Gym Bro last said about it; null before it said anything. */
  now: SavingNow | null;
  doing: Doing | null;
  /** What came of the last tap, when Gym Bro's own words don't say it. */
  word: string;
}

/** What the card says and offers. A chat that can't pass a tap on gets it to read, and where to do it by hand. */
export function standing(words: SavingWords, view: Savable, { now, doing, word }: Now, can: { canCall: boolean; canOpen: boolean }): Standing {
  const state = now?.state ?? "draft";
  const says = can.canCall ? (now?.says ?? view.onceSaved) : [...view.onceSaved, words.byHand];
  const notes = word ? [word] : says.length || !view.hint ? says : [view.hint];
  const open: Act[] = view.openAt && can.canOpen ? [{ is: "open", words: ["Open", " in Gym Bro"] }] : [];
  const label = view.save ?? words.save;
  const save = (text: string, off = false): Act => ({ is: "save", words: [text], main: !view.asks, off });
  const behind = () => [save(label, true)];
  const acts: Record<SavingNow["state"], () => Act[]> = {
    draft: () => (can.canCall ? [save(doing ? words.saving : word && !view.empty ? "Try again" : label, !!doing || view.empty)] : open),
    saved: () => [...(now?.canUndo ? [{ is: "undo", words: [doing ? "Undoing…" : "Undo"], off: !!doing } satisfies Act] : []), ...open],
    replaced: behind,
    older: behind,
    changed: () => (view.again ? [{ is: "ask", words: words.ask }] : open),
  };
  return { tag: words.tags[state] ?? words.tags.older, notes, acts: acts[state](), past: isPast(state) };
}

export const isPast = (state: SavingNow["state"]) => state === "replaced" || state === "older" || state === "changed";

/** What the AI is told about a tap it can't see. For one that's past, Gym Bro's own words say all that's known. */
export function tapNote(words: SavingWords, tapped: Doing, { state, says, told }: SavingNow): string {
  const also = told ? [told] : [];
  const came = state === "draft" ? [words.told.not, ...also] : state === "saved" ? [words.told.saved, ...also, ...says] : says;
  return [`The person tapped ${tapped === "save" ? words.save : "Undo"} on the card.`, ...came].join(" ");
}

/** What to know before saving it, with what's switched off for the AI. */
export function worthOf({ worthKnowing = [], leftOut = [] }: { worthKnowing?: string[]; leftOut?: string[] }): string[] {
  const off = offLine(leftOut);
  return off ? [...worthKnowing, off] : worthKnowing;
}
