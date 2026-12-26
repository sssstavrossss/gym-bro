<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import Icon from "./Icon.vue";
import SetRow from "./SetRow.vue";
import TimedBlock from "./TimedBlock.vue";
import PopMenu, { type MenuItem, type MenuSection } from "./PopMenu.vue";
import { kindIcon, photoUrl } from "../lib/exercises";
import {
  canDropFrom,
  clock,
  clockTime,
  dropsFrom,
  exerciseGroups,
  exerciseSummary,
  groupName,
  groupOf,
  restLeft,
  roundOf,
  roundPart,
  roundToAdd,
  canJoin,
  onClock,
  samePart,
  shortDay,
  REST,
  type DraftExercise,
  type DraftSet,
  type WorkoutPart,
} from "../lib/workout";
import { setLabels, setName } from "../lib/setEntry";
import { LANE_X, nextSet, pastRests, timelineEdges, timelineRows, type Lane, type TimelineRow } from "../lib/timeline";
import { targetLine } from "../lib/plan";
import { listed } from "../lib/priorities";
import { adviceIcon, FIRST_TIME_LINE, moreLine, suggestionLine } from "../lib/progression";
import { maxText } from "../lib/records";
import { restFill } from "../lib/rest";
import { formatLabel } from "../lib/timed";
import { dialSpec, restDial } from "../lib/dial";
import { moveExercise, moveSet, setUnit, splitOff, type MoveAsk, type MoveContext, type MoveVerdict } from "../lib/timelineMove";
import { exercisePlace, joinAt, landing, raiseFor, runBlocks, setPlace, shiftOf, type Box, type Neighbour, type Slot } from "../lib/timelineDrag";
import { scrollParent } from "../lib/cleanTap";
import type { GhostHeld } from "../lib/timelineGhosts";
import { holdNoSelect } from "../lib/noSelect";
import { exercises as library } from "../state/exercises";
import {
  addSet,
  addWarmups,
  afterWarmup,
  exerciseItem,
  exerciseLoadTarget,
  exerciseMore,
  exerciseNewBest,
  runRest,
  runUsual,
  exerciseSuggestion,
  setEaseOff,
  removeExercise,
  duplicateSet,
  removeSet,
  setSetType,
  setValue,
  toggleDone,
  setExerciseRest,
  setExercises,
  setRunningRest,
  shiftRest,
  toggleSuperset,
  undoTo,
  usualRest,
  workout,
} from "../state/workout";
import { openDial, openExercise, toast } from "../ui";
import { clearRowActs, rowActs, toolView } from "../state/workoutTools";
import { dockTo, flushDock } from "../state/setDock";
import { copyDaySections } from "../state/copyDay";
import { ARC, arcRow, arcStart, type RowAct, type RowInfo } from "../lib/rowActs";

// The workout as one timeline, drawn like a git graph (README, *Logging a workout*; docs/training.md, decisions 12
// and 14). lib/timeline.ts lays out the rows; this draws them and the rail beside them: solid up to the set to do,
// dotted ahead, a superset of two on a second lane. Rows carry only numbers; what can be done lives on the nodes.
// `live` is the workout in progress; a past one (logged or edited afterwards) has every exercise open and no rest.
/** `endedAt`: a past workout's end, for its last node. */
/** `acts`: the tools card is up under the timeline, so what can be done to a row held shows there (README *Hold actions*). */
/** `still`: only to look at, under a saved workout's summary in History; nothing on it changes the workout. */
/**
 * `place`: brings a row into the room the sheet has for the timeline (WorkoutSheet: above the tools, under the sticky
 * line), the set to do as it moves on or an exercise just added. Without it, the browser's nearest scroll.
 */
const props = defineProps<{
  exercises: DraftExercise[]; live: boolean; now: number; startedAt: string | null; endedAt?: string | null; day?: string; acts?: boolean; still?: boolean;
  place?: (row: HTMLElement, why: "now" | "exercise") => void;
  /** Taps, not drags (lib/timelineInput): a press or ⋯ opens the ghosts (`ghosts`) instead of lifting or the actions. */
  tap?: boolean;
}>();
/** Each part's node on the main line. */
const PART_ICONS: Record<string, string> = { warmup: "flame", main: "dumbbell", cooldown: "stretch" };
/** A past workout recorded as it went shows its rests too; one with an end time ends on its own node. */
const restsShown = computed(() => !props.live && pastRests(props.exercises, props.startedAt, props.endedAt ?? null));
const ended = computed(() => !props.live && !!props.startedAt && !!props.endedAt);
const emit = defineEmits<{
  add: []; swap: [DraftExercise];
  /** In tap mode: what was pressed, and the middle of its row on screen (the ghosts keep it there). */
  ghosts: [held: GhostHeld, rowMid: number];
}>();
/** Tap mode: the press opens the ghosts for its row. */
function ghostsFor(held: GhostHeld, anchor: Element, pressed = false) {
  const box = (anchor.closest("[data-row]") ?? anchor).getBoundingClientRect();
  // A hold's release leaves a click behind: it mustn't land on a ghost.
  if (pressed) swallowClick();
  emit("ghosts", held, box.top + Math.min(box.height, 52) / 2);
}

const list = ref<HTMLOListElement | null>(null);
const byKey = computed(() => new Map(props.exercises.map((exercise) => [exercise.key, exercise])));
const runs = computed(() => exerciseGroups(props.exercises));
const runOf = (head: string) => runs.value.find((run) => run[0].key === head) ?? [];
/**
 * Each exercise (or superset, circuit or clocked block) leaves the main line at its own badge: its type's icon and its
 * place in the workout. A run with a heading wears it on the heading's node; a lone exercise on a node above its photo,
 * where its branch leaves. Filled with the accent once under way, an outline while still to come.
 */
const placeOf = (head: string) => runs.value.findIndex((run) => run[0].key === head) + 1;
const kindOf = (head: string) => kindIcon(exerciseItem(runOf(head)[0]?.exerciseId ?? ""));
const badge = (row: TimelineRow) => (row.type === "exercise" || row.type === "run" ? { n: placeOf(row.head), kind: kindOf(row.head) } : { n: 0, kind: "dumbbell" });
const forked = (row: TimelineRow) => row.type === "exercise" && runOf(row.head).length === 1 && !runOf(row.head)[0]?.timed;

// ---- Which runs are open ----
// The run with the set to do is open, the others folded; a tap opens or folds one by hand until it is done or the set
// to do moves into another run. A past workout's are all open in Edit, and all folded only to look at (`still`), so
// the whole workout shows at a glance.
const overrides = reactive(new Map<string, boolean>());
/** While an exercise is up, every one folds to its heading, so the whole workout is in reach. */
const foldAll = ref(false);
const isOpen = (head: string, current: boolean) => !foldAll.value && (overrides.get(head) ?? (props.live ? current : !props.still));
function toggle(head: string, open: boolean) {
  overrides.set(head, !open);
}
const doneHeads = computed(() => runs.value.filter((run) => run.every((exercise) => exercise.sets.length && exercise.sets.every((set) => set.doneAt))).map((run) => run[0].key));
watch(doneHeads, (done, before) => {
  for (const head of done) if (!before?.includes(head)) overrides.delete(head);
});

const left = computed(() => (props.live && workout.active ? restLeft(workout.active, props.now) : null));
const restFor = computed(() => workout.active?.restFor ?? 0);
const rows = computed(() => timelineRows({
  exercises: props.exercises, isOpen, live: props.live, started: !!props.startedAt || !props.live, resting: left.value != null, pastRests: restsShown.value, ended: ended.value, still: props.still,
}));
const nowSet = computed(() => (props.live ? nextSet(props.exercises) : null));
// When the set to do moves into another exercise, the timeline tidies: that one opens and the others fold, whatever
// was opened or folded by hand or left by the ghosts.
const nowHead = computed(() => (nowSet.value ? groupOf(props.exercises, nowSet.value.key)[0]?.key ?? null : null));
watch(nowHead, (head, before) => {
  if (head && head !== before) overrides.clear();
});

/** Opens the run an exercise is in and brings it into view: after adding or swapping one. */
async function openRun(key: string) {
  const run = groupOf(props.exercises, key);
  if (!run.length) return;
  overrides.set(run[0].key, true);
  await nextTick();
  const row = list.value?.querySelector<HTMLElement>(`[data-row="ex:${CSS.escape(key)}"]`);
  if (row && props.place) props.place(row, "exercise");
  else list.value?.querySelector(`[data-workout-exercise="${byKey.value.get(key)?.exerciseId}"]`)?.scrollIntoView?.({ block: "nearest" });
}
// ---- A tool waiting on a folded exercise opens it (WorkoutTools, README *Tools*) ----
/** The runs a tool opened, with how they were before. */
const sprung = new Map<string, boolean | undefined>();
function springOpen(head: string) {
  if (!sprung.has(head)) sprung.set(head, overrides.get(head));
  overrides.set(head, true);
}
/** Once the tool is let go, the runs it opened fold back, except the one it went into. */
function springBack(keep: string | null) {
  for (const [head, before] of sprung) {
    if (head === keep) continue;
    if (before === undefined) overrides.delete(head);
    else overrides.set(head, before);
  }
  sprung.clear();
}
/** The rows with one more run open: where a tool could go once it opens. */
const rowsOpen = (head: string) => timelineRows({
  exercises: props.exercises, isOpen: (each, current) => each === head || isOpen(each, current), live: props.live, started: !!props.startedAt || !props.live, resting: left.value != null, pastRests: restsShown.value, ended: ended.value,
});
/** The runs opened or folded by hand, kept while another screen shows (WorkoutSheet puts the timeline back as it was). */
const foldState = () => [...overrides];
function setFolds(kept: readonly (readonly [string, boolean])[]) {
  overrides.clear();
  for (const [head, open] of kept) overrides.set(head, open);
}
defineExpose({
  openMenu,
  openRun, rows, list, join, editRest, openNumbers, easeChoice, springOpen, springBack, rowsOpen, folds: foldState, setFolds,
  exerciseRow: (key: string) => list.value?.querySelector<HTMLElement>(`[data-row="ex:${key}"]`) ?? null,
});

// The set to do comes into view as the workout moves on.
watch(() => (nowSet.value ? `${nowSet.value.key}:${nowSet.value.index}` : ""), async (at, before) => {
  if (!at || at === before) return;
  await nextTick();
  const row = list.value?.querySelector<HTMLElement>('[data-set-state="now"]');
  if (row && props.place) props.place(row, "now");
  else row?.scrollIntoView?.({ block: "nearest" });
});

// ---- Words ----
const nameOf = (exercise: DraftExercise | undefined) => (exercise ? exerciseItem(exercise.exerciseId)?.name ?? exercise.exerciseId : "");
const ex = (key: string) => byKey.value.get(key)!;
function folded(exercise: DraftExercise) {
  const summary = exerciseSummary(exercise.sets, exerciseItem(exercise.exerciseId)?.measure ?? "weight_reps", exercise.exerciseId);
  const n = exercise.sets.length;
  const ticked = exercise.sets.filter((set) => set.doneAt).length;
  if (summary) return ticked === n ? summary : `${ticked} of ${n} · ${summary}`;
  return `${n} ${n === 1 ? "set" : "sets"}`;
}
/** In an exercise's menu: what to aim for, what to lift, last time, and a best beaten today. */
function info(exercise: DraftExercise) {
  const item = exerciseItem(exercise.exerciseId);
  const target = exercise.target ? targetLine(exercise.target, exercise.part === "warmup") : "";
  if (!props.live) return { target, advice: "", kind: "", icon: null, last: "", best: "" };
  const last = workout.previous[exercise.exerciseId] ?? null;
  const suggestion = exerciseSuggestion(exercise);
  const load = exerciseLoadTarget(exercise);
  const known = exercise.exerciseId in workout.previous;
  const more = suggestion ? null : exerciseMore(exercise);
  const advice = more ? moreLine(more) : !load || !item ? "" : suggestion ? suggestionLine(suggestion, load) : known && !last && item.equipment !== "body only" ? FIRST_TIME_LINE : "";
  let lastLine = "";
  if (last) {
    const line = exerciseSummary(last.sets.map((set) => ({ ...set, doneAt: last.date })), item?.measure ?? "weight_reps", exercise.exerciseId);
    lastLine = `Last time, ${shortDay(last.date)}${line ? `: ${line}` : ""}`;
  } else if (known && advice !== FIRST_TIME_LINE) lastLine = "First time";
  const best = exerciseNewBest(exercise);
  return { target, advice, kind: suggestion?.kind ?? more?.kind ?? "first", icon: advice ? adviceIcon(suggestion?.kind ?? "", !!suggestion?.back, suggestion?.change) : null, last: lastLine, best: best ? `New best: est. max ${maxText(best.estimatedMax)}` : "" };
}
/**
 * After a break (docs/training.md → Long breaks): the way out of easing in, on an eased lift ("Use my usual weights",
 * for every lift eased, as the reason is usually training that wasn't logged), or back into it once turned off.
 */
