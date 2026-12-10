import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// Home's Training numbers card (README → Training numbers on Home): hidden until a workout is done, then Strength
// (% of your best by muscle) and This week (against your usual), with the strip at the bottom and a cog.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

async function setup(page: Page) {
  const oid = `e2e-home-numbers-${Date.now()}-${test.info().project.name}`;
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const format = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
    const day = 86_400_000;
    return { zone, days: [7, 6, 5, 4, 3, 2, 1, 0].map((back) => format(new Date(Date.now() - back * day))) };
  });
  for (const date of when.days) {
    expect((await page.request.put(`/api/weigh-ins/${date}`, { headers: headers(oid), data: { kg: 84, timeZone: when.zone } })).ok()).toBeTruthy();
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
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  return { oid, ...when };
}

const lift = (exerciseId: string, kg: number | null, reps: number) => ({ exerciseId, block: 0, type: "working", kg, reps, rir: 1, doneAt: new Date().toISOString() });
const run = (metres: number, seconds: number) => ({ exerciseId: "run", block: 0, type: "working", metres, seconds, doneAt: new Date().toISOString() });

async function seed(page: Page) {
  const { oid, zone, days } = await setup(page);
  const workouts = [
    [days[1], [lift("barbell-squat", 100, 5), lift("barbell-bench-press-medium-grip", 70, 5), lift("barbell-deadlift", 130, 5), lift("pullups", null, 8)]],
    [days[3], [lift("barbell-squat", 102.5, 5), lift("barbell-bench-press-medium-grip", 72.5, 5), lift("pullups", null, 9), run(5000, 1500)]],
    [days[6], [lift("barbell-squat", 105, 5), lift("barbell-deadlift", 135, 5), lift("pullups", null, 10)]],
  ] as const;
  for (const [date, sets] of workouts) {
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid),
      data: { date, timeZone: zone, kind: "strength", status: "done", sets },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
  return oid;
}

test("Training numbers is hidden with no workouts", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/today");
  await expect(page.getByRole("region", { name: "Progress", exact: true })).toBeVisible();
  await expect(page.locator("[data-home-training]")).toHaveCount(0);
});

