import { expect, test, type Page } from "./base";
import { beforeKeys, expectAccessible, tapKeys } from "./dial";
import { addToWorkout } from "./timeline";

// The set dock (README, *Logging a workout*): a tap on a live set's row docks its numbers at the bottom of the sheet,
// on the pad until strips or the keys are picked (saved on the account), with fast buttons and Log. It follows the workout until
// hidden (a scroll of the timeline leaves it as it is), names the exercise in its head, and goes after the workout's last set.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

async function setup(page: Page): Promise<string> {
  const oid = `e2e-set-dock-${Date.now()}-${test.info().project.name}`;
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

test("A tap on a set docks its numbers: pad first, strips saved, fast buttons, Log moves it on, and it goes after the last set", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await addToWorkout(page, "add-exercise");
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  await adding.getByLabel("Search exercises").fill("barbell squat");
  await adding.getByRole("button", { name: "Add Barbell Squat", exact: true }).click();

  const workout = page.getByRole("dialog", { name: "Workout" });
  const rows = workout.locator('[data-set][data-exercise="barbell-squat"]');
  const panel = workout.locator("[data-set-panel]");
  const end = workout.locator("[data-workout-end]");
  // Adding an exercise doesn't start on its sets: the dock waits for a tap.
  await expect(rows.first()).toHaveAttribute("data-set-state", "now");
  await expect(panel).toHaveCount(0);
  await expect(end).toBeVisible();

  // A tap on the row (not its ✓): the pad, the row lit, the exercise and set in the dock's head, and End out of the way.
  await rows.first().locator("[data-cell]").nth(1).click();
  await expect(panel).toBeVisible();
  await expect(panel.locator("[data-dock-pad]")).toBeVisible();
  await expect(panel.getByRole("radio", { name: "Pad" })).toHaveAttribute("aria-checked", "true");
  await expect(rows.first()).toHaveAttribute("data-docked", "");
  await expect(panel.locator("[data-dock-name]")).toHaveText("Barbell Squat");
  await expect(panel.locator("[data-dock-set]")).toHaveText("Set 1 of 3");
  await expect(end).toBeHidden();
  // The header is as it was.
  await expect(workout.getByRole("button", { name: "Hide the workout" })).toBeVisible();

  // Strips, saved on the account.
  await panel.getByRole("radio", { name: "Strips" }).click();
  await expect(panel.locator("[data-dock-strips]")).toBeVisible();
  await expect.poll(async () => (await (await page.request.get("/api/profile", { headers: headers(oid) })).json()).profile.setPicker).toBe("strips");

  // A fast button: one more rep, on the set's row once it settles.
  const reps = Number(await panel.locator('[data-dock-field="reps"]').getAttribute("aria-valuenow"));
  await panel.locator('[data-fast="reps+"]').click();
  await expect(panel.locator('[data-dock-field="reps"]')).toHaveAttribute("aria-valuenow", String(reps + 1));
  await expect(rows.first().locator('[data-cell$="-reps"]')).toContainText(String(reps + 1));
  // Typed on a strip, as a keyboard would.
  await panel.locator('[data-dock-field="kg"]').focus();
  await page.keyboard.type("62.5");
  await expect(panel.locator('[data-dock-field="kg"]')).toHaveAttribute("aria-valuenow", "62.5");

  // Log: the set is ticked with its numbers, and the dock moves on to set 2.
  await panel.locator("[data-dock-log]").click();
  await expect(rows.first()).toHaveAttribute("data-done", "");
  await expect(rows.first().locator('[data-cell$="-kg"]')).toContainText("62.5");
  await expect(rows.nth(1)).toHaveAttribute("data-docked", "");
  await expect(panel.locator("[data-dock-set]")).toHaveText("Set 2 of 3");

  // A tap on the row it's on hides it; another brings it back.
  await rows.nth(1).locator("[data-cell]").nth(1).click();
  await expect(panel).toHaveCount(0);
  await expect(end).toBeVisible();
  await rows.nth(1).locator("[data-cell]").nth(1).click();
  await expect(panel).toBeVisible();

  // Scrolling the timeline leaves it as it is: the pad or strips still up, End still under it.
  await workout.locator(".sheet-body").hover();
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(300);
  await expect(panel.locator("[data-dock-strips]")).toBeVisible();
  await expect(end).toBeHidden();

  // ⌄ hides it; the row's ✓ still ticks a set without it.
  await panel.locator("[data-dock-hide]").click();
  await expect(panel).toHaveCount(0);
  await rows.nth(2).locator("[data-cell]").nth(1).click();
  await expect(rows.nth(2)).toHaveAttribute("data-docked", "");
  // The last set left (set 2 is skipped for now): logged, the dock goes, the tools and End back.
  await rows.nth(1).locator("[data-log-set]").click();
  await expect(rows.nth(1)).toHaveAttribute("data-done", "");
  await expect(rows.nth(2)).toHaveAttribute("data-docked", "");
  await panel.locator("[data-dock-log]").click();
  // (All done, the exercise folds to its name and its sets.)
  await expect(rows).toHaveCount(0);
  await expect(workout.getByRole("button", { name: /^Barbell Squat 62\.5 kg × / })).toBeVisible();
  await expect(panel).toHaveCount(0);
  await expect(end).toBeVisible();
});

