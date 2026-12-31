import { describe, expect, it } from "vitest";
import { standing, tapNote, type SavingNow } from "../src/lib/aiSaving";
import { comingUp, SWAP, swapCardView, type ShownChange } from "../src/lib/aiSwapCard";

const change = (over: Partial<ShownChange> = {}): ShownChange => ({
  change: "one",
  plan: "Upper / Lower",
  workouts: [{ name: "Lower B", firstOn: "2027-01-15", swapped: [{ name: "Reverse Lunge", insteadOf: "Split Squat", sets: 3, reps: "8–10" }] }],
  onceSaved: "Same sets, reps and rest. What you've logged stays.",
  openAt: "https://app.example/train",
  ...over,
});
const TWICE: ShownChange["workouts"] = [
  { name: "Strength A", firstOn: "2027-01-19", swapped: [{ name: "Dead Bug", insteadOf: "Plank", sets: 3, reps: "10–15" }] },
  { name: "Strength B", firstOn: "2027-01-14", swapped: [{ name: "Dead Bug", insteadOf: "Plank", sets: 3, reps: "10–15" }, { name: "Leg Press", insteadOf: "Barbell Squat", sets: 4, reps: "6–10" }] },
];
const now = (over: Partial<SavingNow> = {}): SavingNow => ({ state: "draft", says: ["Same sets, reps and rest. What you've logged stays."], canUndo: false, ...over });
const ALL = { canCall: true, canOpen: true };

describe("a change to the plan in the card's words", () => {
  it("says what comes in for what, and from which day", () => {
    const view = swapCardView(change());
    expect(view).toMatchObject({ name: "Swap in your plan", sub: "Upper / Lower", worth: [] });
    expect(comingUp(view, null)).toEqual([{ name: "Lower B", from: "Lower B, from Fri 15 Jan", swapped: [{ name: "Reverse Lunge", insteadOf: "Split Squat", what: "3 × 8–10" }] }]);
  });

  it("puts the workout that comes first on top, by the days Gym Bro last gave", () => {
    const view = swapCardView(change({ workouts: TWICE }));
    const from = (firstOn?: SavingNow["firstOn"]) => comingUp(view, now({ firstOn })).map((workout) => workout.from);
    expect(from()).toEqual(["Strength B, from Thu 14 Jan", "Strength A, from Tue 19 Jan"]);
    expect(from(["2027-01-19", "2027-01-21"])).toEqual(["Strength A, from Tue 19 Jan", "Strength B, from Thu 21 Jan"]);
    expect(from([null, "2027-01-21"])).toEqual(["Strength B, from Thu 21 Jan", "Strength A"]);
  });

  it("counts a swap once when two workouts have it", () => {
    expect(swapCardView(change({ workouts: TWICE })).name).toBe("Swaps in your plan");
    expect(swapCardView(change({ workouts: TWICE.map((workout) => ({ ...workout, swapped: workout.swapped.slice(0, 1) })) })).name).toBe("Swap in your plan");
  });

  it("says what to watch, and what's switched off", () => {
    expect(swapCardView(change({ worthKnowing: ["Leg Press may be hard on your knees."], leftOut: ["what to go easy on"] })).worth)
      .toEqual(["Leg Press may be hard on your knees.", "What to go easy on is off here. You can turn it on in Gym Bro: Settings, Connected AIs."]);
  });
});

describe("where a change stands", () => {
  const at = (over: Partial<Parameters<typeof standing>[2]>, can = ALL) => standing(SWAP, swapCardView(change()), { now: null, doing: null, word: "", ...over }, can);

  it.each<[SavingNow["state"], string, string[]]>([
    ["draft", "Not saved", ["Save change"]],
    ["saved", "Saved", ["Undo", "Open in Gym Bro"]],
    ["older", "Older", ["Save change"]],
    ["changed", "Out of date", ["Ask again"]],
  ])("%s", (state, tag, acts) => {
    const standsNow = at({ now: now({ state, canUndo: state === "saved" }) });
    expect([standsNow.tag, standsNow.acts.map((act) => act.words.join(""))]).toEqual([tag, acts]);
  });

  it("asks for the same swaps again once the plan has changed", () => {
    expect(swapCardView(change()).again).toBe("Prepare that swap again: Reverse Lunge instead of Split Squat, in Lower B.");
    expect(swapCardView(change({ workouts: TWICE })).again)
      .toBe("Prepare those swaps again: Dead Bug instead of Plank, in Strength A and Strength B; Leg Press instead of Barbell Squat, in Strength B.");
    expect(swapCardView(change({ workouts: TWICE.map((workout) => ({ ...workout, name: "Legs", swapped: workout.swapped.slice(0, 1) })) })).again)
      .toBe("Prepare that swap again: Dead Bug instead of Plank, in Legs.");
  });

  it("says where to swap it in a chat that passes no taps on", () => {
    expect(at({}, { canCall: false, canOpen: true }).notes).toEqual([change().onceSaved, "Swap it in Gym Bro: in Train, open the workout from the plan and tap Swap."]);
  });

  it("tells the AI what a tap did", () => {
    expect(tapNote(SWAP, "save", now({ state: "saved", says: ["In your plan. You can undo it until you do Lower B."] })))
      .toBe("The person tapped Save change on the card. The change is saved. In your plan. You can undo it until you do Lower B.");
    expect(tapNote(SWAP, "undo", now())).toBe("The person tapped Undo on the card. The change isn't saved.");
  });
});