function easeChoice(exercise: DraftExercise): { off: boolean; kg: number } | null {
  if (!props.live) return null;
  const eased = exerciseSuggestion(exercise)?.back;
  if (eased) return { off: true, kg: eased.usualKg };
  if (!workout.previous[exercise.exerciseId]?.back?.off) return null;
  const again = exerciseSuggestion(exercise, true);
  return again?.back ? { off: false, kg: again.kg } : null;
}
function letterOf(exercise: DraftExercise) {
  const run = groupOf(props.exercises, exercise.key);
  return run.length > 1 ? "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[run.indexOf(exercise)] ?? "" : "";
}
const nodeLabel = (exercise: DraftExercise, index: number) => `${letterOf(exercise)}${setLabels(exercise.sets)[index]}`;
const boardTitle = (exercise: DraftExercise) => (letterOf(exercise) ? `${letterOf(exercise)} · ${nameOf(exercise)}` : "");
function runLabel(run: readonly DraftExercise[]) {
  const kind = run[0]?.timed ? formatLabel(run[0].timed) : groupName(run.length);
  return `${kind}: ${run.map((exercise) => nameOf(exercise)).join(", ")}`;
}
const startLine = computed(() => {
  if (props.live) return props.startedAt ? `Started ${clockTime(props.startedAt)}` : "Starts with the first set";
  const day = props.day ? shortDay(props.day) : "";
  return props.startedAt ? [day, `started ${clockTime(props.startedAt)}`].filter(Boolean).join(" · ") : day;
});
/** "Ended 18:49 · 47 min". */
const endLine = computed(() => {
  if (!props.startedAt || !props.endedAt) return "";
  const minutes = Math.max(1, Math.round((Date.parse(props.endedAt) - Date.parse(props.startedAt)) / 60_000));
  return `Ended ${clockTime(props.endedAt)} · ${minutes} min`;
});
function photo(exercise: DraftExercise) {
  const item = exerciseItem(exercise.exerciseId);
  return item?.images && library.photos && !broken.has(exercise.exerciseId) ? photoUrl(library.photos, exercise.exerciseId, 0) : "";
}
const broken = reactive(new Set<string>());

// ---- Doing ----
/** Whether its Superset or Split can be done: a split from the middle of a circuit moves it, which a started one can't. */
const splits = (exercise: DraftExercise) => !exercise.superset || splitOff(props.exercises, exercise.key, moveContext).ok;
/** The one before, for "Superset with"; none across the warm-up, the workout and the cool-down. */
function prevName(exercise: DraftExercise) {
  const before = props.exercises[props.exercises.indexOf(exercise) - 1];
  return before && samePart(before, exercise) && (exercise.superset || canJoin(before, exercise)) ? nameOf(before) : "";
}
async function join(exercise: DraftExercise) {
  const before = props.exercises[props.exercises.indexOf(exercise) - 1];
  if (!before) return;
  if (exercise.superset) {
    const split = splitOff(props.exercises, exercise.key, moveContext);
    if (!split.ok) return;
    setExercises(split.exercises);
    toast(`Split ${nameOf(before)} and ${nameOf(exercise)}`);
    return;
  }
  toggleSuperset(exercise.key);
  // The joined run stays open; the new exercises reach the props on the next render.
  await nextTick();
  const run = groupOf(props.exercises, exercise.key);
  if (run.length) overrides.set(run[0].key, true);
  toast(`${groupName(run.length)}: ${run.map((each) => nameOf(each)).join(" + ")}`);
}
/** The + at the end of a branch: one more set of that exercise, like the last. */
function branchAdd(exercise: DraftExercise) {
  addSet(exercise.key);
  toast(`Added a set · ${nameOf(exercise)}`);
}
/**
 * Undo takes back only the change: what was done since stays, or it says it can't (state/workout `undoTo`, #431). A
 * number still on the dock is saved first, as it isn't part of the change.
 */
function copy() {
  flushDock();
  return JSON.parse(JSON.stringify(props.exercises)) as DraftExercise[];
}
function remove(exercise: DraftExercise) {
  const before = copy();
  if (removeExercise(exercise.key)) toast(`${nameOf(exercise)} removed`, undoTo(before));
}
function warmUp(exercise: DraftExercise) {
  const added = addWarmups(exercise.key);
  if (added) toast(`${added.count} warm-up ${added.count === 1 ? "set" : "sets"}, building to ${added.workKg} kg`);
}
/** A working set goes with its drop sets (`removeSet`): how many, so its delete says so. */
const dropsOf = (exercise: DraftExercise, index: number) => setUnit(exercise.sets, index).end - index - 1;
const dropWord = (count: number) => (count > 1 ? "drop sets" : "drop set");
/** Whether deleting set `index` would leave the exercise with no sets: then it's the exercise that goes. */
const lastUnit = (exercise: DraftExercise, index: number) => setUnit(exercise.sets, index).end - index >= exercise.sets.length;
function deleteSet(exercise: DraftExercise, index: number) {
  const drops = dropsOf(exercise, index);
  const label = `${setName(exercise.sets, index)}${drops ? ` and its ${dropWord(drops)}` : ""}`;
  const before = copy();
  if (removeSet(exercise.key, index)) toast(`${label} deleted`, undoTo(before));
}
/** A set ticked or unticked from its node; the set to do has its own ✓ beside its numbers too. */
const setDone = (exercise: DraftExercise, index: number) => !!exercise.sets[index]?.doneAt;

/** An exercise's rest on the number keys, or its superset's, with a chip back to the usual one: the plan's, else the group's. */
function restSpec(exercise: DraftExercise, value: number) {
  const run = groupOf(props.exercises, exercise.key);
  const usual = runUsual(props.exercises, exercise.key) ?? { rest: usualRest(exercise), exercise };
  const back = { label: `${usual.exercise.target?.restSeconds != null ? "Plan" : "Usual"} ${clock(usual.rest)}`, value: usual.rest };
  const label = run.length > 1 ? `Rest · ${groupName(run.length)}` : `Rest · ${nameOf(exercise)}`;
  return dialSpec(restDial(exerciseItem(usual.exercise.exerciseId)), { label, value, back });
}
/** The rest after each of an exercise's sets, or each round of its superset (`runRest`). */
const restOf = (exercise: DraftExercise) => runRest(props.exercises, exercise);
/** An exercise's rest, from its menu or a rest still to come: the rest after each of its sets, or each round. */
function editRest(exercise: DraftExercise, from: Element) {
  openDial(restSpec(exercise, restOf(exercise)), from, (seconds) => setExerciseRest(exercise.key, seconds));
}
/** The set that started the rest running, the last ticked off, and its exercise. */
const restedAfter = computed(() => {
  let best: { exercise: DraftExercise; set: DraftSet; at: number } | null = null;
  for (const exercise of props.exercises) for (const set of exercise.sets) {
    const at = set.doneAt ? Date.parse(set.doneAt) : NaN;
    if (!Number.isNaN(at) && (!best || at >= best.at)) best = { exercise, set, at };
  }
  return best;
});
/**
 * The rest running, from its "of 2:00" or its node: this rest changes, and the exercise's rest with it. After a
 * warm-up only this rest changes: the short rest after warm-ups is the same for every exercise.
 */
function editRunning(event: MouseEvent) {
  const after = restedAfter.value;
  const exercise = after && after.set.type !== "warmup" ? after.exercise : null;
  const save = (seconds: number) => {
    setRunningRest(seconds);
    if (exercise) setExerciseRest(exercise.key, seconds);
  };
  const spec = exercise ? restSpec(exercise, restFor.value) : dialSpec("rest.isolation", { label: "Rest", value: restFor.value });
  openDial(spec, event.currentTarget as Element, save);
}

// ---- The menus ----
// Every node on the rail does something (docs/training.md, decision 14): the +, an exercise's photo and a held set
// open a small menu (PopMenu) of what can happen there; a set's node ticks it; a rest to come changes its length.
interface Menu { key: string; anchor: Element; label: string; sections: MenuSection[]; head?: DraftExercise[] }
const menu = ref<Menu | null>(null);
const isWeights = (exercise: DraftExercise) => (exerciseItem(exercise.exerciseId)?.measure ?? "weight_reps") === "weight_reps";

/** What the + adds to: the exercise with the set to do, else the last one. */
const current = computed<DraftExercise[]>(() => {
  const at = nowSet.value ? props.exercises.find((exercise) => exercise.key === nowSet.value!.key) : props.exercises[props.exercises.length - 1];
  return at ? groupOf(props.exercises, at.key) : [];
});
function addMenu(anchor: Element) {
  const run = current.value;
  // With nothing to add a set to, + goes straight to Add exercise (Describe is on that page's header).
  if (!run.length) {
    emit("add");
    return;
  }
  const one = run.length === 1 ? run[0] : null;
  // With a superset's sets uneven, its first round missing a set is finished first (#419).
  const round = roundToAdd(run);
  const items: MenuItem[] = [{
    id: "add-set", icon: "plus", label: one ? "Set" : round.finish ? `Finish round ${round.finish}` : "Round",
    run: () => round.exercises.forEach((exercise) => addSet(exercise.key)),
  }];
  if (one && isWeights(one) && !one.part && !one.timed) items.push({ id: "add-warmup", icon: "flame", label: "Warm-up sets", run: () => warmUp(one) });
  // A drop set goes on the end, so it drops from the last set: none after a warm-up, or on an exercise with no sets (#450).
  if (one && isWeights(one) && !one.timed && canDropFrom(one.sets, one.sets.length)) items.push({ id: "add-drop", icon: "stairs", label: "Drop set", run: () => addSet(one.key, "drop") });
  const nextItems: MenuItem[] = [{ id: "add-exercise", icon: "dumbbell", label: "Exercise", run: () => emit("add") }];
  // A live workout can take another day's exercises after its own (README, *Copy a day*).
  if (props.live && copyDaySections().length) nextItems.push({ id: "copy-day", icon: "copy", label: "Copy a day…", run: (at) => window.setTimeout(() => openMenu(at, "Copy a day", copyDaySections()), 0) });
  const sections: MenuSection[] = [{ items }, { title: "Next", items: nextItems }];
  menu.value = { key: "add", anchor, label: "Add", sections, head: run };
}
/** A menu of the sheet's own (Copy a day's More days…), shown as the timeline's are. */
function openMenu(anchor: Element, label: string, sections: MenuSection[]) {
  menu.value = { key: "copy", anchor, label, sections };
}
function exerciseMenu(exercise: DraftExercise, anchor: Element) {
  const items: MenuItem[] = [
    { id: "how-to", icon: "info", label: "How to do it", run: () => openExercise(exercise.exerciseId, "howto") },
    { id: "exercise-numbers", icon: "pulse", label: "Numbers", run: () => openExercise(exercise.exerciseId, "numbers") },
    { id: "swap", icon: "swap", label: "Swap", run: () => emit("swap", exercise) },
  ];
  if (props.live && !onClock(props.exercises, exercise.key)) {
    const rounds = groupOf(props.exercises, exercise.key).length > 1;
    items.push({ id: "rest", icon: "timer", label: rounds ? "Rest between rounds" : "Rest between sets", value: clock(restOf(exercise)), run: (from) => editRest(exercise, from) });
  }
  const ease = easeChoice(exercise);
  if (ease) items.push(ease.off
    ? { id: "ease-off", icon: "undo", label: "Use my usual weights", value: `${Number(ease.kg.toFixed(2))} kg`, run: () => setEaseOff(true) }
    : { id: "ease-on", icon: "sprout", label: "Ease in again", value: `${Number(ease.kg.toFixed(2))} kg`, run: () => setEaseOff(false) });
  const before = prevName(exercise);
  if (before && splits(exercise)) items.push({ id: "superset", icon: "link", label: exercise.superset ? `Split from ${before}` : `Superset with ${before}`, run: () => void join(exercise) });
  items.push({ id: "remove", icon: "trash", label: "Remove", apart: true, run: () => remove(exercise) });
  menu.value = { key: `ex:${exercise.key}`, anchor, label: nameOf(exercise), sections: [{ items }], head: [exercise] };
}
function setMenu(exercise: DraftExercise, index: number, anchor: Element) {
  const set = exercise.sets[index];
  if (!set) return;
  const items: MenuItem[] = [];
  if (isWeights(exercise) && !onClock(props.exercises, exercise.key)) {
    const working: MenuItem = { id: "working", icon: "dumbbell", label: "Make it a working set", run: () => setSetType(exercise.key, index, "working") };
    // Neither leaves a drop set with nothing to drop from (#448).
    if (set.type === "warmup") items.push(working);
    else if (exercise.sets[index + 1]?.type !== "drop") items.push({ id: "warmup", icon: "flame", label: "Make it a warm-up", run: () => setSetType(exercise.key, index, "warmup") });
    if (set.type === "drop") items.push(working);
    else if (set.type !== "warmup" && canDropFrom(exercise.sets, index)) items.push({ id: "drop", icon: "stairs", label: "Make it a drop set", run: () => setSetType(exercise.key, index, "drop") });
  }
  items.push({ id: "duplicate", icon: "copy", label: "Duplicate", run: () => duplicateSet(exercise.key, index) });
  items.push({ id: "delete", icon: "trash", label: "Delete", apart: true, disabled: lastUnit(exercise, index), run: () => deleteSet(exercise, index) });
  menu.value = { key: `set:${exercise.key}:${index}`, anchor, label: `${nameOf(exercise)} · ${setName(exercise.sets, index)}`, sections: [{ items }] };
}
const menuOpen = (key: string) => menu.value?.key === key;
/** The menu's heading: the exercise (or superset) it's about, and what to know about it. */
const headName = computed(() => (menu.value?.head ?? []).map((exercise) => nameOf(exercise)).join(" + "));
const headSub = computed(() => {
  const head = menu.value?.head ?? [];
  if (menu.value?.key === "add") return head.length > 1 ? `Add to the ${groupName(head.length).toLowerCase()}` : "Add to it";
  const muscles = head.length === 1 ? exerciseItem(head[0].exerciseId)?.primaryMuscles ?? [] : [];
  return muscles.map((muscle) => muscle.replace(/-/g, " ")).join(", ");
});

