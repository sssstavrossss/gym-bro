import { describe, expect, it } from "vitest";
import type { CutNow, CutTarget, DietNow } from "../src/api";
import { cutInfo, cutRow, cutWords, fromBurn, suggestedRate, surelySteep } from "../src/lib/cut";

const BURN = 2680;
const target = (rateKg: number, under: number): CutTarget => ({ rateKg, kcal: BURN - under, protein: 168, under, share: Math.round((under / BURN) * 1000) / 1000 });
const RATES = { fast: target(0.75, 825), mid: target(0.5, 550), slow: target(0.25, 275) };
const under = (kcal: number, sd: number) => ({
  kcal, low: kcal - sd, high: kcal + sd, share: kcal / BURN, lowShare: (kcal - sd) / (BURN - sd), highShare: (kcal + sd) / (BURN + sd),
});

const cutOf = (over: Partial<CutNow> = {}): CutNow => ({
  since: "2026-11-02", changedOn: null, state: "steep", rateKg: 0.75, target: RATES.fast, counted: 19, of: 21,
  eaten: { kcal: 1870, protein: 164 }, under: under(810, 110), slower: [RATES.mid, RATES.slow], kept: false, ...over,
});
const dietOf = (over: Partial<DietNow> = {}): DietNow => ({ trains: true, burn: { kcal: BURN, sd: 110, measured: true, setOn: "2026-12-14" }, cut: null, ...over });
const kg = (rate: number) => `${rate} kg`;
const words = (cut: CutNow, diet = dietOf(), strength = "Steady") => cutWords(diet, cut, strength, kg);
const lineOf = (cut: CutNow, name: string, diet = dietOf(), strength = "Steady") => words(cut, diet, strength).lines.find((item) => item.name === name);

describe("a cut on Home's diet row", () => {
  it("says steep to someone who trains, until they keep it", () => {
    expect(cutRow(dietOf(), cutOf(), "2026-12-25")).toEqual({ text: "810 kcal a day under your burn", steep: true });
    expect(cutRow(dietOf(), cutOf({ kept: true }), "2026-12-25").steep).toBe(false);
    expect(cutRow(dietOf({ trains: false }), cutOf(), "2026-12-25").steep).toBe(false);
    expect(cutRow(dietOf(), cutOf({ state: "unsure" }), "2026-12-25").steep).toBe(false);
  });

  it("says what's planned until enough food is logged, and that it starts today", () => {
    const planned = cutOf({ state: "planned", eaten: null, under: null, counted: 5, of: 5 });
    expect(cutRow(dietOf(), planned, "2026-12-25")).toEqual({ text: "830 kcal a day under planned", steep: false });
    expect(cutRow(dietOf(), { ...planned, changedOn: "2026-12-25" }, "2026-12-25").text).toBe("830 kcal a day under planned, from today");
    expect(cutRow(dietOf(), { ...planned, since: "2026-12-25" }, "2026-12-25").text).toBe("830 kcal a day under planned, from today");
  });
});

