import { expect, test, type Page } from "./base";
import { setRow } from "./dial";

// No service worker, so page.route can hold the app's own requests in WebKit too.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

/** One MCP call the way an AI makes it: the key in a header, one question, one answer. */
function ask(key: string, name: string, args: object = {}) {
  return {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
  };
}

/** What the AI is told to train next. */
async function nextWorkout(page: Page, key: string) {
  const answer = await page.request.post("/mcp", ask(key, "get_next_workout"));
  expect(answer.ok(), await answer.text()).toBeTruthy();
  const body = await answer.text();
  return JSON.parse(JSON.parse(body.slice(body.indexOf("{"))).result.content[0].text).workouts[0] as {
    workout: string; sets: number; plannedSets?: number; minutes: number; why?: string[];
    exercises: { name: string; sets: number; tryKg?: number; tryReps?: number[] }[];
  };
}

/** Somebody with a weight and a profile, signed in from the next page on. */
async function setup(page: Page, name: string) {
  const oid = `e2e-${name}-${Date.now()}-${test.info().project.name}`;
  await page.goto("/");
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
  return { oid, ...when };
}

test("Settings connects an AI, shows what it did, and ends its key", async ({ page }) => {
  // An account that isn't on the sign-in list yet: a key is the only way to connect.
  await page.route("**/api/ai/sign-in", (route) => route.fulfill({ json: { address: null } }));
  await setup(page, "ai");
  // The clipboard isn't the same in every browser, so the page keeps what it was asked to copy.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { (window as unknown as { copied: string }).copied = text; } } });
  });

  await page.goto("/profile");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Connected AIs" }).click();
  const sheet = page.getByRole("dialog", { name: "Connected AIs" });

  // Cancel leaves nothing behind.
  await sheet.getByRole("button", { name: "Make a key" }).click();
  await expect(sheet.locator("[data-ai-command]")).toContainText("claude mcp remove --scope user gym-bro; claude mcp add");
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet.getByRole("button", { name: "Make a key" })).toBeVisible();

  await sheet.getByRole("button", { name: "Make a key" }).click();
  await expect(sheet.getByRole("switch", { name: "See food and weight" })).toHaveAttribute("aria-checked", "true");
  await expect(sheet.getByRole("switch", { name: "See notes and life events" })).toHaveAttribute("aria-checked", "false");
  await sheet.getByRole("button", { name: "Copy and finish" }).click();
  const command = await page.evaluate(() => (window as unknown as { copied: string }).copied);
  expect(command).toContain(`${new URL(page.url()).origin}/mcp`);
  const key = /Bearer (gb_[\w-]+)/.exec(command)![1];

  const row = sheet.locator("[data-ai-row]");
  await expect(row.locator("[data-ai-line]")).toHaveText("Sees food, weight, training · changes nothing");
  await expect(sheet).not.toContainText(key);

  // The AI looks, and the person can see that it did.
  const plans = await page.request.post("/mcp", ask(key, "get_plan"));
  expect(plans.ok(), await plans.text()).toBeTruthy();
  await row.getByRole("button", { name: "Claude Code" }).click();
  await expect(row.locator("[data-ai-calls]")).toContainText("Looked at your plans");
  await expect(row.locator("[data-ai-ends]")).toContainText("This key ends on");

  // Switching training off stops the next question.
  const saved = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().includes("/api/ai/connections/"));
  await row.getByRole("switch", { name: "See training" }).click();
  expect((await saved).status()).toBe(204);
  await expect(row.locator("[data-ai-line]")).toHaveText("Sees food, weight · changes nothing");
  expect(await (await page.request.post("/mcp", ask(key, "get_plan"))).text()).toContain("has not let this connection see their training");

  // Left twice while a switch is still being saved, the list waits for the save.
  let letSave = () => {};
  const held = new Promise<void>((resolve) => { letSave = resolve; });
  await page.route("**/api/ai/connections/*", async (route) => {
    if (route.request().method() === "PUT") await held;
    await route.continue();
  });
  await row.getByRole("switch", { name: "See notes and life events" }).click();
  const back = page.getByRole("button", { name: "Back to settings" });
  const open = page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Connected AIs" });
  await back.click();
  await open.click();
  await back.click();
  await open.click();
  await expect(sheet.getByText("Loading…")).toBeVisible();
  letSave();
  await expect(row.locator("[data-ai-line]")).toHaveText("Sees food, weight, notes · changes nothing");
  await row.getByRole("button", { name: "Claude Code" }).click();

  // Disconnect asks first, then the key opens nothing.
  await row.getByRole("button", { name: "Disconnect" }).click();
  const sure = row.getByRole("alertdialog", { name: "Disconnect Claude Code?" });
  await sure.getByRole("button", { name: "Keep" }).click();
  await row.getByRole("button", { name: "Disconnect" }).click();
  await sure.getByRole("button", { name: "Disconnect" }).click();
  await expect(sheet.getByRole("button", { name: "Make a key" })).toBeVisible();
  expect((await page.request.post("/mcp", ask(key, "get_plan"))).status()).toBe(401);
});

