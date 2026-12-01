import { describe, expect, it } from "vitest";
import { reactive } from "vue";
import { ScreenTrail } from "../src/lib/screenTrail";

type Screen = "log" | "add" | "describe";

describe("ScreenTrail", () => {
  it("goes back through the screens left, latest first, then has nothing", () => {
    const trail = new ScreenTrail<Screen>();
    trail.leave("log");
    trail.leave("add");
    expect(trail.last?.screen).toBe("add");
    expect(trail.back()).toBe("add");
    expect(trail.back()).toBe("log");
    expect(trail.back()).toBeUndefined();
  });

  it("opens the layers that were open over a screen again, as they were left", () => {
    const trail = new ScreenTrail<Screen>();
    let picker: { muscle: string } | null = { muscle: "chest" };
    trail.keep("picker", { save: () => picker, restore: (saved) => { picker = saved; } });
    trail.leave("log");
    picker = null; // it closes as Describe opens
    expect(trail.back()).toBe("log");
    expect(picker).toEqual({ muscle: "chest" });
  });

  it("leaves alone a layer that wasn't open, and one that has gone", () => {
    const trail = new ScreenTrail<Screen>();
    const opened: string[] = [];
    trail.keep("picker", { save: () => null, restore: () => opened.push("picker") });
    const off = trail.keep("card", { save: () => 1, restore: () => opened.push("card") });
    trail.leave("log");
    off();
    trail.back();
    expect(opened).toEqual([]);
  });

  it("clear drops everything behind", () => {
    const trail = new ScreenTrail<Screen>();
    trail.leave("log");
    trail.leave("add");
    trail.clear();
    expect(trail.last).toBeUndefined();
    expect(trail.back()).toBeUndefined();
  });

  it("works made reactive, as a component holds it", () => {
    const trail = reactive(new ScreenTrail<Screen>());
    let picker: string | null = "push";
    trail.keep("picker", { save: () => picker, restore: (saved) => { picker = saved; } });
    trail.leave("log");
    picker = null;
    expect(trail.steps).toHaveLength(1);
    expect(trail.back()).toBe("log");
    expect(picker).toBe("push");
  });
});
