import { describe, expect, it } from "vitest";
import { callLine, connectCommand, connectionLine, endsLine, toggleRight, whenLabel } from "../src/lib/connectedAis";

const zone = "Europe/Oslo";
const now = new Date("2026-12-29T11:30:00Z");
const later = "2027-03-29T10:00:00Z";

describe("connected AIs", () => {
  it("says what a connection sees", () => {
    expect(connectionLine({ rights: ["food", "training"], expiresAt: later }, now)).toBe("Sees food, weight, training · changes nothing");
    expect(connectionLine({ rights: [], expiresAt: later }, now)).toBe("Sees nothing · changes nothing");
    expect(connectionLine({ rights: ["food"], expiresAt: "2026-12-29T11:30:00Z" }, now)).toBe("Its key has ended");
  });

  it("switches one right and keeps their order", () => {
    expect(toggleRight(["training"], "food")).toEqual(["food", "training"]);
    expect(toggleRight(["food", "training"], "food")).toEqual(["training"]);
    expect(toggleRight(["food", "training"], "notes")).toEqual(["food", "training", "notes"]);
  });

  it("says when a key ends, by the person's own day", () => {
    expect(endsLine({ expiresAt: "2027-03-28T22:30:00Z" }, now, zone)).toBe("This key ends on 29 Mar.");
    expect(endsLine({ expiresAt: "2026-12-01T10:00:00Z" }, now, zone)).toBe("This key ended on 1 Dec. Make a new one.");
  });

  it("gives the command to run once", () => {
    expect(connectCommand("https://gym.example", "gb_abc")).toBe(
      'claude mcp add --scope user --transport http gym-bro https://gym.example/mcp --header "Authorization: Bearer gb_abc"',
    );
  });

  it("says what it looked at", () => {
    expect(callLine({ tool: "get_week", from: "2026-12-21", to: "2026-12-27" }).text).toBe("Looked at the week of 21 Dec");
    expect(callLine({ tool: "get_food", from: "2026-12-22", to: "2026-12-28" })).toEqual({ icon: "food", text: "Looked at food, 22 – 28 Dec" });
    expect(callLine({ tool: "get_weight", from: "2026-11-30", to: "2026-12-28" }).text).toBe("Looked at weight, 30 Nov – 28 Dec");
    expect(callLine({ tool: "get_workouts", from: "2026-12-28", to: "2026-12-28" }).text).toBe("Looked at workouts, 28 Dec");
    expect(callLine({ tool: "get_plan", from: null, to: null }).text).toBe("Looked at your plans");
    expect(callLine({ tool: "get_sleep", from: null, to: null })).toEqual({ icon: "list", text: "Looked at your data" });
  });

  it("says when, by the person's own day", () => {
    expect(whenLabel("2026-12-29T11:04:00Z", now, zone)).toBe("12:04");
    expect(whenLabel("2026-12-28T23:30:00Z", now, zone)).toBe("00:30");
    expect(whenLabel("2026-12-28T11:04:00Z", now, zone)).toBe("Yesterday");
    expect(whenLabel("2026-12-23T11:04:00Z", now, zone)).toBe("Wed");
    expect(whenLabel("2026-12-22T11:04:00Z", now, zone)).toBe("22 Dec");
  });
});
