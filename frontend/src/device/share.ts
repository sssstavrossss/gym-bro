/**
 * The device side of sharing a plan (docs/training.md → Sharing a plan): the phone's share sheet for a link, the
 * clipboard for text. The rest of the app only calls these two, so a native shell swaps what's inside and nothing else
 * changes.
 *
 * In the browser:
 * - `sendLink` opens the share sheet (`navigator.share`) on a phone or tablet, where there's one and a finger to use
 *   it; on a computer, or when there's no share sheet, it copies the link. It says which, so the toast can.
 * - Closing the share sheet without picking anything isn't an error: nothing happens.
 * - `copyText` uses the clipboard, or, where that's blocked, a hidden text box and the old copy command.
 *
 * Native (Capacitor), when it comes:
 * - `sendLink`: Share.share({ title, url }) from @capacitor/share.
 * - `copyText`: Clipboard.write({ string: text }) from @capacitor/clipboard.
 */

/** What sending a link did: the share sheet opened (and was used or closed), or the link was copied, or neither. */
export type SendResult = "shared" | "copied" | "failed";

/** Whether this device has a share sheet worth opening: a phone or tablet with one. */
function hasShareSheet(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function") return false;
  return typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
}

/** Puts text on the clipboard. False when the browser wouldn't. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older Safari, or a page not focused: the old way, through a text box out of sight.
    try {
      const box = document.createElement("textarea");
      box.value = text;
      box.setAttribute("readonly", "");
      box.style.position = "fixed";
      box.style.opacity = "0";
      document.body.appendChild(box);
      box.select();
      const done = document.execCommand("copy");
      box.remove();
      return done;
    } catch {
      return false;
    }
  }
}

/** Sends a link: the phone's share sheet, else the clipboard. */
export async function sendLink(url: string, title: string): Promise<SendResult> {
  if (hasShareSheet()) {
    try {
      await navigator.share({ title, url });
      return "shared";
    } catch (error) {
      // Closed without picking: that's a choice, not a failure.
      if (error instanceof DOMException && error.name === "AbortError") return "shared";
    }
  }
  return (await copyText(url)) ? "copied" : "failed";
}