// ---- What can be done to a row: on the tools card and by the finger (README *Logging a workout* → *Hold actions*) ----
// On a live workout with its tools up these take the menus' place: a set or an exercise held shows them while it's
// up, let go where it was they stay to tap, and an exercise's ⋯ (or a set's right click) shows them at once. A past
// workout has no tools card, so it keeps the menus.
function setActs(exercise: DraftExercise, index: number): RowAct[] {
  const set = exercise.sets[index];
  if (!set) return [];
  const working: RowAct = { id: "working", icon: "dumbbell", label: "Working", about: "Make it a working set again", run: () => setSetType(exercise.key, index, "working") };
  // In a superset Copy is the set's round again; a round without a set of every exercise copies its own only (#438).
  const run = groupOf(props.exercises, exercise.key);
  const round = run.length > 1 && !dropsFrom(exercise.sets, index) ? roundOf(props.exercises, exercise.key, index) : null;
  const part = round && roundPart(round, run);
  const copy = !round ? "The same numbers again, right after it" : part ? `The round again, a set of ${listed(part.map((each) => nameOf(each)))}` : "The whole round again, a set each";
  const acts: RowAct[] = [{ id: "duplicate", icon: "copy", label: "Copy", about: copy, run: () => duplicateSet(exercise.key, index) }];
  if (isWeights(exercise) && !onClock(props.exercises, exercise.key)) {
    // Dim where they'd leave a drop set with nothing to drop from (#448).
    const dropAfter = exercise.sets[index + 1]?.type === "drop";
    const canDrop = canDropFrom(exercise.sets, index);
    acts.push(set.type === "warmup" ? working : {
      id: "warmup", icon: "flame", label: "Warm-up", off: dropAfter,
      about: dropAfter ? "Not with a drop set after it: it would have nothing to drop from" : "Make it a warm-up: it won't count",
      run: () => setSetType(exercise.key, index, "warmup"),
    });
    if (set.type !== "warmup") acts.push(set.type === "drop" ? working : {
      id: "drop", icon: "stairs", label: "Drop", off: !canDrop,
      about: canDrop ? "Make it a drop set" : index ? "A drop set never follows a warm-up" : "A drop set drops from the set before it: there's none here",
      run: () => setSetType(exercise.key, index, "drop"),
    });
    acts.push({ id: "failure", icon: "bolt", label: "Failure", about: "Taken to failure · RIR 0", off: set.type === "warmup" || set.rir === 0, run: () => setValue(exercise.key, index, "rir", 0) });
  }
  acts.push({ id: "numbers", icon: "edit", label: "Numbers", about: props.live ? "Its numbers on the dock" : "Its numbers on the keys", run: () => openNumbers(exercise, index) });
  const drops = dropsOf(exercise, index);
  acts.push(lastUnit(exercise, index)
    ? { id: "remove", icon: "trash", label: "Remove", about: `${drops ? "No set left after it" : "Its only set"}: the exercise goes, with Undo`, away: true, run: () => remove(exercise) }
    : { id: "delete", icon: "trash", label: "Delete", about: drops ? `Its ${dropWord(drops)} too, with Undo` : "With Undo", away: true, run: () => deleteSet(exercise, index) });
  return acts;
}
function exerciseActs(exercise: DraftExercise): RowAct[] {
  const before = prevName(exercise);
  const split = exercise.superset ? splitOff(props.exercises, exercise.key, moveContext) : null;
  const acts: RowAct[] = [
    { id: "how-to", icon: "info", label: "How to", about: "How to do it, with photos", run: () => openExercise(exercise.exerciseId, "howto") },
    { id: "swap", icon: "swap", label: "Swap", about: "Another exercise in its place", run: () => emit("swap", exercise) },
    {
      id: "superset", icon: "link", label: exercise.superset ? "Split" : "Superset", off: !before || split?.ok === false,
      about: !before ? "Superset with the one before: there's none here"
        : split && !split.ok ? split.reason
        : exercise.superset ? `Split from ${before}` : `Superset with ${before}`,
      run: () => void join(exercise),
    },
  ];
  if (props.live && !onClock(props.exercises, exercise.key)) {
    const rounds = groupOf(props.exercises, exercise.key).length > 1;
    acts.push({ id: "rest", icon: "timer", label: "Rest", about: `${rounds ? "Rest between rounds" : "Rest between sets"} · ${clock(restOf(exercise))}`, run: (from) => editRest(exercise, from) });
  }
  const ease = easeChoice(exercise);
  if (ease) acts.push(ease.off
    ? { id: "ease-off", icon: "undo", label: "Usual", about: `Use my usual weights · ${Number(ease.kg.toFixed(2))} kg`, run: () => setEaseOff(true) }
    : { id: "ease-on", icon: "sprout", label: "Ease in", about: `Ease in again · ${Number(ease.kg.toFixed(2))} kg`, run: () => setEaseOff(false) });
  acts.push({ id: "add-set", icon: "plus", label: "Set", about: "One more set at its end", run: () => addSet(exercise.key) });
  acts.push({ id: "remove", icon: "trash", label: "Remove", about: "With Undo", away: true, run: () => remove(exercise) });
  return acts;
}
/** A set's numbers: on the dock in the live workout, else on the number keys, as a tap on them opens them. */
function openNumbers(exercise: DraftExercise, index: number) {
  if (props.live) {
    dockTo(exercise.key, index);
    return;
  }
  list.value?.querySelector<HTMLElement>(`[data-row="set:${CSS.escape(exercise.key)}:${index}"] .nv`)?.click();
}
function rowInfo(exercise: DraftExercise): RowInfo {
  const muscles = exerciseItem(exercise.exerciseId)?.primaryMuscles ?? [];
  return { exerciseId: exercise.exerciseId, name: nameOf(exercise), sub: muscles.map((muscle) => muscle.replace(/-/g, " ")).join(", "), photo: photo(exercise), ...info(exercise) };
}
/** Shows what can be done to a set (`index`) or an exercise (no index), from (x, y). */
function showActs(exercise: DraftExercise, index: number | null, x: number, y: number, pinned: boolean) {
  const set = index != null;
  Object.assign(rowActs, {
    row: set ? `set:${exercise.key}:${index}` : `ex:${exercise.key}`, what: set ? "set" : "exercise",
    title: set ? `${nameOf(exercise)} · ${setName(exercise.sets, index)}` : nameOf(exercise),
    acts: set ? setActs(exercise, index) : exerciseActs(exercise), x, y, ry: arcStart(y), pinned, over: "", near: false, info: set ? null : rowInfo(exercise),
  });
  if (pinned) armScroll();
}
const middleOf = (el: Element) => { const box = el.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; };
/** An exercise's ⋯ (its photo): what can be done to it, up to tap; again, and they go. */
function moreFor(exercise: DraftExercise, anchor: Element) {
  if (props.tap) return ghostsFor({ kind: "exercise", key: exercise.key }, anchor);
  if (!props.acts) {
    exerciseMenu(exercise, anchor);
    return;
  }
  if (rowActs.pinned && rowActs.row === `ex:${exercise.key}`) {
    clearRowActs();
    return;
  }
  const at = middleOf(anchor);
  navigator.vibrate?.(5);
  showActs(exercise, null, at.x, at.y, true);
}
/** A set's right click (a mouse's long press). */
function setMore(exercise: DraftExercise, index: number, anchor: Element) {
  if (props.tap) return ghostsFor({ kind: "set", key: exercise.key, index }, anchor);
  if (!props.acts) {
    setMenu(exercise, index, anchor);
    return;
  }
  const box = anchor.getBoundingClientRect();
  showActs(exercise, index, box.left + 120, box.top + box.height / 2, true);
}
/** The act under (x, y): a cell of the card (the finger anywhere over it, or just over its edge), or an icon by the finger. */
function actAt(x: number, y: number): { id: string } | null {
  const card = document.querySelector<HTMLElement>("[data-acts]");
  if (card) {
    const box = card.getBoundingClientRect();
    if (y >= box.top - 12 && y <= box.bottom + 20 && x >= box.left && x <= box.right) {
      const cell = [...card.querySelectorAll<HTMLButtonElement>("[data-menu-item]")].find((each) => {
        const at = each.getBoundingClientRect();
        return x >= at.left && x < at.right;
      });
      return { id: cell && !cell.disabled ? cell.dataset.menuItem ?? "" : "" };
    }
  }
  // The icons over the finger: each takes its whole slot (58 px wide, its name above to just under it). Between them,
  // or just past the row's ends, it's none, and the row still waits: a flick that misses does nothing. The column the
  // finger moves the row in is never theirs.
  if (Math.abs(x - rowActs.x) < ARC.column) return null;
  const icons = [...document.querySelectorAll<HTMLButtonElement>("[data-ring-item]")];
  if (!icons.length || y < rowActs.ry - 44 || y > rowActs.ry + 36) return null;
  let near = false;
  for (const each of icons) {
    const at = middleOf(each);
    if (Math.abs(at.x - x) < 29) return { id: each.disabled ? "" : each.dataset.ringItem ?? "" };
    if (Math.abs(at.x - x) < 58) near = true;
  }
  return near ? { id: "" } : null;
}
/** The click a release leaves behind lands on whatever is under the finger: it's not a tap. */
function swallowClick() {
  const eat = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    window.removeEventListener("click", eat, true);
  };
  window.addEventListener("click", eat, true);
  window.setTimeout(() => window.removeEventListener("click", eat, true), 400);
}
// Pinned, they go with a tap anywhere else (which does nothing more, as outside a menu), Esc, or the timeline scrolled.
// Just let go, the timeline is still settling (the rows folded away while it was up come back): what it scrolled
// then isn't the person scrolling, so the place is read once it has settled.
let pinnedScroll = Number.NaN;
let armTimer: number | undefined;
function armScroll() {
  pinnedScroll = Number.NaN;
  window.clearTimeout(armTimer);
  armTimer = window.setTimeout(() => { pinnedScroll = (list.value ? scrollParent(list.value)?.scrollTop : 0) ?? 0; }, 300);
}
function pinnedDown(event: PointerEvent) {
  if (!rowActs.pinned) return;
  const target = event.target as Element | null;
  if (target?.closest("[data-acts], [data-ring-item], [data-acts-info]")) return;
  // Another exercise's ⋯ shows its own; the same one's closes them (its click is then not a second tap).
  const more = target?.closest<HTMLElement>("[data-exercise-menu]");
  const same = !!more && !!rowActs.row && more.closest(`[data-row="${CSS.escape(rowActs.row)}"]`) != null;
  clearRowActs();
  if (!more || same) swallowClick();
}
function pinnedKey(event: KeyboardEvent) {
  if (event.key !== "Escape" || !rowActs.pinned) return;
  event.stopPropagation();
  event.preventDefault();
  clearRowActs();
}
function pinnedScrolled(event: Event) {
  if (!Number.isNaN(pinnedScroll) && Math.abs((event.target as HTMLElement).scrollTop - pinnedScroll) > 4) clearRowActs();
}
let pinnedSelect: (() => void) | null = null;
let pinnedScroller: HTMLElement | null = null;
/** Listens for what closes them while they're pinned; also called on unmount, so nothing is left on the page. */
function pinListen(on: boolean) {
  window.removeEventListener("pointerdown", pinnedDown as EventListener, true);
  window.removeEventListener("keydown", pinnedKey as EventListener, true);
  pinnedScroller?.removeEventListener("scroll", pinnedScrolled);
  pinnedScroller = null;
  // As a menu does: nothing on the page gets selected while they're up (iOS would select the sheet behind them).
  pinnedSelect?.();
  pinnedSelect = null;
  if (!on) return;
  window.addEventListener("pointerdown", pinnedDown as EventListener, true);
  window.addEventListener("keydown", pinnedKey as EventListener, true);
  pinnedScroller = list.value ? scrollParent(list.value) : null;
  pinnedScroller?.addEventListener("scroll", pinnedScrolled, { passive: true });
  pinnedSelect = holdNoSelect();
}
watch(() => rowActs.pinned && !!rowActs.row, pinListen);
// Gone with the tools card, or with the row they're about.
watch(() => props.acts, (on) => { if (!on) clearRowActs(); });

