/**
 * How far the on-screen keyboard covers the layout viewport.
 * iOS does not shrink `dvh` for the keyboard, so sheets use this inset.
 */
export function keyboardInset(innerHeight: number, visualHeight: number, offsetTop: number): number {
  if (![innerHeight, visualHeight, offsetTop].every((value) => Number.isFinite(value))) return 0;
  return Math.max(0, Math.round(innerHeight - visualHeight - offsetTop));
}

/**
 * How far iOS has scrolled the view up to show a field over the keyboard (a search at the bottom of a sheet). A sheet
 * moves its top down by this much, so its header stays in sight and its list gets shorter instead. Only while the
 * keyboard is up (`raised`, the layout viewport's height less the visible one): without it the view is where it was.
 * With the field at the very bottom iOS scrolls by the whole keyboard, so the keyboard covers none of the layout
 * viewport (`keyboardInset` is 0) and only `raised` tells that it is up.
 */
export function viewShift(offsetTop: number, raised: number): number {
  if (!Number.isFinite(offsetTop) || !(Math.round(raised) > 0)) return 0;
  return Math.max(0, Math.round(offsetTop));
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

export type SheetName = "weight" | "goal-weight" | "accuracy" | "chooser" | "food" | "copy" | "group" | "recipe" | "recalculate" | "settings" | "notifications" | "nutrient" | "card-pages" | "fan-pages" | "offline" | "exercise" | "exercises" | "workout" | "plan" | "plan-workout" | "training" | "plans" | "import";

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
  /** An exercise's how-to is open over the workout or the library. Esc closes it first, back to that sheet. */
  exerciseOver?: boolean;
  selecting: boolean;
  /** False on setup, before the app shell is available. */
  nav: boolean;
}

export type ShortcutEffect =
  | { effect: "none" }
  | { effect: "prevent"; action: "add" | "quick" | "weight" | "close-copy" | "close-group" | "close-recipe" | "close-card-pages" | "close-fan-pages" | "close-training" | "close-import" | "close-exercise" | "end-select" | "close-sheet" };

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
