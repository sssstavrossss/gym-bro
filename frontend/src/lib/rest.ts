// The rest timer's pure rules: how its node and line fill as it runs, and whether its end still deserves a cue.
// README *Logging a workout* (the rest), issue #243.

import { stagedFill, stepShare, type Stage } from "./progress";

/**
 * The rest's two marks on the rail and the part of the rest each fills over: its node's ring over the whole rest, and
 * the line from it down to the next set over the second half. Both reach full at 0:00, together.
 */
export const REST_MARKS = { ring: [0, 1], line: [0.5, 1] } as const satisfies Record<string, Stage>;

/**
 * How full the rest's marks are, `elapsed` seconds into a rest of `total` seconds, a second at a time: a 2:00 rest
 * fills its ring a 120th each second, and from 1:00 its line a 60th each second too (lib/progress). A rest with no
 * length is full.
 */
export function restFill(elapsed: number, total: number): { ring: number; line: number } {
  return stagedFill(stepShare(elapsed, total, 1), REST_MARKS);
}

/** How long after its end the rest may still sound: past this (the app was away, the phone asleep) it ends quietly. */
export const REST_CUE_GRACE_MS = 5000;

/**
 * What to do about a rest ending at `endsAt` (ms), seen at `now`: wait `delay` ms for it, sound it now, or let it end
 * quietly (a page's timers can fire late, after the app was away or the phone asleep).
 */
export function restCueAt(endsAt: number, now: number): { kind: "wait"; delay: number } | { kind: "cue" | "quiet" } {
  if (!Number.isFinite(endsAt)) return { kind: "quiet" };
  if (endsAt > now) return { kind: "wait", delay: endsAt - now };
  return now - endsAt <= REST_CUE_GRACE_MS ? { kind: "cue" } : { kind: "quiet" };
}
