import { expect, test, type Locator, type Page } from "@playwright/test";

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

interface Setup { oid: string; today: string; zone: string }

/** A user with a 4-day Upper / Lower plan at maintenance. */
async function setup(page: Page): Promise<Setup> {
  const oid = `e2e-race-${Date.now()}-${test.info().project.name}`;
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return { zone, today };
  });
  expect((await page.request.put(`/api/weigh-ins/${when.today}`, { headers: headers(oid), data: { kg: 83.6, timeZone: when.zone } })).ok()).toBeTruthy();
  const profile = await page.request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "maintain",
      rateKgPerWeek: null, goalWeightKg: 83.6, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: when.zone,
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  const plan = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: [0, 1, 3, 4], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], timeZone: when.zone },
  });
  expect(plan.ok(), await plan.text()).toBeTruthy();
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  return { oid, ...when };
}

const addDays = (date: string, days: number) => {
  const day = new Date(`${date}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
};

/** Until a sheet has slid in, WebKit can drop a tap on it. */
async function settled(sheet: Locator) {
  await expect(sheet).toBeVisible();
  await sheet.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)));
}

async function races(page: Page, oid: string) {
  return ((await (await page.request.get("/api/life", { headers: headers(oid) })).json()).events as {
    id: string; kind: string; from: string; to: string; mode: string; name: string | null; note: string | null; answer: string | null; seconds: number | null;
  }[]).filter((event) => event.kind === "race");
}

async function workoutIds(page: Page, oid: string, today: string): Promise<string[]> {
  const list = await (await page.request.get(`/api/workouts?from=${addDays(today, -7)}&to=${today}`, { headers: headers(oid) })).json();
  return ((list.workouts ?? list) as { id: string }[]).map((row) => row.id);
}

test("Race: the sheet says what changes by date, the card counts down, and Cancel takes it back", async ({ page }) => {
  await page.goto("/");
  const { oid, today } = await setup(page);
  await page.goto("/train");
  await expect(page.locator("[data-up-next-start]").first()).toHaveText(/Start/);

  await page.locator("[data-life-open]").click();
  const pick = page.getByRole("dialog", { name: "Life happens" });
  await settled(pick);
  await pick.locator('[data-life-kind="race"]').click();
  const sheet = page.getByRole("dialog", { name: "Race" });
  await settled(sheet);
  // Four weeks out to start, a 10K; the name and the note are there to type in, never focused by themselves.
  await expect(sheet.locator("[data-race-when]")).toHaveText("in 4 weeks");
  await expect(sheet.locator('[data-race-type="10k"]')).toHaveAttribute("aria-checked", "true");
  await expect(sheet.locator("[data-race-name]")).not.toBeFocused();
  await expect(sheet.locator("[data-life-note]")).not.toBeFocused();

  // A Half: lifting is lighter in race week, no heavy legs, the day before and after, then the easy days.
  await sheet.locator('[data-race-type="half"]').click();
  await sheet.locator("[data-race-name]").fill("City Half");
  await sheet.locator("[data-life-note]").fill("Aiming for under 1:50");
  const steps = sheet.locator("[data-race-step]");
  await expect(steps.locator(".t-bodys")).toHaveText([
    "Race week: lifting lighter", "No heavy legs", "The day before", "City Half", "The day after: rest", /Easy until/, "Back to plan",
  ]);
  await expect(sheet.locator('[data-race-step="No heavy legs"]')).toContainText("The first legs workout back is a third lighter.");
  await expect(sheet.locator("[data-life-save]")).toHaveText(/^City Half · /);
  await sheet.locator("[data-life-save]").click();
  await expect(page.locator(".toast").filter({ hasText: "City Half," })).toContainText("every plan follows it");

  const saved = await races(page, oid);
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ from: addDays(today, 28), to: addDays(today, 28), mode: "half", name: "City Half", note: "Aiming for under 1:50", answer: null });

  // The card counts down; Change opens it again as it was.
  const row = page.locator('[data-life-event="race"]');
  await expect(row.locator("[data-life-title]")).toHaveText(/^City Half · /);
  await expect(row).toContainText("in 4 weeks");
  await expect(row).toContainText("the taper starts");
  await row.locator("[data-life-change]").click();
  const again = page.getByRole("dialog", { name: "Race" });
  await settled(again);
  await expect(again.locator("[data-race-name]")).toHaveValue("City Half");
  await expect(again.locator('[data-race-type="half"]')).toHaveAttribute("aria-checked", "true");
  await expect(again.locator("[data-life-save]")).toHaveText(/^Save · City Half · /);
  await again.getByRole("button", { name: "Close" }).click();
  await expect(again).toHaveCount(0);

  // Cancel: it goes, and its taper with it; Undo makes it again.
  await row.locator("[data-life-end]").click();
  const toast = page.locator(".toast").filter({ hasText: "City Half cancelled: the taper goes too" });
  await expect(toast).toBeVisible();
  await expect.poll(async () => (await races(page, oid)).length).toBe(0);
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await races(page, oid)).map((item) => item.name)).toEqual(["City Half"]);
  await expect(page.locator('[data-life-event="race"]')).toBeVisible();
});

test("Race day: Your time on the wheel with its pace, Log it with Undo, and Didn't race", async ({ page }) => {
  await page.goto("/");
  const { oid, today } = await setup(page);
  const made = await page.request.post("/api/life", {
    headers: headers(oid),
    data: { kind: "race", from: today, to: today, mode: "10k", name: "City 10K", note: null },
  });
  expect(made.ok(), await made.text()).toBeTruthy();
  const id = (await races(page, oid))[0].id;
  await page.goto("/train");

  const row = page.locator('[data-life-event="race"]');
  await expect(row.locator("[data-life-title]")).toHaveText("City 10K · today");
  await expect(row).toContainText("Good luck");
  // The strip flags today.
  await expect(page.locator(`.wkday[data-date="${today}"] [data-race-day]`)).toBeVisible();

  // Your time: typed on the wheel, read as a clock; the pace beside it, always there so nothing moves.
  await expect(row.locator("[data-race-time]")).toHaveText("Your time");
  await expect(row.locator("[data-race-pace]")).toHaveText("");
  await row.locator("[data-race-time]").click();
  const dial = page.getByRole("dialog", { name: "City 10K, your time" });
  await expect(dial).toBeVisible();
  await page.keyboard.type("5240");
  await expect(dial.locator("[data-dial-value]")).toHaveText(/^52:40/);
  await expect(dial.locator("[data-dial-live]")).toHaveText("5:16 /km");
  await page.keyboard.press("Enter");
  await expect(dial).toHaveCount(0);
  await expect(row.locator("[data-race-time]")).toHaveText("52:40");
  await expect(row.locator("[data-race-pace]")).toHaveText("5:16 /km");

  // Log it: saved as a session with its id, and History has it with its pace.
  await row.locator("[data-race-log]").click();
  const logged = page.locator(".toast").filter({ hasText: "City 10K in 52:40 · 5:16 /km" });
  await expect(logged).toBeVisible();
  await expect.poll(async () => (await races(page, oid))[0]).toMatchObject({ answer: "raced", seconds: 3160 });
  expect(await workoutIds(page, oid, today)).toContain(id);
  await expect(page.locator('[data-life-event="race"] [data-life-title]')).toHaveText("City 10K · 52:40");
  await expect(page.locator("[data-race-change-time]")).toBeVisible();
  await expect(page.locator("[data-race-row]")).toContainText("52:40 · 10 km · 5:16 /km");

  // Undo takes it back: no session, and it asks again.
  await logged.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await races(page, oid))[0].answer).toBeNull();
  await expect.poll(async () => workoutIds(page, oid, today)).not.toContain(id);
  await expect(page.locator("[data-race-row]")).toHaveCount(0);
  await expect(page.locator("[data-race-log]")).toBeVisible();

  // Didn't race: nothing logged, every plan goes on; I did race asks again.
  await page.locator("[data-race-skip]").click();
  await expect(page.locator(".toast").filter({ hasText: "City 10K left out: nothing logged, and every plan goes on tomorrow" })).toBeVisible();
  await expect.poll(async () => (await races(page, oid))[0].answer).toBe("skipped");
  await expect(page.locator('[data-life-event="race"] [data-life-title]')).toHaveText("City 10K · didn't race");
  await page.locator("[data-race-undo]").click();
  await expect.poll(async () => (await races(page, oid))[0].answer).toBeNull();
  await expect(page.locator("[data-race-log]")).toBeVisible();
});
