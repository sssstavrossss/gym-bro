<script setup lang="ts">
// The workout's tools (README, *Tools*; docs/training.md, decision 17): a floating strip of seven pieces over the
// footer, each dragged onto the timeline. Held (or pulled), a tool lifts: one that adds opens a dashed shadow row
// where it would land and the rows under it slide aside; one that changes a row lights the row it's over and shows
// the change on it. While it's up, the footer says what it does and is the place to put it back. A tap only says
// what it does. Where each tool fits and what a drop does is lib/workoutTools.ts.
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import Icon from "./Icon.vue";
import PageChips from "./PageChips.vue";
import SwipePanels from "./SwipePanels.vue";
import { photoUrl, type ExerciseItem } from "../lib/exercises";
import { holdLift } from "../lib/holdLift";
import type { TimelineRow } from "../lib/timeline";
import type { DraftExercise, WorkoutPart } from "../lib/workout";
import { inferDay, shortName, trayFilter, trayPages, type PickerFilter } from "../lib/exercisePicker";
import { carriedSpot, foldedHead, nearestSpot, opensFor, runRows, seeHint, spotsInside, SPRING_MS, TOOLS, toolMark, toolSpots, type HintSeen, type Tool, type ToolAction, type ToolContext, type ToolId, type ToolMark, type ToolSpot } from "../lib/workoutTools";
import { exercises as library } from "../state/exercises";
import { flushDock } from "../state/setDock";
import { doneExercises, exerciseItem, runRest, addWarmups, insertSet, loadHistory, setValue, undoTo, workoutHistory } from "../state/workout";
import { clearRowActs, clearToolView, rowActs, toolView } from "../state/workoutTools";
import { ringActs, ringSpots, type RowAct } from "../lib/rowActs";
import { toast } from "../ui";

interface TimelineHandle {
  rows: TimelineRow[];
  list: HTMLElement | null;
  openRun: (key: string) => Promise<void>;
  join: (exercise: DraftExercise) => Promise<void>;
  editRest: (exercise: DraftExercise, from: Element) => void;
  exerciseRow: (key: string) => HTMLElement | null;
  springOpen: (head: string) => void;
  springBack: (keep: string | null) => void;
  rowsOpen: (head: string) => TimelineRow[];
}
/** tray: a free workout (a Quick start): the tools are the first page of a tray of suggested exercises. */
/** `hidden`: the set dock is up in full, so the tools (and the tray) step out of its way. */
/** `taps`: tools are tapped, not dragged (lib/timelineInput): a tool or a tray pick opens the ghosts (`ghosts`). */
const props = defineProps<{ timeline: TimelineHandle | null; exercises: DraftExercise[]; workoutId: string; tray?: boolean; hidden?: boolean; taps?: boolean }>();
const emit = defineEmits<{
  exercise: [before: string | null, part: WorkoutPart | null];
  /** An exercise carried from the picker, let go: where it goes, or null when it went back. */
  carried: [drop: { exerciseId: string; before: string | null; part: WorkoutPart | null } | null];
  /** A suggestion tapped in the tray: it goes at the end. */
  add: [exerciseId: string];
  /** The tray's ⌕: the picker, opened on the page showing (its filters, from `trayFilter`). */
  find: [start: Partial<PickerFilter>];
  /** Tap mode: a tool tapped, or a suggestion (the Exercise tool with that pick): the ghosts show where it goes. */
  ghosts: [tool: ToolId, pick?: string];
}>();

const context: ToolContext = {
  nameOf: (id) => exerciseItem(id)?.name ?? id,
  measureOf: (id) => exerciseItem(id)?.measure ?? "weight_reps",
  restOf: (exercise) => runRest(props.exercises, exercise),
};
const nameOf = (exercise: DraftExercise) => context.nameOf(exercise.exerciseId).replace(/ - .*$/, "");

// ---- The hint: "Drag a tool onto the timeline", for the first few workouts ----
const HINT_KEY = "gymbro-tools-hint";
const hint = ref(false);
watch(() => props.workoutId, (id) => {
  let seen: HintSeen | null = null;
  try { seen = JSON.parse(localStorage.getItem(HINT_KEY) ?? "null"); } catch { /* none kept */ }
  const next = seeHint(seen, id);
  hint.value = next.show;
  try { localStorage.setItem(HINT_KEY, JSON.stringify(next.seen)); } catch { /* not kept */ }
}, { immediate: true });

// ---- The strip ----
const strip = ref<HTMLElement | null>(null);
const pressed = ref("");
const teach = ref("");
const hop = ref("");
/** While the hint shows, the tools hop one after another as the strip comes up: they can be picked up. */
const intro = ref(false);
let teachTimer = 0;
let introTimer = 0;
onMounted(() => {
  if (!hint.value) return;
  intro.value = true;
  introTimer = window.setTimeout(() => { intro.value = false; }, 1400);
});
const caption = computed(() => {
  const tool = TOOLS.find((each) => each.id === teach.value);
  if (props.taps) return hint.value ? "Tap a tool, then where it goes" : "";
  return tool ? `${tool.label} · ${tool.about}. Drag it onto the timeline` : hint.value ? "Drag a tool onto the timeline" : "";
});
/** A tap doesn't act: the tool hops, and the line over the strip says what it does and to drag it. */
function tap(tool: Tool) {
  if (props.taps) {
    emit("ghosts", tool.id);
    return;
  }
  if (suppressClick) {
    suppressClick = false;
    return;
  }
  teach.value = tool.id;
  hop.value = "";
  requestAnimationFrame(() => { hop.value = tool.id; });
  window.clearTimeout(teachTimer);
  teachTimer = window.setTimeout(() => { teach.value = ""; hop.value = ""; }, 3600);
}

// ---- The tray (a free workout): the tools, then pages of suggested exercises, as one card that swipes ----
const hasTools = computed(() => props.exercises.length > 0);
const trayDay = computed(() => inferDay(props.exercises.map((each) => exerciseItem(each.exerciseId))));
const have = computed(() => new Set(props.exercises.map((each) => each.exerciseId)));
const panels = computed<{ id: string; label: string; picks: ExerciseItem[] }[]>(() => (props.tray
  ? [...(hasTools.value ? [{ id: "tools", label: "Tools", picks: [] }] : []), ...trayPages(library.items, trayDay.value, doneExercises.value, have.value)]
  : []));
