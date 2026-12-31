import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Frame, type Page } from "./base";
import { ask, below, cardOf, chat, FAILED, heard, heights, moved, wide, type Answers, type ToolResult } from "./chat";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const TALKED = { days: ["Monday", "Tuesday", "Thursday", "Friday"], goEasyOn: ["shoulders"], minutes: 60, goal: "muscle", experience: "some", equipment: ["full gym"], growFirst: ["back"] };

/** Somebody with a plan of their own, and an AI that may prepare another. */
async function setup(page: Page) {
  const headers = { "X-Test-Oid": `e2e-ai-plan-card-${Date.now()}-${test.info().project.name}`, "X-Test-Name": "Test User", "Content-Type": "application/json" };
  await page.goto("/");
  const { zone, today } = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    return { zone, today: new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()) };
  });
  const send = async (method: "post" | "put", url: string, data: object) => {
    const answer = await page.request[method](url, { headers, data });
    expect(answer.ok(), `${url}: ${answer.status()} ${await answer.text()}`).toBeTruthy();
    return answer.json().catch(() => null);
  };
  await send("put", `/api/weigh-ins/${today}`, { kg: 81, timeZone: zone });
  await send("put", "/api/profile", {
    sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose", rateKgPerWeek: 0.5, goalWeightKg: 78,
    proteinSetting: "normal", proteinGramsPerKg: 2, fatSetting: "normal", fatPercent: 25, timeZone: zone,
  });
  /** A plan made in the app. */
  const make = (weekdays: number[]) => send("put", "/api/plan", {
    goal: "muscle", weekdays, minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], priorities: [], warmUp: true, coolDown: true, timeZone: zone,
  });
  await make([0, 2, 4]);
  const { connection, key } = await send("post", "/api/ai/connections", {});
  await send("put", `/api/ai/connections/${connection.id}`, { rights: ["food", "training", "plans"] });
  const answers: Answers = (name, args) => ask<ToolResult>(page, key, "tools/call", { name, arguments: args });
  const plans = async () => {
    const { plans } = await (await page.request.get("/api/plan", { headers })).json() as { plans: { weekdays: number[]; workouts: { name: string; exercises: { exerciseId: string }[] }[] }[] };
    return plans;
  };
  const running = async () => (await plans()).map((plan) => plan.weekdays.join());
  return { card: await cardOf(page, key, "draft_plan"), draft: (change: object = {}) => answers("draft_plan", { ...TALKED, ...change }) as Promise<ToolResult>, answers, make, plans, running };
}

const tag = (card: Frame) => card.locator(".tag[role=status]");
const button = (card: Frame, name: string) => card.getByRole("button", { name, exact: true });
const flawless = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

test("a drafted plan is saved with a tap, and taken back with another", async ({ page }) => {
  const { card, draft, answers, running } = await setup(page);
  const shown = await chat(page, { card, results: [await draft()], answers });
  await expect(shown.getByRole("region", { name: "Gym Bro plan, draft: Upper / Lower" })).toBeVisible();
  await expect(shown.getByText("Mon, Tue, Thu, Fri · 6-week blocks")).toBeVisible();
  await expect(shown.getByRole("definition").first()).toHaveText("4 days a week · muscle · 60 min at most · some lifting experience · full gym · back first · easy on shoulders");
  await expect(tag(shown)).toHaveText("Draft");
  await expect(shown.getByRole("status").filter({ hasText: /It takes over from .+, which moves to Past plans with its history\./ })).toBeVisible();
  expect(await wide(shown)).toBe(0);
  await expect.poll(async () => (await page.locator("iframe").boundingBox())!.height).toBe(Math.ceil(await shown.evaluate(() => document.documentElement.getBoundingClientRect().height)));

  // One part is open at a time.
  const workout = shown.getByRole("button", { name: /^Upper A/ });
  await workout.click();
  await expect(shown.getByRole("list").filter({ hasText: "×" }).getByRole("listitem").filter({ hasText: /^.+\d × \d+/ }).first()).toBeVisible();
  await flawless(page);
  await shown.getByRole("button", { name: /^Sets a week/ }).click();
  await expect(workout).toHaveAttribute("aria-expanded", "false");
  await expect(shown.getByText("Now, and in week 1. After that, more for your back first.")).toBeVisible();
  await flawless(page);

  expect(await running()).toEqual(["0,2,4"]);
  await button(shown, "Save plan").click();
  await expect(tag(shown)).toHaveText("Saved");
  await expect(button(shown, "Undo")).toBeFocused();
  expect(await running()).toEqual(["0,1,3,4"]);
  await flawless(page);
  await button(shown, "Open in Gym Bro").click();
  await expect.poll(() => heard(page, "ui/open-link")).toHaveLength(1);
  expect((await heard(page, "ui/open-link"))[0].params.url).toMatch(/\/train$/);

  await button(shown, "Undo").click();
  await expect(tag(shown)).toHaveText("Draft");
  expect(await running()).toEqual(["0,2,4"]);
  await expect(button(shown, "Save plan")).toBeFocused();
  await expect.poll(() => heard(page, "ui/update-model-context")).toHaveLength(2);
  const told = (await heard(page, "ui/update-model-context")).map(({ params }) => (params.content as { text: string }[])[0].text);
  expect(told[0]).toMatch(/^The person tapped Save plan on the card\. The draft is saved as their plan\. It starts /);
  expect(told[1]).toBe("The person tapped Undo on the card. The draft isn't saved.");
});

