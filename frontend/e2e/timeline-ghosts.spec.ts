import { expect, test, type Locator, type Page } from "@playwright/test";
import { addToWorkout, closeMenu, menu, savedSets, toTools } from "./timeline";

// The timeline's ghosts and Pause (README, *Logging a workout* → *Ghosts*, *Pause*): with taps the default, a held
// set, an exercise's ⋯ or a tool tapped shows every change in its own place; a tap does one, Cancel does nothing.
// Paused, the time holds and nothing can be ticked off, but everything can still be changed.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

async function setup(page: Page): Promise<void> {
  const oid = `e2e-ghosts-${Date.now()}-${test.info().project.name}`;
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
}

const BENCH = "barbell-bench-press-medium-grip";

async function benchWorkout(page: Page): Promise<Locator> {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await addToWorkout(page, "add-exercise");
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  await adding.getByLabel("Search exercises").fill("barbell bench press");
  await adding.getByRole("button", { name: "Add Barbell Bench Press - Medium Grip", exact: true }).click();
  const workout = page.getByRole("dialog", { name: "Workout" });
  await expect(workout.locator(`[data-set][data-exercise="${BENCH}"]`).first()).toBeVisible();
  return workout;
}

/** Holds a row still for longer than a hold takes, with the mouse, away from its ✓ and its numbers. */
async function hold(page: Page, row: Locator): Promise<void> {
  await row.scrollIntoViewIfNeeded();
  const box = (await row.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(650);
  await page.mouse.up();
}

const toast = (page: Page, text: string | RegExp) => page.locator(".toast").filter({ hasText: text });

test("taps change the timeline: a held set becomes what a ghost says, a tool's ghost adds a set to failure, Cancel changes nothing", async ({ page }) => {
  const workout = await benchWorkout(page);
  const sets = workout.locator(`[data-set][data-exercise="${BENCH}"]`);
  const count = await sets.count();
  const ghosts = page.locator("[data-ghosts]");

  // A set held: its ghosts, with the bar in the footer's row saying what's held.
  await hold(page, workout.locator('[data-row^="set:"]').first());
  await expect(ghosts).toBeVisible();
  await expect(page.locator("[data-ghost-say]")).toContainText("Tap what it becomes");
  await expect(ghosts.locator(".forkn").first()).toHaveText("1");
  await ghosts.locator('[data-ghost="copy"]').click();
  await expect(ghosts).toHaveCount(0);
  await expect(sets).toHaveCount(count + 1);
  await expect(toast(page, "Set copied")).toBeVisible();

  // A tool tapped: no drag, its ghosts. To failure adds one more set, at RIR 0.
  await toTools(page);
  await page.locator('[data-tool="failure"]').click();
  await expect(ghosts).toBeVisible();
  await ghosts.locator('[data-ghost^="addfail:"]').click();
  await expect(sets).toHaveCount(count + 2);
  await expect(sets.last()).toContainText("Failure");
  await expect(toast(page, "Set to failure added")).toBeVisible();

  // Undo puts it back as it was.
  await toast(page, "Set to failure added").getByRole("button", { name: "Undo" }).click();
  await expect(sets).toHaveCount(count + 1);

  // The Drop tool changes a set where it is, too: set 2 becomes a drop set of set 1.
  await page.locator('[data-tool="drop"]').click();
  await expect(ghosts).toBeVisible();
  await expect(ghosts.locator('[data-ghost^="todrop:"]').first()).toHaveAttribute("aria-label", /Set 2 becomes a drop set of set 1$/);
  await ghosts.locator('[data-ghost^="todrop:"]').first().click();
  await expect(ghosts).toHaveCount(0);
  await expect(sets).toHaveCount(count + 1);
  await expect(toast(page, "Made it a drop set")).toBeVisible();
  await toast(page, "Made it a drop set").getByRole("button", { name: "Undo" }).click();

  // Cancel, and Esc, change nothing.
  await page.locator('[data-tool="set"]').click();
  await expect(ghosts).toBeVisible();
  await page.locator("[data-ghosts-cancel]").click();
  await expect(ghosts).toHaveCount(0);
  await workout.locator(`[data-timeline] [data-exercise-menu="${BENCH}"]`).click();
  await expect(ghosts.locator('[data-ghost="remove"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(ghosts).toHaveCount(0);
  await expect(sets).toHaveCount(count + 1);
});

test("the ghosts are drawn on the timeline's rail: a place is a dashed row on its branch, a change to a row is a chip on it", async ({ page }) => {
  const workout = await benchWorkout(page);
  const ghosts = page.locator("[data-ghosts]");
  const rail = ghosts.locator("[data-ghost-rail]");

  // A set held: boxed, what changes it as chips under it (a word each, the full sentence for a screen reader), and the
  // places it can go as dashed rows between the sets, on the same branch.
  await hold(page, workout.locator('[data-row^="set:"]').first());
  await expect(rail).toBeVisible();
  const own = rail.locator('[data-own][data-row^="set:"]');
  await expect(own.locator('[data-ghost="numbers"]')).toHaveText("Numbers");
  await expect(own.locator('[data-ghost="numbers"]')).toHaveAttribute("aria-label", "Numbers, Its numbers, on the dock");
  await expect(own.locator('[data-ghost="delete"]')).toHaveText("Delete");
  await expect(rail.locator('li[data-ghost="copy"]')).toContainText("Copy set 1 right after");
  await expect(rail.locator("svg.rail path").first()).toBeAttached();
  await page.locator("[data-ghosts-cancel]").click();
  await expect(ghosts).toHaveCount(0);

  // An exercise held: its changes are chips on its heading, with the rest's time on its chip.
  await workout.locator(`[data-timeline] [data-exercise-menu="${BENCH}"]`).click();
  const heading = rail.locator("[data-own]");
  await expect(heading.locator('[data-ghost="rest"]')).toHaveText(/^Rest \d:\d\d$/);
  await expect(heading.locator('[data-ghost="remove"]')).toHaveText("Remove");
  await page.keyboard.press("Escape");
  await expect(ghosts).toHaveCount(0);
});

test("tools that add: a drop set and one more warm-up on a workout not started, and a held set's own drop set", async ({ page }) => {
  const workout = await benchWorkout(page);
  const sets = workout.locator(`[data-set][data-exercise="${BENCH}"]`);
  const count = await sets.count();
  const ghosts = page.locator("[data-ghosts]");

  // No weight typed, nothing ticked: the Drop tool still has a place after each set, with its reps as the hint.
  await toTools(page);
  await page.locator('[data-tool="drop"]').click();
  const drop = ghosts.locator('li[data-ghost^="drop:"]').first();
  await expect(drop).toContainText("Drop set of set 1");
  await drop.click();
  await expect(sets).toHaveCount(count + 1);
  await expect(toast(page, "Drop set added")).toBeVisible();
  await toast(page, "Drop set added").getByRole("button", { name: "Undo" }).click();
  await expect(sets).toHaveCount(count);
  await expect(toast(page, "Drop set added")).toHaveCount(0);

  // A held set offers its own drop set, right under Copy.
  await hold(page, workout.locator('[data-row^="set:"]').first());
  await expect(ghosts.locator('li[data-ghost="add-drop"]')).toContainText("Add a drop set after it");
  await ghosts.locator('li[data-ghost="add-drop"]').click();
  await expect(sets).toHaveCount(count + 1);
  await toast(page, "Drop set added").getByRole("button", { name: "Undo" }).click();
  await expect(toast(page, "Drop set added")).toHaveCount(0);

  // Warm-ups (the tool leaves the exercise folded, its heading counting the sets): one for an exercise with none,
  // then one more after the last.
  const heading = workout.getByRole("button", { name: /^Barbell Bench Press - Medium Grip \d+ sets$/ });
  await toTools(page);
  await page.locator('[data-tool="warmup"]').click();
  await ghosts.locator('[data-ghost^="warm:"]').click();
  await expect(heading).toHaveAccessibleName(`Barbell Bench Press - Medium Grip ${count + 1} sets`);
  await toTools(page);
  await page.locator('[data-tool="warmup"]').click();
  await expect(ghosts.locator('li[data-ghost^="warmmore:"]')).toContainText("One more warm-up");
  await ghosts.locator('li[data-ghost^="warmmore:"]').click();
  await expect(heading).toHaveAccessibleName(`Barbell Bench Press - Medium Grip ${count + 2} sets`);
});

test("a drop set stays with its set: made one, it shows the drop's hints, and deleting its set takes it too", async ({ page }) => {
  const workout = await benchWorkout(page);
  const sets = workout.locator(`[data-set][data-exercise="${BENCH}"]`);
  const ghosts = page.locator("[data-ghosts]");
  // 80 kg × 8 on every set, as a weight picked on set 1 carries on to the sets after it.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((each) => each.startsWith("gymbro-workout:"))!;
    const draft = JSON.parse(localStorage.getItem(key)!);
    draft.exercises[0].sets = [0, 1, 2].map(() => ({ type: "working", kg: 80, reps: 8, rir: null, seconds: null, metres: null, doneAt: null }));
    localStorage.setItem(key, JSON.stringify(draft));
  });
  await page.reload();
  await page.getByRole("button", { name: /^(Open|Resume)$/ }).first().click();
  await expect(sets).toHaveCount(3);

  // Set 2 made a drop set of set 1: its 80 kg goes, and it hints about 80% of set 1.
  await toTools(page);
  await page.locator('[data-tool="drop"]').click();
  await ghosts.locator('[data-ghost^="todrop:"]').first().click();
  await expect(sets.nth(1).locator('[data-set-tag="drop"]')).toBeVisible();
  const kg = sets.nth(1).locator('[data-cell$="-1-kg"]');
  await expect(kg).toHaveClass(/hinted/);
  await expect(kg).toContainText("65");

  // Set 1 held: Delete takes its drop set with it.
  await hold(page, workout.locator('[data-row^="set:"]').first());
  const remove = ghosts.locator('[data-ghost="delete"]');
  await expect(remove).toHaveAttribute("aria-label", "Delete, Delete set 1 and its drop set");
  await remove.click();
  await expect(sets).toHaveCount(1);
  await expect(workout.locator('[data-set-tag="drop"]')).toHaveCount(0);
});

test("a warm-up made a working set goes after the warm-ups, and set 1 can become a warm-up", async ({ page }) => {
  const workout = await benchWorkout(page);
  const sets = workout.locator(`[data-set][data-exercise="${BENCH}"]`);
  const ghosts = page.locator("[data-ghosts]");
  const set = (type: string, kg: number) => ({ type, kg, reps: 8, rir: null, seconds: null, metres: null, doneAt: null });
  await page.evaluate(([warm1, warm2, work]) => {
    const key = Object.keys(localStorage).find((each) => each.startsWith("gymbro-workout:"))!;
    const draft = JSON.parse(localStorage.getItem(key)!);
    draft.exercises[0].sets = [warm1, warm2, work, work];
    localStorage.setItem(key, JSON.stringify(draft));
  }, [set("warmup", 40), set("warmup", 60), set("working", 80)]);
  await page.reload();
  await page.getByRole("button", { name: /^(Open|Resume)$/ }).first().click();
  await expect(sets).toHaveCount(4);

  // The first warm-up made a working set: it goes after the second, not between it and set 1.
  await hold(page, workout.locator('[data-row^="set:"]').first());
  await ghosts.locator('[data-ghost="working"]').click();
  await expect(ghosts).toHaveCount(0);
  await expect(sets.nth(0).locator('[data-set-tag="warmup"]')).toBeVisible();
  await expect(sets.nth(1).locator("[data-set-tag]")).toHaveCount(0);
  await expect(sets.nth(1).locator('[data-cell$="-1-kg"]')).toContainText("40");

  // Down to one warm-up, then none: set 1 can become a warm-up where it is.
  await hold(page, workout.locator('[data-row^="set:"]').first());
  await ghosts.locator('[data-ghost="working"]').click();
  await expect(workout.locator('[data-set-tag="warmup"]')).toHaveCount(0);
  await hold(page, workout.locator('[data-row^="set:"]').first());
  const warm = ghosts.locator('[data-ghost="warmup"]');
  await expect(warm).toHaveAttribute("aria-label", "Warm-up, Make it a warm-up");
  await warm.click();
  await expect(sets.nth(0).locator('[data-set-tag="warmup"]')).toBeVisible();
});

test("the Exercise tool with a cool-down has a place at the end of the workout itself, and the cool-down's own", async ({ page }) => {
  const workout = await benchWorkout(page);
  const STRETCH = "hamstring-stretch";
  await addToWorkout(page, "add-exercise");
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  await adding.getByLabel("Search exercises").fill("hamstring stretch");
  await adding.getByRole("button", { name: /^Add Hamstring Stretch/ }).first().click();
  const ghosts = page.locator("[data-ghosts]");
  if (await ghosts.isVisible()) await ghosts.locator('[data-ghost^="new:"]').last().click();
  await expect(workout.locator(`[data-set][data-exercise="${STRETCH}"]`).first()).toBeVisible();
  // The stretch is the cool-down.
  await page.evaluate((id) => {
    const key = Object.keys(localStorage).find((each) => each.startsWith("gymbro-workout:"))!;
    const draft = JSON.parse(localStorage.getItem(key)!);
    draft.exercises.find((each: { exerciseId: string }) => each.exerciseId === id).part = "cooldown";
    localStorage.setItem(key, JSON.stringify(draft));
  }, STRETCH);
  await page.reload();
  await page.getByRole("button", { name: /^(Open|Resume)$/ }).first().click();

  await toTools(page);
  await page.locator('[data-tool="exercise"]').click();
  await expect(ghosts.locator('li[data-ghost="new:1"]')).toContainText("New exercise here, last of the workout");
  await expect(ghosts.locator('li[data-ghost="cool:1"]')).toContainText("First of the cool-down");
  await expect(ghosts.locator('li[data-ghost="new:2"]')).toContainText("Last of the cool-down");

  // The end of the workout itself goes before the cool-down, in the main part.
  await ghosts.locator('li[data-ghost="new:1"]').click();
  const adding2 = page.getByRole("dialog", { name: "Add exercise" });
  await adding2.getByLabel("Search exercises").fill("bent over barbell row");
  await adding2.getByRole("button", { name: "Add Bent Over Barbell Row", exact: true }).click();
  await expect(workout.locator("[data-timeline] [data-exercise-menu]")).toHaveCount(3);
  const order = await workout.locator("[data-timeline] [data-exercise-menu]").evaluateAll((list) => list.map((each) => each.getAttribute("data-exercise-menu")));
  expect(order).toEqual([BENCH, "bent-over-barbell-row", STRETCH]);

  // The row, the workout's last, can be the cool-down's first without moving: its place under the COOL-DOWN heading.
  await workout.locator('[data-timeline] [data-exercise-menu="bent-over-barbell-row"]').click();
  const cool = ghosts.locator('li[data-ghost="cool:2"]');
  await expect(cool).toContainText("To the cool-down · 2nd");
  await cool.click();
  await expect(ghosts).toHaveCount(0);
  await expect(toast(page, "Moved Bent Over Barbell Row to the cool-down")).toBeVisible();
  const parts = () => page.evaluate(() => {
    const key = Object.keys(localStorage).find((each) => each.startsWith("gymbro-workout:"))!;
    return JSON.parse(localStorage.getItem(key)!).exercises.map((each: { exerciseId: string; part?: string | null }) => [each.exerciseId, each.part ?? null]);
  });
  await expect.poll(parts).toEqual([[BENCH, null], ["bent-over-barbell-row", "cooldown"], [STRETCH, "cooldown"]]);
});

test("Pause holds the clock and the ticks; everything else can still change, and resuming says how long it was", async ({ page }) => {
  const workout = await benchWorkout(page);
  const sets = workout.locator(`[data-set][data-exercise="${BENCH}"]`);
  const pause = workout.locator("[data-workout-pause]");
  await expect(pause).toHaveCount(0);

  // Started by the first tick, Pause sits between Discard (its icon now) and End.
  await workout.locator("[data-log-set]").first().click();
  await expect(sets.first()).toHaveAttribute("data-done", "");
  await expect(pause).toBeVisible();
  await expect(workout.locator("[data-workout-discard]")).toHaveAttribute("aria-label", "Discard");

  await pause.click();
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  const held = await workout.locator("[data-workout-status]").textContent();
  await page.waitForTimeout(2200);
  await expect(workout.locator("[data-workout-status]")).toHaveText(held!);

  // A tick waits, and says so.
  await workout.locator("[data-log-set]").first().click();
  await expect(toast(page, "Paused · resume to tick it off")).toBeVisible();
  await expect(workout.locator("[data-set][data-done]")).toHaveCount(1);

  // A change still goes in.
  const count = await sets.count();
  await hold(page, workout.locator('[data-row^="set:"]').nth(1));
  await page.locator('[data-ghosts] [data-ghost="copy"]').click();
  await expect(sets).toHaveCount(count + 1);

  await pause.click();
  await expect(pause).toHaveAttribute("aria-pressed", "false");
  await expect(toast(page, /Paused 0:0\d · left out of the workout's time/)).toBeVisible();
  await workout.locator("[data-log-set]").first().click();
  await expect(workout.locator("[data-set][data-done]")).toHaveCount(2);
});

test("before the first tick, warm-ups can go in and Start starts the clock", async ({ page }) => {
  const workout = await benchWorkout(page);
  const sets = workout.locator(`[data-set][data-exercise="${BENCH}"]`);
  await expect(workout.locator("[data-workout-status]")).toHaveText(/^Starts with your first set/);
  const heading = workout.getByRole("button", { name: /^Barbell Bench Press - Medium Grip \d+ sets$/ });
  const count = await sets.count();
  await expect(heading).toHaveAccessibleName(`Barbell Bench Press - Medium Grip ${count} sets`);

  // No weight typed in yet (only hints), and still the Warm-up tool has a ghost on the exercise.
  await toTools(page);
  await page.locator('[data-tool="warmup"]').click();
  const ghosts = page.locator("[data-ghosts]");
  await ghosts.locator('[data-ghost^="warm:"]').click();
  await expect(ghosts).toHaveCount(0);
  // The Warm-up tool leaves the exercises folded: one warm-up more on its heading (no weight to ramp up to yet).
  await expect(heading).toHaveAccessibleName(`Barbell Bench Press - Medium Grip ${count + 1} sets`);
  // Nothing ticked, so not started yet: Start is where End will be.
  await expect(workout.locator("[data-workout-pause]")).toHaveCount(0);

  await workout.locator("[data-workout-start]").click();
  await expect(workout.locator("[data-workout-start]")).toHaveCount(0);
  await expect(workout.locator("[data-workout-end-now]")).toBeVisible();
  await expect(workout.locator("[data-workout-pause]")).toBeVisible();
  await expect(workout.locator("[data-workout-status]")).not.toHaveText(/^Starts with your first set/);
  await expect(workout.locator("[data-workout-times-chip]")).not.toHaveText(/Set start$/);
});

test("an empty workout has one place for an exercise, so a suggestion tapped goes straight in, with no ghosts", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  const workout = page.getByRole("dialog", { name: "Workout" });
  const pick = page.locator("[data-tray-pick]").first();
  await expect(pick).toBeVisible();
  const id = await pick.getAttribute("data-tray-pick");
  await pick.click();
  await expect(workout.locator(`[data-set][data-exercise="${id}"]`).first()).toBeVisible();
  await expect(page.locator("[data-ghosts]")).toHaveCount(0);
  // With one in, the next one gets its places to pick from.
  await page.locator("[data-tray-pick]").first().click();
  await expect(page.locator("[data-ghosts]")).toBeVisible();
});

test("in a superset the sets take turns, and Copy on one copies its whole round", async ({ page }) => {
  const workout = await benchWorkout(page);
  const ROW = "bent-over-barbell-row";
  await addToWorkout(page, "add-exercise");
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  await adding.getByLabel("Search exercises").fill("bent over barbell row");
  await adding.getByRole("button", { name: "Add Bent Over Barbell Row", exact: true }).click();
  const ghosts = page.locator("[data-ghosts]");
  // With an exercise in, the one added gets its places: the end.
  if (await ghosts.isVisible()) await ghosts.locator('[data-ghost^="new:"]').last().click();
  await expect(workout.locator(`[data-set][data-exercise="${ROW}"]`).first()).toBeVisible();

  await toTools(page);
  await page.locator('[data-tool="superset"]').click();
  await ghosts.locator('[data-ghost^="join:"]').click();
  await expect(ghosts).toHaveCount(0);
  // The tool left them folded: the superset opens as one.
  await workout.getByRole("button", { name: /Barbell Bench Press - Medium Grip \d+ sets$/ }).click();
  const sets = workout.locator("[data-set]");
  await expect(sets.nth(0)).toHaveAttribute("data-exercise", BENCH);
  await expect(sets.nth(1)).toHaveAttribute("data-exercise", ROW);
  const count = await sets.count();

  // The row's first set held: Copy is the round, a set each, straight after it.
  await hold(page, workout.locator('[data-row^="set:"]').filter({ has: page.locator(`[data-set="0"][data-exercise="${ROW}"]`) }));
  await expect(ghosts.locator('[data-ghost="copy"]')).toContainText("Copy the round · a set each");
  await ghosts.locator('[data-ghost="copy"]').click();
  await expect(toast(page, "Round copied")).toBeVisible();
  await expect(sets).toHaveCount(count + 2);
  await expect(sets.nth(2)).toHaveAttribute("data-exercise", BENCH);
  await expect(sets.nth(3)).toHaveAttribute("data-exercise", ROW);
});

test("the Superset tool splits one off the middle of a circuit on its own, and the other two stay a superset", async ({ page }) => {
  const workout = await benchWorkout(page);
  const ROW = "bent-over-barbell-row";
  const PRESS = "standing-military-press";
  // A circuit of Bench, Row and Military Press.
  await page.evaluate(([row, press]) => {
    const key = Object.keys(localStorage).find((each) => each.startsWith("gymbro-workout:"))!;
    const draft = JSON.parse(localStorage.getItem(key)!);
    const sets = () => [0, 1].map(() => ({ type: "working", kg: 40, reps: 10, rir: null, seconds: null, metres: null, doneAt: null }));
    draft.exercises = [
      { ...draft.exercises[0], key: "bench", sets: sets() },
      { key: "row", exerciseId: row, sets: sets(), superset: true },
      { key: "press", exerciseId: press, sets: sets(), superset: true },
    ];
    localStorage.setItem(key, JSON.stringify(draft));
  }, [ROW, PRESS]);
  await page.reload();
  await page.getByRole("button", { name: /^(Open|Resume)$/ }).first().click();
  await expect(workout.locator('[data-row="run:bench"]')).toHaveAttribute("data-superset", "3");

  await toTools(page);
  await page.locator('[data-tool="superset"]').click();
  const ghosts = page.locator("[data-ghosts]");
  const split = ghosts.locator('[data-ghost="split:row"]');
  await expect(split).toHaveText("Split off");
  await split.click();
  await expect(ghosts).toHaveCount(0);
  await expect(toast(page, "Split apart")).toBeVisible();
  // Row goes after them on its own; Bench and Military Press stay joined.
  await expect(workout.locator('[data-row="run:bench"]')).toHaveAttribute("data-superset", "2");
  const order = await workout.locator("[data-timeline] [data-exercise-menu]").evaluateAll((list) => list.map((each) => each.getAttribute("data-exercise-menu")));
  expect(order).toEqual([BENCH, PRESS, ROW]);
});

test("a set not filled in shows its grey hints on the ghosts' rail, and a move out of a superset says where it goes", async ({ page }) => {
  const workout = await benchWorkout(page);
  const ROW = "bent-over-barbell-row";
  // Bench and Row a superset; Bench's second set has nothing typed yet.
  await page.evaluate((row) => {
    const key = Object.keys(localStorage).find((each) => each.startsWith("gymbro-workout:"))!;
    const draft = JSON.parse(localStorage.getItem(key)!);
    const set = (kg: number | null, reps: number | null) => ({ type: "working", kg, reps, rir: null, seconds: null, metres: null, doneAt: null });
    draft.exercises = [
      { ...draft.exercises[0], key: "bench", sets: [set(40, 10), set(null, null)] },
      { key: "row", exerciseId: row, sets: [set(40, 10), set(40, 10)], superset: true },
    ];
    localStorage.setItem(key, JSON.stringify(draft));
  }, ROW);
  await page.reload();
  await page.getByRole("button", { name: /^(Open|Resume)$/ }).first().click();
  const ghosts = page.locator("[data-ghosts]");
  const rail = ghosts.locator("[data-ghost-rail]");

  // As on the timeline: the typed numbers plain, the ones not picked yet (its RIR, the empty set's all) grey.
  await hold(page, workout.locator('[data-row="set:bench:1"]'));
  await expect(rail).toBeVisible();
  await expect(rail.locator('[data-row="set:bench:0"] .setnum .hinted')).toHaveCount(1);
  await expect(rail.locator('[data-row="set:bench:1"] .setnum .hinted')).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(ghosts).toHaveCount(0);

  // Row's ⋯: the place before the superset takes it out, and says so.
  await workout.locator(`[data-timeline] [data-exercise-menu="${ROW}"]`).click();
  const out = rail.locator('li[data-ghost="gap:0"]');
  await expect(out).toContainText("Take it out · 1st");
  await out.click();
  await expect(toast(page, "Took Bent Over Barbell Row out")).toBeVisible();
  const order = await workout.locator("[data-timeline] [data-exercise-menu]").evaluateAll((list) => list.map((each) => each.getAttribute("data-exercise-menu")));
  expect(order).toEqual([ROW, BENCH]);
});

test("a tray pick can join an exercise as a superset, from the frame round it", async ({ page }) => {
  const workout = await benchWorkout(page);
  const pick = page.locator("[data-tray-pick]").first();
  await expect(pick).toBeVisible();
  const id = await pick.getAttribute("data-tray-pick");
  await pick.click();
  const ghosts = page.locator("[data-ghosts]");
  const join = ghosts.locator('[data-ghost="join:0"]');
  await expect(join).toHaveText(/Superset with Barbell Bench Press$/);
  await join.click();
  await expect(ghosts).toHaveCount(0);
  await expect(toast(page, /^Superset: Barbell Bench Press - Medium Grip \+ /)).toBeVisible();
  await expect(workout.getByRole("group", { name: /^Superset: Barbell Bench Press - Medium Grip, / })).toBeVisible();
  const sets = workout.locator("[data-set]");
  await expect(sets.nth(0)).toHaveAttribute("data-exercise", BENCH);
  await expect(sets.nth(1)).toHaveAttribute("data-exercise", id!);
});

test("a rest stays with the set it leads to: deleting the set after it opens the next exercise, with the rest above its set", async ({ page }) => {
  const workout = await benchWorkout(page);
  const ROW = "bent-over-barbell-row";
  await addToWorkout(page, "add-exercise");
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  await adding.getByLabel("Search exercises").fill("bent over barbell row");
  await adding.getByRole("button", { name: "Add Bent Over Barbell Row", exact: true }).click();
  const ghosts = page.locator("[data-ghosts]");
  if (await ghosts.isVisible()) await ghosts.locator('[data-ghost^="new:"]').last().click();
  await expect(workout.locator(`[data-set][data-exercise="${ROW}"]`).first()).toBeVisible();

  // Bench's sets 1 and 2 ticked off, its rest running before set 3.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((each) => each.startsWith("gymbro-workout:"))!;
    const draft = JSON.parse(localStorage.getItem(key)!);
    const set = (doneAt: string | null) => ({ type: "working", kg: 80, reps: 8, rir: null, seconds: null, metres: null, doneAt });
    draft.exercises[0].sets = [set(new Date(Date.now() - 300_000).toISOString()), set(new Date(Date.now() - 20_000).toISOString()), set(null)];
    draft.startedAt = new Date(Date.now() - 600_000).toISOString();
    draft.restEndsAt = new Date(Date.now() + 100_000).toISOString();
    draft.restFor = 120;
    localStorage.setItem(key, JSON.stringify(draft));
  });
  await page.reload();
  await page.getByRole("button", { name: /^(Open|Resume)$/ }).first().click();
  const rest = workout.locator('[data-row="rest"]');
  await expect(rest).toBeVisible();

  await hold(page, workout.locator('[data-row^="set:"]').filter({ has: page.locator(`[data-set="2"][data-exercise="${BENCH}"]`) }));
  await ghosts.locator('[data-ghost="delete"]').click();
  await expect(ghosts).toHaveCount(0);
  // Row has the set to do now: it opens, and the rest sits just above its first set, not alone at the end.
  const next = workout.locator('[data-row="rest"] + [data-row]');
  await expect(next.locator(`[data-set="0"][data-exercise="${ROW}"]`)).toHaveCount(1);
  await expect(workout.locator(`[data-set="0"][data-exercise="${ROW}"]`)).toHaveAttribute("data-set-state", "now");
});

