import { describe, expect, it } from "vitest";
import blockCases from "../../shared/plan-blocks.cases.json";
import setCases from "../../shared/plan-sets.cases.json";
import turnCases from "../../shared/plan-turns.cases.json";
import {
  blockAt,
  dayExercises,
  kindDays,
  kindGoal,
  PLAN_KINDS,
  answersOf,
  blockNote,
  dayNames,
  eachMinutes,
  dayLabel,
  defaultAnswers,
  easeInFor,
  nextLine,
  targetLine,
  targetOf,
  upNext,
  lighterOffer,
  droppingLine,
  weekdayOf,
  returnChoices,
  returnLine,
  weekLine,
  weekRir,
  weekSets,
  workoutSets,
  type PlanExercise,
  planLine,
  projectDays,
  prescription,
  previewSummary,
  splitFor,
  splitsFor,
  clockLabel,
  finisherOf,
  stepMinutes,
  toggled,
  workoutLine,
  type Plan,
  type PlanWorkout,
  type UpNext,
} from "../src/lib/plan";
import { mergeOrder, type PlanTurns } from "../src/lib/turns";

const workout = (name: string, sets: number[], minutes = 50): PlanWorkout => ({
  id: name,
  name,
  minutes,
  exercises: sets.map((count, index) => ({ exerciseId: `e${index}`, sets: count, repMin: 6, repMax: 10, seconds: null, restSeconds: 120 })),
});

describe("plan setup", () => {
  it("starts with three days, an hour and a full gym", () => {
    expect(defaultAnswers()).toEqual({
      goal: "muscle", weekdays: [0, 2, 4], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], easeIn: null, split: null, warmUp: false, coolDown: false, lighterWeek: true,
    });
  });

  it("gives Hyrox its own split, and the others don't take it", () => {
    expect(splitFor(2, "hyrox")).toBe("hyrox");
    expect(splitFor(5, "hyrox")).toBe("hyrox");
    expect(splitsFor("hyrox").map((item) => item.id)).toEqual(["custom", "hyrox"]);
    expect(splitsFor("muscle").map((item) => item.id)).not.toContain("hyrox");
    expect(splitsFor("muscle").map((item) => item.id)).toContain("custom");
  });

  it("picks the split from the days, as the server does", () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((days) => splitFor(days))).toEqual([
      "full_body", "full_body", "full_body", "upper_lower", "ppl_upper_lower", "push_pull_legs", "push_pull_legs",
    ]);
  });

  it("eases in for New and for anyone going easy on an area, unless switched", () => {
    const answers = defaultAnswers();
    expect(easeInFor(answers)).toBe(false);
    expect(easeInFor({ ...answers, experience: "new" })).toBe(true);
    expect(easeInFor({ ...answers, goEasy: ["knees"] })).toBe(true);
    expect(easeInFor({ ...answers, goEasy: ["knees"], easeIn: false })).toBe(false);
    expect(easeInFor({ ...answers, easeIn: true })).toBe(true);
  });

  it("steps the time by five, from 10 to 120", () => {
    expect(stepMinutes(60, 5)).toBe(65);
    expect(stepMinutes(10, -5)).toBe(10);
    expect(stepMinutes(120, 5)).toBe(120);
  });

  it("toggles an item and keeps the list in its own order", () => {
    const order = [0, 1, 2, 3, 4, 5, 6];
    expect(toggled([4, 0], 2, order)).toEqual([0, 2, 4]);
    expect(toggled([0, 2, 4], 2, order)).toEqual([0, 4]);
  });

  it("copies a saved plan's answers without sharing its lists", () => {
    const plan: Plan = {
      id: "p", goal: "strength", weekdays: [1, 3], minutes: 45, experience: "new", equipment: ["dumbbells"], goEasy: ["wrists"],
      easeIn: true, split: "full_body", warmUp: false, coolDown: true, blockWeeks: 6, startDate: "2026-11-25", updatedAt: "", workouts: [], lastPosition: null,
    };
    const answers = answersOf(plan);
    expect(answers).toEqual({ goal: "strength", weekdays: [1, 3], minutes: 45, experience: "new", equipment: ["dumbbells"], goEasy: ["wrists"], easeIn: true, split: "full_body", warmUp: false, coolDown: true, lighterWeek: true, priorities: [] });
    answers.weekdays.push(5);
    expect(plan.weekdays).toEqual([1, 3]);
  });
});

