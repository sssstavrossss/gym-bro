import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdLift, type PressEvent, type PressTarget } from "../src/lib/holdLift";

class Target implements PressTarget {
  listeners = new Map<string, Set<(event: PressEvent) => void>>();
  addEventListener(type: string, listener: (event: PressEvent) => void) { (this.listeners.get(type) ?? this.listeners.set(type, new Set()).get(type)!).add(listener); }
  removeEventListener(type: string, listener: (event: PressEvent) => void) { this.listeners.get(type)?.delete(listener); }
  send(type: string, event: Partial<PressEvent>) { for (const listener of [...(this.listeners.get(type) ?? [])]) listener({ pointerId: 1, pointerType: "touch", clientX: 0, clientY: 0, button: 0, type, ...event }); }
  get count() { return [...this.listeners.values()].reduce((sum, each) => sum + each.size, 0); }
}
const down = (pointerType = "touch", x = 100, y = 100): PressEvent => ({ pointerId: 1, pointerType, clientX: x, clientY: y, button: 0 });

describe("holdLift", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const make = () => {
    const target = new Target();
    const lifts: unknown[][] = [];
    const cues: (string | null)[] = [];
    const hold = holdLift<string>({ ms: 300, target, lift: (...args) => lifts.push(args), pressing: (what) => cues.push(what) });
    return { target, lifts, cues, hold };
  };

  it("lifts what's held still once the time is up, where the press was, and the click after it isn't a tap", () => {
    const { target, lifts, cues, hold } = make();
    hold.press("bench", down());
    target.send("pointermove", { clientX: 104, clientY: 103 });
    vi.advanceTimersByTime(299);
    expect(lifts).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(lifts).toEqual([["bench", 100, 100, true]]);
    expect(cues).toEqual(["bench", null]);
    expect(target.count).toBe(0);
    expect(hold.tap()).toBe(false);
    expect(hold.tap()).toBe(true);
  });

  it("lets a finger that moves first scroll: nothing lifts, and its click is a tap", () => {
    const { target, lifts, hold } = make();
    hold.press("bench", down());
    target.send("pointermove", { clientX: 100, clientY: 80 });
    vi.advanceTimersByTime(1000);
    expect(lifts).toEqual([]);
    expect(target.count).toBe(0);
    expect(hold.tap()).toBe(true);
  });

  it("lifts at once when a mouse pulls past 8 px, where the pointer is", () => {
    const { target, lifts, hold } = make();
    hold.press("row", down("mouse"));
    target.send("pointermove", { pointerType: "mouse", clientX: 100, clientY: 90 });
    expect(lifts).toEqual([["row", 100, 90, false]]);
  });

  it("does nothing on a quick tap, another pointer or another button", () => {
    const { target, lifts, hold } = make();
    hold.press("bench", { ...down(), button: 2 });
    expect(target.count).toBe(0);
    hold.press("bench", down());
    target.send("pointermove", { pointerId: 2, clientX: 0, clientY: 0 });
    target.send("pointerup", {});
    vi.advanceTimersByTime(1000);
    expect(lifts).toEqual([]);
    expect(hold.tap()).toBe(true);
  });
});
