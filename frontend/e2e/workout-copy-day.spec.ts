import { expect, test, type Page } from "@playwright/test";
import { addToWorkout } from "./timeline";

// Copy a day (README, *Logging a workout*): an empty Quick start lists the last days done (and the plan's), a tap
// each copies its exercises in, with Undo; + → Copy a day… does the same after what's there. The clock waits for
// the first set ticked off.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

const bench = "barbell-bench-press-medium-grip";
const squat = "barbell-squat";
const pullups = "pullups";

async function setup(page: Page): Promise<string> {
  const oid = `e2e-copy-day-${Date.now()}-${test.info().project.name}`;
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const day = (back: number) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() - back * 86_400_000));
    return { zone, today: day(0), days: [day(1), day(3)] };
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
  const set = (exerciseId: string, block: number, kg: number | null, reps: number) => ({ exerciseId, block, type: "working", kg, reps, rir: 2, doneAt: new Date().toISOString() });
  const workouts = [
    { date: when.days[0], name: "Push day", sets: [set(bench, 0, 80, 8), set(bench, 0, 80, 8), set(pullups, 1, null, 10)] },
    { date: when.days[1], name: "Legs", sets: [set(squat, 0, 100, 5), set(squat, 0, 100, 5), set(squat, 0, 100, 5)] },
  ];
  for (const workout of workouts) {
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid),
      data: { date: workout.date, name: workout.name, timeZone: when.zone, kind: "strength", status: "done", sets: workout.sets },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  return oid;
}

test("An empty Quick start copies a day done before, with Undo; + copies another after it; the clock starts with the first set", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  // The sheet is named after the workout, so it's "Push day" once that's copied in.
  const workout = page.getByRole("dialog", { name: /^(Workout|Push day)$/ });

  // Not started: the clock waits, and the card lists the days done, newest first.
  await expect(workout.locator("[data-workout-status]")).toHaveText("Starts with your first set");
  await expect(workout.locator("[data-workout-times-chip]")).toHaveText(/Set start$/);
  const card = workout.locator("[data-copy-day]");
  await expect(card).toBeVisible();
  const rows = card.locator("[data-copy-row]");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Push day");
  await expect(rows.first()).toContainText("Barbell Bench Press, Pullups");
  await expect(rows.nth(1)).toContainText("Legs");

  // A tap copies it in: its name, its exercises and sets (empty, numbers from last time), and the card goes.
  await rows.first().click();
  await expect(page.getByText("Copied Push day · 2 exercises")).toBeVisible();
  await expect(workout.getByRole("heading", { name: "Push day" })).toBeVisible();
  await expect(workout.locator(`[data-set][data-exercise="${bench}"]`)).toHaveCount(2);
  // (Pullups waits folded under its name, as an exercise after the one going does.)
  await expect(workout.getByRole("button", { name: "Pullups 1 set" })).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(workout.locator("[data-workout-status]")).toHaveText("Starts with your first set · 3 sets");

  // Undo takes it back out.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(workout.locator("[data-set]")).toHaveCount(0);
  await expect(card).toBeVisible();
  await expect(workout.getByRole("heading", { name: "Workout" })).toBeVisible();

  // Again, then Legs after it from the + menu: its exercises go in after.
  await rows.first().click();
  await expect(workout.locator(`[data-set][data-exercise="${bench}"]`)).toHaveCount(2);
  await workout.locator("[data-timeline-add]").click();
  await page.getByRole("menuitem", { name: /Copy a day/ }).click();
  await page.getByRole("menuitem", { name: /^Legs/ }).click();
  await expect(page.getByText("Copied Legs · 1 exercise")).toBeVisible();
  await expect(workout.getByRole("button", { name: "Barbell Squat 3 sets" })).toBeVisible();
  await expect(workout.getByRole("heading", { name: "Push day" })).toBeVisible();

  // The first set ticked off starts the clock, and says so.
  await workout.getByRole("button", { name: "Set 1 done" }).first().click();
  await expect(page.getByText(/^Started \d{2}:\d{2}, with your first set$/)).toBeVisible();
  await expect(workout.locator("[data-workout-times-chip]")).toHaveText(/\d{2}:\d{2} – now$/);
  await expect(workout.getByText(/^Started \d{2}:\d{2}$/)).toBeVisible();
});