// ---- Dragging a set or an exercise (docs/training.md, decision 15) ----
// Held, a set lifts (with its drop sets): let go where it was and its menu opens; move it and it drags. The rests
// between sets fold away while it's up, so the sets close up. An exercise lifts by its heading (a superset by its
// own heading; one exercise of it by that exercise's), and every exercise folds while it's up. Where it can go, the
// rows slide apart to make room; where it can't, nothing moves and a note says why. lib/timelineMove.ts says what a
// drop does: done at once with Undo, or, where it changes what the set is (or which exercise it counts for), or
// which part or superset an exercise is in, shown and asked about first.
const moveContext: MoveContext = {
  nameOf: (id) => exerciseItem(id)?.name ?? id,
  measureOf: (id) => exerciseItem(id)?.measure ?? "weight_reps",
};
interface Drag {
  what: "set" | "exercise";
  exercise: string;
  index: number;
  /** An exercise: the whole superset it's in, or only it, out of the superset. */
  whole: boolean;
  /** The rows lifted: the set and its drop sets, or the exercise's heading (a superset's headings). */
  unit: string[];
  dy: number;
  height: number;
  /** The gap it's over, among the rows not lifted, and whether it's open (it can go there). */
  gap: number;
  open: boolean;
  moved: boolean;
  place: { key: string; at: number } | null;
  spot: { at: number; part?: WorkoutPart | null } | null;
  /** How far down the lifted rows they were picked up, and how far over that the finger they're drawn (a touch). */
  grab: number;
  raise: number;
  /** The top of the timeline in view, where the note sits while it's up. */
  viewTop: number;
  /** Room over the timeline while it's up, so rows that folded away above don't pull the ones held from the finger. */
  pad: number;
  /** Over the middle of another exercise (or superset): its rows, and where they end, to do them together. */
  join: { keys: string[]; top: number; bottom: number } | null;
  /** An exercise lifted is a chip as wide as its widest heading. */
  chip: number;
  /** Room under the timeline while it's up, so it can scroll as far as the rows held rise, even when short. */
  tail: number;
  verdict: MoveVerdict | null;
}
const drag = ref<Drag | null>(null);
/** Just let go: the rows go to their new places without sliding back first. */
const settling = ref(false);
let boxes: Box[] = [];
let lift: { anchor: Element; y: number; pointerId: number; startY: number; lastY: number; travelled: number; scroller: HTMLElement | null; scroll0: number } | null = null;
let scrollRaf = 0;
// While something's up, the timeline closes up to what can be moved past: the rests, each branch's +, a superset's
// knot and a lone exercise's merge fold away, so an exercise is one row again and a set's neighbours are sets.
const folds = (row: TimelineRow) =>
  row.type === "pause" || row.type === "addset" || row.type === "knot" || (row.type === "merge" && runOf(row.head).length < 2);
const shownRows = computed(() => (drag.value ? rows.value.filter((row) => !folds(row)) : rows.value));
const scrollTop = () => lift?.scroller?.scrollTop ?? 0;

function measure() {
  boxes = [...(list.value?.querySelectorAll<HTMLElement>("[data-row]") ?? [])].map((el) => ({ key: el.dataset.row!, top: el.offsetTop, height: el.offsetHeight }));
}
const unitBoxes = (current: Drag) => boxes.filter((box) => current.unit.includes(box.key));

type From = { x: number; y: number; pointerId: number; touch: boolean };
function hold(row: TimelineRow, anchor: Element, from: From) {
  if (row.type !== "set" || !ex(row.exercise)) return;
  if (props.tap) return ghostsFor({ kind: "set", key: row.exercise, index: row.index }, anchor, true);
  const exercise = ex(row.exercise);
  const { start, end } = setUnit(exercise.sets, row.index);
  const unit = Array.from({ length: end - start }, (_, n) => `set:${exercise.key}:${start + n}`);
  void pickUp(row, anchor, from, { what: "set", exercise: exercise.key, index: row.index, whole: true, unit });
}
function holdExercise(row: TimelineRow, anchor: Element, from: From) {
  if (row.type !== "exercise" && row.type !== "run") return;
  const run = runOf(row.head);
  if (!run.length) return;
  if (props.tap) return ghostsFor(row.type === "run" ? { kind: "run", key: row.head } : { kind: "exercise", key: row.exercise }, anchor, true);
  // A superset's own heading lifts all of it; an exercise's, only it (out of the superset), unless the block is on
  // a clock, which moves whole.
  const whole = row.type === "run" || run.length === 1 || !!run[0].timed;
  const key = row.type === "run" ? row.head : row.exercise;
  const unit = whole
    ? [...(run.length > 1 || run[0].timed ? [`run:${row.head}`] : []), ...run.map((exercise) => `ex:${exercise.key}`), ...(run.length > 1 ? [`merge:${row.head}`] : [])]
    : [`ex:${key}`];
  void pickUp(row, anchor, from, { what: "exercise", exercise: key, index: 0, whole, unit });
}

async function pickUp(row: TimelineRow, anchor: Element, from: From, what: Pick<Drag, "what" | "exercise" | "index" | "whole" | "unit">) {
  if (drag.value || workout.saving) return;
  const li = anchor.closest("li");
  if (!li || !list.value) return;
  const before = li.getBoundingClientRect().top;
  const pick: typeof lift = { anchor, y: from.y, pointerId: from.pointerId, startY: 0, lastY: from.y, travelled: 0, scroller: scrollParent(list.value), scroll0: 0 };
  lift = pick;
  drag.value = { ...what, dy: 0, height: 0, gap: -1, open: false, moved: false, place: null, spot: null, grab: 0, raise: 0, viewTop: 0, pad: 0, chip: 0, tail: 0, join: null, verdict: null };
  // What can be done to it shows while it's up (a superset lifted whole has none).
  if (props.acts && !what.unit[0].startsWith("run:")) showActs(ex(what.exercise), what.what === "set" ? what.index : null, from.x, from.y, false);
  else clearRowActs();
  foldAll.value = what.what === "exercise";
  listen(true);
  await nextTick();
  if (lift !== pick || !drag.value) return;
  if (what.what === "exercise") {
    const chips = [...list.value.querySelectorAll<HTMLElement>(".ev.lifted")];
    if (chips.length > 1) drag.value.chip = Math.max(0, ...chips.map((el) => el.offsetWidth));
    await nextTick();
    if (lift !== pick || !drag.value) return;
  }
  measure();
  const lifted = unitBoxes(drag.value);
  drag.value.height = lifted.reduce((sum, box) => sum + box.height, 0);
  // Where on the lifted rows the finger is: that point is what an exercise joins or passes. On a touch screen they
  // float over the finger, so it hides nothing.
  drag.value.grab = from.y - before;
  drag.value.raise = raiseFor(from.touch, drag.value.height, drag.value.grab);
  // The rests (or the exercises) folded away above it, and the rows held go up over the finger: scroll the timeline
  // so their place is where they're drawn, and carry what the scroll can't take up. Nothing has moved yet. Room
  // under the timeline (as much as they rise) lets it scroll that far even at its end.
  if (drag.value.raise) {
    const scroller = pick.scroller;
    drag.value.tail = drag.value.raise + (scroller ? Math.max(0, scroller.clientHeight - scroller.scrollHeight) : 0);
    await nextTick();
    if (lift !== pick || !drag.value) return;
  }
  const target = before - drag.value.raise;
  const now = () => list.value?.querySelector(`[data-row="${row.key}"]`)?.getBoundingClientRect().top ?? before;
  pick.scroller?.scrollBy(0, now() - target);
  // Folded up higher than that, with nothing above to scroll back: room over the timeline brings them down to it.
  if (now() < target - 1) {
    drag.value.pad = target - now();
    await nextTick();
    if (lift !== pick || !drag.value) return;
    measure();
  }
  const dy0 = target - now();
  pick.startY = from.y - drag.value.raise + scrollTop() - dy0;
  pick.scroll0 = scrollTop();
  update();
  autoScroll();
}

// An exercise's heading (or a superset's) held: the same long press a set row has. Moving first is a scroll; the
// press that lifted it opens or folds nothing when it's let go.
let headTimer: number | undefined;
let headFrom: From | null = null;
let headHeld = false;
// A finger down on the timeline may turn into a hold. iOS reads a hold as the start of a text selection and jumps to
// the nearest text it can select (the footer's Discard), so nothing on the page may be selected until it lifts.
let releaseSelect: (() => void) | null = null;
function fingerDown(event: PointerEvent) {
  if (event.pointerType === "mouse" || releaseSelect) return;
  releaseSelect = holdNoSelect();
  const up = () => {
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointercancel", up, true);
    window.setTimeout(() => { releaseSelect?.(); releaseSelect = null; }, 0);
  };
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", up, true);
}
function headPress(event: PointerEvent, row: TimelineRow) {
  headHeld = false;
  if (props.still || (row.type !== "exercise" && row.type !== "run") || event.button !== 0 || drag.value || workout.saving) return;
  const anchor = event.currentTarget as Element;
  const from = { x: event.clientX, y: event.clientY, pointerId: event.pointerId, touch: event.pointerType !== "mouse" };
  headFrom = from;
  window.clearTimeout(headTimer);
  headTimer = window.setTimeout(() => {
    headHeld = true;
    navigator.vibrate?.(10);
    holdExercise(row, anchor, from);
  }, 450);
}
function headMove(event: PointerEvent) {
  if (!headHeld && headFrom && Math.hypot(event.clientX - headFrom.x, event.clientY - headFrom.y) > 8) headCancel();
}
function headCancel() {
  window.clearTimeout(headTimer);
  headFrom = null;
}
function headClick(event: MouseEvent) {
  if (!headHeld) return;
  headHeld = false;
  event.preventDefault();
  event.stopPropagation();
}

function neighbour(box: Box | undefined): Neighbour | undefined {
  const row = box && shownRows.value.find((each) => each.key === box.key);
  if (!row) return undefined;
  if (row.type === "set") return { type: "set", exercise: row.exercise, index: row.index };
  if (row.type === "exercise") return { type: "exercise", exercise: row.exercise, sets: ex(row.exercise).sets.length, open: row.open };
  return { type: "other" };
}

function slot(box: Box): Slot {
  const row = shownRows.value.find((each) => each.key === box.key);
  if (row?.type === "part") return { type: "part", part: row.part === "main" ? null : (row.part as WorkoutPart) };
  if (row?.type === "run" || row?.type === "exercise" || row?.type === "merge") return { type: "run", head: row.head, part: ex(row.head)?.part ?? null };
  return { type: "other" };
}