test("a set unticked leaves the rest before it still to come, with its length to change", async ({ page }) => {
  const workout = await benchWorkout(page);
  const sets = workout.locator(`[data-set][data-exercise="${BENCH}"]`);
  await workout.getByRole("button", { name: "Set 1 done" }).click();
  await workout.getByRole("button", { name: "Set 2 done" }).click();
  await expect(sets.nth(1)).toHaveAttribute("data-done", "");
  await workout.getByRole("button", { name: "Set 2 done" }).click();
  await expect(sets.nth(1)).not.toHaveAttribute("data-done", "");
  const rest = workout.locator('[data-row^="pause:"]').first();
  await expect(rest.locator('[data-pause="next"][data-rest-setting]')).toHaveText(/^\d:\d\d$/);
  await expect(workout.locator('[data-pause="done"]')).toHaveCount(0);
});

test("Undo puts back what a ghost did and keeps a set ticked off since", async ({ page }) => {
  const workout = await benchWorkout(page);
  const sets = workout.locator(`[data-set][data-exercise="${BENCH}"]`);
  const count = await sets.count();
  expect(count).toBeGreaterThan(1);
  const ghosts = page.locator("[data-ghosts]");

  await hold(page, workout.locator('[data-row^="set:"]').last());
  await ghosts.locator('[data-ghost="delete"]').click();
  await expect(sets).toHaveCount(count - 1);
  // While its toast shows, set 1 is ticked off; then Undo brings the set back and leaves the tick.
  await workout.getByRole("button", { name: "Set 1 done" }).click();
  await expect(sets.first()).toHaveAttribute("data-done", "");
  await toast(page, "Set deleted").getByRole("button", { name: "Undo" }).click();
  await expect(sets).toHaveCount(count);
  await expect(sets.first()).toHaveAttribute("data-done", "");
});

