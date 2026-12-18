import { describe, expect, it } from "vitest";
import {
  asLibrary, checkRow, choiceNote, daysLead, daysTag, deleteWords, draftName, emptyImported, endRace, exampleLine, filesProblem, fromLine, fromWorkoutsRow, howLine,
  importedOf, importedRowLine, importWayLine, inUseLine, keptNote, leadLine, leadNote, leftOutLines, matchingLine, missing, missingLine, notKeptLines, numbersLine,
  otherLine, pastedLink, pickWithImports, raceTypeOf, savedText, sourceWords, textProblem, weeksNotes, weeksOf, withExercise, workoutHead,
  type ImportDraft, type ImportedExercise, type ImportedPlan, type ImportFit,
} from "../src/lib/imports";
import { dayNote, type LibraryChange, type LibraryFit } from "../src/lib/library";
import { droppedOwn, planLine, takenPlan, type Plan, type PlanWorkout } from "../src/lib/plan";
import { historyRows, type PlanHistory } from "../src/lib/planHistory";

// Importing a plan (docs/training.md → Importing a plan): the server reads, fits and keeps it; these word it.
const dm = (iso: string) => ({ "2026-12-17": "17 Dec", "2026-12-03": "3 Dec", "2026-12-12": "12 Dec", "2026-12-02": "2 Dec" })[iso] ?? iso;
const NAMES: Record<string, string> = {
  bench: "Barbell Bench Press - Medium Grip",
  incline: "Incline Dumbbell Press",
  fly: "Dumbbell Flyes",
  cable: "Cable Crossover",
  curl: "Leg Curl",
  squat: "Barbell Squat",
};
const nameOf = (id: string) => NAMES[id] ?? id;
const why = (change: LibraryChange) => (change.why === "easy" ? "easy on knees" : "no cables");

const ex = (over: Partial<ImportedExercise> = {}): ImportedExercise => ({ written: "Bench press", exerciseId: "bench", sets: 4, repMin: 6, repMax: 8, rest: 150, ...over });
const draft = (over: Partial<ImportDraft> = {}): ImportDraft => ({
  kind: "gym",
  name: "Push / Pull / Legs",
  weekdays: [0, 2, 4],
  workouts: [
    { name: "Push", exercises: [ex(), ex({ written: "Cable fly", exerciseId: "cable", sets: 3, repMin: 12, repMax: 15 }), ex({ written: "Landmine row", exerciseId: null, sets: 3, repMin: 10, repMax: 10 })] },
    { name: "Legs", exercises: [ex({ written: "Back squat", exerciseId: "squat", repMin: 5, repMax: 5 }), ex({ written: "Leg curl", exerciseId: "curl", sets: 3, repMin: 12, repMax: 12 })] },
  ],
  notKept: [{ kind: "load", words: "RPE 8 and 75%" }],
  ...over,
});
const pw = (name: string, minutes: number, exercises: PlanWorkout["exercises"] = []): PlanWorkout => ({ id: name, name, minutes, exercises });
const fitted: LibraryFit = {
  workouts: [
    pw("Push", 68, [
      { exerciseId: "bench", sets: 4, repMin: 6, repMax: 8, seconds: null, restSeconds: 150 },
      { exerciseId: "fly", sets: 3, repMin: 12, repMax: 15, seconds: null, restSeconds: 90 },
    ]),
    pw("Legs", 60, [{ exerciseId: "squat", sets: 4, repMin: 5, repMax: 5, seconds: null, restSeconds: 180 }]),
  ],
  changes: [
    { workout: "Push", from: "cable", to: "fly", why: "kit", need: ["cable"] },
    { workout: "Legs", from: "curl", to: null, why: "kit", need: ["machine"] },
  ],
  minutes: 68,
  poor: [],
};
const fit = (over: Partial<ImportFit> = {}): ImportFit => ({ goal: "muscle", minutes: 68, days: [0, 2, 4], fit: fitted, ...over });
const kept = (over: Partial<ImportedPlan> = {}): ImportedPlan => ({
  id: "a", kind: "gym", name: "Push / Pull / Legs", source: "text", photos: null, createdAt: "2026-12-17T09:00:00Z", updatedAt: "2026-12-17T09:00:00Z",
  draft: draft(), fit: fit(), cutToTime: false, library: null, weeks: null, inUse: null, ...over,
});
const running = (split: string, name: string, kind: string, weekdays: number[] = [0, 1, 3, 4]) => ({ split, name, kind, weekdays, workouts: [] }) as unknown as Plan;

