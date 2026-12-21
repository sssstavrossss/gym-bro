import { expect, test, type Locator, type Page } from "@playwright/test";
import { addToWorkout, dragMode, savedSets, toTools } from "./timeline";

// The workout's tools (README, *Tools*): a strip of pieces dragged onto the timeline. A drag adds or changes
// something where it lands, a drag back to the footer puts the tool back, and a tap only says what it does.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });
// The drags and the menus of drag mode (README *Ghosts*): taps are the default.
test.beforeEach(({ page }) => dragMode(page));

async function setup(page: Page): Promise<void> {
  const oid = `e2e-tools-${Date.now()}-${test.info().project.name}`;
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

/** Picks a tool up from the strip and moves it to (x, y) with the mouse, leaving it held. */
async function lift(page: Page, tool: string, x: number, y: number): Promise<void> {
  await toTools(page);
  const box = (await page.locator(`[data-tool="${tool}"]`).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 12 });
}

/** Where a row is once it has stopped moving (rows slide back after a drop). */
async function middle(row: Locator): Promise<{ x: number; y: number; bottom: number; top: number }> {
  let box = (await row.boundingBox())!;
  await expect.poll(async () => {
    const next = (await row.boundingBox())!;
    const still = next.y === box.y;
    box = next;
    return still;
  }, { intervals: [100] }).toBe(true);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, top: box.y, bottom: box.y + box.height };
}

test("tools drag onto the timeline: a set goes in where it's let go, a set goes to failure, a tool dropped on the footer goes back, a tap only says what it does", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await addToWorkout(page, "add-exercise");
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  await adding.getByLabel("Search exercises").fill("barbell bench press");
  await adding.getByRole("button", { name: "Add Barbell Bench Press - Medium Grip", exact: true }).click();

  const workout = page.getByRole("dialog", { name: "Workout" });
  const bench = "barbell-bench-press-medium-grip";
  const sets = workout.locator(`[data-set][data-exercise="${bench}"]`);
  await expect(page.locator("[data-tools]")).toBeVisible();
  // On a free workout the tools are the tray's first page, under its chips (the first-workouts line is a plan's).
  await expect(page.locator("[data-tools-hint]")).toHaveCount(0);
  await toTools(page);
  const count = await sets.count();

  // A tap says what the tool does, in the chips' place, and does nothing.
  await page.locator('[data-tool="drop"]').click();
  await expect(page.locator("[data-tools-hint]")).toContainText("Drop set · A lighter set straight after one");
  await expect(sets).toHaveCount(count);

  // A set, held just under the first set: a shadow opens there and says what it adds; let go, it's in.
  const first = await middle(workout.locator('[data-row^="set:"]').nth(0));
  await lift(page, "set", first.x, first.bottom + 6);
  await expect(page.locator("[data-tool-shadow]")).toBeVisible();
  await expect(page.locator("[data-tool-note]")).toContainText("Add a set after Set 1 of Barbell Bench Press");
  await expect(page.locator("[data-tool-bin]")).toHaveText(/Drop here to put it back/);
  await page.mouse.up();
  await expect(sets).toHaveCount(count + 1);
  await expect(page.locator(".toast").filter({ hasText: "Added a set" })).toBeVisible();
  await expect(page.locator("[data-tool-shadow]")).toHaveCount(0);

  // To failure, held over a set: the row says RIR 0; let go, the set is taken to failure.
  const second = await middle(workout.locator('[data-row^="set:"]').nth(1));
  await lift(page, "failure", second.x, second.y);
  await expect(page.locator("[data-tool-badge]")).toHaveText("RIR 0");
  await page.mouse.up();
  await expect(page.locator(".toast").filter({ hasText: "To failure" })).toBeVisible();
  await expect(workout.locator('[data-row^="set:"]').nth(1).locator("[data-failure]")).toHaveText("Failure");

  // Taken back down to the footer, a tool goes back and nothing changes.
  const end = (await page.locator("[data-workout-end]").boundingBox())!;
  await lift(page, "set", end.x + end.width / 2, end.y + end.height / 2);
  await expect(page.locator("[data-tool-bin]")).toHaveText(/Let go to put it back/);
  await page.mouse.up();
  await expect(page.locator("[data-tool-bin]")).toHaveCount(0);
  await expect(sets).toHaveCount(count + 1);
});

