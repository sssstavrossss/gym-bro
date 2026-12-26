// The timeline's ghosts (README, *Logging a workout* → *Ghosts*): with nothing dragged, a row pressed or a tool tapped
// turns the timeline into what it can become. Every change is a ghost in its own place, and what can't be a place
// folds away. A tap on a ghost does it (components/TimelineGhosts.vue runs its action); Cancel changes nothing.
//
// What a press can do is limited on purpose: a set stays in its exercise (delete it there and add one in the other
// instead), and moves within it only as what it becomes (a warm-up first, a drop set after a set), never as a plain
// reorder. An exercise moves between the others, joins a superset, or changes where it is.
import { canDropFrom, canJoin, copySet, dropsFrom, emptySet, exerciseGroups, roundOf, roundPart, roundToAdd, samePart, setRounds, type DraftExercise, type DraftSet, type Round, type SetType, type WorkoutPart } from "./workout";
import { setLabels } from "./setEntry";
import { remade } from "./setIdentity";
import { shortExercise } from "./copyDay";
import { listed } from "./priorities";
import { moveExercise, PART_NAMES, setUnit, splitOff, workingAt, type MoveContext } from "./timelineMove";
import { dropKg, type ToolId } from "./workoutTools";

/** What opened the ghosts: a set, an exercise, a whole superset (by its own heading), or a tool (with a tray pick). */
export type GhostHeld =
  | { kind: "set"; key: string; index: number }
  | { kind: "exercise"; key: string }
  | { kind: "run"; key: string }
  | { kind: "tool"; tool: ToolId; pick?: string };

/** How a ghost reads: a move (quiet, often one slim line), a change, a join, or one that takes something away (red). */
export type GhostTone = "move" | "act" | "join" | "away";

/** What a ghost does, as data: the sheet runs it (state/workout, the dock, the rest, the picker, Swap). */
export type GhostAction =
  /** A new exercise list, worked out here (a move, a join, a set placed). */
  | { do: "take"; exercises: DraftExercise[]; said: string }
  /** One set put in at `at` of its exercise; Undo is told it's the new one, beside sets just like it (#442). */
  | { do: "insert-set"; key: string; at: number; set: DraftSet; said: string }
  | { do: "copy-set"; key: string; index: number }
  | { do: "set-type"; key: string; index: number; type: SetType }
  | { do: "failure"; key: string; index: number }
  | { do: "numbers"; key: string; index: number }
  /** Set `index`: a working set goes with its drop sets (state/workout `removeSet`). */
  | { do: "delete-set"; key: string; index: number }
  | { do: "remove"; keys: string[] }
  /** `round`: the round it finishes, when the sets are uneven (`roundToAdd`). */
  | { do: "add-set"; keys: string[]; round?: number }
  | { do: "warmups"; key: string }
  /** Joins the exercise to the one before it, or splits it off (state/workout `toggleSuperset`). */
  | { do: "superset"; key: string }
  | { do: "split-all"; keys: string[] }
  | { do: "rest"; key: string }
  | { do: "swap"; key: string }
  | { do: "how-to"; exerciseId: string }
  /** After a break: back to the usual weights (`off`), or ease in again (state/workout `setEaseOff`). */
  | { do: "ease"; off: boolean }
  /**
   * The picker, for this place; with `pick`, that exercise goes straight there. With `join`, it goes at the end of the
   * run just above `before` (the last run with null) and joins it, as a superset or a circuit.
   */
  | { do: "add-exercise"; before: string | null; part: WorkoutPart | null; pick?: string; join?: boolean };

/** A change in its place. `focus`: the timeline row (a `data-row`) to keep in view once it's done. */
export interface Ghost {
  id: string;
  label: string;
  icon: string;
  tone: GhostTone;
  slim?: boolean;
  action: GhostAction;
  focus?: string;
}

/** The rows the ghosts sit among: the timeline as it would be folded for what's held. */
export type GhostItem =
  | { kind: "exercise"; id: string; key: string; exerciseId: string; number: string; sets: number; held: boolean }
  | { kind: "run"; id: string; names: string; held: boolean }
  | { kind: "set"; id: string; key: string; index: number; label: string; type: SetType; held: boolean; lane: boolean }
  | { kind: "ghost"; id: string; ghost: Ghost; lane: boolean }
  /** A box round an exercise or superset: what's held (`own`), or one it can join (its join ghost at its end). */
  | { kind: "frame"; id: string; items: GhostItem[]; join: Ghost | null; own: boolean };

export interface GhostContext extends MoveContext {
  /** "2:30": an exercise's rest between sets, for its Rest ghost. */
  restOf: (exercise: DraftExercise) => string;
  /** After a break, a lift eased back in can go back to its usual weights, or ease in again (README *After a break*). */
  easeOf?: (exercise: DraftExercise) => { off: boolean; kg: number } | null;
}

