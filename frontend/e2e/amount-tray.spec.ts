import { expect, test, type Page } from "@playwright/test";
import { unitMenu, unitWord } from "./amountUnit";
import { pick } from "./dial";

function headers(oid: string): Record<string, string> {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

function foodSheet(page: Page) {
  return page.getByRole("dialog").last();
}

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function setUp(page: Page, name: string, extra: Record<string, unknown> = {}, others: string[] = []) {
  const oid = `e2e-amount-tray-${Date.now()}-${test.info().project.name}`;
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return { zone, today };
  });
  expect((await page.request.put(`/api/weigh-ins/${when.today}`, { headers: headers(oid), data: { kg: 83.6, timeZone: when.zone } })).ok()).toBeTruthy();
  expect((await page.request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose",
      rateKgPerWeek: 0.5, goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: when.zone,
    },
  })).ok()).toBeTruthy();
  const food = await page.request.post("/api/foods", {
    headers: headers(oid),
    data: { name, nutrientBasis: "per_100", basis: "g", kcalPer100: 100, proteinPer100: 10, fatPer100: 3, carbsPer100: 4, ...extra },
  });
  expect(food.ok(), await food.text()).toBeTruthy();
  for (const other of others) {
    const more = await page.request.post("/api/foods", {
      headers: headers(oid),
      data: { name: other, nutrientBasis: "per_100", basis: "g", kcalPer100: 100, proteinPer100: 10, fatPer100: 3, carbsPer100: 4 },
    });
    expect(more.ok(), await more.text()).toBeTruthy();
  }
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  await page.goto("/today");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("dialog", { name: "Add" }).getByRole("button", { name: "Search", exact: true }).click();
  await foodSheet(page).getByRole("searchbox", { name: "Search foods" }).blur();
  await expect(foodSheet(page).getByRole("heading", { name: "Add food" })).toBeVisible();
  // The page chips sit at the bottom: tap them once the sheet has finished sliding up.
  await expect(page.locator(".sheet-root.sheet-enter-active")).toHaveCount(0);
  await foodSheet(page).getByRole("button", { name: /My foods/ }).click();
}

async function openFood(page: Page, name: string) {
  // On the My foods page: while the turn slides, Recent shows too and may list the same food.
  await foodSheet(page).locator('[data-food-page="mine"]').getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await expect(foodSheet(page).getByRole("heading", { name })).toBeVisible();
}

async function geometry(page: Page) {
  return page.evaluate(() => {
    const dialog = [...document.querySelectorAll("[role=dialog]")].at(-1)!;
    const body = dialog.querySelector(".sheet-body")!.getBoundingClientRect();
    const lead = dialog.querySelector(".amount-screen .lead")!.getBoundingClientRect();
    const card = dialog.querySelector(".amount-screen .preview")!.getBoundingClientRect();
    const tray = dialog.querySelector("[data-amount-tray]")!.getBoundingClientRect();
    const page = dialog.querySelector(".amount-screen .page")!;
    const chips = dialog.querySelector("[data-amount-tray] .chips")!;
    return {
      leadGap: lead.top - body.top,
      cardGap: tray.top - card.bottom,
      trayBottom: tray.bottom,
      viewport: innerHeight,
      pageScrolls: page.scrollHeight > page.clientHeight + 1,
      chipLines: new Set([...chips.children].map((chip) => Math.round(chip.getBoundingClientRect().top))).size,
    };
  });
}

