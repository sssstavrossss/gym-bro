import { expect, test, type Page } from "./base";
import { beforeKeys, expectAccessible, tapKeys } from "./dial";
import { openPlanView, editPlan } from "./planView";

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

async function setup(page: Page): Promise<string> {
  const oid = `e2e-plan-edit-${Date.now()}-${test.info().project.name}`;
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return { zone, today };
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
  return oid;
}

/** Upper / Lower on four days, the first of them today. */
async function makePlan(page: Page, oid: string) {
  const weekday = await page.evaluate(() => (new Date().getDay() + 6) % 7);
  const weekdays = [0, 1, 2, 3].map((n) => (weekday + n) % 7).sort((a, b) => a - b);
  const made = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays, minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], timeZone: "UTC" },
  });
  expect(made.status(), await made.text()).toBe(201);
}

test("Edit a plan workout: steppers, move, swap, add and remove, then save; it starts that way", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  await makePlan(page, oid);
  await page.goto("/train");

  // The plan's workouts are in its own sheet, from Your plans.
  await openPlanView(page);
  await page.getByRole("button", { name: "Edit Upper A" }).click();
  const sheet = page.getByRole("dialog", { name: "Edit Upper A" });
  const save = sheet.locator("[data-plan-workout-save]");
  await expect(sheet.locator("[data-plan-workout-summary]")).toHaveText("5 exercises · 15 sets · ~60 min");
  await expect(save).toBeDisabled();

  // Open the bench press: one more set, a lower rep range, then move it down.
  const bench = sheet.locator('[data-plan-exercise="barbell-bench-press-medium-grip"]');
  await expect(bench.locator("[data-plan-exercise-line]")).toHaveText("3 × 6–10 · Rest 3:00");
  await bench.getByRole("button", { name: /Barbell Bench Press/ }).first().click();
  await bench.getByRole("button", { name: "One set more" }).click();
  await expect(bench.locator('[data-number="sets"]')).toHaveText("4");
  await bench.getByRole("button", { name: "Fewer reps at most" }).click();
  await bench.getByRole("button", { name: "Fewer reps at least" }).click();
  await expect(bench.locator("[data-plan-exercise-line]")).toHaveText("4 × 5–9 · Rest 3:00");
  await expect(save).toBeEnabled();
  await bench.getByRole("button", { name: "Move Barbell Bench Press - Medium Grip down" }).click();
  await expect(sheet.locator("[data-plan-exercise]").nth(1)).toHaveAttribute("data-plan-exercise", "barbell-bench-press-medium-grip");

  // Swap it for a dumbbell press: it keeps its sets, range and rest.
  await bench.locator("[data-plan-swap]").click();
  const swap = page.getByRole("dialog", { name: "Swap Barbell Bench Press - Medium Grip" });
  await swap.locator('[data-swap-group="movement"]').getByRole("button", { name: "Swap to Dumbbell Bench Press" }).click();
  await expect(page.getByText("Swapped Barbell Bench Press - Medium Grip for Dumbbell Bench Press")).toBeVisible();
  const press = sheet.locator('[data-plan-exercise="dumbbell-bench-press"]');
  await expect(press.locator("[data-plan-exercise-line]")).toHaveText("4 × 5–9 · Rest 3:00");

  // Add a plank (a hold), and remove the lateral raise.
  await sheet.getByRole("button", { name: "Exercise", exact: true }).click();
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  await adding.getByLabel("Search exercises").fill("plank");
  await adding.getByRole("button", { name: "Add Plank", exact: true }).click();
  const plank = sheet.locator('[data-plan-exercise="plank"]');
  await expect(plank.locator("[data-plan-exercise-line]")).toHaveText("3 × 45 s · Rest 1:00");
  await plank.getByRole("button", { name: "15 seconds more hold" }).click();
  await expect(plank.locator('[data-number="hold"]')).toHaveText("1:00");
  const raise = sheet.locator('[data-plan-exercise="side-lateral-raise"]');
  await raise.getByRole("button", { name: /Side Lateral Raise/ }).first().click();
  await raise.getByRole("button", { name: "Remove Side Lateral Raise" }).click();
  await expect(raise).toHaveCount(0);

  await save.click();
  await expect(page.getByText("Saved Upper A")).toBeVisible();
  await expect(sheet).toBeHidden();
  // Saving goes back to the plan's sheet.
  const row = (await openPlanView(page)).locator('[data-plan-workout="Upper A"]');
  await expect(row.locator("[data-plan-edited]")).toHaveText("Edited by you");
  await expect(row).toContainText("Dumbbell Bench Press");

  const saved = (await (await page.request.get("/api/plan", { headers: headers(oid) })).json()).plan.workouts[0];
  expect(saved.edited).toBe(true);
  expect(saved.exercises.map((item: { exerciseId: string }) => item.exerciseId)).toEqual([
    "bent-over-barbell-row", "dumbbell-bench-press", "standing-military-press", "wide-grip-lat-pulldown", "plank",
  ]);
  expect(saved.exercises[1]).toMatchObject({ sets: 4, repMin: 5, repMax: 9, restSeconds: 180 });
  expect(saved.exercises[4]).toMatchObject({ sets: 3, seconds: 60, repMin: null });

  // Starting it uses the edit.
  await page.getByRole("dialog", { name: "Upper / Lower" }).getByRole("button", { name: "Close" }).click();
  await page.locator("[data-up-next]").getByRole("button", { name: "Start Upper A" }).click();
  const workout = page.getByRole("dialog", { name: "Upper A" });
  await expect(workout.locator('[data-workout-exercise="plank"]')).toHaveCount(1);
  await expect(workout.locator('[data-workout-exercise="side-lateral-raise"]')).toHaveCount(0);
  await workout.getByRole("button", { name: "Hide the workout" }).click();

  // Remaking the plan from its answers says the edit goes.
  await editPlan(page);
  await expect(page.locator("[data-plan-edits-note]")).toContainText("Your changes to Upper A won't be kept.");
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true });

  async function openBench(page: Page) {
    await page.goto("/train");
    await openPlanView(page);
    await page.getByRole("button", { name: "Edit Upper A" }).click();
    const sheet = page.getByRole("dialog", { name: "Edit Upper A" });
    const bench = sheet.locator('[data-plan-exercise="barbell-bench-press-medium-grip"]');
    await bench.getByRole("button", { name: /Barbell Bench Press/ }).first().click();
    return { sheet, bench };
  }

  test("A tap on a plan workout's number types it on the keys, and − and + stay", async ({ page }) => {
    await page.goto("/");
    const oid = await setup(page);
    await makePlan(page, oid);
    const { sheet, bench } = await openBench(page);
    const save = sheet.locator("[data-plan-workout-save]");
    const keys = sheet.locator("[data-plan-keys]");
    const cell = (key: string) => keys.locator(`[data-cell-num="${key}"]`);
    const next = keys.locator('[data-key="next"]');
    const number = (key: string) => bench.locator(`[data-number="${key}"]`);
    const line = bench.locator("[data-plan-exercise-line]");
    await expect(line).toHaveText("3 × 6–10 · Rest 3:00");

    // The keys take Save's place, with the exercise's four numbers over them.
    await number("sets").click();
    await expect(keys.locator("[data-cell-num]")).toHaveText(["Sets 3", "Reps 6", "to 10", "Rest 3:00"]);
    await expectAccessible(page, '[role="dialog"]');
    await expect(save).toHaveCount(0);
    await tapKeys(keys, "4");
    await expect(number("sets")).toHaveText("4");

    // One end of the range pushes the other along, but only by the number typed, not by a digit on the way to it.
    await next.click();
    await tapKeys(keys, "1");
    await expect(number("high")).toHaveText("10");
    await tapKeys(keys, "2");
    await expect(line).toHaveText("4 × 12 · Rest 3:00");
    await next.click();
    await tapKeys(keys, "15");
    await expect(line).toHaveText("4 × 12–15 · Rest 3:00");
    await next.click();
    await expect(cell("rest")).toBeFocused();
    await tapKeys(keys, "230");
    await expect(line).toHaveText("4 × 12–15 · Rest 2:30");

    // − and + work with the keys up, on any row, and the keys stay where they are.
    await bench.getByRole("button", { name: "One set more" }).click();
    await expect(cell("sets")).toHaveText("Sets 5");
    await expect(cell("rest")).toHaveAttribute("aria-pressed", "true");
    await next.click();
    await expect(keys).toHaveCount(0);
    await expect(number("rest")).toBeFocused();
    await bench.getByRole("button", { name: "15 seconds less rest" }).click();
    await expect(line).toHaveText("5 × 12–15 · Rest 2:15");

    // Back puts the keys away first, and another exercise takes them with it.
    await number("low").click();
    await page.goBack();
    await expect(keys).toHaveCount(0);
    await expect(sheet).toBeVisible();
    await number("low").click();
    await sheet.locator('[data-plan-exercise="side-lateral-raise"] .phead').click();
    await expect(keys).toHaveCount(0);

    await save.click();
    await expect(page.getByText("Saved Upper A")).toBeVisible();
    const saved = (await (await page.request.get("/api/plan", { headers: headers(oid) })).json()).plan.workouts[0];
    expect(saved.exercises.find((item: { exerciseId: string }) => item.exerciseId === "barbell-bench-press-medium-grip"))
      .toMatchObject({ sets: 5, repMin: 12, repMax: 15, restSeconds: 135 });
  });

  test("Moving a circuit exercise with a number half typed gives what moving it without the keys does", async ({ page }) => {
    await page.goto("/");
    const oid = await setup(page);
    const made = await page.request.put("/api/plan", {
      headers: headers(oid),
      data: { goal: "fitness", weekdays: [0, 2, 4], minutes: 45, experience: "some", equipment: ["kettlebells"], goEasy: [], timeZone: "UTC" },
    });
    expect(made.status(), await made.text()).toBe(201);

    const move = async (typed: boolean) => {
      await page.goto("/train");
      await openPlanView(page);
      await page.getByRole("button", { name: "Edit Full body A" }).click();
      const sheet = page.getByRole("dialog", { name: "Edit Full body A" });
      const swing = sheet.locator('[data-plan-exercise="kettlebell-swing"]');
      await swing.locator(".phead").click();
      if (typed) {
        await swing.locator("button[data-number]").first().click();
        await tapKeys(sheet.locator("[data-plan-keys]"), ["⌫"]);
      }
      await swing.getByRole("button", { name: /^Move .* up$/ }).click();
      await expect(sheet.locator("[data-plan-keys]")).toHaveCount(0);
      return sheet.locator("[data-plan-exercise]").evaluateAll((rows) =>
        rows.map((row) => `${row.getAttribute("data-plan-exercise")}: ${row.querySelector("[data-plan-exercise-line]")?.textContent}`));
    };
    const plain = await move(false);
    expect(plain.some((row) => row.startsWith("kettlebell-swing"))).toBe(true);
    expect(await move(true)).toEqual(plain);
  });

  test("Before the keys a plan workout's numbers had − and + alone", async ({ page }) => {
    await page.goto("/");
    const oid = await setup(page);
    await makePlan(page, oid);
    await beforeKeys(page);
    const { sheet, bench } = await openBench(page);
    await expect(bench.locator('button[data-number]')).toHaveCount(0);
    await bench.getByRole("button", { name: "One set more" }).click();
    await expect(bench.locator('[data-number="sets"]')).toHaveText("4");
    await expect(sheet.locator("[data-plan-workout-save]")).toBeEnabled();
  });
});
