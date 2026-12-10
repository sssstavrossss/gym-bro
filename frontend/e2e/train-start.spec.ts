import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { pick, setRow } from "./dial";

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

async function setup(page: Page): Promise<string> {
  const oid = `e2e-train-start-${Date.now()}-${test.info().project.name}`;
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

test("A first visit: start a workout, make a plan, explore by body area, and log what you did before, in the page's order", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");

  // The order: Quick start, Make a plan, History (empty, saying what goes in it), Your training, Import, Explore.
  await expect(page.locator("[data-start-workout]")).toContainText("Quick start");
  await expect(page.locator("[data-plan-card]")).toContainText("Make a plan");
  await expect(page.locator("[data-history-empty]")).toHaveText("Workouts you finish show here.");
  const names = ["data-start-workout", "data-plan-card", "data-workout-history", "data-training-card", "data-import-card", "data-explore"];
  const order = await page.locator(".screen.train > .card").evaluateAll((cards, all) => cards.map((card) => all.find((name) => card.hasAttribute(name)) ?? "?"), names);
  expect(order).toEqual(names);
  await expect(page.locator("[data-import-card]")).toContainText("Trained before?");

  // A body area opens the library on that area.
  const explore = page.locator("[data-explore]");
  await explore.getByRole("button", { name: "Legs", exact: true }).click();
  const library = page.getByRole("dialog", { name: "Exercises" });
  const groups = library.getByRole("group", { name: "Muscle group" });
  await expect(groups.getByRole("button", { name: "Legs", exact: true })).toHaveAttribute("aria-pressed", "true");
  // Browsing doesn't raise the keyboard: the search field waits for a tap.
  await expect(library.getByLabel("Search exercises")).not.toBeFocused();
  await expect(library.locator('[data-exercise="barbell-squat"]:visible')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(library).toHaveCount(0);
  // The next time it opens from the top, on every area.
  await explore.locator("[data-explore-exercises]").click();
  await expect(groups.getByRole("button", { name: "All", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(library.getByRole("group", { name: "Type" }).getByRole("button", { name: "All", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");

  // ✨ opens Describe with nothing started (the exercises found start it); ← goes back where it came from, Train.
  await page.getByRole("button", { name: "Describe a workout" }).click();
  const describe = page.getByRole("dialog", { name: "Describe a workout" });
  await expect(describe.getByLabel("What you did")).toBeVisible();
  // WebKit can drop a tap made while the sheet is still sliding in; tap again until it lands.
  await expect(async () => {
    await describe.getByRole("button", { name: "Back", exact: true }).click();
    await expect(describe).toHaveCount(0, { timeout: 1000 });
  }).toPass();

  // Nothing was added, so nothing started: Quick start is back, with no workout in progress.
  await expect(page.locator("[data-workout-card]")).toHaveCount(0);
  await expect(page.locator("[data-start-workout]")).toBeVisible();

  // Done already, under Quick start; once saved, it shows in History and Import stops asking if you trained before.
  const history = page.locator("[data-workout-history]");
  await expect(page.locator("[data-start-past]")).toContainText("Done already");
  await page.locator("[data-start-log-past]").click();
  const log = page.getByRole("dialog", { name: "Log a workout" });
  await log.locator("[data-timeline-add]").click();
  const add = page.getByRole("dialog", { name: "Add exercise" });
  await add.getByLabel("Search exercises").fill("plank");
  await add.locator('[data-exercise="plank"]:visible').click();
  await pick(page, log.getByLabel("Set 1, Time"), 100);
  await log.getByRole("button", { name: "Set 1 done" }).click();
  await log.locator("[data-past-save]").click();
  await expect(log).toHaveCount(0);
  await expect(history).toContainText("Plank");
  await expect(page.locator("[data-history-empty]")).toHaveCount(0);
  await expect(page.locator("[data-import-card]")).toContainText("Bring in workouts from Strong or Hevy");

  const results = await new AxeBuilder({ page }).include("main").analyze();
  const serious = results.violations.filter((item) => item.impact === "serious" || item.impact === "critical");
  expect(serious, JSON.stringify(serious.map((item) => item.id))).toEqual([]);
});

test("Repeat starts the last workout again: its name, its exercises in order, and its sets' kinds, empty", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  const { zone, yesterday } = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() - 86_400_000));
    return { zone, yesterday: day };
  });
  const doneAt = `${yesterday}T17:00:00Z`;
  const put = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
    headers: { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" },
    data: {
      date: yesterday, timeZone: zone, name: "Leg day",
      sets: [
        { exerciseId: "barbell-squat", block: 0, type: "warmup", kg: 40, reps: 8, doneAt },
        { exerciseId: "barbell-squat", block: 0, type: "working", kg: 100, reps: 5, doneAt },
        { exerciseId: "barbell-squat", block: 0, type: "working", kg: 100, reps: 5, doneAt },
        { exerciseId: "plank", block: 1, type: "working", seconds: 60, doneAt },
      ],
    },
  });
  expect(put.status(), await put.text()).toBe(201);

  await page.goto("/train");
  const start = page.locator("[data-start-workout]");
  await expect(start).toContainText("repeat Leg day");
  await start.getByRole("button", { name: "Repeat Leg day", exact: true }).click();

  const workout = page.getByRole("dialog", { name: "Leg day" });
  await expect(workout).toBeVisible();
  const lifts = workout.locator("[data-workout-exercise]");
  await expect(lifts).toHaveCount(2);
  await expect(lifts.first()).toHaveAttribute("data-workout-exercise", "barbell-squat");
  // Two working sets as last time (the status counts working sets), none ticked off yet. Last time had a warm-up,
  // so this one has the ramp up to today's weight, from the empty bar.
  await expect(setRow(workout, "barbell-squat", 0).getByLabel(/kg$/)).toContainText("20");
  await expect(workout.locator("[data-workout-status]")).toContainText("Starts with your first set · 3 sets");
  // After a warm-up the rest is 15 s, whatever the lift: on the timeline ahead, and once it's ticked off.
  await expect(workout.locator("[data-pause-warmup]").first()).toHaveText("0:15");
  await workout.getByRole("button", { name: "Set 1 done" }).first().click();
  await expect(workout.locator("[data-rest]").getByRole("timer")).toHaveText(/^0:1[0-5]$/);
  await workout.getByRole("button", { name: "Discard" }).click();
});

test("History shows five workouts and scrolls the rest inside its card", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  const { zone, days } = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const format = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
    return { zone, days: Array.from({ length: 7 }, (_, i) => format(Date.now() - (i + 1) * 86_400_000)) };
  });
  for (const [i, day] of days.entries()) {
    const put = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" },
      data: { date: day, timeZone: zone, name: `Day ${i + 1}`, sets: [{ exerciseId: "barbell-squat", block: 0, type: "working", kg: 100, reps: 5, doneAt: `${day}T17:00:00Z` }] },
    });
    expect(put.status(), await put.text()).toBe(201);
  }

  await page.goto("/train");
  const list = page.locator("[data-history-list]");
  await expect(list.locator("[data-workout-row]")).toHaveCount(7);
  await expect(page.locator("[data-workout-history]").getByRole("button", { name: "Show more" })).toHaveCount(0);
  // The box ends at the fifth row's bottom; the sixth and seventh are below it, reached by scrolling the list.
  const fit = await list.evaluate((el) => {
    const rows = [...el.children] as HTMLElement[];
    return { height: el.clientHeight, fifth: rows[4].offsetTop + rows[4].offsetHeight, scrolls: el.scrollHeight > el.clientHeight + 1 };
  });
  expect(fit.scrolls).toBe(true);
  expect(Math.abs(fit.height - fit.fifth)).toBeLessThanOrEqual(1);
  await expect(page.locator("[data-workout-history] [data-scroll-bar]")).toBeVisible();
  await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(list.locator("[data-workout-row]").last()).toBeInViewport();
  await expect(list.locator("[data-workout-row]").last()).toContainText("Day 7");
});
