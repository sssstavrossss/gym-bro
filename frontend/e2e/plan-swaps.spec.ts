import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./base";
import { openPlanView } from "./planView";

// Plans that grow between blocks (docs/training.md → Plans that grow, Swaps): a block's review offers the next block
// one accessory swap a workout, opt in row by row, until the next block's first workout; and a muscle under its aim
// gets Apply, which makes it a priority for the next block.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

const tinyWebp = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");
test.beforeEach(async ({ page }) => {
  await page.route("**/*.webp", (route) => route.fulfill({ contentType: "image/webp", body: tinyWebp }));
  await page.route(/^https:\/\/(i\.ytimg\.com|www\.youtube-nocookie\.com)\//, (route) => route.abort());
});

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

type PlanWorkout = { id: string; name: string; exercises: { exerciseId: string; sets: number }[] };

async function setup(page: Page, name: string): Promise<{ oid: string; workouts: PlanWorkout[]; places: number }> {
  const oid = `e2e-${name}-${Date.now()}-${test.info().project.name}`;
  expect((await page.request.put(`/api/weigh-ins/${day(0)}`, { headers: headers(oid), data: { kg: 83.6, timeZone: "UTC" } })).ok()).toBeTruthy();
  const profile = await page.request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose",
      rateKgPerWeek: 0.5, goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: "UTC",
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  const made = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: [0, 1, 3, 4], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], timeZone: "UTC" },
  });
  expect(made.status(), await made.text()).toBe(201);
  const plan = (await made.json()) as { workouts: PlanWorkout[]; blockWeeks: number };
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  return { oid, workouts: plan.workouts, places: plan.blockWeeks * 4 };
}

/** Block 1 in the weeks before today, every workout done: each lift 2.5 kg heavier a week, `sets` sets of each. */
async function logBlock(page: Page, oid: string, workouts: PlanWorkout[], places: number, sets = 3) {
  const weeks = places / 4;
  for (let place = 0; place < places; place++) {
    const week = Math.floor(place / 4);
    const workout = workouts[place % workouts.length];
    const date = day(-7 * weeks - 3 + week * 7 + [0, 1, 3, 4][place % 4]);
    const done = workout.exercises.flatMap((exercise) => Array.from({ length: sets }, () => ({
      exerciseId: exercise.exerciseId, block: 0, type: "working", kg: 60 + week * 2.5, reps: 8, rir: 2, doneAt: new Date().toISOString(),
    })));
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid),
      data: { date, timeZone: "UTC", name: workout.name, status: "done", planWorkoutId: workout.id, sequencePosition: place, sets: done },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
}

async function planExercises(page: Page, oid: string): Promise<string[]> {
  const body = (await (await page.request.get("/api/plan", { headers: headers(oid) })).json()) as { plans: { workouts: PlanWorkout[] }[] };
  return body.plans[0].workouts.flatMap((workout) => workout.exercises.map((exercise) => exercise.exerciseId));
}

