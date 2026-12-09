import { expect, test, type Page } from "@playwright/test";
import { addToWorkout, dragMode, toTools } from "./timeline";

// The picker over the workout (README *Logging a workout* → *Picker*): + Add → Exercise and the Exercise tool open
// it for their place instead of leaving the workout; a tap adds; its filters narrow the list; typing folds them away.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });
// The drags and the menus of drag mode (README *Ghosts*): taps are the default.
test.beforeEach(({ page }) => dragMode(page));

async function setup(page: Page): Promise<void> {
  const oid = `e2e-picker-${Date.now()}-${test.info().project.name}`;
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

const order = (page: Page) => page.locator("[data-timeline] [data-workout-exercise]").evaluateAll((all) => {
  const ids = all.map((el) => el.getAttribute("data-workout-exercise"));
  return ids.filter((id, at) => ids.indexOf(id) === at);
});

test("+ Add → Exercise opens the picker over the workout: its day, filters, a search, and a tap that adds at the end", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  // An empty workout's + opens the picker straight away (README *Tray*).
  await addToWorkout(page, "add-exercise");
  const screen = page.getByRole("dialog", { name: "Add exercise" });
  await expect(screen).toHaveAttribute("data-workout-picker", "");
  await screen.getByLabel("Search exercises").fill("barbell bench press");
  await screen.getByRole("button", { name: "Add Barbell Bench Press - Medium Grip", exact: true }).click();
  await expect(screen).toHaveCount(0);

  // With an exercise, + Add → Exercise opens the picker on the workout: the sheet keeps its title.
  await page.locator("[data-timeline] [data-timeline-add]").click();
  await page.locator('[data-menu] [data-menu-item="add-exercise"]').click();
  const picker = page.locator("[data-workout-picker]");
  await expect(picker).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Workout" })).toBeVisible();
  // A bench press makes it a push day, marked as read from the workout.
  await expect(picker.locator('[data-picker-day="push"]')).toHaveAttribute("aria-pressed", "true");
  await expect(picker.locator('[data-picker-day="push"]')).toHaveAccessibleName("Push, from the workout");
  await expect(picker.locator("[data-picker-title]")).toContainText("For your push day");
  await expect(picker.locator('[data-picker-item="barbell-bench-press-medium-grip"]')).toHaveCount(0);

  // Filters narrow it and say so; a second tap lets one go.
  await picker.locator('[data-picker-muscle="chest"]').click();
  await picker.locator('[data-picker-kit="dumbbell"]').click();
  await expect(picker.locator("[data-picker-title]")).toContainText(/^Chest · Dumbbell · \d+/);
  await expect(picker.locator('[data-picker-item="dumbbell-bench-press"]')).toBeVisible();
  await picker.locator('[data-picker-kit="dumbbell"]').click();
  await expect(picker.locator("[data-picker-title]")).toContainText(/^Chest · \d+/);

  // A search keeps to the muscle picked; let it go and the search covers the whole library. Typing folds the filters away.
  await picker.locator('[data-picker-muscle="chest"]').click();
  await picker.getByLabel("Search exercises").fill("bent over barbell row");
  await expect(picker.locator('[data-picker-muscle="chest"]')).toBeHidden();
  await expect(picker.locator("[data-picker-title]")).toContainText("found");
  await picker.getByRole("button", { name: "Add Bent Over Barbell Row", exact: true }).click();
  await expect(picker).toHaveCount(0);
  await expect.poll(() => order(page)).toEqual(["barbell-bench-press-medium-grip", "bent-over-barbell-row"]);
  await expect(page.locator('[data-timeline] [data-workout-exercise="bent-over-barbell-row"][data-open]')).toBeVisible();
});