describe("plan lines", () => {
  it("sums a workout", () => {
    expect(workoutLine(workout("Upper A", [3, 3, 3, 3, 3, 1], 55))).toBe("6 exercises · 16 sets · ~55 min");
    expect(workoutLine(workout("Tiny", [1], 5))).toBe("1 exercise · 1 set · ~5 min");
  });

  it("sums the plan", () => {
    expect(planLine({ goal: "muscle", split: "upper_lower", weekdays: [0, 1, 3, 4], minutes: 60 })).toBe("Muscle · Upper / Lower · 4 days · 60 min");
    expect(planLine({ goal: "fitness", split: "full_body", weekdays: [2], minutes: 30 })).toBe("Fitness · Full body · 1 day · 30 min");
    expect(planLine({ goal: "hyrox", split: "hyrox", weekdays: [0, 2, 4], minutes: 45 })).toBe("Hyrox · 3 days · 45 min");
  });

  it("counts a circuit in rounds", () => {
    const stations: PlanWorkout = {
      id: "s", name: "Stations A", minutes: 45,
      exercises: [
        { exerciseId: "run", sets: 2, repMin: null, repMax: null, seconds: null, restSeconds: 0, metres: 1000, format: "for_time" },
        { exerciseId: "skierg", sets: 2, repMin: null, repMax: null, seconds: null, restSeconds: 0, metres: 500, superset: true },
        { exerciseId: "wall-ball", sets: 2, repMin: 20, repMax: 20, seconds: null, restSeconds: 0, superset: true },
      ],
    };
    expect(workoutLine(stations)).toBe("3 exercises · 2 rounds · ~45 min");
    // A kettlebell finisher counts its minutes, not its sets.
    const finished: PlanWorkout = {
      ...workout("Full body A", [3, 3, 3], 45),
      exercises: [
        ...workout("x", [3, 3, 3]).exercises,
        { exerciseId: "kettlebell-swing", sets: 10, repMin: 15, repMax: 15, seconds: null, restSeconds: 0, format: "emom", minutes: 10 },
        { exerciseId: "pushups", sets: 10, repMin: 5, repMax: 5, seconds: null, restSeconds: 0, superset: true },
      ],
    };
    expect(workoutLine(finished)).toBe("5 exercises · 9 sets + EMOM 10 min · ~45 min");
    expect(finisherOf(finished)).toEqual({ at: 3, label: "EMOM 10 min" });
    expect(clockLabel({ format: "amrap", minutes: 8 })).toBe("AMRAP 8 min");
    expect(weekLine({ week: 2, rir: 2, lighter: false, workout: finished }, 6)).toBe("Week 2 of 6 · 2 reps in reserve");
    // Done on the clock, so no reps in reserve.
    expect(weekLine({ week: 1, rir: 3, lighter: false, workout: stations }, 6)).toBe("Week 1 of 6");
    expect(weekLine({ week: 1, rir: 3, lighter: false, workout: workout("Upper A", [3]) }, 6)).toBe("Week 1 of 6 · 3 reps in reserve");
  });

  it("sums the preview with rounded averages", () => {
    const summary = previewSummary({
      split: "upper_lower", easeIn: false, warmUp: false, coolDown: false, blockWeeks: 6,
      workouts: [workout("Upper A", [3, 3, 3, 3, 3]), workout("Lower A", [3, 3, 3, 3]), workout("Upper B", [3, 3, 3, 3, 3]), workout("Lower B", [3, 3, 3, 3, 3])],
    });
    expect(summary).toEqual({
      title: "Upper / Lower, 4 workouts in turn",
      line: "About 5 exercises and 14 sets each · 6-week blocks, lighter week on",
    });
    expect(previewSummary({ split: "full_body", easeIn: false, warmUp: false, coolDown: false, blockWeeks: 6, workouts: [workout("A", [3])] }, false).line)
      .toBe("About 1 exercises and 3 sets each · 6-week blocks, lighter week off");
  });

  it("writes sets and reps, or seconds for a hold", () => {
    expect(prescription({ exerciseId: "a", sets: 3, repMin: 6, repMax: 10, seconds: null, restSeconds: 120 })).toBe("3 × 6–10");
    expect(prescription({ exerciseId: "b", sets: 3, repMin: null, repMax: null, seconds: 45, restSeconds: 60 })).toBe("3 × 45 s");
    expect(prescription({ exerciseId: "c", sets: 2, repMin: null, repMax: null, seconds: null, restSeconds: 60 })).toBe("2 sets");
    expect(prescription({ exerciseId: "run", sets: 4, repMin: null, repMax: null, seconds: null, restSeconds: 90, metres: 1000 })).toBe("4 × 1 km");
    expect(prescription({ exerciseId: "sled-push", sets: 2, repMin: null, repMax: null, seconds: null, restSeconds: 0, metres: 25 })).toBe("2 × 25 m");
    expect(prescription({ exerciseId: "wall-ball", sets: 3, repMin: 20, repMax: 20, seconds: null, restSeconds: 0 })).toBe("3 × 20");
  });
});

