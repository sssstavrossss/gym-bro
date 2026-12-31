import { expect, test, type Locator, type Page } from "./base";
import { expectAccessible, pick, tapKeys } from "./dial";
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

  // The keys come up over the workout: what's behind them stays where it is.
  await page.locator(".app").evaluate((app) => app.addEventListener("scroll", () => app.setAttribute("data-jumped", "")));
  await rest.click();
  const keys = page.getByRole("dialog", { name: "Rest · Barbell Squat" });
  const cell = keys.locator("[data-cell-num]");
  await expect(cell).toHaveText("3:00 min");
  await expect(page.locator(".keys-enter-active")).toHaveCount(0);
  await expect(page.locator(".app")).not.toHaveAttribute("data-jumped");
  await expect(keys.locator("[data-tray-tip]")).toHaveText("Usual 3:00");
  await expectAccessible(page, "[data-number-popup]");
  // The first digit starts over, and a clock reads from the right.
  await tapKeys(keys, ["2", "1", "5"]);
  await expect(cell).toHaveText("2:15 min");
  await tapKeys(keys, ["⌫"]);
  await expect(cell).toHaveText("0:21 min");
  await tapKeys(keys, ["0", "+"]);
  // + adds a heavy lift's 30 s to the 2:10 typed.
  await expect(cell).toHaveText("2:40 min");
  await tapKeys(keys, ["next"]);
  await expect(keys).toHaveCount(0);
  await expect(rest).toHaveText("2:40");

  // × leaves it as it was.
  await rest.click();
  await tapKeys(keys, ["4", "00"]);
  await expect(cell).toHaveText("4:00 min");
  await keys.getByRole("button", { name: "Cancel" }).click();
  await expect(keys).toHaveCount(0);
  await expect(rest).toHaveText("2:40");

  // So does the phone's Back.
  await rest.click();
  await tapKeys(keys, ["4", "00"]);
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
  await tapKeys(keys, ["4", "00", "next"]);
  await expect(workout.locator("[data-rest] [role=timer]")).toHaveText(/^(4:00|3:5\d)$/);
  await expect(workout.locator("[data-rest-length]")).toHaveText("of 4:00");
  const rests = async () => (await (await page.request.get("/api/profile", { headers: headers(oid) })).json()).profile.exerciseRests;
  await expect.poll(rests).toEqual({ "barbell-squat": 240 });
  // Ended by its ✓, it goes on from there when it's made longer. A digit a full time has no room for starts it again.
  await workout.locator("[data-rest-skip]").click();
  await expect(workout.locator("[data-rest] [role=timer]")).toHaveText("0:00");
  await workout.locator("[data-rest-length]").click();
  await tapKeys(keys, ["1", "3", "0"]);
  await expect(cell).toHaveText("1:30 min");
  await tapKeys(keys, ["5", "00", "next"]);
  await expect(workout.locator("[data-rest-length]")).toHaveText("of 5:00");
  await expect(workout.locator("[data-rest] [role=timer]")).toHaveText(/^4:[3-5]\d$/);

  // The usual rest, picked and kept: the squat's own is forgotten.
  await rest.click();
  await keys.locator("[data-tray-tip]").click();
  await expect(cell).toHaveText("3:00 min");
  await tapKeys(keys, ["next"]);
  await expect(rest).toHaveText("3:00");
  await expect.poll(rests).toEqual({});
});

test("The page goes back to its top once the phone's keyboard has gone, so the keys are under the finger", async ({ page }) => {
  await setup(page, "page-top");
  await page.goto("/train");
  await expect(page.locator(".app")).toBeVisible();
  // What a Home Screen app on an iPhone does for a field at the bottom: the page scrolls up under a keyboard that takes
  // part of the screen. The page has no room to scroll here, so it's given some.
  await page.evaluate(() => {
    document.documentElement.style.height = "auto";
    document.body.style.height = "1300px";
    const field = Object.assign(document.createElement("input"), { id: "field" });
    field.style.cssText = "position: absolute; bottom: 0";
    document.querySelector(".app")!.append(field);
    field.focus({ preventScroll: true });
    const view = window.visualViewport!;
    Object.defineProperty(view, "height", { configurable: true, get: () => window.innerHeight - 380 });
    view.dispatchEvent(new Event("resize"));
    window.scrollTo(0, 300);
  });
  const top = () => page.evaluate(() => window.scrollY);
  const frames = () => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await frames();
  expect(await top()).toBe(300);
  await page.evaluate(() => {
    const view = window.visualViewport!;
    delete (view as unknown as Record<string, unknown>).height;
    view.dispatchEvent(new Event("resize"));
  });
  await expect.poll(top).toBe(0);
  // It can go before the viewport says so, with the focus.
  await page.evaluate(() => {
    window.scrollTo(0, 300);
    document.querySelector<HTMLInputElement>("#field")!.blur();
  });
  await expect.poll(top).toBe(0);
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
  await tapKeys(keys, ["1", "9", "8", "8", "next"]);
  await expect(keys.locator('[data-cell-num="1"]')).toBeFocused();
  await expect(keys.locator('[data-key="next"]')).toHaveText("Done");
  await tapKeys(keys, ["1", "8", "2", "next"]);
  await expect(keys).toHaveCount(0);
  await expect(born).toHaveAccessibleName("Birth year, 1988, change");
  await expect(height).toHaveAccessibleName("Height in centimetres, 182, change");

  // The weights are a row of their own. A look round both keeps neither, by Done as much as by ×.
  await goal.click();
  await expect(keys).toHaveAccessibleName("Weight");
  await tapKeys(keys, ["next", "next"]);
  await expect(keys).toHaveCount(0);
  await expect(goal).toHaveAccessibleName("Goal weight in kilograms, not set, change");

  // A weight has a decimal of its own: 784 is 78.4.
  await goal.click();
  await tapKeys(keys, ["7", "8", "4"]);
  await expect(keys.locator('[data-cell-num="0"]')).toContainText("78.4");
  // A tap anywhere else keeps it, and is still the tap it was.
  const female = page.getByRole("radio", { name: "Female" });
  await female.click();
  await expect(keys).toHaveCount(0);
  await expect(female).toBeChecked();
  await expect(goal).toHaveAccessibleName("Goal weight in kilograms, 78.4, change");
});

