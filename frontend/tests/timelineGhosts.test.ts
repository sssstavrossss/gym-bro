import { describe, expect, it } from "vitest";
import type { ExerciseMeasure } from "../src/lib/exercises";
import { exerciseNumbers, ghostFolds, ghostsOf, timelineGhosts, type Ghost, type GhostContext, type GhostHeld, type GhostItem } from "../src/lib/timelineGhosts";
import { newTimed } from "../src/lib/timed";
import { copySet, emptySet, pausedFor, resumeAt, workoutStatus, type DraftExercise, type DraftSet, type DraftWorkout } from "../src/lib/workout";

const todo = (kg: number | null = null, reps: number | null = null, type: DraftSet["type"] = "working"): DraftSet => ({ ...emptySet(type), kg, reps });
const ex = (key: string, sets: DraftSet[], more: Partial<DraftExercise> = {}): DraftExercise => ({ key, exerciseId: key, sets, ...more });

const MEASURES: Record<string, ExerciseMeasure> = { plank: "time" };
const NAMES: Record<string, string> = { bench: "Bench Press", row: "Row", press: "Military Press", pull: "Pulldown", plank: "Plank" };
const context: GhostContext = { nameOf: (id) => NAMES[id] ?? id, measureOf: (id) => MEASURES[id] ?? "weight_reps", restOf: () => "2:30" };

/** Bench (a warm-up and three working sets), Row, then Military Press and Pulldown as a superset. */
const workout = () => [
  ex("bench", [todo(40, 10, "warmup"), todo(80, 8), todo(80, 8), todo(80, 8)]),
  ex("row", [todo(60, 10), todo(60, 10)]),
  ex("press", [todo(40, 10), todo(40, 10)]),
  ex("pull", [todo(50, 10), todo(50, 10)], { superset: true }),
];
const ticked = (set: DraftSet): DraftSet => ({ ...set, doneAt: "2026-12-09T10:00:00Z" });
const all = (items: GhostItem[]) => [...ghostsOf(items).values()];
const labels = (items: GhostItem[]) => all(items).map((ghost) => ghost.label);
const byId = (items: GhostItem[], id: string): Ghost => {
  const ghost = ghostsOf(items).get(id);
  if (!ghost) throw new Error(`no ghost ${id}: ${[...ghostsOf(items).keys()].join(", ")}`);
  return ghost;
};
const taken = (ghost: Ghost) => {
  if (ghost.action.do !== "take") throw new Error(`${ghost.id} does ${ghost.action.do}`);
  return ghost.action.exercises;
};
/** The exercises once a ghost that puts in one set is done (#442). */
const inserted = (ghost: Ghost, exercises: readonly DraftExercise[]) => {
  if (ghost.action.do !== "insert-set") throw new Error(`${ghost.id} does ${ghost.action.do}`);
  const { key, at, set } = ghost.action;
  return exercises.map((each) => (each.key === key ? { ...each, sets: [...each.sets.slice(0, at), set, ...each.sets.slice(at)] } : each));
};
const shape = (exercise: DraftExercise | undefined) => exercise?.sets.map((set) => `${set.type[0]}${set.kg ?? ""}${set.rir === 0 ? "!" : ""}`).join(" ");
const order = (exercises: DraftExercise[]) => exercises.map((exercise) => `${exercise.superset ? "+" : ""}${exercise.key}`).join(" ");

describe("numbers on the ghosts' timeline", () => {
  it("counts exercises, a superset one number with its exercises lettered", () => {
    expect([...exerciseNumbers(workout()).values()]).toEqual(["1", "2", "3a", "3b"]);
  });
});

describe("a set held", () => {
  it("opens its own exercise only, and folds the rest", () => {
    const items = timelineGhosts(workout(), { kind: "set", key: "row", index: 0 }, context);
    expect(items.filter((item) => item.kind === "set").every((item) => item.kind === "set" && item.key === "row")).toBe(true);
    expect(ghostFolds(workout(), { kind: "set", key: "row", index: 0 })).toEqual([["bench", false], ["row", true], ["press", false]]);
  });

  it("can become a drop set of the one before, or a warm-up first, but is never just reordered", () => {
    const items = timelineGhosts(workout(), { kind: "set", key: "row", index: 1 }, context);
    expect(labels(items)).toContain("Make it a warm-up, first");
    expect(labels(items)).toContain("Make it a drop set of set 1");
    expect(shape(taken(byId(items, "warmup-first")).find((each) => each.key === "row"))).toBe("w60 w60");
    expect(labels(items).some((label) => label.startsWith("Move"))).toBe(false);
  });

  it("offers no warm-up first when the exercise has warm-ups already", () => {
    expect(labels(timelineGhosts(workout(), { kind: "set", key: "bench", index: 3 }, context))).not.toContain("Make it a warm-up, first");
  });

  it("deleting the last set says the exercise goes too", () => {
    const one = [ex("row", [todo(60, 10)])];
    expect(byId(timelineGhosts(one, { kind: "set", key: "row", index: 0 }, context), "delete").action).toEqual({ do: "remove", keys: ["row"] });
  });

  it("a timed exercise's set gets no warm-up, drop or failure", () => {
    const items = timelineGhosts([ex("plank", [{ ...emptySet(), seconds: 60 }, { ...emptySet(), seconds: 60 }])], { kind: "set", key: "plank", index: 1 }, context);
    expect(all(items).map((ghost) => ghost.id)).toEqual(["copy", "numbers", "delete"]);
  });
});

