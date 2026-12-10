// Hold a chart card's chart about a quarter second, then drag: the window follows the finger a day at a time, with the
// day under it read out. Touch events, so a quick swipe stays the pages' and a held drag can take the touch from them.
import { ref } from "vue";
import { columnOf, Y_AXIS } from "./chartColumn";
import { dayIndexAt } from "./progressWindow";
import type { ChartWindow } from "./useChartWindow";

export const HOLD_MS = 260;
/** The y labels' column before it's fitted to its labels (`lib/chartColumn.ts`). */
export const Y_COLUMN = Y_AXIS.fallback;
/** The plot's height, under the dates row (ChartFrame.vue). */
export const PLOT_H = 140;

export interface Readout { x: number; label: number; text: string; date: string }

/**
 * `read` turns the day under the finger (its index in the window) into the readout's words and the day to mark;
 * `holdable` says when the chart can be held (not while All scrolls sideways itself).
 */
export function useChartHold(win: ChartWindow, read: (page: string, index: number) => { date: string; text: string } | null, holdable: () => boolean) {
  const held = ref(false);
  const readout = ref<Readout | null>(null);
  let hold: null | { x: number; y: number; lastX: number; timer: number; active: boolean; from: number; el: HTMLElement; page: string; track: HTMLElement | null } = null;

  function readAt(el: HTMLElement, clientX: number, page: string) {
    const rect = el.getBoundingClientRect();
    const plot = rect.width - columnOf(el);
    const x = Math.max(0, Math.min(plot - 1, clientX - rect.left));
    const found = read(page, dayIndexAt(x, plot, win.days.value.length));
    if (!found) return;
    // The pill stays inside the plot; the line marks the day.
    readout.value = { x, label: Math.max(64, Math.min(plot - 64, x)), date: found.date, text: found.text };
  }
  function start(event: TouchEvent, page: string) {
    if (!holdable() || event.touches.length !== 1) return;
    const el = event.currentTarget as HTMLElement;
    const point = event.touches[0];
    const timer = window.setTimeout(() => {
      if (!hold) return;
      hold.active = true;
      hold.from = win.shownOffset.value;
      held.value = true;
      // The touch is the chart's now: the pages stop tracking it, and can't scroll until it ends.
      hold.track?.dispatchEvent(new Event("touchcancel"));
      if (hold.track) hold.track.style.overflowX = "hidden";
      navigator.vibrate?.(8);
      readAt(el, hold.lastX, page);
    }, HOLD_MS);
    hold = { x: point.clientX, y: point.clientY, lastX: point.clientX, active: false, from: win.shownOffset.value, el, page, track: el.closest(".track"), timer };
  }
  function move(event: TouchEvent) {
    if (!hold) return;
    const point = event.touches[0];
    const dx = point.clientX - hold.x;
    hold.lastX = point.clientX;
    if (!hold.active) {
      // Moved before the hold: a swipe or a scroll, not a hold.
      if (Math.hypot(dx, point.clientY - hold.y) > 8) end();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const { el, page } = hold;
    const plot = el.getBoundingClientRect().width - columnOf(el);
    // Drag right to see earlier days, as if pulling the chart along.
    if (win.length.value >= win.history.value) readAt(el, point.clientX, page);
    else win.moveTo(hold.from + dx / (plot / win.length.value), () => readAt(el, point.clientX, page));
  }
  function end() {
    if (!hold) return;
    clearTimeout(hold.timer);
    if (hold.active) {
      if (hold.track) hold.track.style.overflowX = "";
      held.value = false;
      readout.value = null;
      // Lifted, the pill stays gone.
      win.dropAfterMove();
    }
    hold = null;
  }
  function lift(event: TouchEvent) {
    if (hold?.active) event.stopPropagation();
    end();
  }
  const wired = new WeakSet<HTMLElement>();
  /** A function ref for a page's chart: wires the hold to it once. */
  function chartRef(page: string) {
    return (el: unknown) => {
      if (!(el instanceof HTMLElement) || wired.has(el)) return;
      wired.add(el);
      el.addEventListener("touchstart", (event) => start(event, page), { passive: true });
      el.addEventListener("touchmove", move, { passive: false });
      el.addEventListener("touchend", lift);
      el.addEventListener("touchcancel", lift);
      el.addEventListener("contextmenu", (event) => { if (hold) event.preventDefault(); });
    };
  }
  return { held, readout, chartRef, end };
}
