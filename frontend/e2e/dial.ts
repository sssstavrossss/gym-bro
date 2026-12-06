import { expect, type Locator, type Page } from "@playwright/test";

// The number wheel (README, *Picking a number*), as a test drives it: tap the number, type it, Enter.
// Not a spec: the specs that log sets import it.

/** Picks `value` for the button `target` (a set's kg, reps, time…), typed as a keyboard would: "62.5", or "130" for 1:30. */
export async function pick(page: Page, target: Locator, value: number | string): Promise<void> {
  await target.click();
  const dial = page.locator("[data-dial]");
  await expect(dial.locator("[data-dial-track]")).toBeFocused();
  const typed = String(value);
  await page.keyboard.type(typed);
  // The wheel has moved to it: a clock's digits (1:30 for "130"), else the same number (70.0 for "70").
  const digits = typed.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  await expect.poll(async () => {
    const shown = await dial.locator("[data-dial-value]").innerText();
    if (shown.includes(":")) return shown.replace(/\D/g, "").replace(/^0+(?=\d)/, "") === digits;
    return Number.parseFloat(shown.replace(/[^\d.½]/g, "").replace("½", ".5")) === Number.parseFloat(typed);
  }).toBe(true);
  await page.keyboard.press("Enter");
  await expect(dial).toHaveCount(0);
}

/** The set on the timeline: `[data-set]` of an exercise (by its id), by index. */
export function setRow(scope: Page | Locator, exerciseId: string, index: number): Locator {
  return scope.locator(`[data-set="${index}"][data-exercise="${exerciseId}"]`);
}

/** A form's number (`NumberField`, README *Picking a number*), by its label: typed with a keyboard, picked on the wheel on a touch screen. */
export function numberField(page: Page, label: string): Locator {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return page.getByRole("textbox", { name: label, exact: true }).or(page.getByRole("button", { name: new RegExp(`^${escaped}, `) }));
}

/** Enters `value` in the form's number `label`, the way the device would: fill the field, or pick it on the wheel. */
export async function enterNumber(page: Page, label: string, value: number | string): Promise<void> {
  const target = numberField(page, label);
  await expect(target).toBeVisible();
  if ((await target.getAttribute("data-number-pick")) === null) await target.fill(String(value));
  else await pick(page, target, String(value).replace(",", "."));
}

/**
 * Turns the wheel set into a sheet (`InlineDial`, the weigh-in on a touch screen) to `value` with ← and →: on its
 * biggest step first, then finer, as the step chips go. The number is the sheet's as it turns.
 */
export async function turnTo(scope: Locator, value: number): Promise<void> {
  const dial = scope.locator("[data-inline-dial]");
  const track = dial.getByRole("slider");
  const now = async () => Number(await track.getAttribute("aria-valuenow"));
  const settled = () => track.evaluate((node) => Math.abs(node.scrollLeft / 40 - Math.round(node.scrollLeft / 40)) < 0.05);
  const chips = dial.getByRole("group", { name: "Step" }).locator("button.chip");
  const steps = (await chips.allInnerTexts()).map((text, index) => ({ step: Number.parseFloat(text), index })).sort((a, b) => b.step - a.step);
  for (const { step, index } of steps) {
    await chips.nth(index).click();
    await track.focus();
    for (let n = 0; n < 60; n++) {
      const at = await now();
      if (Math.abs(value - at) < step - 1e-9) break;
      await track.press(value > at ? "ArrowRight" : "ArrowLeft");
      await expect.poll(now).not.toBe(at);
      await expect.poll(settled).toBe(true);
    }
  }
  await expect(track).toHaveAttribute("aria-valuenow", String(value));
}