test("the Exercise tool opens the picker for its place; ⌄, Esc and Back put it away", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await addToWorkout(page, "add-exercise");
  const screen = page.getByRole("dialog", { name: "Add exercise" });
  await screen.getByLabel("Search exercises").fill("barbell bench press");
  await screen.getByRole("button", { name: "Add Barbell Bench Press - Medium Grip", exact: true }).click();
  await expect(screen).toHaveCount(0);

  const picker = page.locator("[data-workout-picker]");
  // ⌄ puts it away.
  await page.locator("[data-timeline] [data-timeline-add]").click();
  await page.locator('[data-menu] [data-menu-item="add-exercise"]').click();
  await picker.locator("[data-picker-close]").click();
  await expect(picker).toHaveCount(0);
  // So do Esc and system Back, and the workout stays open.
  await page.locator("[data-timeline] [data-timeline-add]").click();
  await page.locator('[data-menu] [data-menu-item="add-exercise"]').click();
  await expect(picker).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await page.locator("[data-timeline] [data-timeline-add]").click();
  await page.locator('[data-menu] [data-menu-item="add-exercise"]').click();
  await expect(picker).toBeVisible();
  await page.goBack();
  await expect(picker).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Workout" })).toBeVisible();

  // The Exercise tool dropped on the bench press's heading: the picker adds before it.
  const heading = page.locator('[data-timeline] [data-row^="ex:"]').first();
  const box = (await heading.boundingBox())!;
  await toTools(page);
  const tool = (await page.locator('[data-tool="exercise"]').boundingBox())!;
  await page.mouse.move(tool.x + tool.width / 2, tool.y + tool.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 2, { steps: 12 });
  await expect(page.locator("[data-tool-note]")).toContainText("Add an exercise before Barbell Bench Press");
  await page.mouse.up();
  await expect(picker).toBeVisible();
  await expect(picker.locator("[data-picker-title]")).toContainText("Before Bench Press");
  await picker.getByLabel("Search exercises").fill("bent over barbell row");
  await picker.getByRole("button", { name: "Add Bent Over Barbell Row", exact: true }).click();
  await expect.poll(() => order(page)).toEqual(["bent-over-barbell-row", "barbell-bench-press-medium-grip"]);
});

async function withBench(page: Page) {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await addToWorkout(page, "add-exercise");
  const screen = page.getByRole("dialog", { name: "Add exercise" });
  await screen.getByLabel("Search exercises").fill("barbell bench press");
  await screen.getByRole("button", { name: "Add Barbell Bench Press - Medium Grip", exact: true }).click();
  await expect(screen).toHaveCount(0);
  await page.locator("[data-timeline] [data-timeline-add]").click();
  await page.locator('[data-menu] [data-menu-item="add-exercise"]').click();
  const picker = page.locator("[data-workout-picker]");
  await expect(picker).toBeVisible();
  return picker;
}

test("an exercise pulled out of the picker is carried onto the timeline: it goes where it's let go, or back", async ({ page }) => {
  const picker = await withBench(page);
  await picker.getByLabel("Search exercises").fill("bent over barbell row");
  const cell = picker.locator('[data-picker-item="bent-over-barbell-row"]');
  await expect(cell).toBeVisible();

  // Pulled out and let go over the bin: back in the picker, nothing added.
  let from = (await cell.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + 4, { steps: 3 });
  await expect(picker).toHaveClass(/carrying/);
  await expect(page.locator("[data-tool-about]")).toContainText("Bent Over Barbell Row");
  const bin = (await page.locator("[data-tool-bin]").boundingBox())!;
  await page.mouse.move(bin.x + bin.width / 2, bin.y + bin.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(picker).not.toHaveClass(/carrying/);
  await expect(picker).toBeVisible();
  await expect.poll(() => order(page)).toEqual(["barbell-bench-press-medium-grip"]);

  // Held still, it lifts too; let go on the bench press's heading, it goes before it and the picker is done.
  await picker.getByLabel("Search exercises").fill("bent over barbell row");
  from = (await cell.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + 20);
  await page.mouse.down();
  await expect(picker).toHaveClass(/carrying/);
  const heading = (await page.locator('[data-timeline] [data-row^="ex:"]').first().boundingBox())!;
  await page.mouse.move(heading.x + heading.width / 2, heading.y + 2, { steps: 12 });
  await expect(page.locator("[data-tool-note]")).toContainText("Add Bent Over Barbell Row before Barbell Bench Press");
  await expect(page.locator("[data-tool-shadow]")).toContainText("Bent Over Barbell Row");
  await page.mouse.up();
  await expect(picker).toHaveCount(0);
  await expect.poll(() => order(page)).toEqual(["bent-over-barbell-row", "barbell-bench-press-medium-grip"]);
  await expect(page.locator('[data-timeline] [data-workout-exercise="bent-over-barbell-row"][data-open]')).toBeVisible();
});

test("on a touch screen a swipe scrolls the picker, a hold lifts the exercise", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "touch drag needs CDP");
  const picker = await withBench(page);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
  const cell = picker.locator("[data-picker-item]").nth(4);
  const id = await cell.getAttribute("data-picker-item");
  const box = (await cell.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  // A quick swipe is a scroll: nothing lifts.
  await touch("touchStart", x, y);
  for (let step = 1; step <= 6; step++) await touch("touchMove", x, y - step * 10);
  await page.waitForTimeout(450);
  await touch("touchEnd", x, y - 60);
  await expect(picker).not.toHaveClass(/carrying/);
  await expect(page.locator("[data-tool-note]")).toHaveCount(0);

  // A hold lifts it; carried to the end of the timeline, it's added there.
  const again = (await picker.locator(`[data-picker-item="${id}"]`).boundingBox())!;
  const hx = again.x + again.width / 2;
  const hy = again.y + again.height / 2;
  await touch("touchStart", hx, hy);
  await page.waitForTimeout(450);
  await expect(picker).toHaveClass(/carrying/);
  const add = (await page.locator("[data-timeline] [data-timeline-add]").boundingBox())!;
  // The tool rides over the finger, so the finger goes a little under the place.
  for (let step = 1; step <= 10; step++) await touch("touchMove", hx + ((add.x + 60 - hx) * step) / 10, hy + ((add.y + 40 - hy) * step) / 10);
  await expect(page.locator("[data-tool-note]")).toContainText("at the end");
  await touch("touchEnd", add.x + 60, add.y + 40);
  await expect(picker).toHaveCount(0);
  await expect.poll(async () => (await order(page)).at(-1)).toBe(id);
});

