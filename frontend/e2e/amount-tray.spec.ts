import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "./base";
import { amountKeypad, amountShown, amountTape, fastAmounts, setAmount, slideTo, typeOnKeypad, useTape } from "./amountTape";
import { unitWord } from "./amountUnit";
import { beforeKeys, expectAccessible, tapKeys } from "./dial";

function headers(oid: string): Record<string, string> {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

/** The server learns usual amounts from imported food tables, and the test database has none, so the test writes them. */
function setUsual(oid: string, amounts: Record<string, number>) {
  for (const [name, grams] of Object.entries(amounts)) {
    execFileSync("psql", ["-h", "127.0.0.1", "-U", "gymbro", "-d", "gymbro", "-v", "ON_ERROR_STOP=1", "-c", `update foods set usual_quantity = ${grams} where user_id = '${oid}' and name = '${name}'`], {
      env: { ...process.env, PGPASSWORD: "gymbro" },
    });
  }
}

function foodSheet(page: Page) {
  return page.getByRole("dialog").last();
}

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function setUp(page: Page, name: string, extra: Record<string, unknown> = {}, others: string[] = [], usual: Record<string, number> = {}) {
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
  setUsual(oid, usual);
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

test("the amount tray stays at the bottom with the amount and its keys in it, and the name and card sit right above it", async ({ page }) => {
  const name = "Fictional tray skyr";
  await setUp(page, name);
  await openFood(page, name);

  const sheet = foodSheet(page);
  const tray = sheet.locator("[data-amount-tray]");
  await expect(amountShown(sheet)).toHaveText("100");
  // No size, and never logged: ×2 and ½ are keys, so only + Serving is over them.
  await expect(fastAmounts(sheet).getByRole("button")).toHaveText(["Serving"]);
  await expect(tray.getByRole("button", { name: /^Add · \d+ kcal/ })).toBeVisible();
  // Always grams: the unit is a word, not a menu.
  await expect(unitWord(sheet)).toHaveCount(0);
  await expect(sheet.locator("[data-amount-box]")).toContainText("g");

  // Low, by the thumb: the room left over is under the header, not between the card and the tray.
  const tall = await geometry(page);
  expect(tall.leadGap).toBeGreaterThan(tall.cardGap);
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

test("on a phone the amount is typed on the keys, doubled, halved and stepped, with nothing to switch", async ({ page }) => {
  const name = "Fictional tray keys egg";
  await setUp(page, name, { servingQuantity: 56, servingLabel: "stk" });
  await openFood(page, name);

  const sheet = foodSheet(page);
  const amount = amountShown(sheet);
  await expect(amountKeypad(sheet)).toHaveCount(0);
  await expect(amountTape(sheet)).toHaveCount(0);
  await expect(sheet.locator("[data-food-picker]")).toHaveCount(0);
  await expect(amount).toHaveText("56");
  await expectAccessible(page, '[role="dialog"]');

  await tapKeys(sheet, ["x2"]);
  await expect(amount).toHaveText("112");
  await expect(sheet.locator("[data-amount-size]")).toHaveText("≈ 2 stk");
  // After a key that sets it, the next digit starts a new amount.
  await tapKeys(sheet, "150");
  await expect(amount).toHaveText("150");
  await expect(sheet.getByRole("button", { name: /^Add · 150 kcal/ })).toBeVisible();
  await tapKeys(sheet, ["half"]);
  await expect(amount).toHaveText("75");
  await tapKeys(sheet, "90.5");
  await expect(amount).toHaveText("90.5");
  await tapKeys(sheet, ["⌫", "⌫"]);
  await expect(amount).toHaveText("90");
  const step = Number(/^\+([\d.]+), more$/.exec((await sheet.locator('[data-key="+"]').getAttribute("aria-label")) ?? "")?.[1]);
  expect(step).toBeGreaterThan(0);
  await tapKeys(sheet, ["+", "+", "-"]);
  await expect(amount).toHaveText(String(90 + step));
  await fastAmounts(sheet).getByRole("button", { name: "1 stk 56 g" }).click();
  await expect(amount).toHaveText("56");

  // Keys are 44px tall with room for a thumb.
  const key = (await sheet.locator('[data-key="5"]').boundingBox())!;
  expect(key.height).toBeGreaterThanOrEqual(44);
  expect(key.width).toBeGreaterThan(70);
});

test("a food sold whole starts at its usual amount and steps by it, not by the whole thing", async ({ page }) => {
  const name = "Fictional tray cabbage";
  await setUp(page, name, { pieceQuantity: 1200, pieceLabel: "stk" }, [], { [name]: 75 });
  await openFood(page, name);

  const sheet = foodSheet(page);
  await expect(amountShown(sheet)).toHaveText("75");
  await expect(fastAmounts(sheet).getByRole("button", { name: "1 stk 1200 g" })).toBeVisible();
  await tapKeys(sheet, ["+"]);
  await expect(amountShown(sheet)).toHaveText("80");
});

test("before the keys, an egg goes on a gram tape with its sizes as fast buttons, and a tap on the box opens nothing", async ({ page }) => {
  await beforeKeys(page);
  const name = "Fictional tray egg";
  await setUp(page, name, { servingQuantity: 56, servingLabel: "stk" });
  await openFood(page, name);

  const sheet = foodSheet(page);
  const box = sheet.locator("[data-amount-box]");
  const amount = amountShown(sheet);
  const fast = fastAmounts(sheet);
  // An egg starts at one, in grams: a food starts on its own portion (`defaultAmount`).
  await expect(amount).toHaveText("56");
  await expect(box.locator("[data-amount-size]")).toHaveText("≈ 1 stk");
  await expect(fast.getByRole("button", { name: "1 stk 56 g" })).toHaveAttribute("aria-pressed", "true");
  await expect(fast.getByRole("button", { name: "2 stk 112 g" })).toHaveAttribute("aria-pressed", "false");
  await expect(fast.getByRole("button", { name: "Serving", exact: true })).toBeVisible();

  // The box's empty middle opens nothing now: the tape is the way to change it.
  const at = (await box.boundingBox())!;
  await page.touchscreen.tap(at.x + at.width * 0.6, at.y + at.height / 2);
  await expect(page.locator("[data-dial], [data-number-popup]")).toHaveCount(0);
  await expect(page.getByRole("menu")).toHaveCount(0);

  await fast.getByRole("button", { name: "2 stk 112 g" }).click();
  await expect(amount).toHaveText("112");
  await expect(box.locator("[data-amount-size]")).toHaveText("≈ 2 stk");
  await expect(sheet.getByRole("button", { name: /^Add · 112 kcal/ })).toBeVisible();

  // Slid off a size, no fast button is on.
  await slideTo(sheet, 120);
  await expect(amount).toHaveText("120");
  await expect(fast.locator('[aria-pressed="true"]')).toHaveCount(0);
  await sheet.getByRole("button", { name: /^Add · 120 kcal/ }).click();
  await expect(page.locator("[data-session] button.frow").filter({ hasText: name })).toContainText("120 g");
});

test("before the keys, the amount is typed on the keypad until the tape is picked, and the pick stays on the account", async ({ page }) => {
  await beforeKeys(page);
  const name = "Fictional tray keypad egg";
  await setUp(page, name, { servingQuantity: 56, servingLabel: "stk" });
  await openFood(page, name);

  const sheet = foodSheet(page);
  const amount = amountShown(sheet);
  const fast = fastAmounts(sheet);
  const keypad = amountKeypad(sheet);
  // Never switched: the keypad, in the tape's place, its switch in the amount box.
  await expect(keypad).toBeVisible();
  await expect(amountTape(sheet)).toHaveCount(0);
  await expect(sheet.locator('[data-amount-box] [data-food-picker="keypad"]')).toHaveAttribute("aria-checked", "true");
  await expect(keypad.getByRole("button")).toHaveCount(12);

  // The first press replaces the amount; the next ones type onto it.
  await typeOnKeypad(sheet, "150");
  await expect(amount).toHaveText("150");
  await expect(sheet.getByRole("button", { name: /^Add · 150 kcal/ })).toBeVisible();
  await keypad.getByRole("button", { name: "Delete digit" }).click();
  await expect(amount).toHaveText("15");

  // A fast button sets it, and the next press starts a new amount.
  await fast.getByRole("button", { name: "2 stk 112 g" }).click();
  await expect(amount).toHaveText("112");
  await typeOnKeypad(sheet, "9");
  await expect(amount).toHaveText("9");
  await typeOnKeypad(sheet, "0.5");
  await expect(amount).toHaveText("90.5");

  // Keys are 44px tall and as wide as a third of the tray.
  const key = (await keypad.locator('[data-key="5"]').boundingBox())!;
  expect(key.height).toBeGreaterThanOrEqual(44);
  expect(key.width).toBeGreaterThan(90);

  // The tape instead: picked once, it's on the account.
  await sheet.locator('[data-food-picker="tape"]').click();
  await expect(amountTape(sheet)).toBeVisible();
  await expect(keypad).toHaveCount(0);
  await expect(amount).toHaveText("90.5");
  await expect.poll(async () => {
    const answer = await page.request.get("/api/profile", { headers: { "X-Test-Oid": await page.evaluate(() => sessionStorage.getItem("gymbro-e2e-oid") ?? "") } });
    return (await answer.json()).profile?.foodPicker;
  }).toBe("tape");
  await sheet.getByRole("button", { name: /^Add · \d+ kcal/ }).click();
  await openFood(page, name);
  await expect(amountTape(sheet)).toBeVisible();
  await expect(keypad).toHaveCount(0);
});

test("the first button is the amount logged last time, then the amounts from before it", async ({ page }) => {
  const name = "Fictional tray kesam";
  await setUp(page, name);
  await openFood(page, name);

  const sheet = foodSheet(page);
  const amount = amountShown(sheet);
  const fast = fastAmounts(sheet);
  await expect(fast.getByRole("button", { name: /last time/ })).toHaveCount(0);
  for (const grams of [230, 170]) {
    await setAmount(sheet, grams);
    await sheet.getByRole("button", { name: new RegExp(`^Add · ${grams} kcal`) }).click();
    await expect(page.locator("[data-session] button.frow").filter({ hasText: `${grams} g` })).toContainText(name);
    if (grams === 230) await openFood(page, name);
  }

  // Opened again from Your foods, not Recent, it starts at the last amount too.
  await openFood(page, name);
  await expect(amount).toHaveText("170");
  const last = fast.getByRole("button").first();
  await expect(last).toHaveAccessibleName("170 g last time");
  await fast.getByRole("button", { name: "230 g", exact: true }).click();
  await expect(amount).toHaveText("230");
  await last.click();
  await expect(amount).toHaveText("170");
  await expect(sheet.getByRole("button", { name: /^Add · 170 kcal/ })).toBeVisible();

  // Editing an entry: no last time.
  await sheet.getByRole("button", { name: "Back", exact: true }).click();
  await sheet.getByRole("button", { name: "Done" }).click();
  await page.locator("main button.frow").filter({ hasText: name }).first().click();
  await expect(page.getByRole("dialog", { name: "Edit food" })).toBeVisible();
  await expect(foodSheet(page).getByRole("button", { name: /last time/ })).toHaveCount(0);

  // Picking it as a recipe ingredient: the same button leads, found by search rather than recents.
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
  const picked = fastAmounts(recipe);
  await expect(picked.getByRole("button").first()).toHaveAccessibleName("170 g last time");
  await expect(amountShown(recipe)).toHaveText("170");
  await setAmount(recipe, 100);
  await picked.getByRole("button").first().click();
  await expect(amountShown(recipe)).toHaveText("170");
  await expect(recipe.getByRole("button", { name: /^Add to recipe · 170 kcal/ })).toBeVisible();
});

test("before the keys, the tape's tick follows the food: a gram for oil, ten for chicken, half a serving with no weight", async ({ page }) => {
  await beforeKeys(page);
  const oil = "Fictional tray olje";
  const chicken = "Fictional tray kylling";
  const bar = "Fictional tray bar";
  await setUp(page, oil, {}, [chicken], { [oil]: 10, [chicken]: 150 });
  const sheet = foodSheet(page);
  const amount = amountShown(sheet);
  const tape = amountTape(sheet);

  // Oil starts at its usual 10 g, not 100, and goes by the gram.
  await openFood(page, oil);
  await expect(amount).toHaveText("10");
  await expect(fastAmounts(sheet).getByRole("button")).toHaveText(["5 g", "10 g", "20 g", "Serving"]);
  await useTape(sheet);
  await tape.focus();
  await tape.press("ArrowRight");
  await expect(amount).toHaveText("11");

  // Chicken starts at 150 g and goes by ten.
  await sheet.getByRole("button", { name: "Back", exact: true }).click();
  await openFood(page, chicken);
  await expect(amount).toHaveText("150");
  await tape.focus();
  await tape.press("ArrowRight");
  await expect(amount).toHaveText("160");
  await tape.press("PageDown");
  await expect(Number(await tape.getAttribute("aria-valuenow"))).toBeLessThan(160);

  // A food with no weight counts its servings on the tape, in halves.
  await sheet.getByRole("button", { name: "Back", exact: true }).click();
  const created = await page.request.post("/api/foods", {
    headers: headers(await page.evaluate(() => sessionStorage.getItem("gymbro-e2e-oid") ?? "")),
    data: { name: bar, nutrientBasis: "per_serving", kcalPer100: 80, proteinPer100: 10 },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  await page.reload();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("dialog", { name: "Add" }).getByRole("button", { name: "Search", exact: true }).click();
  await foodSheet(page).getByRole("searchbox", { name: "Search foods" }).blur();
  await expect(page.locator(".sheet-root.sheet-enter-active")).toHaveCount(0);
  await foodSheet(page).getByRole("button", { name: /My foods/ }).click();
  await openFood(page, bar);
  await expect(amount).toHaveText("1");
  await expect(tape).toHaveAccessibleName(/^Amount tape, serving/);
  await tape.focus();
  await tape.press("ArrowRight");
  await expect(amount).toHaveText("1.5");
  await expect(sheet.getByRole("button", { name: /^Add · 120 kcal/ })).toBeVisible();
});

test.describe("with a keyboard", () => {
  test.use({ hasTouch: false, isMobile: false });

  test("typed amounts stand: the tape follows the field, even while it is still sliding", async ({ page }) => {
    const name = "Fictional tray typed";
    await setUp(page, name);
    await openFood(page, name);
    const sheet = foodSheet(page);
    const field = sheet.getByLabel("Amount in g");
    // Out of range and straight back, key by key: the tape's slide to 10001 never sends that number back.
    await field.fill("10001");
    await field.fill("");
    await field.pressSequentially("150", { delay: 60 });
    await page.waitForTimeout(400);
    await expect(field).toHaveValue("150");
    await expect(amountTape(sheet)).toHaveAttribute("aria-valuenow", "150");
    await expect(sheet.getByRole("button", { name: /^Add · 150 kcal/ })).toBeVisible();
  });
});
