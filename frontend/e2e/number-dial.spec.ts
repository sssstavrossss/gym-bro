import { expect, test, type Page } from "@playwright/test";
import { pick } from "./dial";
import { addToWorkout } from "./timeline";

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

async function setup(page: Page): Promise<string> {
  const oid = `e2e-number-dial-${Date.now()}-${test.info().project.name}`;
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

test("The number wheel: an exercise's rest is picked on the arc, by finger, step and keyboard, and the timer uses it", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  // Quick start opens the workout on its timeline; + Exercise opens Add exercise.
  await addToWorkout(page, "add-exercise");
  const add = page.getByRole("dialog", { name: "Add exercise" });
  await add.getByLabel("Search exercises").fill("barbell squat");
  await add.getByRole("button", { name: "Add Barbell Squat", exact: true }).click();
  const workout = page.getByRole("dialog", { name: "Workout" });
  // A heavy leg lift rests 3:00: each rest still to come says so, and changes on a tap.
  const restButton = workout.locator("[data-rest-setting]").first();
  await expect(restButton).toHaveText("3:00");

  // The wheel opens on the rest, with a heavy lift's steps (30 s ours) and a chip back to the usual rest.
  await restButton.click();
  const dial = page.getByRole("dialog", { name: "Rest · Barbell Squat" });
  const value = dial.locator("[data-dial-value]");
  await expect(value).toHaveText("3:00min");
  await expect(dial.locator("[data-dial-back]")).toHaveText("Usual 3:00");
  await expect(dial.locator("[data-dial-back]")).toHaveAttribute("aria-pressed", "true");
  await expect(dial.locator("[data-dial-step]")).toHaveText(["15 s", "30 s", "1 min"]);
  await expect(dial.locator('[data-dial-step="30"]')).toHaveAttribute("aria-pressed", "true");
  await expect(dial.locator("[data-dial-reset]")).toBeDisabled();
  await expect(dial.locator("[data-dial-track]")).toBeFocused();

  // A finger's scroll moves it whole steps: two to the left is 2:00.
  const track = dial.locator("[data-dial-track]");
  await track.evaluate((el) => el.scrollBy({ left: -80, behavior: "instant" }));
  await expect(value).toHaveText("2:00min");
  await expect(dial.locator("[data-dial-reset]")).toBeEnabled();
  // A key steps it; ↺ goes back to where it opened.
  await page.keyboard.press("ArrowRight");
  await expect(value).toHaveText("2:30min");
  await dial.locator("[data-dial-reset]").click();
  await expect(value).toHaveText("3:00min");

  // Another step keeps the value and moves by it; digits typed jump to a number (a clock reads from the right).
  await dial.locator('[data-dial-step="15"]').click();
  await expect(value).toHaveText("3:00min");
  await page.keyboard.press("ArrowLeft");
  await expect(value).toHaveText("2:45min");
  await page.keyboard.type("215");
  await expect(value).toHaveText("2:15min");
  await page.keyboard.press("Enter");
  await expect(dial).toHaveCount(0);
  await expect(restButton).toHaveText("2:15");

  // × cancels; the step picked is kept for next time.
  await restButton.click();
  await expect(dial.locator('[data-dial-step="15"]')).toHaveAttribute("aria-pressed", "true");
  await expect(track).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(value).toHaveText("2:30min");
  await dial.locator("[data-dial-cancel]").click();
  await expect(dial).toHaveCount(0);
  await expect(restButton).toHaveText("2:15");

  // The ✓ keeps it, and the rest after the next set runs that long.
  await restButton.click();
  await expect(track).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(value).toHaveText("2:30min");
  await dial.locator("[data-dial-keep]").click();
  await expect(restButton).toHaveText("2:30");
  await pick(page, workout.getByLabel("Set 1, kg"), 100);
  await pick(page, workout.getByLabel("Set 1, Reps"), 5);
  await workout.getByRole("button", { name: "Set 1 done" }).click();
  const timer = workout.locator("[data-rest] [role=timer]");
  await expect(timer).toHaveText(/^2:(2\d|30)$/);

  // The rest running changes on the wheel too, from its "of 2:30": this rest, and the squat's from now on.
  await workout.locator("[data-rest-length]").click();
  const running = page.getByRole("dialog", { name: "Rest · Barbell Squat" });
  await expect(running.locator("[data-dial-value]")).toHaveText("2:30min");
  await page.keyboard.type("400");
  await expect(running.locator("[data-dial-value]")).toHaveText("4:00min");
  await page.keyboard.press("Enter");
  await expect(timer).toHaveText(/^(4:00|3:5\d)$/);
  await expect(restButton).toHaveText("4:00");
  await expect(workout.locator("[data-rest-length]")).toHaveText("of 4:00");

  // It's the squat's rest from now on, on the account: a new workout starts with it.
  await expect.poll(async () => (await (await page.request.get("/api/profile", { headers: headers(oid) })).json()).profile.exerciseRests)
    .toEqual({ "barbell-squat": 240 });
  await workout.locator("[data-workout-discard]").click();
  await expect(workout).toHaveCount(0);
  await page.getByRole("button", { name: "Empty workout" }).click();
  await addToWorkout(page, "add-exercise");
  await add.getByLabel("Search exercises").fill("barbell squat");
  await add.getByRole("button", { name: "Add Barbell Squat", exact: true }).click();
  await expect(restButton).toHaveText("4:00");

  // The chip goes back to the usual rest; kept, the squat's own is forgotten.
  await restButton.click();
  await expect(dial.locator("[data-dial-back]")).toHaveAttribute("aria-pressed", "false");
  await dial.locator("[data-dial-back]").click();
  await expect(value).toHaveText("3:00min");
  await dial.locator("[data-dial-keep]").click();
  await expect(restButton).toHaveText("3:00");
  await expect.poll(async () => (await (await page.request.get("/api/profile", { headers: headers(oid) })).json()).profile.exerciseRests).toEqual({});
});

