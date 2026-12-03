import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { addDays } from "../src/lib/dates";
import { useChartWindow } from "../src/lib/useChartWindow";

const TODAY = "2026-11-27";
const history = (count: number) => Array.from({ length: count }, (_, i) => ({ date: addDays(TODAY, i - count + 1) }));

/** Frames run when flushed, so a test can see what one frame does. */
let frames: FrameRequestCallback[] = [];
function flush() {
  const run = frames;
  frames = [];
  for (const callback of run) callback(0);
}
beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal("cancelAnimationFrame", () => { frames = []; });
});
afterEach(() => vi.unstubAllGlobals());

describe("chart window", () => {
  it("shows the range's days ending today, with their dates", () => {
    const win = useChartWindow(() => history(400), ref("30d"));
    expect(win.length.value).toBe(30);
    expect(win.stripSpanDays.value).toBe(365);
    expect(win.last.value).toBe(TODAY);
    expect(win.first.value).toBe(addDays(TODAY, -29));
    expect(win.periodText.value).toBe("29 Oct – 27 Nov");
  });

  it("moves at most once a frame, to the last place asked, then runs the follow-up", () => {
    const win = useChartWindow(() => history(400), ref("30d"));
    const after = vi.fn();
    win.moveTo(3);
    win.moveTo(10, after);
    expect(win.shownOffset.value).toBe(0);
    expect(frames).toHaveLength(1);
    flush();
    expect(win.shownOffset.value).toBe(10);
    expect(win.last.value).toBe(addDays(TODAY, -10));
    expect(after).toHaveBeenCalledOnce();
  });

  it("keeps a move but drops its follow-up when the finger lifts first", () => {
    const win = useChartWindow(() => history(400), ref("30d"));
    const after = vi.fn();
    win.moveTo(5, after);
    win.dropAfterMove();
    flush();
    expect(win.shownOffset.value).toBe(5);
    expect(after).not.toHaveBeenCalled();
  });

  it("stops at the strip's ends", () => {
    const win = useChartWindow(() => history(400), ref("30d"));
    win.moveTo(1000);
    flush();
    expect(win.shownOffset.value).toBe(365 - 30);
    win.moveTo(-4);
    flush();
    expect(win.shownOffset.value).toBe(0);
  });

  it("keeps the same stretch in view across ranges, and comes back to now", () => {
    const range = ref("30d");
    const win = useChartWindow(() => history(400), range);
    win.moveTo(40);
    flush();
    // The middle: 40 + 14.5 days back.
    win.setRange("7d");
    expect(range.value).toBe("7d");
    expect(win.shownOffset.value).toBe(Math.round(54.5 - 3));
    win.setRange("30d");
    expect(win.shownOffset.value).toBe(40);
    win.backToNow();
    expect(win.shownOffset.value).toBe(0);
    win.setRange("7d");
    expect(win.shownOffset.value).toBe(0);
  });

  it("shows everything on All, and the dates scrolled into view when it scrolls", () => {
    const range = ref("30d");
    const win = useChartWindow(() => history(400), range);
    win.moveTo(40);
    flush();
    win.setRange("all");
    expect(win.length.value).toBe(400);
    expect(win.shownOffset.value).toBe(0);
    win.span.value = { from: "2026-06-01", to: "2026-11-27" };
    expect(win.periodText.value).toBe("1 Jun – 27 Nov");
  });

  it("fits a short history", () => {
    const win = useChartWindow(() => history(12), ref("90d"));
    expect(win.length.value).toBe(12);
    expect(win.days.value).toHaveLength(12);
    win.moveTo(5);
    flush();
    expect(win.shownOffset.value).toBe(0);
  });
});
