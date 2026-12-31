import { expect, test, type Page } from "./base";
import { pick, setRow } from "./dial";
import { closeMenu, dragMode, exerciseMenu, menu } from "./timeline";

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });
// The drags and the menus of drag mode (README *Ghosts*): taps are the default.
test.beforeEach(({ page }) => dragMode(page));

async function setup(page: Page) {
  const oid = `e2e-load-${Date.now()}-${test.info().project.name}`;
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const format = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
    const day = 86_400_000;
    return { zone, today: format(new Date()), tomorrow: format(new Date(Date.now() + day)), earlier: format(new Date(Date.now() - 6 * day)), days: [format(new Date(Date.now() - 4 * day)), format(new Date(Date.now() - 2 * day))] };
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
  return { oid, ...when };
}

const set = (exerciseId: string, kg: number, reps: number, rir: number) => ({ exerciseId, block: 0, type: "working", kg, reps, rir, doneAt: new Date().toISOString() });

test("a plan workout suggests each lift's weight from the last two times, and ticking a set takes it", async ({ page }) => {
  await page.goto("/");
  const { oid, zone, days } = await setup(page);
  const weekday = await page.evaluate(() => (new Date().getDay() + 6) % 7);
  const made = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: [0, 1, 2, 3].map((n) => (weekday + n) % 7).sort((a, b) => a - b), minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], timeZone: "UTC" },
  });
  expect(made.status(), await made.text()).toBe(201);
  const ids = ((await made.json()).workouts[0].exercises as { exerciseId: string }[]).map((exercise) => exercise.exerciseId);
  expect(ids.slice(0, 3)).toEqual(["barbell-bench-press-medium-grip", "bent-over-barbell-row", "standing-military-press"]);

  // Free workouts before the plan: the bench reached the top of its range; the row fell short twice.
  const bench = "barbell-bench-press-medium-grip";
  const row = "bent-over-barbell-row";
  for (const [index, date] of days.entries()) {
    const sets = [set(row, 70, 5, 1), set(row, 70, 4, 0)];
    if (index === 1) sets.push(set(bench, 60, 10, 3), set(bench, 60, 10, 3), set(bench, 60, 11, 3));
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, { headers: headers(oid), data: { date, timeZone: zone, kind: "strength", status: "done", sets } });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }

  await page.goto("/train");
  await page.locator("[data-up-next]").getByRole("button", { name: "Start Upper A" }).click();
  const workout = page.getByRole("dialog", { name: "Upper A" });

  const benchSet = setRow(workout, bench, 0);
  // The exercise's menu, from its photo on the rail, says what to lift and why.
  const up = (await exerciseMenu(page, bench)).locator('[data-load-suggestion="up"]');
  await expect(up).toHaveText("Try 62.5 kg for 8, 8, 9 reps, up 2.5: every set reached 10 last time");
  // A step up climbs, a step down is a feather.
  await expect(up).toHaveAttribute("data-advice-icon", "climb");
  await closeMenu(page);
  // The suggestion is the set's grey hint, and ticking it off takes it.
  await expect(benchSet.getByLabel("Set 1, kg")).toContainText("62.5");
  // The reps are worked out for the new weight, not the bottom of the range.
  await expect(benchSet.getByLabel("Set 1, Reps")).toContainText("8");
  await expect(setRow(workout, bench, 2).getByLabel("Set 3, Reps")).toContainText("9");
  await benchSet.getByRole("button", { name: "Set 1 done" }).click();
  await expect(benchSet).toHaveAttribute("data-done", "");
  await expect(benchSet.getByLabel("Set 1, kg")).toContainText("62.5");
  await expect(benchSet.getByLabel("Set 1, Reps")).toContainText("8");

  await workout.locator(`[data-workout-exercise="${row}"]`).getByRole("button").first().click();
  await expect(workout.locator(`[data-workout-exercise="${row}"][data-open]`)).toBeVisible();
  const down = (await exerciseMenu(page, row)).locator('[data-load-suggestion="ease"]');
  await expect(down).toHaveText("Try 62.5 kg, down 7.5: short of the range twice");
  await expect(down).toHaveAttribute("data-advice-icon", "feather");
  await closeMenu(page);
  await expect(setRow(workout, row, 0).getByLabel("Set 1, kg")).toContainText("62.5");

  const press = await exerciseMenu(page, "standing-military-press");
  await expect(press.locator('[data-load-suggestion="first"]')).toHaveText("First time: pick a weight that leaves about 3 reps");
  await expect(press.locator('[data-info="standing-military-press"]')).not.toContainText("· First time");
  await closeMenu(page);
});