test("a superset with uneven sets finishes its rounds in order before it adds another (#419)", async ({ page }) => {
  const workout = await benchWorkout(page);
  const ROW = "bent-over-barbell-row";
  // Bench and Row a superset: Bench has four sets, Row two.
  await page.evaluate((row) => {
    const key = Object.keys(localStorage).find((each) => each.startsWith("gymbro-workout:"))!;
    const draft = JSON.parse(localStorage.getItem(key)!);
    const sets = (count: number) => Array.from({ length: count }, () => ({ type: "working", kg: 40, reps: 10, rir: null, seconds: null, metres: null, doneAt: null }));
    draft.exercises = [
      { ...draft.exercises[0], key: "bench", sets: sets(4) },
      { key: "row", exerciseId: row, sets: sets(2), superset: true },
    ];
    localStorage.setItem(key, JSON.stringify(draft));
  }, ROW);
  await page.reload();
  await page.getByRole("button", { name: /^(Open|Resume)$/ }).first().click();
  await expect(workout.locator(`[data-set][data-exercise="${ROW}"]`)).toHaveCount(2);
  // The superset's heading held folds its exercises: each says how many sets it has.
  const bench = workout.getByRole("button", { name: /Barbell Bench Press - Medium Grip \d+ sets$/ });
  const row = workout.getByRole("button", { name: /Bent Over Barbell Row \d+ sets$/ });

  // The superset's heading held: its round finishes round 3, where Row's next set goes, a set of Row only.
  const ghosts = page.locator("[data-ghosts]");
  const round = ghosts.locator('[data-ghost="add-round"]');
  await hold(page, workout.locator('[data-row="run:bench"]'));
  await expect(round).toHaveText("Finish round 3");
  await expect(round).toHaveAttribute("aria-label", "Finish round 3, Finish round 3 · a set of Bent Over Barbell Row");
  await round.click();
  await expect(toast(page, "Round 3 finished")).toBeVisible();
  await expect(row).toContainText("3 sets");
  await expect(bench).toContainText("4 sets");

  // Then round 4.
  await hold(page, workout.locator('[data-row="run:bench"]'));
  await expect(round).toHaveText("Finish round 4");
  await round.click();
  await expect(toast(page, "Round 4 finished")).toBeVisible();
  await expect(row).toContainText("4 sets");
  await expect(bench).toContainText("4 sets");

  // Even again, it's one more round, a set each.
  await hold(page, workout.locator('[data-row="run:bench"]'));
  await expect(round).toHaveText("Round");
  await round.click();
  await expect(row).toContainText("5 sets");
  await expect(bench).toContainText("5 sets");
});

