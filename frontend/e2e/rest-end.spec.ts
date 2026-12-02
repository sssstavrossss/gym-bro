import { expect, test, type Page } from "@playwright/test";
import { pick, setRow } from "./dial";
import { addToWorkout } from "./timeline";

// #243: a rest ends by itself at 0:00, with a sound and a buzz, wherever the app is. It stays where it was on the
// rail, still, its ✓ gone. Its node's ring fills over the whole rest, a second at a time; from half way the line to
// the next set fills too, and both are full at 0:00.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

async function setup(page: Page): Promise<void> {
  const oid = `e2e-rest-end-${Date.now()}-${test.info().project.name}`;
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
    // Every buzz, counted (iPhone's browser has none, so WebKit gets one too).
    const buzzes: unknown[] = [];
    (window as unknown as { buzzes: unknown[] }).buzzes = buzzes;
    Object.defineProperty(navigator, "vibrate", { configurable: true, value: (pattern: unknown) => (buzzes.push(pattern), true) });
  }, oid);
}

const buzzes = (page: Page) => page.evaluate(() => (window as unknown as { buzzes: unknown[] }).buzzes.length);

/** The rail's two rest marks: the node's ring (0–1) and how far the line below it has filled (0–1). */
async function fill(page: Page): Promise<{ ring: number; line: number }> {
  return page.evaluate(() => {
    const node = document.querySelector<HTMLElement>('[data-node="rest"]');
    const ring = Number(node?.style.getPropertyValue("--p") ?? NaN);
    const grey = document.querySelector<SVGPathElement>(".rail path.next + path.fill")?.previousElementSibling as SVGPathElement | null;
    const line = document.querySelector<SVGPathElement>(".rail path.fill");
    const span = grey?.getBBox().height ?? 0;
    return { ring, line: span ? Math.round(((line?.getBBox().height ?? 0) / span) * 100) / 100 : 0 };
  });
}

test("A rest fills its ring over the whole rest and its line over the second half, and ends by itself at 0:00 with a buzz, the workout open or not", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  await setup(page);
  await page.goto("/train");

  await page.getByRole("button", { name: "Empty workout" }).click();
  await addToWorkout(page, "add-exercise");
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  await adding.getByLabel("Search exercises").fill("barbell bench press");
  await adding.getByRole("button", { name: "Add Barbell Bench Press - Medium Grip" }).click();

  const workout = page.getByRole("dialog", { name: "Workout" });
  const id = "barbell-bench-press-medium-grip";
  await pick(page, workout.getByLabel("Set 1, kg"), 60);
  await pick(page, workout.getByLabel("Set 1, Reps"), 10);
  await workout.getByRole("button", { name: "Set 1 done" }).click();

  // A compound press rests 2:00, 120 parts. A quarter in, the ring is a quarter full and the line hasn't started.
  const rest = workout.locator("[data-rest]");
  await expect(rest).toHaveAttribute("data-rest", "running");
  await page.clock.runFor("00:30");
  await expect(rest.getByRole("timer")).toHaveText("1:30");
  await expect.poll(() => fill(page)).toEqual({ ring: 0.25, line: 0 });
  // Three quarters in: the ring is three quarters full and the line, filling since 1:00, is half way to the next set.
  await page.clock.runFor("01:00");
  await expect(rest.getByRole("timer")).toHaveText("0:30");
  await expect.poll(() => fill(page)).toEqual({ ring: 0.75, line: 0.5 });
  // Where the rest and the next set sit, from the set before them (reopening may scroll the sheet).
  const gaps = async () => {
    const top = (await setRow(workout, id, 0).boundingBox())?.y ?? NaN;
    return [Math.round(((await rest.boundingBox())?.y ?? NaN) - top), Math.round(((await setRow(workout, id, 1).boundingBox())?.y ?? NaN) - top)];
  };
  const before = await gaps();

  // Away on Today, it still ends on time, and buzzes.
  const tabs = page.getByRole("navigation", { name: "Main" });
  await workout.getByRole("button", { name: "Hide the workout" }).click();
  await tabs.getByText("Today", { exact: true }).click();
  await expect(page).toHaveURL(/\/today$/);
  expect(await buzzes(page)).toBe(0);
  await page.clock.runFor("00:31");
  await expect.poll(() => buzzes(page)).toBe(1);

  // Back on the workout it's over in place: 0:00, no ✓, nothing counting on, the line full down to the next set.
  await tabs.getByText("Train", { exact: true }).click();
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(rest).toHaveAttribute("data-rest", "over");
  await expect(rest.getByRole("timer")).toHaveText("0:00");
  await expect(rest.locator("[data-rest-skip]")).toHaveCount(0);
  await expect.poll(() => fill(page)).toEqual({ ring: 1, line: 1 });
  await page.clock.runFor("00:20");
  await expect(rest.getByRole("timer")).toHaveText("0:00");
  // Polled: the sheet may still be settling from Resume (its open animation scales it a little).
  await expect.poll(gaps).toEqual(before);
  expect(await buzzes(page)).toBe(1);

  // The next set ticked off starts the next rest; ✓ ends it early, quietly, and it stays put just the same.
  await workout.getByRole("button", { name: "Set 2 done" }).click();
  await expect(rest).toHaveAttribute("data-rest", "running");
  await rest.locator("[data-rest-skip]").click();
  await expect(rest).toHaveAttribute("data-rest", "over");
  await page.clock.runFor("02:10");
  expect(await buzzes(page)).toBe(1);
});

test("Settings → Training turns the buzz off, on this phone", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  await setup(page);
  await page.goto("/profile");
  await page.getByRole("button", { name: "Settings" }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  const sound = settings.locator('[data-rest-pref="sound"]');
  const buzz = settings.locator('[data-rest-pref="vibrate"]');
  await expect(sound).toHaveAttribute("aria-checked", "true");
  await expect(buzz).toHaveAttribute("aria-checked", "true");
  await buzz.click();
  await expect(buzz).toHaveAttribute("aria-checked", "false");
  await page.reload();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(buzz).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");

  await page.goto("/train");
  await page.getByRole("button", { name: "Empty workout" }).click();
  await addToWorkout(page, "add-exercise");
  const adding = page.getByRole("dialog", { name: "Add exercise" });
  await adding.getByLabel("Search exercises").fill("barbell bench press");
  await adding.getByRole("button", { name: "Add Barbell Bench Press - Medium Grip" }).click();
  const workout = page.getByRole("dialog", { name: "Workout" });
  await pick(page, workout.getByLabel("Set 1, kg"), 60);
  await pick(page, workout.getByLabel("Set 1, Reps"), 10);
  await workout.getByRole("button", { name: "Set 1 done" }).click();
  await page.clock.runFor("02:01");
  await expect(workout.locator("[data-rest]")).toHaveAttribute("data-rest", "over");
  expect(await buzzes(page)).toBe(0);
});
