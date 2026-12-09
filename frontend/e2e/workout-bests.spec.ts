import { expect, test, type Page } from "@playwright/test";
import { pick, setRow } from "./dial";
import { closeMenu, dragMode, exerciseMenu } from "./timeline";

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });
// The drags and the menus of drag mode (README *Ghosts*): taps are the default.
test.beforeEach(({ page }) => dragMode(page));

async function setup(page: Page) {
  const oid = `e2e-bests-${Date.now()}-${test.info().project.name}`;
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const format = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
    const day = 86_400_000;
    return { zone, today: format(new Date()), days: [format(new Date(Date.now() - 4 * day)), format(new Date(Date.now() - 2 * day))] };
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

const set = (exerciseId: string, kg: number, reps: number, rir: number) => ({ exerciseId, block: 0, type: "working", kg, reps, rir, doneAt: new Date().toISOString() });

test("beating an exercise's best estimated max says so on the card and in the summary", async ({ page }) => {
  await page.goto("/");
  const { oid, zone, days } = await setup(page);
  const weekday = await page.evaluate(() => (new Date().getDay() + 6) % 7);
  const made = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: [0, 1, 2, 3].map((n) => (weekday + n) % 7).sort((a, b) => a - b), minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], timeZone: "UTC" },
  });
  expect(made.status(), await made.text()).toBe(201);

  // The best so far: 60 × 10 at 2 in reserve, an estimated max of 84 kg.
  const bench = "barbell-bench-press-medium-grip";
  const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
    headers: headers(oid),
    data: { date: days[1], timeZone: zone, kind: "strength", status: "done", sets: [set(bench, 60, 10, 2), set(bench, 50, 12, 4)] },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();

  await page.goto("/train");
  await page.locator("[data-up-next]").getByRole("button", { name: "Start Upper A" }).click();
  const workout = page.getByRole("dialog", { name: "Upper A" });
  const row = (index: number) => setRow(workout, bench, index);
  await expect((await exerciseMenu(page, bench)).locator("[data-load-suggestion]")).toBeVisible();
  await closeMenu(page);
  await pick(page, row(0).getByLabel("Set 1, kg"), 60);
  await pick(page, row(0).getByLabel("Set 1, Reps"), 10);
  await pick(page, row(0).getByLabel("Set 1, RIR"), 2);
  await row(0).getByRole("button", { name: "Set 1 done" }).click();
  // Equal isn't a record.
  await expect(workout.locator("[data-best-mark]")).toHaveCount(0);

  await pick(page, row(1).getByLabel("Set 2, kg"), 70);
  await pick(page, row(1).getByLabel("Set 2, Reps"), 8);
  await pick(page, row(1).getByLabel("Set 2, RIR"), 2);
  await row(1).getByRole("button", { name: "Set 2 done" }).click();
  // A trophy on the exercise's heading, and the best in its menu.
  await expect(workout.locator(`[data-workout-exercise="${bench}"] [data-best-mark]`)).toBeVisible();
  await expect((await exerciseMenu(page, bench)).locator("[data-new-best]")).toHaveText("New best: est. max 93.5 kg");
  await closeMenu(page);

  await workout.getByRole("button", { name: /^End now/ }).click();
  await workout.getByRole("alertdialog").getByRole("button", { name: "End workout" }).click();
  const summary = page.getByRole("dialog", { name: "Workout done" });
  // Workout done announces the record, and the exercise's row carries its trophy.
  const card = summary.locator("[data-record-card]");
  await expect(card).toContainText("New est. max · Barbell Bench Press");
  await expect(card).toContainText("93.5 kg");
  await expect(card).toContainText("up 9.5 kg");
  await expect(summary.locator(`[data-done-exercise="${bench}"] [data-done-record]`)).toContainText("Est. max");

  const previous = await (await page.request.get(`/api/workouts/previous?exercise=${bench}`, { headers: headers(oid) })).json();
  expect(previous.exercises[bench].best).toMatchObject({ kg: 70, reps: 8, rir: 2, estimatedMax: 93.33 });
});
