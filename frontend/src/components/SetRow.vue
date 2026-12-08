<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import Icon from "./Icon.vue";
import { clockTime, FIELD_LABELS, measureFields, setHints, type DraftExercise, type SetField } from "../lib/workout";
import { setName } from "../lib/setEntry";
import { dialSpec, fieldDial, loadMeaning } from "../lib/dial";
import { FIELD_CAPTIONS, fieldParts, type RowState } from "../lib/timeline";
import { plateLine, SHOW_PLATES } from "../lib/plates";
import { paceLine } from "../lib/cardio";
import { exerciseHint, exerciseItem, pickValue, toggleDone, workout } from "../state/workout";
import { openDialRow } from "../ui";
import { dockedOn, setDock, tapSet } from "../state/setDock";

// One set on the workout's timeline (README, *Logging a workout*): its numbers on one line. In the live workout a tap
// anywhere on the row but its ✓ brings the set dock to it (state/setDock.ts, components/SetDock.vue), and the row the
// dock is on is lit; on a past workout each number is a button that opens the number wheel. The set to do is the same
// line a touch bigger, with its ✓ to log it; any other set is ticked or unticked by its node on the rail. A number not picked yet shows the hint (the set before, last time, or the
// suggestion) in grey, and a log takes it. A long press lifts the set (the timeline drags it, or opens its menu when
// it's let go where it was); a right click asks for the menu at once.
/** `title`: in a superset or circuit, which exercise the set to do is ("B · Triceps Pushdown"). */
/** `still`: only to look at (History's timeline under a summary): the numbers are text, and a hold does nothing. */
const props = defineProps<{ exercise: DraftExercise; index: number; state: RowState; past?: boolean; title?: string; still?: boolean }>();
/** RIR 0 says what it means: the set went to failure. */
const failure = (field: SetField) => field === "rir" && set.value.rir === 0;
/** A warm-up or drop set says so after its numbers, the way a set to failure does: an icon and a word. */
const typeTag = computed(() => (set.value.type === "warmup" ? { icon: "flame", text: "Warm-up" } : set.value.type === "drop" ? { icon: "stairs", text: "Drop" } : null));
const emit = defineEmits<{ menu: [Element]; hold: [Element, { x: number; y: number; pointerId: number; touch: boolean }] }>();

const item = computed(() => exerciseItem(props.exercise.exerciseId));
const measure = computed(() => item.value?.measure ?? "weight_reps");
const fields = computed(() => measureFields(measure.value));
const set = computed(() => props.exercise.sets[props.index]);
const hints = computed(() => setHints(
  props.exercise, props.index,
  props.past ? [] : workout.previous[props.exercise.exerciseId]?.sets ?? [],
  props.past ? null : exerciseHint(props.exercise),
));
const name = computed(() => setName(props.exercise.sets, props.index));
const exName = computed(() => item.value?.name ?? props.exercise.exerciseId);
const shown = (field: SetField) => set.value[field] ?? hints.value[field];
const typed = (field: SetField) => set.value[field] != null;
const parts = (field: SetField) => fieldParts(field, shown(field));
const isNow = computed(() => props.state === "now");
/** A done set shows only what was logged: no "RIR —" after it. */
const showing = computed(() => fields.value.filter((field) => !set.value.doneAt || set.value[field] != null || field !== "rir"));

/** A barbell lift says what to load a side (hidden for now, see SHOW_PLATES); a run, ride or row its pace. */
const plates = computed(() => (SHOW_PLATES && isNow.value && !props.past && item.value?.equipment === "barbell" && measure.value === "weight_reps" ? plateLine(shown("kg")) : ""));
const pace = computed(() => (isNow.value && measure.value === "distance_time" ? paceLine(props.exercise, props.index) : ""));

function hintFor(field: SetField, value: number | null): string | undefined {
  if (SHOW_PLATES && field === "kg" && item.value?.equipment === "barbell") return plateLine(value);
  // What the kg counts: the whole bar, or one dumbbell.
  if (field === "kg") return loadMeaning(item.value?.equipment);
  const target = props.exercise.target;
  if (field === "reps" && target?.repMin != null && target.repMax != null) return target.repMin === target.repMax ? `Aim: ${target.repMin}` : `Aim: ${target.repMin}–${target.repMax}`;
  if (field === "rir") return "Reps in reserve: 0 is all-out";
  return undefined;
}

