import { expect, settled, test, type APIRequestContext, type Page } from "./base";
import { setAmount } from "./amountTape";
import { beforeKeys, expectAccessible, pick, tapKeys } from "./dial";

// The macros card on the recipe screens, and the one cog that picks its pages everywhere.

function headers(oid: string): Record<string, string> {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

async function clock(page: Page) {
  return page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const format = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
    return { zone, today: format.format(new Date()) };
  });
}

async function sign(page: Page, oid: string) {
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
}

async function setUp(request: APIRequestContext, oid: string, date: string, zone: string) {
  const weigh = await request.put(`/api/weigh-ins/${date}`, { headers: headers(oid), data: { kg: 83.6, timeZone: zone } });
  expect(weigh.ok(), await weigh.text()).toBeTruthy();
  const profile = await request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose", rateKgPerWeek: 0.5,
      goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2, fatSetting: "normal", fatPercent: 25, timeZone: zone,
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  const food = await request.post("/api/foods", {
    headers: headers(oid),
    data: { name: "Fictional card chicken", kcalPer100: 400, proteinPer100: 100, fatPer100: 10, carbsPer100: 0, basis: "g", nutrientBasis: "per_100" },
  });
  expect(food.ok(), await food.text()).toBeTruthy();
  const foodId = (await food.json()).id as string;
  // 300 g: 1,200 kcal, P 300, F 30. Two portions of 600 kcal.
  const recipe = await request.post("/api/recipes", {
    headers: headers(oid),
    data: { name: "Card pot", portions: 2, finishedGrams: null, ingredients: [{ foodId, amount: 300, unit: "g" }] },
  });
  expect(recipe.ok(), await recipe.text()).toBeTruthy();
}

// A phone, so the numbers are picked on the keys.
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

async function openRecipes(page: Page) {
  await page.getByRole("button", { name: "Add food", exact: true }).click();
  const food = page.getByRole("dialog", { name: "Add food" });
  await food.getByRole("searchbox", { name: "Search foods" }).blur();
  await food.getByRole("button", { name: /Recipes/ }).click();
  return food;
}

