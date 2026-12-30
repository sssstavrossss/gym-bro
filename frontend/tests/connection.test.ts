import { afterEach, beforeEach, expect, it, vi } from "vitest";

// When state/connection.ts says the server is back.
let backs: number;
let online: () => void;
let connection: typeof import("../src/state/connection");

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  const heard = new Map<string, () => void>();
  vi.stubGlobal("window", {
    setTimeout,
    clearTimeout,
    addEventListener: (name: string, listener: () => void) => heard.set(name, listener),
  });
  // Vue asks for createElement when it loads.
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => {}, createElement: () => ({}) });
  connection = await import("../src/state/connection");
  online = () => heard.get("online")!();
  backs = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function goneAndBack(): void {
  connection.noteNoAnswer();
  connection.noteAnswer();
}

it("runs at once when the server answers again", () => {
  connection.whenBack(() => backs++);
  goneAndBack();
  expect(backs).toBe(1);
  expect(connection.connection.offline).toBe(false);
});

it("waits longer each time while what it sends fails and the rest is answered", async () => {
  connection.whenBack(() => {
    backs++;
    setTimeout(goneAndBack, 20);
  });
  goneAndBack();
  await vi.advanceTimersByTimeAsync(61_000);
  expect(backs).toBe(7);
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(backs).toBe(27);
});

it("starts over once the server stayed for a while", async () => {
  connection.whenBack(() => backs++);
  goneAndBack();
  await vi.advanceTimersByTimeAsync(200);
  goneAndBack();
  expect(backs).toBe(1);
  await vi.advanceTimersByTimeAsync(800);
  expect(backs).toBe(2);
  await vi.advanceTimersByTimeAsync(61_000);
  goneAndBack();
  expect(backs).toBe(3);
  await vi.advanceTimersByTimeAsync(1_000);
  goneAndBack();
  expect(backs).toBe(4);
});

it("doesn't wait when the phone itself was offline", () => {
  connection.whenBack(() => backs++);
  goneAndBack();
  connection.noteNoAnswer();
  online();
  connection.noteAnswer();
  expect(backs).toBe(2);
});
