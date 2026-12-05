// Text widths as a chart draws them, for laying out labels before they're drawn (the folded gaps' dates, the dates
// row). Measured again once the app's font has loaded: in the fallback font, labels came out narrower than they draw
// and could touch.
import { ref } from "vue";

/** Bumped when the fonts are ready; a computed that reads it lays out again then. */
export const fontsReady = ref(0);
if (typeof document !== "undefined") void document.fonts?.ready.then(() => { fontsReady.value++; });

let context: CanvasRenderingContext2D | null | undefined;
/** The width in px of `text` at `size` px in the body font (a rough guess where there's no canvas). */
export function textWidth(text: string, size = 10.5): number {
  void fontsReady.value;
  if (context === undefined) context = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  if (!context) return text.length * size * 0.57;
  context.font = `${size}px ${getComputedStyle(document.body).fontFamily}`;
  return context.measureText(text).width;
}