describe("a set held with its drop sets (#413)", () => {
  const held = (sets: DraftSet[], index: number) => timelineGhosts([ex("row", sets)], { kind: "set", key: "row", index }, context);

  it("Delete takes its drop sets with it, so none is left with nothing to drop from", () => {
    const one = byId(held([todo(60, 10), todo(48, 10, "drop"), todo(60, 10)], 0), "delete");
    expect(one.label).toBe("Delete set 1 and its drop set");
    expect(one.action).toEqual({ do: "delete-set", key: "row", index: 0 });
    expect(byId(held([todo(60, 10), todo(48, 10, "drop"), todo(40, 10, "drop"), todo(60, 10)], 0), "delete").label).toBe("Delete set 1 and its drop sets");
    // The drop set alone goes alone; a set and its drop sets that are all the exercise has take the exercise.
    expect(byId(held([todo(60, 10), todo(48, 10, "drop"), todo(60, 10)], 1), "delete").label).toBe("Delete the drop set");
    expect(byId(held([todo(60, 10), todo(48, 10, "drop")], 0), "delete").action).toEqual({ do: "remove", keys: ["row"] });
  });

  it("can't be made a warm-up too: a drop set never follows a warm-up", () => {
    expect(ghostsOf(held([todo(40, 10, "warmup"), todo(60, 10), todo(48, 10, "drop"), todo(60, 10)], 1)).has("warmup")).toBe(false);
    expect(byId(held([todo(40, 10, "warmup"), todo(60, 10), todo(60, 10)], 1), "warmup").label).toBe("Make it a warm-up too");
  });
});

describe("a block on a clock (#414)", () => {
  // An EMOM of Military Press and Pulldown: only the press, the run's first, carries `timed`.
  const emom = () => [
    ex("press", [todo(40, 10), todo(40, 10)], { timed: newTimed("emom") }),
    ex("pull", [todo(50, 10), todo(50, 10)], { superset: true }),
  ];
  const ids = (held: GhostHeld) => [...ghostsOf(timelineGhosts(emom(), held, context)).keys()];

  it("its second exercise's set gets no warm-up, drop or failure, like the first's", () => {
    expect(ids({ kind: "set", key: "pull", index: 1 })).toEqual(["copy", "numbers", "delete"]);
    expect(ids({ kind: "set", key: "press", index: 1 })).toEqual(["copy", "numbers", "delete"]);
  });

  it("the Warm-up, Drop and Failure tools put nothing on any of its exercises", () => {
    for (const tool of ["warmup", "drop", "failure"] as const) expect(ids({ kind: "tool", tool })).toEqual([]);
  });

  it("its second exercise's ⋯ has no warm-ups and no rest of its own", () => {
    const own = ids({ kind: "exercise", key: "pull" });
    expect(own).not.toContain("add-warmups");
    expect(own).not.toContain("rest");
  });

  it("so no ghost adds a drop or warm-up set, which would throw off its rounds", () => {
    const held: GhostHeld[] = [
      ...(["warmup", "drop", "failure", "set"] as const).map((tool) => ({ kind: "tool" as const, tool })),
      { kind: "set", key: "pull", index: 0 }, { kind: "set", key: "pull", index: 1 }, { kind: "exercise", key: "pull" },
    ];
    for (const each of held) {
      for (const ghost of all(timelineGhosts(emom(), each, context))) {
        if (ghost.action.do !== "take") continue;
        const run = ghost.action.exercises.filter((exercise) => exercise.key === "press" || exercise.key === "pull");
        expect(run.flatMap((exercise) => exercise.sets.map((set) => set.type)).filter((type) => type !== "working")).toEqual([]);
      }
    }
  });
});

describe("a warm-up made a working set, and set 1 made a warm-up (#416)", () => {
  it("the first of two warm-ups made a working set lands after the second, where its ghost keeps it in view", () => {
    const items = timelineGhosts([ex("bench", [todo(40, 10, "warmup"), todo(60, 8, "warmup"), todo(80, 8)])], { kind: "set", key: "bench", index: 0 }, context);
    expect(byId(items, "working").action).toEqual({ do: "set-type", key: "bench", index: 0, type: "working" });
    expect(byId(items, "working").focus).toBe("set:bench:1");
  });

  it("set 1 of an exercise with no warm-ups can become one; not with a drop set after it", () => {
    const one = byId(timelineGhosts([ex("row", [todo(60, 10), todo(60, 10)])], { kind: "set", key: "row", index: 0 }, context), "warmup");
    expect(one.label).toBe("Make it a warm-up");
    expect(one.action).toEqual({ do: "set-type", key: "row", index: 0, type: "warmup" });
    // Set 2 has its own: "Make it a warm-up, first".
    expect(ghostsOf(timelineGhosts([ex("row", [todo(60, 10), todo(60, 10)])], { kind: "set", key: "row", index: 1 }, context)).has("warmup")).toBe(false);
    expect(ghostsOf(timelineGhosts([ex("row", [todo(60, 10), todo(48, 10, "drop")])], { kind: "set", key: "row", index: 0 }, context)).has("warmup")).toBe(false);
  });
});

describe("an exercise moved into the cool-down (#419)", () => {
  const list = () => [ex("bench", [todo(80, 8)]), ex("row", [todo(60, 8)]), ex("stretch", [todo()], { part: "cooldown" })];
  const parts = (exercises: DraftExercise[]) => exercises.map((exercise) => `${exercise.key}${exercise.part === "cooldown" ? "*" : ""}`).join(" ");

  it("can be the cool-down's first, beside the place that keeps it in the workout", () => {
    const items = timelineGhosts(list(), { kind: "exercise", key: "bench" }, context);
    expect(parts(taken(byId(items, "gap:1")))).toBe("row bench stretch*");
    expect(parts(taken(byId(items, "cool:2")))).toBe("row bench* stretch*");
    expect(byId(items, "cool:2").label).toBe("To the cool-down · 2nd");
  });

  it("the workout's last exercise can go into the cool-down without moving", () => {
    expect(parts(taken(byId(timelineGhosts(list(), { kind: "exercise", key: "row" }, context), "cool:2")))).toBe("bench row* stretch*");
  });

  it("one in the cool-down already has no such place", () => {
    const more = [...list(), ex("hips", [todo()], { part: "cooldown" })];
    expect(all(timelineGhosts(more, { kind: "exercise", key: "hips" }, context)).some((ghost) => ghost.id.startsWith("cool:"))).toBe(false);
  });
});

