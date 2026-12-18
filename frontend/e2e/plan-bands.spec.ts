import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

// Plans on the charts (docs/training.md → Plans on the charts): a row under the exercise page's chart and Home's
// Training numbers shows your plans a block at a time, with blocks 1, 3, 5… faintly behind the line. Holding the chart
// lights up the day's block; tapping a block opens its review (over the exercise page) or, for the block you're in, the plan.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", hasTouch: true });

const tinyWebp = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");
test.beforeEach(async ({ page }) => {
  await page.route("**/*.webp", (route) => route.fulfill({ contentType: "image/webp", body: tinyWebp }));
  await page.route(/^https:\/\/(i\.ytimg\.com|www\.youtube-nocookie\.com)\//, (route) => route.abort());
});

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

type PlanWorkout = { id: string; name: string; exercises: { exerciseId: string }[] };

/** A plan four days a week: its first block done in the weeks before today, and two workouts into block 2. */
async function setup(page: Page): Promise<string> {
  const oid = `e2e-plan-bands-${Date.now()}-${test.info().project.name}`;
  expect((await page.request.put(`/api/weigh-ins/${day(0)}`, { headers: headers(oid), data: { kg: 83.6, timeZone: "UTC" } })).ok()).toBeTruthy();
  const profile = await page.request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose",
      rateKgPerWeek: 0.5, goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: "UTC",
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  const made = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: [0, 1, 3, 4], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], timeZone: "UTC" },
  });
  expect(made.status(), await made.text()).toBe(201);
  const plan = (await made.json()) as { workouts: PlanWorkout[]; blockWeeks: number };
  const weeks = plan.blockWeeks;
  for (let place = 0; place < weeks * 4 + 2; place++) {
    const week = Math.floor(place / 4);
    const workout = plan.workouts[place % plan.workouts.length];
    const date = day(-7 * (weeks + 1) - 3 + week * 7 + [0, 1, 3, 4][place % 4]);
    const sets = workout.exercises.flatMap((exercise) => [0, 1, 2].map(() => ({
      exerciseId: exercise.exerciseId, block: 0, type: "working", kg: 60 + week * 2.5, reps: 8, rir: 2, doneAt: new Date().toISOString(),
    })));
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid),
      data: { date, timeZone: "UTC", name: workout.name, status: "done", planWorkoutId: workout.id, sequencePosition: place, sets },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
    localStorage.setItem("gymbro-exercise-range", "90d");
    localStorage.setItem("gymbro-home-training-range", "90d");
  }, oid);
  return oid;
}

/** A single-finger touch on the chart, dispatched the way a phone sends it. */
async function touch(target: Locator, type: "touchstart" | "touchmove" | "touchend", x: number, y: number) {
  await target.evaluate((el, a) => {
    const point = new Touch({ identifier: 1, target: el, clientX: a.x, clientY: a.y });
    el.dispatchEvent(new TouchEvent(a.type, { touches: a.type === "touchend" ? [] : [point], changedTouches: [point], bubbles: true, cancelable: true }));
  }, { type, x, y });
}

async function squatPage(page: Page): Promise<Locator> {
  await page.goto("/train");
  await page.getByRole("button", { name: "Exercises", exact: true }).click();
  const library = page.getByRole("dialog", { name: "Exercises" });
  await library.getByLabel("Search exercises").fill("barbell squat");
  await library.locator('[data-exercise="barbell-squat"]:visible').first().click();
  const sheet = page.getByRole("dialog", { name: "Barbell Squat" });
  await sheet.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name: "Numbers" }).click();
  await expect(sheet.locator('[data-exercise-card] [data-page="estimatedMax"] [data-series-line]')).toBeVisible();
  return sheet;
}

