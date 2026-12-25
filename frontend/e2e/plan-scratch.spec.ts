import { expect, settled, test, type Locator, type Page } from "./base";
import { addPlan } from "./planView";

// Add a plan and Cardio / Mobility plans from scratch (docs/training.md → Cardio and Mobility plans): what it's for,
// then how; a Cardio plan runs beside the gym plan with no blocks, Up next counts its week, Edit plan opens the same
// setup, and a Mobility plan on Every set starts each workout with holds.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

/** The browser's time zone, its today, and today's weekday (0 = Monday). */
const now = (page: Page) => page.evaluate(() => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  return { zone, today, weekday: (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7 };
});

/** The setup's workouts, each on its day: "Mon Easy run". */
const listed = (sheet: Locator) => sheet.locator("[data-scratch-workout]").evaluateAll((rows) =>
  rows.map((row) => `${row.getAttribute("data-scratch-workout")} ${row.querySelector<HTMLInputElement>("[data-scratch-workout-name]")!.value}`));

async function setup(page: Page): Promise<string> {
  const oid = `e2e-plan-scratch-${Date.now()}-${test.info().project.name}`;
  await page.goto("/");
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  const when = await now(page);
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
  const made = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: [0, 2, 4], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], split: "upper_lower", timeZone: when.zone },
  });
  expect(made.status(), await made.text()).toBe(201);
  return oid;
}