/** The same pages, in the same order: the pager is made again only when they change (the tools come, a day's muscles). */
const panelKey = computed(() => panels.value.map((each) => each.id).join(" "));
/** The page showing, by name, so it stays put as pages come and go. Opens on the tools once there's an exercise. */
const pageId = ref(hasTools.value ? "tools" : "day");
const pageAt = computed(() => Math.max(0, panels.value.findIndex((each) => each.id === pageId.value)));
const position = ref<number | null>(null);
const pager = ref<InstanceType<typeof SwipePanels> | null>(null);
watch(panelKey, () => {
  position.value = null;
  if (!panels.value.some((each) => each.id === pageId.value)) pageId.value = panels.value[0]?.id ?? "day";
});
function turnTo(at: number) {
  if (pager.value) pager.value.turn(at);
  else pageId.value = panels.value[at]?.id ?? pageId.value;
}
/**
 * The chips name the suggestion pages only. The tools are the first page, still in the swipe, reached in one tap by
 * their own button beside ⌕; there the pill slides off the row toward them (past either end, as the pages wrap).
 */
const toolsAt = computed(() => (panels.value[0]?.id === "tools" ? 1 : 0));
const chipPages = computed(() => panels.value.slice(toolsAt.value).map((each) => ({ label: each.label })));
const chipAt = computed(() => pageAt.value - toolsAt.value);
const chipPosition = computed(() => {
  if (position.value == null) return null;
  // Wrapping back from the first page (the tools) to the last, the pager runs from 0 down to -1.
  const at = position.value < 0 ? position.value + panels.value.length : position.value;
  return at - toolsAt.value;
});
const onTools = computed(() => pageId.value === "tools" && toolsAt.value === 1);
const trayPhoto = (id: string) => (exerciseItem(id)?.images && library.photos ? photoUrl(library.photos, id, 0) : "");
const trayBroken = reactive(new Set<string>());
const trayPressing = ref("");
/** Held, a suggestion lifts out and is carried as the Exercise tool is; tapped, it goes at the end. */
const trayHold = holdLift<string>({
  ms: 300,
  pressing: (id) => { trayPressing.value = id ?? ""; },
  lift: (id, x, y, touch) => carry(id, x, y, touch),
});
function tapPick(id: string) {
  if (props.taps) emit("ghosts", "exercise", id);
  else if (trayHold.tap()) emit("add", id);
}
/** Once something from the card is up the finger carries it: the pages mustn't turn under it. Set up front, so the browser waits on it. */
function holdTouch(event: TouchEvent) {
  if (drag.tool) event.preventDefault();
}
/**
 * The room the timeline leaves under its last row, so nothing stays behind the tools: their card (and the tray's line
 * of page names), measured, as it grows with the text. The hint over a plain strip isn't counted, so it coming and
 * going moves nothing.
 */
const plainStrip = ref<HTMLElement | null>(null);
let sizer: ResizeObserver | null = null;
const sheetOf = () => strip.value?.closest<HTMLElement>(".wsheet") ?? null;
function measureRoom() {
  const body = props.tray ? strip.value : plainStrip.value;
  if (body) sheetOf()?.style.setProperty("--tools-h", `${Math.round(body.offsetHeight)}px`);
}
onMounted(() => {
  if (props.tray && workoutHistory.state === "idle") void loadHistory();
  strip.value?.addEventListener("touchmove", holdTouch, { passive: false });
  measureRoom();
  if (typeof ResizeObserver !== "undefined" && strip.value) {
    sizer = new ResizeObserver(measureRoom);
    sizer.observe(strip.value);
  }
});
watch(() => props.tray, () => void nextTick(measureRoom));

// ---- Where the rows are, with nothing slid ----
function rowEl(key: string): HTMLElement | null {
  return props.timeline?.list?.querySelector<HTMLElement>(`:scope > li[data-row="${CSS.escape(key)}"]`) ?? null;
}
/** A row's top and bottom on the screen where it sits, before any slide (offsetTop ignores transforms). */
function edges(el: HTMLElement): { top: number; bottom: number } {
  const list = props.timeline!.list!;
  const top = list.getBoundingClientRect().top + el.offsetTop;
  return { top, bottom: top + el.offsetHeight };
}
const scroller = () => props.timeline?.list?.closest<HTMLElement>(".sheet-body") ?? null;

// ---- The drag ----
const FINGER_CLEAR = 24;
const HOLD_MS = 250;
const drag = reactive({
  tool: null as Tool | null,
  x: 0, y: 0, touch: false,
  /** Over the footer: let go and it goes back. */
  away: false,
  spot: null as ToolSpot | null,
  mark: null as ToolMark | null,
  markRow: "",
  shadow: null as { top: number; left: number; width: number; height: number; node: number; text: number } | null,
  badge: null as { top: number; right: number } | null,
  note: { top: 0, left: 0, right: 0 },
  /** Waiting on a folded exercise, to open it: what the note calls it. */
  waiting: "",
  /** An exercise held in the picker and carried here: the Exercise tool's places, with the exercise already picked. */
  carry: null as { id: string; name: string } | null,
});
let springTimer = 0;
let springHead = "";
/** The run the tool just opened: it aims only inside it until it leaves it, so it doesn't land just above it. */
let aimInside = "";
let pending: { tool: Tool; x: number; y: number; id: number; touch: boolean } | null = null;
let holdTimer = 0;
let raf = 0;
let suppressClick = false;

/** Where the tool is: over the finger on a touch screen, so the finger hides nothing. */
const hitY = () => (drag.touch ? drag.y - FINGER_CLEAR - 16 : drag.y);
const plan = computed(() => drag.spot ?? drag.mark);

