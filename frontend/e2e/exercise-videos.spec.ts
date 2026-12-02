import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// The how-to card's videos (README → Exercise library → How-to videos). The test server answers with its own three
// videos for every exercise; thumbnails and the player are stopped at the network, so nothing reaches YouTube.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

// No service worker, so page.route sees the app's own API calls in WebKit too.
test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

// The exercise photos come from free-exercise-db's host, which CI can't count on: a photo that fails to load is hidden
// (ExerciseSheet's @error), and the test failed with it. Serve a 1×1 photo instead.
const tinyWebp = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");
test.beforeEach(async ({ page }) => {
  await page.route("**/*.webp", (route) => route.fulfill({ contentType: "image/webp", body: tinyWebp }));
});

async function setup(page: Page) {
  const oid = `e2e-exercise-videos-${Date.now()}-${test.info().project.name}`;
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
}

async function openSquat(page: Page) {
  await page.route(/^https:\/\/(i\.ytimg\.com|www\.youtube-nocookie\.com)\//, (route) => route.abort());
  await page.goto("/");
  await setup(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Exercises", exact: true }).click();
  const library = page.getByRole("dialog", { name: "Exercises" });
  await library.getByLabel("Search exercises").fill("barbell squat");
  const rows = library.locator("[data-exercise]:visible");
  await expect(rows.first()).toHaveAttribute("data-exercise", "barbell-squat");
  await rows.first().click();
  return page.getByRole("dialog", { name: "Barbell Squat" });
}

test("An exercise's videos sit under its muscles: sorts, a swipe each, play on tap, and its page on YouTube", async ({ page }) => {
  const squat = await openSquat(page);
  const videos = squat.getByLabel("Videos", { exact: true });
  const caption = squat.locator("[data-video-caption]");
  await expect(caption).toContainText("How to Barbell Squat");
  await expect(caption).toContainText("Form Channel · 1.2M views · 31K likes");
  await expect(squat.locator('[data-video="testvideo01"]')).toContainText("4:05");

  // Key points first, then the muscles; the videos under them and over the folded steps, so the thumb reaches them.
  const top = async (selector: string) => (await squat.locator(selector).first().boundingBox())!.y;
  await expect(squat.getByRole("heading", { name: "Key points" })).toBeVisible();
  expect(await squat.locator("[data-exercise-points] li").count()).toBeGreaterThanOrEqual(3);
  // The card slides up as it opens: measure once it has stopped.
  await expect(page.locator(".sheet-root.sheet-enter-active")).toHaveCount(0);
  await expect.poll(async () => {
    const ys = [await top("[data-exercise-points]"), await top("[data-exercise-muscles]"), await top("[data-exercise-videos]"), await top("[data-exercise-fold]")];
    return ys.every((y, at) => at === 0 || ys[at - 1] < y);
  }).toBe(true);
  await expect(squat.locator("[data-exercise-steps]")).toHaveCount(0);

  // The sorts sit centred over the videos.
  const sorts = squat.getByRole("group", { name: "Sort videos" });
  const row = (await sorts.boundingBox())!;
  const first = (await sorts.getByRole("button").first().boundingBox())!;
  const last = (await sorts.getByRole("button").last().boundingBox())!;
  expect(Math.abs(first.x - row.x - (row.x + row.width - last.x - last.width))).toBeLessThan(4);

  // Short: the shortest first, and the caption follows. The caption keeps its height, so nothing under it moves.
  const height = (await caption.boundingBox())!.height;
  await sorts.getByRole("button", { name: "Short" }).click();
  await expect(sorts.getByRole("button", { name: "Short" })).toHaveAttribute("aria-pressed", "true");
  await expect(caption).toContainText("Barbell Squat: 3 mistakes");
  expect((await caption.boundingBox())!.height).toBe(height);
  // New: the year in place of the likes.
  await sorts.getByRole("button", { name: "New" }).click();
  await expect(caption).toContainText("Coach Two · 85K views · 2025");

  // The next one is a swipe (or an arrow key) away.
  await sorts.getByRole("button", { name: "Top" }).click();
  await videos.press("ArrowRight");
  await expect(caption).toContainText("Barbell Squat: 3 mistakes");
  expect((await caption.boundingBox())!.height).toBe(height);

  // A tap plays it here, in YouTube's no-cookie player; ↗ opens it on YouTube.
  await squat.getByRole("button", { name: /^Play Barbell Squat: 3 mistakes/ }).click();
  await expect(squat.locator('[data-video="testvideo02"] iframe')).toHaveAttribute("src", /^https:\/\/www\.youtube-nocookie\.com\/embed\/testvideo02\?autoplay=1/);
  const open = squat.getByRole("link", { name: "Open Barbell Squat: 3 mistakes on YouTube" });
  await expect(open).toHaveAttribute("href", "https://www.youtube.com/watch?v=testvideo02");
  await expect(open).toHaveAttribute("target", "_blank");
  await expect(squat.getByText("Steps: free-exercise-db, public domain · Videos: YouTube")).toBeVisible();
  await expect(squat.getByRole("link", { name: "More on YouTube" })).toHaveAttribute("href", /youtube\.com\/results\?search_query=Barbell%20Squat/);

  const results = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  const serious = results.violations.filter((item) => item.impact === "serious" || item.impact === "critical");
  expect(serious, JSON.stringify(serious.map((item) => item.id))).toEqual([]);

  // Closed, the player stops.
  await page.keyboard.press("Escape");
  await expect(squat).toHaveCount(0);
  await expect(page.locator("iframe[src*='youtube-nocookie']")).toHaveCount(0);
});

test("Without videos (no key, YouTube down or out of quota) the photos take their place and the search link stays", async ({ page }) => {
  await page.route("**/api/exercises/*/videos", (route) => route.fulfill({ json: { available: false, videos: [] } }));
  const squat = await openSquat(page);
  await expect(squat.getByRole("img", { name: "Start position" })).toBeVisible();
  await expect(squat.locator("[data-exercise-videos]")).toHaveCount(0);
  await expect(squat.getByText("Photos and steps: free-exercise-db, public domain")).toBeVisible();
  await expect(squat.getByRole("link", { name: "More on YouTube" })).toBeVisible();
  await squat.getByRole("button", { name: /Step by step/ }).click();
  await expect(squat.locator("[data-exercise-steps] li").first()).toBeVisible();
});
