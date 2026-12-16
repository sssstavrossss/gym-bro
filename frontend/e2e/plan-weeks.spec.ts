import { expect, test, type Locator, type Page } from "@playwright/test";

// A written Cardio plan follows its weeks (docs/training.md → The plan library → Weeks): Up next and Log it show the
// week's run, a week moves on once its sessions are done, a Hard one can be repeated (with Undo), the plan sheet lists
// the weeks, and after the last one What next offers the plan it leads to or Keep it up.
function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

interface Started { oid: string; zone: string; today: string; id: string; workouts: string[] }

async function setup(page: Page): Promise<Started> {
  const oid = `e2e-plan-weeks-${Date.now()}-${test.info().project.name}`;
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
  const settings = await page.request.put("/api/profile/settings", {
    headers: headers(oid),
    data: { training: { minutes: 45, experience: "new", equipment: ["bodyweight"], goEasy: [], warmUp: false, coolDown: false, priorities: [] } },
  });
  expect(settings.ok(), await settings.text()).toBeTruthy();
  const started = await page.request.post("/api/plans/library/start-running", { headers: headers(oid), data: { weekdays: [0, 2, 4] } });
  expect(started.ok(), await started.text()).toBeTruthy();
  const plan = await started.json();
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  return { oid, ...when, id: plan.id, workouts: plan.workouts.map((item: { id: string }) => item.id) };
}

/** Sessions done (or Hard) from the plan, in order, as Log it saves them. */
async function logDone(page: Page, plan: Started, from: number, count: number, effort = 5) {
  for (let at = from; at < from + count; at++) {
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(plan.oid),
      data: {
        date: plan.today, timeZone: plan.zone, status: "done", kind: "cardio", effort,
        startedAt: new Date(Date.now() - 30 * 60_000).toISOString(), endedAt: new Date().toISOString(),
        planWorkoutId: plan.workouts[at % plan.workouts.length], sequencePosition: at,
      },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
}

/** Until a sheet has slid in, WebKit can drop a tap on it. */
async function settled(sheet: Locator) {
  await expect(sheet).toBeVisible();
  await sheet.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)));
}

test("Start running: the week's run, Log it with a distance, a Hard week repeated and undone, week by week", async ({ page }) => {
  await page.goto("/");
  const plan = await setup(page);
  await page.goto("/train");

  // Up next: week 1's run with its time, where it is; Your plans says the week.
  const row = page.locator('[data-up-next-plan="Start running"]');
  await expect(row.locator("[data-next-line]")).toHaveText("8 × (1 min run, 2 min walk) · ~29 min");
  await expect(row.locator("[data-next-place]")).toHaveText("Week 1 of 9 · 1st of 3");
  await expect(page.locator('[data-plan-card] [data-plan-open="Start running"] [data-plan-where]')).toHaveText("Week 1 of 9 · Run / walk next");

  // Log it: the week's time to start with, the warm-up in a well, a distance, and Hard's line.
  await row.locator("[data-up-next-log]").click();
  const sheet = page.getByRole("dialog", { name: "Run / walk" });
  await settled(sheet);
  await expect(sheet.getByText("Start running · week 1 · ~29 min")).toBeVisible();
  await expect(sheet.locator("[data-session-well]")).toHaveText("5 min brisk walk, then 8 × (1 min run, 2 min walk)");
  await expect(sheet.getByRole("textbox", { name: "Minutes" })).toHaveValue("29");
  await expect(sheet.locator("[data-session-distance]")).toContainText("With a distance, the 6-week review compares your pace.");
  const km = sheet.getByRole("textbox", { name: "Distance in km" });
  await expect(km).not.toBeFocused();
  await km.fill("2.5");
  await expect(sheet.locator("[data-session-hard]")).toHaveText("");
  // Measured from the effort above it, both at once, as the sheet may scroll the tapped control into view.
  const gap = () => sheet.evaluate((el) => {
    const top = (selector: string) => el.querySelector(selector)!.getBoundingClientRect().top;
    return top("[data-session-note]") - top("[data-session-effort]");
  });
  const noteAt = await gap();
  await sheet.locator("[data-session-effort]").getByRole("radio", { name: "Hard" }).click();
  await expect(sheet.locator("[data-session-hard]")).toHaveText("Hard: when week 1 is done, you can do it again.");
  // Its line was kept for it: the note doesn't move.
  expect(await gap()).toBe(noteAt);
  await sheet.locator("[data-session-save]").click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText("Run / walk done · 29 min · 2.5 km")).toBeVisible();
  await expect(row.locator("[data-next-place]")).toHaveText("Week 1 of 9 · 2nd of 3");

  // The distance is a set of the run: the whole time and its metres.
  const list = await (await page.request.get(`/api/workouts?from=${plan.today}&to=${plan.today}`, { headers: headers(plan.oid) })).json();
  const logged = (list.workouts ?? list)[0];
  const full = await (await page.request.get(`/api/workouts/${logged.id}`, { headers: headers(plan.oid) })).json();
  expect(full.sets.map((set: { exerciseId: string; metres: number; seconds: number }) => [set.exerciseId, set.metres, set.seconds])).toEqual([["run", 2500, 29 * 60]]);

  // The week's other two done: week 2, and week 1 felt Hard, so it's offered again.
  await logDone(page, plan, 1, 2);
  await page.reload();
  await expect(row.locator("[data-next-line]")).toHaveText("7 × (2 min run, 2 min walk) · ~33 min");
  await expect(row.locator("[data-next-place]")).toHaveText("Week 2 of 9 · 1st of 3");
  await expect(row.locator("[data-week-hard]")).toHaveText("Week 1 felt hard. Doing it again is fine: there's no rush.");
  const offerBox = await row.locator("[data-week-hard]").locator("xpath=..").boundingBox();
  await row.locator("[data-repeat-week]").click();
  await expect(page.getByText("Week 1 again: 8 × (1 min run, 2 min walk)")).toBeVisible();
  await expect(row.locator("[data-next-place]")).toHaveText("Week 1 of 9 · 1st of 3 · again");
  await expect(row.locator("[data-week-again]")).toHaveText("Week 1 again, from this session. There's no rush.");
  // The line and its swap take one slot: nothing under it moves.
  expect((await row.locator("[data-week-again]").locator("xpath=..").boundingBox())?.height).toBe(offerBox?.height);
  await row.locator("[data-undo-repeat]").click();
  await expect(row.locator("[data-next-place]")).toHaveText("Week 2 of 9 · 1st of 3");
  await expect(row.locator("[data-repeat-week]")).toBeVisible();

  // The plan's sheet: week by week, week 1 done, Now on week 2, and Repeat week 1.
  await page.locator('[data-plan-card] [data-plan-open="Start running"]').click();
  const view = page.getByRole("dialog", { name: "Start running" });
  await settled(view);
  const weeks = view.locator("[data-plan-weeks]");
  await expect(weeks.locator("[data-plan-week]")).toHaveCount(9);
  await expect(weeks.locator('[data-plan-week="2"]')).toHaveAttribute("aria-current", "step");
  await expect(weeks.locator("[data-plan-week-now]")).toHaveText("Now · 0 of 3 done");
  await expect(weeks.locator('[data-plan-week="9"]')).toContainText("30 min run");
  await expect(weeks).toContainText("A week moves on after 3 sessions done.");
  await expect(view.locator("[data-plan-this-week]").first()).toHaveText("This week 7 × (2 min run, 2 min walk)");
  await expect(weeks.locator("[data-plan-repeat-week]")).toHaveText("Repeat week 1");

  // History: the week done, and how it felt.
  await view.getByRole("radio", { name: "History" }).click();
  await expect(view.locator('[data-plan-history-row="now"]')).toContainText("Week 2 of 9 · 1st of 3");
  await expect(view.locator('[data-plan-history-row="w0"]')).toContainText("Week 1 done");
  await expect(view.locator('[data-plan-history-row="w0"]')).toContainText("3 sessions · 1 felt hard");
});

