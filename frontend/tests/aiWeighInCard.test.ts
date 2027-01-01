import { describe, expect, it } from "vitest";
import { standing, tapNote } from "../src/lib/aiSaving";
import { WEIGH_IN, weighInCardView, weighInNow, type PreparedWeighIn, type WeighInAnswer } from "../src/lib/aiWeighInCard";
import { addDays } from "../src/lib/dates";

type Shown = PreparedWeighIn["weighIn"];

const TODAY = "2027-01-01";
/** Ten days of the app's graph, weighed on the days named, counted from the first. */
const graph = (...weighed: number[]): NonNullable<WeighInAnswer["graph"]> => Array.from({ length: 10 }, (_, day) => ({
  date: addDays("2026-12-23", day), trendKg: 82 - day / 10, bandKg: 0.3, measured: true, realWeighIn: weighed.includes(day), ...(weighed.includes(day) && { weighInKg: 82.1 - day / 10 }),
}));
const weighIn = (over: Partial<Shown> = {}): Shown => ({
  id: "weigh-1", date: TODAY, kg: 81.6, lastBefore: { date: "2026-12-30", kg: 82.3 },
  trendBefore: { date: "2026-12-31", kg: 82.14, plusMinusKg: 0.4 }, trendWithIt: { date: TODAY, kg: 81.96, plusMinusKg: 0.3 }, expectedKg: 82.06, ...over,
});
const answer = (over: Partial<WeighInAnswer> = {}, its: Partial<Shown> = {}): PreparedWeighIn =>
  ({ today: TODAY, state: "draft", canUndo: false, openAt: "https://app.example/", graph: graph(0, 7, 9), ...over, weighIn: weighIn(its) });
const view = (over: Partial<WeighInAnswer> = {}, its: Partial<Shown> = {}) => weighInCardView(answer(over, its), null);

describe("a weigh-in in the card's words", () => {
  it("says the number, the day, and where the trend goes with it", () => {
    expect(view()).toMatchObject({
      name: "Weigh-in", sub: "Today, Friday 1 January", number: "81.6", unit: "kg", change: "0.7 kg less than Wed 30 Dec",
      trend: { give: "± 0.3 kg", from: "82.1 →", to: "82.0 kg" }, expected: "about 82.1 kg", save: "Log 81.6 kg", key: { weighIn: "weigh-1" },
      hint: "Wrong number or day? Say it.",
    });
  });

  it.each<[string, string, string]>([
    [TODAY, "Today, Friday 1 January", "Log 81.6 kg"],
    ["2026-12-31", "Yesterday, Thursday 31 December", "Log 81.6 kg"],
    ["2026-12-28", "Monday 28 December", "Log 81.6 kg"],
  ])("names the day of one on %s", (date, sub, save) => {
    expect(view({}, { date })).toMatchObject({ sub, save });
  });

  it.each<[string, Partial<Shown>, string | undefined]>([
    ["more", { lastBefore: { date: "2026-12-31", kg: 81.2 } }, "0.4 kg more than yesterday"],
    ["the same", { lastBefore: { date: "2026-12-31", kg: 81.6 } }, "The same as yesterday"],
    ["what the shown numbers come to", { kg: 81.64, lastBefore: { date: "2026-12-31", kg: 82.16 } }, "0.6 kg less than yesterday"],
    ["nothing before it", { lastBefore: undefined }, undefined],
    ["a long break", { lastBefore: { date: "2026-11-15", kg: 84 }, trendStartsOver: true }, "6 weeks since the last one"],
  ])("sets it against the one before: %s", (_, its, change) => {
    expect(view({}, its).change).toBe(change);
  });

  it("goes by pounds for who uses them", () => {
    expect(view({ showWeightsIn: "lb" })).toMatchObject({
      number: "179.9", unit: "lb", change: "1.5 lb less than Wed 30 Dec", trend: { give: "± 0.7 lb", from: "181.1 →", to: "180.7 lb" }, save: "Log 179.9 lb",
    });
  });

  it("says that the trend starts over after a long break", () => {
    expect(view({ graph: undefined }, { trendStartsOver: true, trendBefore: undefined })).toMatchObject({ graph: undefined, trend: { from: "starts over at", to: "82.0 kg" } });
  });

  it("has the number alone when that's all there is to know", () => {
    const only = weighInCardView({ today: TODAY, state: "draft", canUndo: false, weighIn: { id: "weigh-1", date: TODAY, kg: 81.6 } }, null);
    expect([only.change, only.graph, only.trend, only.expected, only.worth]).toEqual([undefined, undefined, undefined, undefined, []]);
  });

  it("asks first when the number looks wrong, and logs it on a yes", () => {
    const asks = "10.5 kg under your trend. Is that right?";
    const shown = view({ asks }, { kg: 71.6 });
    expect(shown).toMatchObject({ asks, save: "Yes, log 71.6 kg", saveWith: { sure: true }, onceSaved: [asks] });
    const odd = answer({ asks, says: "You said 158 lb." }, { kg: 71.6 });
    expect(weighInNow(odd).says).toEqual([asks, "You said 158 lb."]);
  });

  it("names the one it takes the place of", () => {
    expect(view({ says: "Takes the place of 81.9 kg, already there today." }, { takesThePlace: true }))
      .toMatchObject({ save: "Log 81.6 kg instead", onceSaved: ["Takes the place of 81.9 kg, already there today."] });
  });
});