test("on a Not 100% day the line says it's lighter today, with the reps for the sets there are", async ({ page }) => {
  await page.goto("/");
  const { oid, zone, today, tomorrow, days } = await setup(page);
  const weekday = await page.evaluate(() => (new Date().getDay() + 6) % 7);
  const made = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: [0, 1, 2, 3].map((n) => (weekday + n) % 7).sort((a, b) => a - b), minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], timeZone: "UTC" },
  });
  expect(made.status(), await made.text()).toBe(201);
  // Four sets last time; a Not 100% day has fewer.
  const bench = "barbell-bench-press-medium-grip";
  const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
    headers: headers(oid),
    data: { date: days[1], timeZone: zone, kind: "strength", status: "done", sets: [set(bench, 70, 9, 2), set(bench, 70, 8, 2), set(bench, 70, 8, 1), set(bench, 70, 7, 1)] },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  const life = await page.request.post("/api/life", { headers: headers(oid), data: { kind: "sick", mode: "lighter", from: today, to: tomorrow, note: null } });
  expect(life.ok(), await life.text()).toBeTruthy();

  await page.goto("/train");
  await expect(page.locator("[data-next-line]").first()).toContainText("lighter, not 100%");
  await page.locator("[data-up-next]").getByRole("button", { name: "Start Upper A" }).click();
  const workout = page.getByRole("dialog", { name: "Upper A" });
  const line = (await exerciseMenu(page, bench)).locator('[data-load-suggestion="lighter"]');
  await expect(line).toHaveText("Lighter today: stay at 70 kg for 6, 5 reps");
  await expect(line).toHaveAttribute("data-advice-icon", "feather");
  await closeMenu(page);
  // The line's reps are the sets' own hints, one each.
  await expect(setRow(workout, bench, 0).getByLabel("Set 1, Reps")).toContainText("6");
  await expect(setRow(workout, bench, 1).getByLabel("Set 2, Reps")).toContainText("5");
  await expect(setRow(workout, bench, 2)).toHaveCount(0);
});

test("a free workout learns the range from the reps done, and asks for a rep more at the same weight", async ({ page }) => {
  await page.goto("/");
  const { oid, zone, days } = await setup(page);
  // Leg press at 80 kg for 12, 12, 11: past a compound's usual 6–10, so the range is 10–15 and the weight stays.
  const legPress = "leg-press";
  const sets = [set(legPress, 80, 12, 2), set(legPress, 80, 12, 2), set(legPress, 80, 11, 2)];
  const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, { headers: headers(oid), data: { date: days[1], timeZone: zone, name: "Legs", kind: "strength", status: "done", sets } });
  expect(saved.ok(), await saved.text()).toBeTruthy();

  await page.goto("/train");
  await page.locator("[data-start-workout]").getByRole("button", { name: "Repeat Legs", exact: true }).click();
  const workout = page.getByRole("dialog", { name: "Legs" });
  await expect((await exerciseMenu(page, legPress)).locator('[data-load-suggestion="hold"]')).toHaveText("Stay at 80 kg and aim for 13, 13, 12 reps");
  await closeMenu(page);
  await expect(setRow(workout, legPress, 0).getByLabel("Set 1, kg")).toContainText("80");
  await expect(setRow(workout, legPress, 0).getByLabel("Set 1, Reps")).toContainText("13");
  await expect(setRow(workout, legPress, 2).getByLabel("Set 3, Reps")).toContainText("12");
});

test("a body-weight move asks for a rep more, and a hold for 5 s more", async ({ page }) => {
  await page.goto("/");
  const { oid, zone, days } = await setup(page);
  const doneAt = new Date().toISOString();
  const sets = [
    { exerciseId: "pullups", block: 0, type: "working", reps: 8, doneAt },
    { exerciseId: "pullups", block: 0, type: "working", reps: 8, doneAt },
    { exerciseId: "pullups", block: 0, type: "working", reps: 7, doneAt },
    { exerciseId: "plank", block: 1, type: "working", seconds: 45, doneAt },
    { exerciseId: "plank", block: 1, type: "working", seconds: 45, doneAt },
  ];
  const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, { headers: headers(oid), data: { date: days[1], timeZone: zone, name: "Core", kind: "strength", status: "done", sets } });
  expect(saved.ok(), await saved.text()).toBeTruthy();

  await page.goto("/train");
  await page.locator("[data-start-workout]").getByRole("button", { name: "Repeat Core", exact: true }).click();
  const workout = page.getByRole("dialog", { name: "Core" });
  await expect((await exerciseMenu(page, "pullups")).locator('[data-load-suggestion="more"]')).toHaveText("Aim for 9, 9, 8 reps, a rep more than last time");
  await closeMenu(page);
  await expect(setRow(workout, "pullups", 0).getByLabel("Set 1, Reps")).toContainText("9");
  await expect(setRow(workout, "pullups", 2).getByLabel("Set 3, Reps")).toContainText("8");
  // A set fewer today: the line lists the ones there are.
  await setRow(workout, "pullups", 2).click({ button: "right" });
  await menu(page).locator('[data-menu-item="delete"]').click();
  await expect(setRow(workout, "pullups", 2)).toHaveCount(0);
  await expect((await exerciseMenu(page, "pullups")).locator('[data-load-suggestion="more"]')).toHaveText("Aim for 9 reps a set, a rep more than last time");
  await closeMenu(page);

  await workout.locator('[data-workout-exercise="plank"]').getByRole("button").first().click();
  await expect(workout.locator('[data-workout-exercise="plank"][data-open]')).toBeVisible();
  await expect((await exerciseMenu(page, "plank")).locator('[data-load-suggestion="more"]')).toHaveText("Hold 50 s a set, 5 s more than last time");
  await closeMenu(page);
  await expect(setRow(workout, "plank", 0).getByLabel("Set 1, Time")).toContainText("0:50");
});