const ord = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

/** Each exercise's number on the timeline: 1, 2, 3a, 3b (a superset is one number, its exercises lettered). */
export function exerciseNumbers(exercises: readonly DraftExercise[]): Map<string, string> {
  const map = new Map<string, string>();
  exerciseGroups(exercises).forEach((run, r) => run.forEach((exercise, k) => map.set(exercise.key, `${r + 1}${run.length > 1 ? "abcdefghij"[k] ?? "" : ""}`)));
  return map;
}

/** The set a drop set hangs off: a working set, or a drop set with nothing to drop from (`dropsFrom`, #448). */
function parentOf(sets: readonly DraftSet[], index: number): number {
  let parent = index;
  while (dropsFrom(sets, parent)) parent--;
  return parent;
}

/** That set in a label: "set 2", or "the drop set". */
function parentName(sets: readonly DraftSet[], index: number): string {
  const parent = parentOf(sets, index);
  return sets[parent].type === "drop" ? "the drop set" : `set ${setLabels(sets)[parent]}`;
}

/** "set 2", "the warm-up", "the drop set". */
function setWord(sets: readonly DraftSet[], index: number): string {
  const set = sets[index];
  return set.type === "warmup" ? "the warm-up" : set.type === "drop" ? "the drop set" : `set ${setLabels(sets)[index]}`;
}

/**
 * What stays open while the ghosts are up, and once one is done: a set opens only its own exercise (it never leaves
 * it); an exercise or a superset folds them all; a tool that lands among sets (Set, Drop, Failure) opens them all,
 * the others fold them. Pairs for the timeline's `setFolds`: each run's first exercise, open or not.
 */
export function ghostFolds(exercises: readonly DraftExercise[], held: GhostHeld): [string, boolean][] {
  const open = held.kind === "tool" && (held.tool === "set" || held.tool === "drop" || held.tool === "failure");
  return exerciseGroups(exercises).map((run) => [run[0].key, open || (held.kind === "set" && run.some((each) => each.key === held.key))]);
}

/** The timeline as the ghosts show it for what's held. */
export function timelineGhosts(exercises: readonly DraftExercise[], held: GhostHeld, context: GhostContext): GhostItem[] {
  const build = new Builder(exercises, context);
  if (held.kind === "set") return build.forSet(held.key, held.index);
  if (held.kind === "exercise" || held.kind === "run") return build.forExercise(held.key, held.kind === "run");
  if (held.tool === "exercise") return build.forNewExercise(held.pick ?? null);
  if (held.tool === "set") return build.forSetTool();
  return build.forTool(held.tool);
}

/** Every ghost in the items, by id. */
export function ghostsOf(items: readonly GhostItem[]): Map<string, Ghost> {
  const map = new Map<string, Ghost>();
  const walk = (list: readonly GhostItem[]) => list.forEach((item) => {
    if (item.kind === "ghost") map.set(item.id, item.ghost);
    if (item.kind === "frame") {
      if (item.join) map.set(item.join.id, item.join);
      walk(item.items);
    }
  });
  walk(items);
  return map;
}

class Builder {
  private readonly runs: DraftExercise[][];
  private readonly numbers: Map<string, string>;
  constructor(private readonly exercises: readonly DraftExercise[], private readonly context: GhostContext) {
    this.runs = exerciseGroups(exercises);
    this.numbers = exerciseNumbers(exercises);
  }

  private nameOf = (exercise: DraftExercise) => this.context.nameOf(exercise.exerciseId);
  /** "Barbell Bench Press", for a join's label, which names every exercise it joins. */
  private shortOf = (exercise: DraftExercise) => shortExercise(this.nameOf(exercise));
  /** On a clock: only a run's first exercise carries `timed`, so the others ask it (#414). */
  private clocked = (exercise: DraftExercise) => !!this.runs.find((run) => run.includes(exercise))?.[0].timed;
  private weights = (exercise: DraftExercise) => this.context.measureOf(exercise.exerciseId) === "weight_reps" && !this.clocked(exercise);
  /** Pull-ups, dips: reps with no weight, still taken to a RIR. */
  private bodyweight = (exercise: DraftExercise) => this.context.measureOf(exercise.exerciseId) === "reps" && !this.clocked(exercise);

  private runHead(run: DraftExercise[], held = false): GhostItem[] {
    return run.length > 1 ? [{ kind: "run", id: `run:${run[0].key}`, names: run.length > 2 ? "Circuit" : "Superset", held }] : [];
  }
  private head(exercise: DraftExercise, held = false): GhostItem {
    return { kind: "exercise", id: `ex:${exercise.key}`, key: exercise.key, exerciseId: exercise.exerciseId, number: this.numbers.get(exercise.key) ?? "", sets: exercise.sets.length, held };
  }
  private set(exercise: DraftExercise, index: number, lane: boolean, held = false): GhostItem {
    const set = exercise.sets[index];
    return { kind: "set", id: `set:${exercise.key}:${index}`, key: exercise.key, index, label: setLabels(exercise.sets)[index], type: set.type, held, lane };
  }
  private item(ghost: Ghost, lane = false): GhostItem {
    return { kind: "ghost", id: ghost.id, ghost, lane };
  }