test("a Cardio plan from scratch runs beside the gym plan, Up next counts its week, and Edit plan opens the setup", async ({ page }) => {
  const oid = await setup(page);
  await page.goto("/train");
  const card = page.locator("[data-plan-card]");

  // Add a plan: the kinds, each with a note; Cardio is picked from the library, imported, or starts from scratch.
  await card.locator("[data-plan-add]").click();
  const add = page.getByRole("dialog", { name: "Add a plan" });
  await settled(add);
  await add.getByRole("radio", { name: "Cardio" }).click();
  await expect(add.locator("[data-plan-add-note]")).toContainText("It runs beside Upper / Lower, on the same week.");
  await expect(add.locator("[data-plan-add-way]")).toHaveCount(3);
  await add.getByRole("button", { name: "Close" }).click();
  await expect(add).toBeHidden();

  const sheet = await addPlan(page, card.locator("[data-plan-add]"), "Cardio");
  // Two days Upper / Lower leaves free, a run and a long run, Just the session.
  await expect(sheet.locator('[data-scratch-days] [aria-pressed="true"]')).toHaveCount(2);
  await expect(sheet.locator('[data-scratch-days] button[aria-label$="Upper / Lower\'s day"]')).toHaveCount(3);
  await expect.poll(() => sheet.locator("[data-scratch-workout-name]").evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value))).toEqual(["Run", "Long run"]);
  await expect(sheet.locator("[data-scratch-total]")).toHaveText("2 a week · ~120 min");
  await expect(sheet.getByRole("radiogroup", { name: "What to log" }).getByRole("radio", { name: "Just the session" })).toHaveAttribute("aria-checked", "true");
  // A chip names the workout; the chips stay on one line.
  const first = sheet.locator("[data-scratch-workout]").first();
  const gap = () => sheet.locator("[data-scratch-workout]").evaluateAll((cards) => cards[1].getBoundingClientRect().top - cards[0].getBoundingClientRect().top);
  const before = await gap();
  await first.locator('[data-scratch-chip="Ride"]').click();
  await expect(first.locator("[data-scratch-workout-name]")).toHaveValue("Ride");
  await expect(first.locator('[data-scratch-chip="Ride"]')).toHaveAttribute("aria-pressed", "true");
  // Within half a pixel: a sheet on a fractional offset measures 116.00006 one time and 116 the next; a wrap is a whole row.
  expect(await gap()).toBeCloseTo(before, 0);
  // An empty name stops Start.
  await first.locator("[data-scratch-workout-name]").fill("");
  await expect(sheet.locator("[data-scratch-save]")).toBeDisabled();
  await expect(sheet.locator("[data-scratch-summary]")).toContainText("Give each workout a name.");
  await first.locator("[data-scratch-workout-name]").fill("Easy run");
  await sheet.locator("[data-scratch-name]").fill("Half marathon");
  // It starts on the first of its days to come, with that day's workout: said under its day and under the list (#503).
  const { weekday } = await now(page);
  const opens = weekday > 3 ? { day: "Sun", name: "Long run", wait: 6 - weekday } : { day: "Thu", name: "Easy run", wait: 3 - weekday };
  await expect(sheet.locator("[data-scratch-first]")).toHaveText("First");
  await expect(sheet.locator("[data-scratch-workout]").filter({ hasText: "First" })).toHaveAttribute("data-scratch-workout", opens.day);
  const when = ["today", "tomorrow"][opens.wait] ?? (opens.day === "Sun" ? "on Sunday" : "on Thursday");
  await expect(sheet.locator("[data-scratch-starts]")).toHaveText(`Starts ${when} with ${opens.name}, then on in this order, week after week.`);
  const days = await listed(sheet);
  expect(days).toEqual(["Thu Easy run", "Sun Long run"]);
  await sheet.locator("[data-scratch-save]").click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText("Plan made", { exact: true })).toBeVisible();

  let saved = await (await page.request.get("/api/plan", { headers: headers(oid) })).json();
  expect(saved.plans).toHaveLength(2);
  const cardio = saved.plans[1];
  const names = opens.name === "Long run" ? ["Long run", "Easy run"] : ["Easy run", "Long run"];
  expect([cardio.kind, cardio.name, cardio.log, cardio.workouts.map((item: { name: string }) => item.name)]).toEqual(["cardio", "Half marathon", "session", names]);

  // Your plans: its week and what's next, no blocks. Up next: its week by the calendar and Log it.
  await expect(card.locator('[data-plan-open="Half marathon"]')).toContainText("Cardio · 2 days · ~60 min");
  await expect(card.locator('[data-plan-open="Half marathon"] [data-plan-where]')).toHaveText(`Week 1 · ${opens.name} next`);
  const row = page.locator('[data-up-next] [data-up-next-plan="Half marathon"]');
  await expect(row).toContainText("Half marathon · Week 1");
  await expect(row.locator("[data-up-next-log]")).toBeVisible();

  // Edit plan opens the same setup, with the plan's days, workouts and End plan.
  await card.locator('[data-plan-open="Half marathon"]').click();
  const view = page.getByRole("dialog", { name: "Half marathon" });
  await settled(view);
  await view.locator("[data-plan-edit]").click();
  const edit = page.getByRole("dialog", { name: "Edit plan" });
  await settled(edit);
  // Each workout is on the day the setup gave it, and the first one there is next.
  await expect.poll(() => listed(edit)).toEqual(days);
  await expect(edit.locator("[data-scratch-workout]").filter({ hasText: "Next" })).toHaveAttribute("data-scratch-workout", opens.day);
  await expect(edit.locator("[data-scratch-save]")).toHaveText("Save plan");
  await expect(edit.locator("[data-scratch-end]")).toBeVisible();
  await edit.locator('[data-scratch-workout="Sun"]').locator("[data-scratch-workout-name]").fill("Tempo");
  await edit.locator("[data-scratch-save]").click();
  await expect(page.getByText("Plan saved", { exact: true })).toBeVisible();
  saved = await (await page.request.get("/api/plan", { headers: headers(oid) })).json();
  expect(saved.plans[1].workouts.map((item: { id: string; name: string }) => [item.id, item.name])).toEqual(names.map((item, at) => [cardio.workouts[at].id, item === "Long run" ? "Tempo" : item]));
});

test("Use again puts a past Cardio plan's workouts back on the days they were set on", async ({ page }) => {
  const oid = await setup(page);
  const { today, weekday } = await now(page);
  const noon = (day: number) => {
    const at = new Date(`${today}T12:00:00`);
    at.setDate(at.getDate() - weekday + day);
    return at;
  };
  // Made on a Monday: Run on Thursday comes first, Long run on Sunday.
  await page.clock.setFixedTime(noon(0));
  await page.goto("/train");
  const card = page.locator("[data-plan-card]");
  const sheet = await addPlan(page, card.locator("[data-plan-add]"), "Cardio");
  const days = ["Thu Run", "Sun Long run"];
  await expect.poll(() => listed(sheet)).toEqual(days);
  await expect(sheet.locator("[data-scratch-starts]")).toContainText("Starts on Thursday with Run");
  await sheet.locator("[data-scratch-save]").click();
  await expect(page.getByText("Plan made", { exact: true })).toBeVisible();

  const edit = page.getByRole("dialog", { name: "Edit plan" });
  const openEdit = async () => {
    await card.locator('[data-plan-open="Cardio"]').click();
    await page.locator("[data-plan-edit]").click();
    await settled(edit);
  };
  await openEdit();
  await edit.locator("[data-scratch-end]").click();
  await edit.locator("[data-scratch-end-yes]").click();
  await expect(page.getByText("Plan ended · it's under Past plans")).toBeVisible();

  // Used again on a Friday, Sunday comes first: it opens with Sunday's Long run, and Run stays on Thursday.
  await page.clock.setFixedTime(noon(4));
  await page.reload();
  await card.locator("[data-past-plans]").click();
  await page.locator('[data-past-plan="Cardio"]').click();
  await page.locator("[data-plan-again]").click();
  await expect(page.getByText("Cardio starts again from week 1")).toBeVisible();
  await expect(card.locator('[data-plan-open="Cardio"] [data-plan-where]')).toHaveText("Week 1 · Long run next");
  await openEdit();
  await expect.poll(() => listed(edit)).toEqual(days);
  await expect(edit.locator("[data-scratch-workout]").filter({ hasText: "Next" })).toHaveAttribute("data-scratch-workout", "Sun");
  const { plans } = await (await page.request.get("/api/plan", { headers: headers(oid) })).json();
  expect(plans.find((item: { kind: string }) => item.kind === "cardio").source).toBe("again");
});

