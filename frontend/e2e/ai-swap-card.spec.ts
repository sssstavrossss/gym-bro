import { expect, test, type Frame, type Page } from "./base";
import { below, cardOf, chat, FAILED, heard, heights, moved, spills, wide, type ToolResult } from "./chat";
import { button, flawless, tag, talking } from "./talking";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const SQUAT = { from: "Barbell Squat", to: "leg press" };
const LUNGES = { from: "Dumbbell Lunges", to: "barbell lunge", workout: "Lower B" };

/** Somebody who trains by an Upper / Lower plan, and an AI that may prepare a swap in it. */
async function setup(page: Page) {
  const { key, answers, make, plans, rename } = await talking(page, "ai-swap-card");
  await make([0, 1, 3, 4]);
  const has = async (workout: string) => (await plans())[0].workouts.find((one) => one.name === workout)!.exercises.map((item) => item.exerciseId);
  const swap = (swaps: object[], change: object = {}) => answers("prepare_swap", { swaps, ...change }) as Promise<ToolResult>;
  return { key, card: await cardOf(page, key, "prepare_swap"), swap, answers, make, has, rename };
}

test("a swap in the plan is saved with a tap, and taken back with another", async ({ page }) => {
  const { card, swap, answers, has } = await setup(page);
  const before = await has("Lower A");
  const shown = await chat(page, { card, results: [await swap([SQUAT])], answers });
  await expect(shown.getByRole("region", { name: "Gym Bro change, not saved: Swap in your plan" })).toBeVisible();
  await expect(shown.getByText("Upper / Lower")).toBeVisible();
  await expect(shown.getByRole("listitem")).toHaveText(/^Lower A, from (Mon|Tue|Thu|Fri) \d+ [A-Z][a-z]{2}\s?Leg Press instead of Barbell Squat ?\d × \d+–\d+$/);
  await expect(shown.getByRole("status").filter({ hasText: "Same sets, reps and rest. What you've logged stays." })).toBeVisible();
  expect(await wide(shown)).toBe(0);
  await flawless(page);

  expect(await has("Lower A")).toEqual(before);
  await button(shown, "Save change").click();
  await expect(tag(shown)).toHaveText("Saved");
  await expect(shown.getByRole("status").filter({ hasText: "In your plan. You can undo it until you do Lower A." })).toBeVisible();
  await expect(button(shown, "Undo")).toBeFocused();
  expect(await has("Lower A")).toEqual(before.map((id) => (id === "barbell-squat" ? "leg-press" : id)));
  await flawless(page);
  await button(shown, "Open in Gym Bro").click();
  await expect.poll(() => heard(page, "ui/open-link")).toHaveLength(1);
  expect((await heard(page, "ui/open-link"))[0].params.url).toMatch(/\/train$/);

  await button(shown, "Undo").click();
  await expect(tag(shown)).toHaveText("Not saved");
  expect(await has("Lower A")).toEqual(before);
  await expect(button(shown, "Save change")).toBeFocused();
  await expect.poll(() => heard(page, "ui/update-model-context")).toHaveLength(2);
  expect((await heard(page, "ui/update-model-context")).map(({ params }) => (params.content as { text: string }[])[0].text)).toEqual([
    "The person tapped Save change on the card. The change is saved. In your plan. You can undo it until you do Lower A.",
    "The person tapped Undo on the card. The change isn't saved.",
  ]);
});

test("asking for one more swap makes a card with both, and the older one steps back", async ({ page }) => {
  const { card, swap, answers, has } = await setup(page);
  const older = await chat(page, { card, results: [await swap([SQUAT])], answers, together: true, theme: "light" });
  await expect(tag(older)).toHaveText("Not saved");
  const newer = await below(page, { card, results: [await swap([SQUAT, LUNGES])] });
  await expect(tag(older)).toHaveText("Older");
  await expect(older.getByText("There's a newer change, so this one can't be saved.")).toBeVisible();
  await expect(button(older, "Save change")).toHaveAttribute("aria-disabled", "true");
  await expect(newer.getByRole("heading", { name: "Swaps in your plan" })).toBeVisible();
  await expect(newer.getByRole("listitem")).toHaveCount(2);
  await flawless(page);
  await button(newer, "Save change").click();
  await expect(tag(newer)).toHaveText("Saved");
  expect(await has("Lower A")).toContain("leg-press");
  expect(await has("Lower B")).not.toContain("dumbbell-lunges");
});