function update() {
  const current = drag.value;
  if (!current || !lift) return;
  const lifted = unitBoxes(current);
  if (!lifted.length) return;
  const top = lifted[0].top;
  const end = boxes[boxes.length - 1];
  const dy = Math.max(boxes[0].top - top, Math.min(end.top + end.height - current.height - top, lift.lastY - current.raise + scrollTop() - lift.startY));
  const viewTop = Math.max(0, (lift.scroller?.getBoundingClientRect().top ?? 0) - (list.value?.getBoundingClientRect().top ?? 0));
  const others = boxes.filter((box) => !current.unit.includes(box.key));
  if (current.what === "exercise") {
    // By bands: with the finger over the middle of another exercise (or superset) it would join it, and the gap
    // holds still; pushed on past that, the gap moves. Hit-tested where the rows are drawn, so a run that slid aside
    // can still be joined. A superset lifted by its heading goes by the finger, not by its middle far below it.
    const slots = others.map(slot);
    const middle = top + dy + Math.max(0, Math.min(current.height, current.grab));
    const held = current.gap >= 0 ? current.gap : exercisePlace(slots, landing(others, top, 0, current.height)).gap;
    const drawn = (box: Box, at: number) => box.top + shiftOf(box, at, held, top, current.height, current.open);
    const moved = lift.travelled > 6;
    const over = moved ? joinAt(runBlocks(others, slots, drawn), middle) : null;
    if (over) {
      const verdict = moveExercise(props.exercises, { key: current.exercise, whole: current.whole, at: over.index, join: true }, moveContext);
      drag.value = { ...current, dy, viewTop, gap: held, spot: null, join: { keys: over.keys, top: over.top, bottom: over.bottom }, verdict, moved };
      return;
    }
    const spot = exercisePlace(slots, others.filter((box, at) => drawn(box, at) + box.height / 2 < middle).length);
    const verdict = moveExercise(props.exercises, { key: current.exercise, whole: current.whole, at: spot.at, part: spot.part }, moveContext);
    drag.value = { ...current, dy, viewTop, gap: spot.gap, open: verdict.ok, spot, join: null, verdict, moved };
    return;
  }
  const gap = landing(others, top, dy, current.height);
  const exercise = ex(current.exercise);
  const place = exercise ? setPlace(neighbour(others[gap - 1]), neighbour(others[gap]), { exercise: current.exercise, ...setUnit(exercise.sets, current.index) }) : null;
  const verdict = place ? moveSet(props.exercises, { key: current.exercise, index: current.index }, place, moveContext) : null;
  drag.value = { ...current, dy, viewTop, gap, open: !!verdict?.ok, place, verdict, moved: lift.travelled > 6 };
}

function onMove(event: PointerEvent) {
  if (!lift || event.pointerId !== lift.pointerId) return;
  lift.travelled = Math.max(lift.travelled, Math.abs(event.clientY - lift.y));
  if (rowActs.row && !rowActs.pinned) {
    // The icons ride over the finger while it moves the row, and hold still once it heads for one.
    rowActs.ry = arcRow(rowActs.ry, event.clientX, event.clientY, rowActs.x);
    const hit = actAt(event.clientX, event.clientY);
    const was = rowActs.over;
    rowActs.over = hit?.id ?? "";
    rowActs.near = !!hit;
    if (rowActs.over && rowActs.over !== was) navigator.vibrate?.(5);
    if (hit) {
      // On the actions the row waits in its own place, so nothing on the timeline moves under it.
      lift.lastY = lift.y - (scrollTop() - lift.scroll0);
      update();
      return;
    }
  }
  lift.lastY = event.clientY;
  update();
}
function onUp(event: PointerEvent) {
  if (!lift || event.pointerId !== lift.pointerId) return;
  void drop(event.type === "pointercancel");
}
/** While a set is up, the finger drags it rather than scrolling the sheet. */
function onTouchMove(event: TouchEvent) {
  if (drag.value) event.preventDefault();
}
function listen(on: boolean) {
  const method = on ? "addEventListener" : "removeEventListener";
  window[method]("pointermove", onMove as EventListener);
  window[method]("pointerup", onUp as EventListener);
  window[method]("pointercancel", onUp as EventListener);
}

function autoScroll() {
  cancelAnimationFrame(scrollRaf);
  const step = () => {
    if (!drag.value || !lift) return;
    const box = lift.scroller?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
    const edge = 64;
    // Up by where the rows are drawn (over the finger on a touch screen), down by the finger.
    const y = lift.lastY;
    const up = y - drag.value.raise - drag.value.grab;
    // With the actions on the tools card, the timeline's bottom edge is just over the card: under it, nothing scrolls.
    const card = rowActs.row ? document.querySelector("[data-acts]")?.getBoundingClientRect() : null;
    const low = card ? Math.min(box.bottom, card.top - 12) : box.bottom;
    const down = y > low - edge && !(card && y >= low) ? (y - (low - edge)) / 4 : 0;
    const speed = rowActs.over ? 0 : up < box.top + edge ? -(box.top + edge - up) / 4 : down;
    if (speed && lift.travelled > 6 && lift.scroller) {
      lift.scroller.scrollBy(0, speed);
      update();
    }
    scrollRaf = requestAnimationFrame(step);
  };
  scrollRaf = requestAnimationFrame(step);
}

async function drop(cancelled: boolean) {
  const current = drag.value;
  const pick = lift;
  // Let go on an action: the row goes back where it was, and the action is done.
  const chosen = !cancelled && rowActs.row && !rowActs.pinned ? rowActs.acts.find((act) => act.id === rowActs.over && !act.off) ?? null : null;
  const acting = !!rowActs.row && !rowActs.pinned;
  listen(false);
  cancelAnimationFrame(scrollRaf);
  settling.value = true;
  drag.value = null;
  lift = null;
  requestAnimationFrame(() => { settling.value = false; });
  // The click that follows the release (if it's on the heading held) is swallowed; after that, taps are taps.
  window.setTimeout(() => { headHeld = false; }, 0);
  const verdict = current?.verdict;
  const changes = !!verdict?.ok && !(verdict.exercises.length === props.exercises.length && verdict.exercises.every((exercise, at) => exercise === props.exercises[at]));
  // An exercise asking stays folded behind the question, so what changed is in view; otherwise they open again.
  if (!(current?.moved && changes && verdict?.ok && verdict.ask && current.what === "exercise")) foldAll.value = false;
  if (chosen && current && pick) {
    clearRowActs();
    swallowClick();
    navigator.vibrate?.(10);
    await nextTick();
    const anchor = current.what === "set" ? pick.anchor : list.value?.querySelector(`[data-row="ex:${CSS.escape(current.exercise)}"] [data-exercise-menu]`) ?? pick.anchor;
    chosen.run(anchor);
    return;
  }
  // Let go between the actions (a flick that missed): nothing moves, and they stay up to tap.
  const missed = acting && !cancelled && !!current && !!pick && rowActs.near;
  if (acting && !missed && (!current || !pick || cancelled || current.moved)) clearRowActs();
  if (!current || !pick || cancelled) return;
  if ((!current.moved || missed) && acting) {
    // Let go where it was: what can be done to it stays up, to tap.
    rowActs.over = "";
    rowActs.pinned = true;
    armScroll();
    swallowClick();
    return;
  }
  if (!current.moved) {
    // Held and let go where it was: its menu, as a hold (or a tap on its photo) always opened.
    await nextTick();
    if (current.what === "set") setMenu(ex(current.exercise), current.index, pick.anchor);
    else if (!current.unit[0].startsWith("run:")) {
      const node = list.value?.querySelector(`[data-row="ex:${current.exercise}"] [data-exercise-menu]`);
      if (node) exerciseMenu(ex(current.exercise), node);
    }
    return;
  }
  if (!verdict) return;
  if (!verdict.ok) {
    toast(verdict.reason);
    return;
  }
  if (!changes) return;
  const run = runOf(current.exercise);
  const what = current.what === "set" ? "Set" : current.whole && run.length > 1 ? groupName(run.length) : nameOf(ex(current.exercise));
  const before = setExercises(verdict.exercises);
  if (!verdict.ask) {
    toast(`${what} moved`, undoTo(before));
    return;
  }
  // It asks first, with the move already shown behind the question.
  pending.value = { before, ask: verdict.ask };
  await nextTick();
  const at = current.what === "set" ? current.place?.key : current.exercise;
  asking.value = list.value?.querySelector(`[data-row="ex:${at}"]`) ?? list.value;
}

const note = computed(() => {
  const current = drag.value;
  if (!current?.moved || !current.verdict || rowActs.over) return null;
  if (!current.verdict.ok) return { blocked: true, text: current.verdict.reason };
  return current.verdict.ask ? { blocked: false, text: current.verdict.ask.title } : null;
});
/** Pinned to the top of the timeline in view, where neither the finger nor the rows held cover it. */
const noteTop = computed(() => drag.value?.viewTop ?? 0);

const DOCK_GAP = 6;
/** Where a row is drawn while a set is up: the lifted ones follow the finger; the others make room. */
function shift(key: string): string | undefined {
  const current = drag.value;
  if (!current) return toolShift(key);
  // Over an exercise it would join, the lifted one waits just over it on the second lane, so the one it joins shows.
  if (current.unit.includes(key)) {
    const top = unitBoxes(current)[0]?.top ?? 0;
    return current.join ? `translate(${LANE_X[1] - LANE_X[0]}px, ${current.join.top - current.height - DOCK_GAP - top}px)` : `translateY(${current.dy}px)`;
  }
  const own = boxes.find((box) => box.key === key);
  const lifted = unitBoxes(current);
  if (!own || !lifted.length) return undefined;
  const others = boxes.filter((box) => !current.unit.includes(box.key));
  const by = shiftOf(own, others.indexOf(own), current.gap, lifted[0].top, current.height, current.open);
  return by ? `translateY(${by}px)` : undefined;
}

// A drop that asks: the change is already made; the answer keeps it, or puts it back.
const pending = ref<{ before: DraftExercise[]; ask: MoveAsk } | null>(null);
const asking = ref<Element | null>(null);
const askSections = computed<MenuSection[]>(() => {
  const ask = pending.value?.ask;
  if (!ask) return [];
  const made = ask.action === "Superset" ? "Superset made" : ask.action === "Make a circuit" ? "Circuit made" : "Moved";
  const items: MenuItem[] = [{ id: "move-yes", icon: "check", label: ask.action, run: () => keepMove(made) }];
  if (ask.alternative) {
    const other = ask.alternative.exercises;
    items.push({ id: "move-alt", icon: "right", label: ask.alternative.action, run: () => { setExercises(other); keepMove(); } });
  }
  items.push({ id: "move-back", icon: "undo", label: "Put it back", apart: true, run: () => putBack() });
  return [{ items }];
});
function keepMove(said = "Moved") {
  const before = pending.value?.before;
  pending.value = null;
  asking.value = null;
  foldAll.value = false;
  if (before) toast(said, undoTo(before));
}
function putBack() {
  if (pending.value) setExercises(pending.value.before);
  pending.value = null;
  asking.value = null;
  foldAll.value = false;
}
function closeAsk() {
  // Closed without an answer (a tap outside, Escape): nothing changes. The menu closes before it runs the item
  // picked, so wait a moment to see whether one was.
  queueMicrotask(() => { if (pending.value) putBack(); });
}

onMounted(() => list.value?.addEventListener("touchmove", onTouchMove, { passive: false }));
onBeforeUnmount(() => {
  clearRowActs();
  pinListen(false);
  window.clearTimeout(armTimer);
  listen(false);
  cancelAnimationFrame(scrollRaf);
  window.clearTimeout(headTimer);
  list.value?.removeEventListener("touchmove", onTouchMove);
  releaseSelect?.();
});

