import { describe, expect, it } from "vitest";
import { PLAN, planCardView, workoutDays, type ShownDraft } from "../src/lib/aiPlanCard";
import { standing, tapNote, type SavingNow } from "../src/lib/aiSaving";

const draft = (change: Partial<ShownDraft> = {}): ShownDraft => ({
  draft: "one",
  name: "Upper / Lower",
  days: ["Monday", "Tuesday", "Thursday", "Friday"],
  weeksInBlock: 6,
  said: ["4 days a week", "60 min at most", "back first"],
  fromGymBro: ["muscle", "full gym"],
  growFirst: ["back"],
  workouts: ["Upper A", "Lower A", "Upper B", "Lower B"].map((name, at) => ({
    name,
    firstOn: `2027-01-0${[4, 5, 7, 8][at]}`,
    minutes: 57,
    sets: 17,
    exercises: [{ name: "Bench press", sets: 4, reps: "6–10" }],
  })),
  setsAWeek: [{ name: "chest", now: 12, draft: 6 }, { name: "back", now: 10, draft: 14, first: true }, { name: "abs", now: 6, draft: 6 }],
  onceMade: ["It starts Monday 4 January with Upper A.", "It takes over from Full body, which moves to Past plans with its history."],
  openAt: "https://app.example/train",
  ...change,
});

const now = (change: Partial<SavingNow> = {}): SavingNow => ({ state: "draft", says: ["It starts Monday 4 January with Upper A."], canUndo: false, ...change });
const ALL = { canCall: true, canOpen: true };
const at = (standingNow: Partial<Parameters<typeof standing>[2]>, can = ALL, change: Partial<ShownDraft> = {}) =>
  standing(PLAN, planCardView(draft(change)), { now: null, doing: null, word: "", ...standingNow }, can);
const words = (acts: { words: [string, string?] }[]) => acts.map((act) => act.words.join(""));

