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