test("Undo of a round added or copied keeps working after a number is picked on any exercise's new set (#437)", async ({ page }) => {
  const workout = await benchWorkout(page);
  const ROW = "bent-over-barbell-row";
  // Bench and Row a superset, a set each with no numbers yet: a new set is just like the one before it.
  await page.evaluate((row) => {
    const key = Object.keys(localStorage).find((each) => each.startsWith("gymbro-workout:"))!;
    const draft = JSON.parse(localStorage.getItem(key)!);
    const set = { type: "working", kg: null, reps: null, rir: null, seconds: null, metres: null, doneAt: null };
    draft.exercises = [{ ...draft.exercises[0], key: "bench", sets: [set] }, { key: "row", exerciseId: row, sets: [set], superset: true }];
    localStorage.setItem(key, JSON.stringify(draft));
  }, ROW);
  await page.reload();
  await page.getByRole("button", { name: /^(Open|Resume)$/ }).first().click();
  const bench = workout.locator(`[data-set][data-exercise="${BENCH}"]`);
  const row = workout.locator(`[data-set][data-exercise="${ROW}"]`);
  await expect(row).toHaveCount(1);
  const ghosts = page.locator("[data-ghosts]");
  const panel = workout.locator("[data-set-panel]");
  /** A number picked on a set from the dock, then the dock put away. */
  const pick = async (set: Locator) => {
    await set.locator("[data-cell]").nth(1).click();
    await panel.locator('[data-fast="reps+"]').click();
    await expect(set.locator('[data-cell$="-reps"]')).toContainText(/\d/);
    await panel.locator("[data-dock-hide]").click();
  };

  // One more round: a set each. A number picked on Row's new set, then Undo takes the round back.
  await hold(page, workout.locator('[data-row="run:bench"]'));
  await ghosts.locator('[data-ghost="add-round"]').click();
  // The heading held folded the superset: it opens as one.
  await workout.getByRole("button", { name: /Barbell Bench Press - Medium Grip \d+ sets$/ }).click();
  await expect(row).toHaveCount(2);
  await pick(row.nth(1));
  await toast(page, "Round added").getByRole("button", { name: "Undo" }).click();
  await expect(row).toHaveCount(1);
  await expect(bench).toHaveCount(1);
  await expect(toast(page, "Not undone")).toHaveCount(0);

  // Copy on Row's set is the whole round again: a number picked on Bench's copy, then Undo takes the round back.
  await hold(page, workout.locator('[data-row^="set:"]').filter({ has: page.locator(`[data-set="0"][data-exercise="${ROW}"]`) }));
  await ghosts.locator('[data-ghost="copy"]').click();
  await expect(bench).toHaveCount(2);
  await pick(bench.nth(1));
  await toast(page, "Round copied").getByRole("button", { name: "Undo" }).click();
  await expect(bench).toHaveCount(1);
  await expect(row).toHaveCount(1);
  await expect(toast(page, "Not undone")).toHaveCount(0);
});

