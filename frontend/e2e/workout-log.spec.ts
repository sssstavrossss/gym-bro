import { expect, test, type Page } from "@playwright/test";
import { pick, setRow } from "./dial";
import { addToWorkout, closeMenu, dragMode, exerciseMenu, fromExerciseMenu } from "./timeline";

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });
// The drags and the menus of drag mode (README *Ghosts*): taps are the default.
test.beforeEach(({ page }) => dragMode(page));

async function setup(page: Page): Promise<string> {
  const oid = `e2e-workout-log-${Date.now()}-${test.info().project.name}`;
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

test("A workout: start it, add an exercise, tick off sets, rest, finish, and see it saved", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  await page.goto("/train");

  await page.getByRole("button", { name: "Empty workout" }).click();
  // Quick start opens the workout on its timeline; + Exercise opens Add exercise.
  await addToWorkout(page, "add-exercise");
  const sheet = page.getByRole("dialog", { name: "Add exercise" });
  await expect(sheet).toBeVisible();
  await sheet.getByLabel("Search exercises").fill("barbell bench press");
  await sheet.getByRole("button", { name: "Add Barbell Bench Press - Medium Grip" }).click();

  // New to this exercise: three empty sets on the timeline, no "last time", the first to do.
  const workout = page.getByRole("dialog", { name: "Workout" });
  const id = "barbell-bench-press-medium-grip";
  const bench = (index: number) => setRow(workout, id, index);
  const heading = workout.locator(`[data-workout-exercise="${id}"]`);
  // Its photo on the rail opens its menu: what to know about it, and what can be done with it.
  await expect(await exerciseMenu(page, id)).toContainText("First time");
  await closeMenu(page);
  await expect(workout.locator(`[data-set][data-exercise="${id}"]`)).toHaveCount(3);
  await expect(bench(0)).toHaveAttribute("data-set-state", "now");
  // The exercise is under way, so the main line is solid from Start down to its badge, where its branch leaves.
  await expect.poll(() => workout.evaluate((el) => {
    const rail = el.querySelector<SVGSVGElement>(".rail");
    const fork = el.querySelector<HTMLElement>('[data-node^="fork:"]');
    const main = [...el.querySelectorAll<SVGPathElement>(".rail path.done.lane0")].map((path) => path.getBBox());
    if (!rail || !fork || !main.length) return null;
    const box = fork.getBoundingClientRect();
    const at = box.top + box.height / 2 - rail.getBoundingClientRect().top;
    return main.some((line) => Math.abs(line.y + line.height - at) < 1.5);
  })).toBe(true);

  await pick(page, workout.getByLabel("Set 1, kg"), 60);
  await pick(page, workout.getByLabel("Set 1, Reps"), 10);
  await workout.getByRole("button", { name: "Set 1 done" }).click();
  await expect(bench(0)).toHaveAttribute("data-done", "");
  // The next set offers the same numbers, and logging it takes them.
  await expect(bench(1).getByLabel("Set 2, kg")).toHaveText(/^60\s?kg$/);
  await workout.getByRole("button", { name: "Set 2 done" }).click();
  await expect(bench(2)).toHaveAttribute("data-set-state", "now");

  // A barbell press rests 3:00, on the rail before the next set; its ✓ ends it, in place, with nothing left to tap.
  const rest = workout.locator("[data-rest]");
  await expect(rest.getByRole("timer")).toHaveText(/^(3:00|2:5\d)$/);
  await rest.locator("[data-rest-skip]").click();
  await expect(rest).toHaveAttribute("data-rest", "over");
  await expect(rest.getByRole("timer")).toHaveText("0:00");
  await expect(rest.locator("[data-rest-skip]")).toHaveCount(0);
  await expect(workout.locator("[data-workout-status]")).toContainText("2 of 3 sets");
  await expect(heading).toContainText("2 of 3 · 60 kg × 10, 10");

  // Closing keeps it going; Train offers to resume it, also after a reload.
  await workout.getByRole("button", { name: "Hide the workout" }).click();
  await page.reload();
  await page.getByRole("button", { name: "Resume", exact: true }).click();

  // End now asks about the set not ticked off, then leaves it out.
  await workout.getByRole("button", { name: /^End now/ }).click();
  await expect(workout.getByRole("alertdialog")).toContainText("1 set isn't ticked off");
  await workout.getByRole("alertdialog").getByRole("button", { name: "End workout" }).click();

  const done = page.getByRole("dialog", { name: "Workout done" });
  await expect(done.locator("[data-workout-summary]")).toContainText("1,200 kg");
  await expect(done.locator("[data-workout-summary]")).toContainText("60 kg × 10, 10");
  await done.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("button", { name: "Empty workout" })).toBeVisible();

  const today = await page.evaluate(() => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()));
  const list = await page.request.get(`/api/workouts?from=${today}&to=${today}`, { headers: headers(oid) });
  const saved = (await list.json()).workouts;
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ exercises: ["barbell-bench-press-medium-grip"], sets: 2, volumeKg: 1200 });

  // Next time, the exercise starts with last time's two sets, and last time above them.
  await page.getByRole("button", { name: "Empty workout" }).click();
  // Quick start opens the workout on its timeline; + Exercise opens Add exercise.
  await addToWorkout(page, "add-exercise");
  await page.getByRole("dialog", { name: "Add exercise" }).getByLabel("Search exercises").fill("barbell bench press");
  await page.getByRole("dialog", { name: "Add exercise" }).getByRole("button", { name: "Add Barbell Bench Press - Medium Grip" }).click();
  await expect(workout.locator(`[data-set][data-exercise="${id}"]`)).toHaveCount(2);
  await expect((await exerciseMenu(page, id)).locator("[data-last-time]")).toContainText("60 kg × 10, 10");
  await closeMenu(page);
  // Every set reached the top of the range, so the first set offers 2.5 kg more, with the reps 10 at 60 kg makes
  // likely at 62.5.
  await expect(bench(0).getByLabel("Set 1, kg")).toHaveText(/^62.5\s?kg$/);
  await expect(bench(0).getByLabel("Set 1, Reps")).toHaveText(/8$/);

  // The how-to opens over the workout, and Esc goes back to it.
  await fromExerciseMenu(page, id, "how-to");
  await expect(page.getByRole("dialog", { name: "Barbell Bench Press - Medium Grip", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Barbell Bench Press - Medium Grip", exact: true })).toHaveCount(0);
  await expect(heading).toBeVisible();

  // The how-to's other half is its numbers, with last time's workout; over the workout being logged, it doesn't open.
  await fromExerciseMenu(page, id, "how-to");
  const numbers = page.getByRole("dialog", { name: "Barbell Bench Press - Medium Grip", exact: true });
  await expect(numbers.getByRole("radio", { name: "How to" })).toHaveAttribute("aria-checked", "true");
  await numbers.getByRole("radio", { name: "Numbers" }).click();
  await expect(numbers.locator("[data-exercise-workouts] [data-workout]")).toHaveCount(1);
  await expect(numbers.locator("[data-exercise-workouts]")).toContainText("60 × 10 · 10");
  await expect(numbers.locator("[data-exercise-workouts] button[data-workout]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(heading).toBeVisible();

  // Discard throws it away, with Undo.
  await workout.getByRole("button", { name: "Discard" }).click();
  await expect(page.getByRole("button", { name: "Empty workout" })).toBeVisible();
  await page.locator(".toast.front").filter({ hasText: "Workout discarded" }).getByRole("button", { name: "Undo" }).click();
  await expect(page.locator("[data-workout-card]")).toBeVisible();
});

test("End saves a drop set whose set isn't ticked off as a working set, so it doesn't follow the warm-up (#454)", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await addToWorkout(page, "add-exercise");
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  await adding.getByLabel("Search exercises").fill("barbell bench press");
  await adding.getByRole("button", { name: "Add Barbell Bench Press - Medium Grip" }).click();
  const workout = page.getByRole("dialog", { name: "Workout" });
  const id = "barbell-bench-press-medium-grip";
  await expect(workout.locator(`[data-set][data-exercise="${id}"]`)).toHaveCount(3);
  // A warm-up, set 1 and its drop set.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((each) => each.startsWith("gymbro-workout:"))!;
    const draft = JSON.parse(localStorage.getItem(key)!);
    const set = (type: string, kg: number, reps: number) => ({ type, kg, reps, rir: null, seconds: null, metres: null, doneAt: null });
    draft.exercises[0].sets = [set("warmup", 40, 10), set("working", 80, 8), set("drop", 60, 10)];
    localStorage.setItem(key, JSON.stringify(draft));
  });
  await page.reload();
  await page.getByRole("button", { name: /^(Open|Resume)$/ }).first().click();
  await expect(workout.locator(`[data-set][data-exercise="${id}"]`)).toHaveCount(3);

  // The warm-up and the drop set ticked off, set 1 not: End leaves set 1 out.
  await workout.getByRole("button", { name: "Warm-up set done" }).click();
  await workout.getByRole("button", { name: "Drop set done" }).click();
  await workout.getByRole("button", { name: /^End now/ }).click();
  await expect(workout.getByRole("alertdialog")).toContainText("1 set isn't ticked off");
  await workout.getByRole("alertdialog").getByRole("button", { name: "End workout" }).click();
  await expect(page.getByRole("dialog", { name: "Workout done" })).toBeVisible();

  const today = await page.evaluate(() => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()));
  const [saved] = (await (await page.request.get(`/api/workouts?from=${today}&to=${today}`, { headers: headers(oid) })).json()).workouts;
  const detail = await (await page.request.get(`/api/workouts/${saved.id}`, { headers: headers(oid) })).json();
  expect(detail.sets.map((set: { type: string; kg: number }) => [set.type, set.kg])).toEqual([["warmup", 40], ["working", 60]]);
});