describe("Add a plan and Plans", () => {
  it("words the way in, the rows and the empty list", () => {
    expect(importWayLine("gym")).toBe("Paste it, or photos or a PDF of it. Or make it from your workouts");
    expect(importWayLine("cardio")).toBe("Paste it, or photos or a PDF of it. Or make it from your runs and rides");
    expect(pickWithImports(5, 2)).toBe("5 written by us and 2 you imported, fitted to you");
    expect(pickWithImports(null, 1)).toBe("Written plans and 1 you imported, fitted to you");
    expect(emptyImported("mobility").title).toBe("No imported Mobility plans yet");
    expect(savedText("PPL")).toBe("PPL saved under Imported");
  });

  it("says where each one came from", () => {
    expect(fromLine({ source: "text", photos: null }, "2026-12-17", dm)).toBe("Imported 17 Dec · from your text");
    expect(fromLine({ source: "photos", photos: 2 }, "2026-12-17", dm)).toBe("Imported 17 Dec · from 2 photos");
    expect(fromLine({ source: "workouts", photos: null }, "2026-12-03", dm)).toBe("Made 3 Dec from your workouts");
    expect(fromLine({ source: "link", photos: null }, "2026-12-12", dm)).toBe("Saved 12 Dec · from a link");
    expect(sourceWords("photos", 1)).toBe("from a photo");
    expect(sourceWords("pdf", null)).toBe("from a PDF");
  });

  it("sums up the fit on the row: swaps and left out, never cut to time", () => {
    expect(importedRowLine(kept())).toBe("~68 min · 1 swap · 1 left out for you");
    expect(importedRowLine(kept({ source: "workouts" }))).toBe("~68 min · as you did it");
    expect(importedRowLine(kept({ fit: fit({ fit: { ...fitted, changes: [] } }) }))).toBe("~68 min · Fits your kit");
    expect(importedRowLine(kept({ cutToTime: true, fit: fit({ fit: { ...fitted, changes: [] } }) }))).toBe("~68 min · Fits your kit and time");
    expect(daysTag(kept())).toBe("3 days");
    expect(daysTag(kept({ draft: draft({ weekdays: [] }), fit: fit({ days: [1] }) }))).toBe("1 day");
  });

  it("lists a kind's imports newest first", () => {
    const plans = [kept({ id: "old", createdAt: "2026-12-01T00:00:00Z" }), kept({ id: "run", kind: "cardio" }), kept({ id: "new", createdAt: "2026-12-16T00:00:00Z" })];
    expect(importedOf(plans, "gym").map((item) => item.id)).toEqual(["new", "old"]);
  });
});

