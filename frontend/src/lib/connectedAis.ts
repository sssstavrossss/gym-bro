/** Settings → Connected AIs (README → Connected AIs): the words and the command. */
import { dayMonth, diffDays, timeInZone, todayInZone, weekdayShort } from "./dates";
import { dateSpan } from "./planHistory";

/** What an AI may see, as the server names it (`AiRights`). */
export type AiRight = "food" | "training" | "notes";

export interface AiConnection {
  id: string;
  name: string;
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

export const RIGHTS: readonly { key: AiRight; title: string; caption: string; short: string }[] = [
  { key: "food", title: "See food and weight", caption: "What you logged, your targets, your trend", short: "food, weight" },
  { key: "training", title: "See training", caption: "Workouts, plans, strength", short: "training" },
  { key: "notes", title: "See notes and life events", caption: "Illness, injuries, what you wrote", short: "notes" },
];

export function toggleRight(rights: readonly AiRight[], key: AiRight): AiRight[] {
  return RIGHTS.map((right) => right.key).filter((right) => rights.includes(right) !== (right === key));
}

/** Under a connection's name: "Sees food, weight, training · changes nothing", or that its key has ended. */
export function connectionLine(connection: Pick<AiConnection, "rights" | "expiresAt">, now: Date): string {
  if (hasEnded(connection, now)) return "Its key has ended";
  const seen = RIGHTS.filter((right) => connection.rights.includes(right.key)).map((right) => right.short);
  return `Sees ${seen.join(", ") || "nothing"} · changes nothing`;
}

export function hasEnded(connection: Pick<AiConnection, "expiresAt">, now: Date): boolean {
  return new Date(connection.expiresAt) <= now;
}

/** "This key ends on 29 Mar." */
export function endsLine(connection: Pick<AiConnection, "expiresAt">, now: Date, timeZone: string): string {
  const day = dayMonth(todayInZone(timeZone, new Date(connection.expiresAt)));
  return hasEnded(connection, now) ? `This key ended on ${day}. Make a new one.` : `This key ends on ${day}.`;
}

/** What to run once on the computer. `--scope user` makes it work in every folder there. */
export function connectCommand(origin: string, key: string): string {
  return `claude mcp add --scope user --transport http gym-bro ${origin}/mcp --header "Authorization: Bearer ${key}"`;
}

const LOOKED: Record<string, { icon: string; what: string }> = {
  get_food: { icon: "food", what: "food" },
  get_weight: { icon: "scale", what: "weight" },
  get_workouts: { icon: "dumbbell", what: "workouts" },
};

/** "Looked at food, 22 – 28 Dec". A tool this version of the app doesn't know still gets a line. */
export function callLine(call: Pick<AiCall, "tool" | "from" | "to">): { icon: string; text: string } {
  if (call.tool === "get_week" && call.from) return { icon: "list", text: `Looked at the week of ${dayMonth(call.from)}` };
  if (call.tool === "get_plan") return { icon: "cal", text: "Looked at your plans" };
  const { icon, what } = LOOKED[call.tool] ?? { icon: "list", what: "your data" };
  const days = call.from && call.to ? `, ${dateSpan(call.from, call.to)}` : "";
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
