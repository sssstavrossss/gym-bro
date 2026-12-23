import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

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

async function putProfile(request: APIRequestContext, oid: string, zone: string) {
  const response = await request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male",
      birthYear: 1990,
      heightCm: 180,
      activity: "moderate",
      goal: "lose",
      rateKgPerWeek: 0.5,
      goalWeightKg: 80,
      proteinSetting: "normal",
      proteinGramsPerKg: 2,
      fatSetting: "normal",
      fatPercent: 25,
      timeZone: zone,
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

async function putWeighIn(request: APIRequestContext, oid: string, date: string, zone: string) {
  const response = await request.put(`/api/weigh-ins/${date}`, {
    headers: headers(oid),
    data: { kg: 83.6, timeZone: zone },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

async function createFood(request: APIRequestContext, oid: string, name: string) {
  const response = await request.post("/api/foods", {
    headers: headers(oid),
    data: { name, kcalPer100: 200, proteinPer100: 20, fatPer100: 10, carbsPer100: 0, basis: "g", nutrientBasis: "per_100" },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()).id as string;
}

async function setUp(page: Page, tag: string) {
  const oid = `e2e-icons-${tag}-${Date.now()}-${test.info().project.name}`;
  const when = await clock(page);
  await putWeighIn(page.request, oid, when.today, when.zone);
  await putProfile(page.request, oid, when.zone);
  await sign(page, oid);
  await page.setViewportSize({ width: 390, height: 844 });
  return { oid, when };
}

async function openAdd(page: Page) {
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("dialog", { name: "Add" }).getByRole("button", { name: "Search", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Add food" });
  await sheet.getByRole("searchbox", { name: "Search foods" }).blur();
  // The sheet slides up from under the screen: a tap before it is in place can land beside its button.
  await expect(sheet.getByRole("group", { name: "Show" })).toBeInViewport({ ratio: 1 });
  return sheet;
}

async function expectClean(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations.filter((item) => item.impact === "serious" || item.impact === "critical");
  expect(serious, JSON.stringify(serious.map((item) => ({ id: item.id, nodes: item.nodes.slice(0, 3).map((node) => node.html) })))).toEqual([]);
}

test("a logged food shows its kind where it is selected, and so does a search result", async ({ page }) => {
  const { oid, when } = await setUp(page, "row");
  const foodId = await createFood(page.request, oid, "Fictional salmon");
  const logged = await page.request.post("/api/log-entries", {
    headers: headers(oid),
    data: { idempotencyKey: `${oid}-1`, localDate: when.today, timeZone: when.zone, time: "12:00", foodId, amount: 100, unit: "g" },
  });
  expect(logged.ok(), await logged.text()).toBeTruthy();

  await page.goto("/log");
  const row = page.locator("main .line").filter({ hasText: "Fictional salmon" });
  const tile = row.locator("[data-icon]");
  await expect(tile).toHaveAttribute("data-icon", "fish");
  const rest = (await row.boundingBox())!;
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await expect(tile).toHaveAttribute("data-icon", "fish");
  await row.getByRole("button", { name: "Select Fictional salmon" }).click();
  await expect(row.getByRole("button", { name: "Deselect Fictional salmon" })).toHaveAttribute("aria-pressed", "true");
  await expect(tile).toHaveAttribute("data-icon", "check");
  expect((await row.boundingBox())!.height).toBeCloseTo(rest.height, 0);
  await row.getByRole("button", { name: "Deselect Fictional salmon" }).click();
  await expect(tile).toHaveAttribute("data-icon", "fish");

  const sheet = await openAdd(page);
  await sheet.getByRole("searchbox", { name: "Search foods" }).fill("Fictional salmon");
  await expect(sheet.locator(".rrow").filter({ hasText: "Fictional salmon" }).locator("[data-icon]")).toHaveAttribute("data-icon", "fish");
});

test("pick a food's icon by hand, then go back to the name's", async ({ page }) => {
  const { oid } = await setUp(page, "pick");
  await createFood(page.request, oid, "Fictional zorblat");

  await page.goto("/log");
  const sheet = await openAdd(page);
  await sheet.getByRole("button", { name: /My foods/ }).click();
  const mine = sheet.locator("[data-food-page='mine'] .rrow").filter({ hasText: "Fictional zorblat" });
  await expect(mine.locator("[data-icon]")).toHaveAttribute("data-icon", "other");

  await sheet.getByRole("button", { name: "Edit Fictional zorblat" }).click();
  const field = page.locator("[data-icon-field]");
  await expect(field).toContainText("Other");
  await expect(field).toContainText("from the name");
  const box = (await field.boundingBox())!;

  // The name moves the icon while it is typed, and nothing on the form moves with it.
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("Fictional zorblat bread");
  await expect(field).toContainText("Bread");
  expect((await field.boundingBox())!.height).toBeCloseTo(box.height, 0);
  expect((await field.boundingBox())!.y).toBeCloseTo(box.y, 0);
  await name.fill("Fictional zorblat");
  await expect(field).toContainText("Other");

  await field.click();
  const menu = page.getByRole("menu", { name: "Icon" });
  await expect(menu.getByRole("menuitemradio")).toHaveCount(21);
  await expect(menu.getByRole("menuitemradio", { name: /From the name/ })).toHaveAttribute("aria-checked", "true");
  await expect(menu.getByRole("menuitemradio", { name: /From the name/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitemradio", { name: "Meat", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitemradio", { name: "Bread", exact: true })).toBeFocused();
  await expectClean(page);
  await menu.getByRole("menuitemradio", { name: "Eggs", exact: true }).click();
  await expect(menu).toBeHidden();
  await expect(field).toBeFocused();
  await expect(field).toContainText("Eggs");
  await expect(field).toContainText("picked");
  await page.getByRole("button", { name: "Save changes" }).click();

  await expect(mine.locator("[data-icon]")).toHaveAttribute("data-icon", "egg");
  await sheet.getByRole("button", { name: /Add .* Fictional zorblat/ }).click();
  await expect(sheet.locator("[data-session] .line").filter({ hasText: "Fictional zorblat" }).locator("[data-icon]")).toHaveAttribute("data-icon", "egg");

  await sheet.getByRole("button", { name: "Edit Fictional zorblat" }).click();
  await expect(field).toContainText("picked");
  await field.click();
  await menu.getByRole("menuitemradio", { name: /From the name/ }).click();
  await expect(field).toContainText("Other");
  await expect(field).toContainText("from the name");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(mine.locator("[data-icon]")).toHaveAttribute("data-icon", "other");
});

test("a recipe shows a dish until another icon is picked", async ({ page }) => {
  const { oid } = await setUp(page, "recipe");
  const foodId = await createFood(page.request, oid, "Fictional salmon");
  const saved = await page.request.post("/api/recipes", {
    headers: headers(oid),
    data: { name: "Fictional zorblat", portions: 2, finishedGrams: null, ingredients: [{ foodId, amount: 200, unit: "g" }] },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();

  await page.goto("/log");
  const sheet = await openAdd(page);
  await sheet.getByRole("button", { name: /Recipes/ }).click();
  const row = sheet.locator("[data-food-page='recipes'] .rrow").filter({ hasText: "Fictional zorblat" });
  await expect(row.locator("[data-icon]")).toHaveAttribute("data-icon", "dish");

  await sheet.getByRole("button", { name: "Edit recipe Fictional zorblat" }).click();
  const editor = page.getByRole("dialog", { name: "Edit recipe" });
  const field = editor.locator("[data-icon-field]");
  await expect(field).toContainText("Dishes");
  await field.click();
  await page.getByRole("menu", { name: "Icon" }).getByRole("menuitemradio", { name: "Fish and seafood", exact: true }).click();
  await expect(field).toContainText("picked");
  await expectClean(page);
  await editor.getByRole("button", { name: "Save recipe" }).click();
  await expect(row.locator("[data-icon]")).toHaveAttribute("data-icon", "fish");
});
