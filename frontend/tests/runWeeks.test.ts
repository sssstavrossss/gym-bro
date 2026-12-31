import { describe, expect, it } from "vitest";
import { historyRows, type PlanHistory } from "../src/lib/planHistory";
import { whereLine } from "../src/lib/plan";
import {
  buildsOn,
  checkWeeks,
  distanceExercise,
  doneLine,
  eachRange,
  endsWithRace,
  frac,
  hardNote,
  isRunName,
  keepLine,
  logWell,
  longNote,
  minutesRange,
  ordinal,
  pickLine,
  placeLine,
  repeatPending,
  runWords,
  showsWhatNext,
  targetLine,
  targetOf,
  timeWords,
  weekRows,
  weeksNow,
  withPending,
  type RunTarget,
  type RunWeeks,
} from "../src/lib/runWeeks";
import { NUMBERS } from "../src/lib/trainingNumbers";

// Start running's weeks 1, 3 and 7, as the server sends them (minutes with the 5-minute warm-up).
const W1: RunTarget = { minutes: 29, reps: 8, on: 1, off: 2, warmUp: 5 };
const W3: RunTarget = { minutes: 32, reps: 6, on: 3, off: 1.5, warmUp: 5 };
const W7: RunTarget = { minutes: 25, warmUp: 5 };
const W9: RunTarget = { minutes: 35, warmUp: 5 };
/** A week's line with its no-break spaces as plain ones. */
const plain = (text: string) => text.replace(/\u00a0/g, " ");
const weeks = (over: Partial<RunWeeks> = {}): RunWeeks => ({
  week: 3, of: 9, done: 1, per: 3, again: false, hard: null, finished: null, kept: false, next: "10k-base", ...over,
});

