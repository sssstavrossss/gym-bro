import { expect, test, type Locator, type Page } from "@playwright/test";

// Gaps fold on Home's charts (README → Gaps fold on Home's charts): 14 or more days without a workout draw as a
// narrow band with the gap's length in it and its dates above, in the chart and in the strip under it. Ranges count
// workouts, not days, and lines run through a fold dashed.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

const lift = (exerciseId: string, kg: number | null, reps: number) => ({ exerciseId, block: 0, type: "working", kg, reps, rir: 1, doneAt: new Date().toISOString() });
const run = (metres: number, seconds: number) => ({ exerciseId: "run", block: 0, type: "working", metres, seconds, doneAt: new Date().toISOString() });

async function seed(page: Page) {
  const oid = `e2e-fold-gaps-${Date.now()}-${test.info().project.name}`;
  const { zone, back } = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const format = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
    // Four workouts about half a year ago, a long break, then four in the last fortnight.
    return { zone, back: [200, 196, 192, 188, 13, 9, 5, 1].map((days) => format(new Date(Date.now() - days * 86_400_000))) };
  });
  // A new weigh-in can be at most 7 days back; the recent ones give the profile a weight.
  for (const date of back.slice(6)) {
    const weighed = await page.request.put(`/api/weigh-ins/${date}`, { headers: headers(oid), data: { kg: 84, timeZone: zone } });
    expect(weighed.ok(), await weighed.text()).toBeTruthy();
  }
  const profile = await page.request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose",
      rateKgPerWeek: 0.5, goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: zone,
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  for (const [index, date] of back.entries()) {
    const sets = [lift("barbell-squat", 100 + index * 2.5, 5), lift("barbell-bench-press-medium-grip", 70, 5), lift("barbell-deadlift", 130, 5)];
    // The only run is before the break.
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid),
      data: { date, timeZone: zone, kind: "strength", status: "done", sets: index === 1 ? [...sets, run(5000, 1500)] : sets },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
}

async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  expect(rect).not.toBeNull();
  return rect!;
}

test("A long break folds to a band in the chart and the strip, with counted ranges", async ({ page }) => {
  await page.goto("/");
  await seed(page);
  await page.goto("/");
  const card = page.locator("[data-home-training]");
  await expect(card).toBeVisible();

  // The ranges count workouts.
  const ranges = card.getByRole("radiogroup", { name: "Chart range" });
  await expect(ranges.getByRole("radio")).toHaveText(["7 workouts", "30", "90", "All"]);
  await ranges.getByRole("radio", { name: "7 workouts" }).click();
  await page.waitForTimeout(300);
  await card.screenshot({ path: test.info().outputPath("fold-gaps-7.png") });

  // Seven workouts reach back over the break: one band, its length in it, its dates above.
  // This week's bars: the Workouts tile.
  await card.getByRole("button", { name: "This week", exact: true }).click();
  const workouts = card.locator('[data-page="week"]');
  await workouts.locator('[data-tile="workouts"]').click();
  await expect(workouts.locator("[data-fold]")).toHaveCount(1);
  await expect(workouts.locator("[data-gap-length]")).toHaveText(/^\d+mo$/);
  await expect(workouts.locator("[data-gap-dates]").first()).toBeVisible();
  await expect(workouts.locator("[data-strip-fold]")).toHaveCount(1);

  // No week's bar sits on the band.
  const fold = await box(workouts.locator("[data-fold]"));
  const bars = workouts.locator("[data-week-bar]");
  expect(await bars.count()).toBeGreaterThan(0);
  for (const bar of await bars.all()) {
    const rect = await box(bar);
    expect(rect.x + rect.width <= fold.x + 0.5 || rect.x >= fold.x + fold.width - 0.5).toBe(true);
  }
  // Dates tags never touch each other, and stay inside the card.
  const tags = await Promise.all((await workouts.locator("[data-gap-dates]").all()).map(box));
  const plot = await box(workouts);
  for (const tag of tags) expect(tag.x >= plot.x - 0.5 && tag.x + tag.width <= plot.x + plot.width + 0.5).toBe(true);

  // Big three: the lines run through the fold dashed.
  await card.getByRole("button", { name: "Big three", exact: true }).click();
  const big = card.locator('[data-page="bigThree"]');
  await expect(big.locator("[data-line-bridge]").first()).toBeAttached();

  // VO2 max: no run since the break, so the subtitle says when the last one was.
  await card.getByRole("button", { name: "Estimated VO2 max", exact: true }).click();
  await expect(card.locator('[data-page="vo2"] [data-training-stats]')).toContainText("last run");

  // All fits the plot: still one band.
  await card.getByRole("button", { name: "This week", exact: true }).click();
  await expect(workouts).not.toHaveAttribute("aria-hidden", "true");
  await ranges.getByRole("radio", { name: "All" }).click();
  await expect(workouts.locator("[data-fold]")).toHaveCount(1);

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // After the page has slid in.
  await page.waitForTimeout(500);
  await card.screenshot({ path: test.info().outputPath("fold-gaps.png") });
});
