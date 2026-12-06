import { expect, type Locator } from "@playwright/test";

// The food amount screen's tape (README, *The amount screen*): on a phone the amount is set by sliding
// the tape or tapping a fast button under it. Not a spec: the specs that set an amount import it.

/** The tape, a slider named "Amount tape, g" (or ml, oz, or the size word for a food with no weight). */
export function amountTape(screen: Locator): Locator {
  return screen.locator("[data-amount-tape]");
}

/** The amount shown in the amount box. */
export function amountShown(screen: Locator): Locator {
  return screen.locator("[data-amount-box] [data-amount-pick]");
}

/** The fast buttons under the tape. */
export function fastAmounts(screen: Locator): Locator {
  return screen.locator("[data-amount-tray]").getByRole("group", { name: "Quick amounts" });
}

/** Slides the tape to a value with its keys: Page Up/Down a big step, arrows a tick, as a keyboard user would. */
export async function slideTo(screen: Locator, value: number): Promise<void> {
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
