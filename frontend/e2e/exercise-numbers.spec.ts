import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// The exercise page's Numbers (README → Exercise library → Numbers): the chart card with a page per record, the
// records, the best weight for each rep count, and the workouts in the dates in view; How to is a tap away.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

// The photos come from free-exercise-db's host and the videos from YouTube; neither is needed here.
const tinyWebp = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");
test.beforeEach(async ({ page }) => {
  await page.route("**/*.webp", (route) => route.fulfill({ contentType: "image/webp", body: tinyWebp }));
  await page.route(/^https:\/\/(i\.ytimg\.com|www\.youtube-nocookie\.com)\//, (route) => route.abort());
});

async function setup(page: Page, back = [20, 10, 3]) {
  const oid = `e2e-exercise-numbers-${Date.now()}-${test.info().project.name}`;
  const when = await page.evaluate((back) => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const format = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
    const day = 86_400_000;
    return { zone, today: format(new Date()), days: back.map((ago) => format(new Date(Date.now() - ago * day))) };
  }, back);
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
  return { oid, ...when };
}

const squat = "barbell-squat";
const set = (kg: number, reps: number, rir: number | null, type = "working") => ({ exerciseId: squat, block: 0, type, kg, reps, rir, doneAt: new Date().toISOString() });

async function seed(page: Page, back?: number[]) {
  const { oid, zone, days } = await setup(page, back);
  const workouts = [
    { date: days[0], sets: [set(60, 5, null, "warmup"), set(100, 5, 2), set(100, 5, 2)] },
    // Heavier: records for the estimate, the heaviest weight and the best set.
    { date: days[1], sets: [set(105, 5, 2), set(105, 5, 2)] },
    // The same weight for more reps: a bigger estimate, and the newest is up from the one before.
    { date: days[2], sets: [set(105, 6, 2), set(105, 6, 2), set(80, 10, null, "drop")] },
  ];
  for (const workout of workouts) {
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid),
      data: { date: workout.date, timeZone: zone, kind: "strength", status: "done", sets: workout.sets },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
  return days;
}

