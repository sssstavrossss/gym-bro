import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "./base";

// An app left open overnight (README, *Home*): back in front the next morning, it's on the new day.

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

/** Someone who set up two weeks ago, with the app opened yesterday evening. Yesterday's oats are logged, and rice a week before. */
async function openedLastNight(page: Page, path: string) {
  const oid = `e2e-new-day-${Date.now()}-${test.info().project.name}`;
  const headers = { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
  await page.goto("/");
  const { zone, now, evening, today, yesterday, weekBefore } = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const day = (hours: number) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(midnight + hours * 3_600_000);
    const midnight = new Date().setHours(0, 0, 0, 0);
    return { zone, now: Date.now(), evening: midnight - 2 * 3_600_000, today: day(1), yesterday: day(-2), weekBefore: day(-2 - 7 * 24) };
  });
  expect((await page.request.put(`/api/weigh-ins/${yesterday}`, { headers, data: { kg: 83.6, timeZone: zone } })).ok()).toBeTruthy();
  const profile = await page.request.put("/api/profile", {
    headers,
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose",
      rateKgPerWeek: 0.5, goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: zone,
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  execFileSync("psql", [
    "-h", "127.0.0.1", "-U", "gymbro", "-d", "gymbro",
    "-c", `UPDATE profiles SET created_at = created_at - interval '14 days' WHERE user_id = '${oid}'; UPDATE target_history SET effective_date = effective_date - 14 WHERE user_id = '${oid}'`,
  ], { env: { ...process.env, PGPASSWORD: "gymbro" } });
  for (const [localDate, name] of [[yesterday, "Fictional evening oats"], [weekBefore, "Fictional earlier rice"]]) {
    const food = await page.request.post("/api/log-entries", {
      headers,
      data: { idempotencyKey: name, localDate, timeZone: zone, time: "08:00", name, kcal: 400, protein: 30, fat: 5, carbs: 50 },
    });
    expect(food.ok(), await food.text()).toBeTruthy();
  }

  // Until the night is over the phone's clock is yesterday's, and so is the day the server says it is. That answer is
  // changed in the page, and so is having no signal: WebKit asks `page.route` nothing about a tab's second load.
  await page.addInitScript(([id, day]) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
    const real = window.fetch;
    window.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (localStorage.getItem("e2e-no-signal") && url.includes("/api/")) throw new TypeError("Failed to fetch");
      const response = await real(input, init);
      if (!url.includes("/api/log-days?") || localStorage.getItem("e2e-morning")) return response;
      return Response.json({ ...(await response.json()), today: day });
    };
  }, [oid, yesterday]);
  await page.clock.setFixedTime(evening);
  await page.goto(path);
  return {
    /** The phone is locked until the next morning, then the app comes back to the front. */
    async nextMorning() {
      await page.clock.setFixedTime(now);
      await page.evaluate(() => {
        localStorage.setItem("e2e-morning", "yes");
        document.dispatchEvent(new Event("visibilitychange"));
      });
    },
    /** The phone has no signal from here on, with what the app loaded last night kept on it. */
    async loseSignal() {
      await page.waitForLoadState("networkidle");
      await page.evaluate(() => localStorage.setItem("e2e-no-signal", "yes"));
    },
    async findSignal() {
      await page.evaluate(() => {
        localStorage.removeItem("e2e-no-signal");
        window.dispatchEvent(new Event("online"));
      });
    },
    async weighedOn() {
      const answer = await page.request.get("/api/weigh-ins", { headers });
      expect(answer.ok(), await answer.text()).toBeTruthy();
      const kg = new Map(((await answer.json()) as { weighIns: { localDate: string; kg: number }[] }).weighIns.map((row) => [row.localDate, row.kg]));
      return { today: kg.get(today), yesterday: kg.get(yesterday) };
    },
    async loggedOn(day: "today" | "yesterday") {
      const answer = await page.request.get(`/api/log-entries?date=${day === "today" ? today : yesterday}`, { headers });
      expect(answer.ok(), await answer.text()).toBeTruthy();
      return ((await answer.json()) as { entries: { kcal: number }[] }).entries.map((row) => row.kcal);
    },
  };
}