// ---- The rail ----
// Drawn from where the nodes landed, so it follows the rows whatever they hold and at any text size.
interface Stretch { d: string; kind: "done" | "next" | "rest"; lane: Lane; x0: number; y0: number; y1: number }
const stretches = ref<Stretch[]>([]);
const railH = ref(0);
function draw() {
  const el = list.value;
  if (!el) return;
  const top = el.getBoundingClientRect().top;
  const ys = new Map<string, number>();
  el.querySelectorAll<HTMLElement>("[data-node]").forEach((node) => {
    const box = node.getBoundingClientRect();
    ys.set(node.dataset.node!, box.top + box.height / 2 - top);
  });
  railH.value = el.scrollHeight;
  const out: Stretch[] = [];
  for (const edge of timelineEdges(rows.value)) {
    const y0 = ys.get(edge.from);
    const y1 = ys.get(edge.to);
    if (y0 == null || y1 == null) continue;
    const x0 = LANE_X[edge.fromLane];
    const x1 = LANE_X[edge.toLane];
    // A lone exercise's branch leaves the main line at its badge, just above its photo (the main line runs on past it).
    const fork = edge.fromLane === 0 && edge.toLane === 1 ? ys.get(`fork:${edge.to}`) : undefined;
    if (fork != null) {
      const bend = Math.min(26, (y1 - fork) / 2);
      out.push({ d: `M${x0} ${fork} C${x0} ${fork + bend / 2} ${x1} ${fork + bend / 2} ${x1} ${fork + bend} V${y1}`, kind: edge.kind, lane: 1, x0, y0: fork, y1 });
      continue;
    }
    // The main line, solid as far as the exercise under way (its fork), dotted on to the merge still ahead.
    const reached = edge.solidTo ? ys.get(`fork:${edge.solidTo}`) : undefined;
    if (reached != null && x0 === x1 && reached > y0 && reached < y1) {
      out.push({ d: `M${x0} ${y0} V${reached}`, kind: "done", lane: 0, x0, y0, y1: reached });
      out.push({ d: `M${x0} ${reached} V${y1}`, kind: "next", lane: 0, x0, y0: reached, y1 });
      continue;
    }
    // A branch leaves at once and runs down its own lane; a merge runs down and joins at the last moment.
    const bend = Math.min(26, (y1 - y0) / 2);
    const d = x0 === x1 ? `M${x0} ${y0} V${y1}`
      : edge.toLane > edge.fromLane ? `M${x0} ${y0} C${x0} ${y0 + bend / 2} ${x1} ${y0 + bend / 2} ${x1} ${y0 + bend} V${y1}`
      : `M${x0} ${y0} V${y1 - bend} C${x0} ${y1 - bend / 2} ${x1} ${y1 - bend / 2} ${x1} ${y1}`;
    out.push({ d, kind: edge.kind, lane: (Math.max(edge.toLane, edge.fromLane) > 0 ? 1 : 0) as Lane, x0, y0, y1 });
  }
  stretches.value = out;
}
/**
 * The rest fills the rail as it runs, a second at a time: its own ring over the whole rest, and from half way the line
 * down to the next set too, both reaching full at 0:00 (lib/rest `restFill`). A rest that isn't running is full.
 */
const restFilled = computed(() => (left.value == null || !restFor.value ? restFill(1, 1) : restFill(restFor.value - left.value, restFor.value)));
/** The rest ran out (or was ended): it stays where it is, done, with nothing more to tap or count. */
const restOver = computed(() => left.value === 0);
const paths = computed(() => stretches.value.flatMap((stretch, n) => {
  if (stretch.kind !== "rest") return [{ key: `${n}`, d: stretch.d, cls: [stretch.kind, `lane${stretch.lane}`] }];
  const y = stretch.y0 + (stretch.y1 - stretch.y0) * restFilled.value.line;
  return [
    { key: `${n}`, d: stretch.d, cls: ["next"] },
    { key: `${n}f`, d: `M${stretch.x0} ${stretch.y0} V${y}`, cls: ["fill"] },
  ];
}));

let observer: ResizeObserver | null = null;
onMounted(() => {
  if (typeof ResizeObserver !== "undefined" && list.value) {
    observer = new ResizeObserver(() => draw());
    observer.observe(list.value);
  }
  void nextTick(draw);
});
onBeforeUnmount(() => observer?.disconnect());
watch(rows, () => void nextTick(draw), { deep: true });

const rowClass = (row: TimelineRow) => ["ev", row.type, row.state, `l${row.lane}`, {
  forked: forked(row),
  open: row.type === "merge" && row.open,
  wide: row.wide, toolon: toolView.on === row.key, tooloff: toolView.held && toolView.off.includes(row.key), springing: toolView.spring === row.key,
}];
/** A tool from the strip held over the timeline (components/WorkoutTools.vue): the rows under its shadow slide down. */
function toolShift(key: string): string | undefined {
  const slide = toolView.slide;
  if (!slide) return undefined;
  const at = shownRows.value.findIndex((row) => row.key === slide.row);
  const own = shownRows.value.findIndex((row) => row.key === key);
  if (at < 0 || own < 0) return undefined;
  return own > at || (own === at && slide.edge === "top") ? `translateY(${slide.by}px)` : undefined;
}
const laneAt = (lane: Lane) => ({ left: `${LANE_X[lane]}px` });
const infoLines = (exercise: DraftExercise) => Object.entries(info(exercise)).some(([field, text]) => field !== "kind" && text);
</script>

<template>
  <ol ref="list" class="tl" :class="{ dragging: !!drag, settling, tooling: toolView.held && toolView.adds }" aria-label="The workout, in order" data-timeline
    :style="drag ? { paddingTop: `${drag.pad}px`, paddingBottom: `${drag.tail}px`, '--pad': `${drag.pad}px`, '--tail': `${drag.tail}px` } : toolView.slide ? { '--tail': `-${toolView.slide.by}px` } : undefined" @selectstart.prevent @pointerdown.capture="fingerDown"
  >
    <svg class="rail" :height="railH" width="110" aria-hidden="true">
      <path v-for="path in paths" :key="path.key" :d="path.d" :class="path.cls" fill="none" />
    </svg>

    <li
      v-for="row in shownRows" :key="row.key" :class="[rowClass(row), {
        lifted: drag?.unit.includes(row.key),
        join: drag?.join?.keys.includes(row.key) && drag.verdict?.ok,
        nojoin: drag?.join?.keys.includes(row.key) && !drag.verdict?.ok,
        docked: !!drag?.join && drag.unit.includes(row.key),
        exup: drag?.what === 'exercise' && drag.unit.includes(row.key),
        aim: !!drag && !!rowActs.over && drag.unit.includes(row.key),
        pinned: rowActs.pinned && rowActs.row === row.key,
      }]" :data-row="row.key"
      :style="{ transform: shift(row.key), width: drag?.chip && drag.unit.includes(row.key) ? `${drag.chip}px` : undefined }"
      :role="row.type === 'run' ? 'group' : undefined" :aria-label="row.type === 'run' ? runLabel(runOf(row.head)) : undefined"
      :data-superset="row.type === 'run' ? row.size : undefined"
      @pointerdown="headPress($event, row)" @pointermove="headMove" @pointerup="headCancel" @pointerleave="headHeld || headCancel()"
      @click.capture="headClick"
    >
      <!-- Joining: where the exercise lifted would go, branching off this one -->
      <svg v-if="drag?.verdict?.ok && drag.join?.keys.at(-1) === row.key" class="ghost" width="110" height="30" aria-hidden="true" data-join-ghost>
        <path :d="`M${LANE_X[1]} 0 C${LANE_X[1]} 14 ${LANE_X[2]} 8 ${LANE_X[2]} 20`" fill="none" />
        <circle :cx="LANE_X[2]" cy="20" r="7" />
      </svg>
      <!-- An exercise or a set throws a line out of its node that runs on under the row -->
      <svg v-if="row.type === 'exercise' || row.type === 'set'" class="tie" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 0 C55 0 45 100 100 100" vector-effect="non-scaling-stroke" />
      </svg>
      <!-- A lone exercise's badge on the main line, where its branch leaves -->
      <span
        v-if="forked(row)" class="fork above" :class="{ on: row.state !== 'next' }" :data-node="`fork:${row.key}`"
        :data-exercise-badge="badge(row).n" :data-kind="badge(row).kind" aria-hidden="true"
      ><Icon :name="badge(row).kind" :size="13" :sw="2.4" /><span class="forkn tnum">{{ badge(row).n }}</span></span>
      <!-- Its node on the rail: a button wherever it does something, in its own 44px. Only to look at, nothing does. -->
      <span v-if="still && (row.type === 'exercise' || row.type === 'set')" class="nodehit" :style="laneAt(row.lane)" aria-hidden="true">
        <span v-if="row.type === 'exercise'" class="node" :data-node="row.key">
          <span class="ph"><img v-if="photo(ex(row.exercise))" :src="photo(ex(row.exercise))" alt="" @error="broken.add(ex(row.exercise).exerciseId)" /></span>
        </span>
        <span v-else class="node" :data-node="row.key">
          <Icon v-if="ex(row.exercise).sets[row.index]?.type === 'warmup'" name="flame" :size="10" :sw="row.state === 'done' ? 2.6 : 2" />
          <Icon v-else-if="ex(row.exercise).sets[row.index]?.type === 'drop'" name="stairs" :size="10" :sw="row.state === 'done' ? 2.6 : 2" />
          <Icon v-else-if="ex(row.exercise).sets[row.index]?.rir === 0" name="bolt" :size="10" :sw="row.state === 'done' ? 2.6 : 2" />
          <Icon v-else-if="row.state === 'done'" name="check" :size="9" :sw="3.6" />
          <span v-else class="nn tnum">{{ nodeLabel(ex(row.exercise), row.index) }}</span>
        </span>
      </span>
      <button
        v-else-if="row.type === 'exercise'" type="button" class="nodehit" :style="laneAt(row.lane)" aria-haspopup="menu"
        :aria-expanded="menuOpen(row.key) || (rowActs.pinned && rowActs.row === row.key)" :aria-label="`${nameOf(ex(row.exercise))}: more`" :data-exercise-menu="ex(row.exercise).exerciseId"
        @click="moreFor(ex(row.exercise), $event.currentTarget as Element)"
      >
        <span class="node" :data-node="row.key">
          <span class="ph"><img v-if="photo(ex(row.exercise))" :src="photo(ex(row.exercise))" alt="" @error="broken.add(ex(row.exercise).exerciseId)" /></span>
          <span class="badge"><Icon name="more" :size="10" :sw="3" /></span>
        </span>
      </button>
      <button
        v-else-if="row.type === 'set'" type="button" class="nodehit" :style="laneAt(row.lane)"
        :aria-label="`${setName(ex(row.exercise).sets, row.index)} done`" :aria-pressed="setDone(ex(row.exercise), row.index)"
        :aria-hidden="row.state === 'now' ? 'true' : undefined" :tabindex="row.state === 'now' ? -1 : undefined" :disabled="workout.saving"
        :data-set-node="`${ex(row.exercise).exerciseId}-${row.index}`" @click="toggleDone(row.exercise, row.index)"
      >
        <span class="node" :data-node="row.key">
          <!-- What kind of set it is stays on its node once it's done: a warm-up, a drop, one to failure -->
          <Icon v-if="ex(row.exercise).sets[row.index]?.type === 'warmup'" name="flame" :size="10" :sw="row.state === 'done' ? 2.6 : 2" />
          <Icon v-else-if="ex(row.exercise).sets[row.index]?.type === 'drop'" name="stairs" :size="10" :sw="row.state === 'done' ? 2.6 : 2" />
          <Icon v-else-if="ex(row.exercise).sets[row.index]?.rir === 0" name="bolt" :size="10" :sw="row.state === 'done' ? 2.6 : 2" />
          <Icon v-else-if="row.state === 'done'" name="check" :size="9" :sw="3.6" />
          <span v-else class="nn tnum">{{ nodeLabel(ex(row.exercise), row.index) }}</span>
        </span>
      </button>
      <button
        v-else-if="row.type === 'pause' && row.state !== 'done' && live" type="button" class="nodehit" :style="laneAt(row.lane)"
        aria-hidden="true" tabindex="-1" @click="editRest(ex(row.exercise), $event.currentTarget as Element)"
      >
        <span class="node" :data-node="row.key"><Icon name="timer" :size="10" /></span>
      </button>
      <button
        v-else-if="row.type === 'rest'" type="button" class="nodehit" :style="laneAt(row.lane)" aria-hidden="true" tabindex="-1" @click="editRunning"
      >
        <span class="node" :data-node="row.key" :style="{ '--p': restFilled.ring }"><Icon name="timer" :size="12" /></span>
      </button>
      <button
        v-else-if="row.type === 'add'" type="button" class="nodehit" :style="laneAt(row.lane)" :aria-haspopup="exercises.length ? 'menu' : undefined"
        :aria-expanded="exercises.length ? menuOpen('add') : undefined" :aria-label="exercises.length ? 'Add' : 'Add the first exercise'" data-timeline-add @click="addMenu($event.currentTarget as Element)"
      >
        <span class="node" :data-node="row.key"><Icon name="plus" :size="13" /></span>
      </button>
      <button
        v-else-if="row.type === 'addset'" type="button" class="nodehit" :style="laneAt(row.lane)"
        :aria-label="`Add a set to ${nameOf(ex(row.exercise))}`" data-branch-add @click="branchAdd(ex(row.exercise))"
      >
        <span class="node" :data-node="row.key"><Icon name="plus" :size="11" :sw="2.6" /></span>
      </button>
      <span v-else-if="row.type === 'run'" class="nodehit" :style="laneAt(row.lane)" aria-hidden="true">
        <span
          class="node fork" :class="{ on: row.state !== 'next' }" :data-node="row.key" :data-exercise-badge="badge(row).n" :data-kind="badge(row).kind"
        ><Icon :name="badge(row).kind" :size="13" :sw="2.4" /><span class="forkn tnum">{{ badge(row).n }}</span></span>
      </span>
      <span v-else class="nodehit" :style="laneAt(row.lane)" aria-hidden="true">
        <!-- The main line's events: the start, each part, each exercise back on a ✓, the end -->
        <span class="node" :data-node="row.key">
          <Icon v-if="row.type === 'pause'" name="timer" :size="10" />
          <Icon v-else-if="row.type === 'start'" name="play" :size="9" :sw="2.6" />
          <Icon v-else-if="row.type === 'part'" :name="PART_ICONS[row.part] ?? 'dumbbell'" :size="11" :sw="2.4" />
          <Icon v-else-if="row.type === 'merge' && row.state === 'done'" name="check" :size="9" :sw="3.4" />
          <Icon v-else-if="row.type === 'end'" name="flag" :size="10" :sw="2.6" />
        </span>
      </span>

      <span v-if="row.type === 'start'" class="t-capn c2 tnum" data-timeline-start>{{ startLine }}</span>

      <h3 v-else-if="row.type === 'part'" class="t-cap c2 m0 part" :data-part="row.part">{{ row.label }}</h3>

      <TimedBlock v-else-if="row.type === 'run'" :run="runOf(row.head)" :live="live" :now="now" :still="still" />

      <!-- An exercise: its name folds and unfolds it -->
      <div v-else-if="row.type === 'exercise'" class="row exh" :data-workout-exercise="ex(row.exercise).exerciseId" :data-open="row.open ? '' : undefined">
        <button type="button" class="col exbtn" :aria-expanded="row.open" @click="toggle(row.head, row.open)">
          <span class="exname" :class="row.state === 'now' ? 't-bodys' : 't-body'"><span v-if="row.letter" class="t-capn c3 letter">{{ row.letter }}</span>{{ nameOf(ex(row.exercise)) }}</span>
          <span class="row g2 t-capn c2 tnum" data-exercise-line>
            <span v-if="live && exerciseNewBest(ex(row.exercise))" class="trophy" role="img" aria-label="New best" data-best-mark><Icon name="trophy" :size="12" /></span>
            <span v-else-if="live && exerciseSuggestion(ex(row.exercise))?.back" class="easecue" role="img" aria-label="Easing in after a break" data-ease-mark><Icon name="sprout" :size="12" /></span>
            <span class="ell">{{ folded(ex(row.exercise)) }}</span>
          </span>
        </button>
      </div>

      <SetRow
        v-else-if="row.type === 'set'" :exercise="ex(row.exercise)" :index="row.index" :state="row.state" :past="!live" :still="still"
        :title="boardTitle(ex(row.exercise))" :class="{ held: menuOpen(row.key) }"
        @menu="(anchor) => setMore(ex(row.exercise), row.index, anchor)" @hold="(anchor, from) => hold(row, anchor, from)"
      />

      <!-- A rest between sets: how long it was, or will be -->
      <span v-else-if="row.type === 'pause' && row.state !== 'done' && live && afterWarmup(ex(row.exercise), row.index)" class="t-capn c3 tnum" data-pause="next" data-pause-warmup>{{ clock(REST.warmup) }}</span>
      <button
        v-else-if="row.type === 'pause' && row.state !== 'done' && live" type="button" class="len t-capn c3 tnum" data-pause="next"
        :aria-label="`Rest ${clock(restOf(ex(row.exercise)))}, change`" data-rest-setting @click="editRest(ex(row.exercise), $event.currentTarget as Element)"
      >{{ clock(restOf(ex(row.exercise))) }}</button>
      <span v-else-if="row.type === 'pause'" class="t-capn c3 tnum" :data-pause="row.state">{{ row.seconds != null ? clock(row.seconds) : "" }}</span>

      <!-- The rest running: its countdown, its length to change, and a ✓ to end it early. At 0:00 it's over by itself
           (with a sound and a buzz, state/restTimer.ts): the row stays put, still, its ✓ gone, until the next set. -->
      <div v-else-if="row.type === 'rest'" class="row restnow" :data-rest="restOver ? 'over' : 'running'">
        <span class="row grow cd">
          <span class="t-head tnum" :class="{ c3: restOver }" role="timer" aria-live="off" :aria-label="restOver ? 'Rest over' : undefined">{{ clock(left ?? 0) }}</span>
          <button type="button" class="len t-capn c3 tnum" :aria-label="`Rest of ${clock(restFor)}, change`" data-rest-length @click="editRunning">of {{ clock(restFor) }}</button>
        </span>
        <button
          v-if="!restOver" type="button" class="cbtn tick" aria-label="Skip the rest" data-rest-skip @click="shiftRest(null)"
        ><Icon name="check" :size="14" :sw="3" /></button>
        <span v-else class="cbtn tick gone" aria-hidden="true" />
      </div>

      <span v-else-if="row.type === 'end'" class="t-capn c2 tnum" data-timeline-end>{{ endLine }}</span>
      <span v-else-if="row.type === 'merge' && runOf(row.head).length > 1" class="t-capn c3">{{ row.state === "done" ? `${groupName(runOf(row.head).length)} done` : "" }}</span>
      <span v-else-if="row.type === 'merge' || row.type === 'knot'" />

      <!-- The branch's own +: a set for this exercise -->
      <button v-else-if="row.type === 'addset'" type="button" class="addword t-capn c3" tabindex="-1" aria-hidden="true" @click="branchAdd(ex(row.exercise))">
        {{ letterOf(ex(row.exercise)) ? `Set · ${letterOf(ex(row.exercise))}` : "Set" }}
      </button>

      <!-- The one + : what can come next -->
      <button v-else-if="row.type === 'add'" type="button" class="addword t-label c2" tabindex="-1" aria-hidden="true" @click="addMenu($event.currentTarget as Element)">
        {{ exercises.length ? "Add" : "Add the first exercise" }}
      </button>
    </li>

    <!-- What a drop here would do, at the top of the timeline in view -->
    <li v-if="note" class="dragnote t-capn" :class="{ blocked: note.blocked }" :style="{ top: `${noteTop}px` }" role="status" data-drag-note>
      <Icon v-if="note.blocked" name="lock" :size="12" />
      <span>{{ note.text }}</span>
    </li>
  </ol>

  <PopMenu :anchor="asking" label="Move" :sections="askSections" @close="closeAsk">
    <template #head>
      <div class="col askh" data-move-ask>
        <span class="t-bodys">{{ pending?.ask.title }}</span>
        <span class="t-capn c2">{{ pending?.ask.body }}</span>
      </div>
    </template>
  </PopMenu>

  <PopMenu :anchor="menu?.anchor ?? null" :label="menu?.label ?? ''" :sections="menu?.sections ?? []" @close="menu = null">
    <template v-if="menu?.head" #head>
      <div class="row mhead">
        <span class="mph"><img v-if="photo(menu.head[0])" :src="photo(menu.head[0])" alt="" /></span>
        <span class="col g2 grow">
          <span class="t-bodys">{{ headName }}</span>
          <span v-if="headSub" class="t-capn c2 cap">{{ headSub }}</span>
        </span>
      </div>
      <div v-if="menu.key !== 'add' && infoLines(menu.head[0])" class="col infos" :data-info="menu.head[0].exerciseId">
        <span v-if="info(menu.head[0]).target" class="t-capn c2">{{ info(menu.head[0]).target }}</span>
        <span v-if="info(menu.head[0]).advice" class="t-capn" :class="{ iconed: info(menu.head[0]).icon }" :data-load-suggestion="info(menu.head[0]).kind" :data-advice-icon="info(menu.head[0]).icon"><Icon v-if="info(menu.head[0]).icon" :name="info(menu.head[0]).icon!" :size="12" /><span>{{ info(menu.head[0]).advice }}</span></span>
        <span v-if="info(menu.head[0]).last" class="t-capn c2" data-last-time>{{ info(menu.head[0]).last }}</span>
        <span v-if="info(menu.head[0]).best" class="t-capn best" data-new-best><Icon name="trophy" :size="12" /><span>{{ info(menu.head[0]).best }}</span></span>
      </div>
    </template>
  </PopMenu>