test("a swap in a draft is on the card, and in the plan once it's saved", async ({ page }) => {
  const { card, draft, answers, plans } = await setup(page);
  const swapped = await draft({ swaps: [{ from: "Barbell Squat", to: "leg press" }] });
  const shown = await chat(page, { card, results: [swapped], answers });
  await expect(tag(shown)).toHaveText("Draft");
  await expect(shown.getByRole("definition").last()).toHaveText("Barbell Squat → Leg PressLeg Press instead of Barbell Squat");
  await shown.getByRole("button", { name: /^Lower A/ }).click();
  await expect(shown.getByRole("listitem").filter({ hasText: /^Leg Press instead of Barbell Squat ?\d × \d+/ })).toBeVisible();
  expect(await wide(shown)).toBe(0);
  await flawless(page);

  await button(shown, "Save plan").click();
  await expect(tag(shown)).toHaveText("Saved");
  const exercises = (await plans()).flatMap((plan) => plan.workouts).flatMap((workout) => workout.exercises).map((item) => item.exerciseId);
  expect(exercises).toContain("leg-press");
  expect(exercises).not.toContain("barbell-squat");
});

test("a newer draft leaves the older card behind, and a saved plan stays saved when the chat is opened again", async ({ page }) => {
  const { card, draft, answers, running } = await setup(page);
  const first = await draft();
  const older = await chat(page, { card, results: [first], answers, together: true, theme: "light" });
  await expect(tag(older)).toHaveText("Draft");
  const second = await draft({ minutes: 45 });
  const newer = await below(page, { card, results: [structuredClone(second)] });
  await expect(tag(older)).toHaveText("Older draft");
  await expect(older.getByText("There's a newer draft, so this one can't be saved.")).toBeVisible();
  await expect(button(older, "Save plan")).toHaveAttribute("aria-disabled", "true");
  await button(older, "Save plan").click({ force: true });
  await flawless(page);
  await expect(tag(newer)).toHaveText("Draft");
  expect(await running()).toEqual(["0,2,4"]);
  await button(newer, "Save plan").click();
  await expect(tag(newer)).toHaveText("Saved");

  const again = await chat(page, { card, results: [second], answers, theme: "light" });
  await expect(tag(again)).toHaveText("Saved");
  await expect(button(again, "Undo")).toBeVisible();
  await flawless(page);
});

test("taking the plan back from an older card puts the newer one out of date", async ({ page }) => {
  const { card, draft, answers, running } = await setup(page);
  const older = await chat(page, { card, results: [await draft()], answers, together: true });
  await button(older, "Save plan").click();
  await expect(tag(older)).toHaveText("Saved");
  const newer = await below(page, { card, results: [await draft({ minutes: 45 })] });
  await expect(tag(newer)).toHaveText("Draft");
  await button(older, "Undo").click();
  await expect(tag(older)).toHaveText("Older draft");
  await expect(tag(newer)).toHaveText("Out of date");
  expect(await running()).toEqual(["0,2,4"]);
});

test("a browser that keeps the cards apart still shows the draft", async ({ page }) => {
  const { card, draft, answers } = await setup(page);
  const apart = card.replace("<head>", "<head><script>BroadcastChannel = class { constructor() { throw new DOMException('Not here', 'SecurityError'); } };</script>");
  const shown = await chat(page, { card: apart, results: [await draft()], answers });
  await button(shown, "Save plan").click();
  await expect(tag(shown)).toHaveText("Saved");
});

