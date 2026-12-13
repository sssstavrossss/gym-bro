import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// Cardio and Mobility plans are reviewed every 6 weeks (docs/training.md → Block review, F3). A plan starts today, so
// six weeks can't have passed here: the plan's `review` and the review itself are the server's shapes, served from
// the page; the server's rules have their own tests (PeriodReviewTests). Up next offers it, and the sheet has each
// kind's own middle.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

const BODY = {
  fromKg: 84.8, toKg: 83.9, rateKg: -0.15, aimRateKg: 0, phase: "maintain", phaseAll: true, kcal: 2690, targetKcal: 2700,
  proteinDays: 30, loggedDays: 38, days: 42,
};
const run = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id, name, done: 6, planned: 6, hard: 0, effortFrom: 5, effortTo: 5, exerciseId: "run",
  fromMetres: 5000, fromPace: 372, toMetres: 5000, toPace: 358, change: 0.038, tone: "up", reason: "faster", ...over,
});

async function setup(page: Page, kind: "cardio" | "mobility", review: (planId: string, workouts: { id: string }[]) => Record<string, unknown>) {
  const oid = `e2e-period-review-${kind}-${Date.now()}-${test.info().project.name}`;
  const today = new Date().toISOString().slice(0, 10);
  expect((await page.request.put(`/api/weigh-ins/${today}`, { headers: headers(oid), data: { kg: 83.6, timeZone: "UTC" } })).ok()).toBeTruthy();
  const profile = await page.request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose", rateKgPerWeek: 0.5, goalWeightKg: 80,
      proteinSetting: "normal", proteinGramsPerKg: 2, fatSetting: "normal", fatPercent: 25, timeZone: "UTC",
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  const made = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: {
      kind, name: kind === "cardio" ? "Running" : "Morning mobility", weekdays: [0, 1, 2, 3, 4, 5, 6], log: "sets", add: true, timeZone: "UTC",
      workouts: kind === "cardio"
        ? [["Easy run", 40], ["Intervals", 35], ["Long run", 60], ["Easy run 2", 40], ["Intervals 2", 35], ["Long run 2", 60], ["Walk", 30]].map(([name, minutes]) => ({ name, minutes }))
        : Array.from({ length: 7 }, (_, index) => ({ name: `Flow ${index + 1}`, minutes: 15 })),
    },
  });
  expect(made.ok(), await made.text()).toBeTruthy();
  const plan = (await made.json()) as { id: string; workouts: { id: string }[] };
  const body = review(plan.id, plan.workouts);
  let seen = false;
  // Up next offers it: the plan carries its review, as the server's does once the 6 weeks are over.
  await page.route(/\/api\/plan(\?.*)?$/, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    for (const item of json.plans ?? []) if (item.id === plan.id) item.review = seen ? null : { block: 1, verdict: body.verdict, weeks: 6 };
    await route.fulfill({ response, json });
  });
  await page.route(`**/api/plans/${plan.id}/blocks/1/review`, async (route) => {
    if (route.request().method() === "PUT") {
      seen = true;
      return route.fulfill({ json: { block: 1, answer: route.request().postDataJSON().answer } });
    }
    return route.fulfill({ json: body });
  });
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  return plan;
}

const base = (planId: string) => ({
  planId, block: 1, from: "2026-11-02", to: "2026-12-13", weeks: 6, skipped: 1, held: 0, down: 0, body: BODY,
  next: { block: 2, starts: "2026-12-14" }, tip: null, answer: null,
});

