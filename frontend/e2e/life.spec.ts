import { expect, test, type Locator, type Page } from "@playwright/test";

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

interface Setup { oid: string; today: string; zone: string }

/** A user with a 4-day Upper / Lower plan at maintenance. */
async function setup(page: Page): Promise<Setup> {
  const oid = `e2e-life-${Date.now()}-${test.info().project.name}`;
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

async function events(page: Page, oid: string) {
  return (await (await page.request.get("/api/life", { headers: headers(oid) })).json()).events as { kind: string; from: string; to: string; mode: string; note: string | null; minutes: number | null }[];
}

async function openKind(page: Page, kind: "away" | "sick" | "busy", title: string): Promise<Locator> {
  await page.locator("[data-life-open]").click();
  const pick = page.getByRole("dialog", { name: "Life happens" });
  await settled(pick);
  await pick.locator(`[data-life-kind="${kind}"]`).click();
  const sheet = page.getByRole("dialog", { name: title });
  await settled(sheet);
  return sheet;
}

test("Away: every plan waits, the card says so, and I'm back ends it", async ({ page }) => {
  await page.goto("/");
  const { oid, today } = await setup(page);
  await page.goto("/train");
  await expect(page.locator("[data-up-next-start]").first()).toHaveText(/Start/);

  const sheet = await openKind(page, "away", "Away");
  // The note is there to type in, never focused by itself.
  await expect(sheet.locator("[data-life-note]")).not.toBeFocused();
  await expect(sheet.locator("[data-life-days]")).toHaveText("7 days");
  await sheet.locator("[data-life-note]").fill("Christmas at my parents'");
  await sheet.locator("[data-life-save]").click();
  await expect(sheet).toBeHidden();
  await expect.poll(async () => (await events(page, oid)).map((event) => [event.kind, event.from, event.to, event.mode, event.note]))
    .toEqual([["away", today, addDays(today, 6), "none", "Christmas at my parents'"]]);

  // Above the plans: the event, its note, and how to end it.
  const card = page.locator("[data-life-card]");
  await expect(card.locator("[data-life-title]")).toContainText("Away · ");
  await expect(card.locator("[data-life-note-line]")).toHaveText("\"Christmas at my parents'\"");
  await expect(card).toContainText("Day 1 of 7");
  await expect(card).toContainText("Your plan follows it");
  await expect(page.locator("[data-next-line]").first()).toHaveText("Waits until you're back");
  await expect(page.locator("[data-up-next-start]").first()).toHaveText(/Train anyway/);
  await expect(page.locator(`[data-week] [data-date="${today}"]`)).toHaveAttribute("data-state", "away");

  // It began today: ending it cancels it, and Undo brings it back.
  await card.locator("[data-life-end]").click();
  await expect(page.getByText("Cancelled")).toBeVisible();
  await expect(card).toBeHidden();
  await expect(page.locator("[data-up-next-start]").first()).toHaveText(/Start/);
  await page.locator(".toast").filter({ hasText: "Cancelled" }).getByRole("button", { name: "Undo" }).click();
  await expect(card).toBeVisible();
  await expect.poll(async () => (await events(page, oid)).length).toBe(1);
});

test("Away since before today: I'm back ends it yesterday, and the plan says it's back without asking", async ({ page }) => {
  await page.goto("/");
  const { oid, today } = await setup(page);
  const made = await page.request.post("/api/life", {
    headers: headers(oid),
    data: { kind: "away", from: addDays(today, -2), to: addDays(today, 4), mode: "none", note: null },
  });
  expect(made.ok(), await made.text()).toBeTruthy();
  await page.goto("/train");
  const card = page.locator("[data-life-card]");
  await expect(card).toContainText("Day 3 of 7");
  await expect(card.locator("[data-life-end]")).toHaveText("I'm back");
  await card.locator("[data-life-end]").click();
  await expect(page.getByText("Welcome back")).toBeVisible();
  await expect(card).toBeHidden();
  await expect.poll(async () => (await events(page, oid)).map((event) => [event.from, event.to])).toEqual([[addDays(today, -2), addDays(today, -1)]]);
  await expect(page.locator("[data-up-next-start]").first()).toHaveText(/Start/);
});

test("Not 100%: lighter workouts while it lasts, and Change opens it again", async ({ page }) => {
  await page.goto("/");
  const { oid, today } = await setup(page);
  await page.goto("/train");

  const sheet = await openKind(page, "sick", "Not 100%");
  await expect(sheet.locator("[data-life-save]")).toHaveText("Lighter for 3 days");
  await sheet.locator("[data-life-save]").click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText("Lighter for 3 days")).toBeVisible();
  await expect.poll(async () => (await events(page, oid)).map((event) => [event.kind, event.from, event.to, event.mode]))
    .toEqual([["sick", today, addDays(today, 2), "lighter"]]);
  await expect(page.locator("[data-next-line]").first()).toContainText("lighter, not 100%");
  await expect(page.locator("[data-life-card]")).toContainText("A third fewer sets, 2 more reps in reserve");

  // Rest instead: every plan waits.
  await page.locator("[data-life-change]").click();
  const again = page.getByRole("dialog", { name: "Not 100%" });
  await settled(again);
  // WebKit can drop a tap while the sheet is still sliding in, before its animation shows: tap until it takes.
  await expect(async () => {
    await again.getByRole("radio", { name: "Rest" }).click();
    await expect(again.locator("[data-life-save]")).toHaveText("Rest for 3 days", { timeout: 1000 });
  }).toPass();
  await again.locator("[data-life-save]").click();
  await expect(again).toBeHidden();
  await expect(page.locator("[data-next-line]").first()).toHaveText("Waits until you're back");
  await expect.poll(async () => (await events(page, oid)).map((event) => event.mode)).toEqual(["rest"]);
});

