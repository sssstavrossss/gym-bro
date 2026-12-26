<script setup lang="ts">
// The timeline's ghosts (README, *Logging a workout* → *Ghosts*): a row held, an exercise's ⋯, a tool or a tray pick
// tapped turns the timeline into what it can become, every change a ghost in its own place (lib/timelineGhosts.ts).
// A tap on a ghost does it, with Undo; Cancel (or Esc, or Back) changes nothing. The tools and the footer's buttons
// give way to one slim bar in the footer's row, so the timeline gets their room.
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import GhostRail from "./GhostRail.vue";
import Icon from "./Icon.vue";
import { ghostFolds, ghostsOf, timelineGhosts, type Ghost, type GhostAction, type GhostHeld } from "../lib/timelineGhosts";
import { setName } from "../lib/setEntry";
import { clock, exerciseGroups, type DraftExercise } from "../lib/workout";
import { TOOLS } from "../lib/workoutTools";
import type { EditedSet } from "../lib/undoKeeping";
import {
  addSet, addWarmups, duplicateSet, exerciseItem, insertSet, removeExercise, removeSet, runRest, setEaseOff, setExercises, setSetType, setValue, toggleSuperset, undoTo,
} from "../state/workout";
import { flushDock } from "../state/setDock";
import { openExercise, toast } from "../ui";

/** Once a ghost is done: what the sheet still has to do (the rest, Swap, the dock, the picker), the runs to
 * leave open, and the row to keep where the press was. */
export interface GhostsDone {
  action: GhostAction | null;
  focus: string | null;
  folds: [string, boolean][];
  listTop: number;
}

const props = defineProps<{
  exercises: DraftExercise[]; held: GhostHeld; rowMid: number | null;
  easeOf?: (exercise: DraftExercise) => { off: boolean; kg: number } | null;
}>();
const emit = defineEmits<{ done: [GhostsDone]; cancel: [] }>();

const nameOf = (id: string) => exerciseItem(id)?.name ?? id;
const context = { nameOf, measureOf: (id: string) => exerciseItem(id)?.measure ?? ("weight_reps" as const), restOf: (exercise: DraftExercise) => clock(runRest(props.exercises, exercise)), easeOf: props.easeOf };
const items = computed(() => timelineGhosts(props.exercises, props.held, context));
const ghosts = computed(() => ghostsOf(items.value));

// ---- Doing one ----
const clone = (list: readonly DraftExercise[]) => JSON.parse(JSON.stringify(list)) as DraftExercise[];
/** The workout's changes run here, each with Undo back to how it was; the ones that open something go to the sheet. */
function run(action: GhostAction): GhostAction | null {
  const before = clone(props.exercises);
  const said = (text: string, edited: readonly EditedSet[] = []) => toast(text, undoTo(before, edited));
  switch (action.do) {
    case "take": setExercises(action.exercises); said(action.said); return null;
    case "insert-set": {
      // Undo is told which set is the new one: by numbers alone it can't tell it from one just like it (#442).
      const at = insertSet(action.key, action.at, action.set);
      said(action.said, at == null ? [] : [{ key: action.key, index: -1, at }]);
      return null;
    }
    case "copy-set": {
      // A round copied is a set on each of its exercises: Undo is told where each went (#437).
      const copies = duplicateSet(action.key, action.index);
      said(copies.length > 1 ? "Round copied" : "Set copied", copies.map(({ key, at }) => ({ key, index: -1, at })));
      return null;
    }
    case "set-type": {
      // A warm-up made a working set can move after the other warm-ups: Undo is told where it went.
      const at = setSetType(action.key, action.index, action.type);
      said(action.type === "warmup" ? "Made it a warm-up" : action.type === "drop" ? "Made it a drop set" : "Made it a working set", [{ key: action.key, index: action.index, at }]);
      return null;
    }
    case "failure": setValue(action.key, action.index, "rir", 0); said("Taken to failure", [action]); return null;
    case "delete-set": removeSet(action.key, action.index); said("Set deleted"); return null;
    case "remove": [...action.keys].reverse().forEach((key) => removeExercise(key)); said(action.keys.length > 1 ? "Removed" : `Removed ${nameOf(before.find((each) => each.key === action.keys[0])?.exerciseId ?? "")}`); return null;
    case "add-set": {
      // Each set goes on the end of its exercise: Undo is told where, for every exercise it went on (#437).
      const added = before.filter((each) => action.keys.includes(each.key)).map((each) => ({ key: each.key, index: -1, at: each.sets.length }));
      action.keys.forEach((key) => addSet(key));
      said(action.round ? `Round ${action.round} finished` : action.keys.length > 1 ? "Round added" : "Set added", added);
      return null;
    }
    case "warmups": { const ramp = addWarmups(action.key); said(ramp ? `${ramp.count} warm-up ${ramp.count === 1 ? "set" : "sets"} added` : "Warm-up added"); return null; }
    case "superset": toggleSuperset(action.key); said(before.find((each) => each.key === action.key)?.superset ? "Split apart" : "Joined"); return null;
    case "split-all": [...action.keys].reverse().forEach((key) => toggleSuperset(key)); said("Split apart"); return null;
    case "how-to": openExercise(action.exerciseId, "howto"); return null;
    case "ease": setEaseOff(action.off); toast(action.off ? "Back to your usual weights" : "Easing in again"); return null;
    default: return action;
  }
}

