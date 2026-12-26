<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from "vue";
import BottomSheet from "./BottomSheet.vue";
import ExerciseBrowser from "./ExerciseBrowser.vue";
import SwapList from "./SwapList.vue";
import Icon from "./Icon.vue";
import WorkoutTimeline from "./WorkoutTimeline.vue";
import WorkoutTools from "./WorkoutTools.vue";
import WorkoutPicker from "./WorkoutPicker.vue";
import GrowBox from "./GrowBox.vue";
import WorkoutDescribe from "./WorkoutDescribe.vue";
import WorkoutTimes from "./WorkoutTimes.vue";
import WorkoutDone from "./WorkoutDone.vue";
import CappedList from "./CappedList.vue";
import SetDock from "./SetDock.vue";
import CopyDay from "./CopyDay.vue";
import PastTimes from "./PastTimes.vue";
import TimelineGhosts, { type GhostsDone } from "./TimelineGhosts.vue";
import { clock, clockTime, exerciseGroups, pastLines, shortDay, timesLabel, undoneSets, workoutStatus, type WorkoutPart } from "../lib/workout";
import { todayInZone } from "../lib/dates";
import { loadExercises } from "../state/exercises";
import { deviceTimeZone } from "../state/profile";
import {
  addExercise,
  swapExercise,
  closePast,
  closeSummary,
  deletePast,
  discardWorkout,
  editDone,
  exerciseItem,
  finishWorkout,
  forgetQuickTimes,
  logActiveAsPast,
  pauseWorkout,
  startNow,
  placeExercise,
  quickTimes,
  repeatWorkout,
  restorePast,
  restoreWorkout,
  resumeWorkout,
  savePast,
  toggleSuperset,
  workout,
} from "../state/workout";
import { canDescribe, DESCRIBE_WORKOUT_MAX, describeWorkoutPlaceholder } from "../lib/describeWorkout";
import { primeKeyboard } from "../lib/focusField";
import { holdScroll, type Holding } from "../lib/scrollPlace";
import type { PickerFilter, PickerStart } from "../lib/exercisePicker";
import { ScreenTrail } from "../lib/screenTrail";
import { leftLine, describeLeftShownAt } from "../lib/describe";
import { connection } from "../state/connection";
import { describe, loadDescribe } from "../state/describe";
import { findExercises, resetWorkoutDescribe, workoutDescribe } from "../state/workoutDescribe";
import { closeSheet, dismissToast, openFood, toast, toastError, ui } from "../ui";
import { timelineInput } from "../lib/timelineInput";
import type { GhostHeld } from "../lib/timelineGhosts";
import { clearRowActs } from "../state/workoutTools";
import { nextSet } from "../lib/timeline";
import { followSet, orderOf, type DockHold } from "../lib/dockFollow";
import { revealBy, SET_DOCK } from "../lib/setDock";
import { dockTo, flushDock, hideDock, setDock } from "../state/setDock";

// The workout being logged (docs/training.md, phase 2), and its summary once finished. Closing the sheet
// keeps the workout going; Train shows it to resume. The workout itself is one timeline (WorkoutTimeline):
// every exercise and set on a rail, a set's numbers picked on the dock at the bottom (SetDock). A past workout (opened from the history,
// or logged afterwards) is edited in the same sheet, with Save and Delete instead of End and no rest.
const open = computed(() => ui.sheet === "workout");
const active = computed(() => workout.active);
const past = computed(() => workout.past);
/** What the set tables edit: the past workout when one is open, else the live one. */
const current = computed(() => past.value?.draft ?? active.value);
const pastError = ref("");
const today = computed(() => todayInZone(deviceTimeZone(), new Date(now.value)));
type View = "log" | "add" | "swap" | "describe";
const view = ref<View>("log");
/** On a live workout with an exercise, the picker opens over it for that place instead (README *Picker*). */
/** Where an exercise picked goes: before `before` (null: last), in `part`; with `join`, it joins the run above. */
type Place = { before: string | null; part: WorkoutPart | null; join?: boolean };
type Picking = { at: Place | null; start?: PickerStart };
const picking = ref<Picking | null>(null);
/**
 * The screens ← goes back through, latest last, with what was open over each (lib/screenTrail.ts): Describe opened
 * from Add exercise goes back to Add exercise, and opened from the picker, back to the picker as it was left.
 */
const trail = reactive(new ScreenTrail<View>());
const pickerRef = ref<InstanceType<typeof WorkoutPicker> | null>(null);
trail.keep<Picking>("picker", {
  save: () => (showPicker.value && picking.value ? { at: picking.value.at, start: pickerRef.value?.kept() ?? picking.value.start } : null),
  restore: (saved) => { picking.value = saved; },
});
/** Opens a screen; ← comes back to this one, and to what was open over it. */
function go(next: View) {
  if (next === view.value) return;
  trail.leave(view.value);
  view.value = next;
}
/** One screen back, or out of the sheet from the screen it opened on (Describe opened from Train goes back to Train). */
function back() {
  if (ghosts.value) {
    ghosts.value = null;
    return;
  }
  const previous = trail.back();
  if (previous) view.value = previous;
  else closeSheet();
}
/** Done on a screen (an exercise picked, exercises found, a swap): back on the workout, with nothing behind it. */
function home() {
  trail.clear();
  view.value = "log";
}
const BACK_TO: Record<View, string> = { log: "Back to the workout", add: "Back to Add exercise", describe: "Back to Describe a workout", swap: "Back to the swap" };
const backLabel = computed(() => (trail.last ? BACK_TO[trail.last.screen] : "Back"));
const timeline = ref<InstanceType<typeof WorkoutTimeline> | null>(null);
/** Taps change the timeline, not drags (lib/timelineInput): what's held while its ghosts are up. */
const taps = timelineInput() === "tap";
const ghosts = ref<{ held: GhostHeld; rowMid: number | null } | null>(null);
const sheet = ref<InstanceType<typeof BottomSheet> | null>(null);
// ---- Back on the timeline where it was left (README *Logging a workout*) ----
/** How far the timeline was scrolled when another screen opened over it, and the runs opened or folded by hand. */
let place: { y: number; folds: [string, boolean][] } | null = null;
let holding: Holding | null = null;
/** Set by a screen that changed the workout (an exercise added or swapped in): its runs fold as usual, only the scroll comes back. */
let changed = false;
watch(view, (next, previous) => {
  const body = sheet.value?.body;
  if (previous === "log" && next !== "log" && body) place = { y: body.scrollTop, folds: timeline.value?.folds() ?? [] };
}, { flush: "pre" });
watch(view, (next) => {
  if (next !== "log") return;
  const body = sheet.value?.body;
  const fresh = changed;
  changed = false;
  if (!place || !body) return;
  if (!fresh) timeline.value?.setFolds(place.folds);
  holding?.stop();
  holding = holdScroll(body, place.y);
  place = null;
}, { flush: "post" });
/** A touch or a wheel on the sheet is the person scrolling: the place stops being put back. */
function letGo() {
  holding?.stop();
  holding = null;
}
/** The place settled, then `run` (opening the exercise just added or swapped in, which scrolls it into view). */
async function afterPlace(run: () => void) {
  await nextTick();
  await holding?.done;
  run();
}
/** The exercise being swapped, on the swap screen. */
const swapping = ref<{ key: string; exerciseId: string } | null>(null);
/** End's check, in the footer where End was tapped: sets not ticked off, or nothing ticked off at all. */
const confirming = ref<null | "undone" | "empty">(null);
/** The time card, opened from the header's time chip. */
const timesOpen = ref(false);
const waiting = ref(false);