describe("up next", () => {
  const workouts = [workout("Upper A", [3, 3]), workout("Lower A", [3, 3]), workout("Upper B", [3, 3]), workout("Lower B", [4, 3, 1])];
  const plan = { workouts, weekdays: [0, 1, 3, 4], blockWeeks: 6, easeIn: false, lastPosition: null as number | null };

  it("starts at the first workout, then follows the latest done or skipped", () => {
    expect(upNext(plan)).toMatchObject({ position: 0, block: 1, week: 1, rir: 3, lighter: false });
    expect(upNext(plan)!.workout.name).toBe("Upper A");
    expect(upNext({ ...plan, lastPosition: 2 })!.workout.name).toBe("Lower B");
    expect(upNext({ ...plan, lastPosition: 3 })).toMatchObject({ position: 4, week: 2 });
    expect(upNext({ ...plan, lastPosition: 3 })!.workout.name).toBe("Upper A");
  });

  it("counts finished workouts still waiting to send, from this plan only", () => {
    const waiting = [{ workoutId: "Lower A", position: 1 }, { workoutId: "other", position: 40 }];
    expect(upNext({ ...plan, lastPosition: 0 }, waiting)!.position).toBe(2);
  });

  it("counts a week as days a week of plan workouts, not the sequence's length", () => {
    const twoDays = { ...plan, weekdays: [0, 3] };
    expect(upNext({ ...twoDays, lastPosition: 1 })).toMatchObject({ position: 2, week: 2 });
    // Six weeks of two make a block; the 13th workout starts block 2.
    expect(upNext({ ...twoDays, lastPosition: 10 })).toMatchObject({ week: 6, lighter: true, rir: 4 });
    expect(upNext({ ...twoDays, lastPosition: 11 })).toMatchObject({ block: 2, week: 1, rir: 3 });
  });

  it("steps reps in reserve from 3 to 1, then a lighter week; easing in starts at 4 in the first block only", () => {
    expect([1, 2, 3, 4, 5, 6].map((week) => weekRir(week, 6, false))).toEqual([3, 3, 2, 2, 1, 4]);
    expect([1, 2, 3, 4, 5, 6].map((week) => weekRir(week, 6, true))).toEqual([4, 3, 2, 2, 1, 4]);
    const easing = { ...plan, easeIn: true };
    expect(upNext(easing)!.rir).toBe(4);
    expect(upNext({ ...easing, lastPosition: 23 })).toMatchObject({ block: 2, week: 1, rir: 3, easing: false });
    // Half load steps in the first two weeks only.
    expect([2, 3, 7].map((lastPosition) => upNext({ ...easing, lastPosition })!.easing)).toEqual([true, true, false]);
    expect(upNext(plan)!.easing).toBe(false);
  });

  it("works every week of the block with the lighter week off", () => {
    expect([1, 2, 3, 4, 5, 6].map((week) => weekRir(week, 6, false, false))).toEqual([3, 3, 3, 2, 2, 1]);
    const off = { ...plan, lighterWeek: false };
    expect(upNext({ ...off, lastPosition: 20 })).toMatchObject({ week: 6, lighter: false, early: false, rir: 1 });
    expect(upNext({ ...off, lastPosition: 23 })).toMatchObject({ block: 2, week: 1 });
  });

  it("takes a lighter week early from where Go lighter was tapped, then starts a new block", () => {
    // Four a week; Go lighter at the 13th workout (week 4).
    const early = { ...plan, lighterPlaces: [12] };
    expect(upNext({ ...early, lastPosition: 10 })).toMatchObject({ position: 11, block: 1, week: 3, lighter: false, early: false });
    expect(upNext({ ...early, lastPosition: 11 })).toMatchObject({ position: 12, block: 1, week: 4, lighter: true, early: true, rir: 4, usualRir: 2 });
    expect(upNext({ ...early, lastPosition: 15 })).toMatchObject({ position: 16, block: 2, week: 1, lighter: false, early: false, rir: 3 });
    // The new block's own lighter week comes 6 weeks on, and so does the block after.
    expect(upNext({ ...early, lastPosition: 35 })).toMatchObject({ block: 2, week: 6, lighter: true, early: false });
    expect(upNext({ ...early, lastPosition: 39 })).toMatchObject({ block: 3, week: 1 });
    // Easing in is for the first block's first weeks: not again after an early lighter week.
    expect(upNext({ ...early, easeIn: true, lastPosition: 15 })).toMatchObject({ block: 2, easing: false, rir: 3 });
    // Before the block's own lighter week comes its hardest.
    expect(upNext({ ...early, lastPosition: 35 })).toMatchObject({ rir: 4, usualRir: 1 });
    // With the lighter week off, Go lighter still gives one.
    expect(upNext({ ...early, lighterWeek: false, lastPosition: 11 })).toMatchObject({ lighter: true, early: true });
    expect(weekLine(upNext({ ...early, lastPosition: 11 })!, 6)).toBe("Week 4 of 6 · lighter week, early");
  });

  it("knows what the same workout's next turn asks for", () => {
    // Four a week, six-week blocks: the last of week 5 comes back in the lighter week, that one in block 2's week 1.
    expect(upNext({ ...plan, lastPosition: 18 })!.after).toEqual({ rir: 4, usualRir: 1, lighter: true, easing: false });
    expect(upNext({ ...plan, lastPosition: 19 })!.after).toEqual({ rir: 3, usualRir: 3, lighter: false, easing: false });
    // After a lighter week taken early too.
    expect(upNext({ ...plan, lighterPlaces: [12], lastPosition: 11 })!.after).toEqual({ rir: 3, usualRir: 3, lighter: false, easing: false });
    expect(upNext({ ...plan, easeIn: true })!.after).toMatchObject({ rir: 3, easing: true });
  });

  it("counts a second early lighter week on from the first", () => {
    // Four a week; Go lighter at 8 (block 1's week 3), then again at 20 (block 2's week 3).
    const twice = { ...plan, lighterPlaces: [8, 20] };
    expect(upNext({ ...twice, lastPosition: 7 })).toMatchObject({ position: 8, block: 1, week: 3, early: true });
    expect(upNext({ ...twice, lastPosition: 11 })).toMatchObject({ position: 12, block: 2, week: 1, early: false });
    expect(upNext({ ...twice, lastPosition: 19 })).toMatchObject({ position: 20, block: 2, week: 3, early: true });
    expect(upNext({ ...twice, lastPosition: 23 })).toMatchObject({ position: 24, block: 3, week: 1, early: false });
  });

  // The API's PlanRecordRulesTests checks the same cases.
  it.each(blockCases.cases)("counts blocks and weeks: $about", ({ about: _, days, at, ...rest }) => {
    const shape = { ...rest, weekdays: Array.from({ length: days }, (_, day) => day), blockWeeks: 6 };
    expect(at.map(([place]) => blockAt(place as number, shape))).toEqual(at.map(([, block, week, early]) => ({ block, week, early })));
  });

  describe("whose turn it is", () => {
    const week = [0, 1, 2, 3, 4, 5, 6];
    const list = (ids: readonly string[]) => ids.map((id) => ({ id, name: id, minutes: 45, exercises: [] }));
    /** "D for C" at this place: D, in C's turn. */
    const place = (said: string, position: number) => {
      const [workoutId, turnId] = said.split(" for ");
      return { workoutId, position, ...(turnId ? { turnId } : {}) };
    };
    /** The next workouts, as Up next and the days after it list them. */
    const coming = (next: UpNext, ids: readonly string[], count: number) => {
      const days = projectDays({ workouts: list(ids), weekdays: week }, next, "2026-12-14", false, count).map((day) => day.workout.name);
      expect(next.workout.name).toBe(days[0]);
      return days;
    };

    // The API's PlanTurnsTests checks the same cases.
    it.each(turnCases.cases)("$about", ({ lists, done, edits, comes }) => {
      const has = lists[lists.length - 1].filter((id) => !id.endsWith(" gone"));
      const taken = done.map(place);
      type Given = typeof plan & { turns: Omit<PlanTurns, "lastPosition"> };
      const counted = (given: Given, sent: typeof taken): Given => {
        const { lastPosition, ...turns } = upNext(given, sent)!.turns;
        return { ...given, lastPosition, turns };
      };
      // The plan as the server keeps it, through every edit.
      let given: Given = { ...plan, workouts: list(lists[0]), turns: { order: lists[0], last: null, instead: {} } };
      lists.slice(1).forEach((ids, at) => {
        if (edits) given = counted(given, taken.slice(0, edits[at]));
        const order = mergeOrder(ids.map((id) => id.replace(" gone", "")), given.turns.order);
        given = { ...given, workouts: list(ids.filter((id) => !id.endsWith(" gone"))), turns: { ...given.turns, order } };
      });
      // The same whether the server has counted the workouts done, or the app still has them to send.
      for (let sent = edits ? edits[edits.length - 1] : 0; sent <= done.length; sent++) {
        expect(coming(upNext(counted(given, taken.slice(0, sent)), taken.slice(sent))!, has, comes.length), `${sent} sent`).toEqual(comes);
      }
    });

    it("counts a dropped workout done before the edit and still waiting to send", () => {
      // A, B and C are in, D done offline; then an edit from another phone dropped D.
      const dropped = { ...plan, workouts: list(["A", "B", "C"]), lastPosition: 2, turns: { order: ["A", "B", "C", "D"], last: "C", instead: {} } };
      expect(upNext(dropped, [{ workoutId: "D", position: 3 }])).toMatchObject({ position: 4, workout: { id: "A" } });
    });

    it("starts the sequence again with none of its workouts left", () => {
      const gone = { ...plan, workouts: list(["E", "F"]), lastPosition: 5, turns: { order: ["A", "B"], last: "B", instead: {} } };
      expect(upNext(gone)).toMatchObject({ position: 0, workout: { id: "E" } });
    });

    it("takes turns by its places on a plan from an older server", () => {
      const old = { ...plan, workouts: list(["A", "B", "C"]), lastPosition: 4 };
      expect(coming(upNext(old)!, ["A", "B", "C"], 4)).toEqual(["C", "A", "B", "C"]);
    });
  });

  it("carries on from the block and week it was in when the days a week change", () => {
    // Two a week for 14 workouts, now four.
    const changed = { ...plan, pastDays: [{ until: 14, days: 2 }] };
    expect(upNext({ ...changed, lastPosition: 13 })).toMatchObject({ position: 14, block: 2, week: 2 });
    expect(upNext({ ...changed, lastPosition: 17 })).toMatchObject({ position: 18, block: 2, week: 3 });
  });

  it("counts the blocks on after Start the block again, easing in as at the start", () => {
    const again = { ...plan, blocksBefore: 2, easeIn: true };
    expect(upNext(again)).toMatchObject({ position: 0, block: 3, week: 1, rir: 4, easing: true });
    expect(upNext({ ...again, lastPosition: 23 })).toMatchObject({ block: 4, week: 1, rir: 3, easing: false });
    expect(upNext({ ...again, lighterPlaces: [8], lastPosition: 11 })).toMatchObject({ block: 4, week: 1 });
  });

  it("offers a lighter week early when at least 2 lifts, and a third of them, dropped", () => {
    const lifts = (dropping: string[], tracked: number) => ({ blockWeeks: 6, lifts: { dropping, tracked } });
    const week = (number: number) => ({ week: number, lighter: false });
    expect(lighterOffer(lifts(["squat", "bench"], 6), week(4))).toEqual(["squat", "bench"]);
    expect(lighterOffer(lifts(["squat"], 2), week(4))).toBeNull();
    expect(lighterOffer(lifts(["squat", "bench"], 7), week(4))).toBeNull();
    expect(lighterOffer(lifts([], 0), week(4))).toBeNull();
    // Not in the block's first 2 weeks, in a lighter week, or the week before the planned one.
    expect(lighterOffer(lifts(["squat", "bench"], 3), week(2))).toBeNull();
    expect(lighterOffer(lifts(["squat", "bench"], 3), { week: 4, lighter: true })).toBeNull();
    expect(lighterOffer(lifts(["squat", "bench"], 3), week(5))).toBeNull();
    expect(lighterOffer({ ...lifts(["squat", "bench"], 3), lighterWeek: false }, week(5))).toEqual(["squat", "bench"]);
    expect(lighterOffer({ blockWeeks: 6 }, week(4))).toBeNull();
  });

  it("names the lifts that dropped", () => {
    expect(droppingLine(["Squat", "Bench press"])).toBe("Squat and Bench press dropped two sessions running");
    expect(droppingLine(["Squat", "Bench press", "Row"])).toBe("Squat, Bench press and Row dropped two sessions running");
    expect(droppingLine(["Squat", "Bench press", "Row", "Curl"])).toBe("Squat, Bench press and 2 more dropped two sessions running");
  });

  it("halves the sets in a lighter week", () => {
    const exercise = workouts[3].exercises[0];
    expect(weekSets(exercise, false)).toBe(4);
    expect(weekSets(exercise, true)).toBe(2);
    expect(weekSets(workouts[3].exercises[2], true)).toBe(1);
    expect(weekSets(workouts[0].exercises[0], true)).toBe(2);
  });

  it.each(setCases.cases)("counts a workout's sets as the shared cases do: $about", ({ exercises, week, sets, lighter = false, stepWeeks = [] }) => {
    const items = exercises.map((item, index): PlanExercise => ({ exerciseId: `lift-${index}`, repMin: 6, repMax: 10, seconds: null, restSeconds: 60, ...item } as PlanExercise));
    expect(workoutSets(items, { week, lighter, stepWeeks })).toEqual(sets);
  });

  it("lists a day's exercises in the order they're done, the warm-up and the cool-down with their own sets", () => {
    const move = (exerciseId: string, sets: number, superset = false) => ({ exerciseId, sets, repMin: 6, repMax: 10, seconds: null, restSeconds: 60, superset });
    const day = { ...workouts[0], warmUp: [move("hip-circle", 2)], exercises: [move("squat", 4, true), move("row", 3, true)], coolDown: [move("calf-stretch", 2)] } as PlanWorkout;
    const next = { ...upNext(plan)!, workout: day, lighter: true };
    expect(dayExercises(next).map((item) => [item.exercise.exerciseId, item.sets, item.part, item.joined])).toEqual([
      ["hip-circle", 2, "warmup", false], ["squat", 2, undefined, false], ["row", 2, undefined, true], ["calf-stretch", 2, "cooldown", false],
    ]);
  });

  it("writes the week and the workout", () => {
    expect(weekLine({ week: 2, rir: 3, lighter: false }, 6)).toBe("Week 2 of 6 · 3 reps in reserve");
    expect(weekLine({ week: 5, rir: 1, lighter: false }, 6)).toBe("Week 5 of 6 · 1 rep in reserve");
    expect(weekLine({ week: 6, rir: 4, lighter: true }, 6)).toBe("Week 6 of 6 · lighter week");
    const lighter = upNext({ ...plan, lastPosition: 20 })!;
    expect(lighter.lighter).toBe(true);
    expect(nextLine(lighter)).toBe("2 exercises · 4 sets");
    expect(nextLine(upNext(plan)!)).toBe("2 exercises · 6 sets · ~50 min");
    // On the clock, a lighter week counts as any other: a finisher by its minutes, a circuit by rounds.
    const lift = (exerciseId: string, over: Partial<PlanExercise> = {}): PlanExercise => ({ exerciseId, sets: 4, repMin: 6, repMax: 10, seconds: null, restSeconds: 60, ...over });
    const having = (exercises: PlanExercise[]) => ({ ...lighter, workout: { ...lighter.workout, exercises } });
    expect(nextLine(having([lift("a"), lift("b"), lift("c", { format: "emom", minutes: 10, sets: 10 }), lift("d", { superset: true, sets: 10 })]))).toBe("4 exercises · 4 sets + EMOM 10 min");
    expect(nextLine(having([lift("a", { format: "for_time" }), lift("b", { superset: true })]))).toBe("2 exercises · 2 rounds");
  });

  it("gives each exercise its target", () => {
    const target = targetOf({ exerciseId: "a", sets: 3, repMin: 6, repMax: 10, seconds: null, restSeconds: 120 }, { rir: 2, usualRir: 2 });
    expect(target).toEqual({ repMin: 6, repMax: 10, seconds: null, metres: null, rir: 2, restSeconds: 120, easing: false });
    expect(targetLine(target)).toBe("6–10 reps · 2 in reserve");
    expect(targetLine({ ...target, repMin: null, repMax: null, seconds: 45 })).toBe("45 s hold");
    expect(targetLine({ ...target, repMin: null, repMax: null, metres: 1000 })).toBe("1 km");
    expect(targetLine({ ...target, repMin: 20, repMax: 20 })).toBe("20 reps · 2 in reserve");
    expect(targetLine(targetOf({ exerciseId: "wall-ball", sets: 3, repMin: 20, repMax: 20, seconds: null, restSeconds: 0, superset: true }, { rir: 2, usualRir: 2 })))
      .toBe("20 reps");
  });
});