test("a Mobility plan on Every set starts each workout with holds for the whole body", async ({ page }) => {
  const oid = await setup(page);
  await page.goto("/train");
  const card = page.locator("[data-plan-card]");

  const sheet = await addPlan(page, card.locator("[data-plan-add]"), "Mobility");
  await expect.poll(() => sheet.locator("[data-scratch-workout-name]").evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value))).toEqual(["Full body", "Hips"]);
  await sheet.getByRole("radiogroup", { name: "What to log" }).getByRole("radio", { name: "Every set" }).click();
  await expect(sheet.locator("[data-scratch-log-note]")).toContainText("holds for the whole body");
  await sheet.locator("[data-scratch-save]").click();
  await expect(sheet).toBeHidden();

  const saved = await (await page.request.get("/api/plan", { headers: headers(oid) })).json();
  const mobility = saved.plans.find((item: { kind: string }) => item.kind === "mobility");
  expect(mobility.log).toBe("sets");
  // 20 minutes: 20 holds of 45 s, one set each.
  expect(mobility.workouts.map((item: { exercises: unknown[] }) => item.exercises.length)).toEqual([20, 20]);
  await expect(page.locator('[data-up-next] [data-up-next-plan="Mobility"]')).toContainText("Mobility · Week 1");
});

test("Edit plan has each workout on the day Train has it, once a missed day has moved them", async ({ page }) => {
  const oid = await setup(page);
  const when = await now(page);
  const days = [0, 2, 5];
  const names = ["Easy run", "Intervals", "Long run"];
  const made = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { kind: "cardio", name: "Running", log: "session", weekdays: days, timeZone: when.zone, add: true, workouts: names.map((name) => ({ id: null, name, minutes: 40 })), firstDay: 0 },
  });
  expect(made.status(), await made.text()).toBe(201);
  const { id: planId, workouts } = await made.json() as { id: string; workouts: { id: string; name: string }[] };
  // As many done before today as leave each workout one training day behind the plan's order, as a missed day does.
  const at = Math.max(0, days.findIndex((day) => day >= when.weekday));
  const count = (at + 1) % days.length;
  for (let place = 0; place < count; place++) {
    const date = new Date(`${when.today}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() - count + place);
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid),
      data: { date: date.toISOString().slice(0, 10), timeZone: when.zone, name: workouts[place].name, status: "done", planWorkoutId: workouts[place].id, sequencePosition: place },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
  const saved = async () => {
    const { plans } = await (await page.request.get("/api/plan", { headers: headers(oid) })).json() as { plans: { id: string; workouts: { id: string }[]; weekdays: number[] }[] };
    const plan = plans.find((item) => item.id === planId)!;
    const { firstDay } = await (await page.request.get(`/api/plans/${planId}/history`, { headers: headers(oid) })).json() as { firstDay: number };
    return { workouts: plan.workouts.map((item) => item.id), weekdays: plan.weekdays, firstDay };
  };

  await page.goto("/train");
  const next = names[(at + 1) % days.length];
  await expect(page.locator('[data-up-next] [data-up-next-plan="Running"]')).toContainText(next);
  const edit = page.getByRole("dialog", { name: "Edit plan" });
  const openEdit = async () => {
    await page.locator('[data-plan-card] [data-plan-open="Running"]').click();
    await page.locator("[data-plan-edit]").click();
    await settled(edit);
  };
  await openEdit();
  await expect.poll(() => listed(edit)).toEqual(["Mon Intervals", "Wed Long run", "Sat Easy run"]);
  await expect(edit.locator("[data-scratch-workout]").filter({ hasText: "Next" })).toHaveCount(1);
  await expect(edit.locator("[data-scratch-workout]").filter({ hasText: "Next" }).locator("[data-scratch-workout-name]")).toHaveValue(next);

  // Saved as it is, nothing changes: Use again still has Easy run on Monday.
  await edit.locator("[data-scratch-save]").click();
  await expect(page.getByText("Plan saved", { exact: true })).toBeVisible();
  expect(await saved()).toEqual({ workouts: workouts.map((item) => item.id), weekdays: days, firstDay: 0 });

  // A day off takes the workout Train has on it, one on adds one there, and the others keep their days.
  await page.goto("/train");
  await openEdit();
  const wednesday = edit.locator("[data-scratch-days]").getByRole("button", { name: "Wednesday" });
  await wednesday.click();
  await expect.poll(() => listed(edit)).toEqual(["Mon Intervals", "Sat Easy run"]);
  await wednesday.click();
  await expect.poll(() => listed(edit)).toEqual(["Mon Intervals", "Wed Run", "Sat Easy run"]);
  await wednesday.click();
  await edit.locator("[data-scratch-save]").click();
  await expect(page.getByText("Plan saved", { exact: true })).toBeVisible();
  expect(await saved()).toEqual({ workouts: [workouts[0].id, workouts[1].id], weekdays: [0, 5], firstDay: 5 });
  await page.goto("/train");
  await openEdit();
  await expect.poll(() => listed(edit)).toEqual(["Mon Intervals", "Sat Easy run"]);
});

for (const saves of [1, 2]) test(`a day moved in ${saves === 1 ? "one save" : "two saves"} of Edit plan leaves the other workouts on theirs, when the workout done last goes with it`, async ({ page }) => {
  const oid = await setup(page);
  const when = await now(page);
  const WEEK = "Mon Tue Wed Thu Fri Sat Sun".split(" ");
  // The days from today on: tomorrow, two days later, and yesterday's weekday, whose workout was done yesterday.
  const on = (days: number) => (when.weekday + days) % 7;
  const comes = ["Easy run", "Intervals", "Long run"].map((name, at) => ({ name, day: on([1, 3, 6][at]) }));
  const made = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: {
      kind: "cardio", name: "Running", log: "session", weekdays: comes.map((item) => item.day), timeZone: when.zone, add: true,
      workouts: comes.map(({ name }) => ({ id: null, name, minutes: 40 })),
    },
  });
  expect(made.status(), await made.text()).toBe(201);
  const { workouts } = await made.json() as { workouts: { id: string; name: string }[] };
  for (const [place, ago] of [6, 4, 1].entries()) {
    const date = new Date(`${when.today}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() - ago);
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid),
      data: { date: date.toISOString().slice(0, 10), timeZone: when.zone, name: workouts[place].name, status: "done", planWorkoutId: workouts[place].id, sequencePosition: place },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
  const list = (items: { name: string; day: number }[]) => [...items].sort((a, b) => a.day - b.day).map((item) => `${WEEK[item.day]} ${item.name}`);

  await page.goto("/train");
  const edit = page.getByRole("dialog", { name: "Edit plan" });
  const openEdit = async () => {
    await page.locator('[data-plan-card] [data-plan-open="Running"]').click();
    await page.locator("[data-plan-edit]").click();
    await settled(edit);
  };
  await openEdit();
  await expect.poll(() => listed(edit)).toEqual(list(comes));

  // Yesterday's day goes to today: a new workout comes today and the others stay.
  const day = (weekday: number) => edit.locator("[data-scratch-days] button").nth(weekday);
  const save = async () => {
    await edit.locator("[data-scratch-save]").click();
    await expect(page.getByText("Plan saved", { exact: true })).toBeVisible();
  };
  if (saves === 1) {
    await day(on(0)).click();
    await day(on(6)).click();
  } else {
    await day(on(6)).click();
    await expect.poll(() => listed(edit)).toEqual(list(comes.slice(0, 2)));
    await save();
    await page.goto("/train");
    await openEdit();
    await day(on(0)).click();
  }
  const moved = list([{ name: "Run", day: on(0) }, ...comes.slice(0, 2)]);
  await expect.poll(() => listed(edit)).toEqual(moved);
  await save();

  // Train has the same: the new one is next, today.
  await page.goto("/train");
  await expect(page.locator('[data-up-next] [data-up-next-plan="Running"]')).toContainText("Run");
  await openEdit();
  await expect.poll(() => listed(edit)).toEqual(moved);
  await expect(edit.locator("[data-scratch-workout]").filter({ hasText: "Next" })).toHaveAttribute("data-scratch-workout", WEEK[on(0)]);
});

