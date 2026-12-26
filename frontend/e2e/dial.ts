import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page } from "@playwright/test";

// A number picked over the screen (README, *Picking a number*), as a test drives it: tap the number, type it, Enter, on
// the number keys or, in a tab that has it back (`beforeKeys`), the number wheel. A live workout's set is on the set dock instead (README, *Logging a workout*): its strip for the number, typed the same way.
// Not a spec: the specs that log sets import it.

/** The number wheel back in place of the keys, in this page's tab (lib/pickers.ts keeps both). Before `goto`. */
export async function beforeKeys(page: Page): Promise<void> {
  await page.addInitScript(() => sessionStorage.setItem("gymbro-pickers", "before"));
}

/** `part` has no accessibility slip. The one to look for on the keys: a spoken name without the words the number shows ("62.5 kg"). */
export async function expectAccessible(page: Page, part: string): Promise<void> {
  // Half way in, it is see-through and its colours look too faint.
  await expect(page.locator(".sheet-enter-active, .keys-enter-active")).toHaveCount(0);
  const { violations } = await new AxeBuilder({ page }).include(part).analyze();
  expect(violations.map((slip) => `${slip.id}: ${slip.nodes.map((node) => node.html.slice(0, 200)).join(" ;; ")}`)).toEqual([]);
}

/** Taps the number keys in `scope`, one by one: "824", or names for the others (["6", "4", "0", "next"]). */
export async function tapKeys(scope: Page | Locator, keys: string | readonly string[]): Promise<void> {
  for (const key of keys) await scope.locator(`[data-number-keys] [data-key="${key}"]`).click();
}

/** Picks `value` for the button `target` (a set's kg, reps, time…), typed as a keyboard would: "62.5", or "130" for 1:30. */
export async function pick(page: Page, target: Locator, value: number | string): Promise<void> {
  const cell = await target.getAttribute("data-cell");
  const row = target.locator("xpath=ancestor::*[@data-set-state][1]");
  const live = cell != null && (await page.locator("[data-workout-end], [data-past-workout], [data-set-panel]").count()) > 0;
  if (live && cell) {
    await pickOnDock(page, row, cell.slice(cell.lastIndexOf("-") + 1), value);
    return;
  }
  await target.click();
  const typed = String(value);
  // One of a row that stays on its screen with its keys (Quick add's four numbers).
  if ((await target.getAttribute("data-cell-num")) !== null) {
    await tapKeys(target.locator("xpath=ancestor::*[@data-number-tray][1]"), typed);
    return;
  }
  // Over the screen, or at the bottom of the form the number is in.
  const keys = page.locator("[data-number-popup], [data-recipe-keys], [data-plan-keys]");
  const dial = page.locator("[data-dial]");
  await expect(keys.locator("[data-cell-num]:focus").or(dial.locator("[data-dial-track]:focus"))).toHaveCount(1);
  if (await keys.count()) {
    await page.keyboard.type(typed);
    await page.keyboard.press("Enter");
    await expect(keys).toHaveCount(0);
    return;
  }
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

/**
 * A live set's number on the dock: the dock brought to its row (a tap on the row; on the row it's on already, nothing),
 * on the strips, the number typed into its strip, then the dock hidden, as the wheel closes after Enter.
 */
export async function pickOnDock(page: Page, row: Locator, field: string, value: number | string): Promise<void> {
  const panel = page.locator("[data-set-panel]");
  if ((await row.getAttribute("data-docked")) === null) {
    if (await page.locator("[data-set-mini-open]").count()) await page.locator("[data-set-mini-open]").click();
    if ((await row.getAttribute("data-docked")) === null) await row.locator("[data-cell]").first().click();
  }
  await expect(panel).toBeVisible();
  if (await panel.locator("[data-dock-pad]").count()) await panel.locator('[data-set-picker="strips"]').click();
  const strip = panel.locator(`[data-dock-field="${field}"]`);
  await strip.focus();
  const typed = String(value);
  await page.keyboard.type(typed);
  // As the strip reads it (lib/dial typedValue): a time's digits are h:mm:ss from the right ("130" is 1:30).
  const digits = typed.replace(/\D/g, "").padStart(6, "0");
  const expected = field === "seconds" ? Number(digits.slice(0, 2)) * 3600 + Number(digits.slice(2, 4)) * 60 + Number(digits.slice(4)) : Number.parseFloat(typed);
  await expect(strip).toHaveAttribute("aria-valuenow", String(expected));
  await page.keyboard.press("Enter");
  await panel.locator("[data-dock-hide]").click();
  await expect(panel).toHaveCount(0);
}

/** The set on the timeline: `[data-set]` of an exercise (by its id), by index. */
export function setRow(scope: Page | Locator, exerciseId: string, index: number): Locator {
  return scope.locator(`[data-set="${index}"][data-exercise="${exerciseId}"]`);
}

/** A form's number (`NumberField`, README *Picking a number*), by its label: typed with a keyboard, picked on the keys on a touch screen. */
export function numberField(page: Page, label: string): Locator {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return page.getByRole("textbox", { name: label, exact: true }).or(page.getByRole("button", { name: new RegExp(`^${escaped}, `) }));
}

/** Enters `value` in the form's number `label`, the way the device would: fill the field, or pick it on the keys. */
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