describe("the plan's calendar", () => {
  const workouts = ["Upper A", "Lower A", "Upper B", "Lower B"].map((name) => workout(name, [3]));
  // Monday, Tuesday, Thursday, Friday. 25 Nov 2026 is a Wednesday.
  const plan = { workouts, weekdays: [0, 1, 3, 4], blockWeeks: 6, easeIn: false, lastPosition: null };

  it("reads a date's weekday from Monday", () => {
    expect(weekdayOf("2026-11-23")).toBe(0);
    expect(weekdayOf("2026-11-25")).toBe(2);
    expect(weekdayOf("2026-11-29")).toBe(6);
  });

  it("puts Up next on the first training day from today, and the rest on the days after", () => {
    const days = projectDays(plan, { position: 5 }, "2026-11-25", false, 4);
    expect(days.map((day) => [day.date, day.workout.name, day.position])).toEqual([
      ["2026-11-26", "Lower A", 5],
      ["2026-11-27", "Upper B", 6],
      ["2026-11-30", "Lower B", 7],
      ["2026-12-01", "Upper A", 8],
    ]);
  });

  it("puts a swapped place's partner there just this week, and the turns after as they were", () => {
    const next = upNext({ ...plan, lastPosition: 1 })!;
    const days = projectDays(plan, next, "2026-11-25", false, 5, undefined, { moves: [], swaps: { 2: 3, 3: 2 } });
    expect(days.map((day) => [day.position, day.workout.name])).toEqual([[2, "Lower B"], [3, "Upper B"], [4, "Upper A"], [5, "Lower A"], [6, "Upper B"]]);
  });

  it("keeps the other half of a swap once the first is done, this week and after it", () => {
    // Lower B was done in Upper B's turn: Upper B comes in Lower B's, with this week's swap still there or gone.
    const next = upNext({ ...plan, lastPosition: 1 }, [{ workoutId: workouts[3].id, position: 2, turnId: workouts[2].id }])!;
    for (const swaps of [{ 2: 3, 3: 2 }, {}] as Record<number, number>[]) {
      const days = projectDays(plan, next, "2026-11-25", false, 4, undefined, { moves: [], swaps });
      expect(days.map((day) => [day.position, day.workout.name])).toEqual([[3, "Upper B"], [4, "Upper A"], [5, "Lower A"], [6, "Upper B"]]);
    }
  });

  it("starts today on a training day, and tomorrow once a plan workout is done today", () => {
    expect(projectDays(plan, { position: 0 }, "2026-11-26", false, 1)[0].date).toBe("2026-11-26");
    expect(projectDays(plan, { position: 1 }, "2026-11-26", true, 1)[0].date).toBe("2026-11-27");
    expect(projectDays({ ...plan, weekdays: [] }, { position: 0 }, "2026-11-26", false, 3)).toEqual([]);
  });

  it("names the day", () => {
    expect(dayLabel("2026-11-25", "2026-11-25")).toBe("Today");
    expect(dayLabel("2026-11-26", "2026-11-25")).toBe("Tomorrow");
    expect(dayLabel("2026-11-30", "2026-11-25")).toBe("Mon 30 Nov");
  });
});

