import { expect, test, type Page } from "./base";
import { pick } from "./dial";

// A finished workout the server hasn't taken (README, *Logging a workout*): it waits on the phone, says when it's
// tried again, and opens from History, so it can be changed, sent or deleted while it waits (#569).

const bench = "barbell-bench-press-medium-grip";
test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

const tinyWebp = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");
test.beforeEach(async ({ page }) => {
  await page.route("**/*.webp", (route) => route.fulfill({ contentType: "image/webp", body: tinyWebp }));
});

/**
 * An account with a workout waiting on the phone, and the server saying `status` to every workout sent: from yesterday,
 * bench 80 × 8 twice, or with `run` today's first run of the Start running plan, done or skipped.
 */
async function setup(page: Page, status: number, says = "Something went wrong.", run: "done" | "skipped" | null = null) {
  const oid = `e2e-waiting-${Date.now()}-${test.info().project.name}`;
  const headers = { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
  await page.goto("/");
  const { zone, today, yesterday } = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const format = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
    return { zone, today: format(new Date()), yesterday: format(new Date(Date.now() - 86_400_000)) };
  });
  expect((await page.request.put(`/api/weigh-ins/${today}`, { headers, data: { kg: 83.6, timeZone: zone } })).ok()).toBeTruthy();
  const profile = await page.request.put("/api/profile", {
    headers,
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose",
      rateKgPerWeek: 0.5, goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: zone,
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();

  const id = crypto.randomUUID();
  const set = (minute: number) => ({ type: "working", kg: 80, reps: 8, rir: 2, seconds: null, metres: null, doneAt: `${yesterday}T17:${minute}:00.000Z` });
  const draft = run ? await firstRun() : {
    id, date: yesterday, startedAt: `${yesterday}T17:00:00.000Z`, endedAt: `${yesterday}T17:40:00.000Z`, name: null, restEndsAt: null, restFor: 0,
    exercises: [{ key: "w1", exerciseId: bench, sets: [set(10), set(20)] }],
  };
  async function firstRun() {
    const training = { minutes: 45, experience: "new", equipment: ["bodyweight"], goEasy: [], warmUp: false, coolDown: false, priorities: [] };
    expect((await page.request.put("/api/profile/settings", { headers, data: { training } })).ok()).toBeTruthy();
    const plan = await page.request.post("/api/plans/library/start-running", { headers, data: { weekdays: [0, 2, 4] } });
    expect(plan.ok(), await plan.text()).toBeTruthy();
    const { workouts } = (await plan.json()) as { workouts: { id: string; name: string }[] };
    return {
      id, date: today, startedAt: new Date(Date.now() - 30 * 60_000).toISOString(), endedAt: new Date().toISOString(), name: workouts[0].name, kind: "cardio",
      restEndsAt: null, restFor: 0, exercises: [], plan: { workoutId: workouts[0].id, position: 0 }, skipped: run === "skipped",
    };
  }
  // The server's answer is given in the page: WebKit asks `page.route` nothing about a tab's second load.
  await page.addInitScript(([account, workouts, answer]) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", account);
    if (!localStorage.getItem("e2e-answer")) {
      localStorage.setItem(`gymbro-workouts-pending:${account}`, workouts);
      localStorage.setItem("e2e-answer", answer);
    }
    const real = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const { status, error, dropped } = JSON.parse(localStorage.getItem("e2e-answer") ?? "{}") as { status: number; error: string; dropped?: boolean };
      const url = String(input instanceof Request ? input.url : input);
      if (dropped && url.includes("/api/") && init?.method !== "PUT") return Promise.reject(new TypeError("Failed to fetch"));
      if (status === 200 || init?.method !== "PUT" || !url.includes("/api/workouts/")) return real(input, init);
      const answer = new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json" } });
      return new Promise((resolve) => setTimeout(() => {
        resolve(answer);
        setTimeout(() => window.dispatchEvent(new Event("e2e-answered")), 50);
      }, 50));
    };
  }, [oid, JSON.stringify([draft]), JSON.stringify({ status, error: says })] as const);
  await page.clock.install();
  await page.goto("/train");
  return {
    row: page.locator(`[data-waiting-row="${id}"]`),
    saved: page.locator(`[data-workout-row="${id}"]`),
    status: page.locator("[data-waiting-status]"),
    /** From now on it saves workouts, and with `dropped` it answers nothing else. */
    works: (dropped = false) => page.evaluate((answer) => localStorage.setItem("e2e-answer", answer), JSON.stringify({ status: 200, dropped })),
    onAccount: async () => {
      const response = await page.request.get(`/api/workouts/${id}`, { headers });
      return response.ok() ? ((await response.json()) as { sets: { reps: number }[] }) : null;
    },
  };
}