test("a plan that dropped a workout in an earlier save ends with no error", async ({ page }) => {
  const oid = await setup(page);
  const when = await now(page);
  const made = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: {
      kind: "cardio", name: "Running", log: "session", weekdays: [0, 2, 4], timeZone: when.zone, add: true,
      workouts: ["Easy run", "Intervals", "Long run"].map((name) => ({ id: null, name, minutes: 40 })),
    },
  });
  expect(made.status(), await made.text()).toBe(201);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });

  await page.goto("/train");
  const edit = page.getByRole("dialog", { name: "Edit plan" });
  const openEdit = async () => {
    await page.locator('[data-plan-card] [data-plan-open="Running"]').click();
    await page.locator("[data-plan-edit]").click();
    await settled(edit);
  };
  await openEdit();
  const its = (await listed(edit)).findIndex((row) => row.endsWith(" Easy run"));
  await edit.locator('[data-scratch-days] [aria-pressed="true"]').nth(its).click();
  await edit.locator("[data-scratch-save]").click();
  await expect(page.getByText("Plan saved", { exact: true })).toBeVisible();

  await page.goto("/train");
  await openEdit();
  await edit.getByRole("button", { name: "End plan" }).click();
  await edit.getByRole("alertdialog").getByRole("button", { name: "End plan" }).click();
  await expect(page.getByText("Plan ended · it's under Past plans")).toBeVisible();
  await expect(edit).toBeHidden();
  expect(errors).toEqual([]);
});