describe("the import sheet", () => {
  it("makes a plan from your workouts only when there's enough", () => {
    const thin = { enough: false, workouts: 3, weeks: 8, repeats: 0, draft: null };
    expect(fromWorkoutsRow(thin, "gym")).toEqual({ title: "Not enough to go on yet", line: "3 workouts in your latest 8 weeks, none done twice. Log a few more weeks, or let Build it for me make one." });
    expect(fromWorkoutsRow({ ...thin, workouts: 0 }, "cardio").line).toBe("No runs or rides in your latest 8 weeks. Log a few more weeks, or start one from scratch.");
    const enough = { enough: true, workouts: 21, weeks: 8, repeats: 3, draft: draft({ workouts: [{ name: "Push", exercises: [] }, { name: "Pull", exercises: [] }, { name: "Legs", exercises: [] }] }) };
    expect(fromWorkoutsRow(enough, "gym")).toEqual({ title: "Make it from what you do", line: "21 workouts in your latest 8 weeks: Push, Pull and Legs repeat" });
  });

  it("checks files and words before anything is sent", () => {
    expect(filesProblem(2, 0, 0)).toBe("");
    expect(filesProblem(1, 1, 100)).toBe("Add photos or a PDF, not both.");
    expect(filesProblem(5, 0, 0)).toBe("Up to 4 photos at a time.");
    expect(filesProblem(0, 2, 100)).toBe("One PDF at a time.");
    expect(filesProblem(0, 1, 6_000_000)).toBe("That PDF is over 5 MB. Add photos of its pages instead.");
    expect(textProblem("Mon Push")).toBe("");
    expect(textProblem("x".repeat(8001))).toBe("That's a lot of words. Keep it under 8,000 characters, or add photos of the plan.");
  });

  it("opens a Gym Bro link pasted alone instead of reading it", () => {
    expect(pastedLink("https://gym.example/p/k7Gm2xQ9aBc4", "gym.example")).toEqual({ kind: "share", token: "k7Gm2xQ9aBc4" });
    expect(pastedLink("  https://gym.example/library/start-running \n", "gym.example")).toEqual({ kind: "library", id: "start-running" });
    expect(pastedLink("https://other.example/p/k7Gm2xQ9aBc4", "gym.example")).toBeNull();
    expect(pastedLink("my plan https://gym.example/p/k7Gm2xQ9aBc4", "gym.example")).toBeNull();
    expect(pastedLink("Mon: bench 4x8", "gym.example")).toBeNull();
  });

  it("gives an example for each kind", () => {
    expect(exampleLine("gym")).toMatch(/^Like: “Mon Push/);
    expect(exampleLine("cardio")).toMatch(/run/);
  });
});

