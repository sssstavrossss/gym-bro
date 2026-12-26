<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from "vue";
import Icon from "./Icon.vue";
import NumberStrip from "./NumberStrip.vue";
import EffortPad from "./EffortPad.vue";
import NumberTray from "./NumberTray.vue";
import { measureFields, shownNumber, type DraftExercise, type SetField } from "../lib/workout";
import { setName } from "../lib/setEntry";
import { identityOf } from "../lib/setIdentity";
import { dialSpec, dialText, fieldDial, loadMeaning, type DialSpec } from "../lib/dial";
import { keyNumber, keyText, type KeyNumber } from "../lib/numberKeys";
import { pickers } from "../lib/pickers";
import { FIELD_CAPTIONS } from "../lib/timeline";
import { useNumberTray, type NumberTrayState } from "../lib/useNumberTray";
import {
  aimText, applyFast, fastColumns, fastGrid, kgText, lastTimeSet, liveLine, missingText, rirTop, SET_DOCK, SET_PICKERS, stripHint, type DockValues, type Fast,
} from "../lib/setDock";
import { exerciseItem, hintsFor, pickValue, toggleDone, unpickValue, workout, type PickLog } from "../state/workout";
import { chooseSetPicker, setPicker } from "../state/setPicker";
import { onDockFlush } from "../state/setDock";

// The set dock (README, *Logging a workout*): the numbers of the live workout's set it's on, at the bottom of the sheet
// under the thumb. Strips, the pad or the number keys (one setting, saved on the account), fast buttons a step up and
// down under the first two, and Log. A change goes to the set as soon as the number stops. Its head names the exercise
// and the set (a tap brings the set to the middle), so nothing is held over the timeline. It stays as it is while the
// timeline scrolls: only ⌄ (or a tap on its set) hides it. `now`: it's on the set to do (a log there lets the workout
// move it on; elsewhere the sheet moves it along that exercise). A number nobody picked, with no hint either, is grey:
// it is only where the picker starts, and Log leaves it out and says so.
const props = defineProps<{ exercise: DraftExercise; index: number; now: boolean }>();
const emit = defineEmits<{ hide: []; centre: []; logged: [wasNow: boolean]; done: [] }>();

const item = computed(() => exerciseItem(props.exercise.exerciseId));
const fields = computed(() => measureFields(item.value?.measure ?? "weight_reps"));
const set = computed(() => props.exercise.sets[props.index]);
const setWord = computed(() => setName(props.exercise.sets, props.index));
const name = computed(() => item.value?.name ?? props.exercise.exerciseId);
/** "Set 2 of 3". */
const setOf = computed(() => `${setWord.value} of ${props.exercise.sets.length}`);
/** Logged already: the dock only changes its numbers, and **Done** goes back to the set to do. Any other set logs. */
const ticked = computed(() => !!set.value?.doneAt);
const hints = computed(() => hintsFor(props.exercise, props.index));
const shown = (field: SetField) => (set.value ? shownNumber(set.value, hints.value, field) : null);

// ---- The numbers, saved as they settle ----
/** A number still moving, or being typed, until the set has it. Null: a typed one emptied again. */
const moving = reactive(new Map<SetField, number | null>());
/** The set's number on the dock. Null: nobody picked it, and nothing suggests it. */
const picked = (field: SetField): number | null => (moving.has(field) ? moving.get(field)! : shown(field));
/** What the picks since the dock came to this set changed: ↺ puts it back. */
let picks: PickLog = new Map();
/** The highest RIR the set showed before a pick since then: the pickers keep reaching it. */
const rirHad = ref(0);
const timers = new Map<SetField, number>();
/** What the set showed before a number still waiting to be saved: by the time it is, the dock may be on another set. */
const befores = new Map<SetField, number | null>();
let at: { key: string; index: number } | null = null;
function take() {
  flush();
  picks = new Map();
  rirHad.value = 0;
  at = { key: props.exercise.key, index: props.index };
}
function put(field: SetField, value: number | null, typing = false) {
  if (!timers.has(field)) befores.set(field, shown(field));
  if (field === "rir") rirHad.value = Math.max(rirHad.value, shown("rir") ?? 0);
  moving.set(field, value);
  window.clearTimeout(timers.get(field));
  timers.set(field, window.setTimeout(() => save(field), typing ? SET_DOCK.saveTypedAfterMs : SET_DOCK.saveAfterMs));
}
function save(field: SetField) {
  timers.delete(field);
  const value = moving.get(field) ?? null;
  if (at && value != null) pickValue(at.key, at.index, field, value, befores.get(field) ?? null, picks);
  else if (at) unpickValue(at.key, at.index, field, picks);
  moving.delete(field);
}
type Moving = { stop: () => void };
const strips = ref<Moving[]>([]);
const pad = ref<Moving | null>(null);
const rirStrip = ref<Moving | null>(null);
/** Stops what's moving and saves what's waiting: before a log, a move to another set, or the dock going. */
function flush() {
  for (const each of [...strips.value, pad.value, rirStrip.value]) each?.stop();
  for (const [field, timer] of timers) {
    window.clearTimeout(timer);
    save(field);
  }
  timers.clear();
}
onMounted(() => onDockFlush(flush));
onBeforeUnmount(() => {
  flush();
  onDockFlush(null);
});
defineExpose({ flush });
function undo() {
  tray.value?.settle();
  flush();
  if (at) for (const field of fields.value) unpickValue(at.key, at.index, field, picks);
}
function log() {
  if (!at || workout.saving) return;
  flush();
  const wasNow = props.now;
  toggleDone(at.key, at.index);
  emit("logged", wasNow);
}
function done() {
  flush();
  emit("done");
}