test("A workout put together ahead stays ready on Train until its first set", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  const workout = page.getByRole("dialog", { name: "Workout", exact: true });
  await addToWorkout(page, "add-exercise");
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  await adding.getByLabel("Search exercises").fill("barbell squat");
  await adding.getByRole("button", { name: "Add Barbell Squat", exact: true }).click();
  await expect(workout.locator(`[data-set][data-exercise="${squat}"]`).first()).toBeVisible();
  await workout.getByRole("button", { name: "Hide the workout" }).click();

  const going = page.locator("[data-workout-card]");
  await expect(going).toContainText("Workout ready");
  await expect(going).toContainText("Starts with your first set");
  await going.getByRole("button", { name: "Open" }).click();
  await workout.getByRole("button", { name: "Set 1 done" }).click();
  await workout.getByRole("button", { name: "Hide the workout" }).click();
  await expect(going).toContainText("Workout in progress");
  await expect(going.getByRole("button", { name: "Resume" })).toBeVisible();
});

test("Done already: a workout not started becomes one logged afterwards, copies a day, logs on the dock, and saves to History", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  await page.goto("/train");
  // Quick start is the live one; Done already under it in the same shape.
  await expect(page.locator("[data-start-workout]")).toContainText("Live, as you go");
  await expect(page.locator("[data-start-past]")).toContainText("Log a workout with its day and times");

  // Opened live and not started, the other kind is a tap away; End says what starts it.
  await page.getByRole("button", { name: "Empty workout" }).click();
  const live = page.getByRole("dialog", { name: "Workout" });
  await expect(live.locator("[data-workout-start]")).toHaveText(/Start/);
  await live.locator("[data-log-as-past]").click();

  // Logged afterwards: it says so at the top and what Save keeps at the bottom; no clock.
  const log = page.getByRole("dialog", { name: "Log a workout" });
  await expect(log.locator("[data-past-status]")).toHaveText("Done before · tick the sets you did");
  await expect(log.locator("[data-past-times]")).toContainText("Today");
  await log.locator("[data-copy-row]").first().click();
  await expect(page.getByText("Copied Push day · 2 exercises")).toBeVisible();
  await expect(log.locator("h2")).toHaveText("Push day");
  await expect(log.locator("[data-past-status]")).toHaveText("Done before · 0 of 3 sets ticked");
  await expect(log.locator("[data-past-foot]")).toHaveText("Tick each set you did. Only ticked sets are saved.");

  // A tap on a set docks it; Log takes last time's numbers, with no clock started and no rest.
  const benchSets = log.locator(`[data-set][data-exercise="${bench}"]`);
  await benchSets.first().locator("[data-cell]").first().click();
  const dock = log.locator("[data-set-panel]");
  await expect(dock.locator("[data-dock-name]")).toHaveText(/Barbell Bench Press/);
  await dock.locator("[data-dock-log]").click();
  await expect(benchSets.first()).toHaveAttribute("data-done", "");
  await expect(benchSets.first().locator('[data-cell$="-kg"]')).toContainText("80");
  await expect(page.getByText(/^Started /)).toHaveCount(0);
  await dock.locator("[data-dock-log]").click();
  await expect(log.locator("[data-past-status]")).toHaveText("Done before · 2 of 3 sets ticked");
  await dock.locator("[data-dock-hide]").click();
  await expect(log.locator("[data-past-foot]")).toHaveText("1 not ticked is left out");
  await log.locator("[data-past-save]").click();
  await expect(log).toHaveCount(0);

  const today = await page.evaluate(() => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()));
  const list = await page.request.get(`/api/workouts?from=${today}&to=${today}`, { headers: headers(oid) });
  const saved = (await list.json()).workouts as { name: string | null; exercises: string[] }[];
  expect(saved.map((each) => [each.name, each.exercises])).toEqual([["Push day", [bench]]]);
  await expect(page.locator("[data-workout-card]")).toHaveCount(0);
});

test("A workout done with no name is on the card as Workout, and copies in without naming this one", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    return { zone, date: new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() - 5 * 86_400_000)) };
  });
  const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
    headers: headers(oid),
    data: { date: when.date, name: null, timeZone: when.zone, kind: "strength", status: "done", sets: [{ exerciseId: squat, block: 0, type: "working", kg: 90, reps: 5, rir: 2, doneAt: new Date().toISOString() }] },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  const workout = page.getByRole("dialog", { name: "Workout" });
  const rows = workout.locator("[data-copy-day] [data-copy-row]");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(2)).toContainText(/^Workout · /);
  await rows.nth(2).click();
  await expect(page.getByText(/^Copied .+'s workout · 1 exercise$/)).toBeVisible();
  await expect(workout.getByRole("heading", { name: "Workout" })).toBeVisible();
});
