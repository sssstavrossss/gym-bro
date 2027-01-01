/** Settings → Connected AIs (README → Connected AIs): the words and the command. */
import { addDays, dayMonth, diffDays, timeInZone, todayInZone, weekdayShort } from "./dates";
import { dateSpan } from "./planHistory";
import { listed } from "./priorities";

/** What an AI may do, as the server names it (`AiRights`). */
export type AiRight = "food" | "training" | "notes" | "plans" | "meals";

export interface AiConnection {
  id: string;
  name: string;
  /** Connected by signing in, so it renews itself while it's used. False for a key. */
  signedIn: boolean;
  rights: AiRight[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
}

/** One time an AI looked at something, with the days it looked at. Plans have none. */
export interface AiCall {
  at: string;
  tool: string;
  from: string | null;
  to: string | null;
}

/** `short` is what it sees, for one line. Preparing something is what it does, so that has none. */
export const RIGHTS: readonly { key: AiRight; title: string; caption: string; short?: string }[] = [
  { key: "food", title: "See food and weight", caption: "What you logged, your targets, your trend", short: "food, weight" },
  { key: "training", title: "See training", caption: "Workouts, plans, strength", short: "training" },
  { key: "notes", title: "See notes and life events", caption: "Illness, injuries, what you wrote", short: "notes" },
  { key: "plans", title: "Prepare plans", caption: "And swaps. You save each one yourself" },
  { key: "meals", title: "Prepare meals and weigh-ins", caption: "You log each one yourself" },
];

/** The line under a switch. A plan starts from your training and a meal is shown with its day, so each says when that's off. A weigh-in needs neither. */
export function rightCaption(key: AiRight, rights: readonly AiRight[]): string {
  if (key === "plans" && !rights.includes("training")) return "Needs training on too";
  if (key === "meals" && !rights.includes("food")) return "Meals need food on too";
  return RIGHTS.find((right) => right.key === key)!.caption;
}

/** Whether it may see anything at all: without that, connecting it has no use. */
export function seesSomething(rights: readonly AiRight[]): boolean {
  return seen(rights).length > 0;
}

function seen(rights: readonly AiRight[]): string[] {
  return RIGHTS.flatMap((right) => (right.short && rights.includes(right.key) ? [right.short] : []));
}

export function toggleRight(rights: readonly AiRight[], key: AiRight): AiRight[] {
  return RIGHTS.map((right) => right.key).filter((right) => rights.includes(right) !== (right === key));
}

/**
 * Saves the switches one tap at a time. A tap sends the rights as it left them, so one that fails can't change what a
 * later one asked for. When the last one fails, the switches show what the server has, for its answer may be all that
 * was lost. While that can't be read either, a right the server may have shows as on: a switch never says an AI can't
 * see something it can.
 */
export function rightsSaver(server: {
  put: (id: string, rights: readonly AiRight[]) => Promise<void>;
  read: (id: string) => Promise<AiRight[] | undefined>;
  failed: (failure: unknown) => void;
}) {
  type Row = Pick<AiConnection, "id" | "rights">;
  /** Every right the server may have for a connection, by its id. */
  const maybe = new Map<string, readonly AiRight[]>();
  /** The connections with a save that got no answer. */
  const unsure = new Set<string>();
  const taps = new Map<string, number>();
  let queue: Promise<void> = Promise.resolve();

  function know(id: string, rights: readonly AiRight[]) {
    maybe.set(id, rights);
    unsure.delete(id);
  }

  /** Reads what the server has. `turn` is the last tap when the look was asked for: a later one keeps the switches. */
  async function look(row: Row, turn: number | undefined) {
    const rights = await server.read(row.id).catch(() => undefined);
    if (rights) know(row.id, rights);
    if (taps.get(row.id) === turn) row.rights = [...maybe.get(row.id)!];
  }

  function tap(row: Row, key: AiRight) {
    const { id } = row;
    if (!maybe.has(id)) maybe.set(id, row.rights);
    const wanted = toggleRight(row.rights, key);
    row.rights = wanted;
    const turn = (taps.get(id) ?? 0) + 1;
    taps.set(id, turn);
    queue = queue.then(async () => {
      try {
        await server.put(id, wanted);
        know(id, wanted);
      } catch (failure) {
        maybe.set(id, RIGHTS.map((right) => right.key).filter((right) => maybe.get(id)!.includes(right) || wanted.includes(right)));
        unsure.add(id);
        if (taps.get(id) !== turn) return;
        await look(row, turn);
        server.failed(failure);
      }
    });
  }

  /** Reads a connection again when it isn't known what the server has. For when there's a connection again. */
  function recheck(row: Row) {
    const turn = taps.get(row.id);
    queue = queue.then(async () => {
      if (unsure.has(row.id)) await look(row, turn);
    });
  }

  /** `settled` waits for every tap so far to be saved. */
  return { tap, recheck, settled: () => queue };
}

/** Under a connection's name: "Sees food, weight, training · changes nothing", "… · prepares plans, meals and weigh-ins", or that it has ended. */
export function connectionLine(connection: Pick<AiConnection, "signedIn" | "rights" | "expiresAt">, now: Date): string {
  if (hasEnded(connection, now)) return connection.signedIn ? "Ended after 90 days without use" : "Its key has ended";
  const may = (...rights: AiRight[]) => rights.every((right) => connection.rights.includes(right));
  const prepares = [...(may("plans", "training") ? ["plans"] : []), ...(may("meals", "food") ? ["meals"] : []), ...(may("meals") && seesSomething(connection.rights) ? ["weigh-ins"] : [])];
  return `Sees ${seen(connection.rights).join(", ") || "nothing"} · ${prepares.length ? `prepares ${listed(prepares)}` : "changes nothing"}`;
}

export function hasEnded(connection: Pick<AiConnection, "expiresAt">, now: Date): boolean {
  return new Date(connection.expiresAt) <= now;
}

/** "This key ends on 29 Mar.", or "Connected 29 Dec. Ends after 90 days without use." for one that signed in. */
export function endsLine(connection: Pick<AiConnection, "signedIn" | "createdAt" | "expiresAt">, now: Date, timeZone: string): string {
  const day = (at: string) => dayMonth(todayInZone(timeZone, new Date(at)));
  const ended = hasEnded(connection, now);
  if (connection.signedIn) {
    return `Connected ${day(connection.createdAt)}. ${ended ? `Ended on ${day(connection.expiresAt)}. Connect it again.` : "Ends after 90 days without use."}`;
  }
  return ended ? `This key ended on ${day(connection.expiresAt)}. Make a new one.` : `This key ends on ${day(connection.expiresAt)}.`;
}

/** What letting an AI in comes to, said before its key is copied or it's allowed. */
export const LET_IN = "What it reads becomes part of your chat with it. It can't delete anything or see what's switched off here. It can change only your plan and your log, and only when you save or log what it prepared.";

/** What Disconnect does, said before it does it. */
export function disconnectWords(connection: Pick<AiConnection, "signedIn">): string {
  return `It stops seeing Gym Bro now, and this list of what it did goes. To connect it again you ${connection.signedIn ? "allow it again" : "make a new key"}.`;
}

/** The list as the server has it now. A row that was there already stays the same object: its switches may be saving. */
export function freshRows<Row extends { id: string }>(shown: readonly Row[], fresh: readonly Row[]): Row[] {
  return fresh.map((row) => shown.find((old) => old.id === row.id) ?? row);
}

/**
 * What to run once on the computer. `--scope user` makes it work in every folder there. The remove is for a computer
 * that had a key before: Claude Code keeps the old one otherwise. With nothing to remove it says so and goes on.
 */
export function connectCommand(origin: string, key: string): string {
  return `claude mcp remove --scope user gym-bro; claude mcp add --scope user --transport http gym-bro ${origin}/mcp --header "Authorization: Bearer ${key}"`;
}

const LOOKED: Record<string, { icon: string; what: string }> = {
  get_food: { icon: "food", what: "food" },
  get_weight: { icon: "scale", what: "weight" },
  get_workouts: { icon: "dumbbell", what: "workouts" },
};

const LOGGED: Record<string, { icon: string; did: string }> = {
  prepare_meal: { icon: "food", did: "Prepared a meal" },
  log_meal: { icon: "food", did: "Logged a meal" },
  undo_meal: { icon: "food", did: "Took a logged meal back" },
  prepare_weigh_in: { icon: "scale", did: "Prepared a weigh-in" },
  log_weigh_in: { icon: "scale", did: "Logged a weigh-in" },
  undo_weigh_in: { icon: "scale", did: "Took a logged weigh-in back" },
};

/** "Looked at food, 22 – 28 Dec". A tool this version of the app doesn't know still gets a line. */
export function callLine(call: Pick<AiCall, "tool" | "from" | "to">): { icon: string; text: string } {
  if (call.tool === "get_week" && call.from) return { icon: "list", text: `Looked at the week of ${dayMonth(call.from)}` };
  if (call.tool === "show_week" && call.from) return { icon: "list", text: `Showed the week of ${dayMonth(addDays(call.from, 7))} and the one before` };
  if (call.tool === "get_plan") return { icon: "cal", text: "Looked at your plans" };
  if (call.tool === "draft_plan") return { icon: "cal", text: "Drafted a plan" };
  if (call.tool === "get_swaps") return { icon: "dumbbell", text: "Looked at what fits instead of an exercise" };
  if (call.tool === "save_plan") return { icon: "cal", text: "Saved a plan" };
  if (call.tool === "undo_plan") return { icon: "cal", text: "Took a saved plan back" };
  if (call.tool === "prepare_swap") return { icon: "dumbbell", text: "Prepared a swap in your plan" };
  if (call.tool === "save_swap") return { icon: "dumbbell", text: "Swapped an exercise in your plan" };
  if (call.tool === "undo_swap") return { icon: "dumbbell", text: "Took a saved swap back" };
  if (call.tool === "find_foods") return { icon: "food", text: "Looked for foods to log" };
  if (call.tool === "get_next_workout") return { icon: "dumbbell", text: "Looked at your next workout" };
  if (call.tool === "get_strength") return { icon: "dumbbell", text: "Looked at your strength" };
  if (call.tool === "get_log_overview") return { icon: "list", text: "Looked at what's in your log" };
  if (call.tool === "how_it_works") return { icon: "info", text: "Looked up how Gym Bro works" };
  const days = call.from && call.to ? `, ${dateSpan(call.from, call.to)}` : "";
  const logged = LOGGED[call.tool];
  if (logged) return { icon: logged.icon, text: `${logged.did}${days}` };
  const { icon, what } = LOOKED[call.tool] ?? { icon: "list", what: "your data" };
  return { icon, text: `Looked at ${what}${days}` };
}

/** When it did: "12:04" today, "Yesterday", "Sat" this week, then "12 Dec". */
export function whenLabel(at: string, now: Date, timeZone: string): string {
  const day = todayInZone(timeZone, new Date(at));
  const ago = diffDays(todayInZone(timeZone, now), day);
  if (ago <= 0) return timeInZone(timeZone, new Date(at));
  if (ago === 1) return "Yesterday";
  return ago < 7 ? weekdayShort(day) : dayMonth(day);
}