test("Add a set to … in a superset adds a working set when the exercise ends in a warm-up (#444)", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await addToWorkout(page, "add-exercise");
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  await adding.getByLabel("Search exercises").fill("barbell bench press");
  await adding.getByRole("button", { name: "Add Barbell Bench Press - Medium Grip", exact: true }).click();
  const workout = page.getByRole("dialog", { name: "Workout" });
  await expect(workout.locator("[data-set]").first()).toBeVisible();
  // Bench and Row a superset: Bench two sets, Row two and then a warm-up.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((each) => each.startsWith("gymbro-workout:"))!;
    const draft = JSON.parse(localStorage.getItem(key)!);
    const set = (type: string, kg: number, reps: number) => ({ type, kg, reps, rir: null, seconds: null, metres: null, doneAt: null });
    draft.exercises = [
      { ...draft.exercises[0], key: "bench", sets: [set("working", 80, 8), set("working", 80, 8)] },
      { key: "row", exerciseId: "bent-over-barbell-row", sets: [set("working", 60, 10), set("working", 60, 10), set("warmup", 40, 10)], superset: true },
    ];
    localStorage.setItem(key, JSON.stringify(draft));
  });
  await page.reload();
  await page.getByRole("button", { name: /^(Open|Resume)$/ }).first().click();
  await expect(workout.locator('[data-set][data-exercise="bent-over-barbell-row"]')).toHaveCount(3);

  // The Set tool on Row's +: a working set like Row's last working set, not another warm-up.
  // In the middle of the screen, clear of the tools under it.
  await toTools(page);
  await workout.locator('[data-row="addset:row"]').evaluate((el) => el.scrollIntoView({ block: "center" }));
  const plus = await middle(workout.locator('[data-row="addset:row"]'));
  await lift(page, "set", plus.x, plus.y);
  await expect(page.locator("[data-tool-note]")).toContainText("Add a set to Bent Over Barbell Row");
  await page.mouse.up();
  await expect.poll(() => savedSets(page)).toEqual(["w w", "w w W w"]);
  await expect(workout.locator('[data-set="3"][data-exercise="bent-over-barbell-row"] [data-cell$="-kg"]')).toContainText("60");
});

test("Warm-up goes on an exercise again and again: each drop after the first adds one more after the others", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await addToWorkout(page, "add-exercise");
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  await adding.getByLabel("Search exercises").fill("barbell bench press");
  await adding.getByRole("button", { name: "Add Barbell Bench Press - Medium Grip", exact: true }).click();

  const workout = page.getByRole("dialog", { name: "Workout" });
  // No weight to build to yet: the first drop adds one empty warm-up.
  const heading = await middle(workout.locator('[data-row^="ex:"]').first());
  await lift(page, "warmup", heading.x, heading.bottom + 6);
  await expect(page.locator("[data-tool-note]")).toContainText("Warm up for Barbell Bench Press");
  await page.mouse.up();
  await expect(workout.getByLabel("Warm-up set, kg", { exact: true })).toBeVisible();

  // Dropped again, it goes after that warm-up, and again after the second.
  for (const n of [2, 3]) {
    const last = await middle(workout.locator('[data-row^="set:"]').nth(n - 2));
    await lift(page, "warmup", last.x, last.bottom + 6);
    await expect(page.locator("[data-tool-note]")).toContainText("One more warm-up for Barbell Bench Press");
    await page.mouse.up();
    await expect(workout.getByLabel(`Warm-up set ${n}, kg`, { exact: true })).toBeVisible();
  }
  await expect(page.locator(".toast").filter({ hasText: "Added a warm-up" }).first()).toBeVisible();
});