const now = ref(Date.now());
/** The clock the workout is drawn by: paused, it holds at the pause (the rest, the time, the timeline). */
const shownNow = computed(() => (active.value?.pausedAt && !past.value ? Date.parse(active.value.pausedAt) : now.value));
let timer: number | undefined;
// The clock the timeline draws by. A rest's end sounds from state/restTimer.ts, open or closed.
function tick() {
  now.value = Date.now();
}
watch(open, (shown) => {
  window.clearInterval(timer);
  timer = undefined;
  if (!shown) {
    // A quick workout closed before anything was added was never really started: it goes, quietly.
    const idle = workout.active;
    if (idle && !idle.exercises.length && !idle.plan && !workout.past) discardWorkout();
    forgetQuickTimes();
    confirming.value = null;
    timesOpen.value = false;
    pastError.value = "";
    closePast();
    resetWorkoutDescribe();
    trail.clear();
    picking.value = null;
    ghosts.value = null;
    place = null;
    letGo();
    return;
  }
  void loadExercises();
  void loadDescribe();
  tick();
  timer = window.setInterval(tick, 1000);
  // A workout opens on its timeline, live or past, an empty one too (Quick start, Log past: README *Logging a
  // workout*), with Copy a day under it. With none, it opens on Add exercise.
  view.value = current.value ? "log" : "add";
  trail.clear();
  // Train's start card can open it on Describe a workout (once; the next open is the usual one).
  if (ui.workoutView === "describe" && !past.value) {
    workoutDescribe.error = "";
    view.value = "describe";
  }
  ui.workoutView = null;
  // Back on the workout: the set to do in view, or the dock's set in the middle.
  window.setTimeout(() => (dockShown.value ? centreDock() : revealNow()), 300);
}, { immediate: true });
onBeforeUnmount(() => window.clearInterval(timer));

/** Where the Exercise tool was dropped (WorkoutTools): the exercise picked next goes there. */
const insertAt = ref<Place | null>(null);
/** An exercise just added goes to its place, and joins the run above it when asked (README *Ghosts*). */
function put(key: string, at: Place) {
  placeExercise(key, at.before, at.part);
  if (!at.join) return;
  toggleSuperset(key);
  const run = exerciseGroups(current.value?.exercises ?? []).find((each) => each.some((exercise) => exercise.key === key));
  if (run && run.length > 1) toast(`${run.length > 2 ? "Circuit" : "Superset"}: ${run.map((exercise) => exerciseItem(exercise.exerciseId)?.name ?? exercise.exerciseId).join(" + ")}`);
}
const canPick = computed(() => !!active.value && !past.value && view.value === "log");
function addAt(before: string | null, part: WorkoutPart | null, join = false) {
  const at: Place = join ? { before, part, join } : { before, part };
  if (canPick.value) {
    picking.value = { at };
    return;
  }
  insertAt.value = at;
  go("add");
}
function addEnd(filter?: Partial<PickerFilter>) {
  if (canPick.value) {
    picking.value = { at: null, start: filter ? { filter } : undefined };
    return;
  }
  insertAt.value = null;
  go("add");
}
/** An exercise held in the picker, on its way to the timeline: the tools carry it (README *Picker*). */
const tools = ref<InstanceType<typeof WorkoutTools> | null>(null);
const carrying = ref(false);
function carry(exerciseId: string, x: number, y: number, touch: boolean) {
  if (!tools.value) return;
  carrying.value = true;
  tools.value.carry(exerciseId, x, y, touch);
}
/** Let go (from the picker or the tray): on a place, it's added there; anywhere else it's back where it came from. */
function carried(drop: { exerciseId: string; before: string | null; part: WorkoutPart | null } | null) {
  if (drop) void addHere(drop.exerciseId, { before: drop.before, part: drop.part });
  else carrying.value = false;
}
watch(picking, (next) => { if (!next) carrying.value = false; });
const showPicker = computed(() => !!picking.value && canPick.value && !showSummary.value && !confirming.value);
/** A tap in the picker: the exercise goes where it was opened for (or at the end), and opens on the timeline. */
function pickHere(exerciseId: string) {
  void addHere(exerciseId, picking.value?.at ?? null);
}
async function addHere(exerciseId: string, at: Place | null) {
  picking.value = null;
  carrying.value = false;
  timesOpen.value = false;
  const key = await addExercise(exerciseId);
  if (key && at) put(key, at);
  if (!key) return;
  await nextTick();
  // As after Add exercise: the one added opens, the others fold as usual.
  timeline.value?.setFolds([]);
  void timeline.value?.openRun(key);
}
// Where the Exercise tool was dropped is kept through Describe and back, and dropped once back on the workout. The
// picker closes as another screen opens; the trail has kept it, and ← opens it again.
watch(view, (next) => {
  if (next === "log") insertAt.value = null;
  else picking.value = null;
});
/** The tools show on the live workout's timeline once it has an exercise; a free workout's tray shows from the start. */
const showTools = computed(() => !!active.value && !past.value && view.value === "log" && !showSummary.value && !confirming.value
  && (active.value.exercises.length > 0 || trayOn.value));