// ---- A tap on a ghost does it; Cancel (or Esc) goes back ----
const picked = ref<Ghost | null>(null);
let pickTimer = 0;
function pick(id: string) {
  if (picked.value) return;
  // A number just typed is its set's before the ghost, or the Undo, copies the sets.
  flushDock();
  const ghost = ghosts.value.get(id);
  if (!ghost) return;
  picked.value = ghost;
  navigator.vibrate?.(10);
  // A moment in the action's colour, so the tap is seen, then it's done.
  pickTimer = window.setTimeout(() => {
    const folds = ghostFolds(props.exercises, props.held);
    const left = run(ghost.action);
    emit("done", { action: left, focus: ghost.focus ?? null, folds, listTop: frame.value.top });
  }, 160);
}
const cancel = () => emit("cancel");
function onKey(event: KeyboardEvent) {
  if (event.key !== "Escape") return;
  event.stopPropagation();
  event.preventDefault();
  cancel();
}

// ---- Where it sits: from under the header down to the footer's buttons; the bar takes their row ----
const box = ref<HTMLElement | null>(null);
const frame = ref({ top: 0, bottom: 0, left: 0, right: 0, inset: 0, bar: 44, barInset: 16 });
onMounted(async () => {
  const sheet = document.querySelector(".wsheet .sheet")?.getBoundingClientRect() ?? document.querySelector(".wsheet")?.getBoundingClientRect();
  const header = document.querySelector(".wsheet .hdr")?.getBoundingClientRect();
  // The footer's buttons' row (two rows with the largest text: the bar takes the last button's, End or Save).
  const footer = [...document.querySelectorAll<HTMLElement>(".wsheet [data-ghost-bar]")].find((each) => each.getBoundingClientRect().height > 0);
  const last = footer?.querySelector<HTMLElement>(".btn:last-of-type")?.getBoundingClientRect();
  const bar = footer && last ? { bottom: last.bottom, height: last.height, left: footer.getBoundingClientRect().left } : undefined;
  const line = document.querySelector(".wsheet [data-timeline]")?.getBoundingClientRect();
  const left = sheet?.left ?? 0;
  const right = sheet?.right ?? window.innerWidth;
  const row = bar ?? { bottom: window.innerHeight - 16, height: 44, left: left + 16 };
  frame.value = {
    top: (header?.bottom ?? 60) + 2, bottom: window.innerHeight - row.bottom, left, right: window.innerWidth - right,
    inset: Math.max(0, (line?.left ?? left + 16) - left), bar: row.height, barInset: Math.max(0, row.left - left),
  };
  window.addEventListener("keydown", onKey, true);
  await nextTick();
  await nextTick();
  const el = box.value;
  if (!el) return;
  if (props.held.kind === "tool") {
    // A tool's ghosts start where the timeline was: the exercise at its top stays at the top.
    const real = [...document.querySelectorAll<HTMLElement>('.wsheet [data-timeline] [data-row^="ex:"], .wsheet [data-timeline] [data-row^="set:"]')]
      .find((each) => each.getBoundingClientRect().bottom > frame.value.top + 8);
    const key = real?.dataset.row?.split(":")[1];
    const mine = key ? el.querySelector<HTMLElement>(`[data-item="ex:${CSS.escape(key)}"]`) : null;
    if (mine) el.scrollTop += mine.getBoundingClientRect().top - frame.value.top - 8;
  } else {
    // What was pressed stays at the height it was pressed at.
    const own = el.querySelector<HTMLElement>("[data-own]");
    if (own && props.rowMid != null) {
      const r = own.getBoundingClientRect();
      const listBottom = window.innerHeight - frame.value.bottom - frame.value.bar - 12;
      const want = Math.max(frame.value.top + 40, Math.min(listBottom - 80, props.rowMid));
      el.scrollTop += r.top + Math.min(r.height, 48) / 2 - want;
    }
  }
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKey, true);
  window.clearTimeout(pickTimer);
});