test("log recipe is an amount screen with the day's card, and its cog opens over the sheet", async ({ page }) => {
  const oid = `e2e-recipe-card-${Date.now()}-${test.info().project.name}`;
  const when = await clock(page);
  await setUp(page.request, oid, when.today, when.zone);
  await sign(page, oid);
  await page.goto("/log");
  await expect(page.getByRole("heading", { name: "Log" })).toBeVisible();

  const food = await openRecipes(page);
  await food.getByRole("button", { name: "Log recipe Card pot" }).click();
  const logging = page.getByRole("dialog", { name: "Log Card pot" });
  await expect(logging.getByRole("heading", { name: "Card pot" })).toBeVisible();
  await expect(logging.locator("[data-recipe-serving]")).toHaveText("2 portions · 600 kcal each");
  // No finished weight, so no portion/grams switch.
  await expect(logging.locator("[data-amount-unit]")).toHaveCount(0);
  const card = logging.locator(".preview");
  await expect(card.getByText("Today after adding")).toBeVisible();
  await expect(card.locator("[data-macro='kcal'] [data-adding]")).toHaveText("+600");
  await expect(card.locator("[data-macro='p'] [data-adding]")).toHaveText("+150");
  await expect(card.locator("button.dot")).toHaveCount(5);
  // It all fits: the note and the Add button are on screen without scrolling.
  await expect(logging.getByText("Later edits to the recipe don't change this entry.")).toBeInViewport();
  await expect(logging.getByRole("button", { name: "Add · 600 kcal" })).toBeInViewport();

  // The keys say what the portions add as they're typed.
  await logging.locator("[data-amount-pick]").click();
  await page.keyboard.type("2");
  await expect(page.locator("[data-tray-line]")).toHaveText("1,200 kcal · 300 g protein");
  await page.keyboard.press("Enter");
  await expect(logging.getByRole("button", { name: "Add · 1,200 kcal" })).toBeVisible();

  // The cog opens the pages sheet over Log recipe, which keeps what was typed.
  await card.getByRole("button", { name: "Choose macros card pages" }).click();
  const pages = page.getByRole("dialog", { name: "Macros card pages" });
  await expect(pages).toBeVisible();
  await expect(logging).toBeVisible();
  // On webkit a click during the slide-in could land beside the row, so nothing was hidden.
  await settled(pages);
  const vitamins = pages.getByRole("switch", { name: /^Vitamins/ });
  await vitamins.click();
  await expect(vitamins).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await expect(pages).toBeHidden();
  await expect(logging).toBeVisible();
  await expect(card.locator("button.dot")).toHaveCount(4);
  await expect(logging.locator("[data-amount-pick]")).toHaveText("2");

  // Edit opens the editor; closing it comes back to logging.
  await logging.getByRole("button", { name: "Edit recipe" }).click();
  const edit = page.getByRole("dialog", { name: "Edit recipe" });
  const perCard = edit.locator("[data-recipe-card]");
  await expect(perCard.getByText("Per portion")).toBeVisible();
  await expect(perCard.locator("[data-macro='kcal'] [data-num]")).toHaveText("600");
  // One portion against the day's targets: bars, no "left" or "to go".
  await expect(perCard.locator("[data-macro] .bar").first()).toBeVisible();
  await expect(perCard.locator("[data-left]")).toHaveCount(0);
  // The hidden page is hidden here too.
  await expect(perCard.locator("button.dot")).toHaveCount(4);
  await expect(edit.locator("[data-recipe-total]")).toHaveText("1,200 kcal · P 300 · F 30 · C 0");
  await expect(edit.locator("[data-recipe-sum]")).toHaveCount(0);

  // Picking an ingredient's amount: the keys carry the per-portion figures as it's typed.
  await edit.locator(".ing [data-number]").first().click();
  await page.keyboard.type("150");
  await expect(page.locator("[data-tray-line]")).toHaveText("Per portion · 300 kcal · P 75 · F 8 · C 0");
  await page.keyboard.press("Enter");
  await expect(edit.locator("[data-recipe-keys]")).toHaveCount(0);
  await expect(edit.locator(".ing [data-number]").first()).toHaveText("150");

  await edit.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog", { name: "Log Card pot" })).toBeVisible();

  // Home's card follows the same choice.
  await page.goto("/today");
  await expect(page.locator("[data-nutrient-card] .dot")).toHaveCount(4);
});

test("the cog on Add food's amount screen keeps the food open", async ({ page }) => {
  const oid = `e2e-food-cog-${Date.now()}-${test.info().project.name}`;
  const when = await clock(page);
  await setUp(page.request, oid, when.today, when.zone);
  await sign(page, oid);
  await page.goto("/log");
  await page.getByRole("button", { name: "Add food", exact: true }).click();
  const food = page.getByRole("dialog", { name: "Add food" });
  await food.getByRole("searchbox", { name: "Search foods" }).fill("Fictional card chicken");
  await food.getByRole("button", { name: /Fictional card chicken/ }).first().click();
  await setAmount(food, 250);
  const cog = food.locator(".preview").getByRole("button", { name: "Choose macros card pages" });
  await cog.focus();
  await page.keyboard.press("Enter");
  const pages = page.getByRole("dialog", { name: "Macros card pages" });
  await expect(pages).toBeVisible();
  await expect(pages.getByText(/every macros card/)).toBeVisible();
  await pages.getByRole("button", { name: "Close" }).click();
  await expect(pages).toBeHidden();
  await expect(food.locator("[data-amount-pick]")).toHaveText("250");
  // Focus goes back to the cog it came from.
  await expect(cog).toBeFocused();
});

test("a new recipe starts at one portion, and portions can't be left empty", async ({ page }) => {
  const oid = `e2e-recipe-one-${Date.now()}-${test.info().project.name}`;
  const when = await clock(page);
  await setUp(page.request, oid, when.today, when.zone);
  await sign(page, oid);
  await page.goto("/log");
  const food = await openRecipes(page);
  await food.getByRole("button", { name: "New recipe" }).first().click();
  const sheet = page.getByRole("dialog", { name: "New recipe" });
  const portions = sheet.locator('[data-number="portions"]');
  await expect(portions).toHaveText("1");
  // A recipe has at least half a portion: 0 goes back to what it was, and − stops at a half.
  await pick(page, portions, 0);
  await expect(portions).toHaveText("1");
  await portions.click();
  for (let press = 0; press < 2; press++) await sheet.locator('[data-recipe-keys] [data-key="-"]').click();
  await expect(sheet.locator("[data-recipe-keys] [data-cell-num]")).toContainText("½");
  await page.keyboard.press("Enter");
  await expect(portions).toHaveText("0.5");
  await pick(page, portions, 4);
  await expect(portions).toHaveText("4");
});