/** Bench Press alone, with these sets ([type, kg, reps]), opened again from the saved draft. */
async function benchWith(page: Page, workout: Locator, sets: [string, number | null, number | null][]): Promise<Locator> {
  await page.evaluate((list) => {
    const key = Object.keys(localStorage).find((each) => each.startsWith("gymbro-workout:"))!;
    const draft = JSON.parse(localStorage.getItem(key)!);
    draft.exercises = [{ ...draft.exercises[0], key: "bench", sets: list.map(([type, kg, reps]) => ({ type, kg, reps, rir: null, seconds: null, metres: null, doneAt: null })) }];
    localStorage.setItem(key, JSON.stringify(draft));
  }, sets);
  await page.reload();
  await page.getByRole("button", { name: /^(Open|Resume)$/ }).first().click();
  const rows = workout.locator(`[data-set][data-exercise="${BENCH}"]`);
  await expect(rows).toHaveCount(sets.length);
  return rows;
}

/** One more rep picked on a set from the dock, then the dock put away. */
async function oneMoreRep(workout: Locator, set: Locator, reps: RegExp): Promise<void> {
  const panel = workout.locator("[data-set-panel]");
  await set.locator("[data-cell]").nth(1).click();
  await panel.locator('[data-fast="reps+"]').click();
  await expect(set.locator('[data-cell$="-reps"]')).toContainText(reps);
  await panel.locator("[data-dock-hide]").click();
}