// ---- What it says ----
const last = computed(() => lastTimeSet(props.exercise.sets, props.index, workout.previous[props.exercise.exerciseId]?.sets));
/** Each number's range and step, and where its picker stands: on the set's number, else its hint, else the lift's usual start. */
const specs = computed(() => fields.value.map((field) => ({
  field,
  spec: dialSpec(fieldDial(field, item.value?.equipment), {
    label: FIELD_CAPTIONS[field], value: picked(field) ?? hints.value[field],
    max: field === "rir" ? rirTop(rirHad.value, set.value?.rir ?? hints.value.rir, last.value?.rir) : undefined,
  }),
})));
const spec = (field: SetField): DialSpec | undefined => specs.value.find((each) => each.field === field)?.spec;
const unset = (field: SetField) => has(field) && picked(field) == null;
/** The set's own numbers, and where the pickers stand. */
const mine = computed<DockValues>(() => ({ kg: has("kg") ? picked("kg") : undefined, reps: has("reps") ? picked("reps") : undefined, rir: has("rir") ? picked("rir") : undefined }));
const stands = computed<DockValues>(() => ({ kg: spec("kg")?.value, reps: spec("reps")?.value, rir: spec("rir")?.value }));
const live = computed(() => liveLine(mine.value, last.value));
const missing = computed(() => missingText(fields.value, picked));
const aim = computed(() => aimText(props.exercise.target?.repMin, props.exercise.target?.repMax));
function hintOf(field: SetField): string {
  if (field === "kg" || field === "reps" || field === "rir") return stripHint(field, loadMeaning(item.value?.equipment), aim.value);
  return FIELD_CAPTIONS[field];
}
const unitOf = (field: SetField) => (value: number) => (field === "kg" ? "kg" : field === "reps" ? "reps" : field === "rir" ? (value === 0 ? "fail" : "RIR") : spec(field)?.unit ?? "");
const formatOf = (field: SetField) => (value: number) => dialText(value, spec(field)!.format, spec(field)!.step);
const markOf = (field: SetField) => (last.value ? (last.value[field] as number | null | undefined) ?? null : null);
const has = (field: SetField) => fields.value.includes(field);

/** The pad whenever it's picked: kg × reps with RIR beside it, or reps × RIR for a lift without kg. Else the strips. */
const usePad = computed(() => setPicker.value === "pad" && has("reps") && (has("kg") || has("rir")));
const kgStep = computed(() => spec("kg")?.step ?? 2.5);
const padHint = computed(() => [has("kg") ? hintOf("kg") : "RIR up, reps across", aim.value].filter(Boolean).join(" · "));
const lastMax = computed(() => {
  const before = last.value;
  return before?.kg && before.reps ? (before.kg * (30 + before.reps + Math.max(0, mine.value.rir ?? 0))) / 30 : null;
});
const rirText = (value: number) => (value === 0 ? "fail" : String(value));

const fast = computed(() => fastGrid(stands.value, last.value, kgStep.value, mine.value));
const columns = computed(() => fastColumns(fast.value));
function pickFast(each: Fast) {
  if (each.off) return;
  const next = applyFast(each, stands.value);
  for (const field of ["kg", "reps", "rir"] as const) if (each[field] != null && next[field] != null && next[field] !== picked(field)) put(field, next[field]!);
}
const offered = pickers().set.offer;
const pickHeight = `${SET_DOCK.pick.height + SET_DOCK.pick.hint}px`;