test("Quick add is one run on the keys in the sheet: kcal, Next, protein, Next, with what the macros come to", async ({ page }) => {
  await setup(page, "quick");
  await page.goto("/today");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("dialog", { name: "Add" }).getByRole("button", { name: "Quick add", exact: true }).click();
  const food = page.getByRole("dialog", { name: "Add food" });
  await expect(page.locator(".sheet-root.sheet-enter-active")).toHaveCount(0);
  const cell = (name: string) => food.getByRole("button", { name });
  const line = food.locator("[data-tray-line]");
  const add = food.getByRole("button", { name: /^Add/ });

  // Nothing to open first: the keys are on the calories.
  await expect(cell("Calories")).toHaveClass(/\bon\b/);
  await expect(line).toHaveText("Leave kcal at 0 and P · F · C work it out");
  await expectAccessible(page, '[role="dialog"]');
  await expect(add).toBeDisabled();
  await tapKeys(food, ["6", "4", "0", "next"]);
  await expect(popup(page)).toHaveCount(0);
  await expect(cell("Protein")).toHaveClass(/\bon\b/);
  await expect(line).toHaveText("640 kcal, macros optional");
  await tapKeys(food, ["4", "2", "next", "1", "8", "next"]);
  await expect(line).toHaveText("P · F · C make 330 kcal · 310 left");
  // The last macro is offered what is left of the calories.
  await food.getByRole("button", { name: "78 g fills it" }).click();
  await expect(cell("Carbs")).toHaveText("Carbs 78 g");
  await expect(line).toHaveText("P · F · C make 642 kcal, matches");
  // Next goes round, and a tap goes to any of them; the next press starts the number again.
  await tapKeys(food, ["next"]);
  await expect(cell("Calories")).toHaveClass(/\bon\b/);
  await cell("Protein").click();
  await tapKeys(food, ["-", "-"]);
  await expect(cell("Protein")).toHaveText("Protein 40 g");
  await expect(add).toHaveText("Add · 640 kcal");

  // Emptied calories come from the macros, in grey.
  await cell("Calories").click();
  await tapKeys(food, ["0"]);
  await tapKeys(food, ["next"]);
  await expect(cell("Calories")).toHaveText("Calories 634 kcal");
  await expect(cell("Calories")).toHaveClass(/ghost/);
  await add.click();
  await page.keyboard.press("Escape");
  const logged = page.locator("main button.frow").filter({ hasText: "Quick add" });
  await expect(logged).toContainText("634");

  // Editing it is the same row, with its own numbers.
  await logged.click();
  const edit = page.getByRole("dialog").last();
  await expect(edit.getByRole("button", { name: "Fat" })).toHaveText("Fat 18 g");
  await edit.getByRole("button", { name: "Fat" }).click();
  await tapKeys(edit, ["2", "0", ".", "5"]);
  await expect(edit.getByRole("button", { name: "Fat" })).toHaveText("Fat 20.5 g");
});

test("Quick add on a small phone keeps the keys and Add on screen, and gives the room to the name while it is typed", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await setup(page, "quick-small");
  await page.goto("/today");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("dialog", { name: "Add" }).getByRole("button", { name: "Quick add", exact: true }).click();
  const food = page.getByRole("dialog", { name: "Add food" });
  await expect(page.locator(".sheet-root.sheet-enter-active")).toHaveCount(0);
  await expect(food.locator('[data-key="0"]')).toBeInViewport({ ratio: 1 });
  await expect(food.getByRole("button", { name: /^Add/ })).toBeInViewport({ ratio: 1 });
  await expect(food.locator(".qfloor")).toHaveCSS("position", "sticky");
  await food.getByRole("textbox", { name: "Name (optional)" }).focus();
  await expect(food.locator(".qfloor")).toHaveCSS("position", "static");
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
  await tapKeys(popup(page), ["1", "7", "5"]);
  await page.locator("main").dispatchEvent("pointerdown", { pointerType: "touch", pointerId: 9, isPrimary: true });
  await page.locator("main").dispatchEvent("pointercancel", { pointerType: "touch", pointerId: 9, isPrimary: true });
  await expect(popup(page)).toBeVisible();
  await page.goBack();
  await expect(popup(page)).toHaveCount(0);
  await expect(height).toContainText("180");
  await expect(height).toBeFocused();

  await height.click();
  await tapKeys(popup(page), ["1", "8", "0"]);
  await popup(page).getByRole("button", { name: /^Born/ }).click();
  await tapKeys(popup(page), ["next", "next"]);
  await expect(popup(page)).toHaveCount(0);
  await expect(height).toBeFocused();
  expect(saves).toEqual([]);
});
