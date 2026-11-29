/**
 * Back, app-wide. Each open layer adds a step while it is open: a sheet, a sheet over it, the number wheel, or
 * select mode. Back runs the newest step, and a sheet's step goes back one screen inside it before it closes the
 * sheet. So Back goes back one step at a time, however deep the steps go.
 *
 * In a browser every step shares one extra history entry, "the guard", on the page's own URL. Back (the browser's
 * button, Android's back gesture) leaves the guard. The popstate runs the top step, and the guard comes back while
 * anything is still open. History doesn't grow with the steps: ten steps deep still costs one entry. When the app
 * closes the last step itself (×, the scrim, Save), the guard is taken back off, so the next Back goes back a page as
 * usual. A guard left behind under a page change is skipped when Back or Forward lands on it.
 *
 * A native shell (Capacitor's `backButton`) calls `back()` itself. False means nothing was open, so the shell goes
 * back a page or leaves the app.
 */

export type BackStep = () => void;

/** The bits of `window.history` the guard uses, so tests can pass a fake one. */
export interface HistoryPort {
  state(): unknown;
  push(state: Record<string, unknown>): void;
  replace(state: Record<string, unknown>): void;
  back(): void;
}

const MARK = "gymbroBack";

function plain(state: unknown): Record<string, unknown> {
  return state && typeof state === "object" ? { ...(state as Record<string, unknown>) } : {};
}

/** A history entry this module pushed. */
export function isGuard(state: unknown): boolean {
  return plain(state)[MARK] === true;
}

export interface BackStack {
  /** Adds a step on top. The function it returns takes it off (the layer closed), wherever it is in the stack. */
  add(step: BackStep): () => void;
  /** Runs the top step. False when nothing is open. */
  back(): boolean;
  /** How many steps are open. */
  readonly depth: number;
  /** Starts using the browser's history. A guard the page was reloaded on is cleared. */
  attach(history: HistoryPort): void;
  /** The window's popstate, with the state of the entry it landed on. */
  popped(state: unknown): void;
  /** The router finished a page change: a page opened over the guard needs a guard of its own while steps are open. */
  navigated(): void;
}

/** `later` runs a function once the current task is done (setTimeout 0), so closing one sheet to open the next keeps the guard. */
export function createBackStack(later: (run: () => void) => void): BackStack {
  const steps: { id: number; step: BackStep }[] = [];
  let history: HistoryPort | null = null;
  let seq = 0;
  /** The entry on screen is a guard this stack pushed. */
  let armed = false;
  /** This stack called history.back() itself: the next popstate is that, not a Back. */
  let leaving = false;
  let checking = false;

  function arm() {
    if (!history || armed || leaving || !steps.length) return;
    history.push({ ...plain(history.state()), [MARK]: true });
    armed = true;
  }

  function disarm() {
    if (!history || steps.length || !armed) return;
    armed = false;
    if (!isGuard(history.state())) return;
    leaving = true;
    history.back();
  }

  function settle() {
    if (steps.length) {
      arm();
      return;
    }
    if (!armed || checking) return;
    checking = true;
    later(() => {
      checking = false;
      disarm();
    });
  }

  function back(): boolean {
    const top = steps[steps.length - 1];
    if (!top) return false;
    top.step();
    return true;
  }

  return {
    add(step) {
      const id = ++seq;
      steps.push({ id, step });
      settle();
      return () => {
        const at = steps.findIndex((s) => s.id === id);
        if (at < 0) return;
        steps.splice(at, 1);
        settle();
      };
    },
    back,
    get depth() {
      return steps.length;
    },
    attach(port) {
      history = port;
      armed = false;
      leaving = false;
      const state = port.state();
      if (isGuard(state)) {
        const rest = plain(state);
        delete rest[MARK];
        port.replace(rest);
      }
      arm();
    },
    popped(state) {
      if (!history) return;
      if (leaving) {
        // The guard this stack took off. Something may have opened in the meantime.
        leaving = false;
        armed = isGuard(state);
        arm();
        return;
      }
      if (isGuard(state)) {
        // Forward, or Back from a page that opened over a guard. Nothing open: skip the stale entry.
        if (steps.length) {
          armed = true;
          return;
        }
        armed = false;
        leaving = true;
        history.back();
        return;
      }
      if (!armed) {
        arm();
        return;
      }
      // Back from the guard. A layer leaves the stack when its component sees it closed (Vue's next flush), so the
      // guard comes back after that, only if a step is still open.
      armed = false;
      back();
      later(arm);
    },
    navigated() {
      // After the task: the router's popstate listener runs before this one's, and its promises settle in between,
      // so a Back's page change arrives here before `popped` has seen it.
      later(() => {
        if (!history || leaving) return;
        armed = isGuard(history.state());
        arm();
      });
    },
  };
}