  // ---- A set: its own exercise open, the rest folded ----
  forSet(key: string, index: number): GhostItem[] {
    const out: GhostItem[] = [];
    const source = this.exercises.find((each) => each.key === key);
    if (!source?.sets[index]) return out;
    const { start, end } = setUnit(source.sets, index);
    const set = source.sets[index];
    const single = end - start === 1;
    const canPlace = this.weights(source) && single;
    for (const run of this.runs) {
      out.push(...this.runHead(run));
      for (const exercise of run) {
        const lane = run.length > 1;
        out.push(this.head(exercise));
        if (exercise.key !== key) continue;
        const rest = source.sets.map((_, i) => i).filter((i) => i < start || i >= end);
        const hasWarmups = source.sets.some((each) => each.type === "warmup");
        for (let at = 0; at <= rest.length; at++) {
          if (at === start) {
            for (let i = start; i < end; i++) out.push(this.set(source, i, lane, true));
            this.setInPlace(source, index).forEach((ghost) => out.push(this.item(ghost, lane)));
          } else {
            // A done set stays where it is, and no set goes inside a drop chain or before one already done (#412, #416).
            const next = at < rest.length ? source.sets[rest[at]] : null;
            const places = canPlace && !set.doneAt && next?.type !== "drop" && !next?.doneAt;
            if (at === 0 && places && !hasWarmups && set.type === "working") {
              out.push(this.item({ id: "warmup-first", tone: "act", icon: "flame", label: "Make it a warm-up, first", action: { do: "take", exercises: placed(this.exercises, key, start, end, 0, "warmup"), said: "Made it a warm-up" }, focus: `set:${key}:0` }, lane));
            }
            // Hung off the set before it: a drop set of that one.
            const prev = at > 0 ? source.sets[rest[at - 1]] : null;
            if (prev && places && prev.type !== "warmup" && set.type !== "warmup") {
              out.push(this.item({ id: `drop:${at}`, tone: "act", icon: "stairs", slim: true, label: `Drop set of ${parentName(source.sets, rest[at - 1])}`, action: { do: "take", exercises: placed(this.exercises, key, start, end, at, "drop"), said: "Made it a drop set" }, focus: `set:${key}:${at}` }, lane));
            }
          }
          if (at < rest.length) out.push(this.set(source, rest[at], lane));
        }
      }
    }
    return out;
  }
  /**
   * Copy in a superset is the whole round again (lib/workout.ts `copySet`); a drop set of the set before it is copied as
   * another drop set, and one with nothing to drop from as a working set (#443).
   */
  private copyLabel(exercise: DraftExercise, index: number, word: string): string {
    const run = this.runs.find((each) => each.includes(exercise)) ?? [exercise];
    const round = run.length > 1 && !dropsFrom(exercise.sets, index) ? roundOf(this.exercises, exercise.key, index) : null;
    if (!round) return exercise.sets[index].type === "drop" && !dropsFrom(exercise.sets, index) ? "Copy it as a working set" : `Copy ${word} right after`;
    return `Copy the ${round.warmup ? "warm-up round" : "round"} · ${this.gets(round, run)}`;
  }
  /** Who a copy of a round gives a set: "a set each", or on a round without a set of every exercise, those it has (#438). */
  private gets(round: Round, run: readonly DraftExercise[]): string {
    const part = roundPart(round, run);
    return part ? `a set of ${listed(part.map(this.nameOf))}` : "a set each";
  }
  private copyFocus(key: string, index: number): string {
    return `set:${key}:${copySet(this.exercises, key, index)?.copies.find((copy) => copy.key === key)?.at ?? index + 1}`;
  }
  /** What changes the held set where it is. Delete goes last, in red. */
  private setInPlace(exercise: DraftExercise, index: number): Ghost[] {
    const set = exercise.sets[index];
    const key = exercise.key;
    const own = `set:${key}:${index}`;
    const word = setWord(exercise.sets, index);
    // A working set and its drop sets go together: a drop set is never left with nothing to drop from.
    const unit = setUnit(exercise.sets, index).end - index;
    const out: Ghost[] = [{ id: "copy", tone: "act", icon: "copy", label: this.copyLabel(exercise, index, word), action: { do: "copy-set", key, index }, focus: this.copyFocus(key, index) }];
    // A working set with no drop set after it can have one, its reps as the hint; not where the set after it is done.
    const after = exercise.sets[index + 1];
    if (this.weights(exercise) && set.type === "working" && after?.type !== "drop" && !after?.doneAt) {
      out.push({ id: "add-drop", tone: "act", icon: "stairs", label: "Add a drop set after it", action: { do: "insert-set", key, at: index + 1, set: { ...emptySet("drop"), reps: set.reps }, said: "Drop set added" }, focus: `set:${key}:${index + 1}` });
    }
    if (this.weights(exercise)) {
      if (set.type === "working" && canDropFrom(exercise.sets, index)) {
        out.push({ id: "drop", tone: "act", icon: "stairs", label: `Make it a drop set of ${parentName(exercise.sets, index - 1)}`, action: { do: "set-type", key, index, type: "drop" }, focus: own });
      }
      // A warm-up made a working set goes after the warm-ups (state/workout `setSetType`), and the view follows it.
      if (set.type !== "working") out.push({ id: "working", tone: "act", icon: "dumbbell", label: "Make it a working set", action: { do: "set-type", key, index, type: "working" }, focus: `set:${key}:${workingAt(exercise.sets, index)}` });
      // The first set after the warm-ups, or set 1 with none (#416).
      if (set.type === "working" && unit === 1 && exercise.sets.slice(0, index).every((each) => each.type === "warmup")) {
        out.push({ id: "warmup", tone: "act", icon: "flame", label: index > 0 ? "Make it a warm-up too" : "Make it a warm-up", action: { do: "set-type", key, index, type: "warmup" }, focus: own });
      }
      if (set.type !== "warmup" && set.rir !== 0) out.push({ id: "failure", tone: "act", icon: "bolt", label: "Taken to failure · RIR 0", action: { do: "failure", key, index }, focus: own });
    }
    out.push({ id: "numbers", tone: "act", icon: "edit", label: "Its numbers, on the dock", action: { do: "numbers", key, index }, focus: own });
    const drops = unit > 1 ? ` and its ${unit > 2 ? "drop sets" : "drop set"}` : "";
    out.push(unit === exercise.sets.length
      ? { id: "delete", tone: "away", icon: "trash", label: "Delete · the exercise goes too", action: { do: "remove", keys: [key] } }
      : { id: "delete", tone: "away", icon: "trash", label: `Delete ${word}${drops}`, action: { do: "delete-set", key, index }, focus: `set:${key}:${Math.max(0, index - 1)}` });
    return out;
  }