test("Undo of a drop set added after a set keeps working after a rep is picked on a drop set just like it (#442)", async ({ page }) => {
  const workout = await benchWorkout(page);
  // Set 1 has a drop set with no weight yet and 10 reps; set 2 has 10 reps, so its drop set is just like set 1's.
  const sets = await benchWith(page, workout, [["working", 60, 10], ["drop", null, 10], ["working", 60, 10]]);
  await hold(page, workout.locator('[data-row="set:bench:2"]'));
  await page.locator('[data-ghosts] li[data-ghost="add-drop"]').click();
  await expect(sets).toHaveCount(4);
  await oneMoreRep(workout, sets.nth(1), /11/);
  await toast(page, "Drop set added").getByRole("button", { name: "Undo" }).click();
  await expect(sets).toHaveCount(3);
  await expect(toast(page, "Not undone")).toHaveCount(0);
  await expect(sets.nth(1).locator('[data-cell$="-reps"]')).toContainText("11");
});

test("Undo of one more warm-up keeps working after a rep is picked on the warm-up just like it (#442)", async ({ page }) => {
  const workout = await benchWorkout(page);
  const sets = await benchWith(page, workout, [["warmup", null, null], ["working", 60, 10]]);
  await toTools(page);
  await page.locator('[data-tool="warmup"]').click();
  await page.locator('[data-ghosts] li[data-ghost="warmmore:bench"]').click();
  // The tool leaves the exercise folded.
  await workout.getByRole("button", { name: "Barbell Bench Press - Medium Grip 3 sets" }).click();
  await expect(sets).toHaveCount(3);
  await oneMoreRep(workout, sets.nth(0), /\d/);
  await toast(page, "Warm-up added").getByRole("button", { name: "Undo" }).click();
  await expect(sets).toHaveCount(2);
  await expect(toast(page, "Not undone")).toHaveCount(0);
  await expect(sets.nth(0).locator('[data-cell$="-reps"]')).toContainText(/\d/);
});

