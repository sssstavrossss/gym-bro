// What the plan card and the swap card share (README → Connected AIs → Cards): each shows something an AI prepared, which
// a tap on the card puts in the plan and another takes back. The sentences about what saving changes come from the
// server, which decides whether it can be saved.
import { offLine } from "./aiWeekCard";

/** How it stands (server `AiDraftNow`), as saving, taking back and checking it answer. */
export interface SavingNow {
  state: "draft" | "saved" | "older" | "changed";
  says: string[];
  /** The first day of each workout, null with none in sight. */
  firstOn?: (string | null)[];
  canUndo: boolean;
}

/** What the card is busy with for the person. */
export type Doing = "save" | "undo";

/** What a card that saves something shows of it. */
export interface Savable {
  name: string;
  sub: string;
  /** What its save_, undo_ and check_ tools are called with. */
  key: Record<string, string>;
  worth: string[];
  onceSaved: string[];
  /** Asks the AI for the same thing again, in the person's words. */
  again: string;
  openAt?: string;
}

/** The words one card has for it. */
export interface SavingWords {
  /** Its tools are save_plan, undo_plan and check_plan, or those of the swap. */
  tools: "plan" | "swap";
  tags: Record<SavingNow["state"], string>;
  save: string;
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
  const says = now?.says ?? [...view.onceSaved, ...(can.canCall ? [] : [words.byHand])];
  const open: Act[] = view.openAt && can.canOpen ? [{ is: "open", words: ["Open", " in Gym Bro"] }] : [];
  const save = (text: string, off = false): Act => ({ is: "save", words: [text], main: true, off });
  const acts: Record<SavingNow["state"], () => Act[]> = {
    draft: () => (can.canCall ? [save(doing ? "Saving…" : word ? "Try again" : words.save, !!doing)] : open),
    saved: () => [...(now?.canUndo ? [{ is: "undo", words: [doing ? "Undoing…" : "Undo"], off: !!doing } satisfies Act] : []), ...open],
    older: () => [save(words.save, true)],
    changed: () => [{ is: "ask", words: words.ask }],
  };
  return { tag: words.tags[state], notes: word ? [word] : says, acts: acts[state](), past: state === "older" || state === "changed" };
}

/** What the AI is told about a tap it can't see. For one that's past, Gym Bro's own words say all that's known. */
export function tapNote(words: SavingWords, tapped: Doing, { state, says }: SavingNow): string {
  const came = { draft: [words.told.not], saved: [words.told.saved, ...says], older: says, changed: says }[state];
  return [`The person tapped ${tapped === "save" ? words.save : "Undo"} on the card.`, ...came].join(" ");
}

/** What to know before saving it, with what's switched off for the AI. */
export function worthOf({ worthKnowing = [], leftOut = [] }: { worthKnowing?: string[]; leftOut?: string[] }): string[] {
  const off = offLine(leftOut);
  return off ? [...worthKnowing, off] : worthKnowing;
}
