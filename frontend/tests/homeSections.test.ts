import { describe, expect, it } from "vitest";
import { HOME_SECTIONS, knownSections, sectionRows, sectionsSummary, toggleSection } from "../src/lib/homeSections";

describe("home sections", () => {
  it("lists Home's cards in order, without the week", () => {
    expect(HOME_SECTIONS.map((row) => row.id)).toEqual(["suggestions", "training", "macros", "foods", "progress", "trainingNumbers"]);
  });

  it("switches a card off and on, keeping Home's order", () => {
    let hidden = toggleSection([], "progress", false);
    hidden = toggleSection(hidden, "suggestions", false);
    expect(hidden).toEqual(["suggestions", "progress"]);
    expect(toggleSection(hidden, "suggestions", true)).toEqual(["progress"]);
    // An id that's no longer a card drops out.
    expect(toggleSection(["gone", "foods"], "macros", false)).toEqual(["macros", "foods"]);
  });

  it("counts the week in Settings' summary", () => {
    expect(sectionsSummary([])).toEqual({ names: "Week, Suggestions, Training, Macros, Foods today, Progress, Training numbers", count: "7 of 7" });
    expect(sectionsSummary(["foods"])).toEqual({ names: "Week, Suggestions, Training, Macros, Progress, Training numbers", count: "6 of 7" });
    expect(sectionsSummary(["suggestions", "training", "macros", "foods", "progress", "trainingNumbers"])).toEqual({ names: "Week", count: "1 of 7" });
  });

  it("names the weight card for Progress on wider layouts", () => {
    const caption = (layout: Parameters<typeof sectionRows>[0]) => sectionRows(layout).find((row) => row.id === "progress")?.caption;
    expect(caption("phone")).toBe("Weight and intake charts");
    expect(caption("tablet")).toBe("The weight card");
    expect(caption("three")).toBe("The weight card and This week");
    expect(sectionRows("two").map((row) => row.id)).toEqual(HOME_SECTIONS.map((row) => row.id));
  });

  it("keeps the ids that are still cards, in Home's order", () => {
    expect(knownSections(["progress", "removed", "foods"])).toEqual(["foods", "progress"]);
  });
});