describe("the check page", () => {
  it("is shaped like a library plan for the days and the stats", () => {
    const lib = asLibrary(draft({ weekdays: [] }), fit({ days: [1, 3] }));
    expect(lib.sample).toEqual([1, 3]);
    expect(lib.days).toBe(2);
    expect(lib.log).toBe("sets");
    expect(asLibrary(draft({ kind: "cardio" }), fit()).log).toBe("session");
  });

  it("leads with where it came from", () => {
    expect(leadLine(draft(), "read", "text", null, null)).toBe("Read from your text: 2 workouts, 5 exercises");
    expect(leadLine(draft(), "read", "photos", 2, null)).toBe("Read from 2 photos: 2 workouts, 5 exercises");
    expect(leadLine(draft(), "saved", "text", null, { on: "2026-12-17", dayMonth: dm })).toBe("Imported 17 Dec from your text: 2 workouts, 5 exercises");
    expect(leadLine(draft(), "workouts", "workouts", null, null, { workouts: 21, weeks: 8, repeats: 3 })).toBe("From your latest 8 weeks: 21 workouts, 3 that repeat");
    expect(leadNote("read", "text")).toMatch(/‹ takes you back to your words/);
    expect(leadNote("saved", "text")).toMatch(/^Fitted again each time you open it/);
  });

  it("counts what isn't in the library, keeping the line when none", () => {
    expect(missing(draft())).toBe(1);
    expect(missingLine(1)).toBe("1 isn't in the library: pick one for it, or it's left out.");
    expect(missingLine(2)).toBe("2 aren't in the library: pick one for each, or they're left out.");
    expect(missingLine(0).trim()).toBe("");
    expect(missingLine(0).length).toBe(1);
  });

  it("words each exercise: kept, swapped, left out for you, missing, left out by you", () => {
    const push = draft().workouts[0];
    expect(checkRow(push.exercises[0], "Push", fitted, nameOf, why)).toEqual({ state: "kept", name: "Barbell Bench Press", line: "4 × 6–8 · 2:30", written: "Bench press" });
    // Written as the library names it: nothing beside it.
    expect(checkRow({ ...push.exercises[0], written: "barbell bench press" }, "Push", fitted, nameOf, why).written).toBeNull();
    expect(checkRow(push.exercises[1], "Push", fitted, nameOf, why)).toEqual({ state: "swapped", name: "Dumbbell Flyes", line: "3 × 12–15 · 1:30", written: "Cable fly" });
    expect(checkRow(push.exercises[2], "Push", fitted, nameOf, why)).toEqual({ state: "missing", name: "“Landmine row”", line: "Not in the library: pick one, or it's left out", written: null });
    const legs = draft().workouts[1];
    expect(checkRow(legs.exercises[1], "Legs", fitted, nameOf, why)).toEqual({ state: "fitted-out", name: "Leg Curl", line: "Left out for you · no cables", written: null });
    expect(checkRow({ ...legs.exercises[0], written: "Back squat", out: true }, "Legs", fitted, nameOf, why).state).toBe("out");
    // Words that aren't the library's name are shown beside it.
    expect(checkRow(legs.exercises[0], "Legs", fitted, nameOf, why)).toEqual({ state: "kept", name: "Barbell Squat", line: "4 × 5 · 3:00", written: "Back squat" });
  });

  it("words a workout's head, numbers and how it works", () => {
    expect(workoutHead(draft().workouts[0], fitted.workouts[0], "gym")).toBe("2 exercises · ~68 min");
    expect(workoutHead({ name: "Easy run", exercises: [], minutes: 30 }, undefined, "cardio")).toBe("~30 min");
    expect(numbersLine({ exerciseId: "x", sets: 3, repMin: 10, repMax: 10, seconds: null, restSeconds: 75, superset: true })).toBe("3 × 10 · 1:15 · with the one before");
    expect(howLine(draft(), fit(), "read", "text", 60)).toBe("Push and Legs take turns. 6-week blocks, the last one lighter. Each is about 68 minutes, more than your usual 60: it isn't cut to fit, since you chose it.");
    expect(howLine(draft(), fit({ minutes: 50 }), "read", "text", 60)).toBe("Push and Legs take turns. 6-week blocks, the last one lighter. Each is about 50 minutes.");
    expect(howLine(draft(), fit(), "workouts", "workouts", 60)).toBe("Push and Legs take turns, in the order you do them. 6-week blocks, the last one lighter. Your weights carry on from your log.");
  });

  it("says what isn't kept, and what a plan from your workouts left out", () => {
    expect(notKeptLines(draft().notKept)).toEqual(["RPE 8 and 75%: your weights come from your log, and the first time from you."]);
    expect(notKeptLines(null)).toEqual([]);
    const leftOut = { once: [{ name: "Arms", on: "2026-12-02" }], rare: [{ exerciseId: "cable", done: 2, of: 7, workout: "Push" }], other: { kind: "cardio" as const, count: 9 } };
    expect(leftOutLines(leftOut, nameOf, dm)).toEqual(["Done once: Arms (2 Dec)", "Not often enough to keep: Cable Crossover (2 of 7 in Push)"]);
    expect(otherLine(leftOut.other)).toBe("Runs and rides: 9 in these weeks. Make a Cardio plan from them");
    expect(otherLine(null)).toBe("");
  });

  it("says where the days came from", () => {
    expect(daysLead(draft(), "text", fit())).toBe("The plan says Mon, Wed and Fri.");
    expect(daysLead(draft({ weekdays: [] }), "text", fit())).toBe("It doesn't name days: 3 days to start.");
    expect(daysLead(draft(), "workouts", fit())).toBe("You usually train Mon, Wed and Fri.");
    expect(daysLead(draft(), "text", fit(), "saved")).toBe("Kept on Mon, Wed and Fri.");
    expect(daysLead(draft(), "link", fit())).toBe("Made for the days it was shared with.");
    // The library's day note takes the import's own lead.
    expect(dayNote(asLibrary(draft(), fit()), [0, 2, 4, 5], [], false, "The plan says Mon, Wed and Fri.")).toBe("The plan says Mon, Wed and Fri. With 4, the workouts keep taking turns, so each comes round more often.");
  });

  it("says what Use it now does, and that it's kept either way", () => {
    const upper = running("upper-lower", "Upper / Lower", "gym");
    expect(choiceNote("gym", [upper])).toBe("Use it now and it takes over from Upper / Lower. Either way it's kept under Imported.");
    expect(choiceNote("gym", [])).toBe("Use it now and it is your Gym plan. Either way it's kept under Imported.");
    expect(keptNote("gym", [upper])).toBe("It takes over from Upper / Lower, which moves to Past plans.");
    expect(inUseLine("gym", "2026-12-17", dm)).toBe("It's your Gym plan, since 17 Dec.");
    expect(deleteWords("PPL").title).toBe("Delete PPL?");
  });

  it("changes one exercise: a match picked, or left out", () => {
    const base = draft();
    const matched = withExercise(base, 0, 2, { exerciseId: "row" });
    expect(matched.workouts[0].exercises[2]).toMatchObject({ written: "Landmine row", exerciseId: "row", sets: 3, out: false });
    expect(base.workouts[0].exercises[2].exerciseId).toBeNull();
    expect(withExercise(base, 1, 0, { out: true }).workouts[1].exercises[0].out).toBe(true);
    expect(matchingLine(base.workouts[0].exercises[2])).toBe("“Landmine row”, as written");
    expect(draftName("  ", "workouts")).toBe("From your workouts");
    expect(draftName("", "text")).toBe("Imported plan");
  });
});