test("A past workout's set is one row on the wheel: ‹ › a swipe or Tab move along it, ✓ keeps them all, × none", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  // (The live workout picks its numbers on the set dock: see workout-set-dock.spec.ts.)
  await page.locator("[data-workout-history]").getByRole("button", { name: "Log past" }).click();
  const add = page.getByRole("dialog", { name: "Add exercise" });
  await add.getByLabel("Search exercises").fill("barbell bench press");
  await add.locator('[data-exercise="barbell-bench-press-medium-grip"]:visible').click();
  const workout = page.getByRole("dialog", { name: "Log a workout" });
  const kg = workout.getByLabel("Set 1, kg", { exact: true });
  const reps = workout.getByLabel("Set 1, Reps", { exact: true });
  const rir = workout.getByLabel("Set 1, RIR", { exact: true });

  // The wheel opens on kg, titled by the set; ‹ and › say what is either side, round from RIR back to kg.
  await kg.click();
  const dial = page.locator("[data-dial]");
  const value = dial.locator("[data-dial-value]");
  const track = dial.locator("[data-dial-track]");
  await expect(track).toBeFocused();
  await expect(dial.locator("[data-dial-title]")).toHaveText("Barbell Bench Press - Medium Grip · Set 1");
  await expect(dial).toHaveAccessibleName("Barbell Bench Press - Medium Grip · Set 1 · kg");
  await expect(dial.locator("[data-dial-prev]")).toContainText("RIR");
  await expect(dial.locator("[data-dial-next]")).toContainText("Reps");
  // The kg says what it counts: the whole bar, the bar included.
  await expect(dial.locator("[data-dial-hint]")).toHaveText("Total, with the 20 kg bar");
  await page.keyboard.type("60");
  await expect(value).toHaveText("60kg");
  // Nothing moves as the wheel goes from one number to the next.
  // (Measured once the wheel has finished opening, or sliding in the next number.)
  const boxes = () => dial.evaluate(async (el) => {
    await new Promise((done) => requestAnimationFrame(done));
    await Promise.all(el.getAnimations({ subtree: true }).map((each) => each.finished.catch(() => null)));
    return ["[data-dial-title]", "[data-dial-hint]", "[data-dial-value]", "[data-dial-keep]", "[data-dial-prev]", "[data-dial-next]"]
      .map((selector) => Math.round(el.querySelector(selector)!.getBoundingClientRect().top));
  });
  await expect(dial).toHaveClass(/\bshown\b/);
  const before = await boxes();
  await dial.locator("[data-dial-next]").click();
  await expect(dial).toHaveAccessibleName("Barbell Bench Press - Medium Grip · Set 1 · Reps");
  await expect(track).toBeFocused();
  await expect(dial.locator("[data-dial-prev]")).toHaveText(/kg\s*60/);
  await page.keyboard.type("10");
  await expect(value).toHaveText("10reps");
  expect(await boxes()).toEqual(before);
  await page.keyboard.press("Tab");
  await expect(dial).toHaveAccessibleName("Barbell Bench Press - Medium Grip · Set 1 · RIR");
  await expect(dial.locator("[data-dial-hint]")).toHaveText("Reps in reserve: 0 is all-out");
  await expect(dial.locator("[data-dial-hint] svg")).toHaveCount(1);
  expect(await boxes()).toEqual(before);
  await page.keyboard.press("Shift+Tab");
  await expect(value).toHaveText("10reps");

  // × cancels the whole row: nothing changed.
  await dial.locator("[data-dial-cancel]").click();
  await expect(dial).toHaveCount(0);
  // (A number not picked yet shows as a hint.)
  for (const each of [kg, reps, rir]) await expect(each).toHaveClass(/\bhinted\b/);
  await expect(kg).not.toContainText("60");
  await expect(reps).not.toContainText("10");

  // A swipe off the ring moves on too; ✓ keeps what changed, and RIR, never looked at, stays as it was.
  await kg.click();
  await expect(track).toBeFocused();
  await page.keyboard.type("60");
  await expect(value).toHaveText("60kg");
  await expect(dial).toHaveClass(/\bshown\b/);
  const y = (await boxes())[0] - 60;
  await page.mouse.move(320, y);
  await page.mouse.down();
  await page.mouse.move(200, y, { steps: 4 });
  await page.mouse.move(80, y, { steps: 4 });
  await page.mouse.up();
  await expect(dial).toHaveAccessibleName("Barbell Bench Press - Medium Grip · Set 1 · Reps");
  await expect(dial).toHaveCount(1);
  await track.focus();
  await page.keyboard.type("10");
  await expect(value).toHaveText("10reps");
  await dial.locator("[data-dial-keep]").click();
  await expect(dial).toHaveCount(0);
  await expect(kg).toContainText("60");
  await expect(kg).not.toHaveClass(/\bhinted\b/);
  await expect(reps).toContainText("10");
  await expect(reps).not.toHaveClass(/\bhinted\b/);
  await expect(rir).toHaveClass(/\bhinted\b/);
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("A form's numbers that go together are one row on the wheel: Setup's About you, then its weights", async ({ page }) => {
    const oid = `e2e-number-row-${Date.now()}-${test.info().project.name}`;
    await page.addInitScript((id) => {
      sessionStorage.setItem("gymbro-e2e", "1");
      sessionStorage.setItem("gymbro-e2e-oid", id);
    }, oid);
    await page.goto("/setup");
    const born = page.getByRole("button", { name: /^Birth year, / });
    const height = page.getByRole("button", { name: /^Height in centimetres, / });
    await born.click();
    const dial = page.locator("[data-dial]");
    await expect(dial.locator("[data-dial-track]")).toBeFocused();
    // Titled by the row, the number showing named by the wheel; a name too long to sit with its number keeps the name.
    await expect(dial.locator("[data-dial-title]")).toHaveText("About you");
    await expect(dial).toHaveAccessibleName("Birth year");
    await expect(dial.locator("[data-dial-next]")).toContainText("Height");
    await page.keyboard.type("1988");
    await dial.locator("[data-dial-next]").click();
    await expect(dial).toHaveAccessibleName("Height in centimetres");
    await expect(dial.locator("[data-dial-title]")).toHaveText("About you");
    await expect(dial.locator("[data-dial-prev]")).toContainText("Born");
    await page.keyboard.type("182");
    await expect(dial.locator("[data-dial-value]")).toHaveText("182cm");
    await dial.locator("[data-dial-keep]").click();
    await expect(dial).toHaveCount(0);
    await expect(born).toHaveAccessibleName("Birth year, 1988, change");
    await expect(height).toHaveAccessibleName("Height in centimetres, 182, change");

    // The weights are a row of their own: × leaves both as they were.
    await page.getByRole("button", { name: /^Goal weight in kilograms, / }).click();
    await expect(dial.locator("[data-dial-title]")).toHaveText("Weight");
    await expect(dial.locator("[data-dial-next]")).toContainText("Start");
    await dial.locator("[data-dial-cancel]").click();
    await expect(dial).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Goal weight in kilograms, / })).toHaveAccessibleName("Goal weight in kilograms, not set, change");
  });
});

