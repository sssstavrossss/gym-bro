import { describe, expect, it } from "vitest";
import {
  acrossFoot, acrossNext, acrossRows, acrossWorkout, editorNote, exerciseAcrossLine, fewerLine, giveLine, mainLine, offsOf, setsOffAWeek, setsOffIn,
  type PlanAcross,
} from "../src/lib/across";
import { withLine } from "../src/lib/blockReview";
import type { PlanExercise, PlanWorkout, UpNext } from "../src/lib/plan";
import { estimateMinutes } from "../src/lib/planEdit";
import { volumeAim } from "../src/lib/priorities";
import { NUMBERS } from "../src/lib/trainingNumbers";

// Sets counted across plans (docs/training.md → Plans side by side → Sets counted across plans): the server's `across`
// on the plan that gives way, applied to its next workout and worded for its page, its workouts, the editor and Up next.

const ex = (exerciseId: string, sets = 3, over: Partial<PlanExercise> = {}): PlanExercise => ({ exerciseId, sets, repMin: 8, repMax: 12, seconds: null, restSeconds: 90, ...over });
const workout = (id: string, name: string, exercises: PlanExercise[]): PlanWorkout => ({ id, name, minutes: 55, exercises });

const lowerA = workout("la", "Lower A", [ex("barbell-squat", 4), ex("romanian-deadlift"), ex("leg-press"), ex("leg-extensions"), ex("seated-leg-curl")]);
const lowerB = workout("lb", "Lower B", [ex("barbell-deadlift"), ex("split-squat"), ex("barbell-hip-thrust"), ex("standing-calf-raises", 4)]);
const upperA = workout("ua", "Upper A", [ex("barbell-bench-press-medium-grip", 4), ex("bent-over-barbell-row", 4)]);
const workouts = [upperA, lowerA, lowerB];
const names: Record<string, string> = {
  "barbell-squat": "Back Squat", "romanian-deadlift": "Romanian Deadlift", "leg-press": "Leg Press", "leg-extensions": "Leg Extension",
  "seated-leg-curl": "Seated Leg Curl", "barbell-deadlift": "Deadlift", "split-squat": "Split Squat", "barbell-hip-thrust": "Hip Thrust",
  "standing-calf-raises": "Standing Calf Raise", "front-barbell-squat": "Front Squat",
};
const nameOf = (id: string) => names[id] ?? id;

/** Upper / Lower giving way to Hyrox: Leg Extension out, Split Squat a set fewer, Seated Leg Curl a set fewer. */
const across = (over: Partial<PlanAcross> = {}): PlanAcross => ({
  with: ["hyrox"],
  aim: { low: 10, high: 14 },
  muscles: [
    { muscle: "quads", before: 13, here: 7, there: 9.5, reason: "keep" },
    { muscle: "hamstrings", before: 10.5, here: 9.5, there: 4 },
    { muscle: "glutes", before: 9, here: 8.5, there: 7 },
  ],
  off: [
    { workout: "la", exerciseId: "leg-extensions", sets: 3, muscle: "quads" },
    { workout: "lb", exerciseId: "split-squat", sets: 1, muscle: "quads" },
    { workout: "la", exerciseId: "seated-leg-curl", sets: 1, muscle: "hamstrings" },
  ],
  ...over,
});

const next = (over: Partial<UpNext> = {}): UpNext => ({
  workout: lowerA, position: 1, turnId: lowerA.id, turns: { order: [lowerA.id], lastPosition: 0, last: lowerA.id, instead: {} },
  block: 1, week: 2, rir: 2, usualRir: 2, lighter: false, early: false, easing: false,
  after: { rir: 2, usualRir: 2, lighter: false, easing: false }, ...over,
});
const names3 = { plan: "Upper / Lower", others: "Hyrox", stationsMain: true };

