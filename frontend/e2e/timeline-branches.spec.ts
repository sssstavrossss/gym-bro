import { expect, test, type Page } from "@playwright/test";
import { pick, setRow } from "./dial";
import { addToWorkout, dragMode, exerciseMenu, menu } from "./timeline";

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });
// The drags and the menus of drag mode (README *Ghosts*): taps are the default.
test.beforeEach(({ page }) => dragMode(page));

async function setup(page: Page): Promise<string> {
  const oid = `e2e-branches-${Date.now()}-${test.info().project.name}`;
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

test("each exercise branches off the main line with its own + Set, and a superset's two branches join before they merge", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await addToWorkout(page, "add-exercise");
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  await adding.getByLabel("Search exercises").fill("barbell bench press");
  await adding.getByRole("button", { name: "Add Barbell Bench Press - Medium Grip", exact: true }).click();

  const workout = page.getByRole("dialog", { name: "Workout" });
  const benchId = "barbell-bench-press-medium-grip";
  const rowId = "bent-over-barbell-row";
  const bench = "Barbell Bench Press - Medium Grip";

  // One exercise: a branch with its own + at the end. Still going, it keeps its own line: its merge is open, no node.
  await expect(workout.locator(`[data-workout-exercise="${benchId}"][data-open]`)).toBeVisible();
  await expect(workout.locator('[data-row^="merge:"]')).toHaveCount(1);
  await expect(workout.locator('[data-row^="merge:"]')).toHaveClass(/\bopen\b/);
  await expect(workout.locator('[data-row="start"]')).toContainText("Starts with the first set");
  await expect(workout.locator('[data-row^="ex:"]')).toHaveClass(/\bl1\b/);
  const plus = workout.locator("[data-branch-add]");
  await expect(plus).toHaveCount(1);
  await expect(plus).toHaveAccessibleName(`Add a set to ${bench}`);
  const benchSets = workout.locator(`[data-set][data-exercise="${benchId}"]`);
  const before = await benchSets.count();
  await plus.click();
  await expect(benchSets).toHaveCount(before + 1);
  await expect(page.locator(".toast.front").filter({ hasText: `Added a set · ${bench}` })).toBeVisible();

  // A second exercise joins it as a superset: two branches, each with its +, that join at a knot, then merge.
  await addToWorkout(page, "add-exercise");
  await adding.getByLabel("Search exercises").fill("bent over barbell row");
  await adding.getByRole("button", { name: "Add Bent Over Barbell Row", exact: true }).click();
  await expect(workout.locator(`[data-workout-exercise="${rowId}"][data-open]`)).toBeVisible();
  await exerciseMenu(page, rowId);
  await menu(page).locator('[data-menu-item="superset"]').click();
  await expect(menu(page)).toHaveCount(0);
  await expect(workout.locator("[data-superset]")).toHaveCount(1);
  await expect(workout.locator('[data-row^="knot:"]')).toHaveCount(1);
  await expect(workout.locator('[data-row^="merge:"]')).toHaveCount(1);
  await expect(plus).toHaveCount(2);
  await expect(workout.locator('[data-row^="addset:"]')).toHaveText(["Set · A", "Set · B"]);
  // The superset's rows sit further in, past its second branch.
  const pad = (selector: string) => workout.locator(selector).first().evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft));
  expect(await pad('[data-row^="ex:"].l2')).toBeGreaterThan(await pad('[data-row="add"]'));

  const rowSets = workout.locator(`[data-set][data-exercise="${rowId}"]`);
  const rowsBefore = await rowSets.count();
  await workout.getByRole("button", { name: "Add a set to Bent Over Barbell Row" }).click();
  await expect(rowSets).toHaveCount(rowsBefore + 1);

  // Finished and opened again from the history, a past workout has no + on its branches.
  const bench1 = setRow(workout, benchId, 0);
  await pick(page, bench1.getByLabel("Set 1, kg", { exact: true }), 60);
  await pick(page, bench1.getByLabel("Set 1, Reps", { exact: true }), 8);
  await bench1.getByRole("button", { name: "Set 1 done" }).click();
  await workout.getByRole("button", { name: /^End now/ }).click();
  await workout.getByRole("alertdialog").getByRole("button", { name: "End workout" }).click();
  await page.getByRole("dialog", { name: "Workout done" }).getByRole("button", { name: "Done", exact: true }).click();
  const today = await page.evaluate(() => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()));
  const list = (await (await page.request.get(`/api/workouts?from=${today}&to=${today}`, { headers: headers(oid) })).json()).workouts;
  expect(list).toHaveLength(1);
  await page.locator(`[data-workout-row="${list[0].id}"]`).click();
  // History opens the workout on its summary; Edit goes on to its editor.
  await page.locator("[data-done-edit]").click();
  const sheet = page.getByRole("dialog", { name: "Edit workout" });
  await expect(sheet.locator('[data-row^="merge:"]').first()).toBeAttached();
  await expect(sheet.locator("[data-branch-add]")).toHaveCount(0);
  // A past workout's branches all come back, and it ends on its own node with its time, above the +.
  await expect(sheet.locator('[data-row^="merge:"].open')).toHaveCount(0);
  await expect(sheet.locator("[data-timeline-start]")).toContainText("started");
  await expect(sheet.locator("[data-timeline-end]")).toHaveText(/^Ended \d{1,2}:\d{2} · \d+ min$/);
  const rows = await sheet.locator("[data-row]").evaluateAll((els) => els.map((el) => el.getAttribute("data-row")));
  expect(rows.slice(-2)).toEqual(["end", "add"]);
});

