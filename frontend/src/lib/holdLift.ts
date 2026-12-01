/**
 * Hold to lift (README *Logging a workout* → *Picker*, and the tray's pages under *Tools*): a press held still lifts
 * what's under it to be carried; with a mouse a pull past 8 px lifts it at once; a finger that moves first is
 * scrolling (or swiping pages), so nothing lifts. The click that follows a lift isn't a tap.
 */

export interface PressEvent {
  pointerId: number;
  pointerType: string;
  clientX: number;
  clientY: number;
  button: number;
  type?: string;
}

/** Where the moves and the letting go are heard: the window, or a stand-in in a test. */
export interface PressTarget {
  addEventListener(type: string, listener: (event: PressEvent) => void): void;
  removeEventListener(type: string, listener: (event: PressEvent) => void): void;
}

export interface HoldLift<T> {
  /** On pointerdown over `what`. */
  press(what: T, event: PressEvent): void;
  /** On click: true for a tap, false for the click a lift leaves behind. */
  tap(): boolean;
  /** Lets go of a press that hasn't lifted (unmounting, the list changing under it). */
  stop(): void;
}

export const PULL_PX = 8;

export function holdLift<T>(options: {
  ms: number;
  lift: (what: T, x: number, y: number, touch: boolean) => void;
  /** What's held down and waiting to lift, for a cue on it; null once it lifts or is let go. */
  pressing?: (what: T | null) => void;
  target?: PressTarget;
}): HoldLift<T> {
  const target = options.target ?? (window as unknown as PressTarget);
  let held: { what: T; x: number; y: number; pointer: number; touch: boolean } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lifted = false;

  const listen = (on: boolean) => {
    for (const type of ["pointermove", "pointerup", "pointercancel"]) {
      if (on) target.addEventListener(type, watch);
      else target.removeEventListener(type, watch);
    }
  };
  function stop() {
    if (!held) return;
    held = null;
    clearTimeout(timer);
    listen(false);
    options.pressing?.(null);
  }
  function lift(x?: number, y?: number) {
    const at = held;
    if (!at) return;
    stop();
    lifted = true;
    options.lift(at.what, x ?? at.x, y ?? at.y, at.touch);
  }
  function watch(event: PressEvent) {
    if (!held || event.pointerId !== held.pointer) return;
    if (event.type === "pointermove") {
      if (Math.hypot(event.clientX - held.x, event.clientY - held.y) <= PULL_PX) return;
      // A mouse pulls it out at once; a finger that moves is scrolling.
      if (!held.touch) {
        lift(event.clientX, event.clientY);
        return;
      }
    }
    stop();
  }
  return {
    press(what, event) {
      if (event.button !== 0) return;
      stop();
      lifted = false;
      held = { what, x: event.clientX, y: event.clientY, pointer: event.pointerId, touch: event.pointerType !== "mouse" };
      options.pressing?.(what);
      timer = setTimeout(() => lift(), options.ms);
      listen(true);
    },
    tap() {
      if (!lifted) return true;
      lifted = false;
      return false;
    },
    stop,
  };
}
