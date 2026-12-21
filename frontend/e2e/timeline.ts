import { expect, type Locator, type Page } from "@playwright/test";

// The workout timeline's menus (README, *Logging a workout*), as a test drives them. Not a spec: the workout specs
// import it. The menus float over the sheet, outside its dialog, so they are found on the page.

/**
 * The timeline as it was dragged (README *Ghosts*: taps are the default, drag stays behind `TIMELINE_INPUT`): for the
 * specs of the drags, the hold actions and the menus a ⋯ or right click opens in that mode. Call before `page.goto`.
 */
export async function dragMode(page: Page): Promise<void> {
  await page.addInitScript(() => sessionStorage.setItem("gymbro-timeline-input", "drag"));
}

/** The menu open over the page. */
export function menu(page: Page): Locator {
  return page.locator("[data-menu]");
}

/** Taps the timeline's one + and picks `item` from its menu: "add-exercise", "add-set", "add-warmup"… */
export async function addToWorkout(page: Page, item: string): Promise<void> {
  // On a workout with no exercise yet there is nothing else to add: + opens the picker (a live workout) or Add
  // exercise (a past one) without a menu. With one, it's + → Exercise. An exercise just picked may still be on its
  // way onto the timeline, so either can come up: go on until the picker or Add exercise is open.
  const add = page.locator("[data-timeline] [data-timeline-add]");
  await expect(add).toBeVisible();
  if (item === "add-exercise") {
    const adding = page.getByRole("dialog", { name: "Add exercise" });
    // WebKit can drop a tap made while the sheet is still sliding in; tap again until it opens.
    await expect(async () => {
      if (!(await adding.isVisible())) {
        if (await menu(page).isVisible()) await menu(page).locator('[data-menu-item="add-exercise"]').click({ timeout: 1000 });
        else if (await add.isVisible()) await add.click({ timeout: 1000 });
      }
      await expect(adding).toBeVisible({ timeout: 1000 });
    }).toPass();
    return;
  }
  expect(await page.locator("[data-timeline] [data-workout-exercise]").count(), "an empty workout's + only adds an exercise").toBeGreaterThan(0);
  await add.click();
  await menu(page).locator(`[data-menu-item="${item}"]`).click();
  await expect(menu(page)).toHaveCount(0);
}

/** Opens an exercise's menu from its photo on the rail (by the exercise's id) and returns the menu. */
export async function exerciseMenu(page: Page, exerciseId: string): Promise<Locator> {
  await page.locator(`[data-timeline] [data-exercise-menu="${exerciseId}"]`).click();
  await expect(menu(page)).toBeVisible();
  return menu(page);
}

/** Picks `item` from an exercise's menu: "how-to", "swap", "rest", "superset", "remove". */
export async function fromExerciseMenu(page: Page, exerciseId: string, item: string): Promise<void> {
  await (await exerciseMenu(page, exerciseId)).locator(`[data-menu-item="${item}"]`).click();
  await expect(menu(page)).toHaveCount(0);
}

/** Closes the menu open, as Esc does. */
export async function closeMenu(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
}

/** On a free workout the tools are the first page of a tray (README *Tray*): turn to them with their button by ⌕. */
export async function toTools(page: Page): Promise<void> {
  const chip = page.locator("[data-tray-tools]:enabled");
  const set = page.locator('[data-tools] [data-tool="set"]');
  // The tray's pages are set again as an exercise comes in, so a tap just then can be lost: tap until the tools show.
  await expect(async () => {
    if ((await chip.count()) && !(await set.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return box.left >= 0 && box.right <= window.innerWidth;
    }))) await chip.click({ timeout: 1000 });
    await expect(set).toBeInViewport({ ratio: 1, timeout: 1000 });
  }).toPass();
  // The page glides in: wait until it has come to rest before anything is picked up from it.
  let last = "";
  await expect.poll(async () => {
    const box = await set.boundingBox();
    const now = box ? `${Math.round(box.x)},${Math.round(box.y)}` : "";
    const still = now !== "" && now === last;
    last = now;
    return still;
  }, { intervals: [100] }).toBe(true);
}

/** The live workout's sets as saved, an exercise a line: "w" a working set, "W" a warm-up, "d" a drop set. */
export async function savedSets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find((each) => each.startsWith("gymbro-workout:"))!;
    const tag: Record<string, string> = { working: "w", warmup: "W", drop: "d" };
    const exercises: { sets: { type: string }[] }[] = JSON.parse(localStorage.getItem(key)!).exercises;
    return exercises.map((exercise) => exercise.sets.map((set) => tag[set.type]).join(" "));
  });
}
