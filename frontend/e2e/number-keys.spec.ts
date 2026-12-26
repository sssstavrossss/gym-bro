import { expect, test, type Locator, type Page } from "./base";
import { expectAccessible, pick } from "./dial";
import { addToWorkout } from "./timeline";

// The number keys (README, *Picking a number*), where a screen's number is tapped. The wheel they replace is still in
// the app and has its own spec, number-dial.spec.ts.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

async function signIn(page: Page, name: string): Promise<string> {
  const oid = `e2e-keys-${name}-${Date.now()}-${test.info().project.name}`;
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  return oid;
}

async function setup(page: Page, name: string): Promise<string> {
  await page.goto("/");
  const oid = await signIn(page, name);
  const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  expect((await page.request.put(`/api/weigh-ins/${today}`, { headers: headers(oid), data: { kg: 83.6, timeZone: zone } })).ok()).toBeTruthy();
  const profile = await page.request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose",
      rateKgPerWeek: 0.5, goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: zone,
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  return oid;
}

const popup = (page: Page) => page.locator("[data-number-popup]");
async function tap(keys: Locator, presses: string[]) {
  for (const key of presses) await keys.locator(`[data-key="${key}"]`).click();
}

test("A rest is typed on the keys, stepped, put back to its usual and cancelled, and the timer uses it", async ({ page }) => {
  const oid = await setup(page, "rest");
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await addToWorkout(page, "add-exercise");
  const add = page.getByRole("dialog", { name: "Add exercise" });
  await add.getByLabel("Search exercises").fill("barbell squat");
  await add.getByRole("button", { name: "Add Barbell Squat", exact: true }).click();
  const workout = page.getByRole("dialog", { name: "Workout" });
  const rest = workout.locator("[data-rest-setting]").first();
  await expect(rest).toHaveText("3:00");

  await rest.click();
  const keys = page.getByRole("dialog", { name: "Rest · Barbell Squat" });
  const cell = keys.locator("[data-cell-num]");
  await expect(cell).toHaveText("3:00 min");
  await expect(keys.locator("[data-tray-tip]")).toHaveText("Usual 3:00");
  await expectAccessible(page, "[data-number-popup]");
  // The first digit starts over, and a clock reads from the right.
  await tap(keys, ["2", "1", "5"]);
  await expect(cell).toHaveText("2:15 min");
  await tap(keys, ["⌫"]);
  await expect(cell).toHaveText("0:21 min");
  await tap(keys, ["0", "+"]);
  // + adds a heavy lift's 30 s to the 2:10 typed.
  await expect(cell).toHaveText("2:40 min");
  await tap(keys, ["next"]);
  await expect(keys).toHaveCount(0);
  await expect(rest).toHaveText("2:40");

  // × leaves it as it was.
  await rest.click();
  await tap(keys, ["4", "00"]);
  await expect(cell).toHaveText("4:00 min");
  await keys.getByRole("button", { name: "Cancel" }).click();
  await expect(keys).toHaveCount(0);
  await expect(rest).toHaveText("2:40");

  // So does the phone's Back.
  await rest.click();
  await tap(keys, ["4", "00"]);
  await page.goBack();
  await expect(keys).toHaveCount(0);
  await expect(workout).toBeVisible();
  await expect(rest).toHaveText("2:40");

  // The rest after a set runs that long, and changes on the keys from its "of 2:40".
  await pick(page, workout.getByLabel("Set 1, kg"), 100);
  await pick(page, workout.getByLabel("Set 1, Reps"), 5);
  await workout.getByRole("button", { name: "Set 1 done" }).click();
  await expect(workout.locator("[data-rest] [role=timer]")).toHaveText(/^2:(3\d|40)$/);
  await workout.locator("[data-rest-length]").click();
  await tap(keys, ["4", "00", "next"]);
  await expect(workout.locator("[data-rest] [role=timer]")).toHaveText(/^(4:00|3:5\d)$/);
  await expect(workout.locator("[data-rest-length]")).toHaveText("of 4:00");
  const rests = async () => (await (await page.request.get("/api/profile", { headers: headers(oid) })).json()).profile.exerciseRests;
  await expect.poll(rests).toEqual({ "barbell-squat": 240 });

  // The usual rest, picked and kept: the squat's own is forgotten.
  await rest.click();
  await keys.locator("[data-tray-tip]").click();
  await expect(cell).toHaveText("3:00 min");
  await tap(keys, ["next"]);
  await expect(rest).toHaveText("3:00");
  await expect.poll(rests).toEqual({});
});

