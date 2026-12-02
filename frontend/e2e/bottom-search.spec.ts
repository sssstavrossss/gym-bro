import { expect, test, type Locator, type Page } from "@playwright/test";

// Doing at the bottom (DESIGN.md → Repeated patterns): Add food's page chips and search, a recipe's ingredient search,
// and the exercise library's chips and search sit under their lists, by the thumb, with the search lowest.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

async function setup(page: Page) {
  const oid = `e2e-bottom-search-${Date.now()}-${test.info().project.name}`;
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return { zone, today };
  });
  expect((await page.request.put(`/api/weigh-ins/${when.today}`, { headers: headers(oid), data: { kg: 83.6, timeZone: when.zone } })).ok()).toBeTruthy();
  const profile = await page.request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose",
      rateKgPerWeek: 0.5, goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: when.zone,
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
}

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  expect(found).not.toBeNull();
  return found!;
}

/** Sheets slide up as they open: measure once none is moving. */
async function settled(page: Page) {
  await expect(page.locator(".sheet-root.sheet-enter-active, .sheet-root.sheet-leave-active")).toHaveCount(0);
}

/** `upper` ends at or above where `lower` starts. */
async function above(upper: Locator, lower: Locator) {
  const a = await box(upper);
  const b = await box(lower);
  expect(a.y + a.height).toBeLessThanOrEqual(b.y + 0.5);
}

