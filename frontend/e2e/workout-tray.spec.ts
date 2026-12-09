import { expect, test, type Page } from "@playwright/test";
import { dragMode } from "./timeline";

// The tray on a free workout (README *Logging a workout* → *Tray*): an empty Quick start isn't blank, it opens on
// the day's suggestions; a tap adds one at the end, a hold carries it onto the timeline, ⌕ opens the picker, and the
// tools' button beside it turns to the tools (still the first page of the swipe, with no chip of its own).

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });
// The drags and the menus of drag mode (README *Ghosts*): taps are the default.
test.beforeEach(({ page }) => dragMode(page));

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
/** The tools' button beside ⌕. */
const toolsButton = (page: Page) => page.locator("[data-tray-tools]");
/** The suggestions on the page showing. */
const shown = (page: Page) => page.locator("[data-tray-pick]:visible");

test("an empty Quick start opens on the day's suggestions: a tap adds one, the tools' button turns to the tools, ⌕ opens the picker", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await expect(page.getByRole("dialog", { name: "Workout" })).toBeVisible();

  // Not blank: the day's page (nothing to go by is full body), five suggestions, ⌕, and the tools' button there but off.
  await expect(chips(page).first()).toHaveText("Full body");
  await expect(chips(page).first()).toHaveAttribute("aria-pressed", "true");
  await expect(chips(page).filter({ hasText: /^Tools$/ })).toHaveCount(0);
  await expect(toolsButton(page)).toBeDisabled();
  await expect(shown(page)).toHaveCount(5);
  await expect(page.locator("[data-tray-find]")).toBeVisible();

  // A tap adds it at the end; it opens on the timeline, and the tools' button comes on while the page stays. The chips
  // still name the suggestion pages only.
  const first = (await shown(page).first().getAttribute("data-tray-pick"))!;
  await shown(page).first().click();
  await expect.poll(() => order(page)).toEqual([first]);
  await expect(page.locator(`[data-timeline] [data-workout-exercise="${first}"][data-open]`)).toBeVisible();
  await expect(toolsButton(page)).toBeEnabled();
  await expect(toolsButton(page)).toHaveAttribute("aria-pressed", "false");
  await expect(chips(page).filter({ hasText: /^Tools$/ })).toHaveCount(0);
  await expect(chips(page).first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(`[data-tray-pick="${first}"]`)).toHaveCount(0);

  // The tools' button turns to the tools, and stays lit there; no chip is.
  await toolsButton(page).click();
  await expect(toolsButton(page)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[aria-label="Tray"] [aria-pressed="true"]')).toHaveCount(0);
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
  await expect(chips(page).first()).toHaveText("Push day");
  await expect(chips(page).first()).toHaveAttribute("aria-pressed", "true");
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

test("⌕ opens the picker on the page showing, and on a touch screen a tool turns the page sideways and lifts going up", async ({ page, browserName }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  const picker = page.locator("[data-workout-picker]");
  await page.locator("[data-timeline] [data-timeline-add]").click();
  await picker.getByLabel("Search exercises").fill("barbell bench press");
  await picker.getByRole("button", { name: "Add Barbell Bench Press - Medium Grip", exact: true }).click();
  await expect(picker).toHaveCount(0);

  // On the Chest page, ⌕ opens the picker on chest for the push day.
  await expect(chips(page).first()).toHaveText("Push day");
  await chips(page).filter({ hasText: /^Chest$/ }).click();
  await expect(chips(page).filter({ hasText: /^Chest$/ })).toHaveAttribute("aria-pressed", "true");
  await page.locator("[data-tray-find]").click();
  await expect(picker).toBeVisible();
  await expect(picker.locator('[data-picker-muscle="chest"]')).toHaveAttribute("aria-pressed", "true");
  await expect(picker.locator('[data-picker-day="push"]')).toHaveAttribute("aria-pressed", "true");
  await picker.getByRole("button", { name: "Close the picker" }).click();
  await expect(picker).toHaveCount(0);

  // New to you: the day's lifts never done.
  await chips(page).filter({ hasText: /^New to you$/ }).click();
  await page.locator("[data-tray-find]").click();
  await expect(picker.locator('[data-picker-from="new"]')).toHaveAttribute("aria-pressed", "true");
  await expect(picker.locator("[data-picker-muscle][aria-pressed=true]")).toHaveCount(0);
  await picker.getByRole("button", { name: "Close the picker" }).click();

  // From the tools' page it opens as it was: nothing picked but the day.
  await toolsButton(page).click();
  await expect(page.locator('[data-tools] [data-tool="set"]')).toBeInViewport();
  await page.locator("[data-tray-find]").click();
  await expect(picker.locator("[data-picker-muscle][aria-pressed=true], [data-picker-from][aria-pressed=true]")).toHaveCount(0);
  await picker.getByRole("button", { name: "Close the picker" }).click();
  await expect(picker).toHaveCount(0);

  if (browserName !== "chromium") return; // the touches below need CDP
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
  const tool = (await page.locator('[data-tools] [data-tool="set"]').boundingBox())!;
  const x = tool.x + tool.width / 2;
  const y = tool.y + tool.height / 2;

  // Sideways from a tool: the page turns (the tools are still in the swipe), nothing lifts.
  await touch("touchStart", x, y);
  for (let step = 1; step <= 10; step++) await touch("touchMove", x - step * 20, y);
  await expect(page.locator("[data-tool-note]")).toHaveCount(0);
  await touch("touchEnd", x - 200, y);
  await expect(toolsButton(page)).toHaveAttribute("aria-pressed", "false");
  await expect(chips(page).first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-tool-note]")).toHaveCount(0);

  // Up from a tool: it lifts; back down onto the card, it goes back.
  await toolsButton(page).click();
  await expect(page.locator('[data-tools] [data-tool="set"]')).toBeInViewport();
  const again = (await page.locator('[data-tools] [data-tool="set"]').boundingBox())!;
  const ax = again.x + again.width / 2;
  const ay = again.y + again.height / 2;
  await touch("touchStart", ax, ay);
  for (let step = 1; step <= 6; step++) await touch("touchMove", ax, ay - step * 15);
  await expect(page.locator("[data-tool-note]")).toBeVisible();
  for (let step = 5; step >= 0; step--) await touch("touchMove", ax, ay - step * 15);
  await touch("touchEnd", ax, ay);
  await expect(page.locator("[data-tool-note]")).toHaveCount(0);
  await expect(page.locator('[data-timeline] [data-set][data-exercise="barbell-bench-press-medium-grip"]')).toHaveCount(3);
});