/** The live workout's numbers are on the dock: a tap on the row (but its ✓) brings it here, or hides it from here. */
const live = computed(() => !props.past && !props.still);
const lit = computed(() => live.value && dockedOn(props.exercise.key, props.index) && !setDock.mini);
function tapRow(event: MouseEvent) {
  if (held || !live.value || (event.target as Element | null)?.closest?.("[data-log-set]")) return;
  tapSet(props.exercise.key, props.index);
}
/** On a past workout a tap on a number opens the wheel on it, with the set's other numbers a ‹ › or a swipe away (kg → reps → RIR). */
function edit(field: SetField, event: MouseEvent) {
  if (held || live.value) return;
  const row = fields.value.map((each) => {
    const before = shown(each);
    const spec = dialSpec(fieldDial(each, item.value?.equipment), {
      label: `${exName.value} · ${name.value} · ${FIELD_CAPTIONS[each]}`, hint: hintFor(each, before), hintIcon: each === "rir" ? "gauge" : undefined, value: before,
    });
    return { name: FIELD_CAPTIONS[each], spec, save: (value: number) => pickValue(props.exercise.key, props.index, each, value, before) };
  });
  openDialRow(`${exName.value} · ${name.value}`, row, Math.max(0, fields.value.indexOf(field)), event.currentTarget as Element);
}
const valueLabel = (field: SetField) => `${name.value}, ${FIELD_LABELS[field]}`;
/** Between kg and reps a ×, as a set is said: 60 × 10; before reps in reserve a dot. */
/** "60 kg × 10": reps after a weight need no word; reps on their own do ("12 reps"). */
const unitOf = (field: SetField) => (field === "rir" || (field === "reps" && showing.value.includes("kg")) ? "" : parts(field).unit);
const between = (field: SetField, at: number) => (at === 0 ? "" : measure.value === "weight_reps" && field === "reps" && showing.value.includes("kg") ? "×" : "·");

// ---- A long press: the set lifts ----
const root = ref<HTMLElement | null>(null);
let timer: number | undefined;
let start: { x: number; y: number; pointerId: number; touch: boolean } | null = null;
/** The press that lifted the set doesn't also open a number. */
let held = false;
function press(event: PointerEvent) {
  if (props.still || event.button !== 0) return;
  held = false;
  start = { x: event.clientX, y: event.clientY, pointerId: event.pointerId, touch: event.pointerType !== "mouse" };
  window.clearTimeout(timer);
  const from = start;
  timer = window.setTimeout(() => {
    held = true;
    navigator.vibrate?.(10);
    if (root.value) emit("hold", root.value, from);
  }, 450);
}
function move(event: PointerEvent) {
  // Moving before the hold is a scroll; once lifted, it's the timeline's drag (and the release opens no number).
  if (!held && start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) cancel();
}
/** A finger leaving the row before the hold is a scroll; a lifted set is being dragged away, and stays held. */
function leave() {
  if (!held) cancel();
}
function cancel() {
  window.clearTimeout(timer);
  start = null;
  window.setTimeout(() => { held = false; }, 0);
}
function context(event: MouseEvent) {
  if (props.still) return;
  event.preventDefault();
  window.clearTimeout(timer);
  if (root.value) emit("menu", root.value);
}
onBeforeUnmount(() => window.clearTimeout(timer));
</script>