test("History: open a past workout to edit it, delete it with Undo, and log one afterwards", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  const { zone, today } = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    return { zone, today: new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()) };
  });
  const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  // Ids are global, so each run makes its own.
  const id = crypto.randomUUID();
  const set = (kg: number, reps: number) => ({ exerciseId: "barbell-squat", block: 0, type: "working", kg, reps, doneAt: `${yesterday}T17:00:00Z` });
  const put = await page.request.put(`/api/workouts/${id}`, {
    headers: headers(oid),
    data: { date: yesterday, timeZone: zone, sets: [set(100, 5), set(100, 5)] },
  });
  expect(put.status(), await put.text()).toBe(201);

  await page.goto("/train");
  const history = page.locator("[data-workout-history]");
  const row = history.locator(`[data-workout-row="${id}"]`);
  await expect(row).toContainText("Barbell Squat · 2 sets · 1,000 kg");

  // Opened from the history, it shows on its summary; Edit goes on to edit it: untick a set and save.
  await row.click();
  const review = page.getByRole("dialog", { name: "Workout" });
  await expect(review.locator("[data-workout-summary]")).toContainText("100 kg × 5, 5");
  await review.locator("[data-done-edit]").click();
  const sheet = page.getByRole("dialog", { name: "Edit workout" });
  await expect(sheet.locator("[data-past-workout]")).toBeVisible();
  await expect(sheet.locator("[data-past-status]")).toHaveText("Done before · 2 of 2 sets ticked");
  await sheet.getByRole("button", { name: "Set 2 done" }).click();
  await expect(sheet.locator("[data-past-foot]")).toHaveText("1 not ticked is left out");
  await expect(sheet.locator("[data-past-save]")).toHaveText("Save 1 set to History");
  await sheet.locator("[data-past-save]").click();
  await expect(sheet).toHaveCount(0);
  await expect(row).toContainText("Barbell Squat · 1 set · 500 kg");

  // Delete, then Undo brings it back under the same id.
  await row.click();
  await page.locator("[data-done-edit]").click();
  await page.getByRole("dialog", { name: "Edit workout" }).getByRole("button", { name: "Delete" }).click();
  await expect(row).toHaveCount(0);
  await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  await expect(row).toContainText("1 set");

  // Log past: a new workout on a day of your choosing. It opens on its timeline, saying what it is; its + opens Add
  // exercise.
  await history.getByRole("button", { name: "Log past" }).click();
  const log = page.getByRole("dialog", { name: "Log a workout" });
  await expect(log.locator("[data-past-status]")).toHaveText("Done before · tick the sets you did");
  await expect(log.locator("[data-past-foot]")).toHaveText("Add what you did, or copy a day");
  await log.locator("[data-timeline-add]").click();
  const add = page.getByRole("dialog", { name: "Add exercise" });
  // Only the exercises scroll, like Add food: the sheet itself has nothing to scroll, and each muscle group's page
  // scrolls on its own under the search and both rows of chips.
  await expect(add.locator("[data-exercise]:visible").nth(12)).toBeVisible();
  // Measured from the sheet body in one go, since the sheet may still be sliding up.
  const headOffset = () => add.evaluate((d) => Math.round(d.querySelector("[data-exercise-head]")!.getBoundingClientRect().top - d.querySelector(".sheet-body")!.getBoundingClientRect().top));
  const top = await headOffset();
  const sheetBody = await add.locator(".sheet-body").evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight }));
  expect(sheetBody.scroll, "the sheet scrolls, dragging the search and chips with it").toBeLessThanOrEqual(sheetBody.client);
  const allPage = add.locator('[data-exercise-page="all"]');
  await allPage.evaluate((el) => { el.scrollTop = 800; });
  await expect.poll(() => allPage.evaluate((el) => el.scrollTop)).toBeGreaterThan(400);
  expect(await headOffset()).toBe(top);
  await expect(add.getByLabel("Search exercises")).toBeInViewport();
  await add.getByLabel("Search exercises").fill("plank");
  await add.locator('[data-exercise="plank"]:visible').click();
  await log.getByLabel("Day of the workout").fill(yesterday);
  await log.locator("[data-past-save]").click();
  await expect(log.getByRole("alert")).toHaveText("Tick off a set to save the workout.");
  // Its numbers are on the set dock, as in a live workout; Log ticks the set.
  await log.locator('[data-set][data-exercise="plank"]').first().locator("[data-cell]").first().click();
  const dock = log.locator("[data-set-panel]");
  await expect(dock.locator("[data-dock-name]")).toHaveText("Plank");
  await dock.getByRole("radio", { name: "Strips" }).click();
  await dock.locator('[data-dock-field="seconds"]').focus();
  await page.keyboard.type("100");
  await dock.locator("[data-dock-log]").click();
  await expect(log.locator('[data-set][data-exercise="plank"]').first()).toHaveAttribute("data-done", "");
  // It moves on to set 2, Save waiting under it, as End does; ⌄ puts it away.
  await expect(dock.locator("[data-dock-set]")).toHaveText("Set 2 of 3");
  await dock.locator("[data-dock-hide]").click();
  // Times are optional: from adds an hour to, and the line under says how long.
  await expect(log.locator("[data-past-minutes]")).toHaveText("Times are optional. With them, History shows how long it took.");
  await log.getByLabel("Time it started").fill("18:00");
  await expect(log.getByLabel("Time it ended")).toHaveValue("19:00");
  await expect(log.locator("[data-past-minutes]")).toHaveText("60 min");
  await expect(log.locator("[data-past-save]")).toHaveText("Save 1 set to History");
  await log.locator("[data-past-save]").click();
  await expect(log).toHaveCount(0);

  const list = await page.request.get(`/api/workouts?from=${yesterday}&to=${today}`, { headers: headers(oid) });
  const rows = (await list.json()).workouts;
  expect(rows.map((w: { exercises: string[]; date: string }) => [w.date, w.exercises[0]]).sort()).toEqual([[yesterday, "barbell-squat"], [yesterday, "plank"]].sort());
});