// ---- The keys ----
const keyRow = computed<KeyNumber[]>(() => specs.value.map(({ field, spec: each }) => {
  const num = keyNumber(field, FIELD_CAPTIONS[field], { ...each, unit: field === "metres" ? each.unit : "" }, picked(field));
  const before = markOf(field);
  return { ...num, note: before != null ? `last ${keyText(num, before)}` : field === "reps" ? aim.value?.toLowerCase() : undefined };
}));
const tray = shallowRef<NumberTrayState | null>(null);
/** The keys start on the set's first number. */
function toKeys() {
  tray.value = setPicker.value === "keys" ? useNumberTray({ nums: () => keyRow.value, put: (field, value, typing) => put(field as SetField, value, typing) }) : null;
}
watch(setPicker, toKeys);
// Another set: what was picked on the one before is its own. The same set in another place is still the one ↺ is for.
// Its numbers change with its type, so what was typed on the keys no longer shows.
watch([() => props.exercise.key, () => props.index, () => set.value && identityOf(set.value), () => set.value?.type] as const, ([key, index, now, type], [, , before, was]) => {
  if (before && now === before) {
    at = { key, index };
    if (type !== was) toKeys();
    return;
  }
  take();
  toKeys();
}, { immediate: true });
// Ticked or unticked on its row while the dock is on it: that is where ↺ goes back to from now on.
watch(ticked, take);
/** As tall as the strips or the pad with the fast buttons, so switching moves nothing. */
const keysHeight = `calc(${pickHeight} + var(--space-xs) + 2 * var(--control-hit))`;
</script>

<template>
  <div class="col spanel" role="group" :aria-label="`${setWord} numbers`" data-set-panel>
    <div class="row phead">
      <button type="button" class="col ptitle" :aria-label="`${name}, ${setOf}${live ? ` · ${live}` : ''}. Show it`" data-dock-title @click="emit('centre')">
        <span class="t-bodys pname" data-dock-name>{{ name }}</span>{{ " " }}
        <span class="t-capn c2 tnum psub"><span data-dock-set>{{ setOf }}</span><span v-if="live" data-dock-live> · {{ live }}</span></span>
      </button>
      <div v-if="offered.length > 1" class="pswitch" role="radiogroup" aria-label="Pick numbers with">
        <button
          v-for="id in offered" :key="id" type="button" role="radio" class="psb" :class="{ on: setPicker === id }" :aria-checked="setPicker === id"
          :aria-label="SET_PICKERS[id].label" :data-set-picker="id" @click="chooseSetPicker(id)"
        ><Icon :name="SET_PICKERS[id].icon" :size="16" /></button>
      </div>
      <button type="button" class="cbtn fold" aria-label="Hide the numbers" data-dock-hide @click="emit('hide')"><Icon name="down" :size="16" /></button>
    </div>

    <NumberTray
      v-if="tray" :key="`${exercise.key}:${index}`" :tray="tray" round :style="{ minHeight: has('reps') ? keysHeight : undefined }" data-dock-keys @keydown="tray.onKeydown"
    />
    <div v-else class="pick" :style="{ height: pickHeight }">
      <div v-if="!usePad" class="row cols" data-dock-strips>
        <div v-for="each in specs" :key="each.field" class="col scol">
          <span class="t-capn c3 hint">{{ hintOf(each.field) }}</span>
          <NumberStrip
            ref="strips" :model-value="each.spec.value" :unset="unset(each.field)" :min="each.spec.min" :max="each.spec.max" :step="each.spec.step" :format="formatOf(each.field)"
            :unit="unitOf(each.field)" :typed="each.spec.format" :mark="markOf(each.field)" :label="`${setWord}, ${FIELD_CAPTIONS[each.field]}`" :data-dock-field="each.field"
            @update:model-value="put(each.field, $event)"
          />
        </div>
      </div>

      <div v-else-if="!has('kg')" class="col pcol" data-dock-pad>
        <span class="t-capn c3 hint left">{{ padHint }}</span>
        <EffortPad
          ref="pad" :kg="stands.rir ?? 0" :reps="stands.reps ?? 1" :rir="0" :step="1" :kg-max="spec('rir')?.max ?? SET_DOCK.rirMax" :height="SET_DOCK.pick.height" :last-max="null" :fmt="rirText" flat
          :up-unset="unset('rir')" :reps-unset="unset('reps')"
          label="Reps and RIR" @set="(rir, reps) => { put('rir', rir); put('reps', reps); }"
        />
      </div>

      <div v-else class="row padrow" data-dock-pad>
        <div class="col pcol">
          <span class="t-capn c3 hint left">{{ padHint }}</span>
          <EffortPad
            ref="pad" :kg="stands.kg ?? 0" :reps="stands.reps ?? 1" :rir="mine.rir ?? 0" :step="kgStep" :kg-max="spec('kg')!.max" :height="SET_DOCK.pick.height"
            :last-max="lastMax" :up-unset="unset('kg')" :reps-unset="unset('reps')" :fmt="kgText" label="kg and reps" @set="(kg, reps) => { put('kg', kg); put('reps', reps); }"
          />
        </div>
        <div v-if="has('rir')" class="col scol rcol">
          <span class="t-capn c3 hint">RIR</span>
          <NumberStrip
            ref="rirStrip" :model-value="stands.rir ?? 0" :unset="unset('rir')" :min="0" :max="spec('rir')!.max" :step="1" :format="formatOf('rir')" :mark="markOf('rir')" :label="`${setWord}, RIR`"
            :height="SET_DOCK.pick.height - SET_DOCK.pick.axis" data-dock-field="rir" @update:model-value="put('rir', $event)"
          />
        </div>
      </div>
    </div>

    <div v-if="!tray && has('reps')" class="fast" role="group" aria-label="Fast numbers" :style="{ gridTemplateColumns: columns }" data-dock-fast>
      <template v-for="(row, y) in fast" :key="y">
        <template v-for="(each, x) in row" :key="`${y}-${x}`">
          <button
            v-if="each" type="button" class="chip t-label tnum fb" :class="{ off: each.off }" :aria-disabled="each.off || undefined" :data-fast="each.key"
            @click="pickFast(each)"
          ><span class="fl">{{ each.label }}</span></button>
          <span v-else aria-hidden="true" />
        </template>
      </template>
    </div>

    <div class="row pfoot">
      <button type="button" class="cbtn" aria-label="Back to where it was" data-dock-undo @click="undo"><Icon name="undo" :size="18" /></button>
      <button v-if="!ticked" type="button" class="btn primary t-bodys logb" :disabled="workout.saving" data-dock-log @click="log">
        <Icon name="check" :size="16" :sw="3" /><span class="logt">Log {{ setWord.toLowerCase() }}<span v-if="missing" class="logm" data-dock-missing> · {{ missing }}</span></span>
      </button>
      <button v-else type="button" class="btn primary t-bodys logb" data-dock-done @click="done"><Icon name="check" :size="16" :sw="3" />Done</button>
    </div>
  </div>
