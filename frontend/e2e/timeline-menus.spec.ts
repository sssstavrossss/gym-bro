import { expect, test, type Page } from "@playwright/test";
import { addToWorkout, closeMenu, dragMode, exerciseMenu, fromExerciseMenu, menu } from "./timeline";

// The timeline's menus (drag mode and a past workout) keep the rules the ghosts keep (#430), and their Undo takes back
// only the change, in the workout it was made in (#431, #434).

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });
test.beforeEach(({ page }) => dragMode(page));

async function setup(page: Page): Promise<{ oid: string; zone: string; today: string }> {
  const oid = `e2e-menus-${Date.now()}-${test.info().project.name}`;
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
  return { oid, ...when };
}

const bench = "barbell-bench-press-medium-grip";
const row = "bent-over-barbell-row";
const squat = "barbell-squat";

/** An empty workout with these exercises added, by their names in Add exercise. */
async function workoutWith(page: Page, names: string[]) {
  await page.goto("/");
  const user = await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  for (const name of names) {
    await addToWorkout(page, "add-exercise");
    await adding.getByLabel("Search exercises").fill(name.toLowerCase());
    await adding.getByRole("button", { name: `Add ${name}`, exact: true }).click();
    await expect(adding).toHaveCount(0);
  }
  return { user, workout: page.getByRole("dialog", { name: "Workout" }) };
}

test("Delete takes a set's drop set with it, and its Undo keeps a set ticked since", async ({ page }) => {
  const { workout } = await workoutWith(page, ["Barbell Bench Press - Medium Grip"]);
  const sets = workout.locator(`[data-set][data-exercise="${bench}"]`);
  await expect(sets).toHaveCount(3);
  // Four sets, the second a drop set: Set 1, Drop set, Set 2, Set 3.
  await sets.nth(2).click({ button: "right" });
  await menu(page).locator('[data-menu-item="duplicate"]').click();
  await expect(sets).toHaveCount(4);
  await sets.nth(1).click({ button: "right" });
  await menu(page).locator('[data-menu-item="drop"]').click();
  await expect(sets.nth(1).getByLabel("Drop set, kg")).toBeVisible();

  await sets.nth(0).click({ button: "right" });
  await menu(page).locator('[data-menu-item="delete"]').click();
  await expect(sets).toHaveCount(2);
  await expect(workout.getByLabel("Drop set, kg")).toHaveCount(0);
  const undo = page.locator(".toast.front").filter({ hasText: "Set 1 and its drop set deleted" }).getByRole("button", { name: "Undo" });
  await expect(undo).toBeVisible();
  // Done while the toast is up: the Undo keeps it.
  await workout.getByRole("button", { name: "Set 1 done" }).click();
  await expect(sets.nth(0)).toHaveAttribute("data-done", "");

  await undo.click();
  await expect(sets).toHaveCount(4);
  await expect(sets.nth(1).getByLabel("Drop set, kg")).toBeVisible();
  // Sets have no id: the tick stays on one of the sets with its numbers (all three are alike here).
  await expect(workout.locator(`[data-set][data-exercise="${bench}"][data-done]`)).toHaveCount(1);
});

test("Split from the middle of a circuit takes that one out after it and keeps the other two joined", async ({ page }) => {
  const { workout } = await workoutWith(page, ["Barbell Bench Press - Medium Grip", "Bent Over Barbell Row", "Barbell Squat"]);
  await fromExerciseMenu(page, row, "superset");
  await fromExerciseMenu(page, squat, "superset");
  await expect(workout.getByRole("group", { name: "Circuit: Barbell Bench Press - Medium Grip, Bent Over Barbell Row, Barbell Squat" })).toBeVisible();

  await expect((await exerciseMenu(page, row)).locator('[data-menu-item="superset"]')).toHaveAccessibleName("Split from Barbell Bench Press - Medium Grip");
  await menu(page).locator('[data-menu-item="superset"]').click();
  await expect(workout.getByRole("group", { name: "Superset: Barbell Bench Press - Medium Grip, Barbell Squat" })).toBeVisible();
  const order = await workout.locator("[data-workout-exercise]").evaluateAll((rows) => rows.map((each) => each.getAttribute("data-workout-exercise")));
  expect(order).toEqual([bench, squat, row]);
});

test("the second exercise of a block on a clock has no warm-up, drop or rest in its menus", async ({ page }) => {
  const { workout } = await workoutWith(page, ["Barbell Bench Press - Medium Grip", "Bent Over Barbell Row"]);
  await fromExerciseMenu(page, row, "superset");
  await workout.getByRole("group", { name: "Superset: Barbell Bench Press - Medium Grip, Bent Over Barbell Row" }).getByRole("button", { name: "Format: Rounds. Change" }).click();
  await workout.getByRole("radiogroup", { name: "Format" }).getByRole("radio", { name: "EMOM", exact: true }).click();
  const block = workout.getByRole("group", { name: "EMOM: Barbell Bench Press - Medium Grip, Bent Over Barbell Row" });
  await block.locator("[data-format-panel]").getByRole("button", { name: "Done", exact: true }).click();

  // What the menu offers, read once it's up: the list can change after (the tools card's acts give way to the tools).
  const offered = () => menu(page).locator("[data-menu-item]").evaluateAll((items) => items.map((each) => each.getAttribute("data-menu-item")));
  await workout.locator(`[data-set][data-exercise="${row}"]`).first().click({ button: "right" });
  await expect(menu(page).locator('[data-menu-item="duplicate"]')).toBeVisible();
  const setItems = await offered();
  expect(setItems).not.toContain("warmup");
  expect(setItems).not.toContain("drop");
  await closeMenu(page);
  await expect((await exerciseMenu(page, row)).locator('[data-menu-item="swap"]')).toBeVisible();
  expect(await offered()).not.toContain("rest");
});

test("Undo of a set deleted in a past workout, tapped after it closed, leaves the live workout alone", async ({ page }) => {
  // The live workout's exercise and the past one's are both the first of their workout, so they share a key.
  const { user, workout } = await workoutWith(page, ["Barbell Squat"]);
  const live = workout.locator(`[data-set][data-exercise="${squat}"]`);
  await expect(live).toHaveCount(3);
  await workout.getByRole("button", { name: "Hide the workout" }).click();

  const yesterday = new Date(Date.parse(`${user.today}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const id = crypto.randomUUID();
  const done = (kg: number) => ({ exerciseId: bench, block: 0, type: "working", kg, reps: 5, doneAt: `${yesterday}T17:00:00Z` });
  const put = await page.request.put(`/api/workouts/${id}`, {
    headers: headers(user.oid),
    data: { date: yesterday, timeZone: user.zone, sets: [done(80), done(80)] },
  });
  expect(put.status(), await put.text()).toBe(201);

  await page.goto("/train");
  await page.locator(`[data-workout-history] [data-workout-row="${id}"]`).click();
  await page.locator("[data-done-edit]").click();
  const past = page.getByRole("dialog", { name: "Edit workout" });
  const pastSets = past.locator(`[data-set][data-exercise="${bench}"]`);
  await expect(pastSets).toHaveCount(2);
  await pastSets.nth(0).click({ button: "right" });
  await menu(page).locator('[data-menu-item="delete"]').click();
  await expect(pastSets).toHaveCount(1);
  await past.getByRole("button", { name: "Close" }).click();
  await expect(past).toHaveCount(0);

  await page.locator(".toast").filter({ hasText: "Set 1 deleted" }).getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".toast").filter({ hasText: "Not undone: the workout has changed since." })).toBeVisible();
  // Not started yet, so Train's card says Open.
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(live).toHaveCount(3);
});