test("each exercise leaves the main line at its own badge, and what's done is in the accent", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  const workout = page.getByRole("dialog", { name: "Workout" });
  for (const [query, name] of [["barbell bench press", "Barbell Bench Press - Medium Grip"], ["rowing stationary", "Rowing, Stationary"]]) {
    await addToWorkout(page, "add-exercise");
    await adding.getByLabel("Search exercises").fill(query);
    await adding.getByRole("button", { name: `Add ${name}`, exact: true }).click();
  }
  const benchId = "barbell-bench-press-medium-grip";

  // A badge per exercise: its type's icon and its place, filled for the one under way, an outline for the one ahead.
  const badges = workout.locator("[data-exercise-badge]");
  await expect(badges).toHaveCount(2);
  await expect(badges.nth(0)).toHaveAttribute("data-exercise-badge", "1");
  await expect(badges.nth(0)).toHaveAttribute("data-kind", "dumbbell");
  await expect(badges.nth(0)).toHaveClass(/\bon\b/);
  await expect(badges.nth(1)).toHaveAttribute("data-exercise-badge", "2");
  await expect(badges.nth(1)).toHaveAttribute("data-kind", "pulse");
  await expect(badges.nth(1)).not.toHaveClass(/\bon\b/);
  await expect(badges.nth(0)).toContainText("1");

  // The start stands alone: the badge sits on the main line between it and the exercise's photo.
  const start = await workout.locator('[data-node="start"]').boundingBox();
  const badge = await badges.nth(0).boundingBox();
  const photo = await workout.locator(`[data-exercise-menu="${benchId}"] .node`).boundingBox();
  expect(start && badge && photo).toBeTruthy();
  expect(badge!.y).toBeGreaterThan(start!.y + start!.height);
  expect(badge!.y + badge!.height).toBeLessThan(photo!.y);
  expect(Math.abs(badge!.x + badge!.width / 2 - (start!.x + start!.width / 2))).toBeLessThan(2);

  // With an accent, a set ticked off is filled with it, like the badge.
  await page.evaluate(() => { document.documentElement.dataset.accent = "glacier"; });
  const set1 = setRow(workout, benchId, 0);
  await pick(page, set1.getByLabel("Set 1, kg", { exact: true }), 60);
  await pick(page, set1.getByLabel("Set 1, Reps", { exact: true }), 8);
  await set1.getByRole("button", { name: "Set 1 done" }).click();
  const fill = (selector: string) => workout.locator(selector).first().evaluate((el) => getComputedStyle(el).backgroundColor);
  const accent = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.background = "var(--color-action)";
    document.body.append(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return colour;
  });
  await expect(workout.locator('[data-row^="set:"].done')).toHaveCount(1);
  await expect.poll(() => fill('[data-row^="set:"].done .node')).toBe(accent);
  expect(await fill("[data-exercise-badge].on")).toBe(accent);
});