function paint() {
  const tool = drag.tool;
  const list = props.timeline?.list;
  if (!tool || !list) return;
  const y = hitY();
  const rows = props.timeline!.rows;
  const box = list.getBoundingClientRect();
  const tray = strip.value?.getBoundingClientRect();
  drag.away = !!tray && y >= tray.top - 8;
  const sc = scroller()?.getBoundingClientRect();
  drag.note = { top: (sc?.top ?? 0) + 8, left: (sc?.left ?? 16) + 8, right: window.innerWidth - (sc?.right ?? window.innerWidth - 16) + 8 };

  // The row under the tool, where it sits with nothing slid.
  let over: TimelineRow | null = null;
  if (!drag.away) {
    for (const row of rows) {
      const el = rowEl(row.key);
      if (!el) continue;
      const at = edges(el);
      if (y >= at.top && y < at.bottom) { over = row; break; }
    }
  }

  // Waiting on a folded exercise it could go inside: the heading fills, then the exercise opens.
  const head = foldedHead(over, rows);
  const waits = head && opensFor(tool.id, head, props.timeline!.rowsOpen(head), props.exercises, context) ? head : null;
  spring(waits, over);
  if (waits) {
    Object.assign(drag, { spot: null, mark: null, markRow: "", shadow: null, badge: null });
    toolView.slide = null;
    toolView.on = "";
    return;
  }

  if (tool.adds) {
    const room = tool.id === "exercise"
      ? (list.querySelector<HTMLElement>(":scope > li.exercise")?.offsetHeight ?? 64)
      : (list.querySelector<HTMLElement>(":scope > li.set:not(.now)")?.offsetHeight ?? 44);
    const inside = !drag.away && y > box.top - 24 && y < box.bottom + 24;
    let found = inside ? toolSpots(tool.id, rows, props.exercises, context) : [];
    if (aimInside) {
      const own = runRows(aimInside, rows);
      const first = own.length ? rowEl(own[0].key) : null;
      const last = own.length ? rowEl(own[own.length - 1].key) : null;
      if (first && last && y >= edges(first).top - 8 && y <= edges(last).bottom + 8) found = spotsInside(found, aimInside, rows);
      else aimInside = "";
    }
    const spots = inside
      ? found.flatMap((spot) => {
        const el = rowEl(spot.row);
        if (!el) return [];
        const at = edges(el);
        return [{ spot, y: spot.edge === "top" ? at.top : at.bottom }];
      })
      : [];
    const best = nearestSpot(spots, y, room);
    drag.spot = best ? (drag.carry ? carriedSpot(best.spot, drag.carry.name) : best.spot) : null;
    toolView.slide = best ? { row: best.spot.row, edge: best.spot.edge, by: room } : null;
    const gutter = best?.spot.wide ? 112 : 84;
    drag.shadow = best
      ? { top: best.y, left: box.left, width: box.width, height: room, node: best.spot.lane === 2 ? 77 : best.spot.lane === 1 ? 49 : 21, text: gutter }
      : null;
    return;
  }

  // A tool that changes a row: the row under it, if it fits there.
  const mark = over ? toolMark(tool.id, over, props.exercises, context) : null;
  drag.mark = mark;
  drag.markRow = mark && over ? over.key : "";
  toolView.on = drag.markRow;
  const el = drag.markRow ? rowEl(drag.markRow) : null;
  if (el) {
    const at = edges(el);
    drag.badge = { top: (at.top + at.bottom) / 2, right: window.innerWidth - box.right };
  } else drag.badge = null;
}

/** Starts (or keeps, or stops) the wait on a folded exercise's heading. */
function spring(head: string | null, row: TimelineRow | null) {
  if (head === (springHead || null)) return;
  window.clearTimeout(springTimer);
  springHead = head ?? "";
  toolView.spring = head && row ? row.key : "";
  drag.waiting = "";
  if (!head || !row) return;
  const run = props.exercises.filter((exercise) => props.timeline?.rows.some((each) => each.type === "exercise" && each.head === head && each.exercise === exercise.key));
  drag.waiting = run.length > 1 ? "the superset" : run[0] ? nameOf(run[0]) : "it";
  springTimer = window.setTimeout(async () => {
    if (!drag.tool || springHead !== head) return;
    props.timeline?.springOpen(head);
    aimInside = head;
    springHead = "";
    toolView.spring = "";
    drag.waiting = "";
    await nextTick();
    if (!drag.tool) return;
    toolView.off = offRows(drag.tool);
    paint();
  }, SPRING_MS);
}

/** The rows a tool that changes rows doesn't fit: they step back. A folded exercise it could open into stays. */
function offRows(tool: Tool): string[] {
  if (tool.adds) return [];
  const rows = props.timeline!.rows;
  const opens = (row: TimelineRow) => {
    const head = foldedHead(row, rows);
    return !!head && opensFor(tool.id, head, props.timeline!.rowsOpen(head), props.exercises, context);
  };
  return rows.filter((row) => row.type !== "start" && row.type !== "add" && !toolMark(tool.id, row, props.exercises, context) && !opens(row)).map((row) => row.key);
}

