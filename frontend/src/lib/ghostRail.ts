// Where each ghost sits on the timeline's rail (README, *Logging a workout* → *Ghosts*). `timelineGhosts` says what
// can happen; this says where it is drawn: a ghost that adds or moves something is a row of its own on the branch
// where it would land, and one that changes a row where it is (a set made a drop set, to failure, an exercise's rest,
// Swap…) is a chip on that row. components/GhostRail.vue draws them over the timeline's own rows.
import { exerciseGroups, formatSet, setRounds, type DraftExercise, type DraftSet } from "./workout";
import type { ExerciseMeasure } from "./exercises";
import type { Ghost, GhostHeld, GhostItem } from "./timelineGhosts";
import type { Lane } from "./timeline";

/** A ghost row on the rail: after the timeline row `after`, on `lane`. `join`: a branch beside an exercise (a superset). */
export interface RailGhost {
  id: string;
  ghost: Ghost;
  after: string;
  lane: Lane;
  /** In a superset of two, where the rows sit further in. */
  wide?: boolean;
  join?: "pair" | "circuit";
  /** Between exercises: a node on the main line. */
  main?: boolean;
}

export interface RailPlaces {
  rows: RailGhost[];
  /** Changes to a row where it is, by the row's key. */
  chips: Map<string, Ghost[]>;
  /** The row pressed (a set, an exercise's heading, a superset's heading), or none for a tool. */
  heldRow: string | null;
}

/** What changes a row where it is, rather than adding one: it goes on the row as a chip. */
const IN_PLACE = new Set(["set-type", "failure", "numbers", "delete-set", "remove", "warmups", "rest", "swap", "how-to", "ease", "add-set", "split-all"]);

export function railPlaces(items: readonly GhostItem[], exercises: readonly DraftExercise[], held: GhostHeld): RailPlaces {
  const runs = exerciseGroups(exercises);
  const headOf = new Map<string, string>();
  const laneOf = new Map<string, { lane: Lane; wide: boolean }>();
  runs.forEach((run) => run.forEach((exercise, k) => {
    headOf.set(exercise.key, run[0].key);
    laneOf.set(exercise.key, { lane: run.length === 2 && k === 1 ? 2 : 1, wide: run.length === 2 });
  }));
  const heldRow = held.kind === "set" ? `set:${held.key}:${held.index}` : held.kind === "exercise" ? `ex:${held.key}` : held.kind === "run" ? `run:${held.key}` : null;
  const rows: RailGhost[] = [];
  const chips = new Map<string, Ghost[]>();
  const chip = (on: string, ghost: Ghost) => chips.set(on, [...(chips.get(on) ?? []), ghost]);

  // Walking the list: the last timeline row passed, and the run it's in (its merge is where the main line goes on).
  let anchor = "start";
  let lane: Lane = 1;
  let wide = false;
  let run: string | null = null;
  const enter = (key: string) => {
    const head = headOf.get(key) ?? key;
    run = head;
    ({ lane, wide } = laneOf.get(key) ?? { lane: 1, wide: false });
  };
  const mainAnchor = () => (run ? `merge:${run}` : "start");

  const place = (item: GhostItem & { kind: "ghost" }, inFrame: { own: boolean } | null) => {
    const ghost = item.ghost;
    const action = ghost.action;
    // Its own frame's changes (an exercise or a superset held), and the held set's: chips on what's held.
    if ((inFrame?.own || held.kind === "set") && IN_PLACE.has(action.do) && heldRow) return chip(heldRow, ghost);
    if (action.do === "set-type" || action.do === "failure") return chip(`set:${action.key}:${action.index}`, ghost);
    if (action.do === "warmups" || action.do === "rest") return chip(`ex:${action.key}`, ghost);
    if (ghost.id.startsWith("split:")) return chip(`ex:${ghost.id.slice("split:".length)}`, ghost);
    if (IN_PLACE.has(action.do) && heldRow) return chip(heldRow, ghost);
    // The cool-down's first place: a node on the main line, under its heading.
    if (ghost.id.startsWith("cool:")) return rows.push({ id: item.id, ghost, after: `part:${runs[Number(ghost.id.slice(5))][0].key}`, lane: 0, main: true });
    // Between exercises (a move, a new one, the Superset tool's join): a node on the main line, after the merge.
    const between = ghost.id.startsWith("gap:") || ghost.id.startsWith("new:") || (action.do === "superset" && ghost.id.startsWith("join:"));
    if (between) return rows.push({ id: item.id, ghost, after: mainAnchor(), lane: 0, main: true });
    // The Set tool in a superset: a round's copy goes after the round's last set.
    if (action.do === "copy-set" && held.kind === "tool") {
      const own = runs.find((each) => each.some((exercise) => exercise.key === action.key));
      if (own && own.length > 1) {
        const rounds = setRounds(own);
        const round = rounds.find((each) => each.sets.some((one) => one.exercise.key === action.key && one.index === action.index));
        const last = round?.sets.at(-1);
        if (last) return rows.push({ id: item.id, ghost, after: `set:${last.exercise.key}:${last.index}`, lane: 1, wide: true });
      }
    }
    rows.push({ id: item.id, ghost, after: anchor, lane, wide });
  };

  const walk = (list: readonly GhostItem[], inFrame: { own: boolean } | null) => {
    for (const item of list) {
      if (item.kind === "run") {
        const key = item.id.slice(4);
        if (run && run !== key) anchor = mainAnchor();
        enter(key);
        anchor = item.id;
      } else if (item.kind === "exercise") {
        const head = headOf.get(item.key);
        if (run && run !== head) anchor = mainAnchor();
        enter(item.key);
        anchor = item.id;
      } else if (item.kind === "set") {
        anchor = item.id;
        ({ lane, wide } = laneOf.get(item.key) ?? { lane: 1, wide: false });
      } else if (item.kind === "ghost") {
        place(item, inFrame);
      } else if (item.kind === "frame") {
        walk(item.items, { own: item.own });
        if (item.join) {
          const named = item.items.filter((each): each is GhostItem & { kind: "exercise" } => each.kind === "exercise");
          const last = named.at(-1);
          if (last) rows.push({ id: item.join.id, ghost: item.join, after: last.id, lane: named.length === 1 ? 2 : 1, join: named.length === 1 ? "pair" : "circuit" });
        }
      }
    }
  };
  walk(items, null);
  return { rows, chips, heldRow };
}

