// The rest timer's pure rules: how its node and line fill as it runs, and whether its end still deserves a cue.
// README *Logging a workout* (the rest), issue #243.

/**
 * How far the rest has run, split between the rail's two marks: the rest's own ring fills over the first half, then
 * the line from it down to the next set fills over the second, reaching that set at 0:00. `share` is 0 at the start
 * and 1 at the end.
 */
export function restFill(share: number): { ring: number; line: number } {
  const at = Math.min(1, Math.max(0, Number.isFinite(share) ? share : 1));
  return { ring: Math.min(1, at * 2), line: Math.max(0, at * 2 - 1) };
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