function autoScroll() {
  cancelAnimationFrame(raf);
  const step = () => {
    if (!drag.tool) return;
    const sc = scroller();
    if (sc && !drag.away) {
      const box = sc.getBoundingClientRect();
      const floor = Math.min(box.bottom, strip.value?.getBoundingClientRect().top ?? box.bottom);
      const y = hitY();
      const speed = y < box.top + 56 ? -(box.top + 56 - y) / 5 : y > floor - 48 ? (y - (floor - 48)) / 5 : 0;
      if (speed) {
        sc.scrollBy(0, speed);
        paint();
      }
    }
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}

function begin(tool: Tool, x: number, y: number, touch: boolean) {
  pressed.value = "";
  teach.value = "";
  Object.assign(drag, { tool, x, y, touch });
  toolView.held = true;
  toolView.adds = tool.adds;
  toolView.off = offRows(tool);
  document.documentElement.classList.add("tool-held");
  navigator.vibrate?.(10);
  listen(true);
  paint();
  autoScroll();
}

function clear() {
  cancelAnimationFrame(raf);
  window.clearTimeout(springTimer);
  springHead = "";
  aimInside = "";
  listen(false);
  clearToolView();
  document.documentElement.classList.remove("tool-held");
  Object.assign(drag, { tool: null, spot: null, mark: null, markRow: "", shadow: null, badge: null, away: false, waiting: "", carry: null });
}

function end() {
  const { spot, mark, markRow, away, carry } = drag;
  const anchor = markRow ? rowEl(markRow) : props.timeline?.list ?? null;
  const action = away ? undefined : spot?.action ?? mark?.action;
  // The exercises the tool opened on the way fold back, except the one it went into.
  const target = action && "exercise" in action ? action.exercise : null;
  const keep = props.timeline?.rows.flatMap((row) => (row.type === "exercise" && row.exercise === target ? [row.head] : []))[0] ?? null;
  clear();
  props.timeline?.springBack(keep);
  if (carry) {
    emit("carried", action?.type === "exercise" ? { exerciseId: carry.id, before: action.before, part: action.part } : null);
    return;
  }
  if (action && anchor) run(action, anchor);
}

/**
 * The picker hands over an exercise held in it (README *Picker*): from here it goes as the Exercise tool does, to the
 * places an exercise can go, and a drop adds it there. Let go anywhere else and it goes back to the picker.
 */
function carry(exerciseId: string, x: number, y: number, touch: boolean) {
  const tool = TOOLS.find((each) => each.id === "exercise");
  if (!tool || drag.tool) return;
  stopEarly();
  const item = exerciseItem(exerciseId);
  drag.carry = { id: exerciseId, name: item ? shortName(item.name) || item.name : exerciseId };
  begin(tool, x, y, touch);
}
defineExpose({ carry });

/** A drop: the change, said in a toast with Undo. */
function run(action: ToolAction, anchor: Element) {
  const exercise = "exercise" in action && action.exercise ? props.exercises.find((each) => each.key === action.exercise) : undefined;
  // A number still on the dock isn't part of what Undo takes back.
  flushDock();
  const before = JSON.parse(JSON.stringify(props.exercises)) as DraftExercise[];
  switch (action.type) {
    case "exercise":
      emit("exercise", action.before, action.part);
      return;
    case "insert": {
      if (!exercise) return;
      const at = insertSet(exercise.key, action.at, action.set);
      toast(
        action.set.type === "drop" ? `Added a drop set · ${action.set.kg ?? "–"} kg × ${action.set.reps ?? "–"}` : `Added a set · ${nameOf(exercise)}`,
        undoTo(before, at == null ? [] : [{ key: exercise.key, index: -1, at }]),
      );
      return;
    }
    case "warmup": {
      if (!exercise) return;
      const made = addWarmups(exercise.key);
      void props.timeline?.openRun(exercise.key);
      toast(made ? `${made.count} warm-up ${made.count === 1 ? "set" : "sets"}, building to ${made.workKg} kg` : `Added a warm-up · ${nameOf(exercise)}`, undoTo(before));
      return;
    }
    case "failure": {
      if (!exercise) return;
      setValue(exercise.key, action.index, "rir", 0);
      toast(`To failure · RIR 0`, undoTo(before, [{ key: exercise.key, index: action.index }]));
      return;
    }
    case "superset":
      if (exercise) void props.timeline?.join(exercise);
      return;
    case "rest":
      if (exercise) props.timeline?.editRest(exercise, props.timeline.exerciseRow(exercise.key) ?? anchor);
  }
}

// ---- Picking a tool up: pulled, or held still ----
function down(tool: Tool, event: PointerEvent) {
  if (props.taps || event.button !== 0 || drag.tool) return;
  pending = { tool, x: event.clientX, y: event.clientY, id: event.pointerId, touch: event.pointerType !== "mouse" };
  pressed.value = tool.id;
  window.clearTimeout(holdTimer);
  holdTimer = window.setTimeout(() => {
    if (!pending || pending.tool !== tool) return;
    const { x, y, touch } = pending;
    stopEarly();
    suppressClick = true;
    begin(tool, x, y, touch);
  }, HOLD_MS);
  window.addEventListener("pointermove", early);
  window.addEventListener("pointerup", early);
  window.addEventListener("pointercancel", early);
}
/** Before it lifts: a pull past 8 px lifts it; letting go is a tap. */
function early(event: PointerEvent) {
  if (!pending || event.pointerId !== pending.id) return;
  if (event.type === "pointermove") {
    const dx = event.clientX - pending.x;
    const dy = event.clientY - pending.y;
    if (Math.hypot(dx, dy) <= 8) return;
    const { tool, touch } = pending;
    // A finger going sideways in the tray is turning its page (the browser takes it over): no lift.
    if (touch && props.tray && Math.abs(dx) > Math.abs(dy)) {
      stopEarly();
      return;
    }
    stopEarly();
    suppressClick = true;
    begin(tool, event.clientX, event.clientY, touch);
    return;
  }
  stopEarly();
}
function stopEarly() {
  pending = null;
  pressed.value = "";
  window.clearTimeout(holdTimer);
  window.removeEventListener("pointermove", early);
  window.removeEventListener("pointerup", early);
  window.removeEventListener("pointercancel", early);
}

function move(event: PointerEvent) {
  if (!drag.tool) return;
  drag.x = event.clientX;
  drag.y = event.clientY;
  paint();
}
function up() {
  if (drag.tool) end();
  // The click that may follow the lift isn't a tap; one that doesn't come leaves the next tap alone.
  window.setTimeout(() => { suppressClick = false; }, 0);
}
/** While a tool is up, the finger drags it rather than scrolling the sheet. */
function noScroll(event: TouchEvent) {
  if (drag.tool) event.preventDefault();
}
function listen(on: boolean) {
  const method = on ? "addEventListener" : "removeEventListener";
  window[method]("pointermove", move as EventListener);
  window[method]("pointerup", up as EventListener);
  window[method]("pointercancel", up as EventListener);
  window[method]("touchmove", noScroll as EventListener, { passive: false } as AddEventListenerOptions);
}

onBeforeUnmount(() => {
  stopEarly();
  trayHold.stop();
  strip.value?.removeEventListener("touchmove", holdTouch);
  sizer?.disconnect();
  sheetOf()?.style.removeProperty("--tools-h");
  clear();
  window.clearTimeout(teachTimer);
  window.clearTimeout(introTimer);
});

const floatStyle = computed(() => ({
  left: `${drag.x}px`,
  top: `${drag.touch ? drag.y - FINGER_CLEAR : drag.y + 6}px`,
}));
const noteText = computed(() => {
  const tool = drag.tool;
  if (!tool) return "";
  if (drag.away) return "Let go to put it back";
  if (drag.waiting) return `Hold here to open ${drag.waiting}`;
  return plan.value?.note ?? tool.aim;
});

// ---- What can be done to a row held (README *Logging a workout* → *Hold actions*; the timeline fills rowActs) ----
// The card turns into the actions while a row is up (or they're pinned), laid over the tools so nothing moves, and a
// few of them come up by the finger.
const acting = computed(() => !!rowActs.row && rowActs.acts.length > 0);
const actOver = computed(() => rowActs.acts.find((act) => act.id === rowActs.over) ?? null);
const ring = computed(() => {
  if (!acting.value) return [];
  const list = ringActs(rowActs.acts);
  const spots = ringSpots(list.length, rowActs.x, rowActs.ry, window.innerWidth);
  return list.map((act, at) => ({ act, at, ...spots[at] }));
});
/** Pinned, a tap does it. */
function runAct(act: RowAct, event: MouseEvent) {
  if (act.off) return;
  navigator.vibrate?.(10);
  act.run(event.currentTarget as Element);
  clearRowActs();
}
</script>

<template>
  <div
    v-show="!hidden" ref="strip" class="tools" :class="{ held: !!drag.tool, tray, acting }" :role="rowActs.pinned ? 'menu' : undefined" :aria-label="rowActs.pinned ? rowActs.title : undefined"
    :data-menu="rowActs.pinned && acting ? '' : undefined" data-tools data-toast-floor
  >
    <!-- Pinned for an exercise: what its menu said about it, over the card -->
    <div v-if="acting && rowActs.pinned && rowActs.info" class="ainfo" data-acts-info>
      <div class="row ahead">
        <span class="aph"><img v-if="rowActs.info.photo" :src="rowActs.info.photo" alt="" /></span>
        <span class="col g2 grow">
          <span class="t-bodys">{{ rowActs.info.name }}</span>
          <span v-if="rowActs.info.sub" class="t-capn c2 asub">{{ rowActs.info.sub }}</span>
        </span>
      </div>
      <div v-if="rowActs.info.target || rowActs.info.advice || rowActs.info.last || rowActs.info.best" class="col ainfos" :data-info="rowActs.info.exerciseId">
        <span v-if="rowActs.info.target" class="t-capn c2">{{ rowActs.info.target }}</span>
        <span v-if="rowActs.info.advice" class="t-capn" :class="{ iconed: rowActs.info.icon }" :data-load-suggestion="rowActs.info.kind" :data-advice-icon="rowActs.info.icon"><Icon v-if="rowActs.info.icon" :name="rowActs.info.icon" :size="12" /><span>{{ rowActs.info.advice }}</span></span>
        <span v-if="rowActs.info.last" class="t-capn c2" data-last-time>{{ rowActs.info.last }}</span>
        <span v-if="rowActs.info.best" class="t-capn abest" data-new-best><Icon name="trophy" :size="12" /><span>{{ rowActs.info.best }}</span></span>
      </div>
    </div>
    <template v-if="tray">
      <!-- The line over the card: the pages' names, with ⌕ for anything else. A tool tapped says what it does here
           for a moment, on the same line, so nothing moves. -->
      <div class="thead">
        <p v-if="acting" class="t-capn cap tcap acap" :class="{ on: !!actOver }" aria-live="polite" data-acts-cap>
          <Icon :name="actOver ? actOver.icon : 'grip'" :size="12" />
          <span v-if="actOver"><b>{{ actOver.label }}</b> · {{ actOver.about }}</span>
          <span v-else-if="rowActs.pinned">Tap an action · anywhere else to close</span>
          <span v-else>Drop it on an action, or move it on the timeline</span>
        </p>
        <p v-else-if="teach && !drag.tool" class="t-capn cap teach tcap" aria-live="polite" data-tools-hint>
          <Icon :name="TOOLS.find((each) => each.id === teach)!.icon" :size="12" />
          <span>{{ caption }}</span>
        </p>
        <div v-else class="tchips" :class="{ away: !!drag.tool }">
          <PageChips :pages="chipPages" :current="chipAt" :position="chipPosition" :wrap="!toolsAt" label="Tray" @pick="(at) => turnTo(at + toolsAt)" />
        </div>
        <!-- The tools, in one tap from any page. There from the start (off until there's an exercise), so nothing moves. -->
        <button
          type="button" class="tfind ttools" :class="{ away: !!drag.tool || acting, on: onTools }" :disabled="!toolsAt"
          aria-label="Tools" :aria-pressed="onTools" data-tray-tools @click="turnTo(0)"
        >
          <Icon name="tools" :size="15" />
        </button>
        <button type="button" class="tfind" :class="{ away: !!drag.tool || acting }" aria-label="Find an exercise" data-tray-find @click="emit('find', trayFilter(pageId, trayDay))">
          <Icon name="search" :size="16" />
        </button>
      </div>
      <!-- One card: the tools are its first page and the suggestions the rest. It stays while something from it is
           carried (the finger's events come from it), out of sight under what that does. -->
      <div class="card">
        <SwipePanels
          ref="pager" :key="panelKey" class="tpager" :class="{ away: !!drag.tool || acting }" :count="panels.length" :start="pageAt"
          :names="panels.map((each) => each.label)" label="Tray" tight hide-offscreen quiet-dots :edges="false"
          @change="(at) => { pageId = panels[at]?.id ?? pageId; position = null; }" @progress="(at) => (position = at)"
        >
          <div v-for="panel in panels" :key="panel.id" class="tpage" :class="{ picks: panel.id !== 'tools' }" :data-tray-page="panel.id">
            <div v-if="panel.id === 'tools'" class="strip" :class="{ intro }" role="toolbar" :aria-label="taps ? 'Tools: tap one' : 'Tools: drag one onto the timeline'">
              <button
                v-for="(tool, at) in TOOLS" :key="tool.id" type="button" class="cell"
                :class="{ pressed: pressed === tool.id, hop: hop === tool.id }" :style="{ '--i': at }"
                :aria-label="`${tool.label}: ${taps ? 'tap, then tap where it goes' : 'drag onto the timeline'}`" :data-tool="tool.id"
                @pointerdown="down(tool, $event)" @click="tap(tool)" @contextmenu.prevent
              >
                <span class="tok"><Icon :name="tool.icon" :size="20" /></span>
                <span class="t-capn lbl">{{ tool.short }}</span>
              </button>
            </div>
            <template v-else>
              <button
                v-for="pick in panel.picks" :key="pick.id" type="button" class="pick" :class="{ pressing: trayPressing === pick.id }"
                :aria-label="`Add ${pick.name}`" :data-tray-pick="pick.id"
                @pointerdown="taps || trayHold.press(pick.id, $event)" @click="tapPick(pick.id)" @contextmenu.prevent
              >
                <span class="ph">
                  <img v-if="trayPhoto(pick.id) && !trayBroken.has(pick.id)" :src="trayPhoto(pick.id)" alt="" draggable="false" loading="lazy" @error="trayBroken.add(pick.id)" />
                  <span class="plus"><Icon name="plus" :size="10" :sw="3" /></span>
                </span>
                <span class="t-capn plbl">{{ shortName(pick.name) || pick.name }}</span>
              </button>
            </template>
          </div>
        </SwipePanels>
        <p v-if="drag.tool" class="t-label about over" data-tool-about>
          <Icon :name="drag.tool.icon" :size="16" />
          <span v-if="drag.carry"><b class="c1">{{ drag.carry.name }}</b> · {{ drag.tool.aim }}</span>
          <span v-else><b class="c1">{{ drag.tool.label }}</b> · {{ drag.tool.about }}</span>
        </p>
        <div
          v-if="acting" class="acts over" :class="{ pinned: rowActs.pinned }" role="toolbar" :aria-label="`What to do with ${rowActs.title}`"
          :style="{ gridTemplateColumns: `repeat(${rowActs.acts.length}, minmax(0, 1fr))` }" data-acts
        >
          <button
            v-for="(act, at) in rowActs.acts" :key="`${act.id}${at}`" type="button" class="acell" :class="{ over: rowActs.over === act.id, takes: act.away }"
            :style="{ '--i': at }" :disabled="act.off" :role="rowActs.pinned ? 'menuitem' : undefined" :aria-label="act.about" :data-menu-item="act.id" @click="runAct(act, $event)"
          >
            <span class="tok"><Icon :name="act.icon" :size="20" /></span>
            <span class="t-capn lbl">{{ act.label }}</span>
          </button>
        </div>
      </div>
    </template>
    <template v-else>
      <p v-if="acting" class="t-capn cap acap" :class="{ on: !!actOver }" aria-live="polite" data-acts-cap>
        <Icon :name="actOver ? actOver.icon : 'grip'" :size="12" />
        <span v-if="actOver"><b>{{ actOver.label }}</b> · {{ actOver.about }}</span>
        <span v-else-if="rowActs.pinned">Tap an action · anywhere else to close</span>
        <span v-else>Drop it on an action, or move it on the timeline</span>
      </p>
      <p v-else-if="caption && !drag.tool" class="t-capn cap" :class="{ teach: !!teach }" aria-live="polite" data-tools-hint>
        <Icon :name="teach ? TOOLS.find((each) => each.id === teach)!.icon : 'grip'" :size="12" />
        <span>{{ caption }}</span>
      </p>
      <div ref="plainStrip" class="strip plain" :class="{ intro, hiding: acting }" role="toolbar" :aria-label="taps ? 'Tools: tap one' : 'Tools: drag one onto the timeline'">
        <!-- While a tool is up the strip says what it does -->
        <p v-if="drag.tool" class="t-label about" data-tool-about>
          <Icon :name="drag.tool.icon" :size="16" />
          <span v-if="drag.carry"><b class="c1">{{ drag.carry.name }}</b> · {{ drag.tool.aim }}</span>
          <span v-else><b class="c1">{{ drag.tool.label }}</b> · {{ drag.tool.about }}</span>
        </p>
        <template v-else>
          <button
            v-for="(tool, at) in TOOLS" :key="tool.id" type="button" class="cell"
            :class="{ pressed: pressed === tool.id, hop: hop === tool.id }" :style="{ '--i': at }"
            :aria-label="`${tool.label}: ${taps ? 'tap, then tap where it goes' : 'drag onto the timeline'}`" :data-tool="tool.id"
            @pointerdown="down(tool, $event)" @click="tap(tool)" @contextmenu.prevent
          >
            <span class="tok"><Icon :name="tool.icon" :size="20" /></span>
            <span class="t-capn lbl">{{ tool.short }}</span>
          </button>
        </template>
        <div
        v-if="acting" class="acts over plainacts" :class="{ pinned: rowActs.pinned }" role="toolbar" :aria-label="`What to do with ${rowActs.title}`"
        :style="{ gridTemplateColumns: `repeat(${rowActs.acts.length}, minmax(0, 1fr))` }" data-acts
      >
        <button
          v-for="(act, at) in rowActs.acts" :key="`${act.id}${at}`" type="button" class="acell" :class="{ over: rowActs.over === act.id, takes: act.away }"
          :style="{ '--i': at }" :disabled="act.off" :role="rowActs.pinned ? 'menuitem' : undefined" :aria-label="act.about" :data-menu-item="act.id" @click="runAct(act, $event)"
        >
          <span class="tok"><Icon :name="act.icon" :size="20" /></span>
          <span class="t-capn lbl">{{ act.label }}</span>
        </button>
        </div>
      </div>
    </template>
  </div>

  <!-- While a tool is up the footer is where it goes back -->
  <div v-if="drag.tool" class="bin t-label" :class="{ hot: drag.away }" data-tool-bin>
    <Icon name="trash" :size="18" /> {{ drag.away ? "Let go to put it back" : "Drop here to put it back" }}
  </div>

  <Teleport to="body">
    <!-- A few of the actions over the finger: flick up and sideways onto one (or, pinned, tap it) -->
    <button
      v-for="each in ring" :key="each.act.id" type="button" class="ringb" :class="{ over: rowActs.over === each.act.id, takes: each.act.away, pinned: rowActs.pinned }"
      :style="{ left: `${each.x}px`, top: `${each.y}px`, '--i': each.at }" :disabled="each.act.off" :aria-label="each.act.about" :data-ring-item="each.act.id"
      @click="runAct(each.act, $event)"
    >
      <Icon :name="each.act.icon" :size="20" />
      <span class="ringl t-capn">{{ each.act.label }}</span>
    </button>
    <!-- What the drop would do, at the top of the timeline -->
    <div
      v-if="drag.tool" class="tnote t-label" :class="{ blocked: (!plan && !drag.waiting) || drag.away }" role="status"
      :style="{ top: `${drag.note.top}px`, left: `${drag.note.left}px`, right: `${drag.note.right}px` }" data-tool-note
    >
      <Icon :name="drag.away ? 'trash' : drag.waiting ? 'down' : plan ? drag.tool.icon : 'info'" :size="16" />
      <span class="grow">{{ noteText }}</span>
    </div>

    <!-- The shadow of what it adds, where it would land -->
    <div
      v-if="drag.shadow && drag.spot" class="shadow" :class="drag.spot.shadow.kind" data-tool-shadow
      :style="{ top: `${drag.shadow.top}px`, left: `${drag.shadow.left}px`, width: `${drag.shadow.width}px`, height: `${drag.shadow.height}px` }"
    >
      <span class="snode" :style="{ left: `${drag.shadow.node}px` }"><Icon :name="drag.spot.shadow.icon" :size="drag.spot.shadow.kind === 'exercise' ? 16 : 12" /></span>
      <span class="sbody" :style="{ left: `${drag.shadow.text - 8}px` }">
        <template v-if="drag.spot.shadow.kg != null || drag.spot.shadow.reps != null">
          <span class="t-body tnum">{{ drag.spot.shadow.kg ?? "–" }}</span><span class="t-capn">&nbsp;kg</span>
          <span class="t-capn">&nbsp;×&nbsp;</span><span class="t-body tnum">{{ drag.spot.shadow.reps ?? "–" }}</span>
        </template>
        <span v-else class="t-body">{{ drag.spot.shadow.text ?? "Set" }}</span>
        <span v-if="drag.spot.shadow.tag" class="t-capn stag">{{ drag.spot.shadow.tag }}</span>
      </span>
    </div>

    <!-- What a change would say on the row -->
    <div v-if="drag.badge && drag.mark" class="badge t-capn" :style="{ top: `${drag.badge.top}px`, right: `${drag.badge.right}px` }" data-tool-badge>{{ drag.mark.badge }}</div>

    <!-- The tool in hand: it steps aside once it's over a place it fits, as the shadow or the change takes its place -->
    <div v-if="drag.tool" class="float t-label" :class="{ touch: drag.touch, away: drag.away, snapped: !!plan && !drag.away }" :style="floatStyle">
      <Icon :name="drag.tool.icon" :size="14" /> {{ drag.carry?.name ?? drag.tool.label }}
    </div>
  </Teleport>
</template>

<style scoped>
/* Floating over the bottom of the timeline, just above the footer */
.tools {
  position: absolute; left: 0; right: 0; bottom: calc(100% + var(--space-m) + 8px); z-index: 2;
  display: flex; flex-direction: column; gap: var(--space-2xs); -webkit-user-select: none; user-select: none; -webkit-touch-callout: none;
}
/* The hint sits on its own small card, so it reads over whatever row is scrolled under it */
.cap {
  align-self: flex-start; display: flex; align-items: center; gap: var(--space-2xs); max-width: 100%; margin: 0; padding: 5px var(--space-s);
  border-radius: var(--radius-m); background: var(--color-float, var(--color-surface)); box-shadow: var(--d-float); color: var(--text-secondary);
}
.cap.teach { color: var(--text-primary); }
.cap :deep(svg) { flex: none; }
/* Each tool takes what its name needs (at 2 px over the caption size "Exercise" and "Superset" don't fit a seventh),
   spread evenly, with 4 px more room all round. While one is up its line takes the whole strip. */
.strip {
  display: grid; grid-template-columns: repeat(7, minmax(0, auto)); justify-content: space-evenly; min-height: 56px;
  padding: calc(var(--space-2xs) + 4px) 4px; border-radius: var(--radius-l);
  background: var(--color-float, var(--color-surface)); box-shadow: var(--d-float);
}
.strip:has(> .about) { grid-template-columns: minmax(0, 1fr); }
.cell {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; min-width: 0; min-height: var(--control-hit);
  padding: var(--space-2xs) 0; border: 0; background: none; color: var(--text-primary); font: inherit; cursor: grab; touch-action: none;
}
/* Each tool is a raised piece: the small control face, lifted off the strip */
.tok {
  display: grid; place-items: center; width: var(--control-chip); height: var(--control-chip); border-radius: var(--radius-m);
  background: var(--color-surface-2); box-shadow: var(--d-control);
  transition: transform .14s cubic-bezier(.2, .8, .2, 1), box-shadow .14s, background-color .14s;
}
.lbl {
  letter-spacing: -.01em; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-secondary);
  font-size: calc(0.6471rem + 2px); line-height: calc(0.8235rem + 2px);
}
/* Pressed, it comes up off the strip at once in the action colour, ready to be pulled */
.cell.pressed .tok { transform: translateY(-4px) scale(1.1); box-shadow: var(--d-float); background: var(--color-action); color: var(--color-on-action, var(--color-bg)); }
.strip.intro .tok { animation: tool-hop .46s cubic-bezier(.2, .8, .2, 1) both; animation-delay: calc(var(--i) * 70ms + 200ms); }
.cell.hop .tok { animation: tool-hop .46s cubic-bezier(.2, .8, .2, 1); }
@keyframes tool-hop { 0%, 100% { transform: none; } 40% { transform: translateY(-7px); box-shadow: var(--d-float); } }
html.dt-xl .lbl { display: none; }
@media (prefers-reduced-motion: reduce) { .strip.intro .tok, .cell.hop .tok { animation: none; } }

/* ---- The tray (a free workout) ---- */
.tools.tray { gap: var(--space-2xs); }
/* The pages' names and ⌕ over the card, each on its own small float, so they read over whatever row is under them */
.thead { display: flex; align-items: center; gap: var(--space-2xs); height: 30px; }
.tchips { flex: 1 1 auto; min-width: 0; border-radius: 999px; background: var(--color-float, var(--color-surface)); box-shadow: var(--d-float); overflow: hidden; }
.tchips :deep(.prow) { --face-inset: 0px; }
.tchips :deep(.face) { display: none; }
.tchips :deep(.chip) { min-height: 30px; }
.tchips :deep(.chip)::before { box-shadow: none; }
/* The chips' hit reaches the 44 px a tap needs, over and under the 30 px line */
.tchips :deep(.chip)::after { inset: -7px 0; }
.tcap { flex: 1 1 auto; min-width: 0; align-self: stretch; }
.tcap span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tfind {
  position: relative; flex: none; display: grid; place-items: center; width: 30px; height: 30px; padding: 0; border: 0; border-radius: 999px;
  background: var(--color-float, var(--color-surface)); box-shadow: var(--d-float); color: var(--text-secondary);
}
.tfind::after { content: ""; position: absolute; inset: -7px; }
/* The tools' button: lit like the chips' pill while the tools show */
.ttools.on { background: var(--color-action); box-shadow: var(--d-action); color: var(--color-on-action); }
.ttools:disabled { color: var(--text-tertiary); }
/* While something is carried the line steps aside (kept, so nothing moves): the card says what it does */
.away { visibility: hidden; }
/* As tall as the plain strip: its pages bring their own padding, so the card adds none above or below. */
.card { position: relative; padding-block: 0; border-radius: var(--radius-l); background: var(--color-float, var(--color-surface)); box-shadow: var(--d-float); overflow: hidden; }
.card .strip { background: none; box-shadow: none; border-radius: 0; }
/* The chips name the pages: no dots */
.tpager > :deep(.strip) { display: none; }
.tpage { box-sizing: border-box; }
/* In the tray a sideways move on a tool turns the page, as on a suggestion; up (or held) it lifts. */
.tpage .cell { touch-action: pan-x; }
.tpage.picks {
  display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); grid-auto-rows: max-content; align-content: center; padding: 4px;
}
.pick {
  display: grid; justify-items: center; align-content: start; gap: 3px; min-width: 0; padding: var(--space-2xs) 2px; border: 0; background: none;
  color: var(--text-primary); font: inherit; touch-action: pan-x; -webkit-user-select: none; user-select: none;
}
.ph {
  position: relative; width: 36px; height: 36px; border-radius: 50%; background: var(--color-surface-2); box-shadow: 0 0 0 1.5px var(--color-border-strong);
  transition: transform .3s cubic-bezier(.2, .8, .2, 1);
}
/* Held: the photo sinks a little over the hold, so it's clear it's about to lift */
.pick.pressing .ph { transform: scale(.9); }
.ph img { width: 100%; height: 100%; border-radius: 50%; object-fit: cover; pointer-events: none; }
.plus {
  position: absolute; right: -3px; bottom: -3px; display: grid; place-items: center; width: 16px; height: 16px; border-radius: 50%;
  background: var(--color-action); color: var(--color-on-action, var(--color-bg)); box-shadow: 0 0 0 2px var(--color-float, var(--color-surface));
}
.plbl {
  max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-secondary); letter-spacing: -.01em;
  font-size: calc(0.6471rem + 2px); line-height: calc(0.8235rem + 2px);
}
.about.over { position: absolute; inset: 0; z-index: 1; }