/** A free workout (a Quick start) has the tray: the tools, then suggested exercises; even empty, it isn't blank. A plan's has the tools alone. */
const trayOn = computed(() => !!active.value && !active.value.plan);

/** An exercise added opens on the timeline, in view. */
async function pick(exerciseId: string) {
  const at = insertAt.value;
  const key = await addExercise(exerciseId);
  if (key && at) put(key, at);
  timesOpen.value = false;
  changed = !!key;
  home();
  if (key) await afterPlace(() => void timeline.value?.openRun(key));
}

const canFind = computed(() => !workoutDescribe.finding && !connection.offline && describe.left > 0 && canDescribe(workoutDescribe.text));
const describeLeft = computed(() => (describe.left <= describeLeftShownAt ? leftLine({ limit: describe.limit, left: describe.left, nextAt: describe.nextAt }, deviceTimeZone()) : ""));

function startDescribe() {
  // The box takes focus as Describe opens; in the tap, so iOS raises the keyboard.
  primeKeyboard();
  workoutDescribe.error = "";
  go("describe");
}

// Enter finds, as on Describe a meal. Shift+Enter is a new line.
function onDescribeKey(event: KeyboardEvent) {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  void findNow();
}

async function findNow() {
  if (!canFind.value) return;
  // Back on the workout, the first exercise with sets to do opens.
  if (!(await findExercises())) return;
  home();
}

function startSwap(exercise: { key: string; exerciseId: string }) {
  swapping.value = { key: exercise.key, exerciseId: exercise.exerciseId };
  go("swap");
}

async function swapTo(exerciseId: string) {
  const from = swapping.value;
  if (!from) return;
  const key = await swapExercise(from.key, exerciseId);
  swapping.value = null;
  changed = !!key;
  home();
  if (!key) return;
  const name = (id: string) => exerciseItem(id)?.name ?? "Exercise";
  toast(`Swapped ${name(from.exerciseId)} for ${name(exerciseId)}`);
  await afterPlace(() => void timeline.value?.openRun(key));
}

/** End now, or at the end set on the time card. Sets not ticked off are left out, after asking. */
async function finish(anyway = false) {
  const current = active.value;
  if (!current || workout.saving) return;
  flushDock();
  if (!current.exercises.some((exercise) => exercise.sets.some((set) => set.doneAt))) {
    confirming.value = "empty";
    return;
  }
  if (undoneSets(current) && !anyway) {
    confirming.value = "undone";
    return;
  }
  confirming.value = null;
  const outcome = await finishWorkout();
  if (outcome === "failed") toastError("Couldn't save the workout. Try again.");
  waiting.value = outcome === "waiting";
}

function discard() {
  const dropped = discardWorkout();
  confirming.value = null;
  closeSheet();
  if (!dropped) return;
  toast("Workout discarded", { label: "Undo", run: () => { if (!restoreWorkout(dropped)) toastError("Another workout has started since."); } });
}

/** The live footer's main button: "End now · 18:47", or "End at 19:10" once an end is set. */
const endLabel = computed(() => (active.value?.endedAt ? `End at ${clockTime(active.value.endedAt)}` : "End now"));
const endWhen = computed(() => (active.value?.endedAt ? "" : clockTime(now.value)));

// ---- Ghosts (README *Logging a workout* → *Ghosts*): taps change the timeline, not drags (lib/timelineInput) ----
function openGhosts(held: GhostHeld, rowMid: number | null) {
  if (!current.value || workout.saving) return;
  clearRowActs();
  // An empty workout has one place for an exercise, so there's nothing to pick: a tray pick goes straight in, and
  // the Exercise tool opens the picker.
  if (held.kind === "tool" && held.tool === "exercise" && !current.value.exercises.length) {
    if (held.pick) void addHere(held.pick, null);
    else addAt(null, null);
    return;
  }
  ghosts.value = { held, rowMid };
}
async function ghostsDone(result: GhostsDone) {
  const from = ghosts.value;
  ghosts.value = null;
  timeline.value?.setFolds(result.folds);
  await nextTick();
  await nextTick();
  const list = timeline.value?.list as HTMLElement | null | undefined;
  const body = sheet.value?.body;
  // The row it changed stays where it was pressed (a tool's: a little way down from the top).
  const row = result.focus ? list?.querySelector<HTMLElement>(`[data-row="${CSS.escape(result.focus)}"]`) : null;
  if (row && body) {
    const box = row.getBoundingClientRect();
    body.scrollTop += box.top + Math.min(box.height, 52) / 2 - (from?.rowMid ?? result.listTop + 160);
  }
  const action = result.action;
  const exercise = (key: string) => current.value?.exercises.find((each) => each.key === key) ?? null;
  if (!action) return;
  if (action.do === "numbers") {
    const found = exercise(action.key);
    if (found) timeline.value?.openNumbers(found, action.index);
  } else if (action.do === "rest") {
    const found = exercise(action.key);
    const at = timeline.value?.exerciseRow(action.key);
    if (found && at) timeline.value?.editRest(found, at);
  } else if (action.do === "swap") {
    const found = exercise(action.key);
    if (found) startSwap(found);
  } else if (action.do === "add-exercise") {
    if (action.pick) void addHere(action.pick, { before: action.before, part: action.part, join: action.join });
    else addAt(action.before, action.part, action.join);
  }
}