test("An AI prepares a plan once that's switched on, and only next to training", async ({ page }) => {
  const { oid } = await setup(page, "ai-draft");
  const made = await page.request.post("/api/ai/connections", { headers: headers(oid), data: {} });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { key } = await made.json();
  const draft = async () => (await page.request.post("/mcp", ask(key, "draft_plan", {
    days: ["Monday", "Tuesday", "Thursday", "Friday"], goEasyOn: ["shoulders"], minutes: 60, goal: "muscle", experience: "some", equipment: ["full gym"], growFirst: ["back"],
  }))).text();
  expect(await draft()).toContain("has not let this connection prepare plans");

  await page.goto("/profile");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Connected AIs" }).click();
  const row = page.getByRole("dialog", { name: "Connected AIs" }).locator("[data-ai-row]");
  await row.getByRole("button", { name: "Claude Code" }).click();
  const plans = row.getByRole("switch", { name: "Prepare plans" });
  await expect(plans).toHaveAttribute("aria-checked", "false");
  const tap = async (name: string) => {
    const saved = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().includes("/api/ai/connections/"));
    await row.getByRole("switch", { name }).click();
    expect((await saved).status()).toBe(204);
  };
  await tap("Prepare plans");
  await expect(row.locator("[data-ai-line]")).toHaveText("Sees food, weight, training · prepares plans");
  expect(await draft()).toContain("It starts ");

  // Nothing is saved, and the person can see that it drafted one.
  expect(await (await page.request.get("/api/plan", { headers: headers(oid) })).text()).not.toContain("Upper A");
  await row.getByRole("button", { name: "Claude Code" }).click();
  await row.getByRole("button", { name: "Claude Code" }).click();
  await expect(row.locator("[data-ai-calls]")).toContainText("Drafted a plan");

  const tall = (await plans.boundingBox())!.height;
  await expect(plans).toContainText("And swaps. You save each one yourself");
  await tap("See training");
  await expect(plans).toContainText("Needs training on too");
  expect((await plans.boundingBox())!.height).toBe(tall);
  await expect(row.locator("[data-ai-line]")).toHaveText("Sees food, weight · changes nothing");
});

