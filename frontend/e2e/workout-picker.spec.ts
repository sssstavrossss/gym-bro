import { expect, test, type Page } from "@playwright/test";
import { addToWorkout } from "./timeline";

// The picker over the workout (README *Logging a workout* → *Picker*): + Add → Exercise and the Exercise tool open
// it for their place instead of leaving the workout; a tap adds; its filters narrow the list; typing folds them away.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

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
  // An empty workout's + still opens Add exercise, the full screen.
  await addToWorkout(page, "add-exercise");
  const screen = page.getByRole("dialog", { name: "Add exercise" });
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
