import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// Muscles left behind (docs/training.md → Muscles left behind; #345): Progress → Strength's Last 8 weeks card, its
// Grow first opening Priorities with the muscle picked, and the ring by the muscle on Home's grid.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

const lift = (exerciseId: string, sets: number) =>
  Array.from({ length: sets }, () => ({ exerciseId, block: 0, type: "working", kg: 40, reps: 10, rir: 2, doneAt: new Date().toISOString() }));

/**
 * One workout on the Monday of each of the last 8 weeks. Sets a week: chest, back, quads, glutes, abs and calves 8,
 * shoulders and biceps 10, triceps 7; hamstrings only 4, as a helper in hip thrusts. The middle muscle gets 8, so
 * hamstrings get half: left behind, and Quads · Hamstrings drifted apart.
 */
async function setup(page: Page) {
  const oid = `e2e-behind-${Date.now()}-${test.info().project.name}`;
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const format = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
    const today = format(new Date());
    const at = new Date(`${today}T12:00:00Z`);
    const monday = new Date(at.getTime() - ((at.getUTCDay() + 6) % 7) * 86_400_000);
    return { zone, today, mondays: [8, 7, 6, 5, 4, 3, 2, 1].map((back) => new Date(monday.getTime() - back * 7 * 86_400_000).toISOString().slice(0, 10)) };
  });
  expect((await page.request.put(`/api/weigh-ins/${when.today}`, { headers: headers(oid), data: { kg: 84, timeZone: when.zone } })).ok()).toBeTruthy();
  const profile = await page.request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose",
      rateKgPerWeek: 0.5, goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: when.zone,
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  const sets = [
    ...lift("barbell-bench-press-medium-grip", 8), ...lift("pullups", 8), ...lift("dumbbell-shoulder-press", 6), ...lift("barbell-curl", 6),
    ...lift("leg-extensions", 8), ...lift("barbell-hip-thrust", 8), ...lift("crunches", 8), ...lift("standing-calf-raises", 4),
  ];
  for (const date of when.mondays) {
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid),
      data: { date, timeZone: when.zone, kind: "strength", status: "done", sets },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  return oid;
}

test("Last 8 weeks finds the muscle left behind, Home rings it, and Grow first picks it in Priorities", async ({ page }) => {
  await page.goto("/");
  await setup(page);

  // Home: a ring by hamstrings on This week's grid, and nowhere else.
  await page.goto("/today");
  const card = page.getByRole("region", { name: "Training numbers", exact: true });
  await card.getByRole("button", { name: "This week", exact: true }).click();
  const grid = card.locator('[data-page="week"] [data-muscle-grid]');
  await expect(grid.locator('[data-grid-row="Hamstrings"] [data-behind-ring]')).toBeVisible();
  await expect(grid.locator("[data-behind-ring]")).toHaveCount(1);

  // Progress → Strength: the card under This week.
  await page.goto("/progress");
  await page.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name: "Strength" }).click();
  const behind = page.locator("[data-behind-card]");
  await expect(behind.getByRole("heading", { name: "Last 8 weeks" })).toBeVisible();
  await expect(behind.locator("[data-behind-sub]")).toHaveText("Sets a week per muscle · aim 10–14 (some experience)");
  const row = (id: string) => behind.locator(`[data-behind-muscle="${id}"]`);
  await expect(row("hamstrings")).toHaveAttribute("data-behind", "yes");
  await expect(row("hamstrings").locator("[data-behind-tag]")).toHaveText("Left behind");
  await expect(row("hamstrings")).toContainText("4");
  await expect(row("glutes").locator("[data-behind-tag]")).toHaveText("");
  // Triceps only ever help (bench and shoulder press): 7 a week, not far enough under the middle to be left behind.
  await expect(row("triceps").locator("[data-behind-tag]")).toHaveText("Only from other lifts");
  await expect(behind.locator("[data-behind]")).toHaveCount(1);
  await expect(behind.locator('[data-behind-pair="chest-back"] [data-behind-pair-line]')).toHaveText("About even");
  await expect(behind.locator('[data-behind-pair="quads-hamstrings"] [data-behind-pair-line]')).toHaveText("Hamstrings get about 5 sets for every 10 of Quads");
  await expect(behind.locator("[data-behind-tip-line]")).toHaveText(
    "Hamstrings got about 4 sets a week over your last 8 weeks: under the 10–14 aim, and under two thirds of what your other muscles get.",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const axe = await new AxeBuilder({ page }).include("[data-behind-card]").analyze();
  expect(axe.violations).toEqual([]);

  // Grow hamstrings first: Priorities, with hamstrings picked and ringed, and the list of the ones left behind.
  await behind.getByRole("button", { name: "Grow hamstrings first" }).click();
  const sheet = page.locator("[data-priorities]");
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('[data-priority="muscle:hamstrings"]')).toHaveAttribute("aria-pressed", "true");
  await expect(sheet.locator('[data-priority="muscle:hamstrings"] [data-behind-ring]')).toBeVisible();
  const listed = sheet.locator('[data-behind-prio-muscle="hamstrings"]');
  await expect(listed).toContainText("About 4 sets a week for 8 weeks, only from other lifts");
  const pick = listed.getByRole("button", { name: "Picked hamstrings" });
  await expect(pick).toBeVisible();
  // Picked takes it off and Pick puts it back, the button keeping its width.
  const width = (await pick.boundingBox())!.width;
  await pick.click();
  await expect(sheet.locator('[data-priority="muscle:hamstrings"]')).toHaveAttribute("aria-pressed", "false");
  const again = listed.getByRole("button", { name: "Pick hamstrings" });
  expect((await again.boundingBox())!.width).toBe(width);
  await again.click();
  await expect(sheet.locator('[data-priority="muscle:hamstrings"]')).toHaveAttribute("aria-pressed", "true");

  // Done keeps it: Your training grows hamstrings first, and the card says so, with nothing left to suggest.
  await page.locator("[data-priorities-done]").click();
  await expect(page.locator("[data-priorities-summary]")).toHaveText("Hamstrings");
  await page.getByRole("button", { name: "Close" }).click();
  await expect(row("hamstrings").locator("[data-behind-tag]")).toHaveText("Growing first");
  await expect(behind.locator("[data-behind]")).toHaveCount(0);
  await expect(behind.locator("[data-behind-tip]")).toHaveCount(0);
});
