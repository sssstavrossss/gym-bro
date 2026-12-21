import { expect, test, type Page } from "@playwright/test";
import { pick, setRow } from "./dial";
import { addToWorkout, dragMode, exerciseMenu, fromExerciseMenu, menu, savedSets } from "./timeline";

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });
// The drags and the menus of drag mode (README *Ghosts*): taps are the default.
test.beforeEach(({ page }) => dragMode(page));

async function setup(page: Page): Promise<string> {
  const oid = `e2e-swap-${Date.now()}-${test.info().project.name}`;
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

test("Swap an exercise: similar ones first, ticked sets stay, the rest move", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  // Quick start opens the workout on its timeline; + Exercise opens Add exercise.
  await addToWorkout(page, "add-exercise");
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  await adding.getByLabel("Search exercises").fill("barbell squat");
  await adding.getByRole("button", { name: "Add Barbell Squat", exact: true }).click();

  const workout = page.getByRole("dialog", { name: "Workout" });
  await pick(page, workout.getByLabel("Set 1, kg"), 100);
  await pick(page, workout.getByLabel("Set 1, Reps"), 5);
  await workout.getByRole("button", { name: "Set 1 done" }).click();
  await fromExerciseMenu(page, "barbell-squat", "swap");

  const swap = page.getByRole("dialog", { name: "Swap Barbell Squat" });
  const movement = swap.locator('[data-swap-group="movement"]');
  await expect(movement.getByRole("heading", { name: "Same movement" })).toBeVisible();
  await expect(movement.getByRole("button").first()).toHaveAccessibleName("Swap to Hack Squat");
  await expect(swap.locator('[data-swap-group="muscle"]').getByRole("heading", { name: "Same muscle" })).toBeVisible();
  await expect(swap.getByRole("heading", { name: "All exercises" })).toBeVisible();
  await movement.getByRole("button", { name: "Swap to Leg Press" }).click();

  await expect(page.getByText("Swapped Barbell Squat for Leg Press")).toBeVisible();
  // The two sets left move to the leg press, which opens on the timeline, empty.
  const pressSets = workout.locator('[data-set][data-exercise="leg-press"]');
  await expect(workout.locator('[data-workout-exercise="leg-press"][data-open]')).toBeVisible();
  await expect(pressSets).toHaveCount(2);
  await expect(setRow(workout, "leg-press", 0).getByLabel("Set 1, kg")).toHaveText(/^—\s?kg$/);

  // Going back from the swap screen changes nothing.
  await fromExerciseMenu(page, "leg-press", "swap");
  await page.getByRole("dialog", { name: "Swap Leg Press" }).getByRole("button", { name: "Back to the workout" }).click();
  await expect(pressSets).toHaveCount(2);

  // The ticked set stays with the squat.
  await expect(workout.locator('[data-workout-exercise="barbell-squat"]')).toContainText("100 kg × 5");
  await expect(workout.locator('[data-workout-exercise="leg-press"]')).toContainText("2 sets");
});

test("Swap leaves no drop set with nothing to drop from: one whose set stays behind moves as a working set (#452)", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await addToWorkout(page, "add-exercise");
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  await adding.getByLabel("Search exercises").fill("barbell squat");
  await adding.getByRole("button", { name: "Add Barbell Squat", exact: true }).click();
  const workout = page.getByRole("dialog", { name: "Workout" });
  await expect(workout.locator('[data-set][data-exercise="barbell-squat"]').first()).toBeVisible();
  // The squat: set 1, its drop set, set 2.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((each) => each.startsWith("gymbro-workout:"))!;
    const draft = JSON.parse(localStorage.getItem(key)!);
    const set = (type: string, kg: number | null, reps: number | null) => ({ type, kg, reps, rir: null, seconds: null, metres: null, doneAt: null });
    draft.exercises[0].sets = [set("working", 100, 5), set("drop", null, null), set("working", null, null)];
    localStorage.setItem(key, JSON.stringify(draft));
  });
  await page.reload();
  await page.getByRole("button", { name: /^(Open|Resume)$/ }).first().click();
  await expect(workout.locator('[data-set][data-exercise="barbell-squat"]')).toHaveCount(3);

  // Set 1 ticked stays with the squat; its drop set moves to the leg press, first, so as a working set.
  await workout.getByRole("button", { name: "Set 1 done" }).click();
  await fromExerciseMenu(page, "barbell-squat", "swap");
  await page.getByRole("dialog", { name: "Swap Barbell Squat" }).locator('[data-swap-group="movement"]').getByRole("button", { name: "Swap to Leg Press" }).click();
  await expect(page.getByText("Swapped Barbell Squat for Leg Press")).toBeVisible();
  await expect.poll(() => savedSets(page)).toEqual(["w", "w w"]);
});

test("Back from the swap screen, the timeline is where it was left", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  for (const name of ["Barbell Squat", "Leg Press", "Hack Squat", "Dumbbell Bench Press"]) {
    await addToWorkout(page, "add-exercise");
    await adding.getByLabel("Search exercises").fill(name.toLowerCase());
    await adding.getByRole("button", { name: `Add ${name}`, exact: true }).click();
    await expect(adding).toHaveCount(0);
  }
  const workout = page.getByRole("dialog", { name: "Workout" });
  // Every exercise open, so the timeline is long enough to scroll.
  for (const id of ["barbell-squat", "leg-press", "hack-squat"]) {
    const head = workout.locator(`[data-workout-exercise="${id}"]:not([data-open]) .exbtn`);
    if (await head.count()) await head.click();
  }
  // The sheet's own scroller, whatever the screen (the dialog's name changes with it).
  const body = page.locator(".wsheet .sheet-body");
  const scrolled = await body.evaluate((el) => {
    el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) * 0.6);
    return el.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(80);
  // An exercise whose photo is on screen at that place.
  const seen = await body.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const photo = [...el.querySelectorAll<HTMLElement>("[data-exercise-menu]")].find((each) => {
      const r = each.getBoundingClientRect();
      return r.top > box.top + 20 && r.bottom < box.bottom - 120;
    });
    return photo?.dataset.exerciseMenu ?? "";
  });
  expect(seen).not.toBe("");
  await exerciseMenu(page, seen);
  // Where the timeline is as Swap is tapped (opening the menu can bring the photo into view).
  const left = await body.evaluate((el) => el.scrollTop);
  expect(left).toBeGreaterThan(80);
  await menu(page).locator('[data-menu-item="swap"]').click();
  await expect(page.getByRole("dialog", { name: /^Swap / })).toBeVisible();
  await page.getByRole("button", { name: "Back to the workout" }).click();
  await expect(workout.locator("[data-timeline]")).toBeVisible();
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBe(left);
});