  // ---- An exercise (or a whole superset): all folded, a ghost at every gap, a frame round each it can join ----
  forExercise(key: string, wholeRun: boolean): GhostItem[] {
    const out: GhostItem[] = [];
    const fromRun = this.runs.find((run) => run.some((each) => each.key === key));
    if (!fromRun) return out;
    const whole = wholeRun || fromRun.length === 1;
    const others = this.runs.map((run) => run.filter((each) => (whole ? !fromRun.includes(each) : each.key !== key))).filter((run) => run.length);
    // Where each exercise is, and in which part: a move into the cool-down may keep the order.
    const order = (list: readonly DraftExercise[]) => list.map((each) => `${each.key}:${each.part ?? ""}`).join(",");
    const now = order(this.exercises);
    const held = fromRun.find((each) => each.key === key)!;
    const name = whole && fromRun.length > 1 ? `the ${fromRun.length > 2 ? "circuit" : "superset"}` : this.nameOf(held);
    const coolAt = others.findIndex((run) => run[0].part === "cooldown");
    let o = 0;
    // A move says where it goes, as a drag's question does: out of its superset, or into another part (#417).
    const moved = (id: string, exercises: DraftExercise[], asks: boolean, at: number) => {
      const part = exercises.find((each) => each.key === key)?.part ?? null;
      const into = part !== (held.part ?? null) ? PART_NAMES[part ?? "main"] : null;
      const label = !whole ? "Take it out" : into ? `To ${into}` : "Move here";
      const said = !whole ? `Took ${name} out` : into ? `Moved ${name} to ${into}` : `Moved ${name}`;
      out.push(this.item({ id, tone: asks ? "act" : "move", icon: "move", slim: !asks, label: `${label} · ${ord(at + 1)}`, action: { do: "take", exercises, said }, focus: `ex:${key}` }));
    };
    const gap = (at: number) => {
      const verdict = moveExercise(this.exercises, { key, whole, at }, this.context);
      if (verdict.ok && order(verdict.exercises) !== now) moved(`gap:${at}`, verdict.exercises, !!verdict.ask, at);
      // Where that place keeps it out of the cool-down, the cool-down's first place too, under its heading (#419).
      const stays = verdict.ok && verdict.exercises.find((each) => each.key === key)?.part !== "cooldown";
      if (at !== coolAt || at === 0 || !stays) return;
      const cool = moveExercise(this.exercises, { key, whole, at, part: "cooldown" }, this.context);
      if (!cool.ok || order(cool.exercises) === now) return;
      moved(`cool:${this.runs.findIndex((run) => run[0].part === "cooldown")}`, cool.exercises, !!cool.ask, at);
    };
    for (const run of this.runs) {
      const isFrom = run === fromRun;
      const rest = others[o];
      if (!isFrom || !whole) gap(o);
      const rows: GhostItem[] = [...this.runHead(run, isFrom && whole && run.length > 1), ...run.map((exercise) => this.head(exercise, isFrom && (whole || exercise.key === key)))];
      if (isFrom && whole) {
        // Its own place: what changes it, right under it.
        const acts = run.length > 1 ? this.runInPlace(run) : this.exerciseInPlace(held, run);
        out.push({ kind: "frame", id: "frame:own", items: [...rows, ...acts.map((ghost) => this.item(ghost, true))], join: null, own: true });
        continue;
      }
      if (isFrom) {
        // Held out of its superset: its own place stays in the frame, with what changes it under it.
        const inner: GhostItem[] = [];
        for (const row of rows) {
          inner.push(row);
          if (row.kind === "exercise" && row.held) inner.push(...this.exerciseInPlace(held, run).map((ghost) => this.item(ghost, true)));
        }
        out.push({ kind: "frame", id: `frame:${o}`, items: inner, join: null, own: true });
      } else {
        // A run it can join gets a frame, with the join as a ghost inside it, at its end.
        const verdict = moveExercise(this.exercises, { key, whole, at: o, join: true }, this.context);
        const join: Ghost | null = verdict.ok && rest
          ? { id: `join:${o}`, tone: "join", icon: "link", label: `${verdict.ask?.action ?? (rest.length + (whole ? fromRun.length : 1) > 2 ? "Circuit" : "Superset")} with ${rest.map(this.shortOf).join(" + ")}`, action: { do: "take", exercises: verdict.exercises, said: verdict.ask?.action ?? "Joined" }, focus: `ex:${key}` }
          : null;
        out.push({ kind: "frame", id: `frame:${o}`, items: rows, join, own: false });
      }
      if (rest) o++;
    }
    gap(others.length);
    return out;
  }
  /**
   * Warm-ups can go before a weights exercise with none yet, until a working set is done; a weight need not be typed
   * (a workout not started shows only hints): `addWarmups` ramps up to the typed, suggested or last weight, else adds one.
   */
  private canWarmUp(exercise: DraftExercise): boolean {
    return this.weights(exercise) && !exercise.part && !exercise.sets.some((set) => set.type === "warmup" || set.doneAt);
  }
  private exerciseInPlace(exercise: DraftExercise, run: DraftExercise[]): Ghost[] {
    const key = exercise.key;
    const own = `ex:${key}`;
    const out: Ghost[] = [{ id: "add-set", tone: "act", icon: "plus", label: "One more set, at its end", action: { do: "add-set", keys: [key] }, focus: own }];
    if (this.canWarmUp(exercise)) {
      out.push({ id: "add-warmups", tone: "act", icon: "flame", label: "Warm-up sets before it", action: { do: "warmups", key }, focus: own });
    }
    const split = this.split(exercise);
    if (split) out.push({ id: "split", tone: "act", icon: "link", label: `Split from ${this.nameOf(run[run.indexOf(exercise) - 1])}`, action: split, focus: own });
    if (!run[0].timed) out.push({ id: "rest", tone: "act", icon: "timer", label: `${run.length > 1 ? "Rest between rounds" : "Rest between sets"} · ${this.context.restOf(exercise)}`, action: { do: "rest", key }, focus: own });
    out.push({ id: "swap", tone: "act", icon: "swap", label: "Swap for another exercise", action: { do: "swap", key }, focus: own });
    const ease = this.context.easeOf?.(exercise);
    if (ease) {
      const kg = `${Number(ease.kg.toFixed(2))} kg`;
      out.push(ease.off
        ? { id: "ease-off", tone: "act", icon: "undo", label: `Use my usual weights · ${kg}`, action: { do: "ease", off: true }, focus: own }
        : { id: "ease-on", tone: "act", icon: "sprout", label: `Ease in again · ${kg}`, action: { do: "ease", off: false }, focus: own });
    }
    out.push({ id: "how-to", tone: "act", icon: "info", label: "How to do it", action: { do: "how-to", exerciseId: exercise.exerciseId }, focus: own });
    out.push({ id: "remove", tone: "away", icon: "trash", label: `Remove ${this.nameOf(exercise)}`, action: { do: "remove", keys: [key] } });
    return out;
  }
  /** Splitting an exercise off its superset, as every split does (lib/timelineMove.ts `splitOff`); none where it can't. */
  private split(exercise: DraftExercise): GhostAction | null {
    const verdict = splitOff(this.exercises, exercise.key, this.context);
    return verdict.ok ? { do: "take", exercises: verdict.exercises, said: "Split apart" } : null;
  }
  /** One more round, a set each; or with the sets uneven, a set for the ones its first round missing one lacks (#419). */
  private roundAdd(run: DraftExercise[]): Pick<Ghost, "label" | "action"> {
    const { exercises, finish } = roundToAdd(run);
    const keys = exercises.map((each) => each.key);
    return finish
      ? { label: `Finish round ${finish} · a set of ${listed(exercises.map(this.nameOf))}`, action: { do: "add-set", keys, round: finish } }
      : { label: "One more round · a set each", action: { do: "add-set", keys } };
  }
  /** A whole superset, by its own heading. */
  private runInPlace(run: DraftExercise[]): Ghost[] {
    const own = `ex:${run[0].key}`;
    const word = run.length > 2 ? "circuit" : "superset";
    const keys = run.map((each) => each.key);
    const out: Ghost[] = [{ id: "add-round", tone: "act", icon: "plus", ...this.roundAdd(run), focus: own }];
    if (!run[0].timed) out.push({ id: "rest", tone: "act", icon: "timer", label: `Rest after each round · ${this.context.restOf(run[0])}`, action: { do: "rest", key: run[0].key }, focus: own });
    out.push({ id: "split-all", tone: "act", icon: "link", label: `Split the ${word} apart`, action: { do: "split-all", keys: keys.slice(1) }, focus: own });
    out.push({ id: "remove", tone: "away", icon: "trash", label: `Remove the ${word} · ${run.length} exercises`, action: { do: "remove", keys } });
    return out;
  }