</template>

<style scoped>
.tnum { font-variant-numeric: tabular-nums; }
.spanel { gap: var(--space-xs); }
.phead { gap: var(--space-xs); align-items: center; flex-wrap: nowrap; }
/* The exercise and the set, two lines that keep their height whatever they say (cut short, never wrapped). */
.ptitle {
  flex: 1 1 auto; min-width: 0; gap: 0; align-items: stretch; text-align: left; padding: 0; border: 0; background: none; color: var(--text-primary); font: inherit;
}
.pname, .psub { display: block; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fold { margin: -10px -12px -10px 0; }
.pick { flex: none; overflow: hidden; }
.pick > * { height: 100%; }
.cols { gap: var(--space-xs); flex-wrap: nowrap; }
.scol { flex: 1 1 0; min-width: 0; gap: var(--space-2xs); }
.hint { text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.hint.left { text-align: left; }
.padrow { gap: var(--space-xs); flex-wrap: nowrap; align-items: stretch; }
.pcol { flex: 1 1 auto; min-width: 0; gap: var(--space-2xs); }
.rcol { flex: 0 0 64px; justify-content: flex-start; }
/* Fixed columns: a button keeps its width whatever it says (90 kg or 92.5 kg). */
.fast { display: grid; column-gap: var(--space-2xs); row-gap: 0; }
.fb { min-width: 0; width: 100%; padding-inline: var(--space-2xs); }
.fl { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fb.off { opacity: .4; }
.pfoot { gap: var(--space-s); align-items: center; flex-wrap: nowrap; }
.logb { flex: 1 1 auto; min-width: 0; }
.logt { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.logm { font-weight: 400; }
/* At the largest text sizes the fast buttons stay in their grid, the words cut short rather than wrapping. */
html.dt-xl .row.phead, html.dt-xl .row.pfoot, html.dt-xl .row.cols, html.dt-xl .row.padrow { flex-wrap: nowrap; }
</style>
