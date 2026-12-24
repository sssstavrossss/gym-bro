import { expect, test, type Page } from "./base";
import { editPlan, openPlanView } from "./planView";

// A lighter week early (docs/training.md, Rules → A lighter week early), and the lighter week as a setting.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function setup(page: Page): Promise<string> {
  const oid = `e2e-plan-lighter-${Date.now()}-${test.info().project.name}`;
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
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  return oid;
}

test("Up next offers a lighter week early when two lifts dropped, Go lighter takes it and Undo gives it back", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  const made = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: [0, 1, 3, 4], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], timeZone: "UTC" },
  });
  expect(made.status(), await made.text()).toBe(201);
  const plan = (await made.json()) as { workouts: { id: string; name: string; exercises: { exerciseId: string }[] }[] };
  // Two of the plan's lifts, each lower on three days running: 100 × 8, × 7, × 6.
  const lifts = [...new Set(plan.workouts.flatMap((workout) => workout.exercises.map((exercise) => exercise.exerciseId)))].slice(0, 2);
  for (const [at, reps] of [8, 7, 6].entries()) {
    const sets = lifts.map((exerciseId) => ({ exerciseId, block: 0, type: "working", kg: 100, reps, rir: 2, doneAt: new Date().toISOString() }));
    const done = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid), data: { date: day(-20 + at * 3), timeZone: "UTC", status: "done", sets },
    });
    expect(done.ok(), await done.text()).toBeTruthy();
  }
  // Two weeks of the plan behind it, so week 3 is next.
  for (let position = 0; position < 8; position++) {
    const workout = plan.workouts[position % plan.workouts.length];
    const skipped = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid),
      data: { date: day(-10), timeZone: "UTC", name: workout.name, status: "skipped", planWorkoutId: workout.id, sequencePosition: position },
    });
    expect(skipped.ok(), await skipped.text()).toBeTruthy();
  }
  await page.goto("/train");

  const next = page.locator("[data-up-next]");
  await expect(next).toContainText("Week 3 of 6 · 2 reps in reserve");
  await expect(next.locator("[data-lighter-offer]")).toHaveText(/ and .+ dropped two sessions running$/);

  await next.locator("[data-go-lighter]").click();
  await expect(next).toContainText("Week 3 of 6 · lighter week, early");
  await expect(next.locator("[data-lighter-after]")).toHaveText("After it, a new block starts at week 1");
  await expect(next.locator("[data-lighter-offer]")).toHaveCount(0);
  const taken = (await (await page.request.get("/api/plan", { headers: headers(oid) })).json()) as { plan: { lighterPlaces: number[] } };
  expect(taken.plan.lighterPlaces).toEqual([8]);

  await next.getByRole("button", { name: "Undo the lighter week" }).click();
  await expect(next).toContainText("Week 3 of 6 · 2 reps in reserve");
  await expect(next.locator("[data-lighter-offer]")).toBeVisible();

  // Taken again and a workout of it skipped: it has begun, so there's no Undo, and the week runs on.
  await next.locator("[data-go-lighter]").click();
  await expect(next).toContainText("lighter week, early");
  await next.getByRole("button", { name: /^Skip / }).click();
  await expect(next).toContainText("Week 3 of 6 · lighter week, early");
  await expect(next.locator("[data-undo-lighter]")).toHaveCount(0);
  await expect(next.locator("[data-lighter-after]")).toBeVisible();

  // The plan's history says where it was.
  const view = await openPlanView(page);
  await view.getByRole("radio", { name: "History" }).click();
  await expect(view.locator("[data-plan-history-row]").filter({ hasText: "Lighter week, taken early" })).toContainText("In block 1, week 3: a new block after it");
});

test("Edit plan turns the lighter week off and on, keeping the workouts", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  const made = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: [0, 2, 4], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], timeZone: "UTC" },
  });
  expect(made.status(), await made.text()).toBe(201);
  await page.goto("/train");

  await editPlan(page);
  const sheet = page.getByRole("dialog", { name: "Edit plan" });
  const lighter = sheet.getByRole("switch", { name: /Lighter week/ });
  await expect(lighter).toHaveAttribute("aria-checked", "true");
  await expect(lighter).toContainText("Every 6th week, or sooner if several lifts drop two sessions running.");
  await expect(sheet.locator("[data-plan-preview]")).toContainText("6-week blocks, lighter week on");
  await lighter.click();
  await expect(lighter).toHaveAttribute("aria-checked", "false");
  await expect(sheet.locator("[data-plan-preview]")).toContainText("6-week blocks, lighter week off");
  // Only a setting: hand edits would stay, so there's no note that they go.
  await expect(sheet.locator("[data-plan-edits-note]")).toHaveCount(0);
  await sheet.locator("[data-plan-save]").click();
  await expect(sheet).toBeHidden();

  const saved = (await (await page.request.get("/api/plan", { headers: headers(oid) })).json()) as { plan: { lighterWeek: boolean; workouts: { id: string }[] } };
  expect(saved.plan.lighterWeek).toBe(false);
  expect(saved.plan.workouts.map((workout) => workout.id)).toEqual(((await made.json()) as { workouts: { id: string }[] }).workouts.map((workout) => workout.id));
});