.about { grid-column: 1 / -1; display: flex; align-items: center; gap: var(--space-xs); margin: 0; padding: 0 var(--space-m); color: var(--text-secondary); }
.about :deep(svg) { flex: none; }
.c1 { color: var(--text-primary); font-weight: 600; }

/* The footer while a tool is up: a place to put it back */
.bin {
  position: absolute; inset: 0; z-index: 2; display: flex; align-items: center; justify-content: center; gap: var(--space-xs);
  color: var(--text-secondary); background: var(--color-surface);
  border: 1.5px dashed var(--color-border-strong); border-radius: 999px; transition: background-color .12s, color .12s, border-color .12s;
}
.bin.hot { border-style: solid; border-color: var(--text-primary); color: var(--text-primary); background: var(--color-hover, var(--color-surface-2)); }

.tnote {
  position: fixed; z-index: 70; pointer-events: none; display: flex; align-items: center; gap: var(--space-xs);
  padding: var(--space-xs) var(--space-s); border-radius: var(--radius-m);
  background: var(--color-action); color: var(--color-on-action, var(--color-bg)); box-shadow: var(--d-float);
}
.tnote.blocked { background: var(--color-surface-2); color: var(--text-primary); }
.tnote :deep(svg) { flex: none; }

/* The shadow row: a dashed node on the rail and a dashed row beside it, in the action colour */
.shadow { position: fixed; z-index: 65; pointer-events: none; animation: tool-in .14s ease-out; }
.snode {
  position: absolute; top: 50%; width: 22px; height: 22px; margin: -11px 0 0 -11px; border-radius: 50%; display: grid; place-items: center;
  border: 1.5px dashed var(--color-action); background: var(--color-bg); color: var(--color-action); box-sizing: border-box;
}
.shadow.exercise .snode { width: 36px; height: 36px; margin: -18px 0 0 -18px; }
.sbody {
  position: absolute; right: 0; top: 4px; bottom: 4px; display: flex; align-items: center; gap: 2px; padding: 0 var(--space-s);
  flex-wrap: wrap; align-content: center; border: 1.5px dashed var(--color-action); border-radius: var(--radius-m);
  background: color-mix(in srgb, var(--color-action) 10%, transparent); color: var(--text-primary); overflow: hidden;
}
.stag { margin-left: var(--space-s); color: var(--color-action); }
@keyframes tool-in { from { opacity: 0; } to { opacity: 1; } }

