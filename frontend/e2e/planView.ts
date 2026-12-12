import { expect, type Locator, type Page } from "@playwright/test";

/** The plan's own sheet (Workouts | History), opened from Train's Your plans card when it isn't open already. */
export async function openPlanView(page: Page): Promise<Locator> {
  const view = page.locator("[data-plan-view]");
  if (!(await view.isVisible())) await page.locator("[data-plan-card] [data-plan-open]").click();
  await expect(view).toBeVisible();
  return view;
}

/** Edit plan, from the plan's own sheet. */
export async function editPlan(page: Page): Promise<void> {
  await openPlanView(page);
  await page.locator("[data-plan-edit]").click();
}

export type PlanKindName = "Gym" | "Hybrid" | "Cardio" | "Mobility";

/**
 * Add a plan (Your plans → Add, or Make a plan → Make one): what it's for, then how. Gym and Hybrid open New plan,
 * built for you or from scratch (Your own); Cardio and Mobility open their own setup. Returns the sheet that opens.
 */
export async function addPlan(page: Page, trigger: Locator, kind: PlanKindName = "Gym", way: "build" | "own" = "build"): Promise<Locator> {
  await trigger.click();
  const add = page.getByRole("dialog", { name: "Add a plan" });
  await expect(add).toBeVisible();
  await add.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)));
  await add.getByRole("radiogroup", { name: "What's it for?" }).getByRole("radio", { name: kind }).click();
  await add.locator(`[data-plan-add-way="${kind === "Cardio" || kind === "Mobility" ? "own" : way}"]`).click();
  const sheet = kind === "Cardio" || kind === "Mobility"
    ? page.getByRole("dialog", { name: `New ${kind} plan` })
    : page.getByRole("dialog", { name: "New plan" });
  await expect(sheet).toBeVisible();
  await sheet.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)));
  return sheet;
}