describe("a move that asks says where it goes (#417)", () => {
  it("out of a superset: Take it out, at each place", () => {
    const items = timelineGhosts(workout(), { kind: "exercise", key: "pull" }, context);
    const gaps = all(items).filter((ghost) => ghost.id.startsWith("gap:"));
    expect(gaps.map((ghost) => ghost.label)).toEqual(["Take it out · 1st", "Take it out · 2nd", "Take it out · 3rd"]);
    expect(gaps[0].action).toMatchObject({ said: "Took Pulldown out" });
  });

  it("into another part: To the cool-down, at its place", () => {
    const list = [ex("bench", [todo(80, 8)]), ex("row", [todo(60, 8)]), ex("stretch", [todo()], { part: "cooldown" })];
    const end = byId(timelineGhosts(list, { kind: "exercise", key: "bench" }, context), "gap:2");
    expect(end.label).toBe("To the cool-down · 3rd");
    expect(end.action).toMatchObject({ said: "Moved Bench Press to the cool-down" });
  });
});

describe("a set held in a superset", () => {
  it("Copy repeats the whole round, a set each", () => {
    const superset = [ex("press", [todo(20, 10, "warmup"), todo(40, 10)]), ex("pull", [todo(50, 10)], { superset: true })];
    const held = (key: string, index: number) => byId(timelineGhosts(superset, { kind: "set", key, index }, context), "copy");
    expect(held("pull", 0).label).toBe("Copy the round · a set each");
    expect(held("pull", 0).focus).toBe("set:pull:1");
    // Both with a warm-up, the warm-up round has a set of each.
    const warm = [ex("press", [todo(20, 10, "warmup"), todo(40, 10)]), ex("pull", [todo(25, 10, "warmup"), todo(50, 10)], { superset: true })];
    expect(byId(timelineGhosts(warm, { kind: "set", key: "press", index: 0 }, context), "copy").label).toBe("Copy the warm-up round · a set each");
  });

  it("Copy of a round without a set of every exercise names the ones it copies (#438)", () => {
    // Only Press has a warm-up: its warm-up round is Press's alone.
    const superset = [ex("press", [todo(20, 10, "warmup"), todo(40, 10)]), ex("pull", [todo(50, 10)], { superset: true })];
    expect(byId(timelineGhosts(superset, { kind: "set", key: "press", index: 0 }, context), "copy").label).toBe("Copy the warm-up round · a set of Military Press");
    // Press 4 working sets, Pulldown 2: rounds 3 and 4 are Press's alone.
    const uneven = [ex("press", [40, 40, 40, 40].map((kg) => todo(kg, 10))), ex("pull", [todo(50, 10), todo(50, 10)], { superset: true })];
    const held = (key: string, index: number) => byId(timelineGhosts(uneven, { kind: "set", key, index }, context), "copy").label;
    expect(held("press", 0)).toBe("Copy the round · a set each");
    expect(held("press", 2)).toBe("Copy the round · a set of Military Press");
    // In a circuit, a warm-up round with two of the three names both.
    const circuit = [
      ex("press", [todo(20, 10, "warmup"), todo(20, 10, "warmup"), todo(40, 10)]),
      ex("pull", [todo(25, 10, "warmup"), todo(50, 10)], { superset: true }),
      ex("row", [todo(60, 10)], { superset: true }),
    ];
    const first = (key: string, index: number) => byId(timelineGhosts(circuit, { kind: "set", key, index }, context), "copy").label;
    expect(first("pull", 0)).toBe("Copy the warm-up round · a set of Military Press and Pulldown");
    expect(first("press", 1)).toBe("Copy the warm-up round · a set of Military Press");
    expect(first("row", 0)).toBe("Copy the round · a set each");
  });

  it("Copy on a drop set with nothing to drop from copies its round, as the round it opens (#443)", () => {
    // Press: 40, a warm-up, then a drop set after it, which opens round 2 with Pulldown's second set.
    const superset = [ex("press", [todo(40, 10), todo(20, 10, "warmup"), todo(32, 10, "drop")]), ex("pull", [todo(50, 10), todo(50, 10)], { superset: true })];
    const held = (key: string, index: number) => byId(timelineGhosts(superset, { kind: "set", key, index }, context), "copy").label;
    expect(held("press", 2)).toBe("Copy the round · a set each");
    expect(held("pull", 1)).toBe("Copy the round · a set each");
    // A drop set of the set before it is copied right after it.
    const chain = [ex("press", [todo(40, 10), todo(32, 10, "drop")]), ex("pull", [todo(50, 10)], { superset: true })];
    expect(byId(timelineGhosts(chain, { kind: "set", key: "press", index: 1 }, context), "copy").label).toBe("Copy the drop set right after");
    // On its own, such a drop set is copied as a working set.
    const straight = [ex("press", [todo(40, 10), todo(20, 10, "warmup"), todo(32, 10, "drop")])];
    const copy = byId(timelineGhosts(straight, { kind: "set", key: "press", index: 2 }, context), "copy");
    expect(copy.label).toBe("Copy it as a working set");
    expect(copySet(straight, "press", 2)?.exercises[0].sets.map((set) => `${set.type} ${set.kg}`)).toEqual(["working 40", "warmup 20", "drop 32", "working 32"]);
  });
});