test("Training numbers shows Strength by muscle and This week against your usual, with the strip at the bottom", async ({ page }) => {
  await page.goto("/");
  const oid = await seed(page);
  await page.goto("/today");

  const card = page.getByRole("region", { name: "Training numbers", exact: true });
  const title = card.locator("[data-progress-title]");
  await expect(title).toHaveText("Strength");
  // Two pages.
  await expect(card.locator(".ppage")).toHaveCount(2);

  // Strength: all muscles until one is tapped; the rows are push, pull, legs, the diet and upper/lower.
  const strength = card.locator('[data-page="strength"]');
  await expect(strength.locator("[data-strength-who]")).toHaveText("All muscles · tap one");
  await expect(strength.locator("[data-strength-summary] [data-num]")).toHaveText(/^\d+%$/);
  await expect(strength.locator("[data-diet-row]")).toBeVisible();
  await expect(strength.locator("[data-phase]").first()).toBeAttached();
  // The strip is the page's last part, under the rows, so a finger on it doesn't cover them.
  const rowsBottom = await strength.locator("[data-strength-rows]").evaluate((el) => el.getBoundingClientRect().bottom);
  const stripTop = await strength.locator("[data-progress-strip]").evaluate((el) => el.getBoundingClientRect().top);
  expect(stripTop).toBeGreaterThanOrEqual(rowsBottom);
  // The map is centred in its room, and grows into the height This week's grid gives the card.
  const map = strength.locator("[data-strength-map]");
  const figure = await map.locator("svg").first().boundingBox();
  expect(figure!.height).toBeGreaterThan(152);
  const [mapBox, figures] = await map.evaluate((el) => {
    const svgs = [...el.querySelectorAll("svg")].map((svg) => svg.getBoundingClientRect());
    return [el.getBoundingClientRect().toJSON(), { left: svgs[0].left, right: svgs.at(-1)!.right, top: svgs[0].top, bottom: svgs[0].bottom }];
  });
  expect(Math.abs((figures.left - mapBox.left) - (mapBox.right - figures.right))).toBeLessThan(2);
  expect(Math.abs((figures.top - mapBox.top) - (mapBox.bottom - figures.bottom))).toBeLessThan(2);
  await expect(strength.locator('[data-map-key="shades"]')).toBeVisible();
  await strength.locator('[data-muscle="quadriceps"]').first().click();
  await expect(strength.locator("[data-strength-who]")).toHaveText("Quadriceps");
  // The picked muscle takes the accent, the others go pale, and the key says so.
  await expect(strength.locator('[data-muscle="quadriceps"]').first()).toHaveAttribute("style", /fill: var\(--color-hit\)/);
  await expect(strength.locator('[data-muscle="chest"]').first()).toHaveAttribute("style", /fill: color-mix\(in srgb, var\(--color-hit\) 30%/);
  await expect(strength.locator('[data-map-key="picked"]')).toHaveText(/picked\s*others/);
  // Picking doesn't resize the map.
  expect((await map.locator("svg").first().boundingBox())!.height).toBeCloseTo(figure!.height, 0);
  // A muscle's rows are its lifts.
  await expect(strength.locator('[data-lift-row="barbell-squat"]')).toBeVisible();
  // Outside the map is all of them again.
  await strength.locator("[data-strength-summary]").click();
  await expect(strength.locator("[data-strength-who]")).toHaveText("All muscles · tap one");

  // This week: six tiles, the tapped one's weeks as bars, and the hard sets per muscle under them.
  await card.getByRole("button", { name: "This week", exact: true }).click();
  await expect(title).toHaveText("This week");
  const week = card.locator('[data-page="week"]');
  await expect(week.locator("[data-tile]")).toHaveCount(6);
  await week.locator('[data-tile="workouts"]').click();
  await expect(week.locator('[data-tile="workouts"]')).toHaveAttribute("aria-pressed", "true");
  await expect(week.locator("[data-week-bar]").first()).toBeVisible();
  // Bars stand on the zero line, not below it.
  const zero = await week.locator(".ylab", { hasText: /^0$/ }).evaluate((el) => parseFloat((el as HTMLElement).style.top));
  for (const bottom of await week.locator("[data-week-bar]").evaluateAll((bars) => bars.map((bar) => Number(bar.getAttribute("y")) + Number(bar.getAttribute("height"))))) {
    expect(Math.abs(bottom - zero)).toBeLessThan(0.5);
  }
  await expect(week.locator('[data-grid-row="Quads"]')).toBeVisible();
  await expect(week.locator("[data-grid-row]")).toHaveCount(13);
  await expect(week.locator('[data-grid-row="Core"]')).toBeVisible();
  const gridBottom = await week.locator("[data-muscle-grid]").evaluate((el) => el.getBoundingClientRect().bottom);
  expect(await week.locator("[data-progress-strip]").evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(gridBottom);

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const axe = await new AxeBuilder({ page }).include("[data-home-training]").analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 140)).join(" ;; ")}`)).toEqual([]);

  // The cog: Strength always on, This week can go; no lines to pick.
  await card.getByRole("button", { name: "Choose training pages" }).click();
  const sheet = page.getByRole("dialog", { name: "Training numbers pages" });
  await expect(sheet.getByRole("heading", { level: 3 })).toHaveText(["Training"]);
  await expect(sheet.locator("[data-picks]")).toHaveCount(0);
  await expect(sheet.getByRole("switch", { name: /^Strength/ })).toBeDisabled();
  const weekSwitch = sheet.getByRole("switch", { name: /^This week/ });
  await expect(weekSwitch).toHaveAttribute("aria-checked", "true");
  await weekSwitch.click();
  await expect(weekSwitch).toHaveAttribute("aria-checked", "false");
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(card.locator(".ppage")).toHaveCount(1);

  // The choice is on the account.
  await expect.poll(async () => (await (await page.request.get("/api/profile", { headers: headers(oid) })).json()).profile.trainingNumbersHidden)
    .toEqual(["week"]);
});
