/**
 * Putting a list back where it was scrolled, once it shows again (README *Logging a workout*: back on the timeline from
 * Swap or Add exercise, it is where it was left). The rows come back over a frame or two (padding under the tools,
 * folded runs), so the place is set again each frame until the height holds still; a touch or wheel stops it at once.
 */

export interface Scrolled {
  scrollTop: number;
  readonly scrollHeight: number;
}

export interface Holding {
  /** Stops setting the place (the person scrolled, or something else now scrolls the list). */
  stop(): void;
  /** Settles once the place holds: the height kept still for two frames, or `maxFrames` ran out, or stop(). */
  done: Promise<void>;
}

/** Sets `el` back to `y` now and on each frame while its height still changes. */
export function holdScroll(el: Scrolled, y: number, frame: (run: () => void) => unknown = (run) => requestAnimationFrame(run), maxFrames = 30): Holding {
  let stopped = false;
  let finish: () => void = () => {};
  const done = new Promise<void>((resolve) => { finish = resolve; });
  const stop = () => {
    if (stopped) return;
    stopped = true;
    finish();
  };
  let height = el.scrollHeight;
  let still = 0;
  let left = maxFrames;
  el.scrollTop = y;
  const step = () => {
    if (stopped) return;
    if (el.scrollTop !== y) el.scrollTop = y;
    const now = el.scrollHeight;
    still = now === height ? still + 1 : 0;
    height = now;
    if (still >= 2 || --left <= 0) stop();
    else frame(step);
  };
  frame(step);
  return { stop, done };
}
