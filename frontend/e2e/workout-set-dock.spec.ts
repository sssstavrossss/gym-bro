import { expect, test, type Locator, type Page } from "./base";
import { beforeKeys, expectAccessible, tapKeys } from "./dial";
import { addToWorkout, savedSets } from "./timeline";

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

/** Holds a set until its ghosts come. The dock scrolls its set to the middle first (it starts 80 ms after it went there), and a set on the move isn't held. */
async function hold(page: Page, cell: Locator) {
  let y = NaN;
  await expect(async () => {
    const before = y;
    y = (await cell.boundingBox())!.y;
    expect(y).toBe(before);
  }).toPass({ intervals: [250] });
  const box = (await cell.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(650);
  await page.mouse.up();
  await expect(page.locator("[data-ghosts]")).toBeVisible();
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
  await emptyWorkoutWith(page, name);
  return oid;
}

/** An empty live workout with one exercise added. */
async function emptyWorkoutWith(page: Page, name: string): Promise<void> {
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await addToWorkout(page, "add-exercise");
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  await adding.getByLabel("Search exercises").fill(name.toLowerCase());
  await adding.getByRole("button", { name: `Add ${name}`, exact: true }).click();
}

/** Where the pad's dot is: the middle of its area, over the 20px axis (`SET_DOCK.pick.axis`). */
async function padMiddle(panel: Locator): Promise<{ x: number; y: number }> {
  const box = (await panel.locator("[data-effort-pad]").boundingBox())!;
  return { x: box.width / 2, y: (box.height - 20) / 2 };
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

/** The squat's rows, one row's number, the dock, and one of its strips. */
function squat(page: Page) {
  const workout = page.getByRole("dialog", { name: "Workout" });
  const rows = workout.locator('[data-set][data-exercise="barbell-squat"]');
  const panel = workout.locator("[data-set-panel]");
  return {
    rows, panel,
    cell: (row: number, field: string) => rows.nth(row).locator(`[data-cell$="-${field}"]`),
    strip: (field: string) => panel.locator(`[data-dock-field="${field}"]`),
    log: panel.locator("[data-dock-log]"),
  };
}

test("A number nobody picked is grey: Log says what it leaves out, a tap takes it, and ↺ takes it back", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await emptyWorkoutWith(page, "Barbell Squat");
  const { rows, panel, cell, strip, log } = squat(page);
  await rows.first().locator("[data-cell]").nth(1).click();
  await expect(panel.locator("[data-effort-pad]")).toHaveAccessibleName("kg and reps: not set, starts at 20 × 8");
  await expect(log).toHaveText("Log set 1 · empty");
  await expectAccessible(page, "[data-set-panel]");
  const pad = await panel.boundingBox();

  // A tap on the ring takes both numbers as they are.
  await panel.locator("[data-effort-pad]").click({ position: await padMiddle(panel) });
  await expect(log).toHaveText("Log set 1");
  await expect(cell(0, "kg")).toContainText("20");
  await expect(cell(2, "reps")).toContainText("8");
  expect(await panel.boundingBox()).toEqual(pad);

  // ↺: off this set, and off the later ones they were carried to.
  await panel.locator("[data-dock-undo]").click();
  await expect(log).toHaveText("Log set 1 · empty");
  for (const row of [0, 1, 2]) for (const field of ["kg", "reps"]) await expect(cell(row, field)).not.toContainText(/\d/);

  // On the strips one at a time: a tap takes the reps, and + 2.5 kg counts from the grey 20.
  await panel.getByRole("radio", { name: "Strips" }).click();
  await expect(strip("kg")).toHaveAttribute("aria-valuetext", "not set, starts at 20 kg");
  await strip("reps").click();
  await expect(strip("reps")).toHaveAttribute("aria-valuetext", "8 reps");
  await expect(log).toHaveText("Log set 1 · no kg");
  await panel.locator('[data-fast="kg+"]').click();
  await expect(log).toHaveText("Log set 1");
  await expect(cell(0, "kg")).toContainText("22.5");
  await panel.locator("[data-dock-undo]").click();
  await expect(strip("kg")).toHaveAttribute("aria-valuetext", /^not set/);

  // Logged as it says: with reps and no weight. The next set takes the reps as its hint.
  await strip("reps").focus();
  await page.keyboard.press("Enter");
  await expect(log).toHaveText("Log set 1 · no kg");
  await log.click();
  await expect(rows.first()).toHaveAttribute("data-done", "");
  await expect(cell(0, "reps")).toContainText("8");
  await expect(cell(0, "kg")).not.toContainText(/\d/);
  await expect(log).toHaveText("Log set 2 · no kg");

  // On the keys: typed, it's the set's, and emptied again it isn't.
  await panel.getByRole("radio", { name: "Keys" }).click();
  await tapKeys(panel, "60");
  await expect(log).toHaveText("Log set 2");
  await tapKeys(panel, ["⌫", "⌫"]);
  await expect(log).toHaveText("Log set 2 · no kg");
  await expect(cell(1, "kg")).not.toContainText(/\d/);

  // A tap and Log right after it: the set logged is the one that takes the number.
  await panel.getByRole("radio", { name: "Strips" }).click();
  await strip("kg").click();
  await log.click();
  await expect(rows.nth(1)).toHaveAttribute("data-done", "");
  await expect(cell(1, "kg")).toContainText("20");
});

test("↺ puts back what was picked on the dock, and no other set's numbers", async ({ page }) => {
  await squatAgain(page);
  const { rows, panel, cell } = squat(page);
  const workout = page.getByRole("dialog", { name: "Workout" });
  const undo = panel.locator("[data-dock-undo]");
  const more = panel.locator('[data-fast="kg+"]');
  await rows.first().locator("[data-cell]").nth(1).click();
  const was = (await cell(0, "kg").textContent())!;
  await more.click();
  for (const row of [0, 1, 2]) await expect(cell(row, "kg")).not.toHaveText(was);

  // The last set ticked and unticked in between is still one the pick was carried on to.
  const node = workout.locator('[data-set-node="barbell-squat-2"]');
  await node.click();
  await expect(rows.nth(2)).toHaveAttribute("data-done", "");
  await node.click();
  await expect(rows.nth(2)).not.toHaveAttribute("data-done", "");
  await undo.click();
  for (const row of [0, 1, 2]) await expect(cell(row, "kg")).toHaveText(was);

  // Warm-ups go in before the set the dock is on, so the first of them has its place: ↺ leaves its numbers alone.
  await more.click();
  await addToWorkout(page, "add-warmup");
  await expect(panel.locator("[data-dock-log]")).toHaveText("Log warm-up set 1");
  const ramp = (await cell(0, "kg").textContent())!;
  expect(ramp).toMatch(/\d/);
  await undo.click();
  await expect(cell(0, "kg")).toHaveText(ramp);
  await more.click();
  await expect(cell(0, "kg")).not.toHaveText(ramp);
  await undo.click();
  await expect(cell(0, "kg")).toHaveText(ramp);

  // Set 2, ticked on the timeline with the dock on it: it keeps what it was logged with.
  await cell(5, "kg").click();
  const carried = (await cell(5, "kg").textContent())!;
  await more.click();
  await expect(cell(5, "kg")).not.toHaveText(carried);
  const logged = (await cell(5, "kg").textContent())!;
  await workout.locator('[data-set-node="barbell-squat-5"]').click();
  await expect(panel.getByRole("button", { name: "Done", exact: true })).toBeVisible();
  await undo.click();
  await expect(cell(5, "kg")).toHaveText(logged);
});

test("Log stops a strip still turning, so the next set starts from the number logged (#529)", async ({ page }) => {
  await squatAgain(page);
  const { rows, panel, cell, strip, log } = squat(page);
  await rows.first().locator("[data-cell]").nth(1).click();
  await panel.getByRole("radio", { name: "Strips" }).click();
  const box = (await strip("reps").boundingBox())!;
  const x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + box.height - 20);
  await page.mouse.down();
  await page.mouse.move(x, box.y + 20, { steps: 4 });
  await page.mouse.up();
  await log.evaluate((button: HTMLElement) => button.click());
  await expect(rows.first()).toHaveAttribute("data-done", "");
  await expect(panel.locator("[data-dock-set]")).toHaveText("Set 2 of 3");
  const logged = (await cell(0, "reps").textContent())!;
  // Longer than the flick would have turned, and than a number waits to be saved.
  await page.waitForTimeout(1500);
  for (const row of [1, 2]) await expect(cell(row, "reps")).toHaveText(logged);
});

