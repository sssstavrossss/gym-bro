import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

function headers(oid: string): Record<string, string> {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

async function clock(page: Page) {
  return page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const format = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
    const today = format.format(new Date());
    const [y, m, d] = today.split("-").map(Number);
    const next = new Date(Date.UTC(y, m - 1, d + 1));
    return { zone, today, tomorrow: next.toISOString().slice(0, 10) };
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

async function logFood(request: APIRequestContext, oid: string, date: string, zone: string, name: string, time: string, kcal: number) {
  const response = await request.post("/api/log-entries", {
    headers: headers(oid),
    data: {
      idempotencyKey: `${name}-${time}`,
      localDate: date,
      timeZone: zone,
      name,
      time,
      kcal,
      protein: 10,
      fat: 5,
      carbs: 20,
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

async function names(request: APIRequestContext, oid: string, date: string): Promise<string[]> {
  const listed = await request.get(`/api/log-entries?date=${date}`, { headers: headers(oid) });
  const body = await listed.json();
  return body.entries.map((entry: { name: string; time: string }) => `${entry.time} ${entry.name}`).sort();
}

/** Waits for a sheet to stop sliding: the same top twice, 150ms apart. */
async function settled(locator: Locator) {
  await expect.poll(async () => {
    const first = (await locator.boundingBox())?.y;
    await new Promise((resolve) => setTimeout(resolve, 150));
    return first !== undefined && first === (await locator.boundingBox())?.y;
  }).toBe(true);
}

async function setUp(page: Page, prefix: string) {
  const oid = `e2e-${prefix}-${Date.now()}-${test.info().project.name}`;
  const when = await clock(page);
  await putWeighIn(page.request, oid, when.today, when.zone);
  await putProfile(page.request, oid, when.zone);
  await logFood(page.request, oid, when.today, when.zone, "Fictional oats", "08:15", 200);
  await logFood(page.request, oid, when.today, when.zone, "Fictional broth", "12:30", 50);
  await logFood(page.request, oid, when.today, when.zone, "Fictional pear", "16:00", 90);
  await sign(page, oid);
  return { oid, when };
}

test("select two entries, move them to tomorrow, and undo", async ({ page }) => {
  const { oid, when } = await setUp(page, "move");
  await page.goto("/log");
  await expect(page.getByRole("heading", { name: "Log" })).toBeVisible();

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.locator("main button.frow").filter({ hasText: "Fictional oats" }).click();
  await page.locator("main button.frow").filter({ hasText: "Fictional broth" }).click({ modifiers: ["Shift"] });
  const bar = page.getByRole("toolbar", { name: "Selected entries" });
  await expect(bar).toContainText("2 ·");
  const moveButton = bar.getByRole("button", { name: "Move to…" });
  const box = await moveButton.boundingBox();
  expect(box && box.width >= 44 && box.height >= 44).toBeTruthy();
  await moveButton.click();

  const sheet = page.getByRole("dialog", { name: "Move to" });
  await expect(sheet.getByRole("heading", { name: /Move 2 items to/ })).toBeVisible();
  // Already on today, so the sheet starts on another day: yesterday, or tomorrow for an account set up today.
  await expect(sheet.getByRole("radio", { name: /^Tomorrow/ })).toBeChecked();
  const here = sheet.getByRole("radio", { name: /^Today/ });
  await expect(here).toHaveAttribute("aria-disabled", "true");
  await expect(here).toContainText("they're here");
  // Playwright won't tap a control marked disabled; a finger still can.
  await here.click({ force: true });
  await expect(sheet.getByRole("alert")).toHaveText("They're already on that day.");
  await expect(sheet.getByRole("radio", { name: /^Tomorrow/ })).toBeChecked();

  await sheet.getByRole("button", { name: "Move to tomorrow" }).click();
  await expect(page.getByText(/Moved 2 items · 250 kcal to tomorrow/)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/log/${when.tomorrow}$`));
  await expect(page.locator("main button.frow").filter({ hasText: "Fictional oats" })).toHaveCount(1);
  expect(await names(page.request, oid, when.tomorrow)).toEqual(["08:15 Fictional oats", "12:30 Fictional broth"]);
  expect(await names(page.request, oid, when.today)).toEqual(["16:00 Fictional pear"]);

  await page.locator(".toast").filter({ hasText: "Moved 2 items" }).getByRole("button", { name: "Undo" }).click();
  await expect(page.locator("main button.frow").filter({ hasText: "Fictional oats" })).toHaveCount(0);
  await expect.poll(() => names(page.request, oid, when.today)).toEqual(["08:15 Fictional oats", "12:30 Fictional broth", "16:00 Fictional pear"]);
  expect(await names(page.request, oid, when.tomorrow)).toEqual([]);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a swiped row and the edit tray each move one entry", async ({ page }) => {
    const { oid, when } = await setUp(page, "move-phone");
    await page.goto("/log");
    await expect(page.getByRole("heading", { name: "Log" })).toBeVisible();

    // The edit tray: Copy, Move and Delete share a row, with Save under them.
    await page.locator("main button.frow").filter({ hasText: "Fictional pear" }).click();
    const move = page.getByRole("button", { name: "Move to another day", exact: true });
    await expect(move).toBeVisible();
    const save = page.getByRole("button", { name: /^Save · / });
    await settled(save);
    const [moveBox, saveBox] = [await move.boundingBox(), await save.boundingBox()];
    if (!moveBox || !saveBox) throw new Error("no tray");
    expect(moveBox.height).toBeGreaterThanOrEqual(44);
    expect(moveBox.y + moveBox.height).toBeLessThanOrEqual(saveBox.y + 1);
    expect(saveBox.width).toBeGreaterThan(300);
    expect(saveBox.x + saveBox.width).toBeLessThanOrEqual(390);
    await move.click();
    const sheet = page.getByRole("dialog", { name: "Move to" });
    await expect(sheet.getByRole("heading", { name: /Move 1 item to/ })).toBeVisible();
    await settled(sheet.getByRole("button", { name: "Move to tomorrow" }));
    await sheet.getByRole("button", { name: "Move to tomorrow" }).click();
    await expect(page.getByText(/Moved 1 item · 90 kcal to tomorrow/)).toBeVisible();
    await expect.poll(() => names(page.request, oid, when.tomorrow)).toEqual(["16:00 Fictional pear"]);

    // A swipe shows Copy to…, Move to… and Delete.
    await page.goto("/log");
    const row = page.locator("main .line").filter({ hasText: "Fictional oats" });
    const rowBox = await row.boundingBox();
    if (!rowBox) throw new Error("no row");
    const y = rowBox.y + rowBox.height / 2;
    await page.mouse.move(rowBox.x + rowBox.width - 20, y);
    await page.mouse.down();
    for (let step = 1; step <= 10; step += 1) await page.mouse.move(rowBox.x + rowBox.width - 20 - step * 26, y);
    await page.mouse.up();
    const swiped = page.getByRole("button", { name: "Move Fictional oats to another day" });
    await expect(swiped).toBeVisible();
    await expect(page.getByRole("button", { name: "Copy Fictional oats to another day" })).toBeVisible();
    await swiped.click();
    await expect(sheet.getByRole("heading", { name: /Move 1 item to/ })).toBeVisible();
    await settled(sheet.getByRole("button", { name: "Move to tomorrow" }));
    await sheet.getByRole("button", { name: "Move to tomorrow" }).click();
    await expect(page.getByText(/Moved 1 item · 200 kcal to tomorrow/)).toBeVisible();
    await expect.poll(() => names(page.request, oid, when.tomorrow)).toEqual(["08:15 Fictional oats", "16:00 Fictional pear"]);
    expect(await names(page.request, oid, when.today)).toEqual(["12:30 Fictional broth"]);
  });
});