async function quickAdd(page: Page) {
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("dialog", { name: "Add" }).getByRole("button", { name: "Quick add", exact: true }).click();
  const food = page.getByRole("dialog", { name: "Add food" });
  await food.getByLabel("Calories").fill("300");
  await food.getByRole("button", { name: /^Add/ }).click();
  await food.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Fictional evening oats")).toHaveCount(0);
}

for (const [name, path] of [["Home", "/today"], ["Log", "/log"]]) {
  test(`${name} left open overnight is on the new day, and food added goes to it`, async ({ page }) => {
    const { nextMorning, loggedOn } = await openedLastNight(page, path);
    await expect(page.getByText("Fictional evening oats")).toBeVisible();
    await nextMorning();
    await quickAdd(page);
    await expect.poll(async () => ({ today: await loggedOn("today"), yesterday: await loggedOn("yesterday") })).toEqual({ today: [300], yesterday: [400] });
  });

  for (const [how, opens] of [["left open overnight", false], ["opened in the morning", true]] as const) {
    test(`${name} ${how} with no signal is on the new day too`, async ({ page }) => {
      const { nextMorning, loseSignal, findSignal, loggedOn } = await openedLastNight(page, path);
      await expect(page.getByText("Fictional evening oats")).toBeVisible();
      await loseSignal();
      await nextMorning();
      if (opens) await page.reload();
      await expect(page.getByText(/^Offline/)).toBeVisible();
      await quickAdd(page);
      await findSignal();
      await expect.poll(async () => ({ today: await loggedOn("today"), yesterday: await loggedOn("yesterday") })).toEqual({ today: [300], yesterday: [400] });
    });
  }
}

test("a weigh-in goes to the new day after a morning that began with no signal", async ({ page }) => {
  const { nextMorning, loseSignal, findSignal, weighedOn } = await openedLastNight(page, "/today");
  await expect(page.getByText("Fictional evening oats")).toBeVisible();
  await loseSignal();
  await nextMorning();
  await expect(page.getByText(/^Offline/)).toBeVisible();
  await findSignal();
  await expect(page.getByText(/^Offline/)).toHaveCount(0);

  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("dialog", { name: "Add" }).getByRole("button", { name: "Weight", exact: true }).click();
  const weight = page.getByRole("dialog", { name: "Log weight" });
  await weight.locator("input").fill("82.5");
  await weight.getByRole("button", { name: /^Save/ }).click();
  await expect.poll(weighedOn).toEqual({ today: 82.5, yesterday: 83.6 });
});

test("the muscles' last weeks are asked for again on a new day", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/api/workouts/numbers?range=all")) asked.push(request.url()); });
  const { nextMorning } = await openedLastNight(page, "/progress");
  await page.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name: "Strength" }).click();
  await expect(page.locator("[data-behind-card]")).toBeVisible();
  await page.waitForLoadState("networkidle");
  const before = asked.length;
  await nextMorning();
  await expect.poll(() => asked.length).toBeGreaterThan(before);
});

test("another day being looked at stays when a new day begins", async ({ page }) => {
  const { nextMorning } = await openedLastNight(page, "/today");
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveText("Today");
  await page.getByRole("button", { name: "Previous week" }).click();
  await expect(page.getByText("Fictional earlier rice")).toBeVisible();
  const day = (await title.textContent()) ?? "";
  const loaded = page.waitForResponse((answer) => answer.url().endsWith("/api/profile"));
  await nextMorning();
  await loaded;
  await expect(title).toHaveText(day);
  await expect(page.getByText("Fictional earlier rice")).toBeVisible();
});