test("A set logged without a weight shows none, also when the set before it gets one (#529)", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await emptyWorkoutWith(page, "Barbell Squat");
  const { rows, panel, cell, strip, log } = squat(page);
  await rows.first().locator("[data-cell]").nth(1).click();
  await panel.getByRole("radio", { name: "Strips" }).click();
  await strip("reps").click();
  for (const row of [0, 1]) {
    await expect(log).toHaveText(`Log set ${row + 1} · no kg`);
    await log.click();
    await expect(rows.nth(row)).toHaveAttribute("data-done", "");
  }
  await cell(0, "reps").click();
  await strip("kg").click();
  await expect(cell(0, "kg")).toContainText("20");
  await expect(cell(1, "kg")).not.toContainText(/\d/);
  await cell(1, "reps").click();
  await expect(panel.locator("[data-dock-set]")).toHaveText("Set 2 of 3");
  await expect(strip("kg")).toHaveAttribute("aria-valuetext", "not set, starts at 20 kg");
  await expect(cell(1, "kg")).not.toContainText(/\d/);
  // Nor does a drop set of it (#532).
  await hold(page, cell(1, "kg"));
  await page.locator('[data-ghosts] [data-ghost="add-drop"]').click();
  await expect(async () => expect(await savedSets(page)).toEqual(["w w d w"])).toPass();
  await expect(cell(2, "kg")).not.toContainText(/\d/);
});