test("a draft the plan has moved on from can be asked for again", async ({ page }) => {
  const { card, draft, answers, make } = await setup(page);
  const result = await draft();
  for (const mute of [false, true]) {
    const shown = await chat(page, { card, results: [structuredClone(result)], answers, mute });
    if (!mute) {
      await expect(tag(shown)).toHaveText("Draft");
      await make([1, 3]);
      await button(shown, "Save plan").click();
    }
    await expect(tag(shown)).toHaveText("Out of date");
    await expect(shown.getByText("Your plan, Your training or Gym Bro itself changed after this draft was made, so it can't be saved.")).toBeVisible();
    await flawless(page);
    await button(shown, "Ask for a new draft").click();
    await expect(shown.getByText(mute ? "The chat didn't take that. Ask there for a new draft." : "Asked. Go on in the chat.")).toBeVisible();
    expect((await heard(page, "ui/message"))[0].params).toEqual({ role: "user", content: [{ type: "text", text: "Draft that plan again with the same answers: Monday, Tuesday, Thursday and Friday; muscle; 60 min at most; some lifting experience; full gym; back first; easy on shoulders." }] });
  }
});

test("a chat that passes no taps on shows the draft and where to save it", async ({ page }) => {
  const { card, draft } = await setup(page);
  const result = await draft();
  const shown = await chat(page, { card, results: [structuredClone(result)], can: { openLinks: {} } });
  await expect(shown.getByText("Save it in Gym Bro: Train, Add a plan, with these answers.")).toBeVisible();
  await expect(button(shown, "Save plan")).toHaveCount(0);
  await expect(button(shown, "Open in Gym Bro")).toBeVisible();
  const none = await chat(page, { card, results: [FAILED] });
  await expect(none.getByRole("status")).toHaveText("No draft this timeGo on in the chat to get one.");
  await flawless(page);
});

test("no tap moves the card, whatever comes of it", async ({ page }) => {
  test.slow();
  const { card, draft, answers } = await setup(page);
  const result = await draft();
  const { draft: id } = result.structuredContent as { draft: string };
  const real = async (tool: string) => (await answers(tool, { draft: id }))!;
  const [isDraft, isSaved] = [await real("check_plan"), await real("save_plan")];
  const like = (state: string, says: string[]): ToolResult => ({ content: [], structuredContent: { state, says, canUndo: false } });
  await page.clock.install();
  /** The card once `tap` was answered, or with no answer yet. */
  const after = async (tap: string | null, answer: ToolResult | null, check: ToolResult = isDraft) => {
    const shown = await chat(page, { card, results: [structuredClone(result)], answers: async (tool) => structuredClone(tool === "check_plan" ? check : answer) });
    await expect(tag(shown)).toHaveText({ draft: "Draft", saved: "Saved", older: "Older draft", changed: "Out of date" }[(check.structuredContent as { state: string }).state]!);
    if (tap) await button(shown, tap).click();
    return shown;
  };
  const before = await heights(await after(null, null));
  const same = async (what: string, shown: Frame, words: string) => {
    await expect(shown.getByText(words).filter({ visible: true })).toBeVisible();
    expect.soft(moved(await heights(shown), before), what).toEqual([]);
  };
  await same("saving", await after("Save plan", null), "Saving…");
  await same("saved", await after("Save plan", isSaved), "Undo");
  await same("undoing", await after("Undo", null, isSaved), "Undoing…");
  await same("refused", await after("Save plan", FAILED), "That didn't save, and nothing changed.");
  const silent = await after("Save plan", null);
  await page.clock.fastForward("00:30");
  await same("no answer", silent, "Gym Bro didn't answer, so it may not be saved.");
  await same("not taken back", await after("Undo", FAILED, isSaved), "That didn't work, and the plan is still saved.");
  await same("saved and trained", await after(null, null, like("saved", ["It's saved, and it's running in Gym Bro."])), "It's saved, and it's running in Gym Bro.");
  await same("older", await after(null, null, like("older", ["There's a newer draft, so this one can't be saved."])), "There's a newer draft, so this one can't be saved.");
  const changed = await after(null, null, like("changed", ["Your plan, Your training or Gym Bro itself changed after this draft was made, so it can't be saved."]));
  await same("changed", changed, "Your plan, Your training or Gym Bro itself changed");
  await button(changed, "Ask for a new draft").click();
  await same("asked", changed, "Asked. Go on in the chat.");
});