test("the picker stays under the times card, so what it says can be read, and its search has room over it", async ({ page }) => {
  const picker = await withBench(page);
  // It slides in: wait for it to come to rest.
  let last = "";
  await expect.poll(async () => {
    const now = String(Math.round((await picker.boundingBox())!.y));
    const still = now === last;
    last = now;
    return still;
  }, { intervals: [150] }).toBe(true);
  const box = (await picker.boundingBox())!;
  const head = (await picker.locator(".phead").boundingBox())!;
  // As much room over the search row as beside it.
  expect(Math.round(head.y - box.y)).toBe(Math.round(head.x - box.x));

  // The times card opened while it's up: the picker gets shorter, its top under the card.
  await page.locator("[data-workout-times-chip]").click();
  const times = page.locator("[data-workout-times]");
  await expect(times).toBeVisible();
  await expect.poll(async () => {
    const card = (await times.boundingBox())!;
    const now = (await picker.boundingBox())!;
    return now.y >= card.y + card.height;
  }).toBe(true);
  // Closed again, it takes the room back.
  await page.locator("[data-workout-times-chip]").click();
  await expect(times).toHaveCount(0);
  await expect.poll(async () => Math.round((await picker.boundingBox())!.y)).toBe(Math.round(box.y));
});

test("Describe opened from the picker goes back to the picker as it was left, by ← or system Back", async ({ page }) => {
  const picker = await withBench(page);
  await picker.locator('[data-picker-muscle="back"]').click();
  await picker.locator('[data-picker-kit="barbell"]').click();
  await expect(picker.locator('[data-picker-muscle="back"]')).toHaveAttribute("aria-pressed", "true");
  const results = picker.locator("[data-picker-results]");
  await results.evaluate((el) => { el.scrollTop = 120; });
  const scrolled = await results.evaluate((el) => el.scrollTop);

  // ✨ opens Describe; ← comes back to the workout with the picker open on the same filters, as far down.
  await picker.locator("[data-describe-workout]").click();
  const describe = page.getByRole("dialog", { name: "Describe a workout" });
  await expect(describe).toBeVisible();
  await expect(picker).toHaveCount(0);
  await describe.getByRole("button", { name: "Back to the workout" }).click();
  await expect(picker).toBeVisible();
  await expect(picker.locator('[data-picker-muscle="back"]')).toHaveAttribute("aria-pressed", "true");
  await expect(picker.locator('[data-picker-kit="barbell"]')).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => results.evaluate((el) => el.scrollTop)).toBe(scrolled);

  // The same with system Back.
  await picker.locator("[data-describe-workout]").click();
  await expect(describe).toBeVisible();
  await page.goBack();
  await expect(picker).toBeVisible();
  await expect(picker.locator('[data-picker-muscle="back"]')).toHaveAttribute("aria-pressed", "true");

  // Back again closes the picker, as before: the workout's timeline, no picker.
  await page.goBack();
  await expect(picker).toHaveCount(0);
  await expect(page.locator("[data-timeline]")).toBeVisible();
});