</template>

<style scoped>
.m0 { margin: 0; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.tnum { font-variant-numeric: tabular-nums; }
.ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }

/* The rail's gutter holds the main line and a branch (and a superset's second branch, past which its rows sit further
   in); the rows sit to its right. No text selection or iOS callout on it: a long press is the set's menu. iOS ignores user-select on a long hold, so the list also cancels selectstart. */
.tl {
  --gutter: 84px; --gutter-wide: 112px; --lane0: 21px; --lane1: 49px; --lane2: 77px; position: relative; list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column;
  -webkit-user-select: none; user-select: none; -webkit-touch-callout: none;
}
.rail { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; }
/* What's done is drawn in the accent: the main line and its events, the branches (a little softer), the sets ticked
   off and the rests taken. What's ahead stays dotted grey. Mono's accent is white, so there a branch stays grey under
   the white main line, as before. */
.tl {
  --tl-done: var(--color-action); --tl-on-done: var(--color-on-action);
  --tl-branch: var(--rail-branch); --tl-branch-node: var(--rail-branch-done);
}

/* The badge where each exercise leaves the main line: its type's icon, its place in the workout on its corner. An
   outline in the accent while to come, filled once under way. A lone exercise's sits in the room above its row. */
.ev.forked { margin-top: 42px; }
.tl .fork {
  position: relative; box-sizing: border-box; width: 22px; height: 22px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
  background: var(--color-bg); color: var(--color-action); box-shadow: inset 0 0 0 1.75px var(--color-action);
}
.tl .fork.above { position: absolute; z-index: 1; left: var(--lane0); top: -21px; transform: translate(-50%, -50%); pointer-events: none; }
.tl .fork.on { background: var(--color-action); color: var(--color-on-action); box-shadow: none; }
.tl .forkn {
  position: absolute; left: 12px; top: 10px; box-sizing: border-box; min-width: 14px; height: 14px; padding: 0 3px; border-radius: 7px;
  display: flex; align-items: center; justify-content: center; font-size: 9px; font-weight: 800; line-height: 1;
  background: var(--color-bg); color: var(--color-action); box-shadow: 0 0 0 2px var(--color-surface), inset 0 0 0 1.5px var(--color-action);
}
.tl .fork.on .forkn { background: var(--color-action); color: var(--color-on-action); box-shadow: 0 0 0 2px var(--color-surface); }
.rail path { stroke-width: var(--line-rail); stroke-linecap: round; }
.rail .done { stroke: var(--tl-done); }
.rail .done.lane1 { stroke: var(--tl-branch); }
.rail .next { stroke: var(--color-border-strong); stroke-dasharray: 2 5; }
.rail .fill { stroke: var(--color-action); stroke-width: 3; }

.ev { position: relative; display: flex; align-items: center; min-height: var(--control-hit); padding-left: var(--gutter); min-width: 0; }
.ev.start { min-height: 28px; }
/* A merge, or a superset's knot, is a small dot on the line; a branch's + is a smaller row than the one at the end */
.ev.merge, .ev.knot { min-height: 22px; }
.ev.addset { min-height: 36px; }
.ev.wide { padding-left: var(--gutter-wide); --tie-end: var(--gutter-wide); }
.ev.l2 { --lx: var(--lane2); }
.ev.addset .node { width: 20px; height: 20px; color: var(--text-secondary); box-shadow: inset 0 0 0 1.5px var(--color-border-strong); }
.ev.knot .node, .ev.merge .node { width: 8px; height: 8px; box-shadow: inset 0 0 0 1.5px var(--color-border-strong); }
.ev.knot.done .node, .ev.merge.done .node { background: var(--tl-done); box-shadow: none; }
.ev.pause { min-height: 28px; }
.ev.part { min-height: var(--control-hit); }
.ev.run { flex-direction: column; align-items: stretch; margin-top: var(--space-s); }
.ev.run > :deep(*) { min-width: 0; }
/* Each exercise and set throws a hairline out of the side of its node: it curves down under the row and runs on to
   the right edge. --lx is the node's lane, --nr how far its face (and ring) reaches from the middle. */