test("an exercise dragged in goes where it was let go, once it's picked", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await addToWorkout(page, "add-exercise");
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  await adding.getByLabel("Search exercises").fill("barbell bench press");
  await adding.getByRole("button", { name: "Add Barbell Bench Press - Medium Grip", exact: true }).click();

  const workout = page.getByRole("dialog", { name: "Workout" });
  const heading = await middle(workout.locator('[data-row^="ex:"]').first());
  await lift(page, "exercise", heading.x, heading.top + 2);
  await expect(page.locator("[data-tool-note]")).toContainText("Add an exercise before Barbell Bench Press");
  await page.mouse.up();

  await expect(adding).toBeVisible();
  await adding.getByLabel("Search exercises").fill("bent over barbell row");
  await adding.getByRole("button", { name: "Add Bent Over Barbell Row", exact: true }).click();
  await expect(adding).toHaveCount(0);
  await expect.poll(async () => {
    const order = await workout.locator("[data-workout-exercise]").evaluateAll((all) => all.map((el) => el.getAttribute("data-workout-exercise")));
    return order.filter((id, at) => order.indexOf(id) === at);
  }).toEqual(["bent-over-barbell-row", "barbell-bench-press-medium-grip"]);
});

test("a folded exercise opens when a tool waits on it, and folds back unless the tool went in", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  for (const [search, name] of [["barbell bench press", "Barbell Bench Press - Medium Grip"], ["bent over barbell row", "Bent Over Barbell Row"]]) {
    await addToWorkout(page, "add-exercise");
    await adding.getByLabel("Search exercises").fill(search);
    await adding.getByRole("button", { name: `Add ${name}`, exact: true }).click();
    await expect(adding).toHaveCount(0);
  }
  const workout = page.getByRole("dialog", { name: "Workout" });
  const rowSets = workout.locator('[data-set][data-exercise="bent-over-barbell-row"]');
  const heading = workout.locator('[data-row^="ex:"]').nth(1);
  // The row opened as it was added: fold it.
  await heading.locator('button[aria-expanded="true"]').click();
  await expect(rowSets).toHaveCount(0);

  // A set waiting on its heading: the note says so, and it opens.
  const at = await middle(heading);
  await lift(page, "set", at.x, at.y);
  await expect(page.locator("[data-tool-note]")).toHaveText(/Hold here to open Bent Over Barbell Row/);
  await expect(rowSets.first()).toBeVisible();
  const sets = await rowSets.count();
  // Put back: it folds again.
  const end = (await page.locator("[data-workout-end]").boundingBox())!;
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(rowSets).toHaveCount(0);

  // Opened again: it aims inside it at once, not just above it at the end of the bench press, even with the finger
  // still on its heading. Let go inside it: it stays open, with one more set. (Carried to the footer, the tool
  // scrolled the timeline on its way: the heading is found again.)
  const back = await middle(heading);
  await lift(page, "set", back.x, back.y);
  await expect(rowSets.first()).toBeVisible();
  await expect(page.locator("[data-tool-note]")).toContainText("of Bent Over Barbell Row");
  await page.mouse.move(back.x, back.y - 4, { steps: 2 });
  await expect(page.locator("[data-tool-note]")).toContainText("of Bent Over Barbell Row");
  const first = await middle(workout.locator('[data-row^="set:"]').filter({ has: page.locator('[data-exercise="bent-over-barbell-row"]') }).first());
  await page.mouse.move(first.x, first.bottom + 6, { steps: 6 });
  await expect(page.locator("[data-tool-note]")).toContainText("Add a set after Set 1 of Bent Over Barbell Row");
  await page.mouse.up();
  await expect(rowSets).toHaveCount(sets + 1);
  await expect(workout.locator('[data-row^="ex:"]').nth(1).locator('button[aria-expanded="true"]')).toHaveCount(1);
});