  /**
   * Whether a new exercise can join this run: not one on a clock or in the warm-up or cool-down, not one started (its
   * done sets would be paired with sets not done), and not one it's in already (it can't be done with itself).
   */
  private canTakeNew(run: readonly DraftExercise[], pick: string | null): boolean {
    return !run[0].timed && !run[0].part && !run.some((each) => each.sets.some((set) => set.doneAt) || each.exerciseId === pick);
  }

  // ---- The Exercise tool, or a pick from the tray: all folded, a ghost at every gap, a frame round each it can join ----
  forNewExercise(pick: string | null): GhostItem[] {
    const out: GhostItem[] = [];
    const runs = this.runs;
    const icon = pick ? "plus" : "dumbbell";
    const coolAt = runs.findIndex((run) => run[0].part === "cooldown");
    const gap = (at: number) => {
      const before = runs[at]?.[0] ?? null;
      const part = (before ?? runs.at(-1)?.[0])?.part ?? null;
      const last = at === runs.length;
      const go = (to: WorkoutPart | null) => ({ do: "add-exercise" as const, before: before?.key ?? null, part: to, ...(pick ? { pick } : {}) });
      // With a cool-down: the end of the workout itself, and the cool-down's first place (#419).
      if (at === coolAt && at > 0) {
        out.push(this.item({ id: `new:${at}`, tone: "act", icon, label: `${pick ? "Add it here" : "New exercise here"}, last of the workout`, action: go(null) }));
        out.push(this.item({ id: `cool:${at}`, tone: "move", icon, slim: true, label: "First of the cool-down", action: go("cooldown") }));
        return;
      }
      const inCool = last && part === "cooldown";
      out.push(this.item({
        id: `new:${at}`, tone: last && !inCool ? "act" : "move", icon, slim: !last || inCool,
        label: inCool ? "Last of the cool-down" : pick ? (last ? "Add it here, last" : `Add it here · ${ord(at + 1)}`) : last ? "New exercise here, last" : `New exercise here · ${ord(at + 1)}`,
        action: go(part),
      }));
    };
    runs.forEach((run, at) => {
      gap(at);
      const names = run.map(this.shortOf).join(" + ");
      const kind = run.length > 1 ? "circuit" : "superset";
      const join: Ghost | null = this.canTakeNew(run, pick)
        ? {
          id: `join:${at}`, tone: "join", icon: "link",
          label: pick ? `${run.length > 1 ? "Circuit" : "Superset"} with ${names}` : `New exercise · a ${kind} with ${names}`,
          action: { do: "add-exercise", before: runs[at + 1]?.[0].key ?? null, part: null, join: true, ...(pick ? { pick } : {}) },
        }
        : null;
      out.push({ kind: "frame", id: `frame:${at}`, items: [...this.runHead(run), ...run.map((exercise) => this.head(exercise))], join, own: false });
    });
    gap(runs.length);
    return out;
  }