// ---- Pause (README *Logging a workout* → *Pause*): between Discard and End once it has started ----
const paused = computed(() => !!active.value?.pausedAt && !past.value);
const pausedLabel = computed(() => (active.value?.pausedAt ? clock(Math.max(0, (now.value - Date.parse(active.value.pausedAt)) / 1000)) : ""));
function togglePause() {
  if (!active.value) return;
  if (active.value.pausedAt) {
    const took = resumeWorkout();
    toast(`Paused ${clock(took)} · left out of the workout's time`);
    return;
  }
  pauseWorkout();
  navigator.vibrate?.(10);
}
/** Paused, a tick waits: it says so instead. */
function pausedTick(event: MouseEvent) {
  if (!paused.value) return;
  if (!(event.target as Element | null)?.closest?.("[data-log-set], [data-dock-log], [data-round-done], [data-block-start]")) return;
  event.preventDefault();
  event.stopPropagation();
  dismissToast();
  toast("Paused · resume to tick it off");
}
/** No workout yet (Describe a workout opened from Train): Add exercise and Describe are its pages, closed with × instead of going back. */
const fresh = computed(() => !past.value && !active.value);
/** The times chip's: the workout's own, or those waiting for the first exercise. */
const times = computed(() => active.value ?? quickTimes);

function closeDone() {
  closeSummary();
  closeSheet();
}

/** Workout done: the workout just finished, or a saved one opened from the history on its summary (components/WorkoutDone.vue). */
const showSummary = computed(() => workout.summary != null && !active.value && !past.value);
const reviewing = computed(() => !!past.value?.review);
const doneDraft = computed(() => (showSummary.value ? workout.summary : reviewing.value ? past.value!.draft : null));
const doneName = computed(() => doneDraft.value?.name ?? "Workout");
// History's workout: its timeline under the summary scrolls in its own box, at most about half the screen.
const timelineCap = Math.round(Math.min(480, (typeof window === "undefined" ? 800 : window.innerHeight) * 0.55));
/** Edit: the saved workout's editor. Just finished, it opens as from the history, once it's been sent. */
async function editNow() {
  if (reviewing.value && past.value) {
    past.value.review = false;
    return;
  }
  if (!(await editDone())) toastError(waiting.value ? "The workout isn't sent yet. Edit it once you're back online." : "Couldn't open the workout. Try again.");
}
/**
 * Repeat, on a workout opened from the history: starts it again now, its exercises and sets' kinds copied empty
 * (state/workout.ts `repeatWorkout`), and opens it on the timeline. With a workout already going, that one opens.
 */
const repeating = ref(false);
async function repeatPast() {
  const draft = past.value?.draft;
  if (!draft || repeating.value) return;
  if (!active.value) {
    repeating.value = true;
    try {
      await repeatWorkout({ name: draft.name, exercises: draft.exercises });
    } finally {
      repeating.value = false;
    }
  } else toast("A workout is going. Finish or discard it first.");
  closePast();
  home();
}
/** Log food, from Workout done: the food sheet for the day, and the summary is done with. */
function logFood() {
  const day = workout.summary?.date ?? today.value;
  closeSummary();
  openFood("search", day);
}
const pastTitle = computed(() => (past.value?.isNew ? "Log a workout" : "Edit workout"));
const swapTitle = computed(() => `Swap ${swapping.value ? exerciseItem(swapping.value.exerciseId)?.name ?? "exercise" : "exercise"}`);
const label = computed(() => (showSummary.value ? "Workout done" : reviewing.value ? doneName.value : view.value === "add" ? "Add exercise" : view.value === "describe" ? "Describe a workout" : view.value === "swap" ? swapTitle.value : past.value ? pastTitle.value : active.value?.name ?? "Workout"));

/** A workout logged afterwards: what it is, and what Save keeps. */
const pastSays = computed(() => (past.value ? pastLines(past.value.draft) : null));
/** "Done this one already?": a quick workout not started yet becomes one logged afterwards, with what's in it. */
const canLogAsPast = computed(() => !!active.value && !active.value.startedAt && !active.value.plan && !past.value);
function logAsPast() {
  hideDock();
  timesOpen.value = false;
  if (logActiveAsPast()) view.value = "log";
}

async function savePastNow() {
  const error = await savePast();
  pastError.value = error ?? "";
  if (error) return;
  closeSheet();
  toast("Workout saved");
}

async function deletePastNow() {
  const wasNew = past.value?.isNew;
  const result = await deletePast();
  if (typeof result === "string") {
    pastError.value = result;
    return;
  }
  closeSheet();
  if (wasNew) return;
  toast(`Workout on ${shortDay(result.date)} deleted`, {
    label: "Undo",
    run: () => void restorePast(result).then((ok) => { if (!ok) toastError("Couldn't bring the workout back."); }),
  });
}
// The clock starts with the first set ticked off: said once, as it does.
watch(() => [active.value?.id, active.value?.startedAt] as const, ([id, started], [idBefore, startedBefore]) => {
  if (id && id === idBefore && started && !startedBefore) toast(`Started ${clockTime(started)}, with your first set`);
});
// ---- The set dock (README, *Logging a workout*) ----
/** The set the dock is on, while the workout's timeline shows (live, or logged afterwards). */
const dockSet = computed(() => {
  const open = current.value;
  if (!open || !setDock.key || reviewing.value) return null;
  const exercise = open.exercises.find((each) => each.key === setDock.key);
  return exercise && exercise.sets[setDock.index] ? { exercise, index: setDock.index } : null;
});
/** The dock is up: the tools, Discard and End wait under it, until ⌄ (or a tap on its set) hides it. */
const dockShown = computed(() => !!dockSet.value && view.value === "log" && !showSummary.value && !confirming.value && !showPicker.value);
const nowSet = computed(() => (current.value ? nextSet(current.value.exercises) : null));
const nowKey = computed(() => (nowSet.value ? `${nowSet.value.key}:${nowSet.value.index}` : ""));
const dockIsNow = computed(() => !!dockSet.value && nowKey.value === `${dockSet.value.exercise.key}:${dockSet.value.index}`);
const dockRef = ref<InstanceType<typeof SetDock> | null>(null);
// A new workout starts with the dock hidden; one ended or discarded takes it away.
watch(() => current.value?.id ?? null, (id, before) => { if (id !== before) hideDock(); });
// It stays on its set as the workout changes, and goes on with the workout once that is logged (lib/dockFollow.ts).
const setOrder = computed(() => (current.value && !reviewing.value ? orderOf(current.value.exercises) : null));
let docked: DockHold | null = null;
watch([() => setDock.key, () => setDock.index, nowKey, setOrder] as const, ([key, index, , order]) => {
  if (!key || !order) {
    docked = null;
    return;
  }
  docked = followSet(docked, { key, index }, current.value!.exercises);
  if (docked) dockTo(docked.key, docked.index);
  else hideDock();
});
/** To the set to do, or hidden when there is none. */
function toNow() {
  if (nowSet.value) dockTo(nowSet.value.key, nowSet.value.index);
  else hideDock();
}
/**
 * A set logged from the dock. The set to do: the dock goes on with the workout, above. Any other (an
 * exercise done out of order): on to that exercise's next set not done yet, else to the set to do, else it hides.
 */