test("the Set tool copies a drop set with nothing to drop from as a working set, not the warm-up before it (#448)", async ({ page }) => {
  const workout = await benchWorkout(page);
  await benchWith(page, workout, [["warmup", 40, 10], ["drop", 64, 8]]);
  await toTools(page);
  await page.locator('[data-tool="set"]').click();
  const more = page.locator('[data-ghosts] li[data-ghost="add:bench:1"]');
  await expect(more).toContainText("One more set · a copy of the drop set");
  await more.click();
  await expect.poll(() => savedSets(page)).toEqual(["W d w"]);
});

test("the + offers a drop set only after a set it can drop from, not after a warm-up (#450)", async ({ page }) => {
  const workout = await benchWorkout(page);
  await benchWith(page, workout, [["warmup", 40, 10]]);
  await workout.locator("[data-timeline-add]").click();
  await expect(menu(page).locator('[data-menu-item="add-set"]')).toBeVisible();
  await expect(menu(page).locator('[data-menu-item="add-drop"]')).toHaveCount(0);
  await closeMenu(page);

  await benchWith(page, workout, [["warmup", 40, 10], ["working", 80, 8]]);
  await addToWorkout(page, "add-drop");
  await expect.poll(() => savedSets(page)).toEqual(["W w d"]);
});

