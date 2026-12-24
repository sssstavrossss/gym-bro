import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";

// Home's Training card with protein in it (README → Training numbers on Home): strength said as a gain, a thinner
// protein line under it, and This week's protein tile with a bar a day.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** 0 is Monday. */
const weekday = (date: string) => (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;

/** How long ago the account began, so there's food and a target to look back on. */
const SINCE = 90;

interface User { oid: string; zone: string; today: string }

async function setup(page: Page): Promise<User> {
  const oid = `e2e-home-protein-${Date.now()}-${test.info().project.name}`;
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return { zone, today };
  });
  for (let back = 7; back >= 0; back--) {
    expect((await page.request.put(`/api/weigh-ins/${addDays(when.today, -back)}`, { headers: headers(oid), data: { kg: 84, timeZone: when.zone } })).ok()).toBeTruthy();
  }
  const profile = await page.request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose",
      rateKgPerWeek: 0.5, goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: when.zone,
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  // Food can't go before setup, nor count against a target before the first one, so both move back.
  execFileSync("psql", [
    "-h", "127.0.0.1", "-U", "gymbro", "-d", "gymbro", "-v", "ON_ERROR_STOP=1",
    "-c", `UPDATE profiles SET created_at = created_at - interval '${SINCE} days' WHERE user_id = '${oid}'`,
    "-c", `UPDATE target_history SET effective_date = effective_date - ${SINCE} WHERE user_id = '${oid}'`,
  ], { env: { ...process.env, PGPASSWORD: "gymbro" } });
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  return { oid, ...when };
}