test("a workout under way when Edit plan drops it still takes its turn: the first one is next", async ({ page }) => {
  const oid = await setup(page);
  const when = await now(page);
  const made = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: {
      kind: "mobility", name: "Stretch", log: "sets", weekdays: [0, 1, 2, 3], timeZone: when.zone, add: true,
      workouts: ["Hips", "Back", "Shoulders", "Ankles"].map((name) => ({ id: null, name, minutes: 20 })),
    },
  });
  expect(made.status(), await made.text()).toBe(201);
  const { workouts } = await made.json() as { workouts: { id: string; name: string }[] };
  for (const place of [0, 1, 2]) {
    const date = new Date(`${when.today}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() - 3 + place);
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid),
      data: { date: date.toISOString().slice(0, 10), timeZone: when.zone, name: workouts[place].name, status: "done", planWorkoutId: workouts[place].id, sequencePosition: place, sets: [{ exerciseId: "childs-pose", block: 0, seconds: 45 }] },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
  await page.goto("/train");
  const next = page.locator('[data-up-next] [data-up-next-plan="Stretch"]');
  await next.getByRole("button", { name: "Start Ankles" }).click();
  const workout = page.getByRole("dialog", { name: "Ankles" });
  await settled(workout);
  await workout.getByRole("button", { name: "Set 1 done" }).first().click();
  await workout.getByRole("button", { name: "Hide the workout" }).click();
  await expect(next.locator("[data-up-next-running]")).toBeVisible();

  // Its day comes off the plan while it's going.
  await page.locator('[data-plan-card] [data-plan-open="Stretch"]').click();
  await page.locator("[data-plan-edit]").click();
  const edit = page.getByRole("dialog", { name: "Edit plan" });
  await settled(edit);
  const its = (await listed(edit)).findIndex((row) => row.endsWith(" Ankles"));
  await edit.locator('[data-scratch-days] [aria-pressed="true"]').nth(its).click();
  expect((await listed(edit)).join()).not.toContain("Ankles");
  await edit.locator("[data-scratch-save]").click();
  await expect(page.getByText("Plan saved", { exact: true })).toBeVisible();

  await page.goto("/train");
  await expect(next).toContainText("End the workout in progress to start this one.");
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  await workout.getByRole("button", { name: /^End now/ }).click();
  await workout.getByRole("alertdialog").getByRole("button", { name: "End workout" }).click();
  const done = page.getByRole("dialog", { name: "Workout done" });
  await expect(done).toContainText("Next: Hips");
  await done.getByRole("button", { name: "Done", exact: true }).click();
  await expect(next.getByRole("button", { name: "Start Hips" })).toBeVisible();
});