describe("your cut", () => {
  it("offers a slower rate when the target is what's steep", () => {
    const it = words(cutOf());
    expect(it).toMatchObject({
      since: "Since 2 Nov · last 3 weeks", title: "Steep for building muscle",
      lead: "About 810 kcal a day under your burn, likely 700–920", fix: "rate", short: 0,
    });
    expect(it.lines.map((line) => [line.name, line.text, line.tag])).toEqual([
      ["Target", "1,855 at 0.75 kg a week, 31% under", "steep"],
      ["Eaten", "1,870 a day, 19 of 21 days", ""],
      ["Burn", "2,680 ± 110, measured 14 Dec", ""],
      ["Protein", "164 g of 168 a day", ""],
      ["Strength", "Steady since 2 Nov", ""],
    ]);
  });

  it("points at the food when the target itself is fine", () => {
    const it = words(cutOf({ rateKg: 0.5, target: RATES.mid, slower: [RATES.slow], eaten: { kcal: 1840, protein: 164 }, under: under(840, 110) }));
    expect(it).toMatchObject({ fix: "eat", short: 290 });
    expect(it.lines[0].tag).toBe("");
    expect(it.lines[1].tag).toBe("290 short");
  });

  it("says how far under a steep target you eat as well", () => {
    expect(lineOf(cutOf({ eaten: { kcal: 1700, protein: 164 }, under: under(980, 110) }), "Eaten")!.tag).toBe("");
    const it = words(cutOf({ eaten: { kcal: 1600, protein: 164 }, under: under(1080, 110) }));
    expect(it).toMatchObject({ fix: "rate", short: 0 });
    expect(it.lines[1].tag).toBe("260 short");
  });

  it("offers only to leave it when there's no slower rate", () => {
    expect(words(cutOf({ rateKg: 0.25, target: { ...RATES.fast, rateKg: 0.25 }, slower: [] })).fix).toBe("leave");
  });

  it("asks for a weigh-in while the burn is unsure, and says why", () => {
    const unsure = cutOf({ state: "unsure", under: under(810, 290) });
    const guessed = dietOf({ burn: { kcal: BURN, sd: 290, measured: false, setOn: "2026-11-02" } });
    expect(words(unsure, guessed)).toMatchObject({ title: "Maybe steep, too early to say", fix: "weigh" });
    expect(lineOf(unsure, "Burn", guessed)).toMatchObject({ text: "2,680 ± 290, not measured yet", tag: "not sure" });
    expect(words(unsure).title).toBe("Maybe steep, too close to say");
  });

  it("asks nothing when it isn't steep or they don't train", () => {
    expect(words(cutOf({ state: "fine", rateKg: 0.5, target: RATES.mid, under: under(540, 110) }))).toMatchObject({ title: "Not steep", fix: null });
    const it = words(cutOf(), dietOf({ trains: false }));
    expect(it).toMatchObject({ title: "30% under your burn", fix: null });
    expect(it.lines[0].tag).toBeNull();
  });

  it("shows the plan until enough food is logged", () => {
    const it = words(cutOf({ state: "planned", changedOn: "2026-12-25", rateKg: 0.5, target: RATES.mid, eaten: null, under: null, counted: 0, of: 0 }));
    expect(it).toMatchObject({
      since: "Since 2 Nov", title: "Now 0.5 kg a week", lead: "Your target is 550 kcal a day under your burn",
      scale: { name: "Plan", share: RATES.mid.share, range: null }, fix: null,
    });
    expect(it.lines.find((line) => line.name === "Eaten")).toMatchObject({ text: "0 of the 12 days it needs", tag: null });
    expect(it.lines.some((line) => line.name === "Protein")).toBe(false);
  });

  it("marks low protein and falling strength, and leaves strength out before there's any", () => {
    expect(lineOf(cutOf({ eaten: { kcal: 1870, protein: 140 } }), "Protein")!.tag).toBe("low");
    expect(lineOf(cutOf(), "Strength", dietOf(), "−4%")).toMatchObject({ text: "−4% since 2 Nov", tag: "down" });
    expect(lineOf(cutOf(), "Strength", dietOf(), "–")).toBeUndefined();
  });

  it("doesn't give a range that crosses the burn", () => {
    expect(words(cutOf({ state: "fine", under: under(60, 110) })).lead).toBe("About 60 kcal a day under your burn, give or take 110");
    expect(words(cutOf({ state: "fine", under: under(-120, 110) })).lead).toBe("About 120 kcal a day over your burn, give or take 110");
  });
});

describe("the line", () => {
  it("is passed only when even the low end of the burn says so", () => {
    expect(surelySteep(1855, 2680, 110)).toBe(true);
    expect(surelySteep(1980, 2680, 110)).toBe(false);
    expect(surelySteep(1980, 2680, 0)).toBe(true);
  });

  it("starts from the quickest slower rate that isn't steep", () => {
    expect(suggestedRate([RATES.fast, RATES.mid, RATES.slow])).toBe(0.5);
    expect(suggestedRate([RATES.fast])).toBe(0.75);
    expect(suggestedRate([])).toBeNull();
  });

  it("is said in words", () => {
    expect(fromBurn(825)).toBe("825 kcal a day under your burn");
    expect(fromBurn(-275)).toBe("275 kcal a day over your burn");
    expect(cutInfo()).toContain("over the last 3 weeks or since your rate changed, from 12 days");
    expect(cutInfo()).toContain("at least half its target");
  });
});
