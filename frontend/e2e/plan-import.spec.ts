import { expect, test, type Locator, type Page } from "@playwright/test";

// Importing a plan (docs/training.md → Importing a plan). Add a plan → Import a plan: paste a plan (here the test
// reader stands in for Claude), check it on a page shaped like the library's, pick a match for what isn't in the
// library, then Save for later or Use it now. Either way it's kept in Plans under Imported, and opens on the same page
// to use or delete. From your workouts makes one from the workouts you repeat. A Gym Bro link pasted alone opens it.
function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

async function when(page: Page) {
  return page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return { zone, today };
  });
}

/** A signed-in person with a profile, a Full body plan on Mon Wed Fri unless `noPlan`, and dumbbells and 45 minutes. */
async function setup(page: Page, name: string, noPlan = false): Promise<string> {
  const oid = `e2e-plan-import-${name}-${Date.now()}-${test.info().project.name}`;
  const { zone, today } = await when(page);
  expect((await page.request.put(`/api/weigh-ins/${today}`, { headers: headers(oid), data: { kg: 80, timeZone: zone } })).ok()).toBeTruthy();
  const profile = await page.request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "maintain",
      rateKgPerWeek: 0, goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: zone,
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  if (!noPlan) {
    const plan = await page.request.put("/api/plan", {
      headers: headers(oid),
      data: { goal: "muscle", weekdays: [0, 2, 4], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], timeZone: zone },
    });
    expect(plan.ok(), await plan.text()).toBeTruthy();
  }
  const settings = await page.request.put("/api/profile/settings", {
    headers: headers(oid),
    data: { training: { minutes: 45, experience: "some", equipment: ["dumbbells"], goEasy: [], warmUp: false, coolDown: false, priorities: [] } },
  });
  expect(settings.ok(), await settings.text()).toBeTruthy();
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  return oid;
}

/** Until a sheet has slid in, WebKit can drop a tap on it. */
async function settled(sheet: Locator) {
  await expect(sheet).toBeVisible();
  await sheet.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)));
}

const planNames = (card: Locator) => card.locator("[data-plan-open]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-plan-open")));

/** Add a plan → a kind → Import a plan: the import sheet. */
async function importSheet(page: Page, kind = "Gym"): Promise<Locator> {
  // With no plan yet, Make one opens Add a plan.
  await page.locator("[data-plan-card] [data-plan-add], [data-see-plan]").first().click();
  const add = page.getByRole("dialog", { name: "Add a plan" });
  await settled(add);
  await add.getByRole("radio", { name: kind }).click();
  await expect(add.locator('[data-plan-add-way="import"]')).toContainText("Paste it, or photos or a PDF of it.");
  await add.locator('[data-plan-add-way="import"]').click();
  const sheet = page.getByRole("dialog", { name: "Import a plan" });
  await settled(sheet);
  return sheet;
}

const PLAN = `name: Push Pull
days: Mon Wed Fri
Push
Bench press 4x6-8 rest 150 RPE 8
OHP 3x8-10
Landmine row 3x10
Pull
Pull ups 4x6-8
Lateral raise 3x15`;