describe("an exercise held", () => {
  it("moves to any other gap, and joins a run in its frame", () => {
    const items = timelineGhosts(workout(), { kind: "exercise", key: "bench" }, context);
    const moves = all(items).filter((ghost) => ghost.id.startsWith("gap:"));
    expect(moves.map((ghost) => order(taken(ghost)))).toEqual(["row bench press +pull", "row press +pull bench"]);
    expect(labels(items)).toContain("Superset with Row");
    expect(labels(items)).toContain("Make a circuit with Military Press + Pulldown");
  });

  it("has what changes it in its own place, Remove last", () => {
    const own = timelineGhosts(workout(), { kind: "exercise", key: "row" }, context).find((item) => item.kind === "frame" && item.own);
    const ids = own?.kind === "frame" ? own.items.filter((item) => item.kind === "ghost").map((item) => item.id) : [];
    expect(ids).toEqual(["add-set", "add-warmups", "rest", "swap", "how-to", "remove"]);
  });

  it("offers warm-ups before a workout starts, with no weight typed in, until a working set is done", () => {
    // A quick start's sets are empty: only grey hints until one is typed or ticked.
    const fresh = [ex("bench", [todo(), todo(), todo()]), ex("row", [todo(), todo()])];
    const own = timelineGhosts(fresh, { kind: "exercise", key: "bench" }, context).find((item) => item.kind === "frame" && item.own);
    expect(own?.kind === "frame" && own.items.some((item) => item.kind === "ghost" && item.id === "add-warmups")).toBe(true);
    expect([...ghostsOf(timelineGhosts(fresh, { kind: "tool", tool: "warmup" }, context)).keys()]).toEqual(["warm:bench", "warm:row"]);
    const going = [ex("bench", [{ ...todo(80, 8), doneAt: "2026-12-09T17:00:00Z" }, todo()]), ex("row", [todo()])];
    expect([...ghostsOf(timelineGhosts(going, { kind: "tool", tool: "warmup" }, context)).keys()]).toEqual(["warm:row"]);
  });

  it("a superset's own heading does the whole of it", () => {
    const items = timelineGhosts(workout(), { kind: "run", key: "press" }, context);
    expect(byId(items, "add-round").action).toEqual({ do: "add-set", keys: ["press", "pull"] });
    expect(byId(items, "split-all").action).toEqual({ do: "split-all", keys: ["pull"] });
    expect(byId(items, "remove").label).toBe("Remove the superset · 2 exercises");
  });

  it("a superset's own heading finishes the first round missing a set when the sets are uneven (#419)", () => {
    const uneven = [ex("press", [todo(40, 10), todo(40, 10), todo(40, 10)]), ex("pull", [todo(50, 10), todo(50, 10)], { superset: true })];
    const add = byId(timelineGhosts(uneven, { kind: "run", key: "press" }, context), "add-round");
    expect(add.label).toBe("Finish round 3 · a set of Pulldown");
    expect(add.action).toEqual({ do: "add-set", keys: ["pull"], round: 3 });
  });
});