describe("a new plan's preview", () => {
  it("names a workout's days", () => {
    expect(dayNames([0, 4])).toBe("Mon, Fri");
  });

  it("says how long each workout takes, or the time asked for while they're empty", () => {
    const workout = (minutes: number, count: number) => ({ minutes, exercises: Array.from({ length: count }, () => ({ exerciseId: "x", sets: 3, repMin: 6, repMax: 10, seconds: null, restSeconds: 90 })) });
    expect(eachMinutes([workout(50, 5), workout(60, 6)], 60)).toBe(55);
    expect(eachMinutes([workout(0, 0), workout(0, 0)], 45)).toBe(45);
  });

  it("says how the block runs", () => {
    expect(blockNote({ split: "full_body", easeIn: false, blockWeeks: 6 })).toBe("Each week adds a little, then week 6 is lighter so you recover.");
    expect(blockNote({ split: "upper_lower", easeIn: true, blockWeeks: 6 })).toMatch(/^The first 2 weeks ease in\. /);
    expect(blockNote({ split: "custom", easeIn: false, blockWeeks: 6 })).toMatch(/start empty/);
    expect(blockNote({ split: "full_body", easeIn: false, blockWeeks: 6 }, false)).toBe("Each week adds a little for 6 weeks, then a new block starts.");
  });
});