/** A chip says it in a word or two; the ghost's full sentence stays its aria-label. */
export function chipWord(ghost: Ghost): string {
  const action = ghost.action;
  switch (action.do) {
    case "set-type":
      if (action.type === "drop") return `Drop of set ${/of set (\w+)/.exec(ghost.label)?.[1] ?? ""}`.trim();
      return action.type === "warmup" ? "Warm-up" : "Working set";
    case "failure": return "Failure";
    case "numbers": return "Numbers";
    case "delete-set": return "Delete";
    case "remove": return "Remove";
    case "add-set": return action.keys.length > 1 ? "Round" : "Set";
    case "warmups": return "Warm-ups";
    case "rest": return `Rest ${/(\d+:\d\d)$/.exec(ghost.label)?.[1] ?? ""}`.trim();
    case "swap": return "Swap";
    case "how-to": return "How to";
    case "split-all": return "Split";
    case "superset": return "Split off";
    // A split off the middle of a circuit moves it out (`take`); it reads as any other split.
    case "take": return ghost.id.startsWith("split:") ? "Split off" : ghost.label;
    default: return ghost.label;
  }
}

/** A chip's name for a screen reader: the words on it, then the full sentence (DESIGN.md: a button's aria-label starts with its words). */
export function chipName(ghost: Ghost): string {
  const word = chipWord(ghost);
  return word === ghost.label ? word : `${word}, ${ghost.label}`;
}

const num = (value: number) => String(Math.round(value * 100) / 100);

/**
 * A set's numbers as its row shows them, by what the exercise measures: "80 kg × 8 · RIR 2", "— kg × —" with nothing
 * typed, a body-weight set "8 reps · RIR 2", a stretch "0:30", a run "5 km · 25:00".
 */
export function setLine(set: DraftSet, measure: ExerciseMeasure, exerciseId?: string): string {
  if (measure === "weight_reps") {
    if (set.seconds != null && set.kg == null && set.reps == null) return `${set.seconds} s`;
    if (set.metres != null && set.kg == null && set.reps == null) return `${set.metres} m`;
    const kg = set.kg != null ? `${num(set.kg)} kg` : "— kg";
    return `${kg} × ${set.reps != null ? set.reps : "—"}${set.rir != null ? ` · RIR ${set.rir}` : ""}`;
  }
  const text = formatSet(set, measure, exerciseId);
  return measure === "reps" && set.rir != null ? `${text} · RIR ${set.rir}` : text;
}