describe("tools tapped", () => {
  it("Failure: each set not at RIR 0, and one more set to failure at each exercise's end", () => {
    const items = timelineGhosts(workout(), { kind: "tool", tool: "failure" }, context);
    expect(all(items).filter((ghost) => ghost.id.startsWith("fail:bench")).length).toBe(3);
    const add = byId(items, "addfail:bench");
    expect(add.label).toBe("Add a set to failure · 80 kg");
    expect(shape(inserted(add, workout()).find((each) => each.key === "bench"))).toBe("w40 w80 w80 w80 w80!");
    expect(add.focus).toBe("set:bench:4");
  });

  it("Exercise: a ghost at every gap, the picker opened for that place; a tray pick goes straight there", () => {
    const items = timelineGhosts(workout(), { kind: "tool", tool: "exercise" }, context);
    expect(all(items).filter((ghost) => ghost.id.startsWith("new:")).map((ghost) => ghost.action)).toEqual([
      { do: "add-exercise", before: "bench", part: null },
      { do: "add-exercise", before: "row", part: null },
      { do: "add-exercise", before: "press", part: null },
      { do: "add-exercise", before: null, part: null },
    ]);
    const picked = timelineGhosts(workout(), { kind: "tool", tool: "exercise", pick: "curl" }, context);
    expect(byId(picked, "new:1").label).toBe("Add it here · 2nd");
    expect(byId(picked, "new:1").action).toEqual({ do: "add-exercise", before: "row", part: null, pick: "curl" });
  });

  it("Exercise, or a tray pick: a frame round each exercise or superset it can join, the new one going at its end", () => {
    const tool = timelineGhosts(workout(), { kind: "tool", tool: "exercise" }, context);
    expect(byId(tool, "join:0").label).toBe("New exercise · a superset with Bench Press");
    expect(byId(tool, "join:2").label).toBe("New exercise · a circuit with Military Press + Pulldown");
    expect(byId(tool, "join:0").action).toEqual({ do: "add-exercise", before: "row", part: null, join: true });
    const picked = timelineGhosts(workout(), { kind: "tool", tool: "exercise", pick: "curl" }, context);
    expect(byId(picked, "join:1").label).toBe("Superset with Row");
    expect(byId(picked, "join:2").action).toEqual({ do: "add-exercise", before: null, part: null, join: true, pick: "curl" });
    // Short names, as on Copy a day: the grip or variant after " - " dropped, Dumbbell as DB.
    const long: GhostContext = { ...context, nameOf: (id) => (id === "bench" ? "Barbell Bench Press - Medium Grip" : id === "row" ? "Dumbbell Row" : id) };
    expect(byId(timelineGhosts(workout(), { kind: "tool", tool: "exercise", pick: "curl" }, long), "join:0").label).toBe("Superset with Barbell Bench Press");
    expect(byId(timelineGhosts(workout(), { kind: "exercise", key: "press" }, long), "join:1").label).toBe("Superset with DB Row");
    // Not one it's in already, one started, one on a clock, or the warm-up.
    const started = workout();
    started[0].sets[0].doneAt = "2026-12-09T10:00:00Z";
    started[1].timed = { format: "emom", minutes: 10, every: 1 } as DraftExercise["timed"];
    const frames = (list: DraftExercise[], pick: string) => timelineGhosts(list, { kind: "tool", tool: "exercise", pick }, context).flatMap((item) => (item.kind === "frame" ? [item.join?.id ?? null] : []));
    expect(frames(started, "curl")).toEqual([null, null, "join:2"]);
    expect(frames(workout(), "pull")).toEqual(["join:0", "join:1", null]);
    expect(frames([ex("hip", [todo()], { part: "warmup" }), ex("bench", [todo()])], "curl")).toEqual([null, "join:1"]);
  });

  it("Superset: joins a run with the one above, and splits one off", () => {
    const labelsNow = labels(timelineGhosts(workout(), { kind: "tool", tool: "superset" }, context));
    expect(labelsNow).toEqual(["Superset · Bench Press + Row", "Circuit · Row + Military Press + Pulldown", "Split Pulldown off"]);
  });

  it("Superset: no join that would do nothing, with itself or across parts (#415)", () => {
    const twice = [ex("bench", [todo()]), ex("bench2", [todo()], { exerciseId: "bench" }), ex("row", [todo()])];
    expect([...ghostsOf(timelineGhosts(twice, { kind: "tool", tool: "superset" }, context)).keys()]).toEqual(["join:row"]);
    const cool = [ex("row", [todo()]), ex("stretch", [todo()], { part: "cooldown" })];
    expect([...ghostsOf(timelineGhosts(cool, { kind: "tool", tool: "superset" }, context)).keys()]).toEqual([]);
  });

  it("Superset: one split off the middle of a circuit goes after it on its own, and the rest stay joined (#415)", () => {
    const circuit = () => [ex("press", [todo()]), ex("pull", [todo()], { superset: true }), ex("row", [todo()], { superset: true }), ex("bench", [todo()])];
    const tool = timelineGhosts(circuit(), { kind: "tool", tool: "superset" }, context);
    expect(order(taken(byId(tool, "split:pull")))).toBe("press +row pull bench");
    // The last one splits off where it is.
    expect(order(taken(byId(tool, "split:row")))).toBe("press +pull row bench");
    // Its ⋯ does the same.
    const held = timelineGhosts(circuit(), { kind: "exercise", key: "pull" }, context);
    expect(byId(held, "split").label).toBe("Split from Military Press");
    expect(order(taken(byId(held, "split")))).toBe("press +row pull bench");
    // Started, it stays where it was done: no split off the middle.
    const started = circuit();
    started[1].sets[0].doneAt = "2026-12-09T10:00:00Z";
    expect(ghostsOf(timelineGhosts(started, { kind: "tool", tool: "superset" }, context)).has("split:pull")).toBe(false);
  });

  it("Drop: after a set with a weight, at about 80%", () => {
    const list = [ex("row", [todo(60, 10), todo(60, 10)])];
    const items = timelineGhosts(list, { kind: "tool", tool: "drop" }, context);
    expect(labels(items)).toEqual(["Drop set of set 1 · 47.5 kg", "Set 2 becomes a drop set of set 1", "Drop set of set 2 · 47.5 kg"]);
    expect(shape(inserted(byId(items, "drop:row:0"), list)[0])).toBe("w60 d47.5 w60");
  });

  it("Drop: a working set after another one becomes a drop set of it, where it is; never the first or after warm-ups", () => {
    const sets = [todo(40, 10, "warmup"), todo(60, 10), todo(60, 10), todo(48, 10, "drop"), todo(60, 10)];
    const items = timelineGhosts([ex("row", sets)], { kind: "tool", tool: "drop" }, context);
    expect(labels(items).filter((label) => label.includes("becomes"))).toEqual(["Set 2 becomes a drop set of set 1", "Set 3 becomes a drop set of set 2"]);
    expect(byId(items, "todrop:row:4").action).toEqual({ do: "set-type", key: "row", index: 4, type: "drop" });
    expect(byId(items, "todrop:row:4").focus).toBe("set:row:4");
  });

  it("Set: in a superset, one ghost a round that copies the whole round", () => {
    const superset = [ex("press", [todo(20, 10, "warmup"), todo(40, 10), todo(40, 10)]), ex("pull", [todo(50, 10), todo(50, 10)], { superset: true })];
    const items = timelineGhosts(superset, { kind: "tool", tool: "set" }, context);
    // Only Press has a warm-up, so its round's ghost names Press (#438).
    expect(labels(items)).toEqual(["A warm-up round here · a set of Military Press", "A round here · a copy of round 1", "One more round · a set each"]);
    const more = byId(items, "add:press:2");
    expect(more.action).toEqual({ do: "copy-set", key: "press", index: 2 });
    expect(more.focus).toBe("set:press:3");
    // Both with a warm-up, a set each.
    const both = [ex("press", [todo(20, 10, "warmup"), todo(40, 10)]), ex("pull", [todo(25, 10, "warmup"), todo(50, 10)], { superset: true })];
    expect(labels(timelineGhosts(both, { kind: "tool", tool: "set" }, context))).toEqual(["A warm-up round here · a set each", "One more round · a set each"]);
  });

  it("Set: in a superset with uneven sets, the first round missing a set gets a ghost that finishes it (#419)", () => {
    const uneven = [ex("press", [todo(40, 10), todo(40, 10), todo(40, 10)]), ex("pull", [todo(50, 10), todo(50, 10)], { superset: true })];
    const items = timelineGhosts(uneven, { kind: "tool", tool: "set" }, context);
    expect(labels(items)).toEqual(["A round here · a copy of round 1", "A round here · a copy of round 2", "Finish round 3 · a set of Pulldown"]);
    const finish = byId(items, "add:press:2");
    expect(finish.action).toEqual({ do: "add-set", keys: ["pull"], round: 3 });
    expect(finish.focus).toBe("set:pull:2");
  });

  it("Set: two sets behind, the ghost finishes the first round missing a set, and the rounds after it get none (#419)", () => {
    const behind = [ex("press", [todo(40, 10), todo(40, 10), todo(40, 10), todo(40, 10)]), ex("pull", [todo(50, 10), todo(50, 10)], { superset: true })];
    const items = timelineGhosts(behind, { kind: "tool", tool: "set" }, context);
    expect(labels(items)).toEqual(["A round here · a copy of round 1", "A round here · a copy of round 2", "Finish round 3 · a set of Pulldown"]);
    expect(byId(items, "add:press:2").focus).toBe("set:pull:2");
    expect(byId(timelineGhosts(behind, { kind: "run", key: "press" }, context), "add-round").label).toBe("Finish round 3 · a set of Pulldown");
    // A warm-up after the working sets is a round of its own, not a working one: the round before it is finished.
    const warm = [ex("press", [todo(40, 10), todo(40, 10), todo(20, 10, "warmup")]), ex("pull", [todo(50, 10)], { superset: true })];
    expect(labels(timelineGhosts(warm, { kind: "tool", tool: "set" }, context))).toEqual(["A round here · a copy of round 1", "Finish round 2 · a set of Pulldown"]);
  });

  it("Set and the heading: a warm-up after working sets doesn't count as a round (#439)", () => {
    // Pulldown has two working sets and a warm-up after them: round 3 still lacks Pulldown's set.
    const after = [ex("press", [todo(40, 10), todo(40, 10), todo(40, 10)]), ex("pull", [todo(50, 10), todo(50, 10), todo(30, 10, "warmup")], { superset: true })];
    expect(byId(timelineGhosts(after, { kind: "run", key: "press" }, context), "add-round").label).toBe("Finish round 3 · a set of Pulldown");
    // A warm-up between Press's sets: two working sets each is even, so it's one more round.
    const between = [ex("press", [todo(40, 10), todo(20, 10, "warmup"), todo(40, 10)]), ex("pull", [todo(50, 10), todo(50, 10)], { superset: true })];
    expect(byId(timelineGhosts(between, { kind: "run", key: "press" }, context), "add-round").label).toBe("One more round · a set each");
  });

  it("Set: with every set ticked, the ghost that finishes the first round missing a set is still there (#419)", () => {
    // Its set goes on the end of Pulldown, after Pulldown's own done sets, so the done sets of the round after don't stop it.
    const done = [ex("press", [40, 40, 40, 40].map((kg) => ticked(todo(kg, 10)))), ex("pull", [ticked(todo(50, 10)), ticked(todo(50, 10))], { superset: true })];
    const items = timelineGhosts(done, { kind: "tool", tool: "set" }, context);
    expect(labels(items)).toEqual(["Finish round 3 · a set of Pulldown"]);
    expect(byId(items, "add:press:2").action).toEqual({ do: "add-set", keys: ["pull"], round: 3 });
  });

  it("Set: in a superset, a round with a drop set still gets one round ghost, after the drop", () => {
    const superset = [ex("press", [todo(40, 10), todo(32, 10, "drop"), todo(40, 10)]), ex("pull", [todo(50, 10), todo(50, 10)], { superset: true })];
    const items = timelineGhosts(superset, { kind: "tool", tool: "set" }, context);
    expect(labels(items)).toEqual(["A round here · a copy of round 1", "One more round · a set each"]);
    const round = byId(items, "add:press:1");
    expect(round.action).toEqual({ do: "copy-set", key: "press", index: 0 });
    expect(round.focus).toBe("set:press:2");
  });

  it("Set: a set with a drop set gets its ghost after the drop", () => {
    const items = timelineGhosts([ex("row", [todo(60, 10), todo(48, 10, "drop"), todo(60, 10)])], { kind: "tool", tool: "set" }, context);
    expect(labels(items)).toEqual(["A set here · a copy of set 1", "One more set of Row"]);
  });

  it("opens the sets for Set, Drop and Failure, and folds them for the others", () => {
    expect(ghostFolds(workout(), { kind: "tool", tool: "drop" }).every(([, open]) => open)).toBe(true);
    expect(ghostFolds(workout(), { kind: "tool", tool: "rest" }).every(([, open]) => !open)).toBe(true);
  });
});

