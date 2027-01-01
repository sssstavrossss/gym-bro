import { afterEach, beforeEach, expect, it, vi } from "vitest";
// Loaded before the page below is there: Vue takes one for a real one.
import "vue";

// The day the app is on while it stays open (state/newDay.ts; README, Home).
vi.mock("../src/state/profile", () => ({ deviceTimeZone: () => "Europe/Athens" }));

const newPage = () => Object.assign(new EventTarget(), { visibilityState: "visible" });
let page = newPage();

beforeEach(() => {
  page = newPage();
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", globalThis);
  vi.useFakeTimers({ now: new Date("2027-01-01T20:00:00Z") });
  vi.resetModules();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

async function open() {
  const { dayNow, followDay } = await import("../src/state/newDay");
  followDay();
  return dayNow;
}

it("moves on to the new day once it has begun where the person is", async () => {
  const day = await open();
  vi.advanceTimersByTime(2 * 3_600_000 - 1_000);
  expect(day.value).toBe("2027-01-01");
  vi.advanceTimersByTime(20_000);
  expect(day.value).toBe("2027-01-02");
});

it("looks as soon as it's back in front", async () => {
  const day = await open();
  vi.setSystemTime(new Date("2027-01-02T07:00:00Z"));
  page.visibilityState = "hidden";
  page.dispatchEvent(new Event("visibilitychange"));
  expect(day.value).toBe("2027-01-01");
  page.visibilityState = "visible";
  page.dispatchEvent(new Event("visibilitychange"));
  expect(day.value).toBe("2027-01-02");
});

it("leaves a server that is a little behind the time to reach the new day too", async () => {
  const day = await open();
  vi.setSystemTime(new Date("2027-01-01T22:00:03Z"));
  page.dispatchEvent(new Event("visibilitychange"));
  expect(day.value).toBe("2027-01-01");
});
