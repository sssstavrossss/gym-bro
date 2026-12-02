// Progress marks for anything timed: how far a span has run, counted in whole steps, and how full each of several
// marks is when each fills over its own part of the span. Generic on purpose: the rest timer's ring and line use it
// (lib/rest `restFill`), and so can any countdown or progress that fills one or more marks in turn.
//
// Native apps: plain arithmetic, no DOM or Vue. Port as is (Swift/Kotlin), and drive it from the same once-a-step tick.

/**
 * How far a span of `total` has run after `elapsed`, from 0 to 1, moving only in whole steps: a 2:00 span counted by
 * the second is 120 parts, and each part counts once its second has passed. Any unit works, as long as all three
 * agree. A span with no length (0, negative, not a number) counts as done.
 */
export function stepShare(elapsed: number, total: number, step = 1): number {
  if (!(total > 0) || !Number.isFinite(total)) return 1;
  if (!Number.isFinite(elapsed)) return 1;
  const counted = step > 0 ? Math.floor(elapsed / step + 1e-9) * step : elapsed;
  return clamp01(counted / total);
}

/** The part of the span a mark fills over: it starts empty at `from` and is full at `to` (both 0–1, `from < to`). */
export type Stage = readonly [from: number, to: number];

/**
 * How full a mark is at `share` of the span, when it fills over `stage` only: empty before `from`, full from `to`, and
 * in between in proportion. So a stage of [0.5, 1] over a 2:00 span starts at 1:00 and fills a 60th each second.
 */
export function stageFill(share: number, [from, to]: Stage): number {
  if (!Number.isFinite(share)) return 1;
  if (to <= from) return share >= to ? 1 : 0;
  return clamp01((share - from) / (to - from));
}

/** Several marks at once, each over its own stage: `{ ring: [0, 1], line: [0.5, 1] }` → `{ ring: 0.75, line: 0.5 }`. */
export function stagedFill<K extends string>(share: number, stages: Readonly<Record<K, Stage>>): Record<K, number> {
  const out = {} as Record<K, number>;
  for (const name of Object.keys(stages) as K[]) out[name] = stageFill(share, stages[name]);
  return out;
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}
