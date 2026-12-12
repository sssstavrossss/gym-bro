import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { pick, setRow } from "./dial";
import { openPlanView } from "./planView";

// Block review (docs/training.md → Block review): a block once over has a review. Up next offers it until it's
// opened, Workout done shows it after the block's last workout, and the plan's History keeps it.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

const tinyWebp = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");
test.beforeEach(async ({ page }) => {
  await page.route("**/*.webp", (route) => route.fulfill({ contentType: "image/webp", body: tinyWebp }));
  await page.route(/^https:\/\/(i\.ytimg\.com|www\.youtube-nocookie\.com)\//, (route) => route.abort());
});

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

type PlanWorkout = { id: string; name: string; exercises: { exerciseId: string }[] };

async function setup(page: Page): Promise<{ oid: string; workouts: PlanWorkout[]; places: number }> {
  const oid = `e2e-plan-review-${Date.now()}-${test.info().project.name}`;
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
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  return { oid, workouts: plan.workouts, places: plan.blockWeeks * 4 };
}

/** Block 1 up to `upTo` places, in the weeks before today: each lift 2.5 kg heavier a week, one workout skipped. */
async function logBlock(page: Page, oid: string, workouts: PlanWorkout[], upTo: number, weeks: number) {
  for (let place = 0; place < upTo; place++) {
    const week = Math.floor(place / 4);
    const workout = workouts[place % workouts.length];
    const date = day(-7 * weeks - 3 + week * 7 + [0, 1, 3, 4][place % 4]);
    const skipped = place === 5;
    const sets = skipped ? [] : workout.exercises.flatMap((exercise) => [0, 1, 2].map(() => ({
      exerciseId: exercise.exerciseId, block: 0, type: "working", kg: 60 + week * 2.5, reps: 8, rir: 2, doneAt: new Date().toISOString(),
    })));
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid),
      data: { date, timeZone: "UTC", name: workout.name, status: skipped ? "skipped" : "done", planWorkoutId: workout.id, sequencePosition: place, sets },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
}

test("a block over: Up next offers its review until it's opened, and the plan's History keeps it", async ({ page }) => {
  await page.goto("/");
  const { oid, workouts, places } = await setup(page);
  await logBlock(page, oid, workouts, places, places / 4);

  await page.goto("/train");
  const line = page.locator('[data-up-next] [data-review-due="1"]');
  await expect(line).toContainText("Block 1 done · it worked");
  await expect(line).toContainText(`See how the ${places / 4} weeks went`);
  await line.click();

  const review = page.getByRole("dialog", { name: "Block 1 review" });
  await expect(review.locator("[data-review-verdict]")).toHaveText("It worked");
  await expect(review.locator("[data-review-reason]")).toContainText(/main lifts went up/);
  await expect(review.locator('[data-review-stat="done"]')).toContainText(`${places - 1} of ${places}`);
  await expect(review.locator("[data-review-lift]").first()).toContainText(/→ [\d.]+ kg/);
  await expect(review.locator("[data-review-body]").first()).toContainText("Weight");
  await expect(review.locator("[data-review-next]")).toContainText("Block 2 starts with your next workout.");
  // Opened from Up next: × only, no Back.
  await expect(review.locator("[data-review-back]")).toHaveCount(0);

  // How was this block?: optional, kept with the block, and the note under it keeps its height.
  const ask = review.locator("[data-review-ask]");
  const before = await ask.boundingBox();
  await ask.getByRole("radio", { name: "About right" }).click();
  await expect(ask).toContainText("Kept with the block. Change it any time here.");
  expect((await ask.boundingBox())?.height).toBe(before?.height);

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const axe = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 140)).join(" ;; ")}`)).toEqual([]);

  // Opened: Up next stops offering it, now and after a reload.
  await review.getByRole("button", { name: "Close" }).click();
  await expect(line).toHaveCount(0);
  await page.reload();
  await expect(page.locator("[data-up-next]")).toBeVisible();
  await expect(page.locator("[data-review-due]")).toHaveCount(0);

  // The plan's History: the block's review, which goes back to History.
  const view = await openPlanView(page);
  await view.getByRole("radio", { name: "History" }).click();
  const well = view.locator('[data-plan-review="1"]');
  await expect(well).toContainText("Block 1 · it worked");
  await expect(well).toContainText(`${places - 1} done, 1 skipped · see how it went`);
  await well.click();
  await expect(review.locator("[data-review-verdict]")).toHaveText("It worked");
  // The answer was kept.
  await expect(review.getByRole("radio", { name: "About right" })).toHaveAttribute("aria-checked", "true");
  await review.locator("[data-review-back]").click();
  await expect(view.locator('[data-plan-review="1"]')).toBeVisible();
});

test("the block's last workout: Workout done shows its review, and Back comes back to Workout done", async ({ page }) => {
  await page.goto("/");
  const { oid, workouts, places } = await setup(page);
  await logBlock(page, oid, workouts, places - 1, places / 4);
  const last = workouts[(places - 1) % workouts.length];

  await page.goto("/train");
  await expect(page.locator("[data-review-due]")).toHaveCount(0);
  await page.locator("[data-up-next]").getByRole("button", { name: `Start ${last.name}` }).click();
  const workout = page.getByRole("dialog", { name: last.name });
  const row = setRow(workout, last.exercises[0].exerciseId, 0);
  await pick(page, row.getByLabel("Set 1, kg"), 75);
  await pick(page, row.getByLabel("Set 1, Reps"), 8);
  await pick(page, row.getByLabel("Set 1, RIR"), 2);
  await row.getByRole("button", { name: "Set 1 done" }).click();
  await workout.getByRole("button", { name: /^End now/ }).click();
  await workout.getByRole("alertdialog").getByRole("button", { name: "End workout" }).click();

  const done = page.getByRole("dialog", { name: "Workout done" });
  const card = done.locator('[data-done-review="1"]');
  await expect(card).toContainText("Block 1 of Upper / Lower is done");
  await expect(card.locator("[data-done-review-verdict]")).not.toHaveText(" ");
  await expect(card).toContainText(`See how the ${places / 4} weeks went · Block 2 starts`);
  await card.click();

  const review = page.getByRole("dialog", { name: "Block 1 review" });
  await expect(review.locator("[data-review-verdict]")).toBeVisible();
  await review.locator("[data-review-back]").click();
  await expect(done.locator('[data-done-review="1"]')).toBeVisible();
});