test("Import a plan: read, checked, a match picked, saved for later under Imported, used and undone, then deleted", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page, "read");
  await page.goto("/train");
  const card = page.locator("[data-plan-card]");
  await expect.poll(() => planNames(card)).toEqual(["Full body"]);

  // Add a plan: Import a plan for every kind, under Pick a plan.
  let sheet = await importSheet(page);
  await expect(sheet.locator("[data-plan-import-sub]")).toHaveText("A Gym plan");
  // No workouts yet: From your workouts says why, and can't be tapped.
  await expect(sheet.locator("[data-plan-import-found]")).toContainText("Not enough to go on yet");
  await expect(sheet.locator("[data-plan-import-found]")).toBeDisabled();
  const box = sheet.getByRole("textbox", { name: "The plan" });
  await expect(box).not.toBeFocused();
  await expect(sheet.locator("[data-plan-import-read]")).toBeDisabled();

  // Words with no workouts in them: it says so, above the example.
  await box.fill("legs and stuff three times a week");
  await sheet.locator("[data-plan-import-read]").click();
  await expect(sheet.locator("[data-plan-import-error]")).toHaveText("No workouts in that. Paste the plan's days and exercises, like the example below.");

  // The plan: read, on the check page.
  await box.fill(PLAN);
  await sheet.locator("[data-plan-import-read]").click();
  const check = page.getByRole("dialog", { name: "Push Pull" });
  await expect(check.locator("[data-plan-import-check]")).toBeVisible();
  await expect(check.locator("[data-plan-import-sub]")).toHaveText("Gym · imported");
  await expect(check.locator("[data-plan-import-lead]")).toHaveText("Read from your text: 2 workouts, 5 exercises");
  await expect(check.locator("[data-plan-import-missing]")).toHaveText("1 isn't in the library: pick one for it, or it's left out.");
  await expect(check.locator('[data-plan-import-days] [aria-pressed="true"]')).toHaveCount(3);
  await expect(check.locator("[data-plan-import-days-note]")).toContainText("The plan says Mon, Wed and Fri.");
  await expect(check.locator("[data-plan-import-workout]")).toHaveCount(2);
  // Dumbbells only: the barbell work is fitted to what you have; RPE isn't kept.
  await expect(check.locator("[data-plan-import-fit]")).toContainText("Fitted to you");
  await expect(check.locator("[data-plan-import-not-kept]")).toContainText("RPE");
  await expect(check.getByRole("textbox", { name: "Name" })).not.toBeFocused();
  await expect(check.locator(".use")).toContainText("Use it now and it takes over from Full body. Either way it's kept under Imported.");

  // ‹ goes back to the words, still there.
  await check.getByRole("button", { name: "Back to Import a plan" }).click();
  await expect(sheet.getByRole("textbox", { name: "The plan" })).toHaveValue(PLAN);
  await sheet.locator("[data-plan-import-read]").click();
  await expect(check.locator("[data-plan-import-check]")).toBeVisible();

  // The one not in the library: pick its match.
  await check.locator('[data-plan-import-row="missing"]').click();
  const pick = page.getByRole("dialog", { name: "Pick a match" });
  await expect(pick.locator("[data-plan-import-sub]")).toHaveText("“Landmine row”, as written");
  await pick.getByRole("searchbox", { name: "Search exercises" }).fill("seated cable rows");
  await pick.locator('[data-exercise="seated-cable-rows"]:visible').click();
  await expect(check.locator("[data-plan-import-check]")).toBeVisible();
  await expect(check.locator('[data-plan-import-row="missing"]')).toHaveCount(0);
  await expect(check.locator("[data-plan-import-missing]")).toHaveText(" ");

  // Save for later: Plans opens on Imported, with it on top.
  await check.locator("[data-plan-import-save]").click();
  const plans = page.getByRole("dialog", { name: "Plans" });
  await settled(plans);
  await expect(page.locator(".toast").filter({ hasText: "Push Pull saved under Imported" })).toBeVisible();
  await expect(plans.locator("[data-plans-filter]").getByRole("radio", { name: "Imported" })).toBeChecked();
  await expect(plans.locator("[data-library-plan]")).toHaveCount(0);
  const row = plans.locator("[data-plans-imported-plan]");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Push Pull");
  await expect(row).toContainText("3 days");
  await expect(row).toContainText(/Imported \d{1,2} \w{3} · from your text/);
  await expect(row.locator("[data-plans-in-use]")).toHaveCount(0);
  // All: Imported first, then Written by us.
  await plans.locator("[data-plans-filter]").getByRole("radio", { name: "All" }).click();
  await expect(plans.locator("[data-plans-imported]")).toBeVisible();
  await expect(plans.locator("[data-library-plan]")).toHaveCount(5);
  await plans.locator("[data-plans-filter]").getByRole("radio", { name: "Written by us" }).click();
  await expect(plans.locator("[data-plans-imported]")).toHaveCount(0);
  await plans.locator("[data-plans-filter]").getByRole("radio", { name: "Imported" }).click();
  await expect(card).toContainText("Full body");
  const kept = (await (await page.request.get("/api/plans/imported", { headers: headers(oid) })).json()).plans;
  expect(kept.map((item: { name: string; source: string }) => [item.name, item.source])).toEqual([["Push Pull", "text"]]);
  expect(kept[0].draft.workouts[0].exercises.map((item: { exerciseId: string | null }) => item.exerciseId)).toContain("seated-cable-rows");

  // It opens on its page: Use this plan, then Undo.
  await row.click();
  await expect(check.locator("[data-plan-import-saved]")).toBeVisible();
  await expect(check.locator("[data-plan-import-sub]")).toHaveText(/^Gym · imported \d{1,2} \w{3}$/);
  await expect(check.locator("[data-plan-import-lead]")).toHaveText(/^Imported \d{1,2} \w{3} from your text: 2 workouts, 5 exercises$/);
  await expect(check.locator(".use")).toContainText("It takes over from Full body, which moves to Past plans.");
  await check.locator("[data-plan-import-use]").click();
  await expect(check).toBeHidden();
  const started = page.locator(".toast").filter({ hasText: /^Push Pull starts .* · Full body is under Past plans/ });
  await expect(started).toBeVisible();
  await expect.poll(() => planNames(card)).toEqual(["Push Pull"]);
  await expect(card).toContainText("imported");
  const now = (await (await page.request.get("/api/plan", { headers: headers(oid) })).json()).plans;
  expect(now.map((item: { source: string }) => item.source)).toEqual(["imported"]);
  expect((await (await page.request.get("/api/plans/imported", { headers: headers(oid) })).json()).plans[0].inUse).not.toBeNull();
  await started.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => planNames(card)).toEqual(["Full body"]);
  // Undone, it stays under Imported.
  await expect.poll(async () => (await (await page.request.get("/api/plans/imported", { headers: headers(oid) })).json()).plans.map((item: { inUse: unknown }) => item.inUse)).toEqual([null]);

  // Delete it: asked first, then gone from Imported, and Plans says how to bring one in.
  await page.locator("[data-plan-card] [data-plan-add]").click();
  const add = page.getByRole("dialog", { name: "Add a plan" });
  await settled(add);
  await add.getByRole("radio", { name: "Gym" }).click();
  await expect(add.locator('[data-plan-add-way="pick"]')).toContainText("5 written by us and 1 you imported, fitted to you");
  await add.locator('[data-plan-add-way="pick"]').click();
  await settled(plans);
  await plans.locator("[data-plans-imported-plan]").click();
  await check.locator("[data-plan-import-delete]").click();
  await expect(check.getByRole("alertdialog")).toContainText("Delete Push Pull?");
  await check.locator("[data-plan-import-delete-yes]").click();
  await settled(plans);
  await expect(page.locator(".toast").filter({ hasText: "Push Pull deleted" })).toBeVisible();
  await expect(plans.locator("[data-plans-imported-empty]")).toContainText("No imported Gym plans yet");
  await plans.locator("[data-plans-import]").click();
  sheet = page.getByRole("dialog", { name: "Import a plan" });
  await settled(sheet);
  await sheet.getByRole("button", { name: "Back to Plans" }).click();
  await settled(plans);
  expect((await (await page.request.get("/api/plans/imported", { headers: headers(oid) })).json()).plans).toEqual([]);
});

