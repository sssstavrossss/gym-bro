import { expect, test, type Page } from "@playwright/test";
import { pick, setRow } from "./dial";
import { addToWorkout, dragMode, menu } from "./timeline";

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });
// The drags and the menus of drag mode (README *Ghosts*): taps are the default.
test.beforeEach(({ page }) => dragMode(page));

async function setup(page: Page): Promise<string> {
  const oid = `e2e-quick-add-${Date.now()}-${test.info().project.name}`;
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


/** Clock times and their calendar days on the device, each so many minutes from now, read in one go. */
async function local(page: Page, ...offsets: number[]) {
  return page.evaluate((list) => {
    const base = Date.now() - (Date.now() % 60_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    return list.map((offset) => {
      const at = new Date(base + offset * 60_000);
      return { day: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`, time: `${pad(at.getHours())}:${pad(at.getMinutes())}` };
    });
  }, offsets);
}

test("Quick start: the workout starts now on its timeline, an empty one closes to nothing, and one done earlier gets its own times", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  await page.goto("/train");
  await expect(page.locator("[data-start-workout]")).toContainText("Quick start");

  // + opens the workout on its timeline, empty, with + Exercise and End: its clock waits for the first set.
  await page.getByRole("button", { name: "Empty workout" }).click();
  const workout = page.getByRole("dialog", { name: "Workout", exact: true });
  const chip = workout.locator("[data-workout-times-chip]");
  await expect(chip).toHaveText(/Set start$/);
  await expect(workout.locator("[data-workout-status]")).toHaveText("Starts with your first set");
  await expect(workout.getByText("Starts with the first set")).toBeVisible();
  // Nothing to end yet: the big button says what starts it.
  await expect(workout.locator("[data-workout-end-now]")).toHaveCount(0);
  await expect(workout.locator("[data-workout-wait]")).toHaveText(/Tick a set to start/);
  // Under it the tray already suggests exercises (README *Tray*), so it isn't blank.
  await expect(page.locator("[data-tray-pick]").first()).toBeVisible();
  // + Exercise opens the picker; nothing grabs focus there, so no keyboard comes up. ⌄ puts it away.
  await addToWorkout(page, "add-exercise");
  const add = page.getByRole("dialog", { name: "Add exercise" });
  await expect(add.getByLabel("Search exercises")).not.toBeFocused();
  await add.locator("[data-picker-close]").click();
  await expect(add).toHaveCount(0);
  await expect(workout.locator("[data-timeline-add]")).toBeVisible();
  // Hidden with nothing added, it goes quietly: Train shows Quick start again, not a workout in progress.
  await workout.getByRole("button", { name: "Hide the workout" }).click();
  await expect(workout).toHaveCount(0);
  await expect(page.locator("[data-workout-card]")).toHaveCount(0);
  await expect(page.locator("[data-start-workout]")).toBeVisible();

  // Again, this time moving the start back 90 minutes before adding anything.
  await page.getByRole("button", { name: "Empty workout" }).click();
  await chip.click();
  const live = workout.locator("[data-workout-times]");
  const [start, end, later] = await local(page, -90, -30, 30);
  await live.getByLabel("Day it started").fill(start.day);
  await live.getByLabel("Time it started").fill(start.time);
  await expect(chip).toHaveText(`${start.time} – now`);
  await addToWorkout(page, "add-exercise");
  await add.getByLabel("Search exercises").fill("barbell squat");
  await add.getByRole("button", { name: "Add Barbell Squat", exact: true }).click();

  // The squat opens on the timeline, on its first set to do.
  await expect(setRow(workout, "barbell-squat", 0)).toHaveAttribute("data-set-state", "now");
  await pick(page, workout.getByLabel("Set 1, kg"), 80);
  await pick(page, workout.getByLabel("Set 1, Reps"), 5);
  await workout.getByRole("button", { name: "Set 1 done" }).click();
  await expect(setRow(workout, "barbell-squat", 1)).toHaveAttribute("data-set-state", "now");

  // The start held, and the chip opens the same card.
  await expect(chip).toHaveText(`${start.time} – now`);

  // It ended an hour after it started: End says when, and saves that.
  await chip.click();
  await live.getByLabel("Still going. Set when it ended").fill(end.time);
  await expect(chip).toHaveText(`${start.time} – ${end.time}`);
  // × beside the end takes it back: still going.
  await live.getByRole("button", { name: "Still going: clear the end" }).click();
  await expect(chip).toHaveText(`${start.time} – now`);
  await live.getByLabel("Still going. Set when it ended").fill(end.time);
  await expect(chip).toHaveText(`${start.time} – ${end.time}`);
  const endNow = workout.locator("[data-workout-end-now]");
  await expect(endNow).toHaveText(`End at ${end.time}`);

  // A time later than now is refused, and the workout keeps what it had.
  await live.getByLabel("Time it ended").fill(later.time);
  await expect(live.locator("[data-times-problem]")).toHaveText(/later than now|after the start/);
  await expect(endNow).toHaveText(`End at ${end.time}`);
  await live.getByLabel("Time it ended").fill(end.time);

  await endNow.click();
  await workout.getByRole("alertdialog").getByRole("button", { name: "End workout" }).click();
  await page.getByRole("dialog", { name: "Workout done" }).getByRole("button", { name: "Done", exact: true }).click();

  const list = await page.request.get(`/api/workouts?from=${start.day}&to=${end.day}`, { headers: headers(oid) });
  const rows = (await list.json()).workouts;
  expect(rows).toHaveLength(1);
  const saved = await (await page.request.get(`/api/workouts/${rows[0].id}`, { headers: headers(oid) })).json();
  expect(saved.date).toBe(start.day);
  expect(Math.round((Date.parse(saved.endedAt) - Date.parse(saved.startedAt)) / 60_000)).toBe(60);
});

test("The timeline: the set to do, numbers that carry on, a done set corrected, and one more after the last", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await addToWorkout(page, "add-exercise");
  const add = page.getByRole("dialog", { name: "Add exercise" });
  await add.getByLabel("Search exercises").fill("barbell squat");
  await add.getByRole("button", { name: "Add Barbell Squat", exact: true }).click();

  const workout = page.getByRole("dialog", { name: "Workout", exact: true });
  const squat = (index: number) => setRow(workout, "barbell-squat", index);
  await expect(squat(0)).toHaveAttribute("data-set-state", "now");
  await expect(squat(2)).toHaveAttribute("data-set-state", "next");

  // A number picked for the set to do carries on to the sets after it.
  await pick(page, squat(0).getByLabel("Set 1, kg"), 100);
  await pick(page, squat(0).getByLabel("Set 1, Reps"), 5);
  await expect(squat(2).getByLabel("Set 3, kg")).toHaveText(/^100\s?kg$/);
  await workout.getByRole("button", { name: "Set 1 done" }).click();
  await expect(squat(0)).toHaveAttribute("data-done", "");
  await expect(squat(0).getByLabel("Set 1, Reps")).toHaveText("5");
  // Logging starts the rest, on the rail before the next set; its ✓ ends it, in place.
  await expect(workout.locator("[data-rest]")).toBeVisible();
  await workout.locator("[data-rest-skip]").click();
  await expect(workout.locator("[data-rest]")).toHaveAttribute("data-rest", "over");

  // Stepping up on set 2 takes set 3 with it, not set 1.
  await expect(squat(1)).toHaveAttribute("data-set-state", "now");
  await pick(page, squat(1).getByLabel("Set 2, kg"), 102.5);
  await expect(squat(2).getByLabel("Set 3, kg")).toHaveText(/^102.5\s?kg$/);
  await workout.getByRole("button", { name: "Set 2 done" }).click();

  // A done set is corrected in place, and nothing else changes.
  await pick(page, squat(0).getByLabel("Set 1, Reps"), 6);
  await expect(squat(0).getByLabel("Set 1, Reps")).toHaveText("6");
  // Set 3 is the set to do now: the same line, a touch bigger, with its ✓.
  await expect(squat(2).getByLabel("Set 3, Reps")).toHaveText("5");
  await expect(squat(2).locator("[data-log-set]")).toBeVisible();

  // A done set's node on the rail unticks it, and ticks it again.
  const node = workout.locator('[data-set-node="barbell-squat-1"]');
  await node.click();
  await expect(squat(1)).toHaveAttribute("data-set-state", "now");
  await expect(squat(2)).not.toHaveAttribute("data-set-state", "now");
  await node.click();
  await expect(squat(1)).toHaveAttribute("data-done", "");
  await workout.locator("[data-rest-skip]").click();

  // Held and let go (or right clicked), a set's actions stay up: Copy adds the same numbers after it, Delete takes it
  // out, with Undo. A hold never selects text (iOS selected the whole sheet behind the menu): not on the list, nor
  // anywhere while they're up.
  expect(await squat(2).evaluate((row) => !row.dispatchEvent(new Event("selectstart", { bubbles: true, cancelable: true })))).toBe(true);
  await squat(2).click({ button: "right" });
  await expect(menu(page).locator('[data-menu-item="delete"]')).toBeEnabled();
  expect(await page.evaluate(() => !document.body.dispatchEvent(new Event("selectstart", { bubbles: true, cancelable: true })))).toBe(true);
  await page.evaluate(() => window.getSelection()?.selectAllChildren(document.body));
  await expect.poll(() => page.evaluate(() => window.getSelection()?.isCollapsed ?? true)).toBe(true);
  await menu(page).locator('[data-menu-item="duplicate"]').click();
  await expect(workout.locator('[data-set][data-exercise="barbell-squat"]')).toHaveCount(4);
  await expect(squat(3).getByLabel("Set 4, kg")).toHaveText(/^102.5\s?kg$/);
  await squat(3).click({ button: "right" });
  await menu(page).locator('[data-menu-item="delete"]').click();
  await expect(workout.locator('[data-set][data-exercise="barbell-squat"]')).toHaveCount(3);
  await page.locator(".toast.front").filter({ hasText: "Set 4 deleted" }).getByRole("button", { name: "Undo" }).click();
  await expect(workout.locator('[data-set][data-exercise="barbell-squat"]')).toHaveCount(4);
  await squat(3).click({ button: "right" });
  await menu(page).locator('[data-menu-item="delete"]').click();
  await expect(workout.locator('[data-set][data-exercise="barbell-squat"]')).toHaveCount(3);
  await workout.getByRole("button", { name: "Set 3 done" }).click();

  // Done, it folds to its heading. The timeline's + adds a set to it, offering the set before's numbers.
  const heading = workout.locator('[data-workout-exercise="barbell-squat"]');
  await expect(heading).not.toHaveAttribute("data-open");
  await addToWorkout(page, "add-set");
  await expect(heading).toHaveAttribute("data-open", "");
  await expect(squat(3)).toHaveAttribute("data-set-state", "now");
  await expect(squat(3).getByLabel("Set 4, kg")).toHaveText(/^102.5\s?kg$/);
  await workout.getByRole("button", { name: "Set 4 done" }).click();
  await expect(heading).toContainText("100 × 6, 102.5 × 5, 102.5 × 5, 102.5 × 5");
  await expect(heading).not.toHaveAttribute("data-open");
  await workout.locator("[data-workout-end-now]").click();
  await page.getByRole("dialog", { name: "Workout done" }).getByRole("button", { name: "Done", exact: true }).click();
  const today = await page.evaluate(() => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()));
  const saved = (await (await page.request.get(`/api/workouts?from=${today}&to=${today}`, { headers: headers(oid) })).json()).workouts;
  expect(saved[0]).toMatchObject({ exercises: ["barbell-squat"], sets: 4 });
});
