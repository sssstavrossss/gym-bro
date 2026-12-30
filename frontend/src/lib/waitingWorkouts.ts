// Finished workouts waiting on the phone (state/workout.ts): how long each waits between tries, and what Train and the
// workout itself say about it (README, *Logging a workout*).
import { couldntSend } from "./offline";
import { clockTime } from "./workout";

/** How the last try went, since the app opened. None yet: it goes at the next chance. */
export type SendTry =
  /** The server couldn't take it (an error of its own, signed out, too many requests). It goes again at `next`. */
  | { kind: "failed"; count: number; at: number; next: number }
  /** The server said no: the same workout would get the same answer, so it waits for a change. */
  | { kind: "refused"; reason: string }
  /**
   * The server has it. It's listed until the history and the plans come from the server again, so it doesn't go from
   * the screen and come back, nor count for no plan or twice. `history` and `plans`: the last time each was asked for by then.
   */
  | { kind: "sent"; history: number; plans: number };

/** Minutes from one failed try to the next. The last one repeats. */
const WAITS_MIN = [1, 5, 15, 60];

/**
 * After a failed try. One made ahead of its time (Send now, a change to the workout, back online) starts the same wait
 * again; one made on time makes the next wait longer.
 */
export function failedTry(before: SendTry | undefined, now: number): SendTry {
  const last = before?.kind === "failed" ? before : null;
  const count = !last ? 1 : now < last.next ? last.count : last.count + 1;
  return { kind: "failed", count, at: now, next: now + WAITS_MIN[Math.min(count, WAITS_MIN.length) - 1] * 60_000 };
}

/** Whether it goes by itself now. */
export function isDue(tried: SendTry | undefined, now: number): boolean {
  return !tried || (tried.kind === "failed" && tried.next <= now);
}

/** On the workout itself: where it is, and when it goes. */
export function waitingNote(tried: Exclude<SendTry, { kind: "sent" }> | undefined, offline: boolean): string {
  return `Only on this phone. ${tried?.kind === "refused" ? `${couldntSend(tried.reason)} Edit lets you fix it or delete it.` : whenOne(tried, offline)}`;
}

function whenOne(tried: Going, offline: boolean): string {
  if (offline) return "It goes when you're back online.";
  return tried ? `Couldn't send it at ${clockTime(tried.at)}, tries again at ${clockTime(tried.next)}.` : "It goes in a moment.";
}

/** Where a saved workout's line has its time and sets. */
export function waitingLine(tried: SendTry | undefined): string {
  return { failed: "Waiting to send", refused: "Couldn't send", sent: "Sent" }[tried?.kind ?? "failed"];
}

type Going = Extract<SendTry, { kind: "failed" }> | undefined;

/** Train's two lines over History, for the last try of each still to send: how many wait, and when they go. With none left, they say so in the same room. */
export function waitingLines(tries: readonly (SendTry | undefined)[], offline: boolean): [string, string] {
  if (!tries.length) return ["Nothing is waiting to send.", "Your workouts are all on your account."];
  const going = tries.filter((tried): tried is Going => tried?.kind !== "refused");
  const refused = tries.length - going.length;
  if (!going.length) return [`${workouts(refused)} couldn't send.`, `Open ${refused === 1 ? "it" : "them"} to see why.`];
  const first = `${workouts(going.length)} ${going.length === 1 ? "is" : "are"} waiting to send${refused ? `, ${refused} couldn't` : ""}.`;
  if (going.length === 1) return [first, whenOne(going[0], offline)];
  if (offline) return [first, "They go when you're back online."];
  const failed = going.filter((tried) => tried !== undefined);
  if (failed.length < going.length) return [first, "They go in a moment."];
  return [first, `Couldn't send them at ${clockTime(Math.max(...failed.map((tried) => tried.at)))}, the next try is at ${clockTime(Math.min(...failed.map((tried) => tried.next)))}.`];
}

function workouts(count: number): string {
  return count === 1 ? "1 workout" : `${count} workouts`;
}

/** The toast after saving an edit of a waiting workout that is still on the phone. */
export function keptToast(offline: boolean): string {
  return offline ? "Saved on this phone. It goes when you're back online" : "Saved on this phone. Couldn't send it yet";
}