test("A lift on Progress opens its page on Numbers: a page per record, records, rep bests and workouts, then How to", async ({ page }) => {
  await page.goto("/");
  await seed(page);
  await page.goto("/progress");
  await page.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name: "Strength" }).click();
  await page.locator(`[data-lift="${squat}"] [data-lift-open]`).click();

  const sheet = page.getByRole("dialog", { name: "Barbell Squat" });
  await expect(sheet.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name: "Numbers" })).toHaveAttribute("aria-checked", "true");
  const card = sheet.locator("[data-exercise-card]");
  const title = card.locator("[data-progress-title]");
  await expect(title).toHaveText("Est. max");
  await expect(card.getByRole("button", { name: "About Est. max" })).toBeVisible();
  await expect(card.locator('[data-page="estimatedMax"] [data-series-line]')).toBeVisible();
  // The estimate's range runs under its line.
  await expect(card.locator('[data-page="estimatedMax"] [data-series-band]')).toHaveCount(1);
  const headHeight = await card.locator("[data-chart-head]").evaluate((el) => el.getBoundingClientRect().height);

  // Records: tapping one shows its page, and the head stays the same height.
  const records = sheet.locator("[data-exercise-records]");
  await expect(records.locator("[data-record]")).toHaveCount(4);
  await expect(records.locator('[data-record="heaviest"]')).toContainText("105 kg");
  await records.locator('[data-record="bestSession"]').click();
  await expect(title).toHaveText("Workout volume");
  await expect(card.getByRole("button", { name: "About Workout volume" })).toBeVisible();
  expect(await card.locator("[data-chart-head]").evaluate((el) => el.getBoundingClientRect().height)).toBe(headHeight);
  await records.locator('[data-record="heaviest"]').click();
  await expect(title).toHaveText("Heaviest");

  // Best weight for reps: 105 for up to 6.
  await expect(sheet.locator("[data-exercise-reps]")).toContainText("105 kg");
  // Then the rep counts not reached yet, greyed, from the est. max of 133 (105 × 6 at RIR 2): 8, 10, 12 and 15 reps.
  const guesses = sheet.locator("[data-exercise-reps] [data-rep-estimate]");
  await expect(guesses).toHaveCount(4);
  await expect(guesses.nth(0)).toContainText("8 reps");
  await expect(guesses.nth(0)).toContainText("estimate");
  await expect(guesses.nth(0)).toContainText("105 kg");
  await expect(guesses.nth(1)).toContainText("99.5 kg");
  await expect(guesses.nth(3)).toContainText("rough estimate");
  await expect(guesses.nth(3)).toContainText("88.5 kg");

  // The workouts, newest first, each with what it set; the newest against the one before.
  const rows = sheet.locator("[data-exercise-workouts] [data-workout]");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("105 × 6 · 6 + drop");
  await expect(rows.nth(0).locator("[data-workout-record]")).toContainText("Est. max");
  await expect(rows.nth(0).locator("[data-workout-against]")).toContainText(/Up from \d{1,2} \w{3}/);
  // 105 × 5 set the heaviest weight too, but a workout shows its first record in the settings' order.
  await expect(rows.nth(1).locator("[data-workout-record]")).toContainText("Est. max");
  await expect(rows.nth(2).locator("[data-workout-record]")).toHaveCount(0);
  // Every row is the same height, tags or not (inside its border: the last row has none).
  const heights = await rows.evaluateAll((list) => list.map((el) => el.clientHeight));
  expect(new Set(heights).size).toBe(1);

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const axe = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 140)).join(" ;; ")}`)).toEqual([]);

  // How to is the other half of the page, and the sheet doesn't move.
  const box = await sheet.boundingBox();
  await sheet.getByRole("radio", { name: "How to" }).click();
  await expect(sheet.locator("[data-exercise-sheet]")).toBeVisible();
  await expect(sheet.locator("[data-exercise-numbers]")).toHaveCount(0);
  expect((await sheet.boundingBox())?.height).toBe(box?.height);

  // A workout row opens that workout.
  await sheet.getByRole("radio", { name: "Numbers" }).click();
  await rows.nth(0).click();
  await expect(page.getByRole("dialog", { name: /workout/i }).first()).toBeVisible();
});

test("A break of more than four weeks breaks the lift's line, and its range, instead of joining across it", async ({ page }) => {
  await page.goto("/");
  // 50 days back, then 10 and 3: a 40-day gap between the first two.
  await seed(page, [50, 10, 3]);
  await page.goto("/progress");
  await page.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name: "Strength" }).click();
  await page.locator(`[data-lift="${squat}"] [data-lift-open]`).click();
  const card = page.getByRole("dialog", { name: "Barbell Squat" }).locator("[data-exercise-card]");
  const est = card.locator('[data-page="estimatedMax"]');
  await expect(est.locator("[data-series-line]")).toBeVisible();
  // Two runs: the lone workout before the gap (a dot), then the two after it, joined.
  expect(((await est.locator("[data-series-line]").getAttribute("d")) ?? "").match(/M/g)).toHaveLength(2);
  expect(((await est.locator("[data-series-band]").getAttribute("d")) ?? "").match(/M/g)).toHaveLength(1);
  await expect(est.locator("[data-series-dot], [data-series-record]")).toHaveCount(3);
});

test("An exercise not done yet opens on How to, and its Numbers say so", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Exercises", exact: true }).click();
  const library = page.getByRole("dialog", { name: "Exercises" });
  await library.getByLabel("Search exercises").fill("barbell squat");
  await library.locator("[data-exercise]:visible").first().click();

  const sheet = page.getByRole("dialog", { name: "Barbell Squat" });
  await expect(sheet.locator("[data-exercise-sheet]")).toBeVisible();
  await expect(sheet.getByRole("radio", { name: "How to" })).toHaveAttribute("aria-checked", "true");
  await sheet.getByRole("radio", { name: "Numbers" }).click();
  await expect(sheet.locator("[data-numbers-empty]")).toContainText("No numbers yet");
});