  // ---- The Set tool: every exercise open, a ghost after each set (a copy of the one it lands after) ----
  // A copy goes after its round (lib/workout.ts `copySet`), so a set followed by its drop set has its ghost after the
  // drop; in a superset a ghost copies the whole round, under the round's first exercise.
  forSetTool(): GhostItem[] {
    const out: GhostItem[] = [];
    for (const run of this.runs) {
      out.push(...this.runHead(run));
      const rounds = setRounds(run);
      const short = roundToAdd(run);
      // With the sets uneven, the round it finishes, in `rounds`.
      const finishAt = short.finish ? rounds.indexOf(rounds.filter((round) => !round.warmup)[short.finish - 1]) : -1;
      const roundAt = (exercise: DraftExercise, i: number) => rounds.findIndex((round) => round.sets.some((one) => one.exercise === exercise && one.index === i));
      for (const exercise of run) {
        const lane = run.length > 1;
        out.push(this.head(exercise));
        exercise.sets.forEach((set, i) => {
          out.push(this.set(exercise, i, lane));
          const last = i === exercise.sets.length - 1;
          const next = exercise.sets[i + 1];
          let label: string;
          // The set the ghost copies: this one, or in a superset its round's first set here (its drop sets stay).
          let from = i;
          if (lane) {
            // One ghost a round: under its first exercise's last set in it, drop sets included.
            const r = roundAt(exercise, i);
            const round = rounds[r];
            if (!round || round.sets[0].exercise !== exercise) return;
            const own = round.sets.filter((one) => one.exercise === exercise);
            if (own[own.length - 1].index !== i) return;
            from = own[0].index;
            // With the sets uneven, the first round missing a set gets a ghost that finishes it, and the part rounds
            // after it none: a copy of one would leave the sets more uneven (#419). Its sets go on the end of the
            // exercises that lack the round, after their own done sets, so it's there whatever is done.
            if (finishAt >= 0 && r >= finishAt) {
              const [first] = short.exercises;
              if (r === finishAt) out.push(this.item({ id: `add:${exercise.key}:${i}`, tone: "act", icon: "plus", ...this.roundAdd(run), focus: `set:${first.key}:${first.sets.length}` }, lane));
              return;
            }
            const work = rounds.slice(0, r + 1).filter((each) => !each.warmup).length;
            label = round.warmup ? `A warm-up round here · ${this.gets(round, run)}` : r === rounds.length - 1 ? "One more round · a set each" : `A round here · a copy of round ${work}`;
          } else if (set.type === "drop") {
            // After a drop chain, a copy of the set it hangs off, none inside the chain.
            if (next?.type === "drop") return;
            from = parentOf(exercise.sets, i);
            label = `${last ? "One more set" : "A set here"} · a copy of ${parentName(exercise.sets, i)}`;
          } else if (next?.type === "drop") return;
          else label = last ? `One more set of ${this.nameOf(exercise)}` : `A set here · a copy of ${setWord(exercise.sets, i)}`;
          // A copy never goes between two sets already done (#412).
          if (next?.doneAt) return;
          out.push(this.item({
            id: `add:${exercise.key}:${i}`, tone: last ? "act" : "move", icon: "plus", slim: !last,
            label, action: { do: "copy-set", key: exercise.key, index: from }, focus: this.copyFocus(exercise.key, from),
          }, lane));
        });
      }
    }
    return out;
  }

