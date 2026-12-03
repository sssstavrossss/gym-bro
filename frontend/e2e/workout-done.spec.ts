import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { pick, setRow } from "./dial";

// Workout done (README → Logging a workout → Workout done): the tiles against the last time of the same plan day,
// the record, each exercise against its own last time with what's next, the week and the day's protein; and the
// same view for a saved workout from the history, with Edit going on to its editor.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

const tinyWebp = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");
test.beforeEach(async ({ page }) => {
  await page.route("**/*.webp", (route) => route.fulfill({ contentType: "image/webp", body: tinyWebp }));
  await page.route(/^https:\/\/(i\.ytimg\.com|www\.youtube-nocookie\.com)\//, (route) => route.abort());
});

async function setup(page: Page) {
  const oid = `e2e-workout-done-${Date.now()}-${test.info().project.name}`;
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const format = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
    const day = 86_400_000;
    return { zone, today: format(new Date()), days: [format(new Date(Date.now() - 9 * day)), format(new Date(Date.now() - 7 * day))] };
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
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  return { oid, ...when };
}

const bench = "barbell-bench-press-medium-grip";
const set = (kg: number, reps: number, rir: number) => ({ exerciseId: bench, block: 0, type: "working", kg, reps, rir, doneAt: new Date().toISOString() });

test("a plan day just finished: against last time, the record, next time, the week and today's protein", async ({ page }) => {
  await page.goto("/");
  const { oid, zone, days } = await setup(page);
  const weekday = await page.evaluate(() => (new Date().getDay() + 6) % 7);
  const made = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: [0, 1, 2, 3].map((n) => (weekday + n) % 7).sort((a, b) => a - b), minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], timeZone: "UTC" },
  });
  expect(made.status(), await made.text()).toBe(201);
  const plan = (await (await page.request.get("/api/plan", { headers: headers(oid) })).json()).plan;
  const upperA = plan.workouts[0];

  // Upper A a week ago, as the cycle's last place, so it's up next again: 60 × 10 twice.
  const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
    headers: headers(oid),
    data: {
      date: days[1], timeZone: zone, kind: "strength", status: "done", name: upperA.name,
      startedAt: `${days[1]}T17:00:00Z`, endedAt: `${days[1]}T17:50:00Z`,
      planWorkoutId: upperA.id, sequencePosition: plan.workouts.length - 1, sets: [set(60, 10, 2), set(60, 10, 2)],
    },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();

  await page.goto("/train");
  await page.locator("[data-up-next]").getByRole("button", { name: `Start ${upperA.name}` }).click();
  const workout = page.getByRole("dialog", { name: upperA.name });
  const row = setRow(workout, bench, 0);
  await pick(page, row.getByLabel("Set 1, kg"), 62.5);
  await pick(page, row.getByLabel("Set 1, Reps"), 10);
  await pick(page, row.getByLabel("Set 1, RIR"), 2);
  await row.getByRole("button", { name: "Set 1 done" }).click();
  await workout.getByRole("button", { name: /^End now/ }).click();
  await workout.getByRole("alertdialog").getByRole("button", { name: "End workout" }).click();

  const done = page.getByRole("dialog", { name: "Workout done" });
  await expect(done.locator("[data-done-sub]")).toContainText(upperA.name);
  // The tiles against Upper A last time: a set fewer, less volume.
  await expect(done.locator("[data-against]")).toHaveText(new RegExp(`^Against ${upperA.name} on \\d{1,2} \\w{3}$`));
  await expect(done.locator('[data-tile="sets"] [data-tile-change]')).toHaveText("−1");
  await expect(done.locator('[data-tile="volume"] [data-tile-change]')).toHaveText("−575 kg");

  // The record: 62.5 × 10 beats 60 × 10's estimate.
  await expect(done.locator("[data-record-card]")).toContainText("New est. max · Barbell Bench Press");
  await expect(done.locator("[data-record-card]")).toContainText("87.5 kg");
  await expect(done.locator("[data-record-card]")).toContainText("up 3.5 kg");

  // The exercise against its own last time, its trophy and next time's aim.
  const exercise = done.locator(`[data-done-exercise="${bench}"]`);
  await expect(exercise.locator("[data-done-tag]")).toHaveText("+2.5 kg");
  await expect(exercise.locator("[data-done-record]")).toContainText("Est. max");
  await expect(exercise.locator("[data-done-next]")).toContainText(/Next: [\d.]+ kg × \d+/);

  // The week: the workouts, the plan's next day and the muscles worked, with the target.
  const week = done.locator("[data-done-week]");
  await expect(week.locator("[data-done-week-line]")).toHaveText(/this week$/);
  await expect(week.locator("[data-done-next-day]")).toContainText("Next: ");
  await expect(week.locator("[data-done-muscle]").first()).toContainText("Chest");
  await expect(week.locator("[data-done-muscle]").first()).toContainText(/of \d+–\d+ sets/);
  await expect(done.locator("[data-done-food]")).toContainText(/Protein 0 of \d+ g today/);

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const axe = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 140)).join(" ;; ")}`)).toEqual([]);

  // An exercise opens its page on Numbers, over the summary.
  await exercise.getByRole("button").click();
  const page2 = page.getByRole("dialog", { name: /Barbell Bench Press/ });
  await expect(page2.getByRole("radio", { name: "Numbers" })).toHaveAttribute("aria-checked", "true");
  await page2.getByRole("button", { name: "Close" }).click();

  // Log food goes to the food sheet for today.
  await done.locator("[data-done-food]").getByRole("button", { name: "Log food" }).click();
  await expect(page.getByRole("dialog", { name: "Add food" })).toBeVisible();
});

test("a saved workout opens from the history on its summary, against its exercise's last time, and Edit edits it", async ({ page }) => {
  await page.goto("/");
  const { oid, zone, days } = await setup(page);
  for (const [date, kg] of [[days[0], 60], [days[1], 62.5]] as const) {
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid),
      data: { date, timeZone: zone, kind: "strength", status: "done", sets: [set(kg, 10, 2), set(kg, 10, 2)] },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
  const list = (await (await page.request.get(`/api/workouts?from=${days[1]}&to=${days[1]}`, { headers: headers(oid) })).json()).workouts;

  await page.goto("/train");
  await page.locator(`[data-workout-row="${list[0].id}"]`).click();
  const review = page.getByRole("dialog", { name: "Workout" });
  // A free workout has no plan day to compare with: no change lines, and no line saying what they're against.
  await expect(review.locator('[data-tile="sets"]')).toContainText("2");
  await expect(review.locator("[data-tile-change]")).toHaveCount(0);
  await expect(review.locator("[data-against]")).toHaveCount(0);
  // Its exercise is still against its own last time, with the record it set; no week or food for a past one.
  const exercise = review.locator(`[data-done-exercise="${bench}"]`);
  await expect(exercise.locator("[data-done-tag]")).toHaveText("+2.5 kg");
  await expect(exercise.locator("[data-done-record]")).toContainText("Est. max");
  await expect(exercise.locator("[data-done-next]")).toHaveCount(0);
  await expect(review.locator("[data-done-week]")).toHaveCount(0);
  await expect(review.locator("[data-done-food]")).toHaveCount(0);

  await review.locator("[data-done-edit]").click();
  const sheet = page.getByRole("dialog", { name: "Edit workout" });
  await expect(sheet.locator("[data-past-workout]")).toBeVisible();
});
