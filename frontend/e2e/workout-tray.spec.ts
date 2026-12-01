import { expect, test, type Page } from "@playwright/test";

// The tray on a free workout (README *Logging a workout* → *Tray*): an empty Quick start isn't blank, it opens on
// the day's suggestions; a tap adds one at the end, a hold carries it onto the timeline, ⌕ opens the picker, and the
// Tools chip turns to the tools.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

async function setup(page: Page): Promise<void> {
  const oid = `e2e-tray-${Date.now()}-${test.info().project.name}`;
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

const chips = (page: Page) => page.getByRole("group", { name: "Tray" }).getByRole("button");
/** The suggestions on the page showing. */
const shown = (page: Page) => page.locator("[data-tray-pick]:visible");

test("an empty Quick start opens on the day's suggestions: a tap adds one, the Tools chip turns to the tools, ⌕ opens the picker", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await expect(page.getByRole("dialog", { name: "Workout" })).toBeVisible();

  // Not blank: the day's page (nothing to go by is full body), five suggestions, ⌕, and no Tools yet.
  await expect(chips(page).first()).toHaveText("Full body");
  await expect(chips(page).first()).toHaveAttribute("aria-pressed", "true");
  await expect(chips(page).filter({ hasText: /^Tools$/ })).toHaveCount(0);
  await expect(shown(page)).toHaveCount(5);
  await expect(page.locator("[data-tray-find]")).toBeVisible();

  // A tap adds it at the end; it opens on the timeline, and Tools comes first in the row while the page stays.
  const first = (await shown(page).first().getAttribute("data-tray-pick"))!;
  await shown(page).first().click();
  await expect.poll(() => order(page)).toEqual([first]);
  await expect(page.locator(`[data-timeline] [data-workout-exercise="${first}"][data-open]`)).toBeVisible();
  await expect(chips(page).first()).toHaveText("Tools");
  await expect(chips(page).nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(`[data-tray-pick="${first}"]`)).toHaveCount(0);

  // The Tools chip turns to the tools.
  await chips(page).first().click();
  await expect(page.locator('[data-tool="set"]')).toBeVisible();
  await expect(shown(page)).toHaveCount(0);

  // ⌕ opens the picker over the workout; a tap there adds at the end too.
  await page.locator("[data-tray-find]").click();
  const picker = page.locator("[data-workout-picker]");
  await expect(picker).toBeVisible();
  await picker.getByLabel("Search exercises").fill("bent over barbell row");
  await picker.getByRole("button", { name: "Add Bent Over Barbell Row", exact: true }).click();
  await expect(picker).toHaveCount(0);
  await expect.poll(() => order(page)).toEqual([first, "bent-over-barbell-row"]);
});

test("an empty Quick start's + opens the picker, and a suggestion held is carried onto the timeline", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await expect(page.getByRole("dialog", { name: "Workout" })).toBeVisible();

  // "Add the first exercise" opens the picker, not the full Add exercise screen.
  const picker = page.locator("[data-workout-picker]");
  await page.locator("[data-timeline] [data-timeline-add]").click();
  await expect(picker).toBeVisible();
  await picker.getByLabel("Search exercises").fill("barbell bench press");
  await picker.getByRole("button", { name: "Add Barbell Bench Press - Medium Grip", exact: true }).click();
  await expect(picker).toHaveCount(0);
  const bench = "barbell-bench-press-medium-grip";
  await expect.poll(() => order(page)).toEqual([bench]);

  // A bench press makes it a push day; held still, a suggestion lifts and goes where it's let go: before the bench press.
  await expect(chips(page).nth(1)).toHaveText("Push day");
  await expect(chips(page).nth(1)).toHaveAttribute("aria-pressed", "true");
  const cell = shown(page).first();
  const id = (await cell.getAttribute("data-tray-pick"))!;
  const from = (await cell.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await expect(page.locator("[data-tool-about]")).toBeVisible();
  const heading = (await page.locator('[data-timeline] [data-row^="ex:"]').first().boundingBox())!;
  await page.mouse.move(heading.x + heading.width / 2, heading.y + 2, { steps: 12 });
  await expect(page.locator("[data-tool-note]")).toContainText("before Barbell Bench Press");
  await page.mouse.up();
  await expect.poll(() => order(page)).toEqual([id, bench]);
  await expect(page.locator("[data-tool-about]")).toHaveCount(0);
});