// ---- The bar: what's up, what to tap, and Cancel where Discard was ----
const TOOL_NAMES: Record<string, string> = { exercise: "New exercise", set: "New set", warmup: "Warm-ups", drop: "Drop set", failure: "To failure", superset: "Superset", rest: "Rest" };
const heldExercise = computed(() => {
  const held = props.held;
  return held.kind === "tool" ? null : props.exercises.find((each) => each.key === held.key) ?? null;
});
const title = computed(() => {
  const held = props.held;
  if (held.kind === "tool") return held.pick ? nameOf(held.pick) : TOOL_NAMES[held.tool];
  const exercise = heldExercise.value;
  if (!exercise) return "";
  if (held.kind === "run") return (exerciseGroups(props.exercises).find((run) => run[0].key === exercise.key)?.length ?? 0) > 2 ? "The circuit" : "The superset";
  if (held.kind === "exercise") return nameOf(exercise.exerciseId);
  return `${setName(exercise.sets, held.index)} · ${nameOf(exercise.exerciseId)}`;
});
const icon = computed(() => {
  const held = props.held;
  if (held.kind === "tool") return held.pick ? "plus" : TOOLS.find((each) => each.id === held.tool)?.icon ?? "tools";
  return held.kind === "run" ? "link" : held.kind === "exercise" ? "dumbbell" : "edit";
});
const hint = computed(() => {
  if (picked.value) return picked.value.label;
  const held = props.held;
  if (held.kind === "set") return "Tap what it becomes";
  if (held.kind === "exercise" || held.kind === "run") return "Tap where it goes, or what to do";
  return ghosts.value.size ? "Tap where it goes" : "Nowhere it fits yet";
});
</script>

<template>
  <Teleport to="body">
    <div class="ghosts col" :style="{ top: `${frame.top}px`, bottom: `${frame.bottom}px`, left: `${frame.left}px`, right: `${frame.right}px` }" data-ghosts>
      <div ref="box" class="gscroll" :style="{ paddingInline: `${frame.inset}px` }">
        <GhostRail :exercises="exercises" :held="held" :items="items" :picked="picked?.id ?? null" @pick="pick" />
      </div>
      <!-- In the footer buttons' row: Cancel where Discard was, and what's up beside it -->
      <div class="bar row" :style="{ height: `${frame.bar}px`, marginInline: `${frame.barInset}px` }" data-ghost-say>
        <button type="button" class="btn secondary t-bodys" data-ghosts-cancel @click="cancel"><Icon name="x" :size="16" /> Cancel</button>
        <div class="say row" :class="{ on: !!picked, away: picked?.tone === 'away' }" aria-live="polite">
          <span class="sico"><Icon :name="picked ? picked.icon : icon" :size="14" /></span>
          <span class="col min0 g0"><span class="t-label ell">{{ title }}</span><span class="t-capn ell c2">{{ hint }}</span></span>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.ghosts { position: fixed; z-index: var(--z-menu); background: var(--color-surface); animation: gin .14s ease-out; }
@keyframes gin { from { opacity: 0; } }
.gscroll { flex: 1 1 auto; overflow-y: auto; overscroll-behavior: contain; position: relative; scrollbar-width: none; padding-block: var(--space-xs) var(--space-m); }
.gscroll::-webkit-scrollbar { display: none; }
.min0 { min-width: 0; }
.g0 { gap: 0; }
.ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* The bar: the footer's row, Cancel where Discard was, what's up beside it */
.bar { flex: none; gap: var(--space-s); flex-wrap: nowrap; align-items: stretch; }
.bar .btn { flex: none; }
.say { flex: 1 1 0; min-width: 0; gap: var(--space-s); align-items: center; flex-wrap: nowrap; padding: 0 var(--space-m) 0 6px; border-radius: var(--radius-pill); border: 1.5px dashed color-mix(in srgb, var(--color-action) 50%, transparent); transition: background .12s, border-color .12s; }
.sico { width: var(--control-chip); height: var(--control-chip); flex: none; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--color-action) 16%, transparent); color: var(--color-action); }
.say.on { border-style: solid; border-color: var(--color-action); background: color-mix(in srgb, var(--color-action) 10%, transparent); }
.say.on .sico { background: var(--color-action); color: var(--color-on-action); }
.say.on.away { border-color: var(--text-primary); background: color-mix(in srgb, var(--text-primary) 10%, transparent); }
.say.on.away .sico { background: var(--text-primary); color: var(--color-bg); }
/* The largest text: still one line each, the icon beside the words */
html.dt-xl .bar, html.dt-xl .say { flex-wrap: nowrap; }
</style>