test("a block over: its review offers accessory swaps for the next block, row by row, with Undo", async ({ page }) => {
  await page.goto("/");
  const { oid, workouts, places } = await setup(page, "plan-swaps");
  await logBlock(page, oid, workouts, places);

  await page.goto("/train");
  await page.locator('[data-up-next] [data-review-due="1"]').click();
  const review = page.getByRole("dialog", { name: "Block 1 review" });
  const row = review.locator("[data-review-swaps]");
  await expect(row).toContainText("Swap 4 accessories for block 2?");
  await expect(row).toContainText("Main lifts stay. A new angle every block helps a muscle grow evenly.");
  const rowHeight = (await row.boundingBox())?.height;

  // The swaps: one accessory a workout, each with why; Keep on one leaves three.
  await row.click();
  const swaps = page.getByRole("dialog", { name: "Swaps for block 2" });
  await expect(swaps.locator("[data-swaps-title]")).toHaveText("Swaps for block 2");
  await expect(swaps).toContainText("Each workout keeps its main lifts.");
  await expect(swaps.locator("[data-swap]")).toHaveCount(4);
  const first = swaps.locator("[data-swap]").first();
  const shown = first.locator('.stack > [aria-hidden="false"]');
  await expect(shown).toContainText("→");
  await expect(first).toContainText(/same /);
  await expect(swaps).toContainText(/^.*Kept: .+, and the rest\./s);
  const from = (await first.getAttribute("data-swap"))!;
  const firstHeight = (await first.boundingBox())?.height;
  await first.getByRole("button", { name: /^Keep / }).click();
  await expect(first).toContainText("stays");
  await expect(shown).not.toContainText("→");
  // Keep and Swap take one place: the row keeps its height.
  expect((await first.boundingBox())?.height).toBeCloseTo(firstHeight!, 0);
  await expect(swaps.locator("[data-swaps-swap]")).toHaveText("Swap 3");

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const axe = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 140)).join(" ;; ")}`)).toEqual([]);

  // Swap 3: back on the review, the row says so, and the plan has them.
  await swaps.locator("[data-swaps-swap]").click();
  await expect(row).toContainText("3 accessories swapped for block 2");
  await expect(row).toContainText("Change it until block 2's first workout");
  expect((await row.boundingBox())?.height).toBeCloseTo(rowHeight!, 0);
  const toast = page.locator(".toast", { hasText: "3 swaps for block 2" });
  await expect(toast).toBeVisible();
  expect(await planExercises(page, oid)).toContain(from);
  expect(await planExercises(page, oid)).not.toEqual(workouts.flatMap((workout) => workout.exercises.map((exercise) => exercise.exerciseId)));

  // Undo: the review asks again, and the plan is as it was.
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(row).toContainText("Swap 4 accessories for block 2?");
  expect(await planExercises(page, oid)).toEqual(workouts.flatMap((workout) => workout.exercises.map((exercise) => exercise.exerciseId)));

  // ← comes back to the review; Keep all keeps every exercise.
  await row.click();
  await swaps.locator("[data-swaps-back]").click();
  await expect(review.locator("[data-review-swaps]")).toBeVisible();
  await row.click();
  await swaps.locator("[data-swaps-keep]").click();
  await expect(row).toContainText("Block 2 keeps every exercise");
});

test("a workout changed after its swap keeps it, and the review counts what's left", async ({ page }) => {
  await page.goto("/");
  const { oid, workouts, places } = await setup(page, "plan-swaps-edited");
  await logBlock(page, oid, workouts, places);
  const plans = async () => (await (await page.request.get("/api/plan", { headers: headers(oid) })).json()) as { plans: { id: string; workouts: PlanWorkout[] }[] };
  const block = `/api/plans/${(await plans()).plans[0].id}/blocks/1`;
  const offered = ((await (await page.request.get(`${block}/review`, { headers: headers(oid) })).json()) as { swaps: { items: { workoutId: string; from: string; to: string }[] } }).swaps.items;
  const swapped = await page.request.put(`${block}/swaps`, { headers: headers(oid), data: { swap: offered.slice(0, 1).map((item) => ({ workoutId: item.workoutId, exerciseId: item.from })) } });
  expect(swapped.ok(), await swapped.text()).toBeTruthy();

  const edit = async (change: (exercises: PlanWorkout["exercises"]) => unknown) => {
    const { exercises } = (await plans()).plans[0].workouts.find((workout) => workout.id === offered[0].workoutId)!;
    change(exercises);
    const saved = await page.request.put(`/api/plan/workouts/${offered[0].workoutId}`, { headers: headers(oid), data: { exercises } });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  };
  // A set more on the first exercise: the swap is still there to take back.
  await edit((exercises) => exercises[0].sets++);
  await page.goto("/train");
  await page.locator('[data-up-next] [data-review-due="1"]').click();
  const row = page.getByRole("dialog", { name: "Block 1 review" }).locator("[data-review-swaps]");
  await expect(row).toContainText("1 accessory swapped for block 2");
  const height = (await row.boundingBox())?.height;
  await row.click();
  const swaps = page.getByRole("dialog", { name: "Swaps for block 2" });
  await expect(swaps.locator("[data-swaps-swap]")).toHaveText("Swap 1");

  // The exercise picked again by hand: nothing is swapped any more. A review seen before opens from the plan's History.
  await edit((exercises) => (exercises.find((exercise) => exercise.exerciseId === offered[0].to)!.exerciseId = offered[0].from));
  await page.goto("/train");
  const view = await openPlanView(page);
  await view.getByRole("radio", { name: "History" }).click();
  await view.locator('[data-plan-review="1"]').click();
  await expect(row).toContainText("No swaps left for block 2");
  await expect(row).toContainText("Change it until block 2's first workout");
  expect((await row.boundingBox())?.height).toBeCloseTo(height!, 0);
});

test("a muscle under its aim: Apply grows it first next block, with Undo", async ({ page }) => {
  await page.goto("/");
  const { oid, workouts, places } = await setup(page, "plan-grow-apply");
  await logBlock(page, oid, workouts, places);

  await page.goto("/train");
  await page.locator('[data-up-next] [data-review-due="1"]').click();
  const review = page.getByRole("dialog", { name: "Block 1 review" });
  const tip = review.locator('[data-review-tip="underAim"]');
  const line = tip.locator("[data-review-tip-line]");
  await expect(line).toHaveText(/under the 10–14 aim\. Grow ([a-z -]+) first in block 2\?$/);
  const muscle = (await line.textContent())!.match(/Grow ([a-z -]+) first/)![1];
  await expect(tip.locator("[data-review-edit]")).toHaveCount(0);

  await tip.locator("[data-review-apply]").click();
  const toast = page.locator(".toast", { hasText: `Block 2 grows ${muscle}` });
  await expect(toast).toBeVisible();
  await expect(line).toHaveText(new RegExp(`^${muscle} grows? first in block 2\\.$`, "i"));
  await expect(tip.locator("[data-review-apply]")).toHaveCount(0);
  const priorities = async () => ((await (await page.request.get("/api/plan", { headers: headers(oid) })).json()) as { plans: { priorities: string[] }[] }).plans[0].priorities;
  expect(await priorities()).toEqual([`muscle:${muscle.replace(/ /g, "-")}`]);

  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(line).toHaveText(/Grow [a-z -]+ first in block 2\?$/);
  await expect.poll(priorities).toEqual([]);
});