describe("words for a week's session", () => {
  it("halves and ordinals", () => {
    expect(frac(1.5)).toBe("1½");
    expect(frac(0.5)).toBe("½");
    expect(frac(3)).toBe("3");
    expect([1, 2, 3, 4, 11, 12, 13, 21].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st"]);
  });

  it("runs and walks, a steady run, a distance, and on the bike", () => {
    expect(runWords(W3)).toBe("6 × (3 min run, 1½ min walk)");
    expect(runWords(W3, true)).toBe("6 × (3 min hard, 1½ min easy)");
    expect(runWords(W7)).toBe("20 min run");
    expect(runWords(W7, true)).toBe("20 min steady");
    expect(runWords({ minutes: 16, reps: 8, on: 0.33, off: 1.5 })).toBe("8 × (20 s run, 1½ min walk)");
    expect(runWords({ minutes: 65, km: 10 })).toBe("10 km");
    expect(runWords({ minutes: 65, km: 10 }, true)).toBe("65 min steady");
  });

  it("Up next's line: the run and its time with the warm-up; a distance about its time; an easy run you can talk on", () => {
    expect(targetLine(W3, "Run / walk")).toBe("6 × (3 min run, 1½ min walk) · ~32 min");
    expect(targetLine(W7, "Run")).toBe("20 min run · ~25 min");
    expect(targetLine({ minutes: 65, km: 10 }, "Long run")).toBe("10 km · about 65 min at your pace");
    expect(targetLine({ minutes: 25 }, "Easy run")).toBe("~25 min · easy pace, you can talk");
    expect(targetLine({ minutes: 20 }, "Steady run")).toBe("~20 min");
  });

  it("Log it's well starts with the brisk walk", () => {
    expect(logWell(W3, "Run / walk")).toBe("5 min brisk walk, then 6 × (3 min run, 1½ min walk)");
    expect(logWell({ minutes: 25 }, "Easy run")).toBe("~25 min · easy pace, you can talk");
  });

  it("the week's session, held at the last week after it", () => {
    const workout = { weeks: [W1, W3] };
    expect(targetOf(workout, { week: 2 })).toBe(W3);
    expect(targetOf(workout, { week: 5 })).toBe(W3);
    expect(targetOf({ weeks: null }, { week: 1 })).toBeNull();
    expect(targetOf(workout, null)).toBeNull();
  });
});

describe("where the plan is", () => {
  it("the week and the session in it, a repeat, an easier week and the bike's joint", () => {
    expect(placeLine(weeks(), W3)).toBe("Week 3 of 9 · 2nd of 3");
    expect(placeLine(weeks({ done: 0, again: true }), W3)).toBe("Week 3 of 9 · 1st of 3 · again");
    expect(placeLine(weeks({ week: 4 }), { minutes: 50, easier: true })).toBe("Week 4 of 9 · 2nd of 3 · easier week");
    expect(placeLine(weeks(), W3, "knees")).toBe("Week 3 of 9 · 2nd of 3 · easy on knees");
    expect(placeLine(weeks({ week: 9, finished: "2026-12-01", again: true }), W9)).toBe("Week 9 again · keep it up");
  });

  it("Your plans' line", () => {
    const next = { block: 1, week: 1, position: 7, workout: { name: "Run / walk" } } as Parameters<typeof whereLine>[1];
    expect(whereLine({ blockWeeks: 6, weekdays: [1, 3, 6], startDate: "2026-11-30", kind: "cardio", weeks: weeks() }, next, "2026-12-16")).toBe("Week 3 of 9 · Run / walk next");
    expect(whereLine({ blockWeeks: 6, weekdays: [1, 3, 6], startDate: "2026-11-30", kind: "cardio", weeks: weeks({ week: 9, finished: "2026-12-01" }) }, next, "2026-12-16")).toBe("All 9 weeks done · Run / walk next");
  });

  it("a repeat is undoable until a session of it is done", () => {
    expect(repeatPending(weeks({ again: true, done: 0 }))).toBe(true);
    expect(repeatPending(weeks({ again: true, done: 1 }))).toBe(false);
    expect(repeatPending(weeks({ again: false, done: 0 }))).toBe(false);
    expect(repeatPending(weeks({ week: 9, again: true, done: 0, finished: "2026-12-01" }))).toBe(false);
  });

  it("Hard says the week can be done again, until they're all done", () => {
    expect(hardNote(weeks())).toBe("Hard: when week 3 is done, you can do it again.");
    expect(hardNote(weeks({ finished: "2026-12-01" }))).toBe("");
  });
});

describe("workouts done on the phone, not sent yet", () => {
  it("move the week on as the server will", () => {
    expect(withPending(weeks(), 0)).toEqual(weeks());
    expect(withPending(weeks(), 1)).toMatchObject({ week: 3, done: 2 });
    expect(withPending(weeks(), 2)).toMatchObject({ week: 4, done: 0, again: false, hard: null });
    expect(withPending(weeks({ hard: 2 }), 1).hard).toBeNull();
    const last = withPending(weeks({ week: 9, done: 2, finished: null }), 1);
    expect(last).toMatchObject({ week: 9, done: 0, again: true });
  });

  it("count only the plan's own workouts done", () => {
    const plan = { weeks: weeks(), workouts: [{ id: "run" }] };
    const pending = [
      { id: "done", plan: { workoutId: "run" } },
      { id: "skipped", plan: { workoutId: "run" }, skipped: true },
      { id: "another plan's", plan: { workoutId: "other" } },
      { id: "free", plan: null },
    ];
    expect(weeksNow(plan, pending)).toMatchObject({ week: 3, done: 2 });
    expect(weeksNow({ weeks: null, workouts: [] }, pending)).toBeNull();
  });

  it("leave out the ones the account has counted", () => {
    const plan = { weeks: weeks({ counted: ["sent"] }), workouts: [{ id: "run" }] };
    const pending = ["sent", "waiting"].map((id) => ({ id, plan: { workoutId: "run" } }));
    expect(weeksNow(plan, pending)?.done).toBe(2);
  });
});

describe("after the last week", () => {
  it("What next shows once, for a while, until Keep it up", () => {
    const days = NUMBERS.runWeeks.finishedDays;
    const done = weeks({ week: 9, finished: "2026-12-01", again: true });
    expect(showsWhatNext(done, "2026-12-01")).toBe(true);
    expect(showsWhatNext(done, `2026-12-${String(days).padStart(2, "0")}`)).toBe(true);
    expect(showsWhatNext(done, `2026-12-${String(days + 1).padStart(2, "0")}`)).toBe(false);
    expect(showsWhatNext({ ...done, kept: true }, "2026-12-02")).toBe(false);
    expect(showsWhatNext(weeks(), "2026-12-02")).toBe(false);
    expect(showsWhatNext(null, "2026-12-02")).toBe(false);
  });

  it("says how far it came, and what Keep it up repeats", () => {
    expect(doneLine(W1, W9)).toBe("From 1-minute runs to 30 minutes without a stop. What next?");
    expect(doneLine(W1, W9, true)).toBe("From 1-minute efforts to 30 minutes without a stop. What next?");
    expect(doneLine({ minutes: 25, reps: 8, on: 1 / 3, off: 1.5 }, W9)).toBe("From 20-second runs to 30 minutes without a stop. What next?");
    expect(doneLine({ minutes: 25 }, { minutes: 65, km: 10 })).toBe("Up to 10 km. What next?");
    expect(doneLine(null, null)).toBe("What next?");
    expect(keepLine({ of: 9, per: 3 }, [W9])).toBe("Week 9 repeats: a 30-minute run, 3 times a week");
    expect(keepLine({ of: 9, per: 3 }, [W9], true)).toBe("Week 9 repeats: a 30-minute ride, 3 times a week");
    expect(keepLine({ of: 8, per: 3 }, [{ minutes: 25 }, { minutes: 20 }, { minutes: 65, km: 10 }])).toBe("Week 8 repeats, 3 times a week");
  });
});

describe("week by week", () => {
  it("one workout: its run each week and its time", () => {
    const rows = weekRows([{ name: "Run / walk", weeks: [W1, W3] }, { name: "Run / walk", weeks: [W1, W3] }]);
    expect(rows).toEqual([
      { week: 1, words: "8 × (1 min run, 2 min walk)", minutes: 29, easier: false },
      { week: 2, words: "6 × (3 min run, 1½ min walk)", minutes: 32, easier: false },
    ]);
  });

  it("several workouts: their times in a line, a distance last, easier weeks marked", () => {
    const rows = weekRows([
      { name: "Easy run", weeks: [{ minutes: 25 }, { minutes: 25, easier: true }] },
      { name: "Steady run", weeks: [{ minutes: 20 }, { minutes: 20, easier: true }] },
      { name: "Long run", weeks: [{ minutes: 40 }, { minutes: 65, km: 10, easier: true }] },
    ]);
    expect(rows.map((row) => plain(row.words))).toEqual(["Easy 25 · Steady 20 · Long 40 min", "Easier: Easy 25′ · Steady 20′ · Long 10 km"]);
    // A label keeps its time, and a distance its unit, when the line wraps.
    expect(rows[1].words).toContain("Long\u00a010\u00a0km");
    expect(rows.every((row) => row.minutes === 0)).toBe(true);
  });

  it("the time range, and long runs past your time aren't cut", () => {
    const tenK = [
      { name: "Easy run", weeks: [{ minutes: 25 }] },
      { name: "Long run", weeks: [{ minutes: 40 }, { minutes: 65 }, { minutes: 65, km: 10 }] },
    ];
    expect(minutesRange(tenK)).toBe("25–65 min");
    expect(minutesRange([])).toBe("");
    expect(longNote(tenK, 45)).toBe("Long runs reach 65 min by week 2, past your usual 45. They aren't cut: the long run is what builds to 10 km.");
    expect(longNote(tenK, 70)).toBe("");
    expect(longNote([{ name: "Run / walk", weeks: [W1, { minutes: 50 }] }], 45)).toBe("Run / walk sessions reach 50 min by week 2, past your usual 45. They aren't cut: the time is what the plan builds.");
  });
});

describe("a distance in Log it", () => {
  it("goes on a run's or a ride's exercise, nothing else's", () => {
    expect(isRunName("Run / walk")).toBe(true);
    expect(isRunName("Easy run on the bike")).toBe(false);
    expect(distanceExercise("Run / walk")).toBe(NUMBERS.life.runs[0]);
    expect(distanceExercise("Long run")).toBe(NUMBERS.life.runs[0]);
    expect(distanceExercise("Easy run on the bike")).toBe(NUMBERS.life.bike);
    expect(distanceExercise("Run / walk", { bike: true })).toBe(NUMBERS.life.bike);
    expect(distanceExercise("Evening ride")).toBe("bicycling");
    expect(distanceExercise("Hips and back")).toBeNull();
  });
});

describe("Plan history", () => {
  const history = (over: Partial<PlanHistory> = {}): PlanHistory => ({
    id: "p", name: "Start running", kind: "cardio", split: "custom", source: "library", status: "active", startDate: "2026-11-30", endedOn: null, endReason: null,
    versions: [{
      number: 1, fromDate: "2026-11-30", fromPosition: 1, reason: "started", workoutId: null,
      content: { goal: "fitness", split: "full", weekdays: [1, 3, 6], minutes: 45, workouts: [{ id: "run", name: "Run / walk", exercises: [], weeks: Array.from({ length: 9 }, () => W3) }] } as unknown as PlanHistory["versions"][number]["content"],
    }],
    events: [], blocks: [], sessions: [], ...over,
  });
  const nameOf = (id: string) => id;

  it("a row as each week is done, a repeat, and all the weeks done", () => {
    const rows = historyRows(history({
      weeks: [
        { week: 1, on: "2026-12-04", sessions: 3, hard: 0, again: false },
        { week: 2, on: "2026-12-09", sessions: 3, hard: 1, again: false },
        { week: 2, on: "2026-12-14", sessions: 3, hard: 0, again: true },
        { week: 9, on: "2027-01-30", sessions: 3, hard: 0, again: false },
      ],
      events: [{ kind: "weekAgain", on: "2026-12-10", position: 7, detail: "2" }, { kind: "weeksKept", on: "2027-02-01", position: null, detail: null }],
    }), { nameOf });
    const titles = rows.map((row) => `${row.title} | ${row.line}`);
    expect(titles).toEqual([
      "Keep it up | Week 9 goes on repeating",
      "All 9 weeks done | 3 sessions",
      "Week 2 done again | 3 sessions",
      "Week 2 again | Its sessions start over",
      "Week 2 done | 3 sessions · 1 felt hard",
      "Week 1 done | 3 sessions",
      "Started from the library | " + rows.at(-1)!.line,
    ]);
  });
});

// An imported plan's weeks (step C3c): run/walk pieces, the plan's own words, sessions added to a short week, the race.
describe("an imported plan's weeks", () => {
  const mixed: RunTarget = { minutes: 27, warmUp: 5, parts: [{ run: 3, walk: 1.5 }, { run: 5, walk: 2.5 }, { run: 3, walk: 1.5 }, { run: 5 }] };
  const twice: RunTarget = { minutes: 23, warmUp: 5, reps: 2, parts: [{ run: 1.5, walk: 1.5 }, { run: 3, walk: 3 }] };
  const tempo: RunTarget = { minutes: 45, words: "10 min easy, 25 min at half-marathon pace, 10 min easy" };
  const added: RunTarget = { minutes: 15, added: true };
  const race: RunTarget = { minutes: 137, km: 21.1, race: true };

  it("words each session", () => {
    expect(runWords(mixed)).toBe("run 3 · walk 1½ · run 5 · walk 2½ · run 3 · walk 1½ · run 5 min");
    expect(runWords(twice)).toBe("2 × (run 1½ · walk 1½ · run 3 · walk 3 min)");
    expect(runWords(twice, true)).toBe("2 × (hard 1½ · easy 1½ · hard 3 · easy 3 min)");
    expect(runWords({ minutes: 20, reps: 5, parts: [{ run: 0.5, walk: 1 }, { run: 0.33, walk: 2 }] })).toBe("5 × (run ½ min · walk 1 min · run 20 s · walk 2 min)");
    expect(runWords(tempo)).toBe(tempo.words);
    expect(runWords(race)).toBe("21.1 km race");
    expect(timeWords(89)).toBe("89 min");
    expect(timeWords(116)).toBe("1 h 56");
    expect(timeWords(125)).toBe("2 h 05");
  });

  it("Up next's line for each", () => {
    expect(targetLine(mixed, "Run 2")).toBe("run 3 · walk 1½ · run 5 · walk 2½ · run 3 · walk 1½ · run 5 min · ~27 min");
    expect(targetLine(tempo, "Tempo run")).toBe("10 min easy, 25 min at half-marathon pace, 10 min easy · ~45 min");
    expect(targetLine(added, "Easy run 2")).toBe("~15 min · easy pace, you can talk · added this week");
    expect(targetLine(race, "Long run")).toBe("21.1 km race · about 2 h 17 at your pace");
    expect(targetLine({ minutes: 116, km: 18 }, "Long run")).toBe("18 km · about 1 h 56 at your pace");
  });

  it("What next's line from run/walk pieces to a steady run", () => {
    expect(doneLine({ minutes: 25, warmUp: 5, parts: [{ run: 1, walk: 1.5 }] }, { minutes: 35, warmUp: 5 })).toBe("From 1-minute runs to 30 minutes without a stop. What next?");
    expect(doneLine({ minutes: 25 }, tempo)).toBe("What next?");
  });

  it("Week by week: one line a week, its time and its sessions", () => {
    const rows = checkWeeks([
      { name: "Easy run", weeks: [{ minutes: 30 }, { minutes: 25, easier: true }, { minutes: 20, easier: true }] },
      { name: "Tempo run", weeks: [tempo, { minutes: 30 }, { minutes: 15, added: true, easier: true }] },
      { name: "Long run", weeks: [{ minutes: 65, km: 10 }, { minutes: 50, km: 8, easier: true }, { ...race, easier: true }] },
    ]);
    expect(rows.map((row) => [row.week, plain(row.words), row.time])).toEqual([
      [1, "Easy 30′ · Tempo 45′ · Long 10 km", "30–65"],
      [2, "Easier: Easy 25′ · Tempo 30′ · Long 8 km", "25–50"],
      [3, "Easier: Easy 20′ · Tempo 15′ · Long 21.1 km", "15–137"],
    ]);
    expect(rows[0].sessions).toEqual([
      { name: "Easy run", words: "30 min run", note: "", minutes: 30 },
      { name: "Tempo run", words: tempo.words, note: "", minutes: 45 },
      { name: "Long run", words: "10 km", note: "About 65 min at your pace", minutes: 65 },
    ]);
    expect(rows[2].sessions.map((item) => item.note)).toEqual(["", "Added: the plan has 2 runs this week", "The race: about 2 h 17 at your pace"]);
    const walk = checkWeeks([{ name: "Run / walk", weeks: [twice] }])[0];
    expect(walk).toMatchObject({ words: "2 × (run 1½ · walk 1½ · run 3 · walk 3 min)", time: "~23" });
    expect(walk.sessions[0].words).toBe("5 min brisk walk, then 2 × (run 1½ · walk 1½ · run 3 · walk 3 min)");
  });

  it("names alike read Each run different; Each's range leaves the race out, in hours past 90", () => {
    expect(weekRows([{ name: "Run 1", weeks: [mixed] }, { name: "Run 2", weeks: [twice] }])[0].words).toBe("Each run different");
    expect(eachRange([{ weeks: [{ minutes: 20 }, { minutes: 45 }] }])).toBe("~20–45 min");
    expect(eachRange([{ weeks: [{ minutes: 20 }, { minutes: 116 }, race] }])).toBe("~20 min–1 h 56");
    expect(eachRange([{ weeks: [{ minutes: 30 }] }])).toBe("~30 min");
    expect(eachRange([{ weeks: null }])).toBe("");
  });

  it("finds the race it ends with", () => {
    expect(endsWithRace([{ weeks: [{ minutes: 30 }] }, { weeks: [{ minutes: 60 }, race] }])).toEqual({ week: 2, km: 21.1, workout: 1 });
    expect(endsWithRace([{ weeks: [{ minutes: 30 }] }])).toBeNull();
  });

  it("the long run past your time leaves the race out, in hours", () => {
    expect(longNote([{ name: "Long run", weeks: [{ minutes: 65, km: 10 }, { minutes: 116, km: 18 }, race] }], 60))
      .toBe("Long runs reach 1 h 56 by week 2, past your usual 60. They aren't cut: the long run is what builds to 21.1 km.");
    expect(longNote([{ name: "Long run", weeks: [{ minutes: 50 }, race] }], 60)).toBe("");
  });

  it("What next for a plan with no next: the library's that runs further", () => {
    const fit = (km: number | null) => ({ workouts: [{ weeks: [{ minutes: 60, km }] }] });
    const library = [
      { name: "Start running", kind: "cardio", level: "new", fit: fit(null) },
      { name: "Strength base", kind: "gym", level: "some", fit: { workouts: [] } },
      { name: "10K base", kind: "cardio", level: "some", fit: fit(10) },
    ];
    expect(buildsOn([{ weeks: [{ minutes: 30 }] }], library)?.name).toBe("10K base");
    expect(buildsOn([{ weeks: [{ minutes: 40, km: 5 }] }], library)?.name).toBe("10K base");
    expect(buildsOn([{ weeks: [race] }], library)).toBeNull();
    expect(pickLine(library[2])).toBe("10K base builds on it, or one you imported");
    expect(pickLine(null)).toBe("Ours, or one you imported");
  });
});