/** Follows where these are and how tall, at every change of the page: `places()` gives all it was, one when nothing moved. */
async function follow(page: Page, selectors: string[]) {
  await page.evaluate((followed) => {
    const seen = new Set<string>();
    const look = () => seen.add(followed.map((selector) => {
      const box = document.querySelector(selector)?.getBoundingClientRect();
      return box ? `${selector} at ${Math.round(box.y)}, ${Math.round(box.height)} tall` : `no ${selector}`;
    }).join("; "));
    look();
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
    Object.assign(window, { places: () => [...seen] });
  }, selectors);
  return () => page.evaluate(() => (window as unknown as { places: () => string[] }).places());
}

const TIME = String.raw`\d{1,2}:\d{2}`;

test("a workout the server fails on opens, is changed on the phone, and goes by itself after the wait", async ({ page }) => {
  const { row, saved, status, works, onAccount } = await setup(page, 500);
  await expect(status).toContainText("1 workout is waiting to send.");
  await expect(status).toContainText(new RegExp(`Couldn't send it at ${TIME}, tries again at ${TIME}\\.`));
  await expect(row).toContainText("· waiting");

  await row.click();
  const done = page.getByRole("dialog", { name: "Workout" });
  await expect(done.locator("[data-wait-note]")).toContainText(new RegExp(`Only on this phone\\. Couldn't send it at ${TIME}, tries again at ${TIME}\\.`));
  await expect(done.locator('[data-tile="sets"]')).toContainText("2");
  await page.screenshot({ path: test.info().outputPath("waiting.png") });

  await done.locator("[data-done-edit]").click();
  const editor = page.getByRole("dialog", { name: "Edit workout" });
  await pick(page, editor.locator('[data-cell$="-1-reps"]'), 10);
  await editor.locator("[data-past-save]").click();
  await expect(page.getByText("Saved on this phone. Couldn't send it yet")).toBeVisible();
  await expect(row).toBeVisible();
  expect(await onAccount()).toBeNull();

  // The row stays until History has the workout, and nothing on Train moves.
  await expect(page.getByText("Saved on this phone. Couldn't send it yet")).toBeHidden();
  const places = await follow(page, ["[data-history-list]", "[data-history-list] li"]);
  await works();
  await page.clock.runFor("01:01");
  await expect(saved).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(status).toHaveText("Nothing is waiting to send.Your workouts are all on your account.");
  expect(await places()).toHaveLength(1);
  expect((await onAccount())?.sets.map((set) => set.reps)).toEqual([8, 10]);
});

test("Send now sends a waiting workout, and its note says so without moving what's under it", async ({ page }) => {
  const { row, saved, works } = await setup(page, 500);
  await row.click();
  const done = page.getByRole("dialog", { name: "Workout" });
  const note = done.locator("[data-wait-note]");
  const send = note.getByRole("button", { name: "Send now" });
  await send.click();
  await expect(note).toContainText("Couldn't send it at");
  const before = await done.locator("[data-done-exercise]").boundingBox();

  await works();
  await send.click();
  await expect(note.getByText("Sent. It's on your account now.")).toBeVisible();
  await expect(send).toBeHidden();
  expect((await done.locator("[data-done-exercise]").boundingBox())?.y).toBe(before?.y);
  await page.keyboard.press("Escape");
  await expect(saved).toBeVisible();
});

