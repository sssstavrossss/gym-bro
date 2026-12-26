import { expect, type Locator } from "@playwright/test";
import { tapKeys } from "./dial";

// A food's amount (README, *The amount screen*): on a phone it is typed on the number keys, or picked by a button over
// them; with a keyboard there is a field with the tape under it. A tab with the pickers before the keys (`beforeKeys` in
// dial.ts) has the keypad and the tape. Not a spec: the specs that set an amount import it.

/** Sets the amount the way the screen does: on the number keys, or by sliding the tape. */
export async function setAmount(screen: Locator, value: number): Promise<void> {
  await expect(screen.locator("[data-amount-box]")).toBeVisible();
  if ((await screen.locator("[data-number-keys]").count()) === 0) return slideTo(screen, value);
  await tapKeys(screen, String(value));
  await expect(amountShown(screen)).toHaveText(String(value));
}

/** The tape, a slider named "Amount tape, g" (or ml, oz, or the size word for a food with no weight). */
export function amountTape(screen: Locator): Locator {
  return screen.locator("[data-amount-tape]");
}

/** The amount shown in the amount box. */
export function amountShown(screen: Locator): Locator {
  return screen.locator("[data-amount-box] [data-amount-pick]");
}

/** The fast buttons, over the keys or under the tape. */
export function fastAmounts(screen: Locator): Locator {
  return screen.locator("[data-amount-tray]").getByRole("group", { name: "Quick amounts" });
}

/** The keypad from before the keys. */
export function amountKeypad(screen: Locator): Locator {
  return screen.locator("[data-amount-keypad]");
}

/** Types an amount on the keypad, key by key: the first press replaces the amount. */
export async function typeOnKeypad(screen: Locator, text: string): Promise<void> {
  for (const key of text) await amountKeypad(screen).locator(`[data-key="${key}"]`).click();
}

/**
 * Picks the tape on a phone from before the keys, where the keypad is the default. It's saved on the account, so the next amount screens open
 * on the tape too. With a keyboard there is no switch: the tape is always under the field.
 */
export async function useTape(screen: Locator): Promise<void> {
  // The amount screen is up before its pickers are counted: a slow page would look like one with no switch.
  await expect(screen.locator("[data-amount-box]")).toBeVisible();
  const tape = screen.locator('[data-food-picker="tape"]');
  if ((await tape.count()) > 0 && (await tape.getAttribute("aria-checked")) !== "true") await tape.click();
  await expect(amountTape(screen)).toBeVisible();
}

/** Slides the tape to a value with its keys: Page Up/Down a big step, arrows a tick, as a keyboard user would. */
export async function slideTo(screen: Locator, value: number): Promise<void> {
  await useTape(screen);
  const tape = amountTape(screen);
  await tape.focus();
  const now = async () => Number(await tape.getAttribute("aria-valuenow"));
  for (let i = 0; i < 400 && (await now()) !== value; i++) {
    const at = await now();
    const before = at;
    await tape.press(at < value ? "ArrowRight" : "ArrowLeft");
    await expect.poll(now).not.toBe(before);
    const after = await now();
    // Overshot: the value isn't on a tick.
    if ((before < value && after > value) || (before > value && after < value)) break;
  }
  await expect(tape).toHaveAttribute("aria-valuenow", String(value));
}