async function editCardPot(page: Page) {
  await page.goto("/log");
  const food = await openRecipes(page);
  await food.getByRole("button", { name: "Edit recipe Card pot" }).click();
  return page.getByRole("dialog", { name: "Edit recipe" });
}

test("a recipe's numbers are one run on the keys under its form, and Back puts the keys away first", async ({ page }) => {
  const oid = `e2e-recipe-keys-${Date.now()}-${test.info().project.name}`;
  const when = await clock(page);
  await setUp(page.request, oid, when.today, when.zone);
  await sign(page, oid);
  const edit = await editCardPot(page);
  const keys = edit.locator("[data-recipe-keys]");
  const now = keys.locator("[data-cell-num]");
  const line = keys.locator("[data-tray-line]");
  const next = keys.locator('[data-key="next"]');
  const portions = edit.locator('[data-number="portions"]');
  const finished = edit.locator('[data-number="finished"]');
  const chicken = edit.locator(".ing [data-number]");

  await portions.click();
  await expect(now).toHaveText(/^Portions\s2$/);
  await expect(now).toBeFocused();
  await expect(line).toHaveText("Per portion · 600 kcal · P 150 · F 15 · C 0");
  await expectAccessible(page, '[role="dialog"]');
  await tapKeys(keys, "4");
  await expect(portions).toHaveText("4");
  await expect(line).toHaveText("Per portion · 300 kcal · P 75 · F 8 · C 0");

  // Passed over, the finished weight stays out.
  await next.click();
  await expect(now).toHaveText(/^Finished weight\s0\sg$/);
  await expect(line).toHaveText("Optional · 0 leaves it out");
  await expect(next).toHaveText("Next");
  await next.click();
  await expect(finished).toHaveText("Optional");
  await expect(now).toHaveText(/^Fictional card chicken\s300\sg$/);
  await expect(next).toHaveText("Done");
  await tapKeys(keys, "150");
  await expect(chicken).toHaveText("150");

  // Back takes the keys away and leaves the form, on the number they were on.
  await page.goBack();
  await expect(keys).toHaveCount(0);
  await expect(edit).toBeVisible();
  await expect(chicken).toBeFocused();

  // A tap on another number moves the keys there, and ⌄ puts them away as Done does.
  await portions.click();
  await finished.click();
  await expect(now).toHaveText(/^Finished weight\s0\sg$/);
  await tapKeys(keys, "500");
  await keys.getByRole("button", { name: "Hide the keys" }).click();
  await expect(keys).toHaveCount(0);
  await expect(finished).toHaveText("500");

  await edit.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByText(/Updated Card pot/)).toBeVisible();
  const { recipes } = await (await page.request.get("/api/recipes", { headers: headers(oid) })).json();
  expect(recipes[0]).toMatchObject({ portions: 4, finishedGrams: 500, ingredients: [{ amount: 150 }] });
});

