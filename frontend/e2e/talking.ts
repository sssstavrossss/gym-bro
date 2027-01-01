import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Frame, type Page } from "./base";
import { ask, type Answers, type ToolResult } from "./chat";

interface Plan { weekdays: number[]; workouts: { id: string; name: string; exercises: { exerciseId: string }[] }[] }

/** Somebody with their profile filled in, and an AI connected to it that may prepare plans, meals and weigh-ins. */
export async function talking(page: Page, named: string) {
  const oid = `e2e-${named}-${Date.now()}-${test.info().project.name}`;
  const headers = { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
  await page.goto("/");
  const { zone, today } = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    return { zone, today: new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()) };
  });
  const send = async (method: "get" | "post" | "put" | "delete", url: string, data?: object) => {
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
  const { connection, key } = await send("post", "/api/ai/connections", {});
  await send("put", `/api/ai/connections/${connection.id}`, { rights: ["food", "training", "plans", "meals"] });
  const answers: Answers = (name, args) => ask<ToolResult>(page, key, "tools/call", { name, arguments: args });
  const plans = async () => (await send("get", "/api/plan") as { plans: Plan[] }).plans;
  /** A workout of the first plan gets another name, as in the app. */
  const rename = async (from: string, name: string) => {
    const { id, exercises } = (await plans())[0].workouts.find((one) => one.name === from)!;
    await send("put", `/api/plan/workouts/${id}`, { name, exercises });
  };
  return { oid, key, answers, make, plans, rename, send, today, zone };
}

/** How a card that saves something says it stands. */
export const tag = (card: Frame) => card.locator(".tag[role=status]");
export const button = (card: Frame, name: string) => card.getByRole("button", { name, exact: true });
export const flawless = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