.ev { --lx: var(--lane0); --tie-end: var(--gutter); }
.ev.l1 { --lx: var(--lane1); }
.ev.exercise { --nr: 20px; }
.ev.set { --nr: 10px; }
.ev.set.now { --nr: 15px; }
.tie {
  position: absolute; left: calc(var(--lx) + var(--nr) + 3px); width: calc(var(--tie-end) - var(--lx) - var(--nr) - 3px);
  top: 50%; height: calc(50% - .5px); overflow: visible; pointer-events: none;
}
.tie path { fill: none; stroke: var(--color-border); stroke-width: 1px; }
.ev.exercise::after, .ev.set::after {
  content: ""; position: absolute; left: var(--tie-end); right: 0; bottom: 0; height: 1px; background: var(--color-border); pointer-events: none;
}
.ev.lifted::after, .ev.join::after, .ev.lifted > .tie, .ev.join > .tie { display: none; }

/* Every node sits in its own 44px, centred on its lane */
.nodehit {
  position: absolute; top: 50%; transform: translate(-50%, -50%); z-index: 1; width: var(--control-hit); height: var(--control-hit);
  padding: 0; border: 0; background: none; color: inherit; display: flex; align-items: center; justify-content: center;
}
button.nodehit:active .node { transform: scale(.88); }
button.nodehit:disabled { opacity: 1; }
/* The heading's node sits beside its first line, not halfway down the format panel. */
.ev.run .nodehit { top: 22px; }
.node {
  position: relative; box-sizing: border-box; flex: none; transition: transform .12s;
  width: 12px; height: 12px; border-radius: 50%; background: var(--color-bg); box-shadow: inset 0 0 0 2px var(--color-border-strong);
  display: flex; align-items: center; justify-content: center; color: var(--text-tertiary);
}
.ev.start.done .node, .ev.run.done .node, .ev.merge.done .node { background: var(--tl-done); box-shadow: none; }

/* The main line's events, each with its icon: the start (▶), a part (its flame, dumbbell or stretch), an exercise back
   on a ✓, the end (a flag). Filled once done, a ring while still to come. A branch still going in the live workout
   doesn't come back yet: its merge has no node. */
.ev.start .node, .ev.end .node { width: 18px; height: 18px; }
.ev.part .node { width: 22px; height: 22px; box-shadow: inset 0 0 0 1.5px var(--color-border-strong); }
.ev.start.done .node, .ev.part.done .node, .ev.end .node, .ev.merge.done .node { background: var(--tl-done); color: var(--tl-on-done); box-shadow: none; }
.ev.merge.done .node { width: 16px; height: 16px; }
.ev.merge.done { min-height: 30px; }
.ev.merge.open .node { visibility: hidden; }

/* The exercise: its photo on the rail, ⋯ on its corner */
.ev.exercise .node { width: 36px; height: 36px; background: none; box-shadow: none; }
.ph {
  width: 100%; height: 100%; border-radius: 50%; overflow: hidden; display: flex; align-items: center; justify-content: center;
  background: var(--color-surface-2); box-shadow: 0 0 0 1.5px var(--color-border-strong);
}
.ph img { width: 100%; height: 100%; object-fit: cover; }
.ev.exercise.done .ph { box-shadow: 0 0 0 1.5px var(--tl-done); }
.ev.exercise.now .ph { box-shadow: 0 0 0 2px var(--color-action); }
.ev.exercise.next .ph { opacity: .8; }
.badge {
  position: absolute; right: -5px; bottom: -5px; width: 15px; height: 15px; border-radius: 50%;
  background: var(--color-surface-2); color: var(--text-primary); box-shadow: 0 0 0 2px var(--color-bg);
  display: flex; align-items: center; justify-content: center;
}
.nodehit[aria-expanded="true"] .badge { background: var(--text-primary); color: var(--color-bg); }

/* Sets: the number, a flame for a warm-up, stairs for a drop set, a bolt for one to failure (kept once done); else ✓ */
.ev.set .node { width: 20px; height: 20px; }
.nn { font-size: 10px; font-weight: 700; line-height: 1; letter-spacing: -0.02em; }
.ev.set.done .node { width: 18px; height: 18px; background: var(--tl-done); box-shadow: none; color: var(--tl-on-done); }
.ev.l1.set.done .node, .ev.l2.set.done .node { background: var(--tl-branch-node); }
.ev.set.now .node {
  width: 22px; height: 22px; color: var(--text-primary);
  box-shadow: inset 0 0 0 2px var(--color-action), 0 0 0 4px color-mix(in srgb, var(--color-action) 18%, transparent);
}

/* Rests: a small timer, filled once over (grey on a branch, like the sets beside it); running, its ring fills with the
   countdown */
.ev.pause .node { width: 18px; height: 18px; box-shadow: none; background: var(--color-surface-2); color: var(--text-tertiary); }
.ev.pause.done .node { background: var(--tl-done); color: var(--tl-on-done); }
.ev.l1.pause.done .node, .ev.l2.pause.done .node { background: var(--tl-branch-node); }
.ev.rest .node {
  width: 26px; height: 26px; box-shadow: none; color: var(--color-action);
  background:
    radial-gradient(closest-side, var(--color-bg) 76%, transparent 79%),
    conic-gradient(var(--color-action) calc(var(--p, 0) * 360deg), var(--color-border-strong) 0);
}
/* An ended rest keeps its ✓'s room, so nothing on the row moves when it goes */
.tick.gone { visibility: hidden; }
.row.restnow { flex: 1 1 auto; min-width: 0; gap: var(--space-xs); flex-wrap: nowrap; align-items: center; }
.row.cd { align-items: baseline; gap: var(--space-xs); flex-wrap: wrap; min-width: 0; }
.len { border: 0; background: none; padding: 0 var(--space-2xs); margin-left: calc(-1 * var(--space-2xs)); min-height: 28px; }
/* The ✓s: a small face in its 44px, its right edge where the times end on the rows above */
.tick { --s: var(--control-s-sm); justify-content: flex-end; }
.tick::before { right: 0; }
.tick > :deep(svg) { margin-right: 5px; }

/* The one + at the end */
.ev.add .node { width: 26px; height: 26px; color: var(--text-secondary); box-shadow: inset 0 0 0 1.5px var(--color-border-strong); }
.ev.add .node :deep(svg) { transition: transform .2s; }
.nodehit[aria-expanded="true"] .node { background: var(--text-primary); color: var(--color-bg); box-shadow: none; }
.nodehit[aria-expanded="true"] .node :deep(svg) { transform: rotate(45deg); }
.ev.exercise .nodehit[aria-expanded="true"] .node { background: none; }
.ev.exercise .nodehit[aria-expanded="true"] .node :deep(svg) { transform: none; }
.addword { border: 0; background: none; padding: 0; min-height: var(--control-hit); flex: 1 1 auto; text-align: left; }

/* An exercise's heading: its name and how it went or what's planned */
.row.exh { flex: 1 1 auto; min-width: 0; flex-wrap: nowrap; }
.exbtn {
  flex: 1 1 auto; min-width: 0; gap: var(--space-2xs); padding: var(--space-s) 0; min-height: 48px; justify-content: center;
  border: 0; background: none; color: inherit; text-align: left;
}
.exname { overflow-wrap: anywhere; }
.ev.exercise.next .exname { color: var(--text-secondary); }
.letter { margin-right: var(--space-xs); }
.row.g2 { flex-wrap: nowrap; align-items: center; }
.trophy { display: inline-flex; flex: none; color: var(--color-action); }
.easecue { display: inline-flex; flex: none; color: var(--text-secondary); }
.iconed { display: inline-flex; align-items: flex-start; gap: var(--space-2xs); }
.iconed :deep(svg) { flex: none; margin-top: 1px; color: var(--text-secondary); }

/* A set lifted: it floats over the rest and follows the finger; the others slide to make room. The rail waits. */
.ev { transition: transform .18s cubic-bezier(.2, .8, .2, 1), opacity .15s, background-color .15s; }
.tl.settling .ev, .tl.dragging .ev.lifted { transition: none; }
.ev.lifted { z-index: 3; background: var(--color-surface); box-shadow: var(--d-float); border-radius: var(--radius-m); }
/* On an action (README *Hold actions*): the row held waits in its place, marked; pinned, the row they're about stays marked */
.ev.lifted.aim { outline: 1.5px dashed var(--color-action); outline-offset: -1.5px; opacity: .8; }
.ev.pinned { outline: 1.5px dashed var(--color-action); outline-offset: -1.5px; border-radius: var(--radius-m); }
.ev.lifted + .ev.lifted { border-top-left-radius: 0; border-top-right-radius: 0; }
.ev.lifted:has(+ .ev.lifted) { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
.tl.dragging .rail, .tl.tooling .rail { opacity: 0; }
/* While something's up the rail is one dotted line down the main line, so the timeline still reads as one; each
   branch's rows hang off it. */
.tl.dragging::before, .tl.tooling::before {
  content: ""; position: absolute; left: calc(var(--lane0) - var(--line-rail) / 2); top: calc(var(--pad, 0px) + 22px); bottom: calc(var(--tail, 0px) + 22px); width: var(--line-rail);
  background: repeating-linear-gradient(to bottom, var(--color-border-strong) 0 2px, transparent 2px 7px); pointer-events: none;
}
:is(.tl.dragging, .tl.tooling) .ev:is(.l1, .l2) > .nodehit::before {
  content: ""; position: absolute; right: 50%; top: 50%; width: calc(var(--lx) - var(--lane0)); height: 0; border-top: var(--line-rail) dotted var(--color-border-strong);
}
/* An exercise lifted is a chip: its photo and name, no wider than they need */
.ev.lifted.exup { align-self: flex-start; padding-right: var(--space-l); }
.tl.dragging .ev.lifted.docked { transition: transform .18s cubic-bezier(.2, .8, .2, 1); }
.ghost { position: absolute; left: 0; bottom: -20px; z-index: 2; overflow: visible; pointer-events: none; }
.ghost path, .ghost circle { stroke: var(--color-action); stroke-width: var(--line-rail); stroke-dasharray: 3 3; }
.ghost circle { fill: var(--color-bg); }
.rail { transition: opacity .15s; }
.dragnote {
  position: absolute; left: var(--space-xs); right: var(--space-xs); z-index: 4; pointer-events: none; margin-top: var(--space-xs);
  display: flex; align-items: center; gap: var(--space-xs); padding: var(--space-xs) var(--space-s); border-radius: var(--radius-m);
  background: var(--color-action); color: var(--color-on-action, var(--color-bg)); box-shadow: var(--d-float);
}
.dragnote.blocked { background: var(--color-surface-2); color: var(--text-primary); }
/* What a lifted exercise would join: lit while it's over it, or greyed where it can't */
.ev.join { background: color-mix(in srgb, var(--color-action) 14%, var(--color-bg)); box-shadow: inset 3px 0 0 var(--color-action); }
/* A tool from the strip that changes a row: the row it's over lights, the rows it doesn't fit step back */
.ev.toolon { background: color-mix(in srgb, var(--color-action) 14%, var(--color-bg)); box-shadow: inset 3px 0 0 var(--color-action); }
.ev.tooloff { opacity: .4; }
/* A tool waiting on a folded exercise: its heading fills from the left, then the exercise opens */
.ev.springing {
  background-image: linear-gradient(color-mix(in srgb, var(--color-action) 16%, transparent), color-mix(in srgb, var(--color-action) 16%, transparent));
  background-repeat: no-repeat; background-size: 0% 100%; animation: tool-spring .45s linear forwards;
}
@keyframes tool-spring { to { background-size: 100% 100%; } }
@media (prefers-reduced-motion: reduce) { .ev.springing { animation: none; background-size: 100% 100%; } }
.ev.nojoin { opacity: .5; }
.askh { gap: var(--space-2xs); padding: var(--space-xs) var(--space-s) var(--space-s); border-bottom: 1px solid var(--color-border); margin-bottom: var(--space-xs); max-width: 18rem; }

/* A held set, while its menu is open */
.ev.set :deep(.setr.held) { background: var(--color-surface-2); border-radius: var(--radius-m); }

/* The menu's heading */
.mhead { gap: var(--space-s); flex-wrap: nowrap; align-items: center; padding: var(--space-xs) var(--space-s) var(--space-s); }
.mph { flex: none; width: 40px; height: 40px; border-radius: var(--radius-m); overflow: hidden; background: var(--color-surface-2); }
.mph img { width: 100%; height: 100%; object-fit: cover; }
.cap::first-letter { text-transform: uppercase; }
.infos { gap: var(--space-2xs); padding: 0 var(--space-s) var(--space-s); }
.best { color: var(--color-action); display: inline-flex; align-items: center; gap: var(--space-2xs); }
.best :deep(svg) { flex: none; }
.mhead, .infos { border-bottom: 1px solid var(--color-border); margin-bottom: var(--space-xs); }
.mhead:has(+ .infos) { border-bottom: 0; margin-bottom: 0; }
</style>
