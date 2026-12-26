import { execFileSync } from "node:child_process";
import { amountShown, fastAmounts, setAmount } from "./amountTape";
import { expect, test, type BrowserContext, type Locator, type Page } from "./base";

function headers(oid: string): Record<string, string> {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

function foodSheet(page: Page) {
  return page.getByRole("dialog", { name: /^(Add food|Edit food)$/ });
}

async function setUp(page: Page, oid: string) {
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const format = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
    return { zone, today: format.format(new Date()) };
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
    data: { name: "Fictional rye bread", nutrientBasis: "per_100", basis: "g", kcalPer100: 250, proteinPer100: 9, fatPer100: 3, carbsPer100: 45 },
  });
  expect(food.ok(), await food.text()).toBeTruthy();
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  return { ...when, foodId: (await food.json()).id as string };
}

/** Logs the food at each amount that many days ago, for someone set up a month ago. Returns the date of a day that many days ago. */
async function loggedBefore(page: Page, oid: string, when: Awaited<ReturnType<typeof setUp>>, logs: [days: number, amount: number][]) {
  execFileSync("psql", [
    "-h", "127.0.0.1", "-U", "gymbro", "-d", "gymbro",
    "-c", `UPDATE profiles SET created_at = created_at - interval '30 days' WHERE user_id = '${oid}'`,
  ], { env: { ...process.env, PGPASSWORD: "gymbro" } });
  const daysAgo = (days: number) => new Date(Date.parse(`${when.today}T12:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  for (const [days, amount] of logs) {
    const logged = await page.request.post("/api/log-entries", {
      headers: headers(oid),
      data: { idempotencyKey: `${oid}-${amount}`, localDate: daysAgo(days), time: "08:00", timeZone: when.zone, foodId: when.foodId, amount, unit: "g" },
    });
    expect(logged.ok(), await logged.text()).toBeTruthy();
  }
  return daysAgo;
}

async function openAddFood(page: Page) {
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("dialog", { name: "Add" }).getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Add food" })).toBeVisible();
  return foodSheet(page).getByRole("searchbox", { name: "Search foods" });
}

async function addRyeOffline(page: Page) {
  const search = await openAddFood(page);
  await expect(search).toHaveAttribute("placeholder", "Search your foods");
  await expect(foodSheet(page).locator("[data-offline-search]")).toContainText("Searching the full food list needs a connection.");
  await search.fill("rye");
  await foodSheet(page).getByRole("button", { name: /^Fictional rye bread/ }).click();
  await expect(foodSheet(page).locator("[data-offline-note]")).toContainText("This saves on your phone");
  await foodSheet(page).getByRole("button", { name: /^Add · \d+ kcal/ }).click();
  await expect(page.locator("[data-session] button.frow").filter({ hasText: "Fictional rye bread" })).toBeVisible();
  await foodSheet(page).getByRole("button", { name: "Close", exact: true }).click();
}

test("offline: log from kept foods, see what waits, and it sends once back", async ({ page, context }) => {
  const oid = `e2e-offline-${Date.now()}-${test.info().project.name}`;
  await page.setViewportSize({ width: 390, height: 844 });
  const when = await setUp(page, oid);
  await page.goto("/today");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  // Online once, so My foods is kept on the phone.
  await openAddFood(page);
  await expect(foodSheet(page).getByRole("button", { name: /My foods 1/ })).toBeVisible();
  await foodSheet(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator("[data-offline-line]")).toHaveCount(0);

  await context.setOffline(true);
  const line = page.locator("[data-offline-line]");
  await expect(line).toContainText("Offline");
  await line.click();
  const sheet = page.getByRole("dialog", { name: "You're offline" });
  await expect(sheet).toContainText("Gym Bro keeps working on this phone");
  await expect(sheet).toContainText("Nothing waiting to send");
  await expect(sheet).toContainText("Needs a connection");
  await sheet.getByRole("button", { name: "Close" }).click();

  await addRyeOffline(page);
  const row = page.locator("main button.frow").filter({ hasText: "Fictional rye bread" });
  await expect(row.locator('[data-queued="waiting"]')).toContainText("waiting");
  await line.click();
  await expect(sheet).toContainText("1 food waiting to send");
  await expect(sheet).toContainText("Macros already count them.");
  await sheet.getByRole("button", { name: "Close" }).click();

  // An edit offline saves on the phone too.
  await row.click();
  await expect(page.getByRole("dialog", { name: "Edit food" })).toBeVisible();
  await expect(foodSheet(page).locator("[data-offline-note]")).toContainText("Offline. This saves on your phone and sends when you're back online.");
  await foodSheet(page).getByRole("button", { name: /^Save ·/ }).click();
  await expect(foodSheet(page)).toBeHidden();

  await context.setOffline(false);
  await expect(page.getByText("Back online. 1 food sent.")).toBeVisible();
  await expect(line).toHaveCount(0);
  await expect(row.locator("[data-queued]")).toHaveCount(0);
  const listed = await page.request.get(`/api/log-entries?date=${when.today}`, { headers: headers(oid) });
  const body = await listed.json();
  expect(body.entries).toHaveLength(1);
  expect(body.entries[0]).toMatchObject({ name: "Fictional rye bread", foodId: when.foodId });
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("offline: a food logged again starts at the amount logged last on this phone (#527)", async ({ page, context }) => {
    const oid = `e2e-offline-last-${Date.now()}-${test.info().project.name}`;
    await page.setViewportSize({ width: 390, height: 844 });
    await setUp(page, oid);
    await page.goto("/today");
    await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
    await openAddFood(page);
    await expect(foodSheet(page).getByRole("button", { name: /My foods 1/ })).toBeVisible();
    await foodSheet(page).getByRole("button", { name: "Close", exact: true }).click();

    await context.setOffline(true);
    await expect(page.locator("[data-offline-line]")).toContainText("Offline");
    const search = await openAddFood(page);
    const openRye = async () => {
      await search.fill("rye");
      await foodSheet(page).getByRole("button", { name: /^Fictional rye bread/ }).click();
    };
    for (const grams of [230, 170]) {
      await openRye();
      await setAmount(foodSheet(page), grams);
      await foodSheet(page).getByRole("button", { name: /^Add · \d+ kcal/ }).click();
      await expect(page.locator("[data-session] button.frow").filter({ hasText: `${grams} g` })).toContainText("Fictional rye bread");
    }

    await openRye();
    await expect(amountShown(foodSheet(page))).toHaveText("170");
    const fast = fastAmounts(foodSheet(page)).getByRole("button");
    await expect(fast.first()).toHaveAccessibleName("170 g last time");
    await expect(fast.filter({ hasText: "230 g" })).toBeVisible();
  });

  test("a food opened on an old day while the recent foods load starts at its last amount once they're in, not at that day's (#535)", async ({ page }) => {
    const oid = `e2e-late-recents-${Date.now()}-${test.info().project.name}`;
    await page.setViewportSize({ width: 390, height: 844 });
    const when = await setUp(page, oid);
    const daysAgo = await loggedBefore(page, oid, when, [[20, 60], [1, 230]]);
    let answer = () => {};
    const answered = new Promise<void>((resolve) => { answer = resolve; });
    await page.route("**/api/foods/recents", async (route) => {
      await answered;
      await route.continue();
    });

    await page.goto(`/log/${daysAgo(20)}`);
    await expect(page.locator("main button.frow").filter({ hasText: "Fictional rye bread" })).toContainText("60 g");
    const search = await openAddFood(page);
    await search.fill("rye");
    await foodSheet(page).getByRole("button", { name: /^Fictional rye bread/ }).click();
    await expect(amountShown(foodSheet(page))).toHaveText(/^\d+$/);
    await expect(amountShown(foodSheet(page))).not.toHaveText("60");
    answer();
    await expect(amountShown(foodSheet(page))).toHaveText("230");
  });

  test("a food whose last log was deleted on an older day starts at the log before it, also opened again without a server (#537)", async ({ page }) => {
    const oid = `e2e-deleted-last-${Date.now()}-${test.info().project.name}`;
    await page.setViewportSize({ width: 390, height: 844 });
    const when = await setUp(page, oid);
    const daysAgo = await loggedBefore(page, oid, when, [[10, 60], [3, 230]]);

    await page.goto(`/log/${daysAgo(3)}`);
    await page.locator("main button.frow").filter({ hasText: "Fictional rye bread" }).click();
    const refreshed = page.waitForResponse("**/api/foods/recents");
    await foodSheet(page).getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.locator(".toast").filter({ hasText: "Deleted Fictional rye bread" })).toBeVisible();
    await refreshed;

    // Not page.route: WebKit no longer asks it about the requests of a tab's second load.
    await page.addInitScript(() => { window.fetch = () => Promise.reject(new TypeError("Failed to fetch")); });
    await page.goto("/today");
    await expect(page.locator("[data-offline-line]")).toContainText("Offline");
    const search = await openAddFood(page);
    await search.fill("rye");
    await foodSheet(page).getByRole("button", { name: /^Fictional rye bread/ }).click();
    await expect(amountShown(foodSheet(page))).toHaveText("60");
  });
});

test("offline: an add the server refuses shows couldn't send and can be deleted", async ({ page, context }) => {
  const oid = `e2e-refused-${Date.now()}-${test.info().project.name}`;
  await page.setViewportSize({ width: 390, height: 844 });
  const when = await setUp(page, oid);
  await page.goto("/today");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  await openAddFood(page);
  await expect(foodSheet(page).getByRole("button", { name: /My foods 1/ })).toBeVisible();
  await foodSheet(page).getByRole("button", { name: "Close", exact: true }).click();

  await context.setOffline(true);
  await addRyeOffline(page);
  // The food goes while the phone is offline (deleted on another device).
  expect((await page.request.delete(`/api/foods/${when.foodId}`, { headers: headers(oid) })).ok()).toBeTruthy();
  await context.setOffline(false);

  await expect(page.getByText(/1 food couldn't send/)).toBeVisible();
  const row = page.locator("main button.frow").filter({ hasText: "Fictional rye bread" });
  await expect(row.locator('[data-queued="failed"]')).toContainText("couldn't send");
  await expect(row).not.toContainText("kcal");
  await row.click();
  const note = foodSheet(page).locator("[data-offline-note]");
  await expect(note).toContainText("Couldn't send:");
  await expect(note).toContainText("Save keeps it as a quick add.");
  await foodSheet(page).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(row).toHaveCount(0);
  const listed = await page.request.get(`/api/log-entries?date=${when.today}`, { headers: headers(oid) });
  expect((await listed.json()).entries).toHaveLength(0);
});

/** Adds rye offline, then comes back: the server makes the entry and the connection drops before its answer arrives. */
async function addRyeAndLoseTheAnswer(page: Page, context: BrowserContext, oid: string) {
  await page.setViewportSize({ width: 390, height: 844 });
  const when = await setUp(page, oid);
  await page.goto("/today");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  await openAddFood(page);
  await expect(foodSheet(page).getByRole("button", { name: /My foods 1/ })).toBeVisible();
  await foodSheet(page).getByRole("button", { name: "Close", exact: true }).click();

  await context.setOffline(true);
  await addRyeOffline(page);
  let lost = false;
  await page.route((url) => url.pathname === "/api/log-entries", async (route) => {
    if (route.request().method() !== "POST" || lost) return route.continue();
    lost = true;
    await route.fetch();
    await context.setOffline(true);
    await route.abort();
  });
  await context.setOffline(false);
  await expect.poll(() => lost).toBe(true);
  await expect(page.locator("[data-offline-line]")).toContainText("Offline");
  return { ...when, oid };
}

test("offline: an entry edited after its add's answer was lost keeps the edit", async ({ page, context }) => {
  const when = await addRyeAndLoseTheAnswer(page, context, `e2e-lost-edit-${Date.now()}-${test.info().project.name}`);
  await page.locator("main button.frow").filter({ hasText: "Fictional rye bread" }).click();
  await expect(page.getByRole("dialog", { name: "Edit food" })).toBeVisible();
  await foodSheet(page).getByRole("textbox", { name: "Amount in g" }).fill("150");
  await foodSheet(page).getByRole("button", { name: "Save · 375 kcal" }).click();
  await expect(foodSheet(page)).toBeHidden();

  // Back online: the add goes again (the server answers with the entry it made), then the edit.
  await context.setOffline(false);
  await expect(page.locator("[data-offline-line]")).toHaveCount(0);
  await expect.poll(async () => {
    const listed = await page.request.get(`/api/log-entries?date=${when.today}`, { headers: headers(when.oid) });
    return (await listed.json()).entries.map((entry: { amount: number }) => entry.amount);
  }).toEqual([150]);
});

test("offline: an entry deleted after its add's answer was lost stays deleted", async ({ page, context }) => {
  const oid = `e2e-lost-answer-${Date.now()}-${test.info().project.name}`;
  const when = await addRyeAndLoseTheAnswer(page, context, oid);
  const line = page.locator("[data-offline-line]");
  const row = page.locator("main button.frow").filter({ hasText: "Fictional rye bread" });
  await row.click();
  await foodSheet(page).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(row).toHaveCount(0);

  // Back online: the add goes again (the server answers with the entry it made), then the delete.
  await context.setOffline(false);
  await expect(line).toHaveCount(0);
  await expect.poll(async () => {
    const listed = await page.request.get(`/api/log-entries?date=${when.today}`, { headers: headers(oid) });
    return (await listed.json()).entries.length;
  }).toBe(0);
  await expect(row).toHaveCount(0);
});

/** Waits for a sheet to stop sliding: the same top twice, 150ms apart. */
async function stopped(locator: Locator) {
  await expect.poll(async () => {
    const first = (await locator.boundingBox())?.y;
    await new Promise((resolve) => setTimeout(resolve, 150));
    return first !== undefined && first === (await locator.boundingBox())?.y;
  }).toBe(true);
}

/** Moves the one entry on the open day with the edit tray's Move, to the day the sheet starts on. */
async function moveTo(page: Page, day: "today" | "tomorrow") {
  await page.locator("main button.frow").filter({ hasText: "Fictional pear" }).click();
  await page.getByRole("button", { name: "Move to another day", exact: true }).click();
  const button = page.getByRole("dialog", { name: "Move to" }).getByRole("button", { name: `Move to ${day}` });
  await stopped(button);
  await button.click();
  await expect(page.getByText(new RegExp(`Moved 1 item · 90 kcal to ${day}`))).toBeVisible();
}

test("offline: an entry moved, then moved again before it sent, lands on the last day", async ({ page, context }) => {
  const oid = `e2e-move-twice-${Date.now()}-${test.info().project.name}`;
  await page.setViewportSize({ width: 390, height: 844 });
  const when = await setUp(page, oid);
  const [y, m, d] = when.today.split("-").map(Number);
  const tomorrow = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  const logged = await page.request.post("/api/log-entries", {
    headers: headers(oid),
    data: { idempotencyKey: `pear-${oid}`, localDate: when.today, timeZone: when.zone, name: "Fictional pear", time: "16:00", kcal: 90, protein: 1, fat: 0, carbs: 22 },
  });
  expect(logged.ok(), await logged.text()).toBeTruthy();
  const entriesOn = async (date: string) => {
    const listed = await page.request.get(`/api/log-entries?date=${date}`, { headers: headers(oid) });
    return (await listed.json()).entries.map((entry: { time: string; name: string; kcal: number }) => `${entry.time} ${entry.name} ${entry.kcal}`);
  };
  await page.goto("/log");
  await expect(page.locator("main button.frow").filter({ hasText: "Fictional pear" })).toBeVisible();

  await context.setOffline(true);
  await expect(page.locator("[data-offline-line]")).toContainText("Offline");
  await moveTo(page, "tomorrow");
  await expect(page).toHaveURL(new RegExp(`/log/${tomorrow}$`));
  // The copy on tomorrow is still waiting to send when it moves on.
  await expect(page.locator("main button.frow").filter({ hasText: "Fictional pear" }).locator('[data-queued="waiting"]')).toBeVisible();
  await moveTo(page, "today");

  await context.setOffline(false);
  await expect(page.locator("[data-offline-line]")).toHaveCount(0);
  await expect.poll(() => entriesOn(when.today)).toEqual(["16:00 Fictional pear 90"]);
  expect(await entriesOn(tomorrow)).toEqual([]);
});

test("offline: Undo of a deleted copy that hadn't sent keeps the amount it showed, though the original changed since", async ({ page, context }) => {
  const oid = `e2e-copy-undo-${Date.now()}-${test.info().project.name}`;
  await page.setViewportSize({ width: 390, height: 844 });
  const when = await setUp(page, oid);
  const logged = await page.request.post("/api/log-entries", {
    headers: headers(oid),
    data: { idempotencyKey: `rye-${oid}`, localDate: when.today, timeZone: when.zone, time: "08:00", foodId: when.foodId, amount: 100, unit: "g" },
  });
  expect(logged.ok(), await logged.text()).toBeTruthy();
  const entries = async () => {
    const listed = await page.request.get(`/api/log-entries?date=${when.today}`, { headers: headers(oid) });
    return (await listed.json()).entries.map((entry: { amount: number; unit: string; kcal: number }) => `${entry.amount} ${entry.unit} ${entry.kcal}`).sort();
  };
  const rows = page.locator("main button.frow").filter({ hasText: "Fictional rye bread" });
  await page.goto("/log");
  await expect(rows).toHaveCount(1);

  await context.setOffline(true);
  await expect(page.locator("[data-offline-line]")).toContainText("Offline");
  await rows.click();
  await foodSheet(page).getByRole("button", { name: "Copy to another day", exact: true }).click();
  const copyTo = page.getByRole("dialog", { name: "Copy to" }).getByRole("button", { name: "Copy to today" });
  await stopped(copyTo);
  await copyTo.click();
  const copy = rows.filter({ has: page.locator('[data-queued="waiting"]') });
  await expect(copy).toHaveCount(1);
  // The copy is deleted before it sends, the original becomes 200 g, and then the delete is undone.
  await copy.click();
  await foodSheet(page).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(rows).toHaveCount(1);
  await rows.click();
  await foodSheet(page).getByRole("button", { name: "200 g" }).click();
  await foodSheet(page).getByRole("button", { name: /^Save · 500 kcal/ }).click();
  await page.locator(".toast").filter({ hasText: "Deleted Fictional rye bread" }).getByRole("button", { name: "Undo" }).click();
  await expect(rows).toHaveCount(2);

  await context.setOffline(false);
  await expect(page.locator("[data-offline-line]")).toHaveCount(0);
  await expect.poll(entries).toEqual(["100 g 250", "200 g 500"]);
});

test("offline: Undo of a delete whose answer was lost brings the entry back on the server", async ({ page, context }) => {
  const oid = `e2e-undo-lost-delete-${Date.now()}-${test.info().project.name}`;
  await page.setViewportSize({ width: 390, height: 844 });
  const when = await setUp(page, oid);
  const logged = await page.request.post("/api/log-entries", {
    headers: headers(oid),
    data: { idempotencyKey: `rye-${oid}`, localDate: when.today, timeZone: when.zone, time: "08:00", foodId: when.foodId, amount: 100, unit: "g" },
  });
  expect(logged.ok(), await logged.text()).toBeTruthy();
  const entries = async () => {
    const listed = await page.request.get(`/api/log-entries?date=${when.today}`, { headers: headers(oid) });
    return (await listed.json()).entries.length;
  };
  const rows = page.locator("main button.frow").filter({ hasText: "Fictional rye bread" });
  await page.goto("/log");
  await expect(rows).toHaveCount(1);

  // The server deletes the entry, but its answer is lost.
  let lost = false;
  await page.route((url) => url.pathname.startsWith("/api/log-entries/"), async (route) => {
    if (route.request().method() !== "DELETE" || lost) return route.continue();
    lost = true;
    await route.fetch();
    await context.setOffline(true);
    await route.abort();
  });
  await rows.click();
  await foodSheet(page).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(rows).toHaveCount(0);
  await expect.poll(() => lost).toBe(true);
  expect(await entries()).toBe(0);
  await page.locator(".toast").filter({ hasText: "Deleted Fictional rye bread" }).getByRole("button", { name: "Undo" }).click();
  await expect(rows).toHaveCount(1);

  await context.setOffline(false);
  await expect(page.locator("[data-offline-line]")).toHaveCount(0);
  await expect.poll(entries).toBe(1);
  await expect(rows).toHaveCount(1);
});

test("offline: an entry deleted the moment after its add sent, before the day reloads, is deleted on the server", async ({ page, context }) => {
  const oid = `e2e-followed-id-${Date.now()}-${test.info().project.name}`;
  await page.setViewportSize({ width: 390, height: 844 });
  const when = await setUp(page, oid);
  await page.goto("/today");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  // Online once, so My foods is kept on the phone.
  await openAddFood(page);
  await expect(foodSheet(page).getByRole("button", { name: /My foods 1/ })).toBeVisible();
  await foodSheet(page).getByRole("button", { name: "Close", exact: true }).click();

  await context.setOffline(true);
  await addRyeOffline(page);
  const row = page.locator("main button.frow").filter({ hasText: "Fictional rye bread" });
  await expect(row.locator('[data-queued="waiting"]')).toContainText("waiting");

  // Back online the add goes. The day list asked after it waits until the delete is done.
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let added = false;
  await page.route((url) => url.pathname === "/api/log-entries", async (route) => {
    if (route.request().method() === "POST") {
      const response = await route.fetch();
      added = true;
      return route.fulfill({ response });
    }
    if (added) await held;
    return route.continue();
  });
  await context.setOffline(false);
  // The add was answered, so the row no longer waits, though the day hasn't reloaded.
  await expect(row.locator("[data-queued]")).toHaveCount(0);
  await row.click();
  await foodSheet(page).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(row).toHaveCount(0);
  release();

  await expect.poll(async () => {
    const listed = await page.request.get(`/api/log-entries?date=${when.today}`, { headers: headers(oid) });
    return (await listed.json()).entries.length;
  }).toBe(0);
  await expect(row).toHaveCount(0);
});