.badge {
  position: fixed; z-index: 66; pointer-events: none; transform: translateY(-50%); padding: 3px var(--space-s); border-radius: 999px;
  border: 1.5px dashed var(--color-action); background: var(--color-bg); color: var(--color-action); white-space: nowrap;
}

.float {
  position: fixed; z-index: 80; pointer-events: none; display: inline-flex; align-items: center; gap: var(--space-2xs);
  height: var(--control-chip); padding: 0 var(--space-m); border-radius: 999px; white-space: nowrap;
  background: var(--color-action); color: var(--color-on-action, var(--color-bg)); box-shadow: var(--d-float);
  transform: translate(-30%, 0); transition: transform .12s, background-color .12s, opacity .12s;
}
.float.touch { transform: translate(-50%, -100%); }
.float.away { background: var(--color-surface-2); color: var(--text-secondary); transform: translate(-50%, -100%) scale(.9); }
.float.snapped { opacity: 0; transform: translate(-50%, -100%) scale(.6); }
.tnum { font-variant-numeric: tabular-nums; }
.grow { flex: 1 1 auto; min-width: 0; }

/* ---- What can be done to a row held (README *Hold actions*): laid over the tools, which stay where they are ---- */
.strip.plain { position: relative; }
.strip.plain.hiding > :not(.acts) { visibility: hidden; }
.acts.over {
  position: absolute; inset: 0; z-index: 2; display: grid; align-items: center; padding: calc(var(--space-2xs) + 4px) 4px;
  background: var(--color-float, var(--color-surface)); pointer-events: none;
}
.plainacts { border-radius: var(--radius-l); }
.acts.pinned { pointer-events: auto; }
.acell {
  position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; min-width: 0; min-height: var(--control-hit);
  padding: var(--space-2xs) 0; border: 0; background: none; color: var(--text-primary); font: inherit;
  animation: act-in .2s cubic-bezier(.2, .8, .2, 1) backwards; animation-delay: calc(var(--i) * 22ms);
}
@keyframes act-in { from { opacity: 0; transform: scale(.7); } }
.acell .tok { transition: transform .14s cubic-bezier(.2, .8, .2, 1), background-color .14s, color .14s; }
.acell.takes::before { content: ""; position: absolute; left: 0; top: 14px; bottom: 14px; width: 1px; background: var(--color-border); }
.acell.takes .tok { color: var(--color-action); }
.acell:disabled { opacity: .35; }
.acell.over .tok { transform: translateY(-6px) scale(1.18); background: var(--color-action); color: var(--color-on-action, var(--color-bg)); box-shadow: var(--d-float); }
.acell.over .lbl { color: var(--text-primary); }
.acap b { color: var(--text-primary); font-weight: 600; }
.acap.on { color: var(--text-primary); }
.acap span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* Pinned for an exercise: its lines on a card over the tools */
.ainfo {
  position: absolute; left: 0; right: 0; bottom: calc(100% + var(--space-2xs)); display: flex; flex-direction: column; gap: var(--space-xs);
  padding: var(--space-s); border-radius: var(--radius-l); background: var(--color-float, var(--color-surface)); box-shadow: var(--d-float);
}
.ahead { gap: var(--space-s); align-items: center; }
.g2 { gap: 2px; min-width: 0; }
.aph { flex: none; width: 36px; height: 36px; border-radius: 50%; overflow: hidden; background: var(--color-surface-2); }
.aph img { width: 100%; height: 100%; object-fit: cover; }
.asub { text-transform: capitalize; }
.ainfos { gap: 2px; }
.iconed { display: inline-flex; align-items: flex-start; gap: var(--space-2xs); }
.iconed :deep(svg) { flex: none; margin-top: 1px; color: var(--text-secondary); }
.abest { display: inline-flex; align-items: center; gap: var(--space-2xs); color: var(--color-action); }
@media (prefers-reduced-motion: reduce) { .acell { animation: none; } }
</style>

