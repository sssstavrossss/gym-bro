import { expect, test, type Page } from "@playwright/test";

// Hold actions (README *Logging a workout* → *Hold actions*): a set or an exercise held on a live workout swaps the
// tools for what can be done to it, with a few by the finger. Dropped on one, it's done; let go where it was, they
// stay up until a tap outside; ⋯ on a photo pins an exercise's, with its menu's lines over them.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

const bench = "barbell-bench-press-medium-grip";

async function setup(page: Page): Promise<void> {
  const oid = `e2e-hold-${Date.now()}-${test.info().project.name}`;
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

/** A Quick start with Barbell Bench Press on it (three sets), added from the picker. */
async function benchWorkout(page: Page): Promise<void> {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await page.locator("[data-timeline] [data-timeline-add]").click();
  const picker = page.locator("[data-workout-picker]");
  await picker.getByLabel("Search exercises").fill("barbell bench press");
  await picker.getByRole("button", { name: "Add Barbell Bench Press - Medium Grip", exact: true }).click();
  await expect(picker).toHaveCount(0);
  await expect(sets(page)).toHaveCount(3);
}

const sets = (page: Page) => page.locator(`[data-timeline] [data-set][data-exercise="${bench}"]`);
const acts = (page: Page) => page.locator("[data-acts]");
const cap = (page: Page) => page.locator("[data-acts-cap]");
/** The tray's chips over the card: they step aside while the actions are up. */
const tray = (page: Page) => page.getByRole("group", { name: "Tray" });

/** Holds set `index` (0-based) with the mouse until its actions are up; returns where the finger is. */
async function holdSet(page: Page, index: number): Promise<{ x: number; y: number }> {
  const box = (await sets(page).nth(index).boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await expect(acts(page)).toBeVisible();
  return at;
}

/** Moves the finger onto an action's cell on the card. */
async function onto(page: Page, id: string): Promise<void> {
  const cell = (await acts(page).locator(`[data-menu-item="${id}"]`).boundingBox())!;
  await page.mouse.move(cell.x + cell.width / 2, cell.y + cell.height / 2, { steps: 12 });
}

test("a set held shows its actions in the tools' place and a few by the finger; dropped on one, it's done", async ({ page }) => {
  await benchWorkout(page);
  const tools = page.locator("[data-tools]");
  const before = (await tools.boundingBox())!;
  await holdSet(page, 1);
  // The card stays where it was, the same size: the actions take the tools' place, nothing moves.
  const during = (await tools.boundingBox())!;
  expect(Math.round(during.y)).toBe(Math.round(before.y));
  expect(Math.round(during.height)).toBe(Math.round(before.height));
  await expect(acts(page).locator("[data-menu-item]")).toHaveText(["Copy", "Warm-up", "Drop", "Failure", "Numbers", "Delete"]);
  await expect(cap(page)).toHaveText("Drop it on an action, or move it on the timeline");
  await expect(page.locator("[data-ring-item]")).toHaveCount(4);
  await expect(tray(page)).toBeHidden();

  await onto(page, "drop");
  await expect(cap(page)).toHaveText("Drop · Make it a drop set");
  await page.mouse.up();
  await expect(acts(page)).toHaveCount(0);
  await expect(page.locator("[data-ring-item]")).toHaveCount(0);
  await expect(sets(page).nth(1).locator('[data-set-tag="drop"]')).toBeVisible();
  // The tray is back.
  await expect(tray(page)).toBeVisible();

  // Onto Copy: one more set, right after it.
  await holdSet(page, 0);
  await onto(page, "duplicate");
  await page.mouse.up();
  await expect(sets(page)).toHaveCount(4);
});

test("a button by the finger does it too", async ({ page }) => {
  await benchWorkout(page);
  await holdSet(page, 2);
  const ring = page.locator('[data-ring-item="warmup"]');
  const spot = (await ring.boundingBox())!;
  await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2, { steps: 8 });
  await expect(cap(page)).toHaveText("Warm-up · Make it a warm-up: it won't count");
  await page.mouse.up();
  await expect(acts(page)).toHaveCount(0);
  await expect(page.locator('[data-timeline] [data-set-tag="warmup"]')).toHaveCount(1);
});

test("let go where it was, the actions stay until a tap outside, which does nothing else", async ({ page }) => {
  await benchWorkout(page);
  await holdSet(page, 1);
  await page.mouse.up();
  await expect(cap(page)).toHaveText("Tap an action · anywhere else to close");
  await expect(page.locator("[data-menu]")).toBeVisible();
  await expect(page.locator(`[data-timeline] [data-set-node="${bench}-0"]`)).toBeVisible();

  // A tap on the first set's tick closes them and doesn't tick it.
  await page.locator(`[data-timeline] [data-set-node="${bench}-0"]`).click();
  await expect(acts(page)).toHaveCount(0);
  await expect(sets(page).nth(0)).not.toHaveAttribute("data-done", "");
  await expect(tray(page)).toBeVisible();

  // Pinned again, an action is a tap: Delete takes the set (with Undo).
  await holdSet(page, 2);
  await page.mouse.up();
  await expect(cap(page)).toHaveText("Tap an action · anywhere else to close");
  await acts(page).locator('[data-menu-item="delete"]').click();
  await expect(sets(page)).toHaveCount(2);
  await expect(acts(page)).toHaveCount(0);

  // Esc closes them too.
  await holdSet(page, 0);
  await page.mouse.up();
  await expect(cap(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(acts(page)).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Workout" })).toBeVisible();
});

test("⋯ on a photo pins the exercise's actions, with its menu's lines over them", async ({ page }) => {
  await benchWorkout(page);
  const more = page.locator(`[data-timeline] [data-exercise-menu="${bench}"]`);
  await more.click();
  await expect(acts(page).locator("[data-menu-item]")).toHaveText(["How to", "Swap", "Superset", "Rest", "Set", "Remove"]);
  // The first exercise has nothing to join: Superset is there but dim, and not by the finger.
  await expect(acts(page).locator('[data-menu-item="superset"]')).toBeDisabled();
  await expect(page.locator('[data-ring-item="superset"]')).toHaveCount(0);
  const info = page.locator(`[data-acts-info] [data-info="${bench}"]`);
  await expect(info).toBeVisible();
  await expect(page.locator("[data-acts-info]")).toContainText("Barbell Bench Press - Medium Grip");
  // Never done before: the load suggestion says so ("First time: pick a weight that leaves about 3 reps").
  await expect(info.locator("[data-load-suggestion]")).toContainText("First time");

  // ⋯ again closes them.
  await more.click();
  await expect(acts(page)).toHaveCount(0);

  // Set adds one more.
  await more.click();
  await acts(page).locator('[data-menu-item="add-set"]').click();
  await expect(sets(page)).toHaveCount(4);
  await expect(acts(page)).toHaveCount(0);
});
