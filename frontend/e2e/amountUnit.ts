import { expect, type Locator, type Page } from "@playwright/test";

// The amount screen's unit (README, *The amount screen*): the word after the amount opens a menu of the
// units, and Add a serving. Not a spec: the specs that pick a unit import it.

/** The unit word in the amount box, as a menu button: its text is the unit chosen ("g", "stk", "slice"). */
export function unitWord(screen: Locator): Locator {
  return screen.locator("[data-amount-unit]");
}

/** Opens the unit menu and returns it. Esc closes it. */
export async function unitMenu(page: Page, screen: Locator): Promise<Locator> {
  await unitWord(screen).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  return menu;
}

/** Picks a unit from the menu. */
export async function chooseUnit(page: Page, screen: Locator, name: string | RegExp): Promise<void> {
  const menu = await unitMenu(page, screen);
  await menu.getByRole("menuitemradio", { name }).click();
  await expect(menu).toHaveCount(0);
}