<template>
  <div
    ref="root" class="col setr" :class="[state, { lit }]" :data-set-state="state" :data-docked="lit ? '' : undefined" :data-set="index" :data-exercise="exercise.exerciseId"
    :data-done="set.doneAt ? '' : undefined"
    @pointerdown="press" @pointermove="move" @pointerup="cancel" @pointerleave="leave" @pointercancel="cancel" @contextmenu="context" @click="tapRow"
  >
    <span v-if="isNow && title" class="t-capn c2 btitle">{{ title }}</span>
    <div class="row line">
      <span class="row nums" :class="isNow ? 't-head' : 't-body'">
        <template v-for="(field, at) in showing" :key="field">
          <span v-if="between(field, at)" class="x t-capn" aria-hidden="true">{{ between(field, at) }}</span>
          <component
            :is="still ? 'span' : 'button'" :type="still ? undefined : 'button'" class="nv" :class="{ hinted: !typed(field) && !set.doneAt, still }" :aria-label="still ? undefined : valueLabel(field)"
            :data-cell="`${exercise.key}-${index}-${field}`" @click="still || edit(field, $event)"
          >
            <span v-if="failure(field)" class="in fail" data-failure><Icon name="bolt" :size="12" /><span class="n t-label">Failure</span></span>
            <span v-else class="in">
              <span v-if="field === 'rir'" class="u t-capn rir">RIR</span>
              <span class="n tnum">{{ parts(field).n }}</span>
              <span v-if="unitOf(field)" class="u t-capn">{{ unitOf(field) }}</span>
            </span>
          </component>
        </template>
        <template v-if="typeTag">
          <span class="x t-capn" aria-hidden="true">·</span>
          <span class="in fail stag" :data-set-tag="set.type"><Icon :name="typeTag.icon" :size="12" /><span class="t-label">{{ typeTag.text }}</span></span>
        </template>
      </span>
      <button
        v-if="isNow" type="button" class="cbtn filled tick" :aria-label="`${name} done`" aria-pressed="false" :disabled="workout.saving" data-log-set
        @click="toggleDone(exercise.key, index)"
      ><Icon name="check" :size="14" :sw="3" /></button>
      <span v-else-if="set.doneAt && !past" class="t-capn c3 tnum at">{{ clockTime(set.doneAt) }}</span>
    </div>
    <span v-if="plates" class="t-capn c2 bsub" data-plates>{{ plates }}</span>
    <span v-if="pace" class="t-capn c2 bsub" data-pace>{{ pace }}</span>
  </div>
</template>

<style scoped>
.tnum { font-variant-numeric: tabular-nums; }

/* No text selection or iOS callout: a long press lifts the set. */
.setr { flex: 1 1 auto; min-width: 0; gap: 0; touch-action: pan-y; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
.setr.now { padding-block: var(--space-2xs); }
.btitle { overflow-wrap: anywhere; }
.row.line { flex-wrap: nowrap; gap: var(--space-xs); min-height: var(--control-hit); }
.row.nums { flex: 1 1 auto; min-width: 0; gap: var(--space-2xs); flex-wrap: wrap; align-items: center; }
.in { display: inline-flex; align-items: baseline; gap: 2px; }
.nv {
  display: inline-flex; align-items: center; justify-content: center; min-height: var(--control-hit); min-width: 28px;
  padding: 0 var(--space-2xs); border: 0; background: none; color: inherit; font: inherit;
}
.u { color: var(--text-secondary); }
.u.rir { margin-right: var(--space-2xs); }
.x { color: var(--text-tertiary); line-height: 1; }
.setr.done { color: var(--text-primary); }
.setr.next { color: var(--text-secondary); }
.nv.hinted .n { color: var(--text-tertiary); }
/* Only to look at: no dotted line, which says a number can be changed. */
.nv.still .n { text-decoration: none; }
/* Each number can be tapped to change it: a dotted line under it says so */
.nv .n { text-decoration: underline dotted var(--color-border-strong); text-decoration-thickness: 2px; text-underline-offset: 5px; }
/* Failure, a warm-up, a drop: an icon and a word, in the row's quieter ink */
.fail { align-items: center; gap: var(--space-2xs); color: var(--text-secondary); }
.stag { min-height: var(--control-hit); padding: 0 var(--space-2xs); }
.setr.now .nv.hinted .n { color: var(--text-secondary); }
.at { flex: none; }
/* The ✓: a small face in its 44px hit, its right edge where the times end on the rows above */
.tick { --s: var(--control-s-sm); justify-content: flex-end; }
.tick::before { right: 0; }
.tick > :deep(svg) { margin-right: 5px; }
.bsub { padding-bottom: var(--space-2xs); }
/* The set on the dock: lit inside the row's own lines, clear of the hairline under it and of the node's curve into it. */
.setr.lit { position: relative; isolation: isolate; }
.setr.lit::before {
  content: ""; position: absolute; z-index: -1; left: calc(-1 * var(--space-xs)); right: calc(-1 * var(--space-2xs)); top: 5px; bottom: 6px;
  background: var(--color-surface-2); border-radius: var(--radius-m); pointer-events: none;
}
</style>