describe("a plan started from an import", () => {
  it("says so in its line and its history, and keeps all its workouts", () => {
    expect(planLine({ goal: "muscle", split: "custom", weekdays: [0, 2, 4], minutes: 65, source: "imported" })).toBe("Muscle · 3 days · 65 min · imported");
    expect(planLine({ goal: "muscle", split: "custom", weekdays: [0, 2], minutes: 55, source: "workouts" })).toBe("Muscle · 2 days · 55 min · from your workouts");
    expect(takenPlan("imported")).toBe(true);
    expect(takenPlan("answers")).toBe(false);
    const current = { split: "custom" as const, source: "imported", workouts: [pw("Push", 60), pw("Pull", 60), pw("Legs", 60)] };
    expect(droppedOwn(current, "custom", 2)).toEqual([]);
    const history = {
      id: "p", name: "PPL", split: "custom", kind: "gym", source: "imported", status: "active", startDate: "2026-12-17", endedOn: null, endReason: null,
      versions: [{ number: 1, fromDate: "2026-12-17", fromPosition: 0, reason: "started", workoutId: null, content: { goal: "muscle", split: "custom", weekdays: [0, 2, 4], minutes: 65, workouts: [] } }],
      events: [], blocks: [], sessions: [],
    } as unknown as PlanHistory;
    const started = historyRows(history, { nameOf }).find((row) => row.icon === "play");
    expect(started?.title).toBe("Started from an imported plan");
    expect(started?.line).toBe("Muscle · 3 days · 65 min");
  });
});