function dockLogged(wasNow: boolean) {
  const at = dockSet.value;
  if (wasNow || !at) return;
  const later = at.exercise.sets.findIndex((each, index) => index > at.index && !each.doneAt);
  if (later >= 0) dockTo(at.exercise.key, later);
  else toNow();
}
// Wherever it goes, the dock's set comes to the middle of the timeline's room.
watch(() => (dockShown.value ? `${setDock.key}:${setDock.index}` : ""), (at) => {
  if (at) window.setTimeout(centreDock, 80);
});

// ---- What moves comes into view ----
/** The room the timeline has: the sheet's body, above the tools when they float over it. */
function room(): { body: HTMLElement; top: number; bottom: number } | null {
  const body = sheet.value?.body;
  if (!body) return null;
  const box = body.getBoundingClientRect();
  const tools = body.parentElement?.querySelector<HTMLElement>(".toolfoot > .tools");
  const top = box.top;
  const bottom = tools && tools.offsetParent ? Math.min(box.bottom, tools.getBoundingClientRect().top - 8) : box.bottom;
  return { body, top, bottom };
}
/** A row `at` of the way down the room (0.5 the middle); unless `always`, only when it isn't well in view. */
function placeRow(row: HTMLElement | null | undefined, at: number, always = false) {
  const where = room();
  if (!row || !where) return;
  const box = row.getBoundingClientRect();
  const by = revealBy({ top: box.top, height: box.height }, where, at, always);
  if (!by) return;
  where.body.scrollTo({ top: where.body.scrollTop + by, behavior: "smooth" });
}
const setRowEl = (key: string, index: number) => sheet.value?.body?.querySelector<HTMLElement>(`[data-row="set:${CSS.escape(key)}:${index}"]`);
function centreDock() {
  if (dockSet.value) placeRow(setRowEl(dockSet.value.exercise.key, dockSet.value.index), SET_DOCK.centreAt, true);
}
function revealNow() {
  if (nowSet.value) placeRow(setRowEl(nowSet.value.key, nowSet.value.index), SET_DOCK.centreAt);
}
/**
 * For the timeline: an exercise added, or the set to do as it moves on. With the dock up the dock centres its own;
 * without it, the nearest scroll as before, so a reorder (which moves the set to do) doesn't slide the timeline away.
 */
function placeFor(row: HTMLElement, why: "now" | "exercise") {
  if (why === "exercise") placeRow(row, SET_DOCK.exerciseAt);
  else if (!dockShown.value) row.scrollIntoView?.({ block: "nearest" });
}
// A set added (the Set tool, a hold's Copy, Add set) comes into view.
const setCounts = computed(() => active.value?.exercises.map((each) => `${each.key}:${each.sets.length}`) ?? []);
watch(setCounts, (next, before) => {
  if (!active.value || past.value || !before) return;
  const was = new Map(before.map((each) => [each.slice(0, each.lastIndexOf(":")), Number(each.slice(each.lastIndexOf(":") + 1))]));
  const grown = active.value.exercises.find((each) => (was.get(each.key) ?? each.sets.length) < each.sets.length);
  if (!grown) return;
  const index = grown.sets.length - 1;
  void nextTick(() => window.setTimeout(() => placeRow(setRowEl(grown.key, index), SET_DOCK.centreAt), 120));
});

// Last, as it reads what's set up above. Never left hidden: should the tools go (the workout ended, a confirm came up) the carry ends with them.
watch(() => showTools.value, (on) => { if (!on) carrying.value = false; });
</script>