/** A squat and bench workout twice a week for the last 11 weeks, up 1 kg a time. */
async function train(page: Page, user: User) {
  const dates = Array.from({ length: 22 }, (_, i) => addDays(user.today, -Math.round((21 - i) * 3.5) - 1));
  for (const [i, date] of dates.entries()) {
    const set = (exerciseId: string, kg: number) => ({ exerciseId, block: 0, type: "working", kg, reps: 5, rir: 1, doneAt: new Date().toISOString() });
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(user.oid),
      data: { date, timeZone: user.zone, kind: "strength", status: "done", sets: [set("barbell-squat", 90 + i), set("barbell-bench-press-medium-grip", 60 + i)] },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
}

/** Food on each of the last 80 days, from before the first workout, but for the whole week three weeks back: the protein line breaks there. */
async function eat(page: Page, user: User) {
  const blank = addDays(user.today, -weekday(user.today) - 21);
  for (let back = 80; back >= 1; back--) {
    const date = addDays(user.today, -back);
    if (date >= blank && date <= addDays(blank, 6)) continue;
    const saved = await page.request.post("/api/log-entries", {
      headers: headers(user.oid),
      data: { idempotencyKey: `${user.oid}-${date}`, localDate: date, timeZone: user.zone, time: "12:00", name: "Fictional dinner", kcal: 2200, protein: back % 3 === 0 ? 130 : 170, fat: 60, carbs: 200 },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
}

interface Answer { weeks: { start: string; protein?: { grams: number | null; perKg: number | null; target: number } }[] }
const numbers = async (page: Page, user: User) =>
  await (await page.request.get("/api/workouts/numbers?range=all", { headers: headers(user.oid) })).json() as Answer;

const card = (page: Page) => page.getByRole("region", { name: "Training numbers", exact: true });
const strip = (page: Page, item: "strength" | "week") => card(page).locator(`[data-page="${item}"]`).getByRole("slider", { name: "Days shown" });

/** To This week or Strength, and there: the swipe has to be over before anything on the page is tapped. */
async function turnTo(page: Page, name: "This week" | "Strength", item: "week" | "strength") {
  await card(page).getByRole("button", { name, exact: true }).click();
  await expect.poll(async () => Math.abs((await card(page).locator(`[data-page="${item}"]`).boundingBox())!.x - (await card(page).locator("[data-chart-head]").boundingBox())!.x)).toBeLessThan(2);
  await expect(card(page).locator("[data-progress-title]")).toHaveText(name);
}

/** An arrow key on a page's strip, once it has moved: a move lands on the next frame. */
async function back(page: Page, item: "week" | "strength", key: "ArrowLeft" | "PageUp") {
  const before = (await strip(page, item).getAttribute("aria-valuenow"))!;
  await strip(page, item).press(key);
  await expect(strip(page, item)).not.toHaveAttribute("aria-valuenow", before);
}

/** A finger held on a page's chart, `share` of the way across, and what it reads there. WebKit can't build a Touch. */
async function held(page: Page, item: "week" | "strength", share: number, readout: RegExp) {
  if (test.info().project.name === "webkit") return;
  const chart = card(page).locator(`[data-page="${item}"] [data-progress-chart]`);
  await chart.scrollIntoViewIfNeeded();
  const box = (await chart.boundingBox())!;
  const touch = (type: string) => chart.evaluate((el, point) => {
    const finger = new Touch({ identifier: 1, target: el, clientX: point.x, clientY: point.y });
    el.dispatchEvent(new TouchEvent(point.type, { bubbles: true, cancelable: true, touches: point.type === "touchend" ? [] : [finger], changedTouches: [finger] }));
  }, { type, x: box.x + box.width * share, y: box.y + 70 });
  await touch("touchstart");
  await expect(card(page).locator(`[data-page="${item}"] [data-progress-readout]`)).toHaveText(readout);
  await touch("touchend");
}

/** Where the protein line starts and ends, as shares of the plot's width. */
const reach = (page: Page) => page.evaluate(() => {
  const boxes = [...document.querySelectorAll<SVGPathElement>("[data-protein-line], [data-protein-bridge]")].map((path) => path.getBBox());
  return { left: Math.min(...boxes.map((box) => box.x)) / 1000, right: Math.max(...boxes.map((box) => box.x + box.width)) / 1000 };
});

async function open(page: Page, user: User) {
  page.on("pageerror", (error) => console.log("page error:", error.message));
  await page.goto("/today");
  await expect(card(page).locator('[data-page="strength"] [data-strength-summary] [data-num]')).toBeVisible();
  return user;
}

test("Strength says the gain over the dates, with protein as a second line to both edges of the plot", async ({ page }) => {
  await page.goto("/");
  const user = await setup(page);
  await train(page, user);
  await eat(page, user);
  await open(page, user);

  const strength = card(page).locator('[data-page="strength"]');
  await expect(strength.locator("[data-strength-summary] [data-num]")).toHaveText(/^\+\d+%$/);
  await expect(strength.locator("[data-strength-summary]")).toContainText(/since \d+ \w+/);
  await expect(strength.locator("[data-strength-best]")).toHaveText("At your best");
  await expect(strength.locator("[data-series-last]")).toHaveText(/^\+\d+%$/);
  const target = (await numbers(page, user)).weeks.at(-1)!.protein!.target;
  await expect(strength.locator("[data-protein-key]")).toHaveText(new RegExp(`Strength\\s*Protein a day\\s*target ${target} g`));
  await expect(strength.locator("[data-protein-target]")).toHaveCount(1);
  await expect(strength.locator("[data-series-other-low]")).toHaveText(/^\d+ g$/);
  // The blank week is crossed dotted.
  await expect(strength.locator("[data-protein-bridge]")).toHaveCount(1);

  // Wherever the window sits, the line runs to both edges.
  for (const range of ["7 workouts", "30", "All"]) {
    await card(page).getByRole("radio", { name: range, exact: true }).click();
    for (let step = 0; step < 6; step++) {
      await expect.poll(async () => (await reach(page)).left, `${range} ${step}`).toBeLessThan(0.06);
      expect((await reach(page)).right, `${range} ${step}`).toBeGreaterThan(0.94);
      if (range === "All") break;
      if (Number(await strip(page, "strength").getAttribute("aria-valuenow")) === 0) break;
      await back(page, "strength", "PageUp");
    }
  }

  // A held day reads its gain and its week's protein: about 5 weeks back, before the blank week on any weekday.
  await card(page).getByRole("radio", { name: "30", exact: true }).click();
  await held(page, "strength", 0.5, /^\d+ \w+ · ([+−]?\d+%|no workout) · protein \d+ g$/);

  // It stays with a muscle picked.
  await strength.locator('[data-muscle="quadriceps"]').first().click();
  await expect(strength.locator("[data-protein-line]")).toBeVisible();
  await expect(strength.locator("[data-protein-key]")).toBeVisible();
});

test("This week's protein tile shows the average and each day, and puts its weeks on the chart", async ({ page }) => {
  await page.goto("/");
  const user = await setup(page);
  await train(page, user);
  await eat(page, user);
  await open(page, user);
  await turnTo(page, "This week", "week");

  const week = card(page).locator('[data-page="week"]');
  const tile = week.locator("[data-protein]");
  const current = (await numbers(page, user)).weeks.at(-1)!.protein!;
  // On a Monday no day of the week is over yet.
  await expect(tile.locator("[data-num]")).toContainText(current.grams == null ? "no full day yet" : `${current.grams} g`);
  await expect(tile).toContainText(`target ${current.target} g`);
  await expect(tile.locator("i")).toHaveCount(7);
  await expect(tile).toHaveAttribute("aria-label", /^Protein, (\d+ of \d+ g a day, [\d.]+ g\/kg, reached on \d of \d days? logged|target \d+ g a day, no full day yet)$/);

  await tile.click();
  await expect(tile).toHaveAttribute("aria-pressed", "true");
  await expect(week.locator('[data-tile][aria-pressed="true"]')).toHaveCount(0);
  await expect(week.getByRole("img", { name: "Protein chart" })).toBeVisible();
  await expect(week.locator("[data-week-bar]").first()).toBeVisible();
  await held(page, "week", 0.5, /^Week of \d+ \w+ · (\d+ g a day(, [\d.]+ g\/kg)?|not enough logged)$/);

  // The title stays whole beside a long period; the dates give way.
  const title = card(page).locator("[data-progress-title]");
  await expect(card(page).locator("[data-range-period]")).toContainText("usual:");
  expect(await title.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

  // The choice is kept.
  await page.reload();
  await expect(card(page).locator("[data-protein]")).toHaveAttribute("aria-pressed", "true");

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const axe = await new AxeBuilder({ page }).include("[data-home-training]").analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 140)).join(" ;; ")}`)).toEqual([]);

  // At the largest text size the tile and the key stay inside the card.
  await page.addStyleTag({ content: "html { font-size: 30px }" });
  await page.setViewportSize({ width: 390, height: 1400 });
  await expect(page.locator("html")).toHaveClass(/dt-xl/);
  const inside = async (selector: string) => {
    const [item, outer] = [(await card(page).locator(selector).first().boundingBox())!, (await card(page).boundingBox())!];
    expect(item.x + item.width, selector).toBeLessThanOrEqual(outer.x + outer.width + 0.5);
  };
  await inside("[data-protein]");
  await inside("[data-protein] .bars");
  await turnTo(page, "Strength", "strength");
  await inside("[data-protein-key]");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("Food deleted on a past day moves the protein without moving the window", async ({ page }) => {
  await page.goto("/");
  const user = await setup(page);
  await train(page, user);
  await eat(page, user);
  await open(page, user);
  await turnTo(page, "This week", "week");
  const week = card(page).locator('[data-page="week"]');
  const tile = week.locator("[data-protein]");
  await tile.click();

  // Back until the window ends in last week. A range that holds the whole history has nowhere to go back to.
  await card(page).getByRole("radio", { name: "7 workouts", exact: true }).click();
  const lastWeek = addDays(user.today, -weekday(user.today) - 7);
  const title = card(page).locator("[data-progress-title]");
  const ofLastWeek = new RegExp(`^Week of ${Number(lastWeek.slice(8))} `);
  for (let step = 0; step < 12 && !ofLastWeek.test((await title.textContent())!); step++) await back(page, "week", "ArrowLeft");
  await expect(title).toHaveText(ofLastWeek);
  const at = await strip(page, "week").getAttribute("aria-valuenow");
  const before = (await tile.getAttribute("aria-label"))!;

  const deleteDinner = async (name: string, date: string) => {
    const day = page.getByRole("group", { name: "This week" }).getByRole("button", { name: new RegExp(`${name} ${Number(date.slice(8))},`) });
    if (!(await day.count())) await page.getByRole("button", { name: "Previous week" }).click();
    await day.click();
    await page.locator("main button.frow").filter({ hasText: "Fictional dinner" }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
  };
  await deleteDinner("Tuesday", addDays(lastWeek, 1));

  await expect(tile).not.toHaveAttribute("aria-label", before);
  await expect(tile).toHaveAttribute("aria-label", /of 6 days logged$/);
  await expect(title).toHaveText(ofLastWeek);
  await expect(tile).toHaveAttribute("aria-pressed", "true");
  expect(await strip(page, "week").getAttribute("aria-valuenow")).toBe(at);

  // The card's own reload failing is nothing to tell someone who deleted food: it keeps the numbers it has.
  await page.route("**/api/workouts/numbers*", (route) => route.fulfill({ status: 500, json: { error: "Numbers are down" } }));
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (document.body.textContent!.includes("Numbers are down")) document.body.dataset.saidDown = "";
    }).observe(document.body, { childList: true, subtree: true });
  });
  const failed = page.waitForResponse((response) => response.url().includes("/api/workouts/numbers") && response.status() === 500);
  await deleteDinner("Wednesday", addDays(lastWeek, 2));
  await failed;
  await page.waitForTimeout(300);
  await expect(page.locator("body")).not.toHaveAttribute("data-said-down");
  await expect(tile).toHaveAttribute("aria-label", /of 6 days logged$/);
});

test("Someone who logs no food sees no protein, and nor does an answer saved before it was sent", async ({ page }) => {
  await page.goto("/");
  const user = await setup(page);
  await train(page, user);
  await page.addInitScript(() => localStorage.setItem("gymbro-home-training-tile", "protein"));
  await open(page, user);
  const none = async () => {
    await expect(card(page).locator("[data-protein], [data-protein-line], [data-protein-key]")).toHaveCount(0);
    // A remembered protein tile that's gone reads as Hard sets.
    await expect(card(page).locator('[data-tile="sets"]')).toHaveAttribute("aria-pressed", "true");
    await expect(card(page).locator("[data-strength-summary]")).toContainText(/since \d+ \w+/);
  };
  await none();

  await eat(page, user);
  await page.route("**/api/workouts/numbers*", async (route) => {
    const response = await route.fetch();
    const body = await response.json() as Answer;
    for (const week of body.weeks) delete week.protein;
    await route.fulfill({ response, json: body });
  });
  await page.reload();
  await expect(card(page).locator("[data-strength-summary] [data-num]")).toBeVisible();
  await none();
});
