import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// Home's Training numbers card (README → Training numbers on Home): hidden until a workout is done, then the weeks'
// workouts, the Strength Index, the big three, your lifts and estimated VO2 max, with a cog in groups.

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

test("Training numbers shows the weeks, the strength pages and VO2 max, and its cog picks pages in groups", async ({ page }) => {
  await page.goto("/");
  const oid = await seed(page);
  await page.goto("/today");

  const card = page.getByRole("region", { name: "Training numbers", exact: true });
  const title = card.locator("[data-progress-title]");
  await expect(title).toHaveText("Workouts");
  await expect(card.locator('[data-page="workouts"] [data-week-bar]').first()).toBeVisible();
  // Bars stand on the zero line, not below it.
  const zero = await card.locator('[data-page="workouts"] .ylab', { hasText: /^0$/ }).evaluate((el) => parseFloat((el as HTMLElement).style.top));
  for (const bottom of await card.locator('[data-page="workouts"] [data-week-bar]').evaluateAll((bars) => bars.map((bar) => Number(bar.getAttribute("y")) + Number(bar.getAttribute("height"))))) {
    expect(Math.abs(bottom - zero)).toBeLessThan(0.5);
  }
  // Five pages on by default, each with something to draw.
  await expect(card.locator(".ppage")).toHaveCount(5);

  await card.getByRole("button", { name: "Big three", exact: true }).click();
  await expect(title).toHaveText("Big three");
  const big = card.locator('[data-page="bigThree"]');
  await expect(big.locator("[data-line]")).toHaveCount(3);
  // The stats are the key: a lift each, in its line's colour.
  await expect(big.locator("[data-training-stats] .dot")).toHaveCount(3);
  // No range until a line is picked in the key; then only its range, and the others dim.
  await expect(big.locator("[data-lines-band]")).toHaveCount(0);
  await big.locator('[data-line-key="barbell-squat"]').click();
  await expect(big.locator('[data-line-key="barbell-squat"]')).toHaveAttribute("aria-pressed", "true");
  await expect(big.locator('[data-lines-band="barbell-squat"]')).toHaveCount(1);
  await expect(big.locator('[data-line="barbell-deadlift"]')).toHaveAttribute("opacity", "0.3");
  await big.locator('[data-line-key="barbell-squat"]').click();
  await expect(big.locator("[data-lines-band]")).toHaveCount(0);

  await card.getByRole("button", { name: "Your lifts", exact: true }).click();
  await expect(title).toHaveText("Your lifts");
  await expect(card.locator('[data-page="lifts"] [data-line="pullups"]')).toHaveCount(1);

  await card.getByRole("button", { name: "Estimated VO2 max", exact: true }).click();
  await expect(title).toHaveText("Estimated VO2 max");
  // 5 km in 25:00 is a VDOT of 38.3.
  await expect(card.locator('[data-page="vo2"] [data-training-stats]')).toContainText("38.3");
  await expect(card.locator('[data-page="vo2"] [data-training-stats]')).toContainText("25:00");

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const axe = await new AxeBuilder({ page }).include("[data-home-training]").analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 140)).join(" ;; ")}`)).toEqual([]);

  // The cog: groups, Workouts always on, Strength for your weight off until switched on.
  await card.getByRole("button", { name: "Choose training pages" }).click();
  const sheet = page.getByRole("dialog", { name: "Training numbers pages" });
  await expect(sheet.getByRole("heading", { level: 3 })).toHaveText(["Training", "Strength", "Cardio", "Big three lines", "Your lifts lines"]);
  await expect(sheet.getByRole("switch", { name: /^Workouts/ })).toBeDisabled();
  const relative = sheet.getByRole("switch", { name: /^Strength for your weight/ });
  await expect(relative).toHaveAttribute("aria-checked", "false");
  await relative.click();
  await expect(relative).toHaveAttribute("aria-checked", "true");
  await sheet.getByRole("button", { name: "Close" }).click();
  // Six pages: the dots only show where you are, so the new page is checked where it sits.
  await expect(card.locator(".ppage")).toHaveCount(6);
  await expect(card.locator('[data-page="relative"] [data-training-stats]')).toContainText("body weight");

  // The choice is on the account.
  await expect.poll(async () => (await (await page.request.get("/api/profile", { headers: headers(oid) })).json()).profile.trainingNumbersHidden)
    .toEqual(["records", "sets", "volume", "time", "cardio"]);
});

test("Training numbers' cog swaps a big three lift and picks Your lifts, and Reset puts the defaults back", async ({ page }) => {
  await page.goto("/");
  const oid = await seed(page);
  await page.goto("/today");
  const card = page.getByRole("region", { name: "Training numbers", exact: true });
  await expect(card.locator('[data-page="bigThree"] [data-line]')).toHaveCount(3);
  const saved = async () => (await (await page.request.get("/api/profile", { headers: headers(oid) })).json()).profile;
  const ids = (list: import("@playwright/test").Locator) => list.locator("[data-pick]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-pick")));

  await card.getByRole("button", { name: "Choose training pages" }).click();
  const sheet = page.getByRole("dialog", { name: "Training numbers pages" });
  const big = sheet.locator('[data-picks="bigThree"]');
  const lifts = sheet.locator('[data-picks="lifts"]');
  await expect(big).toContainText("Squat, bench press and deadlift");
  expect(await ids(big)).toEqual(["barbell-squat", "barbell-bench-press-medium-grip", "barbell-deadlift"]);
  // Your lifts start as the most done outside the big three.
  await expect(lifts).toContainText("Your most done lifts, until you pick");
  expect(await ids(lifts)).toEqual(["pullups"]);

  // Swap the squat for a front squat: the library opens in the sheet, and the card has no line for it yet.
  await big.getByRole("button", { name: "Swap Barbell Squat" }).click();
  const library = page.getByRole("dialog", { name: "Swap Barbell Squat" });
  await library.getByRole("searchbox", { name: "Search exercises" }).fill("front squat clean");
  await library.locator('[data-exercise="front-squat-clean-grip"]:visible').click();
  await expect(sheet.locator('[data-picks="bigThree"]')).toContainText("Front Squat (Clean Grip)");
  await expect.poll(async () => (await saved()).bigThree).toEqual(["front-squat-clean-grip", "barbell-bench-press-medium-grip", "barbell-deadlift"]);
  await expect(big).toContainText("Picked by you");
  await expect(card.locator('[data-page="bigThree"] [data-line]')).toHaveCount(2);
  // The bench keeps its colour, the one beside it in the sheet.
  await expect(card.locator('[data-page="bigThree"] [data-line="barbell-bench-press-medium-grip"] path')).toHaveAttribute("stroke", "var(--chart-2)");
  // Out of the big three, the squat is one of your most done lifts.
  await expect.poll(() => ids(lifts)).toEqual(["barbell-squat", "pullups"]);

  // Add a lift: one in the big three is refused and the library stays; another is added at the end.
  await lifts.getByRole("button", { name: "Add a lift" }).click();
  const adding = page.getByRole("dialog", { name: "Add a lift" });
  await adding.getByRole("searchbox", { name: "Search exercises" }).fill("barbell deadlift");
  await adding.locator('[data-exercise="barbell-deadlift"]:visible').click();
  await expect(page.getByRole("alert").filter({ hasText: "That lift is in the big three." })).toBeVisible();
  await expect(adding).toBeVisible();
  await adding.getByRole("searchbox", { name: "Search exercises" }).fill("dumbbell bench press");
  await adding.locator('[data-exercise="dumbbell-bench-press"]:visible').click();
  await expect.poll(async () => (await saved()).cardLifts).toEqual(["barbell-squat", "pullups", "dumbbell-bench-press"]);
  await expect.poll(() => ids(lifts)).toEqual(["barbell-squat", "pullups", "dumbbell-bench-press"]);
  // Three is the most.
  await expect(lifts.getByRole("button", { name: "Add a lift" })).toHaveCount(0);

  // Remove some; the last can't be removed (switch the page off instead).
  await lifts.getByRole("button", { name: "Remove Pullups" }).click();
  await expect.poll(async () => (await saved()).cardLifts).toEqual(["barbell-squat", "dumbbell-bench-press"]);
  await lifts.getByRole("button", { name: "Remove Barbell Squat" }).click();
  await expect.poll(async () => (await saved()).cardLifts).toEqual(["dumbbell-bench-press"]);
  await expect(lifts.locator("[data-pick-remove]")).toHaveCount(0);

  // ← goes back from the library without a change.
  await lifts.getByRole("button", { name: "Swap Dumbbell Bench Press" }).click();
  await page.getByRole("button", { name: "Back to Training numbers pages" }).click();
  await expect(sheet).toBeVisible();

  // Reset both.
  await big.getByRole("button", { name: "Reset Big three lines" }).click();
  await lifts.getByRole("button", { name: "Reset Your lifts lines" }).click();
  await expect.poll(async () => { const p = await saved(); return [p.bigThree, p.cardLifts]; }).toEqual([null, null]);
  await expect.poll(() => ids(big)).toEqual(["barbell-squat", "barbell-bench-press-medium-grip", "barbell-deadlift"]);
  await expect.poll(() => ids(lifts)).toEqual(["pullups"]);
  await expect(big.locator("[data-picks-reset]")).toHaveCount(0);
});
