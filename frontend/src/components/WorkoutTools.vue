<script setup lang="ts">
// The workout's tools (README, *Tools*; docs/training.md, decision 17): a floating strip of seven pieces over the
// footer, each dragged onto the timeline. Held (or pulled), a tool lifts: one that adds opens a dashed shadow row
// where it would land and the rows under it slide aside; one that changes a row lights the row it's over and shows
// the change on it. While it's up, the footer says what it does and is the place to put it back. A tap only says
// what it does. Where each tool fits and what a drop does is lib/workoutTools.ts.
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import Icon from "./Icon.vue";
import type { TimelineRow } from "../lib/timeline";
import type { DraftExercise, WorkoutPart } from "../lib/workout";
import { shortName } from "../lib/exercisePicker";
import { carriedSpot, foldedHead, nearestSpot, opensFor, runRows, seeHint, spotsInside, SPRING_MS, TOOLS, toolMark, toolSpots, type HintSeen, type Tool, type ToolAction, type ToolContext, type ToolMark, type ToolSpot } from "../lib/workoutTools";
import { exerciseItem, exerciseRest, addWarmups, insertSet, setExercises, setValue } from "../state/workout";
import { clearToolView, toolView } from "../state/workoutTools";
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
const props = defineProps<{ timeline: TimelineHandle | null; exercises: DraftExercise[]; workoutId: string }>();
const emit = defineEmits<{
  exercise: [before: string | null, part: WorkoutPart | null];
  /** An exercise carried from the picker, let go: where it goes, or null when it went back. */
  carried: [drop: { exerciseId: string; before: string | null; part: WorkoutPart | null } | null];
}>();

const context: ToolContext = {
  nameOf: (id) => exerciseItem(id)?.name ?? id,
  measureOf: (id) => exerciseItem(id)?.measure ?? "weight_reps",
  restOf: (exercise) => exerciseRest(exercise),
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
  return tool ? `${tool.label} · ${tool.about}. Drag it onto the timeline` : hint.value ? "Drag a tool onto the timeline" : "";
});
/** A tap doesn't act: the tool hops, and the line over the strip says what it does and to drag it. */
function tap(tool: Tool) {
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
  const before = JSON.parse(JSON.stringify(props.exercises)) as DraftExercise[];
  const undo = { label: "Undo", run: () => void setExercises(before) };
  switch (action.type) {
    case "exercise":
      emit("exercise", action.before, action.part);
      return;
    case "insert":
      if (!exercise) return;
      insertSet(exercise.key, action.at, action.set);
      toast(action.set.type === "drop" ? `Added a drop set · ${action.set.kg ?? "–"} kg × ${action.set.reps ?? "–"}` : `Added a set · ${nameOf(exercise)}`, undo);
      return;
    case "warmup": {
      if (!exercise) return;
      const made = addWarmups(exercise.key);
      void props.timeline?.openRun(exercise.key);
      toast(made ? `${made.count} warm-up ${made.count === 1 ? "set" : "sets"}, building to ${made.workKg} kg` : `Added a warm-up · ${nameOf(exercise)}`, undo);
      return;
    }
    case "failure": {
      if (!exercise) return;
      setValue(exercise.key, action.index, "rir", 0);
      toast(`To failure · RIR 0`, undo);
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
  if (event.button !== 0 || drag.tool) return;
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
    if (Math.hypot(event.clientX - pending.x, event.clientY - pending.y) <= 8) return;
    const { tool, touch } = pending;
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
</script>

<template>
  <div ref="strip" class="tools" :class="{ held: !!drag.tool }" data-tools data-toast-floor>
    <p v-if="caption && !drag.tool" class="t-capn cap" :class="{ teach: !!teach }" aria-live="polite" data-tools-hint>
      <Icon :name="teach ? TOOLS.find((each) => each.id === teach)!.icon : 'grip'" :size="12" />
      <span>{{ caption }}</span>
    </p>
    <div class="strip" :class="{ intro }" role="toolbar" aria-label="Tools: drag one onto the timeline">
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
          :aria-label="`${tool.label}: drag onto the timeline`" :data-tool="tool.id"
          @pointerdown="down(tool, $event)" @click="tap(tool)" @contextmenu.prevent
        >
          <span class="tok"><Icon :name="tool.icon" :size="16" /></span>
          <span class="t-capn lbl">{{ tool.short }}</span>
        </button>
      </template>
    </div>
  </div>

  <!-- While a tool is up the footer is where it goes back -->
  <div v-if="drag.tool" class="bin t-label" :class="{ hot: drag.away }" data-tool-bin>
    <Icon name="trash" :size="18" /> {{ drag.away ? "Let go to put it back" : "Drop here to put it back" }}
  </div>

  <Teleport to="body">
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
.strip {
  display: grid; grid-template-columns: repeat(7, 1fr); min-height: 56px; padding: var(--space-2xs) 0; border-radius: var(--radius-l);
  background: var(--color-float, var(--color-surface)); box-shadow: var(--d-float);
}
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
.lbl { letter-spacing: -.01em; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-secondary); }
/* Pressed, it comes up off the strip at once in the action colour, ready to be pulled */
.cell.pressed .tok { transform: translateY(-4px) scale(1.1); box-shadow: var(--d-float); background: var(--color-action); color: var(--color-on-action, var(--color-bg)); }
.strip.intro .tok { animation: tool-hop .46s cubic-bezier(.2, .8, .2, 1) both; animation-delay: calc(var(--i) * 70ms + 200ms); }
.cell.hop .tok { animation: tool-hop .46s cubic-bezier(.2, .8, .2, 1); }
@keyframes tool-hop { 0%, 100% { transform: none; } 40% { transform: translateY(-7px); box-shadow: var(--d-float); } }
html.dt-xl .lbl { display: none; }
@media (prefers-reduced-motion: reduce) { .strip.intro .tok, .cell.hop .tok { animation: none; } }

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
</style>

<style>
/* While a tool is up: no toast over what the footer says, and nothing on the page gets selected. */
html.tool-held .toast { opacity: 0; pointer-events: none; }
html.tool-held, html.tool-held * { -webkit-user-select: none !important; user-select: none !important; }
</style>