<template>
  <BottomSheet
    ref="sheet" :open="open" :label="label" full class="wsheet" :class="{ tooled: showTools && !dockShown, docked: dockShown, paused }"
    :style="{ '--dock-room': SET_DOCK.spacer }" :back="back"
    @close="closeSheet" @pointerdown.capture="letGo" @wheel.capture.passive="letGo" @click.capture="pausedTick"
  >
    <template #header>
      <div v-if="doneDraft" class="row hdr">
        <span class="col grow g2">
          <h2 class="t-head m0">{{ showSummary ? "Workout done" : doneName }}</h2>
          <span class="t-capn c2" data-done-sub>{{ showSummary ? `${doneName} · ${shortDay(doneDraft.date)}` : shortDay(doneDraft.date) }}</span>
        </span>
        <button type="button" class="cbtn" aria-label="Close" @click="showSummary ? closeDone() : closeSheet()"><Icon name="x" :size="18" /></button>
      </div>
      <div v-else-if="view === 'add'" class="row hdr">
        <button v-if="trail.steps.length" type="button" class="cbtn" :aria-label="backLabel" @click="back"><Icon name="left" :size="18" /></button>
        <h2 class="t-head m0 grow">Add exercise</h2>
        <button
          v-if="fresh" type="button" class="btn sm secondary t-label tnum" :aria-expanded="timesOpen" aria-label="Times: starts now"
          data-workout-times-chip @click="timesOpen = !timesOpen"
        ><Icon name="clock" :size="14" /> {{ times.timesSet ? timesLabel(times) : "Now" }}</button>
        <button v-if="describe.available" type="button" class="btn sm secondary t-label" data-describe-workout @click="startDescribe"><Icon name="sparkle" :size="14" /> Describe</button>
        <button v-if="!trail.steps.length" type="button" class="cbtn" aria-label="Close" @click="closeSheet"><Icon name="x" :size="18" /></button>
      </div>
      <div v-else-if="view === 'describe'" class="row hdr">
        <!-- ← goes back where Describe was opened from: Add exercise, the workout, or (opened from Train) out of the sheet. -->
        <button type="button" class="cbtn" :aria-label="backLabel" @click="back"><Icon name="left" :size="18" /></button>
        <h2 class="t-head m0 grow">Describe a workout</h2>
      </div>
      <div v-else-if="view === 'swap'" class="row hdr">
        <button type="button" class="cbtn" :aria-label="backLabel" @click="back"><Icon name="left" :size="18" /></button>
        <h2 class="t-head m0 grow">{{ swapTitle }}</h2>
      </div>
      <div v-else-if="past" class="row hdr">
        <span class="col grow g2">
          <h2 class="t-head m0">{{ past.isNew && past.draft.name ? past.draft.name : pastTitle }}</h2>
          <span class="row g4 t-capn c2" data-past-status><Icon name="cal" :size="12" /> {{ pastSays?.status }}</span>
        </span>
        <button type="button" class="cbtn" aria-label="Close" @click="closeSheet"><Icon name="x" :size="18" /></button>
      </div>
      <div v-else-if="active" class="row hdr">
        <span class="col grow g2">
          <h2 class="t-head m0">{{ active.name ?? "Workout" }}</h2>
          <span class="t-capn c2" :class="{ held: paused }" data-workout-status>{{ workoutStatus(active, shownNow) }}</span>
        </span>
        <button
          type="button" class="btn sm secondary t-label tnum tchip" :aria-expanded="timesOpen" :aria-label="active.startedAt ? `Times: ${timesLabel(active)}` : 'Times: not started. Set a start'"
          data-workout-times-chip @click="timesOpen = !timesOpen"
        ><Icon name="clock" :size="14" /> {{ active.startedAt ? timesLabel(active) : "Set start" }}</button>
        <button type="button" class="cbtn" aria-label="Hide the workout" @click="closeSheet"><Icon name="down" :size="18" /></button>
      </div>
    </template>

    <WorkoutDone v-if="doneDraft" :key="doneDraft.id" :draft="doneDraft" :live="showSummary" :waiting="showSummary && waiting" @log-food="logFood">
      <!-- From History, the workout as it went, only to look at; Edit changes it. -->
      <section v-if="reviewing && past && past.draft.exercises.length" class="col" aria-labelledby="done-timeline" data-done-timeline>
        <h3 id="done-timeline" class="t-label c2 m0 sect">Timeline</h3>
        <CappedList :max-height="timelineCap" class="tlbox" data-done-timeline-box>
          <WorkoutTimeline
            :exercises="past.draft.exercises" :live="false" still :now="now" :started-at="past.draft.startedAt" :ended-at="past.draft.endedAt" :day="past.draft.date"
          />
        </CappedList>
      </section>
    </WorkoutDone>

    <div v-else-if="view === 'add'" class="col addv">
      <WorkoutTimes v-if="fresh && timesOpen" :now="now" />
      <!-- No keyboard on the way in: the list is there to tap, and search waits for a tap. -->
      <ExerciseBrowser title="Exercises" title-id="workout-add-title" action="add" recent :focus-search="false" @pick="pick" />
    </div>
    <WorkoutDescribe v-else-if="view === 'describe'" />
    <SwapList v-else-if="view === 'swap' && swapping" :key="swapping.key" :exercise-id="swapping.exerciseId" @pick="swapTo" />

    <div v-else-if="past" class="col body" data-past-workout>
      <PastTimes />
      <p v-if="pastError" class="t-label m0" role="alert">{{ pastError }}</p>
      <div v-if="workoutDescribe.unmatched" class="well row unmatched" role="status" data-describe-unmatched>
        <span class="t-label grow">{{ workoutDescribe.unmatched }}</span>
        <button type="button" class="cbtn" aria-label="Dismiss" @click="workoutDescribe.unmatched = ''"><Icon name="x" :size="16" /></button>
      </div>
      <WorkoutTimeline
        ref="timeline" :exercises="past.draft.exercises" :live="false" :now="now" :started-at="past.draft.startedAt" :ended-at="past.draft.endedAt" :day="past.draft.date"
        :tap="taps" @add="go('add')" @swap="startSwap" @ghosts="openGhosts"
      />
      <CopyDay v-if="past.isNew && !past.draft.exercises.length" @menu="(at, sections) => timeline?.openMenu(at, 'Copy a day', sections)" />
    </div>

    <div v-else-if="active" class="col body">
      <WorkoutTimes v-if="timesOpen" :now="now" />
      <div v-if="workoutDescribe.unmatched" class="well row unmatched" role="status" data-describe-unmatched>
        <span class="t-label grow">{{ workoutDescribe.unmatched }}</span>
        <button type="button" class="cbtn" aria-label="Dismiss" @click="workoutDescribe.unmatched = ''"><Icon name="x" :size="16" /></button>
      </div>
      <WorkoutTimeline
        ref="timeline" :exercises="active.exercises" :live="true" :now="shownNow" :started-at="active.startedAt" :acts="showTools && !showPicker" :place="placeFor"
        :tap="taps" @add="addEnd" @swap="startSwap" @ghosts="openGhosts"
      />
      <!-- Empty: the days it can be copied from, in the room the timeline leaves (README, *Copy a day*) -->
      <CopyDay v-if="!active.exercises.length" @menu="(at, sections) => timeline?.openMenu(at, 'Copy a day', sections)" />
      <!-- Not started: the other kind of workout is a tap away, keeping what's in it -->
      <button v-if="canLogAsPast" type="button" class="row aspast" data-log-as-past @click="logAsPast">
        <Icon name="cal" :size="16" class="c2" />
        <span class="t-label grow">Done this one already? <b>Log it with its day</b></span>
        <Icon name="right" :size="14" class="c3" />
      </button>
    </div>

    <template v-if="doneDraft" #footer>
      <div class="row donefoot">
        <button type="button" class="btn secondary t-bodys" data-done-edit @click="editNow"><Icon name="edit" :size="16" /> Edit</button>
        <button v-if="showSummary" type="button" class="btn primary t-bodys grow" data-done-close @click="closeDone">Done</button>
        <button v-else type="button" class="btn primary t-bodys grow" :disabled="repeating" data-done-repeat @click="repeatPast"><Icon name="refresh" :size="16" /> Repeat</button>
      </div>
    </template>
    <template v-else-if="view === 'describe'" #footer>
      <div class="col dfoot">
        <!-- By the thumb, over Find exercises, and growing upward as you write (like Describe a meal). -->
        <GrowBox
          v-model="workoutDescribe.text"
          focus
          :placeholder="describeWorkoutPlaceholder"
          label="What you did"
          :maxlength="DESCRIBE_WORKOUT_MAX"
          :disabled="workoutDescribe.finding"
          enterkeyhint="go"
          @keydown="onDescribeKey"
        />
        <button type="button" class="btn primary block t-bodys" :disabled="!canFind" @click="findNow">
          <Icon name="sparkle" :size="18" /><span>{{ workoutDescribe.finding ? "Finding…" : "Find exercises" }}</span>
        </button>
        <p v-if="describeLeft" class="t-capn c3 dleft" role="status">{{ describeLeft }}</p>
      </div>
    </template>
    <template v-else-if="past && view === 'log'" #footer>
      <div class="toolfoot">
        <SetDock
          v-if="dockShown && dockSet" ref="dockRef" :exercise="dockSet.exercise" :index="dockSet.index" :now="dockIsNow"
          @hide="hideDock" @centre="centreDock" @logged="dockLogged" @done="toNow"
        />
        <div v-show="!dockShown" class="col pastfoot">
          <span class="t-capn c2 footline" data-past-foot>{{ pastSays?.foot }}</span>
          <div class="row pastacts" data-ghost-bar>
            <button v-if="!past.isNew" type="button" class="btn secondary t-bodys" :disabled="workout.saving" @click="deletePastNow"><Icon name="trash" :size="16" /> Delete</button>
            <button v-else type="button" class="btn secondary t-bodys" aria-label="Discard" data-past-discard @click="closeSheet"><Icon name="trash" :size="16" /></button>
            <button type="button" class="btn primary t-bodys grow" :disabled="workout.saving" data-past-save @click="savePastNow">
              <Icon name="check" :size="16" :sw="3" /> <span class="tnum">{{ pastSays?.save }}</span>
            </button>
          </div>
        </div>
      </div>
    </template>
    <template v-else-if="active && view === 'log'" #footer>
      <!-- End's check takes End's place, so the answer is under the finger that asked. -->
      <div v-if="confirming" class="col confirm" role="alertdialog" aria-labelledby="wc-h" aria-describedby="wc-d" data-end-confirm>
        <template v-if="confirming === 'undone'">
          <h3 id="wc-h" class="t-bodys m0">End the workout?</h3>
          <p id="wc-d" class="t-label c2 m0">{{ undoneSets(active) }} {{ undoneSets(active) === 1 ? "set isn't" : "sets aren't" }} ticked off. They're left out.</p>
          <div class="row endacts">
            <button type="button" class="btn secondary t-bodys" @click="confirming = null">Keep going</button>
            <button type="button" class="btn primary t-bodys fill" :disabled="workout.saving" @click="finish(true)">End workout</button>
          </div>
        </template>
        <template v-else>
          <h3 id="wc-h" class="t-bodys m0">Nothing ticked off yet</h3>
          <p id="wc-d" class="t-label c2 m0">Tick off a set to save the workout, or discard it.</p>
          <div class="row endacts">
            <button type="button" class="btn secondary t-bodys" @click="discard"><Icon name="trash" :size="16" /> Discard</button>
            <button type="button" class="btn primary t-bodys fill" @click="confirming = null">Keep going</button>
          </div>
        </template>
      </div>
      <div v-else class="toolfoot">
        <SetDock
          v-if="dockShown && dockSet" ref="dockRef" :exercise="dockSet.exercise" :index="dockSet.index" :now="dockIsNow"
          @hide="hideDock" @centre="centreDock" @logged="dockLogged" @done="toNow"
        />
        <WorkoutTools
          v-if="showTools" ref="tools" :hidden="dockShown" :timeline="(timeline as any)" :exercises="active.exercises" :workout-id="active.id" :tray="trayOn" :taps="taps"
          @exercise="addAt" @carried="carried" @add="(id) => addHere(id, null)" @find="(start) => addEnd(start)" @ghosts="(tool, pick) => openGhosts({ kind: 'tool', tool, pick }, null)"
        />
        <WorkoutPicker
          v-if="showPicker" ref="pickerRef" :exercises="active.exercises" :before="picking?.at?.before ?? null" :describe="describe.available" :carrying="carrying" :start="picking?.start"
          @pick="pickHere" @carry="carry" @close="picking = null" @describe="startDescribe"
        />
        <div v-show="!dockShown" class="row endacts" data-workout-end data-ghost-bar>
          <!-- Started, Discard is its icon, so Discard · Pause · End keep one line -->
          <button v-if="active.startedAt" type="button" class="btn secondary t-bodys" aria-label="Discard" data-workout-discard @click="discard"><Icon name="trash" :size="16" /></button>
          <button v-else type="button" class="btn secondary t-bodys" data-workout-discard @click="discard"><Icon name="trash" :size="16" /> Discard</button>
          <button
            v-if="active.startedAt" type="button" class="btn secondary t-bodys pause" :class="{ on: paused }" :aria-pressed="paused"
            :aria-label="paused ? `Resume, paused ${pausedLabel}` : 'Pause the workout'" data-workout-pause @click="togglePause"
          >
            <Icon :name="paused ? 'play' : 'pause'" :size="14" /><span class="tnum">{{ paused ? pausedLabel : "Pause" }}</span>
          </button>
          <button v-if="active.startedAt" type="button" class="btn primary t-bodys fill" :disabled="workout.saving" data-workout-end-now @click="finish()">
            <span class="tnum">{{ endWhen ? `${endLabel} · ${endWhen}` : endLabel }}</span>
          </button>
          <!-- Not started: nothing to end yet. Start starts the clock now; the first set ticked off does too -->
          <button v-else type="button" class="btn primary t-bodys fill" data-workout-start @click="startNow()">
            <Icon name="play" :size="14" /> Start
          </button>
        </div>
      </div>
    </template>
  </BottomSheet>
  <TimelineGhosts v-if="ghosts && current && open" :exercises="current.exercises" :held="ghosts.held" :row-mid="ghosts.rowMid" :ease-of="timeline?.easeChoice" @done="ghostsDone" @cancel="ghosts = null" />
