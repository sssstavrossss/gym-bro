import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

const widths = [390, 820, 1440] as const;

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
  return response.json();
}

async function putWeighIn(request: APIRequestContext, oid: string, date: string, zone: string) {
  const response = await request.put(`/api/weigh-ins/${date}`, {
    headers: headers(oid),
    data: { kg: 83.6, timeZone: zone },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

async function openToday(page: Page, oid: string, width: number) {
  await page.setViewportSize({ width, height: width >= 1024 ? 900 : 844 });
  await sign(page, oid);
  await page.goto("/today");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
}

async function expectClean(page: Page) {
  // A toast fading in or out is part-transparent, so axe would read its text as low contrast.
  const results = await new AxeBuilder({ page }).exclude(".toast-enter-active").exclude(".toast-leave-active").analyze();
  const serious = results.violations.filter((item) => item.impact === "serious" || item.impact === "critical");
  expect(serious, JSON.stringify(serious.map((item) => ({
    id: item.id,
    impact: item.impact,
    nodes: item.nodes.slice(0, 3).map((node) => node.html),
  })))).toEqual([]);
}

async function expectNoSideScroll(page: Page) {
  const overflow = await page.evaluate(() => {
    const scroller = document.querySelector(".scroller");
    const root = document.documentElement;
    const scrollerOk = !scroller || scroller.scrollWidth <= scroller.clientWidth + 1;
    return root.scrollWidth <= root.clientWidth + 1 && scrollerOk;
  });
  expect(overflow).toBe(true);
}

async function expectNumbersWhole(page: Page) {
  const clipped = await page.evaluate(() => {
    return [...document.querySelectorAll("[data-num]")].filter((node) => {
      const box = node.getBoundingClientRect();
      return box.width > 0 && node.scrollWidth > node.clientWidth + 1;
    }).map((node) => node.textContent);
  });
  expect(clipped).toEqual([]);
}

function foodSheet(page: Page) {
  return page.getByRole("dialog", { name: /^(Add food|Edit food)$/ });
}

// A 44px box can measure as 43.999996. Half a pixel covers that. A 40px control still fails.
async function expectTouchTarget(locator: Locator, minimum = 44) {
  const box = await locator.boundingBox();
  expect(box, "touch target is on screen").not.toBeNull();
  const specified = await locator.evaluate((element) => {
    const style = getComputedStyle(element);
    const read = (value: string) => {
      const parsed = Number.parseFloat(value);
      return Number.isFinite(parsed) ? parsed : 0;
    };
    return {
      width: Math.max(read(style.width), read(style.minWidth)),
      height: Math.max(read(style.height), read(style.minHeight)),
    };
  });
  expect(specified.width).toBeGreaterThanOrEqual(minimum - 0.5);
  expect(specified.height).toBeGreaterThanOrEqual(minimum - 0.5);
  expect(box!.width).toBeGreaterThanOrEqual(minimum - 0.5);
  expect(box!.height).toBeGreaterThanOrEqual(minimum - 0.5);
}

function macroField(page: Page, name: string) {
  return foodSheet(page).getByRole("textbox", { name, exact: true });
}

async function openQuickAdd(page: Page, width: number) {
  if (width >= 1024) {
    await page.getByRole("button", { name: "Add food" }).click();
  } else {
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("dialog", { name: "Add" }).getByRole("button", { name: "Search", exact: true }).click();
  }
  await expect(page.getByRole("dialog", { name: "Add", exact: true })).toBeHidden();
  await foodSheet(page).getByRole("searchbox", { name: "Search foods" }).blur();
  await expect(page.getByRole("heading", { name: "Add food" })).toBeVisible();
  await foodSheet(page).getByRole("radio", { name: "Quick add" }).click();
  await expect(page.getByRole("radio", { name: "Quick add" })).toBeChecked();
}

test("today empty, quick add, on target, edit, undo, and no sideways scroll", async ({ page }) => {
  const oid = `e2e-food-${Date.now()}-${test.info().project.name}`;
  const when = await clock(page);
  await putWeighIn(page.request, oid, when.today, when.zone);
  const profile = await putProfile(page.request, oid, when.zone);
  const target = profile.targets.kcal as number;

  for (const width of [375, ...widths, 1920]) {
    await openToday(page, oid, width);
    await expectNoSideScroll(page);
  }

  await openToday(page, oid, 390);
  await expect(page.getByRole("button", { name: /Log your first food today/ })).toBeVisible();
  await expect(page.getByText("Open log")).toHaveCount(0);
  await expectClean(page);

  await page.getByRole("button", { name: "Add", exact: true }).click();
  const food = page.getByRole("dialog", { name: "Add" }).getByRole("button", { name: "Search", exact: true });
  // The fan's buttons spread out from the +; measure once they've landed.
  await page.waitForFunction(() => document.querySelector(".fan-root.spread") && document.getAnimations().every((item) => item.playState !== "running"));
  await expectTouchTarget(food);
  await food.click();
  await expect(page.getByRole("dialog", { name: "Add", exact: true })).toBeHidden();
  const close = foodSheet(page).getByRole("button", { name: "Close", exact: true });
  await expectTouchTarget(close);
  await expectClean(page);
  await close.click();

  await openToday(page, oid, 820);
  await expect(page.getByText("Nothing logged yet today")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open log" })).toBeVisible();

  await openQuickAdd(page, 820);
  await macroField(page, "Name (optional)").fill("Fictional bar");
  await macroField(page, "Calories").fill(String(target));
  await macroField(page, "Protein").fill("10");
  await macroField(page, "Fat").fill("5");
  await macroField(page, "Carbs").fill("20");
  await foodSheet(page).getByRole("button", { name: /Add · .*kcal/ }).click();
  await expect(page.locator("[data-session] button.frow").filter({ hasText: "Fictional bar" })).toBeVisible();
  await foodSheet(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByRole("img", { name: /Calories.*on target/ })).toBeVisible();
  await expect(page.locator("main button.frow").filter({ hasText: "Fictional bar" })).toBeVisible();
  await expectNoSideScroll(page);
  await expectClean(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".wbig")).toHaveCount(0);
  await expect(page.locator("main button.frow").filter({ hasText: "Fictional bar" })).toBeVisible();
  await expectClean(page);

  await page.locator("main button.frow").filter({ hasText: "Fictional bar" }).click();
  await expect(page.getByRole("heading", { name: "Edit food" })).toBeVisible();
  const deleteButton = page.getByRole("button", { name: "Delete", exact: true });
  await expectTouchTarget(deleteButton);
  await macroField(page, "Calories").fill(String(target + 500));
  // Copy, Move and Delete share one row on a phone, with Save across the width under them, four digits and all.
  const copyButton = foodSheet(page).getByRole("button", { name: "Copy to another day" });
  const moveButton = foodSheet(page).getByRole("button", { name: "Move to another day" });
  const saveButton = foodSheet(page).getByRole("button", { name: /Save · \d,\d{3} kcal/ });
  await expect(copyButton).toHaveText("Copy");
  await expect(moveButton).toHaveText("Move");
  // One row: every button's box overlaps the others vertically. WebKit can sit them a few pixels apart.
  const [saveBox, ...boxes] = await Promise.all([saveButton, copyButton, moveButton, deleteButton].map(async (button) => (await button.boundingBox())!));
  const lowestTop = Math.max(...boxes.map((box) => box.y));
  const highestBottom = Math.min(...boxes.map((box) => box.y + box.height));
  expect(lowestTop, `button tops ${boxes.map((box) => Math.round(box.y)).join(", ")}`).toBeLessThan(highestBottom);
  expect(saveBox.y).toBeGreaterThanOrEqual(highestBottom - 1);
  expect(saveBox.width).toBeGreaterThan(boxes[2].x + boxes[2].width - boxes[0].x - 2);
  await saveButton.click();
  await expect(page.getByRole("img", { name: /Calories.*, over/ })).toBeVisible();
  await expect(page.getByText(/over/).first()).toBeVisible();

  await page.locator("main button.frow").filter({ hasText: "Fictional bar" }).click();
  await deleteButton.click();
  // Delete sits above Save now, where the toast lands once the sheet closes; a mouse resting there would hold it
  // (WebKit counts the toast moving under it as a move).
  await page.mouse.move(0, 0);
  // Earlier toasts are cut short; wait for the delete's own Undo to come to the front.
  const undo = page.locator(".toast.front").filter({ hasText: "Deleted Fictional bar" }).getByRole("button", { name: "Undo" });
  await expect(undo).toBeVisible();
  await undo.click();
  await expect(page.locator("main button.frow").filter({ hasText: "Fictional bar" })).toBeVisible();

  for (const width of widths) {
    await page.setViewportSize({ width, height: width >= 1024 ? 900 : 844 });
    await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
    if (width < 600) await expect(page.locator(".wbig")).toHaveCount(0);
    else await expect(page.locator(".wbig")).toBeVisible();
    await expectNoSideScroll(page);
    if (width < 600) await expect(page.getByText("Open log")).toHaveCount(0);
    else await expect(page.getByRole("link", { name: "Open log" })).toBeVisible();
  }
});

test("an add the server can't take waits on the phone and goes under the same key", async ({ page }) => {
  const oid = `e2e-pending-${Date.now()}-${test.info().project.name}`;
  const when = await clock(page);
  await putWeighIn(page.request, oid, when.today, when.zone);
  await putProfile(page.request, oid, when.zone);
  await openToday(page, oid, 390);
  await openQuickAdd(page, 390);
  const keys: string[] = [];
  await page.route("**/api/log-entries", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const key = (route.request().postDataJSON() as { idempotencyKey?: string } | null)?.idempotencyKey;
    if (key) keys.push(key);
    return route.abort();
  });
  await macroField(page, "Name (optional)").fill("Fictional shake");
  await macroField(page, "Calories").fill("250");
  await macroField(page, "Protein").fill("20");
  await macroField(page, "Fat").fill("8");
  await macroField(page, "Carbs").fill("12");
  await foodSheet(page).getByRole("button", { name: /Add ·/ }).click();
  await expect(page.locator("[data-session] button.frow").filter({ hasText: "Fictional shake" })).toBeVisible();
  await foodSheet(page).getByRole("button", { name: "Close", exact: true }).click();
  const row = page.locator("main button.frow").filter({ hasText: "Fictional shake" });
  await expect(row.locator('[data-queued="waiting"]')).toBeVisible();
  await expect(page.locator("[data-offline-line]")).toBeVisible();

  await page.unroute("**/api/log-entries");
  // The phone getting a network is one of the moments the app tries again.
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("Back online. 1 food sent.")).toBeVisible();
  await expect(row.locator("[data-queued]")).toHaveCount(0);
  await expect(page.locator("[data-offline-line]")).toHaveCount(0);
  const listed = await page.request.get(`/api/log-entries?date=${when.today}`, { headers: headers(oid) });
  expect(listed.ok()).toBeTruthy();
  const body = await listed.json();
  expect(body.entries).toHaveLength(1);
  expect(body.entries[0].name).toBe("Fictional shake");
  expect(body.entries[0].source).toBe("quick");
  expect(body.entries[0].grams).toBeNull();
  expect(keys.length).toBeGreaterThan(0);
  expect(new Set(keys).size).toBe(1);
  expect(body.entries[0].idempotencyKey).toBe(keys[0]);
});

test("kcal and macro numbers stay whole at the largest text size", async ({ page }) => {
  const oid = `e2e-ax5-${Date.now()}-${test.info().project.name}`;
  const when = await clock(page);
  await putWeighIn(page.request, oid, when.today, when.zone);
  await putProfile(page.request, oid, when.zone);
  await openToday(page, oid, 390);
  await openQuickAdd(page, 390);
  await macroField(page, "Calories").fill("1800");
  await macroField(page, "Protein").fill("150");
  await macroField(page, "Fat").fill("60");
  await macroField(page, "Carbs").fill("180");
  await foodSheet(page).getByRole("button", { name: /Add ·/ }).click();
  await foodSheet(page).getByRole("button", { name: "Close", exact: true }).click();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "53px";
    window.dispatchEvent(new Event("resize"));
  });
  await expect(page.getByRole("img", { name: /Calories/ })).toBeVisible();
  await expectNumbersWhole(page);
  await expectNoSideScroll(page);
  await expectTouchTarget(page.locator("main button.frow").filter({ hasText: "Quick add" }));
});