test("after a break a lift eases back in, with a sprout, and Use my usual weights takes it back", async ({ page }) => {
  await page.goto("/");
  const { oid, zone } = await setup(page);
  // Squats ten weeks ago, nothing since: the legs are on a break, so the first session back starts at 80%.
  const away = await page.evaluate(() => new Intl.DateTimeFormat("en-CA", { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() - 70 * 86_400_000)));
  const squat = "barbell-squat";
  const sets = [set(squat, 100, 8, 2), set(squat, 100, 8, 2), set(squat, 100, 7, 2)];
  const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, { headers: headers(oid), data: { date: away, timeZone: zone, name: "Legs", kind: "strength", status: "done", sets } });
  expect(saved.ok(), await saved.text()).toBeTruthy();

  await page.goto("/train");
  await page.locator("[data-start-workout]").getByRole("button", { name: "Repeat Legs", exact: true }).click();
  const workout = page.getByRole("dialog", { name: "Legs" });
  await expect(workout.locator(`[data-workout-exercise="${squat}"] [data-ease-mark]`)).toBeVisible();
  const eased = await exerciseMenu(page, squat);
  await expect(eased.locator('[data-load-suggestion="back"]')).toHaveText("Easing in after 2 months: 80 kg for 8, 8, 7 reps, back to 100 kg over a few workouts");
  await expect(eased.locator('[data-load-suggestion="back"]')).toHaveAttribute("data-advice-icon", "sprout");
  await closeMenu(page);
  await expect(setRow(workout, squat, 0).getByLabel("Set 1, kg")).toContainText("80");

  // Trained without logging it: the usual weights, for every lift eased, and kept on the account.
  const off = page.waitForResponse((response) => response.url().includes("/api/profile/settings") && response.request().method() === "PUT");
  await (await exerciseMenu(page, squat)).locator('[data-menu-item="ease-off"]').click();
  expect((await off).ok()).toBeTruthy();
  await expect(workout.locator(`[data-workout-exercise="${squat}"] [data-ease-mark]`)).toHaveCount(0);
  await expect(setRow(workout, squat, 0).getByLabel("Set 1, kg")).toContainText("100");
  // And back again.
  await (await exerciseMenu(page, squat)).locator('[data-menu-item="ease-on"]').click();
  await expect(workout.locator(`[data-workout-exercise="${squat}"] [data-ease-mark]`)).toBeVisible();
  await expect(setRow(workout, squat, 0).getByLabel("Set 1, kg")).toContainText("80");
});

test("lighter workouts in a row don't take the weight down, and the line says which workout it goes by", async ({ page }) => {
  await page.goto("/");
  const { oid, zone, days, earlier } = await setup(page);
  const bench = "barbell-bench-press-medium-grip";
  const done = async (date: string, reps: number, rir: number, lighter: string[]) => {
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid),
      data: { date, timeZone: zone, kind: "strength", status: "done", name: "Bench", lighter, sets: [1, 2].map(() => set(bench, 80, reps, rir)) },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  };
  await done(earlier, 10, 2, []);
  for (const date of days) await done(date, 4, 4, [bench]);

  await page.goto("/train");
  await page.locator("[data-start-workout]").getByRole("button", { name: "Repeat Bench", exact: true }).click();
  const workout = page.getByRole("dialog", { name: "Bench" });
  const line = (await exerciseMenu(page, bench)).locator('[data-load-suggestion="up"]');
  await expect(line).toHaveText("Try 82.5 kg for 8 reps a set, up 2.5: every set reached 10 in your last normal workout");
  await closeMenu(page);
  await expect(setRow(workout, bench, 0).getByLabel("Set 1, kg")).toContainText("82.5");
});