test("The exercise page's plan row: a block at a time, the review over the page, a held day's block lit", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  const sheet = await squatPage(page);
  // Every page of the card has the row; the page shown first is Est. max.
  const card = sheet.locator('[data-exercise-card] [data-page="estimatedMax"]');

  // One plan, two blocks: block 1 with how it went, block 2 the one you're in.
  const row = card.locator("[data-plan-row]");
  await expect(row).toBeVisible();
  const blocks = row.locator("[data-plan-block]");
  await expect(blocks).toHaveCount(2);
  await expect(blocks.nth(0)).toHaveAttribute("data-verdict", /.+/);
  await expect(blocks.nth(0)).toHaveAttribute("aria-label", /Block 1: .+\. Open its review/);
  await expect(blocks.nth(1)).not.toHaveAttribute("data-verdict");
  await expect(blocks.nth(1)).toHaveAttribute("aria-label", /Block 2, now\. Open the plan/);
  // Block 1 sits faintly behind the line; block 2 doesn't.
  await expect(card.locator('[data-plan-tint="faint"]')).toHaveCount(1);
  await expect(card.locator('[data-plan-tint="held"]')).toHaveCount(0);

  // The row is short, but a block's tap reaches up over the dates: 44px in all.
  const box = (await blocks.nth(0).boundingBox())!;
  const hit = await page.evaluate(([x, y]) => (document.elementFromPoint(x, y) as HTMLElement | null)?.closest("[data-plan-block]")?.getAttribute("data-plan-block") ?? null, [box.x + box.width / 2, box.y - 20]);
  expect(hit).toBe(await blocks.nth(0).getAttribute("data-plan-block"));

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const axe = await new AxeBuilder({ page }).include("[data-plan-row]").analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 140)).join(" ;; ")}`)).toEqual([]);

  // Block 1 opens its review over the exercise page; ← comes back to the page as it was, and so does Esc.
  await blocks.nth(0).click();
  const review = page.getByRole("dialog", { name: "Block 1 review" });
  await expect(review).toBeVisible();
  await expect(review.locator("[data-review-verdict]")).toBeVisible();
  await expect(review.getByRole("button", { name: "Back to Barbell Squat" })).toBeVisible();
  await review.getByRole("button", { name: "Back to Barbell Squat" }).click();
  await expect(review).toBeHidden();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("radio", { name: "Numbers" })).toHaveAttribute("aria-checked", "true");
  await blocks.nth(0).click();
  await expect(review).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(review).toBeHidden();
  await expect(sheet).toBeVisible();

  // Holding the chart lights up the held day's block, in the row and behind the line, until the finger lifts.
  // (WebKit can't build a Touch from script, so the hold runs in Chromium.)
  test.skip(test.info().project.name === "webkit", "WebKit has no Touch constructor");
  const chart = card.locator("[data-progress-chart]");
  const plot = (await chart.boundingBox())!;
  const x = plot.x + plot.width * 0.6;
  const y = plot.y + 60;
  await touch(chart, "touchstart", x, y);
  await page.waitForTimeout(450);
  await touch(chart, "touchmove", x + 1, y);
  await expect(chart).toHaveClass(/held/);
  await expect(row.locator("[data-plan-block].on")).toHaveCount(1);
  await expect(card.locator('[data-plan-tint="held"]')).toHaveCount(1);
  await touch(chart, "touchend", x + 1, y);
  await expect(row.locator("[data-plan-block].on")).toHaveCount(0);
  await expect(card.locator('[data-plan-tint="held"]')).toHaveCount(0);
});

test("Home's Training numbers: the plan row on both pages, over the diet on Strength; the block you're in opens the plan", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/today");

  const card = page.getByRole("region", { name: "Training numbers", exact: true });
  const strength = card.locator('[data-page="strength"]');
  await expect(strength.locator("[data-plan-row] [data-plan-block]")).toHaveCount(2);
  await expect(strength.locator('[data-plan-tint="faint"]')).toHaveCount(1);
  // The plans first, then the diet's phases under them.
  await expect(strength.locator("[data-phases] [data-phase]").first()).toBeAttached();
  const planBottom = await strength.locator("[data-plan-row]").evaluate((el) => el.getBoundingClientRect().bottom);
  const dietTop = await strength.locator("[data-phases]").evaluate((el) => el.getBoundingClientRect().top);
  expect(dietTop).toBeGreaterThanOrEqual(planBottom);

  await card.getByRole("button", { name: "This week", exact: true }).click();
  const week = card.locator('[data-page="week"]');
  await expect(week.locator("[data-plan-row] [data-plan-block]")).toHaveCount(2);
  await expect(week.locator("[data-phases]")).toHaveCount(0);

  // The block you're in has no review yet: it opens the plan.
  await week.locator("[data-plan-row] [data-plan-block]").nth(1).click();
  await expect(page.locator("[data-plan-view]")).toBeVisible();
});