test("the amount tray stays at the bottom with the amount in it, and the name and card sit right above it", async ({ page }) => {
  const name = "Fictional tray skyr";
  await setUp(page, name);
  await openFood(page, name);

  const sheet = foodSheet(page);
  const tray = sheet.locator("[data-amount-tray]");
  await expect(tray.locator("[data-amount-box] [data-amount-pick]")).toHaveText("100");
  await expect(tray.getByRole("group", { name: "Quick amounts" }).getByRole("button", { name: "150 g", exact: true })).toBeVisible();
  await expect(tray.getByRole("button", { name: /^Add · \d+ kcal/ })).toBeVisible();
  await expect(unitWord(sheet)).toHaveText("g");
  await expect((await unitMenu(page, sheet)).getByRole("menuitem", { name: "Add a serving" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Low, by the thumb: the room left over is under the header, not between the card and the tray.
  const tall = await geometry(page);
  expect(tall.leadGap).toBeGreaterThan(100);
  expect(tall.cardGap).toBeLessThanOrEqual(20);
  expect(tall.trayBottom).toBeLessThanOrEqual(tall.viewport);
  expect(tall.chipLines).toBe(1);

  // A short screen: the page scrolls above the tray, and the tray keeps its buttons on screen.
  await page.setViewportSize({ width: 375, height: 520 });
  await expect(tray.getByRole("button", { name: /^Add · \d+ kcal/ })).toBeInViewport();
  const small = await geometry(page);
  expect(small.pageScrolls).toBe(true);
  expect(small.trayBottom).toBeLessThanOrEqual(small.viewport);
  expect(small.leadGap).toBeLessThanOrEqual(4);
});

test("a tap anywhere on the amount box opens the wheel, the unit word its menu, and a chip sets the unit too", async ({ page }) => {
  const name = "Fictional tray egg";
  await setUp(page, name, { servingQuantity: 56, servingLabel: "stk" });
  await openFood(page, name);

  const sheet = foodSheet(page);
  const box = sheet.locator("[data-amount-box]");
  const amount = box.locator("[data-amount-pick]");
  const chips = sheet.locator("[data-amount-tray]").getByRole("group", { name: "Quick amounts" });
  // An egg starts at one, not 100 g: a food starts on its own portion (`defaultAmount`).
  await expect(unitWord(sheet)).toHaveText("stk");
  await expect(amount).toHaveText("1");
  await expect(box.locator("[data-amount-size]")).toHaveText("= 56 g");
  await expect(chips.getByRole("button")).toHaveText(["1 stk", "2 stk", "100 g", "150 g", "200 g"]);

  // The box's empty middle, away from the number and the unit.
  const at = (await box.boundingBox())!;
  await page.touchscreen.tap(at.x + at.width * 0.6, at.y + at.height / 2);
  const dial = page.locator("[data-dial]");
  await expect(dial).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dial).toHaveCount(0);

  // A chip in grams switches to grams.
  await chips.getByRole("button", { name: "150 g", exact: true }).click();
  await expect(unitWord(sheet)).toHaveText("g");
  await expect(amount).toHaveText("150");
  await expect(box.locator("[data-amount-size]")).toHaveText("≈ 2.7 stk");

  // The unit word opens its menu, not the wheel.
  const units = await unitMenu(page, sheet);
  await expect(dial).toHaveCount(0);
  await expect(units.getByRole("menuitemradio", { name: "g", exact: true })).toHaveAttribute("aria-checked", "true");
  await units.getByRole("menuitemradio", { name: "stk 56 g" }).click();
  await expect(unitWord(sheet)).toHaveText("stk");
  await expect(amount).toHaveText("1");
  await expect(box.locator("[data-amount-size]")).toHaveText("= 56 g");

  // A chip in pieces sets the count.
  await chips.getByRole("button", { name: "2 stk", exact: true }).click();
  await expect(unitWord(sheet)).toHaveText("stk");
  await expect(amount).toHaveText("2");
  await expect(box.locator("[data-amount-size]")).toHaveText("= 112 g");
  await expect(sheet.getByRole("button", { name: /^Add · 112 kcal/ })).toBeVisible();
});

test("the first quick amount is the one logged last time", async ({ page }) => {
  const name = "Fictional tray cottage cheese";
  await setUp(page, name);
  await openFood(page, name);

  const sheet = foodSheet(page);
  const field = sheet.locator("[data-amount-pick]");
  const chips = sheet.locator("[data-amount-tray]").getByRole("group", { name: "Quick amounts" });
  await expect(chips.getByRole("button", { name: /last time/ })).toHaveCount(0);
  await pick(page, field, 170);
  await expect(field).toHaveText("170");
  await sheet.getByRole("button", { name: /^Add · 170 kcal/ }).click();
  await expect(page.locator("[data-session] button.frow").filter({ hasText: "Fictional tray cottage cheese" })).toContainText("170 g");

  // Opened again from Your foods, not Recent, it starts at the last amount too.
  await openFood(page, name);
  await expect(field).toHaveText("170");
  const last = chips.getByRole("button").first();
  await expect(last).toHaveText("170 g · last time");
  await chips.getByRole("button", { name: "100 g", exact: true }).click();
  await expect(field).toHaveText("100");
  await last.click();
  await expect(field).toHaveText("170");
  await expect(sheet.getByRole("button", { name: /^Add · 170 kcal/ })).toBeVisible();

  // Editing an entry: the quick amounts are the plain ones.
  await sheet.getByRole("button", { name: "Back", exact: true }).click();
  await sheet.getByRole("button", { name: "Done" }).click();
  await page.locator("main button.frow").filter({ hasText: name }).click();
  await expect(page.getByRole("dialog", { name: "Edit food" })).toBeVisible();
  await expect(foodSheet(page).getByRole("button", { name: /last time/ })).toHaveCount(0);

  // Picking it as a recipe ingredient: the same chip leads, found by search rather than recents.
  await page.goto("/today");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("dialog", { name: "Add" }).getByRole("button", { name: "Search", exact: true }).click();
  await foodSheet(page).getByRole("searchbox", { name: "Search foods" }).blur();
  await expect(foodSheet(page).getByRole("heading", { name: "Add food" })).toBeVisible();
  await foodSheet(page).getByRole("button", { name: /Recipes/ }).click();
  await foodSheet(page).getByRole("button", { name: "New recipe" }).first().click();
  const recipe = page.getByRole("dialog", { name: "New recipe" });
  await recipe.getByRole("button", { name: "Add ingredient" }).click();
  await recipe.getByLabel("Search foods").fill(name);
  await recipe.getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await expect(recipe.getByRole("heading", { name })).toBeVisible();
  const picked = recipe.locator("[data-amount-tray]").getByRole("group", { name: "Quick amounts" });
  await expect(picked.getByRole("button").first()).toHaveText("170 g · last time");
  await expect(recipe.locator("[data-amount-pick]")).toHaveText("170");
  await picked.getByRole("button", { name: "100 g", exact: true }).click();
  await picked.getByRole("button").first().click();
  await expect(recipe.locator("[data-amount-pick]")).toHaveText("170");
  await expect(recipe.getByRole("button", { name: /^Add to recipe · 170 kcal/ })).toBeVisible();
});

test("the wheel's step is about half the food's helping, and a step picked is kept for that food only", async ({ page }) => {
  const butter = "Fictional tray butter";
  const rice = "Fictional tray rice";
  await setUp(page, butter, { pieceQuantity: 10, pieceLabel: "beger" }, [rice]);
  const sheet = foodSheet(page);
  const amount = sheet.locator("[data-amount-pick]");
  const chips = sheet.locator("[data-amount-tray]").getByRole("group", { name: "Quick amounts" });
  const dial = page.locator("[data-dial]");
  const step = (value: number) => dial.locator(`[data-dial-step="${value}"]`);

  // Butter starts on its 10 g tub, not 100 g; in grams its wheel goes by 5 (half the tub).
  await openFood(page, butter);
  await expect(unitWord(sheet)).toHaveText("beger");
  await expect(amount).toHaveText("1");
  await expect(sheet.locator("[data-amount-size]")).toHaveText("= 10 g");
  await chips.getByRole("button", { name: "100 g", exact: true }).click();
  await amount.click();
  await expect(step(5)).toHaveAttribute("aria-pressed", "true");
  // Picked by hand, 1 g is kept, for butter.
  await step(1).click();
  await dial.locator("[data-dial-keep]").click();
  await expect(dial).toHaveCount(0);

  // Rice has no size: 100 g, by 50, untouched by butter's 1 g.
  await sheet.getByRole("button", { name: "Back", exact: true }).click();
  await openFood(page, rice);
  await expect(amount).toHaveText("100");
  await amount.click();
  await expect(step(50)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(dial).toHaveCount(0);

  // Back on butter in grams, the 1 g picked is still its step.
  await sheet.getByRole("button", { name: "Back", exact: true }).click();
  await openFood(page, butter);
  await chips.getByRole("button", { name: "100 g", exact: true }).click();
  await amount.click();
  await expect(step(1)).toHaveAttribute("aria-pressed", "true");
});