test("↺ still takes back a pick after the set was copied, and Undo of the copy leaves that as it is (#529)", async ({ page }) => {
  await squatAgain(page);
  const { rows, panel, cell } = squat(page);
  await rows.first().locator("[data-cell]").nth(1).click();
  const was = (await cell(0, "kg").textContent())!;
  await panel.locator('[data-fast="kg+"]').click();
  await expect(cell(0, "kg")).not.toHaveText(was);
  const picked = (await cell(0, "kg").textContent())!;
  // Held, the set offers a copy of itself.
  await hold(page, cell(0, "kg"));
  await page.locator('[data-ghosts] [data-ghost="copy"]').click();
  await expect(rows).toHaveCount(4);
  await expect(cell(1, "kg")).toHaveText(picked);
  await panel.locator("[data-dock-undo]").click();
  await expect(cell(0, "kg")).toHaveText(was);
  await expect(cell(1, "kg")).toHaveText(picked);
  await page.locator(".toast").getByRole("button", { name: "Undo", exact: true }).click();
  await expect(rows).toHaveCount(3);
  await expect(cell(0, "kg")).toHaveText(was);
});

test("↺ takes back a pick after another change was undone, and after another set was made a drop set (#531)", async ({ page }) => {
  await squatAgain(page);
  const { rows, panel, cell } = squat(page);
  const undo = panel.locator("[data-dock-undo]");
  const more = panel.locator('[data-fast="kg+"]');
  await rows.first().locator("[data-cell]").nth(1).click();
  const was = (await cell(0, "kg").textContent())!;

  await more.click();
  for (const row of [0, 1, 2]) await expect(cell(row, "kg")).not.toHaveText(was);
  await hold(page, cell(2, "kg"));
  await page.locator('[data-ghosts] [data-ghost="delete"]').click();
  await expect(rows).toHaveCount(2);
  await page.locator(".toast").getByRole("button", { name: "Undo", exact: true }).click();
  await expect(rows).toHaveCount(3);
  await undo.click();
  for (const row of [0, 1, 2]) await expect(cell(row, "kg")).toHaveText(was);

  await more.click();
  await expect(cell(0, "kg")).not.toHaveText(was);
  await hold(page, cell(2, "kg"));
  await page.locator('[data-ghosts] [data-ghost="drop:1"]').click();
  await expect(async () => expect(await savedSets(page)).toEqual(["w d w"])).toPass();
  await undo.click();
  await expect(cell(0, "kg")).toHaveText(was);
});