test("From your workouts: a plan made of the workouts you repeat, used now", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page, "workouts", true);
  const { zone, today } = await when(page);
  // Push and Pull, four times each in the last four weeks. The plan lists them in the order of the week, so Push
  // goes on whichever of the two weekdays comes first (Monday first), whatever day the test runs.
  const day = (back: number) => new Date(Date.parse(`${today}T12:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10);
  const weekday = (back: number) => (new Date(`${day(back)}T12:00:00Z`).getUTCDay() + 6) % 7;
  const pushFirst = weekday(2) < weekday(5);
  const sets = (id: string, count: number, reps: number, kg: number) => Array.from({ length: count }, () => ({ exerciseId: id, block: 0, type: "working", reps, kg, rir: null, seconds: null, metres: null, doneAt: null }));
  const workouts = [2, 5, 9, 12, 16, 19, 23, 26].map((back, at) => {
    const push = (at % 2 === 0) === pushFirst;
    const exercises = push
      ? [...sets("barbell-bench-press-medium-grip", 4, 8, 60), ...sets("side-lateral-raise", 3, 12, 8)]
      : [...sets("pullups", 4, 8, 0), ...sets("bent-over-barbell-row", 3, 10, 50)];
    return {
      key: `w${at}`,
      workout: { date: day(back), name: push ? "Push" : "Pull", startedAt: null, endedAt: null, notes: null, sets: exercises.map((item, place) => ({ ...item, block: place < 4 ? 0 : 1 })) },
    };
  });
  const sent = await page.request.post("/api/workouts/import", { headers: headers(oid), data: { source: "strong", timeZone: zone, workouts } });
  expect(sent.ok(), await sent.text()).toBeTruthy();

  await page.goto("/train");
  const card = page.locator("[data-plan-card]");
  const sheet = await importSheet(page);
  const found = sheet.locator("[data-plan-import-found]");
  await expect(found).toContainText("Make it from what you do");
  await expect(found).toContainText(/8 workouts in your latest \d weeks: Push and Pull repeat/);
  await found.click();

  const check = page.getByRole("dialog", { name: "Push / Pull" });
  await expect(check.locator("[data-plan-import-check]")).toBeVisible();
  await expect(check.locator("[data-plan-import-sub]")).toHaveText("Gym · from your workouts");
  await expect(check.locator("[data-plan-import-lead]")).toHaveText(/^From your latest \d weeks: 8 workouts, 2 that repeat$/);
  await expect(check.locator("[data-plan-import-left-out]")).toContainText("Not fitted: you already do these.");
  await expect(check.locator("[data-plan-import-fit]")).toHaveCount(0);
  await expect(check.locator("[data-plan-import-workout]")).toHaveCount(2);
  await expect(check.locator(".use")).toContainText("Use it now and it is your Gym plan.");

  await check.locator("[data-plan-import-use]").click();
  await expect(check).toBeHidden();
  await expect(page.locator(".toast").filter({ hasText: /^Push \/ Pull starts / })).toBeVisible();
  await expect.poll(() => planNames(card)).toEqual(["Push / Pull"]);
  await expect(card).toContainText("from your workouts");
  const kept = (await (await page.request.get("/api/plans/imported", { headers: headers(oid) })).json()).plans;
  expect(kept.map((item: { source: string; inUse: unknown }) => [item.source, item.inUse !== null])).toEqual([["workouts", true]]);

  // Under Imported it's In use, and opens on its page with Open your plan.
  await page.locator("[data-plan-card] [data-plan-add]").click();
  const add = page.getByRole("dialog", { name: "Add a plan" });
  await settled(add);
  await add.getByRole("radio", { name: "Gym" }).click();
  await add.locator('[data-plan-add-way="pick"]').click();
  const plans = page.getByRole("dialog", { name: "Plans" });
  await settled(plans);
  const row = plans.locator("[data-plans-imported-plan]");
  await expect(row.locator("[data-plans-in-use]")).toHaveText("In use");
  await expect(row).toContainText(/Made \d{1,2} \w{3} from your workouts/);
  await expect(row).toContainText("as you did it");
  await row.click();
  await expect(check.locator("[data-plan-import-in-use]")).toHaveText(/^It's your Gym plan, since \d{1,2} \w{3}\.$/);
  await check.locator("[data-plan-import-open]").click();
  await expect(page.getByRole("dialog", { name: "Push / Pull" }).locator("[data-plan-import-check]")).toHaveCount(0);
});

test("A Gym Bro link pasted in opens its plan, and Save for later keeps it under Imported", async ({ page, browser }) => {
  // A friend's plan, with its link.
  const friend = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const friendPage = await friend.newPage();
  await friendPage.goto("/");
  const friendOid = await setup(friendPage, "friend");
  const theirs = (await (await friendPage.request.get("/api/plan", { headers: headers(friendOid) })).json()).plans[0];
  const share = await friendPage.request.post(`/api/plans/${theirs.id}/share`, { headers: headers(friendOid) });
  expect(share.ok(), await share.text()).toBeTruthy();
  const { token } = await share.json();
  await friend.close();

  await page.goto("/");
  const oid = await setup(page, "link", true);
  await page.goto("/train");
  const sheet = await importSheet(page);
  const link = `${new URL(page.url()).origin}/p/${token}`;
  await sheet.getByRole("textbox", { name: "The plan" }).fill(link);
  await sheet.locator("[data-plan-import-read]").click();
  await expect(page.locator(".toast").filter({ hasText: "That's a Gym Bro link: here's the plan" })).toBeVisible();
  const plans = page.getByRole("dialog", { name: "Full body" });
  await expect(plans.locator("[data-library-detail]")).toBeVisible();
  await expect(plans.locator("[data-shared-save]")).toHaveText("Save for later");
  await plans.locator("[data-shared-save]").click();
  await expect(page.locator(".toast").filter({ hasText: "Full body saved under Imported" })).toBeVisible();
  const list = page.getByRole("dialog", { name: "Plans" });
  await expect(list.locator("[data-plans-filter]").getByRole("radio", { name: "Imported" })).toBeChecked();
  await expect(list.locator("[data-plans-imported-plan]")).toContainText(/Saved \d{1,2} \w{3} · from a link/);
  const kept = (await (await page.request.get("/api/plans/imported", { headers: headers(oid) })).json()).plans;
  expect(kept.map((item: { source: string }) => item.source)).toEqual(["link"]);
  // Opened again from its link: already saved, so it says where it is.
  await page.goto(`/p/${token}`);
  const again = page.getByRole("dialog", { name: "Full body" });
  await expect(again.locator("[data-shared-saved]")).toHaveText("In Imported");
  await again.locator("[data-shared-saved]").click();
  await expect(page.getByRole("dialog", { name: "Full body" }).locator("[data-plan-import-saved]")).toBeVisible();
});

// An imported Cardio plan keeps its weeks (step C3c): Week by week on the check page, a week tapped for its sessions,
// a run added to the short week, and the race it ends with added to Life happens over the page. Used, Up next has
// week 1's first run.
const RUNS = `name: Run 5K
warm-up: 5 min
week 1: Run 1: 8x1/1.5 | Run 2: 8x1/1.5 | Run 3: 20 min
week 2: Run 1: run 3 walk 1.5 run 5 | Run 2: run 3 walk 1.5 run 5
week 3: Run 1: 25 min | Run 2: 25 min | Run 3: 30 min
week 4: Run 1: 30 min | Run 2: 30 min | Run 3: 35 min
week 5 easier: Run 1: 20 min | Run 2: 15 min "easy with 4 strides" | Run 3: 5 km race`;

test("An imported Cardio plan keeps its weeks: Week by week, the race added to Life happens, then used", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page, "weeks");
  await page.goto("/train");
  const card = page.locator("[data-plan-card]");
  await expect.poll(() => planNames(card)).toEqual(["Full body"]);

  const sheet = await importSheet(page, "Cardio");
  await sheet.getByRole("textbox", { name: "The plan" }).fill(RUNS);
  await sheet.locator("[data-plan-import-read]").click();
  const check = page.getByRole("dialog", { name: "Run 5K" });
  await expect(check.locator("[data-plan-import-check]")).toBeVisible();
  await expect(check.locator("[data-plan-import-lead]")).toHaveText("Read from your text: 5 weeks of runs, 2 to 3 a week");
  await expect(check.locator("[data-plan-import-lead-note]")).toHaveText(/^It follows its weeks, as Start running does: a week moves on once its runs are done, so a missed one waits\./);
  await expect(check.locator("[data-plan-import-each]")).toHaveText(/^~\d+–\d+ min$/);
  await expect(check.getByRole("heading", { name: "How it works" })).toHaveCount(0);
  // Nothing to pick: the workouts aren't listed, the weeks are.
  await expect(check.locator("[data-plan-import-workout]")).toHaveCount(0);

  // Week by week: the first 4, then all 5; a week tapped opens its sessions.
  const weeks = check.locator("[data-plan-import-weeks]");
  await expect(weeks.locator("[data-plan-import-week]")).toHaveCount(4);
  await weeks.locator("[data-plan-import-weeks-all]").click();
  await expect(weeks.locator("[data-plan-import-week]")).toHaveCount(5);
  await expect(weeks.locator('[data-plan-import-week="5"]')).toContainText("Easier:");
  await expect(weeks.locator("[data-plan-import-weeks-all]")).toHaveText("First 4 weeks");
  await weeks.locator('[data-plan-import-week="2"]').click();
  await expect(weeks.locator('[data-plan-import-week="2"]')).toHaveAttribute("aria-expanded", "true");
  const sessions = weeks.locator("[data-plan-import-session]");
  await expect(sessions).toHaveCount(3);
  await expect(sessions.first()).toContainText("5 min brisk walk, then run 3 · walk 1½ · run 5 min");
  await expect(sessions.last()).toContainText("Added: the plan has 2 runs this week");
  await weeks.locator('[data-plan-import-week="5"]').click();
  await expect(weeks.locator('[data-plan-import-week="2"]')).toHaveAttribute("aria-expanded", "false");
  await expect(sessions.last()).toContainText("The race: about");

  await expect(check.locator("[data-plan-import-plan-says]")).toContainText("5 min brisk walk first, every run: kept, as Start running has it.");
  await expect(check.locator("[data-plan-import-plan-says]")).toContainText("Week 2 has 2 runs: Run 3 is 10 min easy that week, marked added.");
  await expect(check.locator("[data-plan-import-not-kept]")).toContainText("A week that felt Hard can be done again. After the last week it repeats, or you pick what's next.");

  // It ends with a race: Life happens' Race opens over the page, the 5K picked; saved, the page is still there.
  const race = check.locator("[data-plan-import-race]");
  await expect(race).toContainText("It ends with a 5K race");
  await expect(race).toContainText("race day keeps its plan: week 5 is already its taper.");
  await race.click();
  const life = page.getByRole("dialog", { name: "Race" });
  await settled(life);
  await expect(life.locator('[data-race-type="5k"]')).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(life).toBeHidden();
  await expect(check.locator("[data-plan-import-check]")).toBeVisible();
  await race.click();
  await settled(life);
  await life.locator("[data-race-name]").fill("Park 5K");
  await life.locator("[data-life-save]").click();
  await expect(life).toBeHidden();
  await expect(check.locator("[data-plan-import-check]")).toBeVisible();
  const events = (await (await page.request.get("/api/life", { headers: headers(oid) })).json()).events;
  expect(events.map((item: { kind: string; mode: string; name: string }) => [item.kind, item.mode, item.name])).toEqual([["race", "5k", "Park 5K"]]);

  // Used: beside Full body (another kind), Up next has week 1's first run.
  await check.locator("[data-plan-import-use]").click();
  await expect(check).toBeHidden();
  await expect.poll(() => planNames(card)).toEqual(expect.arrayContaining(["Full body", "Run 5K"]));
  const row = page.locator('[data-up-next-plan="Run 5K"]');
  await expect(row.locator("[data-next-place]")).toHaveText("Run 5K · Week 1 of 5 · 1st of 3");
  await expect(row.locator("[data-next-line]")).toHaveText(/^8 × .* · ~\d+ min$/);
  const kept = (await (await page.request.get("/api/plans/imported", { headers: headers(oid) })).json()).plans;
  expect(kept.map((item: { name: string; weeks: number | null }) => [item.name, item.weeks])).toEqual([["Run 5K", 5]]);
});