test("a Cardio plan's 6 weeks: Up next offers the review, with each run's pace, minutes a week, and body and food", async ({ page }) => {
  await page.goto("/");
  await setup(page, "cardio", (planId, workouts) => ({
    ...base(planId), name: "Running", kind: "cardio", log: "sets", verdict: "worked", done: 17, planned: 18, minutes: 131, planMinutes: 135,
    effortFrom: 5, effortTo: 1, judged: 3, up: 3,
    workouts: [
      run(workouts[0].id, "Easy run"),
      run(workouts[1].id, "Intervals", { fromPace: 295, toPace: 281, change: 0.047 }),
      run(workouts[2].id, "Long run", { fromMetres: 8000, toMetres: 11200, fromPace: 350, toPace: 350, change: 0, reason: "further" }),
    ],
    weekMinutes: [120, 135, 140, 110, 135, 150].map((minutes, index) => ({ week: index + 1, minutes, done: 3 })),
    areas: [],
    tip: { kind: "moreTime", workout: "Long run", value: 5 },
  }));

  await page.goto("/train");
  const line = page.locator('[data-up-next] [data-review-due="1"]');
  await expect(line).toContainText("Weeks 1–6 done · it worked");
  await expect(line).toContainText("See how the 6 weeks went");
  await line.click();

  const review = page.getByRole("dialog", { name: "Weeks 1–6 review" });
  await expect(review.locator("[data-review-sub]")).toHaveText("Running · 2 Nov – 13 Dec");
  await expect(review.locator("[data-review-verdict]")).toHaveText("It worked");
  await expect(review.locator("[data-review-reason]")).toHaveText("All 3 moved on: Easy run got 4% faster, Intervals got 5% faster and Long run went 3.2 km further.");
  await expect(review.locator('[data-review-stat="minutes"]')).toContainText("131 min");
  await expect(review.locator('[data-review-stat="felt"]')).toContainText("Easier");
  await expect(review.locator('[data-review-workout="Easy run"]')).toContainText("6:12 → 5:58 /km");
  await expect(review.locator('[data-review-workout="Long run"]')).toContainText("8.0 → 11.2 km");
  await expect(review.locator("[data-review-week]")).toHaveCount(6);
  await expect(review.locator("[data-review-body]").first()).toContainText("Weight");
  await expect(review.locator("[data-review-lift]")).toHaveCount(0);
  await expect(review.locator("[data-review-next]")).toHaveText(/^Weeks 7–12 carry on with the same days and workouts\. The next review comes after Sun,? 24 Jan\.$/);
  await expect(review.locator('[data-review-tip="moreTime"]')).toContainText("Long run");
  await expect(review.locator("[data-review-edit]")).toBeVisible();

  const ask = review.locator("[data-review-ask]");
  await expect(ask).toContainText("How were these 6 weeks?");
  const before = await ask.boundingBox();
  await ask.getByRole("radio", { name: "About right" }).click();
  await expect(ask).toContainText("Kept with these weeks. Change it any time here.");
  expect((await ask.boundingBox())?.height).toBe(before?.height);

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const axe = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 140)).join(" ;; ")}`)).toEqual([]);

  // Opened: Up next's line goes.
  await review.getByRole("button", { name: "Close" }).click();
  await expect(line).toHaveCount(0);
});

test("a Mobility plan's 6 weeks: sessions done, the areas stretched, and no body and food", async ({ page }) => {
  await page.goto("/");
  await setup(page, "mobility", (planId, workouts) => ({
    ...base(planId), name: "Morning mobility", kind: "mobility", log: "sets", verdict: "kept", done: 27, planned: 30, skipped: 0, minutes: 68, planMinutes: 75,
    effortFrom: 1, effortTo: 1, judged: 0, up: 0,
    workouts: workouts.slice(0, 5).map((item, index) => run(item.id, `Flow ${index + 1}`, {
      done: 5, planned: 6, effortFrom: 1, effortTo: 1, exerciseId: null, fromMetres: null, fromPace: null, toMetres: null, toPace: null, change: null, tone: "few", reason: null,
    })),
    weekMinutes: [5, 5, 4, 5, 4, 4].map((done, index) => ({ week: index + 1, minutes: done * 15, done })),
    areas: [{ muscle: "hamstrings", sessions: 24 }, { muscle: "shoulders", sessions: 6 }],
    tip: { kind: "rareArea", muscle: "shoulders", count: 6, value: 27, workout: "Flow 1" },
  }));

  await page.goto("/train");
  const line = page.locator('[data-up-next] [data-review-due="1"]');
  await expect(line).toContainText("Weeks 1–6 done · kept it up");
  await line.click();

  const review = page.getByRole("dialog", { name: "Weeks 1–6 review" });
  await expect(review.locator("[data-review-verdict]")).toHaveText("Kept it up");
  await expect(review.locator("[data-review-reason]")).toHaveText("27 of 30 sessions done, most weeks all 5.");
  await expect(review.locator('[data-review-stat="done"]')).toContainText("sessions done");
  await expect(review.locator('[data-review-area="hamstrings"]')).toContainText("24 of 27");
  await expect(review.locator('[data-review-area="shoulders"]')).toContainText("6 of 27");
  await expect(review.locator("[data-review-workout]")).toHaveCount(0);
  await expect(review.locator("[data-review-body]")).toHaveCount(0);
  await expect(review.locator("[data-review-next]")).toHaveText(/^Weeks 7–12 carry on with the same days\. The next review comes after Sun,? 24 Jan\.$/);
  await expect(review.locator('[data-review-tip="rareArea"]')).toContainText("A hold for shoulders in Flow 1 would even it out.");

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const axe = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 140)).join(" ;; ")}`)).toEqual([]);
});
