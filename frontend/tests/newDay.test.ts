import { afterEach, beforeEach, expect, it, vi } from "vitest";
// Loaded before the page below is there: Vue takes one for a real one.
import "vue";

// The app left open while the day changes (state/newDay.ts; README, Home).
const asked = vi.hoisted(() => ({ today: 0, profile: 0, plan: 0 }));
vi.mock("../src/state/log", () => ({ loadToday: async () => { asked.today++; }, viewed: { today: "" } }));
vi.mock("../src/state/profile", () => ({ deviceTimeZone: () => "Europe/Athens", profile: { hasSaved: true }, retryLoad: async () => { asked.profile++; } }));
vi.mock("../src/state/plan", () => ({ loadPlan: async () => { asked.plan++; }, plan: { state: "ready" } }));

const newPage = () => Object.assign(new EventTarget(), { visibilityState: "visible" });
let page = newPage();

beforeEach(() => {
  page = newPage();
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", globalThis);
  vi.useFakeTimers({ now: new Date("2027-01-01T20:00:00Z") });
  Object.assign(asked, { today: 0, profile: 0, plan: 0 });
  vi.resetModules();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

async function open() {
  const { dayNow, followDay } = await import("../src/state/newDay");
  const { viewed } = await import("../src/state/log");
  followDay();
  return { dayNow, viewed };
}

it("moves on to the new day within a minute of midnight where the person is", async () => {
  const { dayNow, viewed } = await open();
  vi.setSystemTime(new Date("2027-01-01T21:59:30Z"));
  vi.advanceTimersByTime(0);
  expect(dayNow.value).toBe("2027-01-01");
  vi.advanceTimersByTime(60_000);
  expect(dayNow.value).toBe("2027-01-02");
  expect(viewed.today).toBe("2027-01-02");
  expect(asked).toEqual({ today: 1, profile: 1, plan: 1 });
});

it("looks as soon as it's back in front", async () => {
  const { dayNow } = await open();
  vi.setSystemTime(new Date("2027-01-02T07:00:00Z"));
  page.visibilityState = "hidden";
  page.dispatchEvent(new Event("visibilitychange"));
  expect(dayNow.value).toBe("2027-01-01");
  page.visibilityState = "visible";
  page.dispatchEvent(new Event("visibilitychange"));
  expect(dayNow.value).toBe("2027-01-02");
});

it("asks for nothing while it's still the same day", async () => {
  await open();
  vi.advanceTimersByTime(3_600_000);
  page.dispatchEvent(new Event("visibilitychange"));
  expect(asked).toEqual({ today: 0, profile: 0, plan: 0 });
});