test("Copy and One more round add a working set where a round opens with a drop set that drops from nothing (#443)", async ({ page }) => {
  const workout = await benchWorkout(page);
  const ROW = "bent-over-barbell-row";
  // Bench and Row a superset. Bench: 80 kg, a warm-up, then a drop set after the warm-up, with no set to drop from,
  // which opens round 2 with Row's set 2.
  await page.evaluate((row) => {
    const key = Object.keys(localStorage).find((each) => each.startsWith("gymbro-workout:"))!;
    const draft = JSON.parse(localStorage.getItem(key)!);
    const set = (type: string, kg: number, reps: number) => ({ type, kg, reps, rir: null, seconds: null, metres: null, doneAt: null });
    draft.exercises = [
      { ...draft.exercises[0], key: "bench", sets: [set("working", 80, 8), set("warmup", 40, 10), set("drop", 64, 8)] },
      { key: "row", exerciseId: row, sets: [set("working", 60, 10), set("working", 60, 10)], superset: true },
    ];
    localStorage.setItem(key, JSON.stringify(draft));
  }, ROW);
  await page.reload();
  await page.getByRole("button", { name: /^(Open|Resume)$/ }).first().click();
  await expect(workout.locator(`[data-set][data-exercise="${ROW}"]`)).toHaveCount(2);
  const ghosts = page.locator("[data-ghosts]");

  // Copy on Row's set 2 copies its round: Bench's copy is a working set, a round of its own with Row's new set.
  await hold(page, workout.locator('[data-row="set:row:1"]'));
  await expect(ghosts.locator('[data-ghost="copy"]')).toContainText("Copy the round · a set each");
  await ghosts.locator('[data-ghost="copy"]').click();
  await expect.poll(() => savedSets(page)).toEqual(["w W d w", "w w w"]);
  await toast(page, "Round copied").getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => savedSets(page)).toEqual(["w W d", "w w"]);

  // The Set tool's One more round, after that round, does the same.
  await toTools(page);
  await page.locator('[data-tool="set"]').click();
  const more = ghosts.locator('li[data-ghost="add:bench:2"]');
  await expect(more).toContainText("One more round · a set each");
  await more.click();
  await expect.poll(() => savedSets(page)).toEqual(["w W d w", "w w w"]);
});

test("a warm-up after working sets in a superset doesn't count as a round (#439)", async ({ page }) => {
  const workout = await benchWorkout(page);
  const ROW = "bent-over-barbell-row";
  // Bench and Row a superset: Bench has three working sets, Row two and then a warm-up.
  await page.evaluate((row) => {
    const key = Object.keys(localStorage).find((each) => each.startsWith("gymbro-workout:"))!;
    const draft = JSON.parse(localStorage.getItem(key)!);
    const set = (type: string, kg: number) => ({ type, kg, reps: 10, rir: null, seconds: null, metres: null, doneAt: null });
    draft.exercises = [
      { ...draft.exercises[0], key: "bench", sets: [set("working", 40), set("working", 40), set("working", 40)] },
      { key: "row", exerciseId: row, sets: [set("working", 40), set("working", 40), set("warmup", 20)], superset: true },
    ];
    localStorage.setItem(key, JSON.stringify(draft));
  }, ROW);
  await page.reload();
  await page.getByRole("button", { name: /^(Open|Resume)$/ }).first().click();
  await expect(workout.locator(`[data-set][data-exercise="${ROW}"]`)).toHaveCount(3);
  const row = workout.getByRole("button", { name: /Bent Over Barbell Row \d+ sets$/ });

  // The heading held: round 3 lacks Row's working set, so its ghost finishes round 3.
  const ghosts = page.locator("[data-ghosts]");
  const round = ghosts.locator('[data-ghost="add-round"]');
  await hold(page, workout.locator('[data-row="run:bench"]'));
  await expect(round).toHaveText("Finish round 3");
  await round.click();
  await expect(toast(page, "Round 3 finished")).toBeVisible();
  await expect(row).toContainText("4 sets");
  // Three working sets each: one more round.
  await hold(page, workout.locator('[data-row="run:bench"]'));
  await expect(round).toHaveText("Round");
});

test("Copy and the Set tool name who gets a set when a round hasn't one of every exercise (#438)", async ({ page }) => {
  const workout = await benchWorkout(page);
  const ROW = "bent-over-barbell-row";
  // Bench and Row a superset: only Bench has a warm-up, so the warm-up round is Bench's alone.
  await page.evaluate((row) => {
    const key = Object.keys(localStorage).find((each) => each.startsWith("gymbro-workout:"))!;
    const draft = JSON.parse(localStorage.getItem(key)!);
    const set = (type: string, kg: number) => ({ type, kg, reps: 10, rir: null, seconds: null, metres: null, doneAt: null });
    draft.exercises = [
      { ...draft.exercises[0], key: "bench", sets: [set("warmup", 20), set("working", 40)] },
      { key: "row", exerciseId: row, sets: [set("working", 40)], superset: true },
    ];
    localStorage.setItem(key, JSON.stringify(draft));
  }, ROW);
  await page.reload();
  await page.getByRole("button", { name: /^(Open|Resume)$/ }).first().click();
  const bench = workout.locator(`[data-set][data-exercise="${BENCH}"]`);
  const rows = workout.locator(`[data-set][data-exercise="${ROW}"]`);
  await expect(rows).toHaveCount(1);
  const ghosts = page.locator("[data-ghosts]");

  // The Set tool's ghost for that round names Bench; the round after it has both, a set each.
  await toTools(page);
  await page.locator('[data-tool="set"]').click();
  await expect(ghosts.locator('li[data-ghost="add:bench:0"]')).toContainText("A warm-up round here · a set of Barbell Bench Press - Medium Grip");
  await expect(ghosts.locator('li[data-ghost="add:bench:1"]')).toContainText("One more round · a set each");
  await page.locator("[data-ghosts-cancel]").click();
  await expect(ghosts).toHaveCount(0);

  // Bench's warm-up held: its Copy names Bench too, and adds Bench's set only.
  await hold(page, workout.locator('[data-row="set:bench:0"]'));
  const copy = ghosts.locator('[data-ghost="copy"]');
  await expect(copy).toContainText("Copy the warm-up round · a set of Barbell Bench Press - Medium Grip");
  await copy.click();
  await expect(toast(page, "Set copied")).toBeVisible();
  await expect(bench).toHaveCount(3);
  await expect(rows).toHaveCount(1);
});