test.describe("Quick add on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("its four numbers are one row on the wheel: ‹ › move from Calories to Carbs and round, ✓ keeps each", async ({ page }) => {
    await page.goto("/");
    await setup(page);
    await page.goto("/today");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("dialog", { name: "Add" }).getByRole("button", { name: "Quick add", exact: true }).click();
    const food = page.getByRole("dialog", { name: "Add food" });
    await expect(page.locator(".sheet-root.sheet-enter-active")).toHaveCount(0);
    const kcal = food.getByRole("button", { name: "Calories" });
    const protein = food.getByRole("button", { name: "Protein" });

    await protein.click();
    const dial = page.locator("[data-dial]");
    const value = dial.locator("[data-dial-value]");
    await expect(dial.locator("[data-dial-title]")).toHaveText("Quick add");
    await expect(dial).toHaveAccessibleName("Protein");
    await expect(dial.locator("[data-dial-prev]")).toContainText("Calories");
    await expect(dial.locator("[data-dial-next]")).toContainText("Fat");
    await page.keyboard.type("30");
    await expect(value).toHaveText("30g");
    // The field the wheel is on is the one outlined on the form.
    await expect(protein).toHaveClass(/\bon\b/);
    await dial.locator("[data-dial-prev]").click();
    await expect(dial).toHaveAccessibleName("Calories");
    await expect(kcal).toHaveClass(/\bon\b/);
    await page.keyboard.type("400");
    // ‹ from Calories rounds to Carbs.
    await dial.locator("[data-dial-prev]").click();
    await expect(dial).toHaveAccessibleName("Carbs");
    await dial.locator("[data-dial-keep]").click();
    await expect(dial).toHaveCount(0);
    await expect(kcal).toContainText("400");
    await expect(protein).toContainText("30");
    await expect(food.getByRole("button", { name: /^Add · 400 kcal/ })).toBeEnabled();
  });
});
