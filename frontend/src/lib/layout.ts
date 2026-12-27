/**
 * How far the on-screen keyboard covers the layout viewport.
 * iOS does not shrink `dvh` for the keyboard, so sheets use this inset.
 */
export function keyboardInset(innerHeight: number, visualHeight: number, offsetTop: number): number {
  if (![innerHeight, visualHeight, offsetTop].every((value) => Number.isFinite(value))) return 0;
  return Math.max(0, Math.round(innerHeight - visualHeight - offsetTop));
}

/** A keyboard shorter than this is no keyboard: toolbars and a status bar that comes and goes. */
const KEYBOARD_MIN = 120;

/**
 * Whether the on-screen keyboard is up: the visible part of the screen is shorter than the app's frame (`.app`, 100dvh)
 * by at least a keyboard. Not from `innerHeight`: a Home Screen app on iOS shrinks that with the keyboard too.
 */
export function keyboardRaised(frameHeight: number, visualHeight: number): boolean {
  if (![frameHeight, visualHeight].every((value) => Number.isFinite(value))) return false;
  return frameHeight - visualHeight >= KEYBOARD_MIN;
}

/**
 * Where a sheet sits while the keyboard is up, so it fills the part of the screen that shows: `shift` moves its top
 * down and `bottom` lifts its bottom, both in the sheet frame's own pixels. iOS shows a field at the bottom by scrolling
 * the whole view up, as a pan of the visual viewport in Safari (`viewTop`) or a scroll of the page in a Home Screen
 * app (the frame's `frameTop` goes negative, and iOS reports the same distance as `viewTop` too); either way the sheet follows, so its header stays in sight and its list
 * gets shorter. Measured, not assumed: `frameTop` and `viewTop` are client coordinates of the frame and the visual
 * viewport. With the keyboard down, nothing moves.
 */
export function sheetFit(frameTop: number, frameHeight: number, viewTop: number, viewHeight: number): { shift: number; bottom: number } {
  if (![frameTop, frameHeight, viewTop, viewHeight].every((value) => Number.isFinite(value)) || !keyboardRaised(frameHeight, viewHeight)) {
    return { shift: 0, bottom: 0 };
  }
  // One scroll, reported twice: in a Home Screen app iOS moves the frame up (`frameTop` < 0) and reports the same
  // distance as the visual viewport's `viewTop`. Take the larger, never the sum, or the sheet moves down twice as far.
  const pan = Math.max(0, viewTop, -frameTop);
  return {
    shift: Math.round(pan),
    bottom: Math.max(0, Math.round(frameHeight - viewHeight - pan)),
  };
}

/** Phone < 600, tablet 600–1,023, desktop 1,024–1,279, wide dashboard from 1,280. */
export type ScreenLayout = "phone" | "tablet" | "two" | "three";

export interface LayoutFlags {
  tablet: boolean;
  desktop: boolean;
  wide: boolean;
}

export function screenLayout(width: number): ScreenLayout {
  if (width >= 1280) return "three";
  if (width >= 1024) return "two";
  if (width >= 600) return "tablet";
  return "phone";
}

export function screenLayoutFromFlags(flags: LayoutFlags): ScreenLayout {
  if (flags.wide) return "three";
  if (flags.desktop) return "two";
  if (flags.tablet) return "tablet";
  return "phone";
}

/** Shown in the desktop sidebar. The same keys work on every width. */
export const shortcutHint = "N or / add food · Q quick add · W weight · Esc close";

export type SheetName = "weight" | "goal-weight" | "accuracy" | "chooser" | "food" | "copy" | "group" | "recipe" | "recalculate" | "settings" | "notifications" | "nutrient" | "card-pages" | "fan-pages" | "offline" | "exercise" | "exercises" | "workout" | "plan" | "plan-workout" | "plan-view" | "past-plans" | "training" | "plans" | "plan-import" | "import" | "session-log" | "plan-add" | "plan-scratch" | "block-review" | "life" | "fix" | "stuck" | "cut" | "recap";