test("a workout the server refuses stays, says why, and can be deleted, with Undo", async ({ page }) => {
  const { row, status } = await setup(page, 400, "A set has a number outside what the app accepts.");
  await expect(row).toContainText("couldn't send");
  await expect(status).toHaveText("1 workout couldn't send.Open it to see why.");

  await row.click();
  const done = page.getByRole("dialog", { name: "Workout" });
  await expect(done.locator("[data-wait-note]")).toHaveText("Only on this phone. Couldn't send: a set has a number outside what the app accepts. Edit lets you fix it or delete it.");
  await expect(done.locator("[data-send-now]")).toHaveCount(0);

  // How it felt goes to the server with the workout, which refuses it again: the note stays as it was meanwhile.
  const places = await follow(page, ["[data-wait-note]", "[data-done-exercise]"]);
  const asked = page.evaluate(() => new Promise((resolve) => window.addEventListener("e2e-answered", resolve, { once: true })).then(() => true));
  await done.getByRole("radio", { name: "Hard" }).click();
  expect(await asked).toBe(true);
  await expect(done.getByRole("radio", { name: "Hard" })).toBeChecked();
  expect(await places()).toHaveLength(1);

  const editor = page.getByRole("dialog", { name: "Edit workout" });
  await done.locator("[data-done-edit]").click();
  await editor.locator("[data-past-save]").click();
  await expect(editor.getByText("A set has a number outside what the app accepts.")).toBeVisible();

  await editor.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row).toContainText("couldn't send");

  await row.click();
  await done.locator("[data-done-edit]").click();
  await editor.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("Workouts you finish show here.")).toBeVisible();
  await expect(row).toHaveCount(0);
});

test("a waiting workout whose time came while the phone slept goes when the app is back in front", async ({ page }) => {
  const { saved, status, works } = await setup(page, 500);
  await expect(status).toContainText("Couldn't send it at");
  await works();
  // Asleep, the clock goes on and no timer runs.
  await page.clock.setSystemTime(Date.now() + 2 * 60_000);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(saved).toBeVisible();
});

test("a waiting run says how it stands on Home, and counts once in its plan's week when the connection drops after it's sent", async ({ page }) => {
  const { saved, works, onAccount } = await setup(page, 500, undefined, "done");
  const place = page.locator('[data-up-next-plan="Start running"] [data-next-place]');
  const today = page.locator('[data-today-plan="Start running"]');
  const tab = (name: string) => page.getByRole("navigation").getByRole("link", { name, exact: true }).click();
  await expect(place).toHaveText("Week 1 of 9 · 2nd of 3");
  await tab("Today");
  await expect(today).toContainText("Run / walk · done");
  await expect(today).toContainText("Waiting to send");

  await works(true);
  await page.clock.runFor("01:01");
  await expect(today).toContainText("Sent");
  expect(await onAccount()).not.toBeNull();
  await tab("Train");
  await expect(place).toHaveText("Week 1 of 9 · 2nd of 3");

  await works();
  await page.clock.runFor("00:31");
  await expect(saved).toBeVisible();
  await expect(place).toHaveText("Week 1 of 9 · 2nd of 3");
  await tab("Today");
  await expect(today).toContainText("30 min");
});

for (const what of ["done", "skipped"] as const) {
  test(`a waiting run ${what} today that the server refuses says so on Home`, async ({ page }) => {
    await setup(page, 400, "A set has a number outside what the app accepts.", what);
    await page.goto("/");
    const today = page.locator('[data-today-plan="Start running"]');
    await expect(today).toContainText(`Run / walk · ${what}`);
    if (what === "done") await expect(today).toContainText("Couldn't send");
  });
}
