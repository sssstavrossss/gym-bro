import { describe, expect, it } from "vitest";
import { createBackStack, isGuard, isSpent, type HistoryPort } from "../src/lib/backStack";

/** A session history like the browser's: push drops Forward, and back() lands later, as a popstate. */
function fakeHistory(start: Record<string, unknown> = { position: 0 }) {
  const entries: Record<string, unknown>[] = [start];
  let at = 0;
  let pending = 0;
  const port: HistoryPort = {
    state: () => entries[at],
    push(state) {
      entries.splice(at + 1);
      entries.push(state);
      at += 1;
    },
    replace(state) {
      entries[at] = state;
    },
    back() {
      pending += 1;
    },
  };
  return {
    port,
    entries,
    get at() {
      return at;
    },
    /** The router's own push: a new page, without the mark. */
    route(state: Record<string, unknown>) {
      port.push(state);
    },
    /** Delivers back() calls the stack made itself, one popstate each. */
    traverse(onPop: (state: unknown) => void) {
      while (pending > 0) {
        pending -= 1;
        at -= 1;
        onPop(entries[at]);
      }
    },
    /** The user's Back or Forward. */
    go(delta: number, onPop: (state: unknown) => void) {
      at += delta;
      onPop(entries[at]);
    },
  };
}

function setup() {
  const queue: (() => void)[] = [];
  const stack = createBackStack((run) => queue.push(run));
  const history = fakeHistory();
  stack.attach(history.port);
  const pop = (state: unknown) => stack.popped(state);
  /** Runs what waited for the task to end. */
  const later = () => {
    while (queue.length) queue.shift()!();
  };
  /** That, then the popstates it caused. */
  const tick = () => {
    later();
    history.traverse(pop);
  };
  return { stack, history, pop, later, tick };
}

describe("back stack", () => {
  it("runs the newest step, and says when nothing was open", () => {
    const { stack } = setup();
    const ran: string[] = [];
    stack.add(() => ran.push("sheet"));
    stack.add(() => ran.push("wheel"));
    expect(stack.back()).toBe(true);
    expect(ran).toEqual(["wheel"]);
    const fresh = createBackStack(() => undefined);
    expect(fresh.back()).toBe(false);
  });

  it("takes a step off wherever it is", () => {
    const { stack } = setup();
    const ran: string[] = [];
    const sheet = stack.add(() => ran.push("sheet"));
    stack.add(() => ran.push("over"));
    sheet();
    sheet();
    expect(stack.depth).toBe(1);
    stack.back();
    expect(ran).toEqual(["over"]);
  });

  it("pushes one guard for any number of steps", () => {
    const { stack, history } = setup();
    for (let i = 0; i < 12; i++) stack.add(() => undefined);
    expect(history.entries).toHaveLength(2);
    expect(isGuard(history.port.state())).toBe(true);
    expect(history.port.state()).toMatchObject({ position: 0 });
  });

  it("goes back one step per Back, ten deep, then back a page as usual", () => {
    const { stack, history, pop, tick } = setup();
    const removers: (() => void)[] = [];
    let screens = 10;
    // One sheet whose step goes back a screen at a time, then closes it.
    const step = () => {
      screens -= 1;
      if (screens === 0) removers.pop()!();
    };
    removers.push(stack.add(step));
    for (let i = 9; i >= 0; i--) {
      history.go(-1, pop);
      tick();
      expect(screens).toBe(i);
      expect(isGuard(history.port.state())).toBe(i > 0);
    }
    expect(stack.depth).toBe(0);
    expect(history.entries.slice(0, history.at + 1)).toHaveLength(1);
  });

  it("marks the guard spent when the app closes the last step, and never calls back() itself", () => {
    const { stack, history, pop, tick } = setup();
    let backs = 0;
    const real = history.port.back;
    history.port.back = () => {
      backs += 1;
      real();
    };
    const close = stack.add(() => undefined);
    close();
    tick();
    expect(backs).toBe(0);
    expect(history.at).toBe(1);
    expect(isSpent(history.port.state())).toBe(true);
    // Back from it lands on the same page, so it goes on to the page before: one press.
    history.go(-1, pop);
    expect(backs).toBe(1);
  });

  it("reuses a spent entry, so there is never more than one extra", () => {
    const { stack, history, pop, tick } = setup();
    for (let i = 0; i < 5; i++) {
      stack.add(() => undefined)();
      tick();
    }
    const ran: string[] = [];
    stack.add(() => ran.push("sheet"));
    expect(history.entries).toHaveLength(2);
    expect(isGuard(history.port.state())).toBe(true);
    history.go(-1, pop);
    tick();
    expect(ran).toEqual(["sheet"]);
  });

  it("keeps the guard when one sheet closes as the next opens", () => {
    const { stack, history, tick } = setup();
    const first = stack.add(() => undefined);
    first();
    stack.add(() => undefined);
    tick();
    expect(history.at).toBe(1);
    expect(isGuard(history.port.state())).toBe(true);
  });

  it("leaves a guard under a page opened from a sheet, and Back onto it shows that page with nothing to undo", () => {
    const { stack, history, pop, tick } = setup();
    const ran: string[] = [];
    const close = stack.add(() => ran.push("sheet"));
    // A button in the sheet opens a page and closes the sheet.
    history.route({ position: 1, page: "train" });
    stack.navigated();
    close();
    tick();
    expect(history.at).toBe(2);
    history.go(-1, pop);
    tick();
    expect(ran).toEqual([]);
    expect(isSpent(history.port.state())).toBe(true);
    // The next Back goes on past the page under it.
    history.go(-1, pop);
    tick();
    expect(history.at).toBe(-1);
  });

  it("guards a page opened while a sheet stays open", () => {
    const { stack, history, pop, later, tick } = setup();
    const ran: string[] = [];
    stack.add(() => ran.push("sheet"));
    history.route({ position: 1, page: "train" });
    stack.navigated();
    later();
    expect(isGuard(history.port.state())).toBe(true);
    expect(history.port.state()).toMatchObject({ page: "train" });
    history.go(-1, pop);
    tick();
    expect(ran).toEqual(["sheet"]);
  });

  it("does nothing on Forward onto a guard while the step is still open", () => {
    const { stack, history, pop, tick } = setup();
    const ran: string[] = [];
    stack.add(() => ran.push("sheet"));
    history.go(-1, pop);
    tick();
    expect(ran).toEqual(["sheet"]);
    // The step stayed (an inner screen went back), so the guard came back; Forward from here has nowhere to go.
    expect(isGuard(history.port.state())).toBe(true);
  });

  it("gets Back right when the router hears the popstate first", () => {
    const { stack, history, pop, tick } = setup();
    let screens = 2;
    stack.add(() => {
      screens -= 1;
    });
    for (const left of [1, 0]) {
      // The router's listener runs first and finishes its page change before this stack's listener runs.
      history.go(-1, () => stack.navigated());
      pop(history.port.state());
      tick();
      expect(screens).toBe(left);
      expect(history.entries).toHaveLength(2);
      expect(isGuard(history.port.state())).toBe(true);
    }
  });

  it("counts a guard the page was reloaded on as spent", () => {
    const history = fakeHistory({ position: 3, gymbroBack: true });
    const stack = createBackStack(() => undefined);
    stack.attach(history.port);
    expect(history.port.state()).toEqual({ position: 3, gymbroBack: "spent" });
  });
});
