import { keyboardRaised } from "./layout";

/**
 * Puts the page back to its top once a phone's keyboard has gone. iOS scrolls the whole page up to show a field over its
 * keyboard, and a Home Screen app can keep that scroll for touches afterwards: everything is drawn in its place, but a
 * tap lands away from the finger, so the number keys give another key, until the app is started again (WebKit bug
 * 254861). The page never scrolls by itself (`.app` is as tall as the screen, and scrolls inside), so its top is always
 * right. Checked a frame later: when the viewport says it changed, its height can still be the old one. Zoomed in, the
 * page stays where the person moved it.
 */
export function keepPageAtTop(view: Window, page: Document): void {
  const settle = () => view.requestAnimationFrame(() => {
    if ((view.visualViewport?.scale ?? 1) > 1) return;
    const frame = page.querySelector(".app")?.getBoundingClientRect().height ?? view.innerHeight;
    if (!keyboardRaised(frame, view.visualViewport?.height ?? frame)) view.scrollTo(0, 0);
  });
  view.visualViewport?.addEventListener("resize", settle);
  // From one field to the next the keyboard stays, and iOS is scrolling to the new one.
  page.addEventListener("focusout", (event) => {
    if (!(event.relatedTarget as Element | null)?.matches("input, textarea")) settle();
  });
}