describe("sets off", () => {
  it("adds up each workout's sets off, and a week's by how often the workout comes round", () => {
    expect([...offsOf(across(), "la")]).toEqual([["leg-extensions", 3], ["seated-leg-curl", 1]]);
    expect(setsOffIn(across(), "la")).toBe(4);
    expect(setsOffIn(across(), "ua")).toBe(0);
    expect(setsOffIn(null, "la")).toBe(0);
    // Three workouts on three days: once a week; on four days, a third more, rounded.
    expect(setsOffAWeek(across(), { weekdays: [0, 2, 4], workouts })).toBe(5);
    expect(setsOffAWeek(across(), { weekdays: [0, 1, 3, 4], workouts })).toBe(7);
    expect(setsOffAWeek(across({ off: [] }), { weekdays: [0, 2, 4], workouts })).toBe(0);
  });
});

describe("the next workout beside the other plans", () => {
  it("takes the sets off, leaves out what has none left, and works the time out again", () => {
    const got = acrossNext(next(), across(), 60, "Hyrox")!;
    expect(got.workout.exercises.map((item) => `${item.exerciseId} ${item.sets}`)).toEqual([
      "barbell-squat 4", "romanian-deadlift 3", "leg-press 3", "seated-leg-curl 2",
    ]);
    expect(got.workout.minutes).toBe(estimateMinutes(got.workout.exercises, 60));
    expect(got.workout.minutes).toBeLessThan(estimateMinutes(lowerA.exercises, 60));
    expect(got.across).toEqual({ sets: 4, dropped: ["leg-extensions"], with: "Hyrox" });
    expect(fewerLine(got)).toBe("4 sets fewer with Hyrox");
    expect(fewerLine({ across: { sets: 1, dropped: [], with: "Hyrox and Running" } })).toBe("1 set fewer with Hyrox and Running");
    expect(fewerLine(next())).toBe("");
  });

  it("gives nothing up in a lighter week, a workout with nothing off, or with no across", () => {
    const lighter = next({ lighter: true });
    expect(acrossNext(lighter, across(), 60, "Hyrox")).toBe(lighter);
    const upper = next({ workout: upperA });
    expect(acrossNext(upper, across(), 60, "Hyrox")).toBe(upper);
    const plain = next();
    expect(acrossNext(plain, null, 60, "Hyrox")).toBe(plain);
    expect(acrossNext(null, across(), 60, "Hyrox")).toBeNull();
  });

  it("starts from the week's sets, the block's steps added", () => {
    const growing = workout("la", "Lower A", [ex("barbell-squat", 4), ex("leg-press", 3, { grow: 1 })]);
    const off = across({ off: [{ workout: "la", exerciseId: "leg-press", sets: 1, muscle: "quads" }] });
    const got = acrossNext(next({ workout: growing, week: 5, stepWeeks: [3, 5] }), off, 60, "Hyrox")!;
    // 3 sets, 2 steps reached: 5, one off.
    expect(got.workout.exercises[1]).toMatchObject({ sets: 4, grow: 0 });
  });

  it("makes the next exercise start a superset whose first is left out", () => {
    const supers = workout("la", "Lower A", [ex("barbell-squat", 4), ex("leg-extensions", 2), ex("seated-leg-curl", 3, { superset: true }), ex("standing-calf-raises", 3, { superset: true })]);
    const off = across({ off: [{ workout: "la", exerciseId: "leg-extensions", sets: 2, muscle: "quads" }] });
    const got = acrossNext(next({ workout: supers }), off, 60, "Hyrox")!;
    expect(got.workout.exercises.map((item) => `${item.exerciseId}${item.superset ? " +" : ""}`)).toEqual(["barbell-squat", "seated-leg-curl", "standing-calf-raises +"]);
  });

  it("shows a workout on its plan's page as it runs: fewer sets, the left-out ones gone", () => {
    const shown = acrossWorkout(lowerA, across(), 60);
    expect(shown.exercises.map((item) => `${item.exerciseId} ${item.sets}`)).toEqual(["barbell-squat 4", "romanian-deadlift 3", "leg-press 3", "seated-leg-curl 2"]);
    expect(acrossWorkout(upperA, across(), 60)).toBe(upperA);
  });
});