test("Setup's numbers go in one after the other, and one left alone stays empty", async ({ page }) => {
  await signIn(page, "setup");
  await page.goto("/setup");
  const born = page.getByRole("button", { name: /^Birth year, / });
  const height = page.getByRole("button", { name: /^Height in centimetres, / });
  const goal = page.getByRole("button", { name: /^Goal weight in kilograms, / });
  await born.click();
  const keys = popup(page);
  await expect(keys).toHaveAccessibleName("About you");
  await expect(keys.locator('[data-key="next"]')).toHaveText("Next");
  await expectAccessible(page, "[data-number-popup]");
  await tap(keys, ["1", "9", "8", "8", "next"]);
  await expect(keys.locator('[data-cell-num="1"]')).toBeFocused();
  await expect(keys.locator('[data-key="next"]')).toHaveText("Done");
  await tap(keys, ["1", "8", "2", "next"]);
  await expect(keys).toHaveCount(0);
  await expect(born).toHaveAccessibleName("Birth year, 1988, change");
  await expect(height).toHaveAccessibleName("Height in centimetres, 182, change");

  // The weights are a row of their own. A look round both keeps neither, by Done as much as by ×.
  await goal.click();
  await expect(keys).toHaveAccessibleName("Weight");
  await tap(keys, ["next", "next"]);
  await expect(keys).toHaveCount(0);
  await expect(goal).toHaveAccessibleName("Goal weight in kilograms, not set, change");

  // A weight has a decimal of its own: 784 is 78.4.
  await goal.click();
  await tap(keys, ["7", "8", "4"]);
  await expect(keys.locator('[data-cell-num="0"]')).toContainText("78.4");
  // A tap anywhere else keeps it, and is still the tap it was.
  const female = page.getByRole("radio", { name: "Female" });
  await female.click();
  await expect(keys).toHaveCount(0);
  await expect(female).toBeChecked();
  await expect(goal).toHaveAccessibleName("Goal weight in kilograms, 78.4, change");
});

test("Quick add's four numbers are one run on the keys, and the form shows which one they are on", async ({ page }) => {
  await setup(page, "quick");
  await page.goto("/today");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("dialog", { name: "Add" }).getByRole("button", { name: "Quick add", exact: true }).click();
  const food = page.getByRole("dialog", { name: "Add food" });
  await expect(page.locator(".sheet-root.sheet-enter-active")).toHaveCount(0);
  const kcal = food.getByRole("button", { name: "Calories" });
  const protein = food.getByRole("button", { name: "Protein" });
  const carbs = food.getByRole("button", { name: "Carbs" });

  await kcal.click();
  const keys = popup(page);
  await expect(keys).toHaveAccessibleName("Quick add");
  await expect(kcal).toHaveClass(/\bon\b/);
  await tap(keys, ["6", "4", "0", "next"]);
  await expect(protein).toHaveClass(/\bon\b/);
  await tap(keys, ["4", "2", "next", "next"]);
  await expect(carbs).toHaveClass(/\bon\b/);
  // Back to one by its cell.
  await keys.locator('[data-cell-num="1"]').click();
  await tap(keys, ["-"]);
  await expect(keys.locator('[data-cell-num="1"]')).toContainText("41");
  await page.keyboard.press("Enter");
  await expect(keys).toHaveCount(0);
  await expect(kcal).toContainText("640");
  await expect(protein).toContainText("41");
  await expect(food.getByRole("button", { name: /^Add · 640 kcal/ })).toBeEnabled();
});

test("Quick add keeps a number that is also where the wheel would start: 300 kcal, 20 g", async ({ page }) => {
  await setup(page, "quick-start");
  await page.goto("/today");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("dialog", { name: "Add" }).getByRole("button", { name: "Quick add", exact: true }).click();
  const food = page.getByRole("dialog", { name: "Add food" });
  await food.getByRole("button", { name: "Calories" }).click();
  await tap(popup(page), ["3", "0", "0", "next", "2", "0"]);
  await popup(page).getByRole("button", { name: /^Carbs/ }).click();
  await tap(popup(page), ["next"]);
  await expect(food.getByRole("button", { name: "Calories" })).toContainText("300");
  await expect(food.getByRole("button", { name: "Protein" })).toContainText("20");
});

test("Closing the keys on a page goes back to the number tapped, a touch the phone takes over keeps nothing, and Done on the same number saves nothing", async ({ page }) => {
  await setup(page, "page");
  await page.goto("/profile");
  const height = page.getByRole("button", { name: /^Height/ });
  await expect(height).toContainText("180");
  const saves: string[] = [];
  page.on("request", (request) => { if (request.method() === "PUT") saves.push(request.url()); });

  // The swipe from the edge that goes back: a touch lands on the page, then the phone cancels it.
  await height.click();
  await tap(popup(page), ["1", "7", "5"]);
  await page.locator("main").dispatchEvent("pointerdown", { pointerType: "touch", pointerId: 9, isPrimary: true });
  await page.locator("main").dispatchEvent("pointercancel", { pointerType: "touch", pointerId: 9, isPrimary: true });
  await expect(popup(page)).toBeVisible();
  await page.goBack();
  await expect(popup(page)).toHaveCount(0);
  await expect(height).toContainText("180");
  await expect(height).toBeFocused();

  await height.click();
  await tap(popup(page), ["1", "8", "0"]);
  await popup(page).getByRole("button", { name: /^Born/ }).click();
  await tap(popup(page), ["next", "next"]);
  await expect(popup(page)).toHaveCount(0);
  await expect(height).toBeFocused();
  expect(saves).toEqual([]);
});
