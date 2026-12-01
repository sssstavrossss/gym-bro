import { describe, expect, it } from "vitest";
import { holdScroll } from "../src/lib/scrollPlace";

/** A list whose height grows over the first frames, as the timeline's rows come back; it clamps like a real one. */
function list(heights: number[], client = 500) {
  let at = 0;
  let top = 0;
  return {
    get scrollHeight() { return heights[Math.min(at, heights.length - 1)]; },
    get scrollTop() { return top; },
    set scrollTop(y: number) { top = Math.max(0, Math.min(y, this.scrollHeight - client)); },
    next() { at++; },
  };
}

/** Frames run by hand: each tick runs what was asked for, after the list has grown. */
function frames(el: { next(): void }) {
  const queue: (() => void)[] = [];
  return {
    frame: (run: () => void) => { queue.push(run); },
    tick() { el.next(); const run = queue.shift(); run?.(); },
    get waiting() { return queue.length; },
  };
}

describe("holdScroll", () => {
  it("gets back to the place once the rows are back, though the list was too short at first", () => {
    const el = list([500, 900, 1400, 1400, 1400]);
    const f = frames(el);
    holdScroll(el, 700, f.frame);
    expect(el.scrollTop).toBe(0);
    f.tick();
    expect(el.scrollTop).toBe(400);
    f.tick();
    expect(el.scrollTop).toBe(700);
  });

  it("stops once the height has held still for two frames", async () => {
    const el = list([1400]);
    const f = frames(el);
    const hold = holdScroll(el, 300, f.frame);
    f.tick();
    f.tick();
    expect(f.waiting).toBe(0);
    await hold.done;
    expect(el.scrollTop).toBe(300);
  });

  it("leaves the list alone once stopped, as when the person scrolls", async () => {
    const el = list([500, 1400, 1400, 1400]);
    const f = frames(el);
    const hold = holdScroll(el, 700, f.frame);
    f.tick();
    hold.stop();
    await hold.done;
    el.scrollTop = 120;
    f.tick();
    f.tick();
    expect(el.scrollTop).toBe(120);
  });

  it("gives up after its frames even if the height keeps changing", async () => {
    let h = 1000;
    const el = { scrollTop: 0, get scrollHeight() { return (h += 10); } };
    const queue: (() => void)[] = [];
    const hold = holdScroll(el, 50, (run) => { queue.push(run); }, 5);
    let runs = 0;
    while (queue.length) { queue.shift()!(); runs++; }
    expect(runs).toBe(5);
    await hold.done;
  });
});