describe("the plan's page", () => {
  it("lists each muscle with the other plans, what came off for it, and why it's still over", () => {
    const rows = acrossRows(across(), workouts, names3, nameOf);
    expect(rows.map((row) => `${row.label} ${row.total} · ${row.here} here + ${row.there}`)).toEqual([
      "Quads 17 · 7 here + 9.5", "Hamstrings 14 · 9.5 here + 4", "Glutes 16 · 8.5 here + 7",
    ]);
    expect(rows[0]).toMatchObject({
      still: true,
      changes: "Leg Extension 3 → 0 · Split Squat 3 → 2",
      stillLine: "Still over: a set less would take this plan under 6, the least a plan keeps for a muscle. The stations in Hyrox count, so legs get a lot.",
    });
    expect(rows[1]).toMatchObject({ still: false, changes: "Seated Leg Curl 3 → 2", stillLine: "", sideLine: "" });
    // Glutes came down with the others' changes, with none of its own.
    expect(rows[2]).toMatchObject({ still: true, changes: "", sideLine: "" });
    const down = acrossRows(across({ muscles: [{ muscle: "glutes", before: 9, here: 6.5, there: 7 }] }), workouts, names3, nameOf);
    expect(down[0].sideLine).toBe("Down with the changes above: they help it too.");
  });

  it("says why it's still over, by what's left", () => {
    const why = (reason: string, ids: string[] | null = null) =>
      acrossRows(across({ muscles: [{ muscle: "quads", before: 13, here: 12, there: 9.5, reason, ids }] }), workouts, names3, nameOf)[0].stillLine;
    expect(why("priority")).toBe("A priority in Upper / Lower, so it keeps its sets.");
    expect(why("first", ["barbell-squat"])).toBe("Still over: the rest is Back Squat, its workout's first lift, which keeps its sets.");
    expect(why("first", ["barbell-squat", "barbell-deadlift"])).toBe("Still over: the rest is Back Squat and Deadlift, each its workout's first lift, which keeps its sets.");
    expect(why("helps", ["barbell-hip-thrust", "romanian-deadlift"])).toBe("Still over: the rest is half sets where it only helps, in Hip Thrust and Romanian Deadlift.");
    expect(why("stations", ["split-squat"])).toBe("Still over: the rest is Split Squat, stations and circuits, which keep their sets.");
    expect(why("others", ["leg-press"])).toBe("Still over: the rest is Leg Press, which other muscles need to keep 6 a week.");
    // Legs aren't the stations' when the main plan isn't Hyrox.
    expect(acrossRows(across(), workouts, { ...names3, stationsMain: false }, nameOf)[0].stillLine).toBe("Still over: a set less would take this plan under 6, the least a plan keeps for a muscle.");
    // At the least itself.
    expect(why("keep")).toBe("Still over: a set less would take this plan under 6, the least a plan keeps for a muscle. The stations in Hyrox count, so legs get a lot.");
    expect(acrossRows(across({ muscles: [{ muscle: "chest", before: 9, here: 6, there: 9, reason: "keep" }] }), workouts, names3, nameOf)[0].stillLine).toBe("Still over: this plan keeps 6, the least a plan keeps for a muscle.");
    // Nothing given up at all: the foot line says why instead.
    expect(acrossRows(across({ off: [] }), workouts, names3, nameOf)[0].stillLine).toBe("");
  });

  it("names the workout when one exercise gives sets up in two", () => {
    const twice = across({
      muscles: [{ muscle: "quads", before: 13, here: 9, there: 9.5 }],
      off: [{ workout: "la", exerciseId: "leg-press", sets: 1, muscle: "quads" }, { workout: "lb", exerciseId: "leg-press", sets: 1, muscle: "quads" }],
    });
    const withPress = [lowerA, workout("lb", "Lower B", [ex("barbell-deadlift"), ex("leg-press")])];
    expect(acrossRows(twice, withPress, names3, nameOf)[0].changes).toBe("Leg Press (Lower A) 3 → 2 · Leg Press (Lower B) 3 → 2");
  });

  it("ends with who gives way and what brings the sets back", () => {
    const words = { ...names3, main: "Hyrox" };
    expect(acrossFoot(across(), words, false)).toBe("Hyrox is your main plan, so Upper / Lower gives the sets up, accessories first, never a workout's first lift. Ending Hyrox, or making this plan main, brings them back.");
    const hyrox = { plan: "Hyrox", others: "Upper / Lower", stationsMain: false, main: "Upper / Lower" };
    expect(acrossFoot(across(), hyrox, true)).toBe("Upper / Lower is your main plan, so Hyrox gives the sets up from its strength work, never a station or a workout's first lift. Making Hyrox main lets Upper / Lower give way instead.");
    expect(acrossFoot(across({ off: [] }), hyrox, true)).toBe("Upper / Lower is your main plan, so Hyrox gives way, but nothing in it can: stations are the race, each workout's first lift keeps its sets, and it keeps at least 6 for each muscle. Making Hyrox main lets Upper / Lower give sets up instead.");
  });

  it("says on each workout what gives way in it", () => {
    expect(giveLine(lowerA, across(), "Hyrox", nameOf)).toBe("With Hyrox: Leg Extension left out · Seated Leg Curl 2 sets");
    expect(giveLine(lowerB, across(), "Hyrox", nameOf)).toBe("With Hyrox: Split Squat 2 sets");
    expect(giveLine(upperA, across(), "Hyrox", nameOf)).toBe("");
  });

  it("gives the main plan a line about the plan giving way to it", () => {
    const giver = { name: "Upper / Lower", weekdays: [0, 2, 4], workouts };
    expect(mainLine(across(), giver)).toEqual({ title: "Upper / Lower gives up 5 sets a week", sub: "So quads and hamstrings aren't counted twice." });
    expect(mainLine(across({ off: [] }), { ...giver, name: "Hyrox" })).toEqual({ title: "Sets a week with Hyrox", sub: "Quads, Hamstrings and Glutes go over 14: see why." });
    expect(mainLine(across({ muscles: [] }), giver)).toBeNull();
  });
});