test("clearing a recipe's number on the way to another shows no error and moves nothing", async ({ page }) => {
  const oid = `e2e-recipe-clear-${Date.now()}-${test.info().project.name}`;
  const when = await clock(page);
  await setUp(page.request, oid, when.today, when.zone);
  await sign(page, oid);
  const edit = await editCardPot(page);
  const keys = edit.locator("[data-recipe-keys]");
  const portions = edit.locator('[data-number="portions"]');
  const row = edit.locator(".ing").first();
  const chicken = row.locator("[data-number]");
  // How far the ingredient is under the portions, and how tall it is. Both are read at once: the form may be scrolling.
  const places = () => edit.evaluate((form) => {
    const top = form.querySelector('[data-number="portions"]')!.getBoundingClientRect();
    const ingredient = form.querySelector(".ing")!.getBoundingClientRect();
    return { gap: Math.round(ingredient.y - top.y), height: Math.round(ingredient.height) };
  });

  await portions.click();
  await expect(keys).toBeVisible();
  const start = await places();
  await tapKeys(keys, ["⌫"]);
  await expect(keys.locator("[data-cell-num]")).toHaveText(/^Portions\s0$/);
  await expect(edit.locator(".err")).toHaveCount(0);
  expect(await places()).toEqual(start);
  await tapKeys(keys, "4");
  await expect(portions).toHaveText("4");

  await chicken.click();
  await expect(keys.locator("[data-cell-num]")).toHaveText(/^Fictional card chicken\s300\sg$/);
  const open = await places();
  await tapKeys(keys, ["⌫"]);
  await expect(row).toContainText("0 kcal · P 0");
  await expect(edit.locator(".err")).toHaveCount(0);
  expect(await places()).toEqual(open);

  // Left empty, it goes back to what it was.
  await portions.click();
  await expect(chicken).toHaveText("300");
  await expect(edit.locator(".err")).toHaveCount(0);
});

test("a food that loads while the keys are up joins their run", async ({ page }) => {
  const oid = `e2e-recipe-late-${Date.now()}-${test.info().project.name}`;
  const when = await clock(page);
  await setUp(page.request, oid, when.today, when.zone);
  const ids: string[] = [];
  for (const [name, time] of [["Fictional prompt oats", "08:15"], ["Fictional late berries", "08:20"]] as const) {
    const food = await page.request.post("/api/foods", {
      headers: headers(oid),
      data: { name, kcalPer100: 100, proteinPer100: 10, fatPer100: 1, carbsPer100: 10, basis: "g", nutrientBasis: "per_100" },
    });
    expect(food.ok(), await food.text()).toBeTruthy();
    const foodId = (await food.json()).id as string;
    ids.push(foodId);
    const logged = await page.request.post("/api/log-entries", {
      headers: headers(oid),
      data: { idempotencyKey: name, foodId, localDate: when.today, timeZone: when.zone, time, amount: 100, unit: "g" },
    });
    expect(logged.ok(), await logged.text()).toBeTruthy();
  }
  await sign(page, oid);
  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  await page.route(`**/api/foods/${ids[1]}`, async (route) => {
    await held;
    await route.continue();
  });

  await page.goto("/log");
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.locator("main button.frow").filter({ hasText: "Fictional prompt oats" }).click();
  await page.locator("main button.frow").filter({ hasText: "Fictional late berries" }).click();
  await page.getByRole("button", { name: "Save as recipe" }).click();
  const sheet = page.getByRole("dialog", { name: "Save as recipe" });
  const keys = sheet.locator("[data-recipe-keys]");
  const now = keys.locator("[data-cell-num]");
  const next = keys.locator('[data-key="next"]');
  await expect(sheet.locator(".ing")).toHaveCount(1);
  await sheet.locator('[data-number="portions"]').click();
  await tapKeys(keys, "2");

  letGo();
  await expect(sheet.locator(".ing")).toHaveCount(2);
  await expect(now).toHaveText(/^Portions\s2$/);
  await next.click();
  await next.click();
  await expect(now).toHaveText(/^Fictional prompt oats\s100\sg$/);
  await expect(next).toHaveText("Next");
  await next.click();
  await expect(now).toHaveText(/^Fictional late berries\s100\sg$/);
  await tapKeys(keys, "50");
  await expect(next).toHaveText("Done");
  await next.click();
  await sheet.getByLabel("Recipe name").fill("Fictional porridge");
  await sheet.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByText(/Saved Fictional porridge/)).toBeVisible();
});

test("the number wheel can still be a recipe's picker", async ({ page }) => {
  const oid = `e2e-recipe-wheel-${Date.now()}-${test.info().project.name}`;
  const when = await clock(page);
  await setUp(page.request, oid, when.today, when.zone);
  await sign(page, oid);
  await beforeKeys(page);
  const edit = await editCardPot(page);
  await edit.locator('[data-number="portions"]').click();
  await expect(page.locator("[data-dial]")).toBeVisible();
  await expect(edit.locator("[data-recipe-keys]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await pick(page, edit.locator(".ing [data-number]"), 150);
  await expect(edit.locator(".ing [data-number]")).toHaveText("150");
});