describe("ghosts that add (#419)", () => {
  const withPullups: GhostContext = { ...context, measureOf: (id) => (id === "pullups" ? "reps" : MEASURES[id] ?? "weight_reps") };
  const ids = (items: GhostItem[], prefix: string) => all(items).filter((ghost) => ghost.id.startsWith(prefix)).map((ghost) => ghost.id);

  it("a set not done yet hung off an earlier one leaves its numbers for the drop's hints; a drop set keeps its own (#536)", () => {
    const moved = (sets: DraftSet[]) => shape(taken(byId(timelineGhosts([ex("row", sets)], { kind: "set", key: "row", index: 2 }, context), "drop:1"))[0]);
    expect(moved([todo(60, 10), todo(60, 10), todo(60, 10)])).toBe("w60 d w60");
    expect(moved([todo(60, 10), todo(60, 10), todo(45, 12, "drop")])).toBe("w60 d45 w60");
  });

  it("a done set held can't be placed anywhere, nor can a set into a drop chain or before a set already done", () => {
    const sets = [ticked(todo(60, 10)), ticked(todo(60, 10)), todo(60, 10), todo(60, 10)];
    // Held set 2, done: no place to put it, only what changes it.
    expect(ids(timelineGhosts([ex("row", sets)], { kind: "set", key: "row", index: 1 }, context), "drop:")).toEqual([]);
    // Held set 3, to do, with 1 and 2 done: the only place is after set 2 (before 4 is not done, so it can go there).
    const going = timelineGhosts([ex("row", sets)], { kind: "set", key: "row", index: 2 }, context);
    expect(ids(going, "drop:")).toEqual(["drop:3"]);
    expect(ids(going, "warmup-first")).toEqual([]);
    // Held set 4 after a drop chain: a place after set 1, none between set 2 and its drop set.
    const chain = [todo(60, 10), todo(60, 10), todo(48, 10, "drop"), todo(60, 10)];
    expect(ids(timelineGhosts([ex("row", chain)], { kind: "set", key: "row", index: 3 }, context), "drop:")).toEqual(["drop:1"]);
  });

  it("a held working set can have a drop set added after it, unless it has one or the set after it is done", () => {
    const add = (sets: DraftSet[], index = 1) => ghostsOf(timelineGhosts([ex("row", sets)], { kind: "set", key: "row", index }, context)).get("add-drop");
    const sets = [todo(60, 10), todo(60, 8)];
    const ghost = add(sets)!;
    expect(ghost.label).toBe("Add a drop set after it");
    expect(shape(inserted(ghost, [ex("row", sets)])[0])).toBe("w60 w60 d");
    expect(inserted(ghost, [ex("row", sets)])[0].sets[2].reps).toBe(8);
    expect(ghost.focus).toBe("set:row:2");
    expect(add([todo(60, 10), todo(60, 8), todo(48, 8, "drop")])).toBeUndefined();
    expect(add([ticked(todo(60, 10)), ticked(todo(60, 8)), todo(60, 8)], 0)).toBeUndefined();
    expect(add([todo(40, 10, "warmup"), todo(60, 8)], 0)).toBeUndefined();
  });

  it("Drop: a drop set after every working set or chain, with no weight typed too, none ahead of a set done", () => {
    const sets = [ticked(todo(60, 10)), ticked(todo(60, 10)), todo(null, 10), todo(null, 10)];
    const items = timelineGhosts([ex("row", sets)], { kind: "tool", tool: "drop" }, context);
    expect(ids(items, "drop:")).toEqual(["drop:row:1", "drop:row:2", "drop:row:3"]);
    expect(byId(items, "drop:row:2").label).toBe("Drop set of set 3");
    expect(shape(inserted(byId(items, "drop:row:2"), [ex("row", sets)])[0])).toBe("w60 w60 w d w");
    expect(inserted(byId(items, "drop:row:2"), [ex("row", sets)])[0].sets[3].reps).toBe(10);
    // After a drop chain's end, not inside it.
    const chain = timelineGhosts([ex("row", [todo(60, 10), todo(48, 10, "drop"), todo(40, 10, "drop")])], { kind: "tool", tool: "drop" }, context);
    expect(labels(chain).filter((label) => label.startsWith("Drop set of"))).toEqual(["Drop set of set 1 · 32.5 kg"]);
  });

  it("Drop: not between two sets done", () => {
    const sets = [ticked(todo(60, 10)), ticked(todo(60, 10)), ticked(todo(60, 10))];
    expect(ids(timelineGhosts([ex("row", sets)], { kind: "tool", tool: "drop" }, context), "drop:")).toEqual(["drop:row:2"]);
  });

  it("Set: after a drop chain a copy of the set it hangs off, none inside the chain or between sets done", () => {
    const chain = timelineGhosts([ex("row", [todo(60, 10), todo(48, 10, "drop"), todo(40, 10, "drop")])], { kind: "tool", tool: "set" }, context);
    expect(labels(chain)).toEqual(["One more set · a copy of set 1"]);
    expect(byId(chain, "add:row:2").action).toEqual({ do: "copy-set", key: "row", index: 0 });
    expect(byId(chain, "add:row:2").focus).toBe("set:row:3");
    const between = timelineGhosts([ex("row", [todo(60, 10), todo(48, 10, "drop"), todo(60, 10)])], { kind: "tool", tool: "set" }, context);
    expect(labels(between)).toEqual(["A set here · a copy of set 1", "One more set of Row"]);
    const done = [ticked(todo(60, 10)), ticked(todo(60, 10)), todo(60, 10)];
    expect(ids(timelineGhosts([ex("row", done)], { kind: "tool", tool: "set" }, context), "add:")).toEqual(["add:row:1", "add:row:2"]);
  });

  it("a drop set with nothing to drop from is the set its drop sets hang off: copied as a working set, named as the drop set (#448)", () => {
    const types = (exercises: readonly DraftExercise[] | undefined) => exercises?.[0].sets.map((set) => `${set.type} ${set.kg}`);
    // Bench: a warm-up, then a drop set straight after it.
    const lone = [ex("bench", [todo(40, 10, "warmup"), todo(64, 8, "drop")])];
    const more = byId(timelineGhosts(lone, { kind: "tool", tool: "set" }, context), "add:bench:1");
    expect(more.label).toBe("One more set · a copy of the drop set");
    expect(more.action).toEqual({ do: "copy-set", key: "bench", index: 1 });
    expect(types(copySet(lone, "bench", 1)?.exercises)).toEqual(["warmup 40", "drop 64", "working 64"]);
    expect(byId(timelineGhosts(lone, { kind: "tool", tool: "drop" }, context), "drop:bench:1").label).toBe("Drop set of the drop set · 50 kg");
    // With a drop set of its own, the copy goes after that one, and Delete takes it too.
    const chain = [ex("bench", [todo(40, 10, "warmup"), todo(64, 8, "drop"), todo(50, 8, "drop")])];
    expect(byId(timelineGhosts(chain, { kind: "tool", tool: "set" }, context), "add:bench:2").action).toEqual({ do: "copy-set", key: "bench", index: 1 });
    expect(types(copySet(chain, "bench", 1)?.exercises)).toEqual(["warmup 40", "drop 64", "drop 50", "working 64"]);
    expect(byId(timelineGhosts(chain, { kind: "set", key: "bench", index: 1 }, context), "delete").label).toBe("Delete the drop set and its drop set");
    // A working set after it can become a drop set of it.
    const after = [ex("bench", [todo(40, 10, "warmup"), todo(64, 8, "drop"), todo(80, 8)])];
    expect(byId(timelineGhosts(after, { kind: "tool", tool: "drop" }, context), "todrop:bench:2").label).toBe("Set 1 becomes a drop set of the drop set");
    expect(byId(timelineGhosts(after, { kind: "set", key: "bench", index: 2 }, context), "drop").label).toBe("Make it a drop set of the drop set");
  });

  it("Exercise, with a cool-down: the end of the workout itself, the cool-down's first place, and its last", () => {
    const list = [ex("bench", [todo(80, 8)]), ex("row", [todo(60, 8)]), ex("stretch", [todo()], { part: "cooldown" })];
    const tool = timelineGhosts(list, { kind: "tool", tool: "exercise" }, context);
    expect(all(tool).map((ghost) => ghost.id).filter((id) => !id.startsWith("join"))).toEqual(["new:0", "new:1", "new:2", "cool:2", "new:3"]);
    expect(byId(tool, "new:2").label).toBe("New exercise here, last of the workout");
    expect(byId(tool, "new:2").action).toEqual({ do: "add-exercise", before: "stretch", part: null });
    expect(byId(tool, "cool:2").label).toBe("First of the cool-down");
    expect(byId(tool, "cool:2").action).toEqual({ do: "add-exercise", before: "stretch", part: "cooldown" });
    expect(byId(tool, "new:3").label).toBe("Last of the cool-down");
    expect(byId(tool, "new:3").action).toEqual({ do: "add-exercise", before: null, part: "cooldown" });
    const picked = timelineGhosts(list, { kind: "tool", tool: "exercise", pick: "curl" }, context);
    expect(byId(picked, "new:2").label).toBe("Add it here, last of the workout");
    expect(byId(picked, "new:2").action).toEqual({ do: "add-exercise", before: "stretch", part: null, pick: "curl" });
    expect(byId(picked, "cool:2").action).toEqual({ do: "add-exercise", before: "stretch", part: "cooldown", pick: "curl" });
    // Without a cool-down nothing changes: the last place is last.
    expect(byId(timelineGhosts(list.slice(0, 2), { kind: "tool", tool: "exercise" }, context), "new:2").label).toBe("New exercise here, last");
  });

  it("Warm-up: one more warm-up after the last, not on an exercise with none or ahead of a set done", () => {
    const items = timelineGhosts(workout(), { kind: "tool", tool: "warmup" }, context);
    expect(all(items).map((ghost) => ghost.id)).toEqual(["warmmore:bench", "warm:row", "warm:press", "warm:pull"]);
    expect(shape(inserted(byId(items, "warmmore:bench"), workout()).find((each) => each.key === "bench"))).toBe("w40 w w80 w80 w80");
    expect(byId(items, "warmmore:bench").focus).toBe("set:bench:1");
    const going = [ex("bench", [ticked(todo(40, 10, "warmup")), todo(80, 8), todo(80, 8)])];
    expect(ids(timelineGhosts(going, { kind: "tool", tool: "warmup" }, context), "warmmore:")).toEqual(["warmmore:bench"]);
    const done = [ex("bench", [ticked(todo(40, 10, "warmup")), ticked(todo(80, 8))])];
    expect(ids(timelineGhosts(done, { kind: "tool", tool: "warmup" }, context), "warmmore:")).toEqual([]);
  });

  it("Failure: a body-weight lift too, its added set with the reps and a +", () => {
    const pulls = [ex("pullups", [todo(null, 8), todo(null, 8)])];
    const items = timelineGhosts(pulls, { kind: "tool", tool: "failure" }, withPullups);
    expect(ids(items, "fail:")).toEqual(["fail:pullups:0", "fail:pullups:1"]);
    expect(byId(items, "addfail:pullups").label).toBe("Add a set to failure · 8+ reps");
    expect(shape(inserted(byId(items, "addfail:pullups"), pulls)[0])).toBe("w w w!");
    // A timed one still has none.
    expect(all(timelineGhosts([ex("plank", [todo()])], { kind: "tool", tool: "failure" }, context))).toEqual([]);
  });
});