describe("the workout editor", () => {
  it("notes the sets fewer, and that what's set here stays", () => {
    const words = { others: "Hyrox", main: "Hyrox", stationsMain: true };
    expect(editorNote(across(), "la", words)).toEqual({
      title: "4 sets fewer while Hyrox runs",
      sub: "Hyrox is your main plan, and its stations work the same legs. What you set here stays, and comes back when Hyrox ends.",
    });
    expect(editorNote(across(), "la", { ...words, stationsMain: false })?.sub).toBe("Hyrox is your main plan, and it works the same muscles. What you set here stays, and comes back when Hyrox ends.");
    expect(editorNote(across(), "ua", words)).toBeNull();
    expect(editorNote(null, "la", words)).toBeNull();
  });

  it("says under each exercise what it does while the other plan runs", () => {
    expect(exerciseAcrossLine(3, 3, "Hyrox")).toBe("Left out while Hyrox runs");
    expect(exerciseAcrossLine(3, 1, "Hyrox")).toBe("2 sets while Hyrox runs");
    expect(exerciseAcrossLine(2, 1, "Hyrox")).toBe("1 set while Hyrox runs");
    expect(exerciseAcrossLine(3, 0, "Hyrox")).toBe("");
  });
});

describe("aims and the block review", () => {
  it("reads the aims from the shared numbers", () => {
    expect(volumeAim("new")).toEqual(NUMBERS.volume.aims.new);
    expect(volumeAim("experienced")).toEqual({ low: 14, high: 18 });
    expect(volumeAim(null)).toEqual({ low: 10, high: 14 });
    const numbers = { ...NUMBERS, volume: { aims: { ...NUMBERS.volume.aims, some: { low: 9, high: 13 } } } };
    expect(volumeAim("some", numbers)).toEqual({ low: 9, high: 13 });
  });

  it("names the other plans a block's sets a week count", () => {
    expect(withLine(["Hyrox"])).toBe("Counts Hyrox's sets too, over the same weeks.");
    expect(withLine(["Hyrox", "Running"])).toBe("Counts the sets of Hyrox and Running too, over the same weeks.");
    expect(withLine([])).toBe("");
  });
});