describe("the graph on the card", () => {
  const solid = (shown: ReturnType<typeof view>) => shown.graph!.days.map((day) => day.trendMeasured);

  it("is the app's own once it's logged", () => {
    const logged = weighInCardView(answer(), weighInNow(answer({ state: "logged" })));
    expect(logged.graph).toEqual({
      days: graph().map(({ date, trendKg, bandKg }) => ({ date, trendKg, trendBandKg: bandKg, trendMeasured: true })),
      weighIns: [{ date: "2026-12-23", kg: 82.1 }, { date: "2026-12-30", kg: 81.4 }, { date: TODAY, kg: 81.2 }].map((one) => ({ ...one, kg: expect.closeTo(one.kg, 6) as number })),
      day: TODAY,
      notLogged: null,
    });
  });

  it("until then has the same line, dashed from the weigh-in before it", () => {
    const shown = view();
    expect(shown.graph!.days.map((day) => day.trendKg)).toEqual(graph().map((point) => point.trendKg));
    expect(shown.graph!.weighIns.map((one) => one.date)).toEqual(["2026-12-23", "2026-12-30", TODAY]);
    expect(shown.graph!.notLogged).toBe(81.6);
    expect(solid(shown)).toEqual([true, true, true, true, true, true, true, true, false, false]);
  });

  it("dashes up to the weigh-in after it, when it's for an earlier day", () => {
    expect(solid(view({}, { date: "2026-12-30" }))).toEqual([true, false, false, false, false, false, false, false, false, true]);
  });
});

describe("where a weigh-in stands", () => {
  const ALL = { canCall: true, canOpen: true };
  const at = (now: WeighInAnswer, can = ALL) => standing(WEIGH_IN, weighInCardView(answer(), weighInNow(now)), { now: weighInNow(now), doing: null, word: "" }, can);

  it.each<[WeighInAnswer["state"], boolean, string, string[], boolean]>([
    ["draft", false, "Not logged", ["Log 81.6 kg"], false],
    ["logged", true, "Logged", ["Undo", "Open in Gym Bro"], false],
    ["logged", false, "Logged", ["Open in Gym Bro"], false],
    ["changed", false, "Logged", ["Open in Gym Bro"], false],
    ["replaced", false, "Replaced", ["Log 81.6 kg"], true],
    ["older", false, "Older", ["Log 81.6 kg"], true],
    ["late", false, "Out of date", ["Open in Gym Bro"], true],
  ])("%s, undo %s", (state, canUndo, tag, acts, past) => {
    const stands = at(answer({ state, canUndo }));
    expect([stands.tag, stands.acts.map((act) => act.words.join("")), stands.past]).toEqual([tag, acts, past]);
  });

  it("has its button step back while it asks", () => {
    expect(at(answer()).acts[0].main).toBe(true);
    expect(at(answer({ asks: "Is that right?" })).acts[0].main).toBe(false);
  });

  it("says where to log it in a chat that passes no taps on", () => {
    expect(at(answer(), { canCall: false, canOpen: true })).toMatchObject({ notes: ["Log it in Gym Bro, with the + button."], acts: [{ is: "open" }] });
  });

  it("still shows the number once Gym Bro doesn't keep it any more", () => {
    const gone = weighInNow({ today: "2027-04-20", state: "older", says: "This one isn't kept any more.", canUndo: false });
    expect(weighInCardView(answer(), gone)).toMatchObject({ number: "81.6", sub: "Friday 1 January" });
  });

  it("tells the AI what was logged, and what undoing it put back", () => {
    const logged = answer({ state: "logged", says: "In your log. Undo brings 81.9 kg back." });
    expect(tapNote(WEIGH_IN, "save", weighInNow(logged))).toBe("The person tapped Log on the card. The weigh-in is logged. It's 81.6 kg for Fri 1 Jan. In your log. Undo brings 81.9 kg back.");
    expect(tapNote(WEIGH_IN, "undo", weighInNow(answer({ says: "81.9 kg is back." })))).toBe("The person tapped Undo on the card. The weigh-in isn't logged. It's 81.6 kg for Fri 1 Jan. 81.9 kg is back.");
  });
});