test("a new plan puts a swap in the old one out of date, and it can be asked for again", async ({ page }) => {
  const { key, card, swap, answers } = await setup(page);
  const shown = await chat(page, { card, results: [await swap([SQUAT, LUNGES])], answers, together: true });
  await expect(tag(shown)).toHaveText("Not saved");
  const drafted = await answers("draft_plan", { days: ["Monday", "Thursday"], goEasyOn: [], minutes: 45, goal: "strength", experience: "some", equipment: ["full gym"] });
  const plan = await below(page, { card: await cardOf(page, key, "draft_plan"), results: [drafted] });
  await button(plan, "Save plan").click();
  await expect(tag(plan)).toHaveText("Saved");
  await expect(tag(shown)).toHaveText("Out of date");
  await expect(shown.getByText("Your plan changed in Gym Bro after this, so it can't be saved.")).toBeVisible();
  await flawless(page);
  await button(shown, "Ask again").click();
  await expect(shown.getByText("Asked. Go on in the chat.")).toBeVisible();
  expect((await heard(page, "ui/message"))[0].params).toEqual({ role: "user", content: [{ type: "text", text: "Prepare those swaps again: Leg Press instead of Barbell Squat, in Lower A; Barbell Lunge instead of Dumbbell Lunges, in Lower B." }] });

  await button(plan, "Undo").click();
  await expect(tag(shown)).toHaveText("Not saved");
  await expect(button(shown, "Save change")).toBeEnabled();
});

test("a chat that passes no taps on shows the swap and where to make it", async ({ page }) => {
  const { card, swap } = await setup(page);
  const shown = await chat(page, { card, results: [await swap([SQUAT], { goEasyOn: ["knees"] })], can: { openLinks: {} } });
  await expect(shown.getByText(/Leg Press .+ your knees/)).toBeVisible();
  await expect(shown.getByText("Swap it in Gym Bro: in Train, open the workout from the plan and tap Swap.")).toBeVisible();
  await expect(button(shown, "Save change")).toHaveCount(0);
  await expect(button(shown, "Open in Gym Bro")).toBeVisible();
  const none = await chat(page, { card, results: [FAILED] });
  await expect(none.getByRole("status")).toHaveText("No swap this timeGo on in the chat to get one.");
  await flawless(page);
});

test("no tap moves the card, whatever comes of it", async ({ page }) => {
  test.slow();
  const { card, swap, answers, rename } = await setup(page);
  // As long as a name can be.
  const [upper, lower] = ["Chest and back with heavy work", "Glutes and hamstrings and more"];
  await rename("Upper A", upper);
  await rename("Lower A", "Quads and calves on heavy days");
  await rename("Lower B", lower);
  const result = await swap([SQUAT, { ...LUNGES, workout: lower }, { from: "Incline Dumbbell Press", to: "Dips - Chest Version", workout: upper }]);
  const { change } = result.structuredContent as { change: string };
  const real = async (tool: string) => (await answers(tool, { change }))!;
  const [isDraft, isSaved] = [await real("check_swap"), await real("save_swap")];
  const like = (state: string, says: string): ToolResult => ({ content: [], structuredContent: { state, says: [says], canUndo: false } });
  await page.clock.install();
  /** The card once `tap` was answered, or with no answer yet. */
  const after = async (tap: string | null, answer: ToolResult | null, check: ToolResult = isDraft) => {
    const shown = await chat(page, { card, results: [structuredClone(result)], answers: async (tool) => structuredClone(tool === "check_swap" ? check : answer) });
    await expect(tag(shown)).toHaveText({ draft: "Not saved", saved: "Saved", older: "Older", changed: "Out of date" }[(check.structuredContent as { state: string }).state]!);
    if (tap) await button(shown, tap).click();
    return shown;
  };
  const before = await heights(await after(null, null));
  const same = async (what: string, shown: Frame, words: string) => {
    await expect(shown.getByText(words).filter({ visible: true })).toBeVisible();
    expect.soft(moved(await heights(shown), before), what).toEqual([]);
    expect.soft(await spills(shown), what).toEqual([]);
  };
  await same("saving", await after("Save change", null), "Saving…");
  await same("saved", await after("Save change", isSaved), "In your plan. You can undo it until you do one of these workouts.");
  await same("undoing", await after("Undo", null, isSaved), "Undoing…");
  await same("refused", await after("Save change", FAILED), "That didn't save, and nothing changed.");
  const silent = await after("Save change", null);
  await page.clock.fastForward("00:30");
  await same("no answer", silent, "Gym Bro didn't answer, so it may not be saved.");
  await same("not taken back", await after("Undo", FAILED, isSaved), "That didn't work, and the change is still saved.");
  await same("done since", await after("Undo", like("saved", "It's in your plan. You've done one of these workouts since, so Undo is gone."), isSaved), "so Undo is gone.");
  await same("taken back for good", await after("Undo", like("changed", "It's taken back. Something it was made from has changed, so it can't be saved again."), isSaved), "It's taken back.");
  await same("older", await after(null, null, like("older", "There's a newer change, so this one can't be saved.")), "There's a newer change");
  const changed = await after(null, null, like("changed", "Your plan changed in Gym Bro after this, so it can't be saved."));
  await same("changed", changed, "Your plan changed in Gym Bro after this");
  await button(changed, "Ask again").click();
  await same("asked", changed, "Asked. Go on in the chat.");
});