</template>

<style scoped>
.m0 { margin: 0; }
/* The timeline under a saved workout's summary: its heading as the summary's own (WorkoutDone .sect). */
.sect { padding-bottom: var(--space-xs); }
/* At either end of the box a swipe stays in it, so the summary does not slide away under the finger. */
:deep(.capped .tlbox.caplist) { overscroll-behavior-y: contain; }
.g2 { gap: var(--space-2xs); min-width: 0; }
/* The large text sizes wrap every .row (main.css); the header keeps its buttons beside the title. */
.row.hdr { gap: var(--space-s); flex-wrap: nowrap; }
.body { gap: var(--space-s); padding-bottom: var(--space-l); }
.confirm { gap: var(--space-xs); }
/* The picker fills the room under the times (if they show), and its pages scroll on their own. */
.addv { gap: var(--space-m); flex: 1 1 auto; min-height: 0; }
/* Discard and End side by side; End takes the room that's left. At XL they stack. */
.row.endacts { gap: var(--space-s); flex-wrap: nowrap; }
.confirm .endacts { padding-top: var(--space-xs); }
.endacts .fill { flex: 1 1 0; min-width: 0; }
html.dt-xl .row.endacts { flex-wrap: wrap; }
html.dt-xl .endacts .btn { flex-basis: 100%; }
/* Started: Discard (its icon) · Pause · End. Pause is a fixed width, so nothing moves as its time counts. */
.endacts [data-workout-discard][aria-label] { flex: none; padding-inline: 0; width: var(--control-btn); justify-content: center; }
.endacts .pause { flex: none; width: var(--control-pause); gap: var(--space-xs); }
.endacts .pause.on { color: var(--color-action); outline: 1.5px solid var(--color-action); outline-offset: -1.5px; }
html.dt-xl .endacts .pause, html.dt-xl .endacts [data-workout-discard][aria-label] { flex: 1 1 0; width: auto; }
/* Paused: the ticks wait, dimmed, and the time holds in the action colour */
.wsheet.paused :deep([data-log-set]), .wsheet.paused :deep([data-dock-log]), .wsheet.paused :deep([data-round-done]), .wsheet.paused :deep([data-block-start]) { opacity: .35; }
[data-workout-status].held { color: var(--color-action); }
.tnum { font-variant-numeric: tabular-nums; }
.row.unmatched { gap: var(--space-s); flex-wrap: nowrap; align-items: center; }
.dfoot { gap: var(--space-m); }
.dleft { margin: calc(var(--space-s) - var(--space-m)) 0 0; text-align: center; }
.pastacts { gap: var(--space-s); flex-wrap: nowrap; }
.pastfoot { gap: var(--space-xs); }
/* Always a line over Save, so nothing moves as sets are ticked. */
.footline { text-align: center; min-height: 1.4em; }
.g4 { gap: 4px; align-items: center; }
.aspast { gap: var(--space-s); align-items: center; width: 100%; min-height: var(--control-hit); padding: 0 var(--space-m); border: 0; border-radius: var(--radius-m, 12px); background: var(--color-surface-2); color: inherit; text-align: left; }
.aspast b { font-weight: 600; }
.pastacts .btn.grow { flex: 1 1 0; }
.body .day.row { flex-wrap: nowrap; gap: var(--space-s); }
.day input { flex: none; background: none; border: 0; color: var(--text-primary); color-scheme: dark; min-height: var(--control-hit); text-align: right; }
/* Edit and Done (Repeat, from the history) side by side; the second takes the room that's left. */
.row.donefoot { width: 100%; gap: var(--space-s); flex-wrap: nowrap; }
.donefoot .grow { flex: 1 1 auto; }
html.dt-xl .row.donefoot { flex-wrap: wrap; }
html.dt-xl .donefoot .btn { flex-basis: 100%; }
/* The workout scrolls without a scrollbar beside the timeline. */
.wsheet :deep(.sheet-body) { scrollbar-width: none; }
/* The tools float over the bottom of the timeline: room under it so its + clears them. */
/* The tools (WorkoutTools measures them, --tools-h) and the gap down to the footer */
.wsheet.tooled :deep(.sheet-body) { padding-bottom: calc(var(--tools-h, 64px) + 40px); }
.toolfoot { position: relative; }
.wsheet.docked .toolfoot { display: flex; flex-direction: column; gap: var(--space-m); }
/* The dock up: the timeline needs no room for the tools under it, and has room under its last set so even it can sit
   in the middle. */
.wsheet.docked :deep(.sheet-body) { padding-bottom: var(--space-l); }
.wsheet.docked :deep(.sheet-body::after) { content: ""; flex: none; height: var(--dock-room); }
.wsheet :deep(.sheet-body::-webkit-scrollbar) { display: none; }
/* "Set start" and "18:05 – now" take the same room, so the header doesn't shift as the clock starts. */
.tchip { min-width: 116px; justify-content: center; }
</style>