<style>
/* While a tool is up: no toast over what the footer says, and nothing on the page gets selected. */
html.tool-held .toast { opacity: 0; pointer-events: none; }
html.tool-held, html.tool-held * { -webkit-user-select: none !important; user-select: none !important; }
/* The actions by the finger (WorkoutTools, teleported): over the sheet, in a row over the finger, out of the thumb's way */
.ringb {
  position: fixed; z-index: 85; width: 44px; height: 44px; padding: 0; border: 0; font: inherit; margin: -22px 0 0 -22px; border-radius: 50%;
  display: grid; place-items: center; pointer-events: none; background: var(--color-float, var(--color-surface)); color: var(--text-primary); box-shadow: var(--d-float);
  transition: transform .14s cubic-bezier(.2, .8, .2, 1), background-color .14s, color .14s;
  animation: ring-pop .22s cubic-bezier(.2, .8, .2, 1) backwards; animation-delay: calc(var(--i) * 35ms + 40ms);
}
.ringb.pinned { pointer-events: auto; }
/* Its name over it, where the finger coming from below doesn't cover it; the one the finger is on, in the accent. */
.ringb .ringl {
  position: absolute; bottom: calc(100% + 4px); left: 50%; translate: -50% 0; white-space: nowrap; color: var(--text-secondary); pointer-events: none;
  padding: 0 4px; border-radius: 4px; background: var(--color-bg);
}
.ringb.over .ringl { color: var(--color-on-action, var(--color-bg)); background: var(--color-action); }
/* At the large text sizes the names would run into each other: only the one the finger is on shows. */
html.dt-l .ringb:not(.over) .ringl { display: none; }
@keyframes ring-pop { from { opacity: 0; transform: scale(.4); } }
.ringb.takes { color: var(--color-action); }
.ringb:disabled { opacity: .4; }
.ringb.over { transform: scale(1.2); background: var(--color-action); color: var(--color-on-action, var(--color-bg)); }
@media (prefers-reduced-motion: reduce) { .ringb { animation: none; } }
</style>
