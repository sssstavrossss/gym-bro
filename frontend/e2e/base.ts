import { expect, test as base, type Locator, type Page } from "@playwright/test";

export * from "@playwright/test";

/**
 * Makes every tap and check on the page wait until no sheet, nor the number keys, is on its way in or out. For its first
 * frames a sheet stands still below the screen, so Playwright takes it for settled, scrolls to the button there, and
 * lets go of it once the sheet slides: the press lands on the button, the release next to it, and the tap is lost
 * (#478). One on its way out leaves room to scroll below the page, and Playwright scrolls to a button on the page there.
 * When the sheet goes between the press and the release, the page snaps back, and that tap is lost the same way (#541).
 */
export async function waitForSheets(page: Page) {
  // With nothing to do itself, the handler waits for what called it to go.
  const moving = page.locator(".sheet-enter-active, .sheet-leave-active, .keys-enter-active, .keys-leave-active");
  await page.addLocatorHandler(moving.first(), async () => {});
}

/** Every spec's `test`: its page waits for sheets. A page a spec opens itself needs `waitForSheets`. */
export const test = base.extend({
  page: async ({ page }, use) => {
    await waitForSheets(page);
    await use(page);
    // A request a spec's stub is still answering when the test ends isn't the test's failure.
    if (!page.isClosed()) await page.unrouteAll({ behavior: "ignoreErrors" });
  },
});

/** Waits until a sheet is in place and nothing in it moves, before measuring it. */
export async function settled(sheet: Locator) {
  await expect(sheet).toBeVisible();
  await expect(sheet.page().locator(".sheet-enter-active")).toHaveCount(0);
  await sheet.evaluate((el) => Promise.all(el.getAnimations({ subtree: true })
    .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
    .map((animation) => animation.finished.catch(() => undefined))));
}
