import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// Your plans this week (docs/training.md → Your plans this week): a line per plan under Home's This week tiles and
// under Train's Up next week. The name, a dot a planned day, and its sets or minutes against what it planned; a check
// once every planned day is done. Cardio and Mobility rows on Up next say the plan's week instead of a count.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

const tinyWebp = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");
test.beforeEach(async ({ page }) => {
  await page.route("**/*.webp", (route) => route.fulfill({ contentType: "image/webp", body: tinyWebp }));
  await page.route(/^https:\/\/(i\.ytimg\.com|www\.youtube-nocookie\.com)\//, (route) => route.abort());
});

type Line = { name: string | null; unit: string; days: string[]; done: number; extra: number; planned: number; amount: number };

/** A gym plan and a Running plan, both training today; today's gym workout done. */
async function setup(page: Page): Promise<{ oid: string; gym: Line; run: Line }> {
  const oid = `e2e-plan-lines-${Date.now()}-${test.info().project.name}`;
  await page.goto("/");
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return { zone, today, weekday: (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7 };
  });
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
  const gym = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: [when.weekday], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], split: "full_body", timeZone: when.zone },
  });
  expect(gym.status(), await gym.text()).toBe(201);
  const first = (await gym.json()).workouts[0] as { id: string; name: string; exercises: { exerciseId: string }[] };
  const run = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { kind: "cardio", name: "Running", log: "session", weekdays: [when.weekday], workouts: [{ id: null, name: "Long run", minutes: 70 }], timeZone: when.zone, add: true },
  });
  expect(run.status(), await run.text()).toBe(201);

  // Today's gym workout, every exercise three sets.
  const sets = first.exercises.flatMap((exercise) => [0, 1, 2].map(() => ({
    exerciseId: exercise.exerciseId, block: 0, type: "working", kg: 60, reps: 8, rir: 2, doneAt: new Date().toISOString(),
  })));
  const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
    headers: headers(oid),
    data: { date: when.today, timeZone: when.zone, name: first.name, status: "done", planWorkoutId: first.id, sequencePosition: 0, sets },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();

  const weeks = await (await page.request.get("/api/workouts/weeks?range=7d", { headers: headers(oid) })).json();
  const lines = weeks.weeks.at(-1).plans as Line[];
  expect(lines.map((line) => [line.name, line.unit])).toEqual([[null, "sets"], ["Running", "min"]]);
  return { oid, gym: lines[0], run: lines[1] };
}

test("Home's This week and Train's Up next: a line per plan, its days and its sets or minutes against the plan", async ({ page }) => {
  const { gym, run } = await setup(page);
  expect([gym.days.length, gym.done, gym.amount]).toEqual([1, 1, gym.amount]);
  expect([run.days.length, run.done, run.planned, run.amount]).toEqual([1, 0, 70, 0]);

  await page.goto("/today");
  const card = page.getByRole("region", { name: "Training numbers", exact: true });
  const week = card.locator('[data-page="week"]');
  await expect(week).toBeVisible();
  // With one workout done, This week is the card's only page.
  const pick = card.getByRole("button", { name: "This week", exact: true });
  if (await pick.count()) await pick.click();
  const lines = week.locator("[data-plan-lines] [data-plan-line]");
  // The main plan first; it's done for the week, so it has its check.
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(0)).toHaveAttribute("data-plan-line", "Full body");
  await expect(lines.nth(0).locator("[data-plan-amount]")).toHaveText(`${gym.amount} of ${gym.planned} sets`);
  await expect(lines.nth(0).locator("[data-plan-done]")).toBeVisible();
  await expect(lines.nth(0).locator('[data-pip="done"]')).toHaveCount(1);
  // The run is today's, still to do: a ring in the accent, no check.
  await expect(lines.nth(1)).toHaveAttribute("data-plan-line", "Running");
  await expect(lines.nth(1).locator("[data-plan-amount]")).toHaveText("0 of 70 min");
  await expect(lines.nth(1).locator('[data-pip="today"]')).toHaveCount(1);
  await expect(lines.nth(1).locator("[data-plan-done]")).toHaveCount(0);
  // A screen reader hears the whole line.
  await expect(lines.nth(1)).toContainText("Running: 0 of 1 workouts, 0 of 70 minutes");
  // The tiles stay against your usual, above the lines.
  const tilesBottom = await week.locator("[data-week-tiles]").evaluate((el) => el.getBoundingClientRect().bottom);
  const linesTop = await week.locator("[data-plan-lines]").evaluate((el) => el.getBoundingClientRect().top);
  expect(linesTop).toBeGreaterThanOrEqual(tilesBottom);
  // Log it says what it shows first, then the workout (WCAG 2.5.3, label in name).
  await expect(page.locator("[data-today-log]")).toHaveAccessibleName("Log it, Long run");

  // Train: the same lines under Up next's week; the Running row says its week, not a count.
  await page.goto("/train");
  const next = page.locator("[data-up-next]");
  await expect(next.locator("[data-plan-lines] [data-plan-line]")).toHaveCount(2);
  await expect(next.locator('[data-plan-line="Running"] [data-plan-amount]')).toHaveText("0 of 70 min");
  await expect(next.locator('[data-up-next-plan="Running"] [data-next-place]')).toContainText("Running · Week 1");
  await expect(next.locator('[data-up-next-plan="Running"]')).not.toContainText("this week");
  await expect(next.locator('[data-up-next-plan="Running"] [data-up-next-log]')).toHaveAccessibleName("Log it, Long run");
  const strip = await next.locator("[data-week]").evaluate((el) => el.getBoundingClientRect().bottom);
  const under = await next.locator("[data-plan-lines]").evaluate((el) => el.getBoundingClientRect().top);
  expect(under).toBeGreaterThanOrEqual(strip);
  const results = await new AxeBuilder({ page }).include("[data-up-next]").analyze();
  expect(results.violations).toEqual([]);
});

test("the lines' room is kept while they load, so nothing under them moves", async ({ page }) => {
  await setup(page);
  await page.goto("/train");
  await expect(page.locator("[data-up-next] [data-plan-lines] [data-plan-line]")).toHaveCount(2);

  // Next visit, the week loads slowly: two rows are kept for it, then the lines take their place.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/workouts/weeks?range=7d", async (route) => {
    await held;
    await route.continue();
  });
  await page.reload();
  const list = page.locator("[data-up-next] [data-plan-lines]");
  await expect(list.locator("li")).toHaveCount(2);
  await expect(list.locator("[data-plan-line]")).toHaveCount(0);
  const before = await page.locator("[data-up-next] [data-up-next-plan]").first().evaluate((el) => el.getBoundingClientRect().top);
  release();
  await expect(list.locator("[data-plan-line]")).toHaveCount(2);
  const after = await page.locator("[data-up-next] [data-up-next-plan]").first().evaluate((el) => el.getBoundingClientRect().top);
  expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
});