test("the search and the chips sit under the lists, by the thumb", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/today");

  // Add food: the pages, then the page chips, then the search with Scan at the very bottom of the sheet.
  await page.getByRole("button", { name: "Log your first food today" }).click();
  const food = page.getByRole("dialog", { name: "Add food" });
  await settled(page);
  const search = food.getByRole("searchbox", { name: "Search foods" });
  await search.blur();
  const chips = food.getByRole("group", { name: "Show" });
  await expect(chips).toBeVisible();
  await above(food.locator(".sheet-body > .pager"), chips);
  await above(chips, search);
  await expect(food.getByRole("button", { name: "Scan a barcode" })).toBeVisible();
  // Under the search, the modes (Search, Describe, Quick add), the sheet's lowest row.
  const modes = food.getByRole("radiogroup", { name: "Add food" });
  await above(search, modes);
  await expect(food.locator(".drag-zone").getByRole("radiogroup")).toHaveCount(0);
  const sheet = await box(food.locator(".sheet"));
  const bar = await box(modes);
  expect(sheet.y + sheet.height - (bar.y + bar.height)).toBeLessThan(48);
  await expect(food.getByText("Search for a food below.", { exact: false })).toBeVisible();
  // The search bar is the lowest bar a toast keeps above.
  await expect(food.locator("[data-toast-floor]").filter({ has: page.getByRole("searchbox", { name: "Search foods" }) })).toHaveCount(1);

  // iOS, with the keyboard up for a search at the very bottom, scrolls the whole view up by the keyboard's height, so
  // the keyboard covers none of the page. The sheet still counts it as up: its top comes down by as much, keeping the
  // header in sight, and its bottom drops the room for the home indicator.
  await search.focus();
  // Searching folds the modes away with the chips, so the search rides on the keyboard alone.
  await expect(modes).toHaveCount(0);
  await page.evaluate(() => {
    const view = window.visualViewport!;
    Object.defineProperty(view, "height", { configurable: true, get: () => window.innerHeight - 380 });
    Object.defineProperty(view, "offsetTop", { configurable: true, get: () => 380 });
    view.dispatchEvent(new Event("resize"));
  });
  const raised = food.locator(".sheet");
  await expect(raised).toHaveClass(/\bkb\b/);
  await expect.poll(() => raised.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--view-shift"))).toBe("380px");
  await page.evaluate(() => {
    const view = window.visualViewport!;
    delete (view as unknown as Record<string, unknown>).height;
    delete (view as unknown as Record<string, unknown>).offsetTop;
    view.dispatchEvent(new Event("resize"));
  });
  // On ✓ (the keyboard down), it is back as it was.
  await expect(raised).not.toHaveClass(/\bkb\b/);
  await expect.poll(() => raised.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--view-shift"))).toBe("");

  // A Home Screen app does it another way: the layout viewport shrinks with the keyboard too (so innerHeight says
  // nothing) and the page scrolls up under the app's full-height frame. The sheet measures its frame and follows.
  await page.evaluate(() => {
    const view = window.visualViewport!;
    Object.defineProperty(view, "height", { configurable: true, get: () => window.innerHeight - 380 });
    (document.querySelector(".app") as HTMLElement).style.marginTop = "-380px";
    view.dispatchEvent(new Event("resize"));
  });
  await expect(raised).toHaveClass(/\bkb\b/);
  await expect.poll(() => raised.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--view-shift"))).toBe("380px");
  await page.evaluate(() => {
    const view = window.visualViewport!;
    delete (view as unknown as Record<string, unknown>).height;
    (document.querySelector(".app") as HTMLElement).style.marginTop = "";
    view.dispatchEvent(new Event("resize"));
  });
  await expect(raised).not.toHaveClass(/\bkb\b/);

  // And iOS may report that one scroll twice, as the page moving up and as the visual viewport moving down (build
  // 0e5f953 added the two and pushed the sheet down to a strip over the keyboard). Counted once, its top is in sight.
  await page.evaluate(() => {
    const view = window.visualViewport!;
    Object.defineProperty(view, "height", { configurable: true, get: () => window.innerHeight - 380 });
    Object.defineProperty(view, "offsetTop", { configurable: true, get: () => 380 });
    (document.querySelector(".app") as HTMLElement).style.marginTop = "-380px";
    view.dispatchEvent(new Event("resize"));
  });
  await expect.poll(() => raised.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--view-shift"))).toBe("380px");
  await expect.poll(async () => (await raised.boundingBox())!.y).toBeLessThan(60);
  await expect.poll(async () => (await raised.boundingBox())!.y).toBeGreaterThanOrEqual(0);
  await page.evaluate(() => {
    const view = window.visualViewport!;
    delete (view as unknown as Record<string, unknown>).height;
    delete (view as unknown as Record<string, unknown>).offsetTop;
    (document.querySelector(".app") as HTMLElement).style.marginTop = "";
    view.dispatchEvent(new Event("resize"));
  });
  await expect(raised).not.toHaveClass(/\bkb\b/);
  await search.blur();

  // A recipe's Add ingredient: the results above, the search pinned at the bottom.
  await chips.getByRole("button", { name: /^Recipes/ }).click();
  await food.getByRole("button", { name: /^New recipe/ }).first().click();
  const recipe = page.getByRole("dialog", { name: "New recipe" });
  await settled(page);
  await recipe.getByRole("button", { name: "Add ingredient" }).click();
  const finder = recipe.getByRole("searchbox", { name: "Search foods" });
  await expect(finder).toBeVisible();
  const empty = recipe.getByText("Search for a food below. Foods you log show up here.");
  await expect(empty).toBeVisible();
  await above(empty, finder);
  const recipeSheet = await box(recipe.locator(".sheet"));
  const finderBox = await box(recipe.locator("label.finder"));
  expect(recipeSheet.y + recipeSheet.height - (finderBox.y + finderBox.height)).toBeLessThan(48);

  // The exercise library: the title over the list; the type chips, the muscle groups, then the search at the bottom.
  await page.goto("/train");
  await page.getByRole("button", { name: "Exercises", exact: true }).click();
  const library = page.getByRole("dialog", { name: "Exercises" });
  await settled(page);
  const types = library.getByRole("group", { name: "Type" });
  const groups = library.getByRole("group", { name: "Muscle group" });
  const exerciseSearch = library.getByRole("searchbox", { name: "Search exercises" });
  await expect(library.locator('[data-exercise-page="all"] li').first()).toBeVisible();
  await exerciseSearch.blur();
  await expect(types).toBeVisible();
  await above(library.locator(".lib > .pager"), types);
  await above(types, groups);
  await above(groups, exerciseSearch);
  // The dots sit nearer the exercises than the chips under them.
  const list = await box(library.locator(".lib > .pager .track"));
  const dots = await box(library.locator(".pager .dot").first());
  const typesBox = await box(types);
  const dotsMiddle = dots.y + dots.height / 2;
  expect(dotsMiddle - (list.y + list.height)).toBeLessThan(typesBox.y - dotsMiddle);
});