test("An AI prepares and logs a meal once that's switched on, and only next to food", async ({ page }) => {
  const { oid, today } = await setup(page, "ai-meal");
  const made = await page.request.post("/api/ai/connections", { headers: headers(oid), data: {} });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { key } = await made.json();
  const answer = async (name: string, args: object) => (await page.request.post("/mcp", ask(key, name, args))).text();
  const prepare = () => answer("prepare_meal", { foods: [{ name: "Tomato soup", amount: 300, unit: "g", kcal: 210, proteinG: 6, carbsG: 30, fatG: 7 }] });
  expect(await prepare()).toContain("has not let this connection prepare meals");

  await page.goto("/profile");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Connected AIs" }).click();
  const row = page.getByRole("dialog", { name: "Connected AIs" }).locator("[data-ai-row]");
  const line = row.locator("[data-ai-line]");
  await row.getByRole("button", { name: "Claude Code" }).click();
  const meals = row.getByRole("switch", { name: "Prepare meals and weigh-ins" });
  await expect(meals).toHaveAttribute("aria-checked", "false");
  const head = async () => (await row.getByRole("button", { name: "Claude Code" }).boundingBox())!.height;
  const high = await head();
  const tap = async (name: string) => {
    const saved = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().includes("/api/ai/connections/"));
    await row.getByRole("switch", { name }).click();
    expect((await saved).status()).toBe(204);
  };
  await tap("Prepare meals and weigh-ins");
  await expect(line).toHaveText("Sees food, weight, training · prepares meals and weigh-ins");

  // Claude Code shows no cards, so it logs on the person's yes.
  const [, meal] = /\\?"id\\?":\s*\\?"([0-9a-f-]{36})/.exec(await prepare())!;
  const inLog = async () => (await page.request.get(`/api/log-entries?date=${today}`, { headers: headers(oid) })).text();
  expect(await inLog()).not.toContain("Tomato soup");
  await answer("log_meal", { meal });
  expect(await inLog()).toContain("Tomato soup");
  await row.getByRole("button", { name: "Claude Code" }).click();
  await row.getByRole("button", { name: "Claude Code" }).click();
  await expect(row.locator("[data-ai-calls]")).toContainText("Logged a meal");

  await tap("Prepare plans");
  await expect(line).toHaveText("Sees food, weight, training · prepares plans, meals and weigh-ins");
  expect(await head()).toBe(high);
  const tall = (await meals.boundingBox())!.height;
  await expect(meals).toContainText("You log each one yourself");
  await tap("See food and weight");
  await expect(meals).toContainText("Meals need food on too");
  expect((await meals.boundingBox())!.height).toBe(tall);
  await expect(line).toHaveText("Sees training · prepares plans and weigh-ins");
  expect(await prepare()).toContain("has not let this connection");
});

test("An AI is told the workout Train shows, on a lighter day too", async ({ page }) => {
  const { oid, zone, today } = await setup(page, "ai-next");
  const bench = "barbell-bench-press-medium-grip";
  const post = async (method: "post" | "put", path: string, data: object) => {
    const answer = await page.request[method](path, { headers: headers(oid), data });
    expect(answer.ok(), await answer.text()).toBeTruthy();
    return answer.json();
  };
  const weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
  await post("put", "/api/plan", {
    goal: "muscle", weekdays: [0, 1, 2, 3].map((n) => (weekday + n) % 7).sort((a, b) => a - b), minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], timeZone: zone,
  });
  const before = new Date(`${today}T12:00:00Z`);
  before.setUTCDate(before.getUTCDate() - 2);
  const set = { exerciseId: bench, block: 0, type: "working", kg: 60, reps: 10, rir: 3, doneAt: before.toISOString() };
  await post("put", `/api/workouts/${crypto.randomUUID()}`, { date: before.toISOString().slice(0, 10), timeZone: zone, kind: "strength", status: "done", sets: [set, set, set] });
  const { key } = await post("post", "/api/ai/connections", {});

  const usual = await nextWorkout(page, key);
  expect(usual.why).toBeUndefined();
  expect(usual.exercises[0].tryKg).toBe(62.5);
  await page.goto("/train");
  const row = page.locator("[data-up-next-plan]");
  await expect(row).toContainText(usual.workout);
  await expect(row.locator("[data-next-line]")).toHaveText(`${usual.exercises.length} exercises · ${usual.sets} sets · ~${usual.minutes} min`);

  await post("post", "/api/life", { kind: "sick", mode: "lighter", from: today, to: today });
  const lighter = await nextWorkout(page, key);
  expect(lighter.plannedSets).toBe(usual.sets);
  expect(lighter.sets).toBeLessThan(usual.sets);
  await page.reload();
  await expect(row.locator("[data-next-line]")).toContainText(`${lighter.exercises.length} exercises · ${lighter.sets} sets`);
  await expect(row.locator("[data-next-line]")).toContainText("lighter, not 100%");

  // The weight and the reps to try are what the workout itself offers, set by set.
  await row.getByRole("button", { name: `Start ${lighter.workout}` }).click();
  const workout = page.getByRole("dialog", { name: lighter.workout });
  const [first] = lighter.exercises;
  for (const [index, reps] of first.tryReps!.entries()) {
    const line = setRow(workout, bench, index);
    await expect(line.getByLabel(`Set ${index + 1}, kg`)).toContainText(String(first.tryKg));
    await expect(line.getByLabel(`Set ${index + 1}, Reps`)).toContainText(String(reps));
  }
  await expect(setRow(workout, bench, first.sets)).toHaveCount(0);
});
