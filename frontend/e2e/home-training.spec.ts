import { expect, test, type Page } from "./base";

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

async function setup(page: Page): Promise<string> {
  const oid = `e2e-home-training-${Date.now()}-${test.info().project.name}`;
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

async function putPlan(page: Page, oid: string, weekdays: number[]) {
  const response = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays, minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], timeZone: "UTC" },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}

test("Today's training card: rest day, today's workout, in progress, skipped, and switched off", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  const { weekday, today } = await page.evaluate(() => ({
    weekday: (new Date().getDay() + 6) % 7,
    today: new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()),
  }));
  const days = (from: number) => [0, 1, 2, 3].map((n) => (weekday + from + n) % 7).sort((a, b) => a - b);
  const card = page.locator("[data-training-today]");

  // No plan: no card.
  await page.goto("/today");
  await expect(page.getByRole("button", { name: "Next week" })).toBeVisible();
  await expect(card).toHaveCount(0);

  // Training days from tomorrow: a rest day, with the next one.
  await putPlan(page, oid, days(1));
  await page.reload();
  await expect(card).toHaveAttribute("data-training-today", "rest");
  await expect(card).toContainText("Rest day");
  await expect(card).toContainText("Next: Upper A · Tomorrow");

  // A training day today: Start opens the plan workout; hiding it shows it running.
  const plan = await putPlan(page, oid, days(0));
  await page.reload();
  await expect(card).toHaveAttribute("data-training-today", "today");
  await expect(card).toContainText("Upper A");
  await expect(card).toContainText("Week 1 of 6 · 3 reps in reserve");
  await card.getByRole("button", { name: "Start Upper A" }).click();
  const workout = page.getByRole("dialog", { name: "Upper A" });
  await expect(workout).toBeVisible();
  await workout.getByRole("button", { name: "Hide the workout" }).click();
  await expect(card).toHaveAttribute("data-training-today", "running");
  // Its clock waits for the first set, so it's ready rather than going.
  await expect(card).toContainText("Upper A ready");
  await expect(card).toContainText("Starts with your first set");
  await card.getByRole("button", { name: "Open" }).click();
  await workout.getByRole("button", { name: "Discard" }).click();
  await expect(card).toHaveAttribute("data-training-today", "today");

  // Skipped today (from Train or elsewhere): the card says so, with the next one.
  const skipped = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
    headers: headers(oid),
    data: { date: today, timeZone: "UTC", name: "Upper A", status: "skipped", planWorkoutId: plan.workouts[0].id, sequencePosition: 0 },
  });
  expect(skipped.ok(), await skipped.text()).toBeTruthy();
  await page.reload();
  await expect(card).toHaveAttribute("data-training-today", "done");
  await expect(card).toContainText("Upper A · skipped");
  await expect(card).toContainText("Next: Lower A · Tomorrow");

  // Settings → Home sections → Training switches it off.
  expect((await page.request.put("/api/profile/settings", { headers: headers(oid), data: { homeHidden: ["training"] } })).ok()).toBeTruthy();
  await page.reload();
  await expect(page.getByRole("region", { name: "Today's macros" })).toBeVisible();
  await expect(card).toHaveCount(0);
});

test("Today's training card says what Up next on Train says, in a lighter week and for a run", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  const { weekday, before } = await page.evaluate(() => ({
    weekday: (new Date().getDay() + 6) % 7,
    before: new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() - 10 * 86_400_000)),
  }));
  const days = [0, 2, 4].map((n) => (weekday + n) % 7).sort((a, b) => a - b);
  const plan = await putPlan(page, oid, days);
  // Five weeks of it behind, so its lighter week is next.
  for (let position = 0; position < 15; position++) {
    const workout = plan.workouts[position % plan.workouts.length];
    const skipped = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid),
      data: { date: before, timeZone: "UTC", name: workout.name, status: "skipped", planWorkoutId: workout.id, sequencePosition: position },
    });
    expect(skipped.ok(), await skipped.text()).toBeTruthy();
  }
  const texts = (selector: string) => page.locator(selector).allTextContents();
  const same = async (count: number) => {
    await page.goto("/train");
    await expect(page.locator("[data-next-line]")).toHaveCount(count);
    const [lines, places] = [await texts("[data-next-line]"), await texts("[data-next-place]")];
    await page.goto("/today");
    await expect(page.locator("[data-today-line]")).toHaveCount(count);
    expect(await texts("[data-today-line]")).toEqual(lines);
    // Train adds what the plans give up for each other after the place.
    const today = await texts("[data-today-place]");
    expect(today).toHaveLength(count);
    for (const [at, place] of today.entries()) {
      expect(place.trim()).not.toBe("");
      expect(places[at].startsWith(place), `${place} | ${places[at]}`).toBe(true);
    }
    return { lines, places };
  };

  const gym = await same(1);
  expect(gym.lines[0]).toMatch(/^\d+ exercises · \d+ sets$/);
  expect(gym.places[0]).toContain("Week 6 of 6 · lighter week");

  const added = await page.request.post("/api/plans/library/start-running", { headers: headers(oid), data: { weekdays: days, timeZone: "UTC" } });
  expect(added.ok(), await added.text()).toBeTruthy();
  const both = await same(2);
  expect(both.lines.some((line) => /^\d+ × \(.+ min run, .+ min walk\) · ~\d+ min$/.test(line)), both.lines.join(" | ")).toBe(true);
  expect(both.places.some((place) => place.includes("Week 1 of 9 · 1st of 3"))).toBe(true);
});