test("The dock stays on its set as the timeline changes around it, and so does ↺ (#538)", async ({ page }) => {
  await squatAgain(page);
  const { rows, panel, cell } = squat(page);
  const more = panel.locator('[data-fast="kg+"]');
  const docked = panel.locator("[data-dock-set]");
  const ghost = async (row: number, id: string) => {
    await hold(page, cell(row, "kg"));
    await page.locator(`[data-ghosts] [data-ghost="${id}"]`).click();
  };
  const undoChange = () => page.locator(".toast").getByRole("button", { name: "Undo", exact: true }).click();

  await rows.nth(2).locator("[data-cell]").nth(1).click();
  await ghost(2, "drop:1");
  await expect(rows.nth(1)).toHaveAttribute("data-docked", "");
  const was = (await cell(1, "kg").textContent())!;
  await more.click();
  await expect(cell(1, "kg")).not.toHaveText(was);
  const picked = (await cell(1, "kg").textContent())!;

  // The drop set moved under set 2, and back: the dock is on it all along, and ↺ still takes the pick back.
  await ghost(1, "drop:2");
  await expect(async () => expect(await savedSets(page)).toEqual(["w w d"])).toPass();
  await expect(rows.nth(2)).toHaveAttribute("data-docked", "");
  await undoChange();
  await expect(async () => expect(await savedSets(page)).toEqual(["w d w"])).toPass();
  await expect(rows.nth(1)).toHaveAttribute("data-docked", "");
  await expect(cell(1, "kg")).toHaveText(picked);
  await panel.locator("[data-dock-undo]").click();
  await expect(cell(1, "kg")).toHaveText(was);

  // A set above it goes, and comes back.
  await rows.nth(2).locator("[data-cell]").nth(1).click();
  await expect(docked).toHaveText("Set 2 of 3");
  await ghost(1, "delete");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toHaveAttribute("data-docked", "");
  await undoChange();
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(2)).toHaveAttribute("data-docked", "");

  // Its own set goes: the dock is on the set to do until that is undone.
  await ghost(2, "delete");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveAttribute("data-docked", "");
  await undoChange();
  await expect(rows.nth(2)).toHaveAttribute("data-docked", "");
});

test("The keys show the set's own number once a move makes it a drop set, and once that is undone, not what was typed before", async ({ page }) => {
  await squatAgain(page);
  const { rows, panel, cell } = squat(page);
  const typed = panel.locator('[data-cell-num="kg"] .figure');
  await rows.nth(2).locator("[data-cell]").nth(1).click();
  await panel.getByRole("radio", { name: "Keys" }).click();
  await tapKeys(panel, "80");
  await expect(cell(2, "kg")).toContainText("80");

  await hold(page, cell(2, "kg"));
  await page.locator('[data-ghosts] [data-ghost="drop:1"]').click();
  await expect(rows.nth(1)).toHaveAttribute("data-docked", "");
  await expect(cell(1, "kg")).not.toContainText("80");
  await expect(typed).not.toHaveText("80");
  await tapKeys(panel, "45");
  await expect(cell(1, "kg")).toContainText("45");

  await page.locator(".toast").getByRole("button", { name: "Undo", exact: true }).click();
  await expect(rows.nth(2)).toHaveAttribute("data-docked", "");
  await expect(cell(2, "kg")).toContainText("80");
  await expect(typed).toHaveText("80");
});