  // ---- The other tools: each puts a ghost only where it fits ----
  forTool(tool: ToolId): GhostItem[] {
    const out: GhostItem[] = [];
    const runs = this.runs;
    const ghost = (lane: boolean, each: Ghost) => out.push(this.item(each, lane));
    runs.forEach((run, r) => {
      // Only where `toggleSuperset` would join them: not across parts, and not an exercise with itself (#415).
      const above = runs[r - 1]?.at(-1);
      if (tool === "superset" && above && !run[0].timed && !runs[r - 1][0].timed && samePart(above, run[0]) && canJoin(above, run[0])) {
        const joined = [...runs[r - 1], ...run];
        ghost(false, { id: `join:${run[0].key}`, tone: "join", icon: "link", label: `${joined.length > 2 ? "Circuit" : "Superset"} · ${joined.map(this.shortOf).join(" + ")}`, action: { do: "superset", key: run[0].key }, focus: `ex:${run[0].key}` });
      }
      out.push(...this.runHead(run));
      run.forEach((exercise, k) => {
        const lane = run.length > 1;
        out.push(this.head(exercise));
        const weights = this.weights(exercise);
        const toFailure = weights || this.bodyweight(exercise);
        const split = tool === "superset" ? this.split(exercise) : null;
        if (split) ghost(lane, { id: `split:${exercise.key}`, tone: "act", icon: "link", label: `Split ${this.nameOf(exercise)} off`, action: split, focus: `ex:${exercise.key}` });
        if (tool === "warmup" && this.canWarmUp(exercise)) {
          ghost(lane, { id: `warm:${exercise.key}`, tone: "act", icon: "flame", label: `Warm-ups before ${this.nameOf(exercise)}`, action: { do: "warmups", key: exercise.key }, focus: `ex:${exercise.key}` });
        }
        // One more warm-up, after the last one (not into the cool-down, nor ahead of a set already done).
        const lastWarm = exercise.sets.map((each, i) => (each.type === "warmup" ? i : -1)).filter((i) => i >= 0).at(-1);
        if (tool === "warmup" && weights && !exercise.part && lastWarm != null && !exercise.sets[lastWarm + 1]?.doneAt) {
          ghost(lane, {
            id: `warmmore:${exercise.key}`, tone: "act", icon: "flame", label: "One more warm-up",
            action: { do: "insert-set", key: exercise.key, at: lastWarm + 1, set: emptySet("warmup"), said: "Warm-up added" }, focus: `set:${exercise.key}:${lastWarm + 1}`,
          });
        }
        if (tool === "rest" && !exercise.timed && (k === 0 || !lane)) {
          ghost(lane, { id: `rest:${exercise.key}`, tone: "act", icon: "timer", label: `Rest for ${lane ? `the ${run.length > 2 ? "circuit" : "superset"} · after each round` : this.nameOf(exercise)} · ${this.context.restOf(exercise)}`, action: { do: "rest", key: exercise.key }, focus: `ex:${exercise.key}` });
        }
        if (tool !== "drop" && tool !== "failure") return;
        const labels = setLabels(exercise.sets);
        exercise.sets.forEach((set, i) => {
          out.push(this.set(exercise, i, lane));
          if (tool === "failure" && toFailure && set.type !== "warmup" && set.rir !== 0) {
            ghost(lane, { id: `fail:${exercise.key}:${i}`, tone: "act", icon: "bolt", slim: true, label: `${set.type === "drop" ? "The drop set" : `Set ${labels[i]}`} to failure · RIR 0`, action: { do: "failure", key: exercise.key, index: i }, focus: `set:${exercise.key}:${i}` });
          }
          // A working set right after another one (or its drop set) can become a drop set of it, where it is.
          if (tool === "drop" && weights && set.type === "working" && canDropFrom(exercise.sets, i)) {
            ghost(lane, {
              id: `todrop:${exercise.key}:${i}`, tone: "act", icon: "stairs", slim: true, label: `Set ${labels[i]} becomes a drop set of ${parentName(exercise.sets, i - 1)}`,
              action: { do: "set-type", key: exercise.key, index: i, type: "drop" }, focus: `set:${exercise.key}:${i}`,
            });
          }
          // A drop set hangs off any working set or drop chain, after the drops it has: with the weight at about 80% when
          // one is typed, else just its reps as the hint. Never ahead of a set already done.
          const next = exercise.sets[i + 1];
          if (tool === "drop" && weights && set.type !== "warmup" && next?.type !== "drop" && !next?.doneAt) {
            const kg = set.kg != null ? dropKg(set.kg) : null;
            ghost(lane, {
              id: `drop:${exercise.key}:${i}`, tone: "act", icon: "stairs", slim: true, label: `Drop set of ${parentName(exercise.sets, i)}${kg != null ? ` · ${kg} kg` : ""}`,
              action: { do: "insert-set", key: exercise.key, at: i + 1, set: { ...emptySet("drop"), kg, reps: set.reps }, said: "Drop set added" },
              focus: `set:${exercise.key}:${i + 1}`,
            });
          }
          // Failure: one more set at the end, to failure, with the last working set's numbers.
          if (tool === "failure" && toFailure && i === exercise.sets.length - 1) {
            const like = [...exercise.sets].reverse().find((each) => each.type === "working");
            const more = weights ? (like?.kg != null ? ` · ${like.kg} kg` : "") : like?.reps != null ? ` · ${like.reps}+ reps` : "";
            if (like) ghost(lane, {
              id: `addfail:${exercise.key}`, tone: "act", icon: "plus", label: `Add a set to failure${more}`,
              action: { do: "insert-set", key: exercise.key, at: exercise.sets.length, set: { ...emptySet("working"), kg: like.kg, reps: like.reps, rir: 0 }, said: "Set to failure added" },
              focus: `set:${exercise.key}:${exercise.sets.length}`,
            });
          }
        });
      });
    });
    return out;
  }
}

/** The held sets taken out and put back at `at` (counted without them), the first made `type`. One that is `type` already and the others stay the same sets, not copies (#531, #538). */
function placed(exercises: readonly DraftExercise[], key: string, start: number, end: number, at: number, type: "warmup" | "drop"): DraftExercise[] {
  return exercises.map((exercise) => {
    if (exercise.key !== key) return exercise;
    const sets = [...exercise.sets];
    const [first, ...drops] = sets.splice(start, end - start);
    // A working set's numbers don't fit a drop set: without them it shows the drop's hints, as in `setSetType` (#536).
    const made: DraftSet = first.type === type ? first : remade(first, { type, ...(type === "warmup" ? { rir: null } : { kg: null, reps: null }) });
    sets.splice(at, 0, made, ...drops);
    return { ...exercise, sets };
  });
}