test("After the last week: What next opens 10K base in the library, or Keep it up and the last week repeats", async ({ page }) => {
  await page.goto("/");
  const plan = await setup(page);
  await logDone(page, plan, 0, 27);
  await page.goto("/train");

  const row = page.locator('[data-up-next-plan="Start running"]');
  const done = row.locator("[data-weeks-done]");
  await expect(done).toContainText("All 9 weeks done");
  await expect(done).toContainText("From 1-minute runs to 30 minutes without a stop. What next?");
  await expect(done.locator("[data-weeks-next]")).toContainText("10K base");
  await expect(done.locator("[data-weeks-next]")).toContainText("Running 20 to 30 minutes already, building to 10 km · 8 weeks");
  await expect(done.locator("[data-weeks-keep]")).toContainText("Week 9 repeats: a 30-minute run, 3 times a week");
  await expect(row.locator("[data-next-place]")).toHaveText("Week 9 again · keep it up");
  await expect(page.locator('[data-plan-card] [data-plan-open="Start running"] [data-plan-where]')).toHaveText("All 9 weeks done · Run / walk next");

  // The next plan opens on its own page in the library, fitted to you.
  await done.locator("[data-weeks-next]").click();
  const tenK = page.getByRole("dialog", { name: "10K base" });
  await settled(tenK);
  await expect(tenK.locator("[data-library-weeks] [data-library-week]")).toHaveCount(8);
  await expect(tenK.locator("[data-library-long]")).toContainText("They aren't cut");
  await tenK.getByRole("button", { name: "Close" }).click();
  await expect(tenK).toBeHidden();

  // Keep it up: What next goes, for good.
  await done.locator("[data-weeks-keep]").click();
  await expect(page.getByText("Week 9 repeats: a 30-minute run, 3 times a week. 10K base stays in Explore → Plans")).toBeVisible();
  await expect(done).toHaveCount(0);
  await page.reload();
  await expect(row.locator("[data-next-place]")).toHaveText("Week 9 again · keep it up");
  await expect(row.locator("[data-weeks-done]")).toHaveCount(0);
  const kept = (await (await page.request.get("/api/plan", { headers: headers(plan.oid) })).json()).plans[0].weeks;
  expect([kept.week, kept.kept, kept.finished]).toEqual([9, true, plan.today]);
});