// An imported Cardio plan that keeps its weeks (step C3c): a half marathon, 3 runs a week then 4, ending with the race.
describe("an imported plan with weeks", () => {
  const TEMPO = "10 min easy, 25 min at half-marathon pace, 10 min easy";
  const half = draft({
    kind: "cardio", name: "Half marathon", weekdays: [],
    workouts: ["Easy run", "Easy run 2", "Tempo run", "Long run"].map((name) => ({ name, exercises: [] })),
    notKept: [{ kind: "later", words: "Weeks 27 to 30" }, { kind: "extra", words: "Week 5's strides" }],
    warmUp: 5,
    weeks: [
      { runs: [{ minutes: 30 }, { minutes: 15, added: true }, { minutes: 45, words: TEMPO }, { km: 10 }] },
      { runs: [{ minutes: 30 }, { minutes: 15, added: true }, { minutes: 45 }, { km: 11 }] },
      { runs: [{ minutes: 30 }, { minutes: 30 }, { minutes: 40 }, { km: 21.1, race: true }], easier: true },
    ],
  });
  const targets = [
    { name: "Easy run", weeks: [{ minutes: 35, warmUp: 5 }, { minutes: 35, warmUp: 5 }, { minutes: 35, warmUp: 5, easier: true }] },
    { name: "Easy run 2", weeks: [{ minutes: 20, warmUp: 5, added: true }, { minutes: 20, warmUp: 5, added: true }, { minutes: 35, warmUp: 5, easier: true }] },
    { name: "Tempo run", weeks: [{ minutes: 50, warmUp: 5, words: TEMPO }, { minutes: 50, warmUp: 5 }, { minutes: 45, warmUp: 5, easier: true }] },
    { name: "Long run", weeks: [{ minutes: 70, warmUp: 5, km: 10 }, { minutes: 77, warmUp: 5, km: 11 }, { minutes: 142, warmUp: 5, km: 21.1, race: true, easier: true }] },
  ];
  const halfFit = fit({ goal: "fitness", minutes: 50, days: [1, 3, 5, 6], fit: { workouts: targets.map((item) => ({ ...pw(item.name, item.weeks[0].minutes), weeks: item.weeks })), changes: [], minutes: 50, poor: [] } });

  it("words its size, how it follows its weeks and what isn't kept", () => {
    expect(weeksOf(half)).toBe(3);
    expect(weeksOf({ ...half, kind: "gym" })).toBe(0);
    expect(leadLine(half, "read", "pdf", null, null)).toBe("Read from your PDF: 3 weeks of runs, 3 a week, then 4 from week 3");
    expect(leadLine({ ...half, weeks: half.weeks!.slice(0, 2) }, "read", "text", null, null)).toBe("Read from your text: 2 weeks of runs, 3 a week");
    expect(leadNote("read", "pdf", half)).toBe("It follows its weeks, as Start running does: a week moves on once its runs are done, so a missed one waits. Something read wrong? ‹ takes you back to your words.");
    expect(leadNote("saved", "pdf", half)).toBe("It follows its weeks, as Start running does: a week moves on once its runs are done, so a missed one waits.");
    expect(notKeptLines(half.notKept)).toEqual([
      "Weeks 27 to 30: a plan keeps up to 26 weeks. Import them as their own plan when you get there.",
      "Week 5's strides: that week has more sessions than the plan has days, so its shortest is left out.",
    ]);
    expect(daysLead(half, "pdf", halfFit)).toBe("It doesn't name days: 4 days, the most it has in a week.");
  });

  it("shows its weeks in Plans and on the check page", () => {
    expect(asLibrary(half, halfFit).weeks).toBe(3);
    expect(asLibrary(draft(), fit()).weeks).toBeNull();
    expect(importedRowLine(kept({ kind: "cardio", draft: half, fit: halfFit, weeks: 3 }))).toBe("3 weeks · ~20–77 min · Fits as written");
  });

  it("As the plan says: the walk first, paces in its words, the runs added", () => {
    expect(weeksNotes(half, targets)).toEqual([
      "5 min brisk walk first, every run: kept, as Start running has it.",
      `Paces stay in the plan's words (“${TEMPO}”): your watch has your pace, the app keeps the time.`,
      "Weeks 1 and 2 have 3 runs: Easy run 2 is 15 min easy those weeks, marked added. Skip it and the week waits for one more, as for any session.",
    ]);
    // Two workouts added in different weeks: a line each, the last saying a skipped one waits.
    const twice = { ...half, weeks: [...half.weeks!, { runs: [{ minutes: 30 }, { minutes: 30 }, { minutes: 15, added: true }, { km: 12 }] }] };
    expect(weeksNotes(twice, targets).slice(2)).toEqual([
      "Weeks 1 and 2 have 3 runs: Easy run 2 is 15 min easy those weeks, marked added.",
      "Week 4 has 3 runs: Tempo run is 15 min easy that week, marked added. Skip it and the week waits for one more, as for any session.",
    ]);
    expect(weeksNotes(draft(), [])).toEqual([]);
  });

  it("the race it ends with: its kind, its taper and the day it would come", () => {
    expect(["5", "10", "21.1", "42.2", "50"].map((km) => raceTypeOf(Number(km)))).toEqual(["5k", "10k", "half", "marathon", "other"]);
    expect(raceTypeOf(null)).toBe("other");
    // Tue, Thu, Sat and Sun from Mon 21 Dec: week 3's 4th session is the 12th of those days.
    expect(endRace(targets, [1, 3, 5, 6], "2026-12-21")).toEqual({
      type: "half", title: "It ends with a half marathon", day: "2027-01-10",
      line: "Add the race to Life happens, and race day keeps its plan: week 3 is already its taper.",
    });
    const plain = targets.map((item) => ({ ...item, weeks: item.weeks.map((target) => ({ ...target, easier: false })) }));
    expect(endRace(plain, [1, 3, 5, 6], "2026-12-21")?.line).toBe("Add the race to Life happens, and race day tapers the weeks before it, as for any plan.");
    expect(endRace(targets.slice(0, 3), [1, 3, 5, 6], "2026-12-21")).toBeNull();
  });
});