describe("plan kinds", () => {
  const kind = (split: string) => PLAN_KINDS.find((item) => item.split === split)!;

  it("lists every split once, Your own last", () => {
    expect(PLAN_KINDS.map((item) => item.split)).toEqual(["full_body", "upper_lower", "ppl_upper_lower", "push_pull_legs", "hyrox", "custom"]);
  });

  it("each kind's sample week has as many days as it is made for, and the days pick its split", () => {
    for (const item of PLAN_KINDS) {
      expect(item.sample.length).toBeGreaterThanOrEqual(item.minDays);
      expect(item.sample.length).toBeLessThanOrEqual(item.maxDays);
      if (item.split !== "hyrox" && item.split !== "custom") expect(splitFor(item.sample.length, "muscle")).toBe(item.split);
    }
  });

  it("keeps your days when they fit, else uses the sample week", () => {
    expect(kindDays(kind("full_body"), [3, 1])).toEqual([1, 3]);
    expect(kindDays(kind("upper_lower"), [0, 2, 4])).toEqual([0, 1, 3, 4]);
    expect(kindDays(kind("custom"), [6])).toEqual([6]);
  });

  it("Hyrox takes its own goal, and the others leave it", () => {
    expect(kindGoal(kind("hyrox"), "strength")).toBe("hyrox");
    expect(kindGoal(kind("full_body"), "hyrox")).toBe("muscle");
    expect(kindGoal(kind("full_body"), "fitness")).toBe("fitness");
    expect(kindGoal(kind("custom"), "hyrox")).toBe("hyrox");
  });
});

describe("back to your plan after a break", () => {
  const next = { week: 4, workout: { name: "Lower A" } } as Parameters<typeof returnChoices>[0];

  it("says how long and where the plan was", () => {
    expect(returnLine({ days: 35 }, next, 6)).toBe("5 weeks since your last workout · you were at week 4 of 6");
    expect(returnLine({ days: 400 }, next, 6)).toBe("A year since your last workout · you were at week 4 of 6");
  });

  it("suggests starting the block again, then picking up, a new plan and ending it", () => {
    const choices = returnChoices(next, 6);
    expect(choices.map((choice) => choice.id)).toEqual(["again", "pickup", "new", "end"]);
    expect(choices[0].sub).toMatch(/^Suggested · week 1/);
    expect(choices[1].sub).toBe("Week 4 of 6 · Lower A");
  });
});