test("A set further on logs from the dock too: it goes on through that exercise, and a set already logged says Done", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  for (const [query, name] of [["barbell squat", "Barbell Squat"], ["pullups", "Pullups"]]) {
    await addToWorkout(page, "add-exercise");
    const adding = page.getByRole("dialog", { name: "Add exercise" });
    await adding.getByLabel("Search exercises").fill(query);
    await adding.getByRole("button", { name: `Add ${name}`, exact: true }).click();
    await expect(adding).toHaveCount(0);
  }
  const workout = page.getByRole("dialog", { name: "Workout" });
  const squat = workout.locator('[data-set][data-exercise="barbell-squat"]');
  const pulls = workout.locator('[data-set][data-exercise="pullups"]');
  const panel = workout.locator("[data-set-panel]");
  await expect(squat.first()).toHaveAttribute("data-set-state", "now");

  // Pull-ups first, though the squat is the set to do: Log is there all the same, and goes on to pull-ups' set 2.
  await pulls.first().locator("[data-cell]").first().click();
  await expect(pulls.first()).toHaveAttribute("data-docked", "");
  await expect(panel.locator("[data-dock-log]")).toHaveText(/Log set 1/);
  await panel.locator("[data-dock-log]").click();
  await expect(pulls.first()).toHaveAttribute("data-done", "");
  await expect(pulls.nth(1)).toHaveAttribute("data-docked", "");
  await expect(squat.first()).toHaveAttribute("data-set-state", "now");

  // A set already logged: its numbers can change, and Done goes back to the set to do.
  await pulls.first().locator("[data-cell]").first().click();
  await expect(pulls.first()).toHaveAttribute("data-docked", "");
  await expect(panel.locator("[data-dock-log]")).toHaveCount(0);
  await panel.locator("[data-dock-done]").click();
  await expect(squat.first()).toHaveAttribute("data-docked", "");

  // After pull-ups' last set, on to the set to do.
  await pulls.nth(1).locator("[data-cell]").first().click();
  await panel.locator("[data-dock-log]").click();
  await expect(pulls.nth(2)).toHaveAttribute("data-docked", "");
  await panel.locator("[data-dock-log]").click();
  await expect(squat.first()).toHaveAttribute("data-docked", "");
  await expect(panel.locator("[data-dock-log]")).toHaveText(/Log set 1/);
});

/** A live workout with an exercise done once before, three sets of `numbers`. */
async function again(page: Page, exerciseId: string, name: string, numbers: object): Promise<string> {
  await page.goto("/");
  const oid = await setup(page);
  const doneAt = new Date().toISOString();
  const sets = Array.from({ length: 3 }, () => ({ exerciseId, block: 0, type: "working", ...numbers, doneAt }));
  const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
    headers: headers(oid), data: { date: doneAt.slice(0, 10), timeZone: "UTC", name: "Before", kind: "strength", status: "done", sets },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await addToWorkout(page, "add-exercise");
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  await adding.getByLabel("Search exercises").fill(name.toLowerCase());
  await adding.getByRole("button", { name: `Add ${name}`, exact: true }).click();
  return oid;
}

const squatAgain = (page: Page) => again(page, "barbell-squat", "Barbell Squat", { kg: 60, reps: 8, rir: 1 });