test("The keys show the RIR a set taken to failure has, not the one typed before, and the next digit starts it again (#546)", async ({ page }) => {
  await squatAgain(page);
  const { rows, panel, cell } = squat(page);
  const shown = panel.locator('[data-cell-num="rir"] .figure');
  await rows.first().locator("[data-cell]").nth(1).click();
  await panel.getByRole("radio", { name: "Keys" }).click();
  await tapKeys(panel, ["next", "next", "2"]);
  await expect(cell(0, "rir")).toContainText("2");
  await expect(shown).toHaveText("2");

  await hold(page, cell(0, "kg"));
  await page.locator('[data-ghosts] [data-ghost="failure"]').click();
  await expect(cell(0, "rir")).toContainText("Failure");
  await expect(shown).toHaveText("0");
  await page.locator(".toast").getByRole("button", { name: "Undo", exact: true }).click();
  await expect(shown).toHaveText("2");

  await hold(page, cell(0, "kg"));
  await page.locator('[data-ghosts] [data-ghost="failure"]').click();
  await expect(shown).toHaveText("0");
  await tapKeys(panel, "3");
  await expect(shown).toHaveText("3");
  await expect(cell(0, "rir")).toContainText("3");
});

test("With only RIR missing, the pad's reps aren't grey", async ({ page }) => {
  await again(page, "pullups", "Pullups", { reps: 11 });
  const workout = page.getByRole("dialog", { name: "Workout" });
  await workout.locator('[data-set][data-exercise="pullups"]').first().locator("[data-cell]").nth(1).click();
  await expect(workout.locator("[data-effort-pad]")).toHaveAccessibleName(/^Reps and RIR: RIR not set, starts at 2 × \d+$/);
  await expect(workout.locator("[data-dock-log]")).toHaveText("Log set 1");
});

test("An RIR over 5 from last time reads as it is, and is what Log saves", async ({ page }) => {
  await again(page, "barbell-squat", "Barbell Squat", { kg: 65, reps: 6, rir: 7 });
  const { rows, panel, cell, strip, log } = squat(page);
  await rows.first().locator("[data-cell]").nth(1).click();
  await expect(strip("rir")).toHaveAttribute("aria-valuenow", "7");
  await expect(panel.locator('[data-fast="rir+"]')).toHaveAttribute("aria-disabled", "true");
  // A step down, and it can still go back up to 7.
  await panel.locator('[data-fast="rir-"]').click();
  await expect(strip("rir")).toHaveAttribute("aria-valuenow", "6");
  await expect(cell(0, "rir")).toContainText("6");
  await expect(strip("rir")).toHaveAttribute("aria-valuemax", "7");
  await panel.locator("[data-dock-undo]").click();
  await log.click();
  await expect(cell(0, "rir")).toContainText("7");

  // A set added now only suggests the 7: a step down keeps it in reach there too.
  await addToWorkout(page, "add-set");
  await rows.nth(3).locator("[data-cell]").nth(1).click();
  await expect(strip("rir")).toHaveAttribute("aria-valuenow", "7");
  await panel.locator('[data-fast="rir-"]').click();
  await expect(cell(3, "rir")).toContainText("6");
  await expect(strip("rir")).toHaveAttribute("aria-valuemax", "7");
});

test.describe("on a slow connection", () => {
  // Else the service worker makes the request, and WebKit doesn't let a test hold that one back.
  test.use({ serviceWorkers: "block" });

  test("Last time's numbers reach a dock that was open before they came", async ({ page }) => {
    await squatAgain(page);
    const { rows, panel, cell, strip, log } = squat(page);
    await expect(rows.first()).toBeVisible();
    let arrive = () => {};
    const arrived = new Promise<void>((resolve) => { arrive = resolve; });
    await page.route("**/api/workouts/previous?**", async (route) => {
      await arrived;
      await route.continue();
    });
    // The workout is on the phone, so after a reload it's there before last time's numbers are.
    await page.reload();
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await rows.first().locator("[data-cell]").nth(1).click();
    await panel.getByRole("radio", { name: "Strips" }).click();
    await expect(log).toHaveText("Log set 1 · empty");
    arrive();
    await expect(log).toHaveText("Log set 1");
    const kg = (await strip("kg").getAttribute("aria-valuenow"))!;
    expect(Number(kg)).toBeGreaterThanOrEqual(60);
    await log.click();
    await expect(cell(0, "kg")).toContainText(kg);
  });
});