describe("a drafted plan in the card's words", () => {
  it("says when it's for, what was said and what Gym Bro had", () => {
    expect(planCardView(draft())).toMatchObject({
      sub: "Mon, Tue, Thu, Fri · 6-week blocks",
      said: "4 days a week · 60 min at most · back first",
      had: "Muscle · full gym",
    });
    expect(planCardView(draft({ days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"], fromGymBro: [] })))
      .toMatchObject({ sub: "Every day · 6-week blocks", had: "" });
  });

  it.each([
    [{ sets: 4, reps: "6–10" }, "4 × 6–10"],
    [{ sets: 3, seconds: 45 }, "3 × 45 s"],
    [{ sets: 4, metres: 1000 }, "4 × 1 km"],
    [{ sets: 1 }, "1 set"],
    [{ sets: 3 }, "3 sets"],
    [{ sets: 8, reps: "10", format: "emom", minutes: 8 }, "8 × 10 · EMOM 8 min"],
    [{ sets: 1, metres: 500, format: "for_time" }, "1 × 500 m · for time"],
  ])("writes what an exercise asks as the app does: %j", (exercise, text) => {
    const [workout] = planCardView(draft({ workouts: [{ name: "A", minutes: 40, sets: 1, exercises: [{ name: "One", ...exercise }] }] })).workouts;
    expect(workout.exercises[0].what).toBe(text);
    expect(workout.sum).toBe("1 set · 40 min");
  });

  it("names the muscle that grows first on the folded list, else the one that changes most", () => {
    const top = (setsAWeek: ShownDraft["setsAWeek"]) => {
      const named = planCardView(draft({ setsAWeek })).sets.top;
      return named && `${named.name} ${named.change.text}`;
    };
    expect(top(draft().setsAWeek)).toBe("Back 10 → 14");
    expect(top([{ name: "abs", now: 6, draft: 7 }, { name: "chest", now: 12, draft: 6 }])).toBe("Chest 12 → 6");
    expect(top([{ name: "back", now: 10, draft: 10, first: true }, { name: "chest", now: 12, draft: 6 }])).toBe("Back 10");
    expect(top([{ name: "abs", draft: 6 }, { name: "quads", draft: 12 }])).toBe("Quads 12");
    expect(top([{ name: "abs", now: 6, draft: 6 }])).toBeNull();
  });

  it("says a change in numbers for a screen reader too", () => {
    expect(planCardView(draft()).sets.muscles.map((muscle) => muscle.change.said)).toEqual(["from 12 to 6", "from 10 to 14", "6"]);
  });

  it("says which week the sets are from, and what gets more after it", () => {
    const caption = (change: Partial<ShownDraft>) => planCardView(draft(change)).sets.caption;
    expect(caption({})).toBe("Now, and in week 1. After that, more for your back first.");
    expect(caption({ growFirst: ["front of body", "arms"] })).toBe("Now, and in week 1. After that, more for the front of your body and your arms first.");
    expect(caption({ growFirst: [], setsAWeek: [{ name: "back", draft: 10 }] })).toBe("In week 1.");
  });

  it("lists what's swapped, and says it where the exercise is", () => {
    const swapped = [{ from: "Barbell Squat", to: "Hack Squat" }, { from: "Pushups", to: "Incline Push-Up", in: ["Upper A", "Upper B"] }];
    const workouts = [{ name: "Lower A", minutes: 40, sets: 4, exercises: [{ name: "Hack Squat", insteadOf: "Barbell Squat", sets: 4, reps: "6–10" }] }];
    const view = planCardView(draft({ swapped, workouts }));
    expect(view.swapped).toEqual([
      { text: "Barbell Squat → Hack Squat", said: "Hack Squat instead of Barbell Squat" },
      { text: "Pushups → Incline Push-Up, in Upper A and Upper B", said: "Incline Push-Up instead of Pushups, in Upper A and Upper B" },
    ]);
    expect(view.workouts[0].exercises[0]).toMatchObject({ name: "Hack Squat", insteadOf: "Barbell Squat" });
    expect(view.again).toMatch(/; back first; Hack Squat instead of Barbell Squat; Incline Push-Up instead of Pushups, in Upper A and Upper B\.$/);
  });

  it("adds what's switched off to what's worth knowing", () => {
    expect(planCardView(draft({ worthKnowing: ["It starts easy."], leftOut: ["life events", "areas to go easy on"] })).worth)
      .toEqual(["It starts easy.", "Life events and areas to go easy on are off here. You can turn them on in Gym Bro: Settings, Connected AIs."]);
    expect(planCardView(draft()).worth).toEqual([]);
  });
});

describe("where a draft stands", () => {
  it("can be saved before Gym Bro has said anything more about it", () => {
    expect(at({})).toEqual({ tag: "Draft", notes: draft().onceMade, acts: [{ is: "save", words: ["Save plan"], main: true, off: false }], past: false });
  });

  it("is saved, and can be taken back while Gym Bro says so", () => {
    const saved = at({ now: now({ state: "saved", canUndo: true }) });
    expect([saved.tag, ...words(saved.acts)]).toEqual(["Saved", "Undo", "Open in Gym Bro"]);
    expect(words(at({ now: now({ state: "saved" }) }).acts)).toEqual(["Open in Gym Bro"]);
  });

  it("can't be tapped twice while a tap is on its way", () => {
    expect(at({ now: now(), doing: "save" }).acts).toMatchObject([{ words: ["Saving…"], off: true }]);
    expect(at({ now: now({ state: "saved", canUndo: true }), doing: "undo" }).acts).toMatchObject([{ words: ["Undoing…"], off: true }, { is: "open" }]);
  });

  it("offers another try after one that failed, and says what that one left behind", () => {
    const failed = at({ now: now(), word: PLAN.trouble.save.silent });
    expect([failed.notes, words(failed.acts), failed.tag]).toEqual([[PLAN.trouble.save.silent], ["Try again"], "Draft"]);
  });

  it("steps back for a newer draft", () => {
    expect(at({ now: now({ state: "older", says: ["There's a newer draft."] }) }))
      .toMatchObject({ tag: "Older draft", notes: ["There's a newer draft."], acts: [{ words: ["Save plan"], off: true }], past: true });
  });

  it("offers to ask for a new draft, with the same answers, once the plan has changed", () => {
    const changed = at({ now: now({ state: "changed" }) });
    expect([changed.tag, changed.past, ...words(changed.acts)]).toEqual(["Out of date", true, "Ask for a new draft"]);
    expect(planCardView(draft()).again).toBe("Draft that plan again with the same answers: Monday, Tuesday, Thursday and Friday; 60 min at most; back first.");
  });

  it("says where to save it in a chat that passes no taps on", () => {
    const read = at({}, { canCall: false, canOpen: true });
    expect([read.notes.at(-1), ...words(read.acts)]).toEqual(["Save it in Gym Bro: Train, Add a plan, with these answers.", "Open in Gym Bro"]);
    expect(at({}, { canCall: false, canOpen: false }).acts).toEqual([]);
    expect(at({}, ALL, { openAt: undefined }).acts).toHaveLength(1);
  });

  it("puts a day on each workout only when each has its own", () => {
    expect(workoutDays(planCardView(draft()), null)).toEqual(["Mon", "Tue", "Thu", "Fri"]);
    expect(workoutDays(planCardView(draft()), now({ firstOn: ["2027-01-11", null, "2027-01-07", "2027-01-08"] }))).toEqual(["Mon", "", "Thu", "Fri"]);
    expect(workoutDays(planCardView(draft({ days: ["Monday", "Tuesday", "Friday"] })), null)).toEqual(["", "", "", ""]);
  });

  it("tells the AI what a tap did", () => {
    expect(tapNote(PLAN, "save", now({ state: "saved", says: ["It starts Monday."] }))).toBe("The person tapped Save plan on the card. The draft is saved as their plan. It starts Monday.");
    expect(tapNote(PLAN, "undo", now())).toBe("The person tapped Undo on the card. The draft isn't saved.");
    expect(tapNote(PLAN, "save", now({ state: "older", says: ["There's a newer draft, so this one can't be saved."] }))).toBe("The person tapped Save plan on the card. There's a newer draft, so this one can't be saved.");
    // A draft Gym Bro no longer keeps may still be the running plan.
    expect(tapNote(PLAN, "undo", now({ state: "changed", says: ["This draft isn't kept any more."] }))).toBe("The person tapped Undo on the card. This draft isn't kept any more.");
  });
});
