<script setup lang="ts">
// The timeline's ghosts (README, *Logging a workout* → *Ghosts*): a row held, an exercise's ⋯, a tool or a tray pick
// tapped turns the timeline into what it can become, every change a ghost in its own place (lib/timelineGhosts.ts).
// A tap on a ghost does it, with Undo; Cancel (or Esc, or Back) changes nothing. The tools and the footer's buttons
// give way to one slim bar in the footer's row, so the timeline gets their room.
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import Icon from "./Icon.vue";
import { ghostFolds, ghostsOf, timelineGhosts, type Ghost, type GhostAction, type GhostHeld, type GhostItem } from "../lib/timelineGhosts";
import { setName } from "../lib/setEntry";
import { photoUrl } from "../lib/exercises";
import { clock, copySet, exerciseGroups, type DraftExercise } from "../lib/workout";
import { TOOLS } from "../lib/workoutTools";
import { exercises as library } from "../state/exercises";
import {
  addSet, addWarmups, duplicateSet, exerciseItem, exerciseRest, removeExercise, removeSet, setEaseOff, setExercises, setSetType, setValue, toggleSuperset,
} from "../state/workout";
import { openExercise, toast } from "../ui";

/** Once a ghost is done: what the sheet still has to do (the rest wheel, Swap, the dock, the picker), the runs to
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
const context = { nameOf, measureOf: (id: string) => exerciseItem(id)?.measure ?? ("weight_reps" as const), restOf: (exercise: DraftExercise) => clock(exerciseRest(exercise)), easeOf: props.easeOf };
const items = computed(() => timelineGhosts(props.exercises, props.held, context));
const ghosts = computed(() => ghostsOf(items.value));
const photo = (exerciseId: string) => (exerciseItem(exerciseId)?.images && library.photos ? photoUrl(library.photos, exerciseId, 0) : "");
const ownOf = (item: GhostItem) => (item.kind === "exercise" || item.kind === "set" || item.kind === "run") && item.held;

// ---- Doing one ----
const clone = (list: readonly DraftExercise[]) => JSON.parse(JSON.stringify(list)) as DraftExercise[];
/** The workout's changes run here, each with Undo back to how it was; the ones that open something go to the sheet. */
function run(action: GhostAction): GhostAction | null {
  const before = clone(props.exercises);
  const said = (text: string) => toast(text, { label: "Undo", run: () => setExercises(before) });
  switch (action.do) {
    case "take": setExercises(clone(action.exercises)); said(action.said); return null;
    case "copy-set": {
      // The store swaps the list in, so what was added is read off the copy, not the prop (which catches up later).
      const count = (list: readonly DraftExercise[]) => list.reduce((sum, each) => sum + each.sets.length, 0);
      const copied = copySet(before, action.key, action.index);
      duplicateSet(action.key, action.index);
      said(copied && count(copied.exercises) - count(before) > 1 ? "Round copied" : "Set copied");
      return null;
    }
    case "set-type": setSetType(action.key, action.index, action.type); said(action.type === "warmup" ? "Made it a warm-up" : action.type === "drop" ? "Made it a drop set" : "Made it a working set"); return null;
    case "failure": setValue(action.key, action.index, "rir", 0); said("Taken to failure"); return null;
    case "delete-set": removeSet(action.key, action.index); said("Set deleted"); return null;
    case "remove": [...action.keys].reverse().forEach((key) => removeExercise(key)); said(action.keys.length > 1 ? "Removed" : `Removed ${nameOf(before.find((each) => each.key === action.keys[0])?.exerciseId ?? "")}`); return null;
    case "add-set": action.keys.forEach((key) => addSet(key)); said(action.keys.length > 1 ? "Round added" : "Set added"); return null;
    case "warmups": { const ramp = addWarmups(action.key); said(ramp ? `${ramp.count} warm-up ${ramp.count === 1 ? "set" : "sets"} added` : "Warm-up added"); return null; }
    case "superset": toggleSuperset(action.key); said(props.exercises.find((each) => each.key === action.key)?.superset ? "Joined" : "Split apart"); return null;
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
    inset: Math.max(0, (line?.left ?? left + 16) - left - 4), bar: row.height, barInset: Math.max(0, row.left - left),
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
        <ol class="glist" aria-label="Where it can go, and what it can become">
          <template v-for="item in items" :key="item.id">
            <li v-if="item.kind === 'frame'" class="frame col" :class="{ joinable: !!item.join, own: item.own, over: !!item.join && picked?.id === item.join.id }">
              <ol class="glist">
                <template v-for="inner in item.items" :key="inner.id">
                  <li v-if="inner.kind === 'run'" class="grow2 run row" :class="{ held: inner.held }" :data-own="inner.held ? '' : undefined">
                    <span class="rnode"><Icon name="link" :size="12" /></span><span class="t-capn c2">{{ inner.names }} · rest after each round</span>
                  </li>
                  <li v-else-if="inner.kind === 'exercise'" class="grow2 ex row" :class="{ held: inner.held }" :data-item="inner.id" :data-own="inner.held ? '' : undefined">
                    <span class="exph"><img v-if="photo(inner.exerciseId)" :src="photo(inner.exerciseId)" alt="" /></span>
                    <span class="col g2 grow min0">
                      <span class="t-bodys ell"><b class="num tnum">{{ inner.number }}</b>{{ nameOf(inner.exerciseId) }}</span>
                      <span class="t-capn c2">{{ inner.sets }} {{ inner.sets === 1 ? "set" : "sets" }}</span>
                    </span>
                  </li>
                  <li
                    v-else-if="inner.kind === 'ghost'" class="grow2 ghost row lane" :class="[inner.ghost.tone, { over: picked?.id === inner.id, slim: inner.ghost.slim }]"
                    role="button" tabindex="0" :data-ghost="inner.id" @click="pick(inner.id)" @keydown.enter="pick(inner.id)"
                  >
                    <span class="gnode"><Icon :name="inner.ghost.icon" :size="12" /></span><span class="t-label ell">{{ inner.ghost.label }}</span>
                  </li>
                </template>
              </ol>
              <div
                v-if="item.join" class="grow2 ghost join row" :class="{ over: picked?.id === item.join.id }"
                role="button" tabindex="0" :data-ghost="item.join.id" @click="pick(item.join.id)" @keydown.enter="pick(item.join.id)"
              >
                <span class="gnode"><Icon name="link" :size="12" /></span><span class="t-label ell">{{ item.join.label }}</span>
              </div>
            </li>
            <li v-else-if="item.kind === 'run'" class="grow2 run row" :class="{ held: item.held }">
              <span class="rnode"><Icon name="link" :size="12" /></span><span class="t-capn c2">{{ item.names }} · rest after each round</span>
            </li>
            <li v-else-if="item.kind === 'exercise'" class="grow2 ex row" :class="{ held: item.held }" :data-item="item.id" :data-own="ownOf(item) ? '' : undefined">
              <span class="exph"><img v-if="photo(item.exerciseId)" :src="photo(item.exerciseId)" alt="" /></span>
              <span class="col g2 grow min0">
                <span class="t-bodys ell"><b class="num tnum">{{ item.number }}</b>{{ nameOf(item.exerciseId) }}</span>
                <span class="t-capn c2">{{ item.sets }} {{ item.sets === 1 ? "set" : "sets" }}</span>
              </span>
            </li>
            <li v-else-if="item.kind === 'set'" class="grow2 set row" :class="{ held: item.held, lane: item.lane }" :data-own="item.held ? '' : undefined">
              <span class="snode t-capn" :class="item.type">{{ item.label }}</span><span class="t-bodys tnum c2">{{ item.text }}</span>
            </li>
            <li
              v-else-if="item.kind === 'ghost'" class="grow2 ghost row" :class="[item.ghost.tone, { over: picked?.id === item.id, lane: item.lane, slim: item.ghost.slim }]"
              role="button" tabindex="0" :data-ghost="item.id" @click="pick(item.id)" @keydown.enter="pick(item.id)"
            >
              <span class="gnode"><Icon :name="item.ghost.icon" :size="12" /></span><span class="ell" :class="item.ghost.slim ? 't-capn' : 't-label'">{{ item.ghost.label }}</span>
            </li>
          </template>
        </ol>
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
.glist { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-xs); position: relative; }
/* The main line, dotted: it's the timeline as it would be */
.gscroll > .glist::before { content: ""; position: absolute; left: 21px; top: 0; bottom: 0; border-left: var(--line-rail) dotted var(--color-border-strong); opacity: .6; }
.grow2 { min-height: var(--control-menu-row); align-items: center; gap: var(--space-s); padding: 0 var(--space-s) 0 6px; position: relative; border-radius: var(--radius-m); flex-wrap: nowrap; }
.min0 { min-width: 0; }
.g0 { gap: 0; }
.g2 { gap: var(--space-2xs); }
.ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ex { min-height: 48px; opacity: .6; }
.exph { width: var(--control-s); height: var(--control-s); border-radius: 50%; overflow: hidden; background: var(--color-surface-2); flex: none; }
.exph img { width: 100%; height: 100%; object-fit: cover; }
/* The number in a fixed width, so the names line up: 1, 2, 3a, 3b */
.num { font-weight: 600; display: inline-block; min-width: 2.1em; color: var(--text-secondary); }
.run { min-height: 26px; opacity: .6; }
.rnode { width: var(--control-s); display: grid; place-items: center; flex: none; }
.set { opacity: .6; min-height: 36px; }
.set.lane { margin-left: 22px; }
.snode { width: var(--control-s-sm); height: var(--control-s-sm); margin: 0 var(--space-xs); border-radius: 50%; border: 1.5px solid var(--color-border-strong); background: var(--color-surface); flex: none; display: grid; place-items: center; }
.snode.warmup { border-style: dotted; }
.held { opacity: 1; background: var(--color-surface-2); }
.ghost { border: 1.5px dashed color-mix(in srgb, var(--color-action) 60%, transparent); color: var(--color-action); margin-left: 34px; padding-left: var(--space-s); min-height: 36px; cursor: pointer; }
/* There's time to read: a long one wraps to two lines rather than cut off */
.ghost:not(.slim) .ell { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; padding: 6px 0; }
.ghost.slim { min-height: 26px; border-color: color-mix(in srgb, var(--color-action) 38%, transparent); color: var(--text-secondary); }
/* A slim one is still a finger's height to tap: the hit reaches past its line */
.ghost.slim::after { content: ""; position: absolute; inset: -6px 0; }
.ghost.lane { margin-left: 56px; }
.frame .ghost.lane { margin-left: 34px; }
/* What takes something away: last, set apart, in the plain text colour */
.ghost.away { margin-top: var(--space-xs); border-color: var(--color-border-strong); color: var(--text-primary); }
.ghost .gnode { width: 18px; height: 18px; flex: none; border-radius: 50%; display: grid; place-items: center; }
.ghost.over { background: var(--color-action); color: var(--color-on-action); border-style: solid; border-color: var(--color-action); }
.ghost.away.over { background: var(--text-primary); border-color: var(--text-primary); color: var(--color-bg); }
.frame { border: 1.5px dashed transparent; border-radius: var(--radius-l); padding: var(--space-2xs); gap: var(--space-xs); margin: var(--space-2xs) 0; }
.frame.own { background: var(--color-surface-2); padding-bottom: 6px; }
.frame.own .held { background: none; }
.frame.joinable { border-color: color-mix(in srgb, var(--color-action) 45%, transparent); }
.frame.over { border-color: var(--color-action); border-style: solid; background: color-mix(in srgb, var(--color-action) 8%, transparent); }
.frame .ghost.join { margin: 0 var(--space-xs) var(--space-xs) 34px; }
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