describe("pause", () => {
  const base = (): DraftWorkout => ({
    id: "w", date: "2026-12-09", startedAt: "2026-12-09T10:00:00Z", endedAt: null, name: null, restFor: 120,
    exercises: [ex("row", [{ ...todo(60, 10), doneAt: "2026-12-09T10:05:00Z" }, todo(60, 10)])],
    restEndsAt: "2026-12-09T10:07:00Z",
  });
  const t = (time: string) => Date.parse(`2026-12-09T${time}Z`);

  it("leaves paused time out of the clock, the pause still on as well", () => {
    const paused = { ...base(), pausedAt: "2026-12-09T10:06:00Z", pausedSeconds: 30 };
    expect(pausedFor(paused, t("10:08:00"))).toBe(150);
    expect(workoutStatus(paused, t("10:10:00")).startsWith("5:30")).toBe(true);
  });

  it("resumed, a running rest ends as much later as the pause was long", () => {
    const resumed = resumeAt({ ...base(), pausedAt: "2026-12-09T10:06:00Z" }, t("10:09:00"));
    expect(resumed.took).toBe(180);
    expect(resumed.restEndsAt).toBe("2026-12-09T10:10:00.000Z");
    expect(resumed.pausedSeconds).toBe(180);
  });

  it("a rest that had ended before the pause stays ended", () => {
    const resumed = resumeAt({ ...base(), pausedAt: "2026-12-09T10:08:00Z" }, t("10:09:00"));
    expect(resumed.restEndsAt).toBe("2026-12-09T10:07:00Z");
  });
});