test("Busy: shorter workouts drop accessories from the end, and one of the same kind can't overlap", async ({ page }) => {
  await page.goto("/");
  const { oid } = await setup(page);
  await page.goto("/train");

  const sheet = await openKind(page, "busy", "Busy");
  await expect(sheet.locator("[data-life-minutes]")).toHaveText("40 min");
  await sheet.getByRole("button", { name: "5 minutes less" }).click();
  await expect(sheet.locator("[data-life-minutes]")).toHaveText("35 min");
  await expect(sheet.locator("[data-life-busy-rows]")).toContainText("exercises · drops");
  // Fewer days instead: a day fewer to start with, and the box keeps its height.
  const box = await sheet.locator("[data-life-busy-rows]").boundingBox();
  await sheet.getByRole("radio", { name: "Fewer days" }).click();
  await expect(sheet.locator("[data-life-keep]")).toContainText("3 of 4");
  await sheet.getByRole("radio", { name: "Shorter workouts" }).click();
  expect((await sheet.locator("[data-life-busy-rows]").boundingBox())?.y).toBe(box?.y);
  await sheet.locator("[data-life-save]").click();
  await expect(sheet).toBeHidden();
  await expect.poll(async () => (await events(page, oid)).map((event) => [event.kind, event.mode, event.minutes])).toEqual([["busy", "short", 35]]);
  await expect(page.locator("[data-next-line]").first()).toContainText("busy week");

  // Another Busy on the same week: change that one instead.
  const second = await openKind(page, "busy", "Busy");
  await second.locator("[data-life-save]").click();
  await expect(page.getByText(/That overlaps Busy/)).toBeVisible();
  await expect.poll(async () => (await events(page, oid)).length).toBe(1);
});

test("Growth follows your diet: on by default, a switch in Your training", async ({ page }) => {
  await page.goto("/");
  const { oid } = await setup(page);
  await page.goto("/train");
  await page.locator("[data-training-card] [data-training-open]").click();
  const sheet = page.getByRole("dialog", { name: "Your training" });
  await settled(sheet);
  const toggle = sheet.locator("[data-training-follow-diet]");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect.poll(async () => (await (await page.request.get("/api/profile", { headers: headers(oid) })).json()).profile.training.followDiet).toBe(false);
});