export interface ShortcutContext {
  key: string;
  meta: boolean;
  ctrl: boolean;
  alt: boolean;
  composing: boolean;
  /** True while the event target is an editable field. */
  typing: boolean;
  sheet: SheetName | null;
  /** The card pages sheet is open over `sheet`. Esc closes it first. */
  cardPagesOver?: boolean;
  /** The + fan's editor is open over the fan. Esc closes it first, back to the fan. */
  fanPagesOver?: boolean;
  /** Your training is open over Settings. Esc closes it first, back to Settings. */
  trainingOver?: boolean;
  importOver?: boolean;
  /** Life happens' Race is open over an import's check page. Esc closes it first, back to the check page. */
  lifeOver?: boolean;
  /** An exercise's how-to is open over the workout, the library or the month recap. Esc closes it first, back to that sheet. */
  exerciseOver?: boolean;
  /** A block's review is open over the exercise page. Esc closes it first, back to the page. */
  reviewOver?: boolean;
  /** What to try is open over the exercise page. Esc closes it first, back to the page. */
  stuckOver?: boolean;
  selecting: boolean;
  /** False on setup, before the app shell is available. */
  nav: boolean;
}

export type ShortcutEffect =
  | { effect: "none" }
  | { effect: "prevent"; action: "add" | "quick" | "weight" | "close-copy" | "close-group" | "close-recipe" | "close-card-pages" | "close-fan-pages" | "close-training" | "close-import" | "close-life" | "close-review" | "close-stuck" | "close-exercise" | "end-select" | "close-sheet" };

/**
 * N or / opens Add food, Q opens quick add, W logs weight, Esc closes.
 * Letter shortcuts never run while a field is being typed in, or while a sheet is already open.
 * Esc still closes a sheet from inside a field.
 */
export function shortcutEffect(ctx: ShortcutContext): ShortcutEffect {
  if (ctx.composing || ctx.meta || ctx.ctrl || ctx.alt) return { effect: "none" };
  if (ctx.key === "Escape") {
    if (ctx.sheet && ctx.cardPagesOver) return { effect: "prevent", action: "close-card-pages" };
    if (ctx.sheet && ctx.fanPagesOver) return { effect: "prevent", action: "close-fan-pages" };
    if (ctx.sheet && ctx.trainingOver) return { effect: "prevent", action: "close-training" };
    if (ctx.sheet && ctx.importOver) return { effect: "prevent", action: "close-import" };
    if (ctx.sheet && ctx.lifeOver) return { effect: "prevent", action: "close-life" };
    if (ctx.stuckOver) return { effect: "prevent", action: "close-stuck" };
    if (ctx.sheet && ctx.reviewOver) return { effect: "prevent", action: "close-review" };
    if (ctx.sheet && ctx.exerciseOver) return { effect: "prevent", action: "close-exercise" };
    if (ctx.sheet === "copy") return { effect: "prevent", action: "close-copy" };
    if (ctx.sheet === "group") return { effect: "prevent", action: "close-group" };
    if (ctx.sheet === "recipe") return { effect: "prevent", action: "close-recipe" };
    if (!ctx.sheet && ctx.selecting) return { effect: "prevent", action: "end-select" };
    if (!ctx.sheet) return { effect: "none" };
    return { effect: "prevent", action: "close-sheet" };
  }
  if (ctx.typing || ctx.sheet || !ctx.nav) return { effect: "none" };
  const key = ctx.key.toLowerCase();
  if (key === "n" || key === "/") return { effect: "prevent", action: "add" };
  if (key === "q") return { effect: "prevent", action: "quick" };
  if (key === "w") return { effect: "prevent", action: "weight" };
  return { effect: "none" };
}

/** Editable fields. Buttons and links are not typing, so a shortcut may still run. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  if (target.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']") != null) return true;
  const role = target.getAttribute("role");
  return role === "textbox" || role === "searchbox";
}