test("The keys are the dock's third picker: as tall as the pad, last time beside each number, Next along the set, and Log", async ({ page }) => {
  const oid = await squatAgain(page);
  const workout = page.getByRole("dialog", { name: "Workout" });
  const rows = workout.locator('[data-set][data-exercise="barbell-squat"]');
  const panel = workout.locator("[data-set-panel]");
  const num = (field: string) => panel.locator(`[data-cell-num="${field}"]`);
  await rows.first().locator("[data-cell]").nth(1).click();
  await expect(panel.locator("[data-dock-pad]")).toBeVisible();
  const pad = await panel.boundingBox();

  await panel.getByRole("radio", { name: "Keys" }).click();
  await expect(panel.locator("[data-dock-pad], [data-dock-fast]")).toHaveCount(0);
  await expect.poll(async () => (await (await page.request.get("/api/profile", { headers: headers(oid) })).json()).profile.setPicker).toBe("keys");
  expect(await panel.boundingBox()).toEqual(pad);
  await expect(num("kg")).toHaveAccessibleName(/, last 60, /);
  await expect(num("reps")).toHaveAccessibleName(/, last 8, /);
  await expect(num("rir")).toHaveAccessibleName(/, last 1, /);
  await expectAccessible(page, "[data-set-panel]");

  // The third set's weight is its own: 6 on the way to 62.5 is not taken for it, however slowly it's typed.
  await rows.nth(2).locator("[data-cell]").nth(1).click();
  await tapKeys(panel, "6");
  await expect(rows.nth(2).locator('[data-cell$="-kg"]')).toContainText(/^6(?!\d)/);
  await rows.first().locator("[data-cell]").nth(1).click();
  await expect(panel.locator("[data-dock-set]")).toHaveText("Set 1 of 3");
  await tapKeys(panel, "6");
  await page.waitForTimeout(400);
  await tapKeys(panel, ["2", ".", "5"]);
  await expect(num("kg")).toContainText("62.5");
  await expect(rows.first().locator('[data-cell$="-kg"]')).toContainText("62.5");
  await expect(rows.nth(1).locator('[data-cell$="-kg"]')).toContainText("62.5");
  await expect(rows.nth(2).locator('[data-cell$="-kg"]')).toContainText(/^6(?!\d)/);

  // Next to the reps, then to RIR, which stops at 5; ↺ puts the set back to where the dock found it.
  await tapKeys(panel, ["next", "7", "next", "8"]);
  await expect(num("rir")).toHaveAttribute("aria-pressed", "true");
  await expect(num("rir")).toHaveAccessibleName(/^RIR, .*[0-5]$/);
  await tapKeys(panel, "3");
  await panel.locator("[data-dock-undo]").click();
  await expect(num("rir")).not.toHaveAccessibleName(/, 3$/);
  await expect(num("reps")).not.toHaveAccessibleName(/, 7$/);

  // Log takes a number typed a moment ago, and the keys start the next set on its kg.
  await tapKeys(panel, ["1", "next", ..."65", "next", ..."10"]);
  await panel.locator("[data-dock-log]").click();
  await expect(rows.first()).toHaveAttribute("data-done", "");
  await expect(rows.first().locator('[data-cell$="-kg"]')).toContainText("65");
  await expect(rows.first().locator('[data-cell$="-reps"]')).toContainText("10");
  await expect(rows.first().locator('[data-cell$="-rir"]')).toContainText("1");
  await expect(panel.locator("[data-dock-set]")).toHaveText("Set 2 of 3");
  await expect(num("kg")).toHaveAttribute("aria-pressed", "true");
});

test("A number typed just before moving to another set is saved to its own set, and later sets with their own number keep it", async ({ page }) => {
  await squatAgain(page);
  const workout = page.getByRole("dialog", { name: "Workout" });
  const rows = workout.locator('[data-set][data-exercise="barbell-squat"]');
  const kg = (row: number) => rows.nth(row).locator('[data-cell$="-kg"]');
  const panel = workout.locator("[data-set-panel]");
  await rows.nth(2).locator("[data-cell]").nth(1).click();
  await panel.getByRole("radio", { name: "Keys" }).click();
  await tapKeys(panel, "70");
  await expect(kg(2)).toContainText("70");

  await rows.first().locator("[data-cell]").nth(1).click();
  await expect(panel.locator("[data-dock-set]")).toHaveText("Set 1 of 3");
  await tapKeys(panel, "65");
  await rows.nth(2).locator("[data-cell]").nth(1).click();
  await expect(panel.locator("[data-dock-set]")).toHaveText("Set 3 of 3");
  await expect(kg(0)).toContainText("65");
  await expect(kg(1)).toContainText("65");
  await expect(kg(2)).toContainText("70");
});

test("A set with one number has a tall + and − in place of Next, with its name and last time", async ({ page }) => {
  await again(page, "plank", "Plank", { seconds: 45 });
  const workout = page.getByRole("dialog", { name: "Workout" });
  const panel = workout.locator("[data-set-panel]");
  const time = workout.locator('[data-set][data-exercise="plank"]').first().locator("[data-cell]").first();
  await time.click();
  await panel.getByRole("radio", { name: "Keys" }).click();
  const number = panel.locator('[data-cell-num="seconds"]');
  await expect(number).toContainText("Time last 0:45");
  await expect(panel.locator('[data-key="next"]')).toHaveCount(0);
  await expectAccessible(page, "[data-set-panel]");

  await tapKeys(panel, "130");
  await expect(number).toContainText("1:30");
  await tapKeys(panel, "+");
  await expect(time).toContainText("1:35");
});

test("Before the keys the dock had the strips and the pad alone", async ({ page }) => {
  await beforeKeys(page);
  await squatAgain(page);
  const workout = page.getByRole("dialog", { name: "Workout" });
  await workout.locator('[data-set][data-exercise="barbell-squat"]').first().locator("[data-cell]").nth(1).click();
  await expect(workout.locator("[data-set-panel] [data-dock-pad]")).toBeVisible();
  await expect(workout.locator("[data-set-picker]")).toHaveCount(2);
});
