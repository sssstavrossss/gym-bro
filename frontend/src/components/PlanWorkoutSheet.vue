<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BottomSheet from "./BottomSheet.vue";
import ExerciseBrowser from "./ExerciseBrowser.vue";
import Icon from "./Icon.vue";
import NumberField from "./NumberField.vue";
import NumberTray from "./NumberTray.vue";
import Segmented from "./Segmented.vue";
import SwapList from "./SwapList.vue";
import { editorNote, exerciseAcrossLine, offsOf } from "../lib/across";
import { asOwn } from "../lib/growth";
import type { PlanExercise } from "../lib/plan";
import { clockLabel, kindOfPlan, planName, prescription, scratchKind } from "../lib/plan";
import { loadCaption, loadOptions, readLine, type Load } from "../lib/sideBySide";
import { logNote, logOf, planLog, PLAN_LOGS, sessionMinutes, type PlanLog } from "../lib/workoutLog";
import {
  defaultPrescription,
  estimateMinutes,
  MAX_EXERCISES,
  MAX_NAME,
  movedExercise,
  PLAN_NUMBERS,
  removed,
  prescribedBy,
  restLine,
  sameExercises,
  type PlanNumber,
} from "../lib/planEdit";
import { keyText } from "../lib/numberKeys";
import { pickers } from "../lib/pickers";
import { useFormKeys } from "../lib/useFormKeys";
import { keyboardEntry } from "../lib/viewport";
import { exercises as library, loadExercises } from "../state/exercises";
import { plan, planById, planOfWorkout, savePlanWorkout, setWorkoutLoad } from "../state/plan";
import { acrossWith } from "../state/sideBySide";
import { closePlanChild, closeSheet, toast, toastError, ui } from "../ui";

// Edit a plan workout by hand (docs/training.md, phase 5; README → Edit a plan workout): its exercises in order,
// each one's sets, reps or hold, and rest. Nothing is saved until Save.
const open = computed(() => ui.sheet === "plan-workout");
// The plan holding this workout (one of several, docs/training.md → Several plans).
const owner = computed(() => planOfWorkout(ui.planWorkoutId));
/** A Cardio or Mobility plan's workout: it can be just a name and a usual time, with no exercises. */
const scratch = computed(() => scratchKind(owner.value?.kind));
/** The usual time shows for just the session, and always for a Cardio or Mobility workout. */
const timed = computed(() => log.value === "session" || scratch.value);
const source = computed(() => owner.value?.workouts.find((item) => item.id === ui.planWorkoutId) ?? null);
const list = ref<PlanExercise[]>([]);
/** The exercise showing its steppers and actions; one at a time. */
const openIndex = ref<number | null>(null);
const view = ref<"edit" | "add" | "swap">("edit");
const swapIndex = ref<number | null>(null);
const name = ref("");
/** What this workout logs (docs/training.md → Logging and links): the plan's way, or its own. */
const log = ref<PlanLog>("sets");
/** A just-the-session workout's usual time, as typed. */
const minutesText = ref("");
// Next to other plans (docs/training.md → Plans side by side): with several plans, what it is beside them, read from
// it or set by hand. Not for Mobility.
const ownerKind = computed(() => (owner.value ? kindOfPlan(owner.value) : "gym"));
const loadInfo = computed(() => (owner.value && ui.planWorkoutId ? owner.value.loads?.[ui.planWorkoutId] ?? null : null));
const showLoad = computed(() => plan.plans.length > 1 && !!loadInfo.value && ownerKind.value !== "mobility");
const load = ref<Load>("none");
const loadChoices = computed(() => loadOptions(ownerKind.value, loadInfo.value));
const loadChanged = computed(() => showLoad.value && load.value !== loadInfo.value?.load);
// Sets counted across plans (docs/training.md → Plans side by side → Sets counted across plans): what this workout
// gives up while the plans before it run. What's set here stays as set; the note and each exercise's line say so.
const acrossOffs = computed(() => (owner.value?.across && ui.planWorkoutId ? offsOf(owner.value.across, ui.planWorkoutId) : new Map<string, number>()));
const acrossOthers = computed(() => (owner.value ? acrossWith(owner.value) : ""));
const acrossNote = computed(() => {
  const current = owner.value;
  if (!current?.across || !ui.planWorkoutId) return null;
  const main = planById(current.across.with[0] ?? null);
  return editorNote(current.across, ui.planWorkoutId, { others: acrossOthers.value, main: main ? planName(main) : "Another plan", stationsMain: !!main && kindOfPlan(main) === "hybrid" });
});
const acrossLine = (item: PlanExercise) => exerciseAcrossLine(item.sets, acrossOffs.value.get(item.exerciseId) ?? 0, acrossOthers.value);

// The open exercise's numbers: − and + on each row, and a tap on a number opens the number keys on it (README, *Picking
// a number*).
const form = ref<HTMLElement | null>(null);
const keys = useFormKeys(form);
const onKeys = computed(() => !keyboardEntry.value && pickers().plan === "keys");
const numbersOf = (item: PlanExercise) => PLAN_NUMBERS[measureOf(item.exerciseId)];

function openKeys(item: PlanExercise, at: number) {
  /** The exercise as the keys came to the number: a rep range is pushed from here, so "1" on the way to "12" pulls nothing down. */
  let before = item;
  const now = () => list.value.find((each) => each.exerciseId === item.exerciseId) ?? before;
  const numbers = numbersOf(item);
  keys.open({
    nums: () => numbers.map((num) => ({ ...num, value: num.of(now()), ghost: num.of(now()) })),
    put: (key, value) => {
      const num = numbers.find((each) => each.key === key);
      if (num && value != null) list.value = list.value.map((each) => (each.exerciseId === item.exerciseId ? num.typed(before, value) : each));
    },
    reached: () => (before = now()),
  }, at);
}

/** − and +. The keys stay on the number they are on, which is done being typed first. */
function press(item: PlanExercise, num: PlanNumber, by: 1 | -1) {
  keys.tray?.settle();
  list.value = list.value.map((each) => (each.exerciseId === item.exerciseId ? num.press(each, by) : each));
  keys.tray?.select(keys.tray.at);
}
// The keys belong to the exercise that is open.
watch([openIndex, view], () => keys.close(), { flush: "sync" });

watch(open, (shown) => {
  if (!shown) return;
  keys.close();
  void loadExercises();
  list.value = (source.value?.exercises ?? []).map((item) => ({ ...item }));
  name.value = source.value?.name ?? "";
  log.value = owner.value && source.value ? logOf(owner.value, source.value) : "sets";
  minutesText.value = source.value ? String(sessionMinutes(source.value)) : "";
  load.value = loadInfo.value?.load ?? "none";
  openIndex.value = null;
  view.value = "edit";
  swapIndex.value = null;
});

const byId = computed(() => new Map(library.items.map((item) => [item.id, item])));
const nameOf = (id: string) => byId.value.get(id)?.name ?? id;
const measureOf = (id: string) => prescribedBy(byId.value.get(id)?.measure ?? "weight_reps");
const sets = computed(() => list.value.reduce((sum, item) => sum + item.sets, 0));
const minutes = computed(() => estimateMinutes(list.value, owner.value?.minutes ?? 60));
const summary = computed(() => {
  const count = list.value.length;
  return `${count} ${count === 1 ? "exercise" : "exercises"} · ${sets.value} ${sets.value === 1 ? "set" : "sets"} · ~${minutes.value} min`;
});
/** The name as it will be saved: spaces tidied, empty not allowed. */
const cleanName = computed(() => name.value.trim().replace(/\s+/g, " "));
const renamed = computed(() => !!source.value && cleanName.value !== source.value.name);
const ownerName = computed(() => (owner.value ? planName(owner.value) : "The plan"));
const logLine = computed(() => logNote(ownerName.value, owner.value ? planLog(owner.value) : "sets", log.value));
/** The usual time as a whole number of minutes, or null while the field is blank or out of range. */
const typedMinutes = computed(() => {
  const value = Math.round(Number(minutesText.value));
  return minutesText.value.trim() && value >= 5 && value <= 600 ? value : null;
});
const logChanged = computed(() => !!owner.value && !!source.value && log.value !== logOf(owner.value, source.value));
const minutesChanged = computed(() => timed.value && !!source.value && typedMinutes.value !== null && typedMinutes.value !== sessionMinutes(source.value));
const edited = computed(() => !!source.value && (renamed.value || logChanged.value || minutesChanged.value || !sameExercises(list.value, source.value.exercises)));
const changed = computed(() => edited.value || loadChanged.value);
const canSave = computed(() =>
  changed.value && (list.value.length > 0 || scratch.value) && cleanName.value.length > 0 && (!timed.value || typedMinutes.value !== null) && !plan.saving,
);
const title = computed(() => {
  if (view.value === "add") return "Add exercise";
  if (view.value === "swap" && swapIndex.value != null) return `Swap ${nameOf(list.value[swapIndex.value]?.exerciseId ?? "")}`;
  return source.value ? `Edit ${source.value.name}` : "Edit workout";
});
/** In a circuit (a Hyrox station round) there's no rest between exercises: the line says it's a circuit instead. */
const inCircuit = (index: number) => !!list.value[index]?.superset || !!list.value[index + 1]?.superset;
const line = (item: PlanExercise, index: number) =>
  [prescription(item), item.format ? `Circuit, ${clockLabel(item).replace(/^For/, "for")}` : inCircuit(index) ? "Circuit" : restLine(item.restSeconds)].join(" · ");

function update(index: number, next: PlanExercise) {
  list.value = list.value.map((item, at) => (at === index ? next : item));
}

function move(index: number, by: -1 | 1) {
  // First, or a number half typed is put back on the exercise as it was before the move, with its old place in a circuit.
  keys.close();
  list.value = movedExercise(list.value, index, by);
  openIndex.value = index + by;
}

function remove(index: number) {
  const name = nameOf(list.value[index].exerciseId);
  list.value = removed(list.value, index);
  openIndex.value = null;
  toast(`Removed ${name}`);
}

function add(id: string) {
  const item = byId.value.get(id);
  if (!item || !owner.value) return;
  if (list.value.some((each) => each.exerciseId === id)) {
    toastError(`${item.name} is already in this workout.`);
    return;
  }
  list.value = [...list.value, defaultPrescription(item, owner.value)];
  openIndex.value = list.value.length - 1;
  view.value = "edit";
}

function startSwap(index: number) {
  swapIndex.value = index;
  view.value = "swap";
}

/** The new exercise keeps the sets and rest; a hold or a lift takes its own kind of target. */
function swapTo(id: string) {
  const index = swapIndex.value;
  const item = byId.value.get(id);
  if (index == null || !item || !owner.value) return;
  const before = list.value[index];
  if (list.value.some((each, at) => at !== index && each.exerciseId === id)) {
    toastError(`${item.name} is already in this workout.`);
    return;
  }
  const fresh = defaultPrescription(item, owner.value);
  const sameKind = measureOf(before.exerciseId) === prescribedBy(item.measure);
  // A swap stays in its circuit, with the circuit's rest.
  const circuit = { superset: before.superset, format: before.format, minutes: before.minutes, ...(inCircuit(index) ? { restSeconds: before.restSeconds } : {}) };
  update(index, sameKind ? { ...asOwn(before), exerciseId: id } : { ...fresh, sets: before.sets, ...circuit });
  toast(`Swapped ${nameOf(before.exerciseId)} for ${item.name}`);
  view.value = "edit";
  swapIndex.value = null;
}

async function save() {
  const current = source.value;
  if (!current || !canSave.value) return;
  const way = logChanged.value || minutesChanged.value
    ? { log: log.value, sessionMinutes: minutesChanged.value ? typedMinutes.value : undefined }
    : undefined;
  let error = edited.value ? await savePlanWorkout(current.id, list.value, renamed.value ? cleanName.value : undefined, way) : null;
  if (!error && loadChanged.value) error = await setWorkoutLoad(current.id, load.value);
  if (error) {
    toastError(error);
    return;
  }
  closePlanChild();
  toast(`Saved ${cleanName.value}`);
}

function back() {
  view.value = "edit";
  swapIndex.value = null;
}
</script>

<template>
  <BottomSheet :open="open" :label="title" full :back="keys.tray ? keys.done : view !== 'edit' ? back : ui.planReturn ? closePlanChild : null" @close="closeSheet">
    <template #header>
      <div v-if="view !== 'edit'" class="row hdr">
        <button type="button" class="cbtn" :aria-label="`Back to ${source?.name ?? 'the workout'}`" @click="back"><Icon name="left" :size="18" /></button>
        <h2 class="t-head m0 grow">{{ title }}</h2>
      </div>
      <div v-else class="row hdr">
        <!-- Opened from the plan's sheet: back to it. -->
        <button v-if="ui.planReturn" type="button" class="cbtn" aria-label="Back to the plan" data-plan-back @click="closePlanChild"><Icon name="left" :size="18" /></button>
        <span class="col grow g2">
          <h2 class="t-head m0">{{ title }}</h2>
          <span class="t-capn c2" data-plan-workout-summary>{{ summary }}</span>
        </span>
        <button type="button" class="cbtn" aria-label="Close" @click="closeSheet"><Icon name="x" :size="18" /></button>
      </div>
    </template>

    <ExerciseBrowser v-if="view === 'add'" title="Exercises" title-id="plan-add-title" action="add" recent @pick="add" />
    <SwapList v-else-if="view === 'swap' && swapIndex != null" :key="list[swapIndex].exerciseId" :exercise-id="list[swapIndex].exerciseId" @pick="swapTo" />

    <div v-else ref="form" class="col body" data-plan-workout-editor>
      <label class="field row">
        <span class="t-label c2">Name</span>
        <input v-model="name" class="t-body grow nfield" type="text" :maxlength="MAX_NAME" autocomplete="off" enterkeyhint="done" aria-label="Workout name" data-no-autofocus data-plan-workout-name @focus="keys.close" />
      </label>
      <section class="col g8" data-plan-workout-log>
        <h3 class="t-label c2 m0">What to log</h3>
        <Segmented v-model="log" label="What to log" :options="PLAN_LOGS" />
        <span class="t-capn c2 note2" data-plan-workout-log-note>{{ logLine }}</span>
      </section>
      <section v-if="showLoad && loadInfo" class="col g8" data-plan-workout-load>
        <h3 class="t-label c2 m0">Next to other plans</h3>
        <Segmented v-model="load" label="Next to other plans" :options="loadChoices" />
        <span class="t-capn c2 note2" data-plan-workout-load-read>{{ readLine(loadInfo, load) }}</span>
        <span class="t-capn c3">{{ loadCaption(ownerKind) }}</span>
      </section>
      <div v-if="timed" class="row frow" data-plan-workout-minutes @click.capture="keys.close()">
        <span class="t-body c2 grow">Usual time</span>
        <span class="field t-body mfield"><NumberField v-model="minutesText" class="bare grow t-body" dial="session.minutes" label="Usual time in minutes" :min="5" :max="600" /><span class="c2">min</span></span>
      </div>
      <p v-if="log === 'session'" class="t-capn c2 m0">The exercises stay here as a guide. Log it asks only for the time and how it felt.</p>
      <p v-if="!list.length && scratch" class="t-label c2 m0" data-plan-workout-empty>No exercises needed. Add some if you want a guide.</p>
      <p v-else-if="!list.length" class="t-label c2 m0" data-plan-workout-empty>No exercises yet. Add the first one, then set its sets, reps and rest.</p>
      <p v-else-if="log === 'sets'" class="t-capn c2 m0">Changes apply from the next time you start this workout.<template v-if="owner?.split !== 'custom'"> Remaking the plan from its answers puts back the suggested exercises.</template></p>
      <div v-if="acrossNote" class="row well anote" data-plan-workout-across>
        <Icon name="layers" :size="16" class="c2 aicon" />
        <span class="col grow g2">
          <span class="t-label">{{ acrossNote.title }}</span>
          <span class="t-capn c2">{{ acrossNote.sub }}</span>
        </span>
      </div>
      <ol class="col list" aria-label="Exercises">
        <li v-for="(item, index) in list" :key="item.exerciseId" class="card inset pe" :data-plan-exercise="item.exerciseId" :data-open="openIndex === index ? '' : undefined">
          <button type="button" class="row phead" :aria-expanded="openIndex === index" @click="openIndex = openIndex === index ? null : index">
            <span class="col grow g2">
              <span class="t-body pname">{{ nameOf(item.exerciseId) }}</span>
              <span class="t-capn c2" data-plan-exercise-line>{{ line(item, index) }}</span>
              <span v-if="acrossLine(item)" class="t-capn c1" data-plan-exercise-across>{{ acrossLine(item) }}</span>
            </span>
            <Icon name="down" :size="16" class="c3 chev" :class="{ flip: openIndex === index }" />
          </button>

          <div v-if="openIndex === index" class="col pbody">
            <div v-for="(num, at) in numbersOf(item)" :key="num.key" class="row stepper">
              <span class="t-label c2 grow">{{ num.spoken ?? num.name }}</span>
              <span class="row steps">
                <button type="button" class="cbtn" :aria-label="num.less" :disabled="num.of(item) <= num.min" @click="press(item, num, -1)"><Icon name="minus" :size="16" /></button>
                <button
                  v-if="onKeys" type="button" class="t-ns val pick" :class="{ keyed: keys.on(num.key) }" :aria-label="`${num.spoken ?? num.name}, ${keyText(num, num.of(item))}, change`"
                  :data-number="num.key" @click="openKeys(item, at)"
                ><span :aria-live="keys.on(num.key) ? 'off' : 'polite'">{{ keys.shown(num.key, keyText(num, num.of(item))) }}</span></button>
                <span v-else class="t-ns val" aria-live="polite" :data-number="num.key">{{ keyText(num, num.of(item)) }}</span>
                <button type="button" class="cbtn" :aria-label="num.more" :disabled="num.of(item) >= num.max" @click="press(item, num, 1)"><Icon name="plus" :size="16" /></button>
              </span>
            </div>
            <div class="row acts">
              <button type="button" class="cbtn" :aria-label="`Move ${nameOf(item.exerciseId)} up`" :disabled="index === 0" @click="move(index, -1)"><Icon name="down" :size="18" class="flip" /></button>
              <button type="button" class="cbtn" :aria-label="`Move ${nameOf(item.exerciseId)} down`" :disabled="index === list.length - 1" @click="move(index, 1)"><Icon name="down" :size="18" /></button>
              <span class="row ends">
                <button type="button" class="cbtn" :aria-label="`Swap ${nameOf(item.exerciseId)}`" data-plan-swap @click="startSwap(index)"><Icon name="swap" :size="18" /></button>
                <button type="button" class="cbtn" :aria-label="`Remove ${nameOf(item.exerciseId)}`" :disabled="list.length <= 1 && !scratch" @click="remove(index)"><Icon name="trash" :size="18" /></button>
              </span>
            </div>
          </div>
        </li>
      </ol>
      <button type="button" class="btn sm secondary t-label addbtn" :disabled="list.length >= MAX_EXERCISES" @click="view = 'add'"><Icon name="plus" :size="14" /> Exercise</button>
    </div>

    <template v-if="view === 'edit'" #footer>
      <NumberTray v-if="keys.tray" :tray="keys.tray" form="row" data-plan-keys @keydown="keys.onKeydown" @done="keys.done" />
      <button v-else type="button" class="btn primary block t-bodys" :disabled="!canSave" data-plan-workout-save @click="save">Save workout</button>
    </template>
  </BottomSheet>
</template>

<style scoped>
.m0 { margin: 0; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.c1 { color: var(--text-primary); }
/* Sets counted across plans: what this workout gives up while the main plan runs, as a note. */
.anote { gap: var(--space-s); flex-wrap: nowrap; align-items: center; padding: var(--space-s) var(--space-m); }
.aicon { flex: none; }
.row.hdr { gap: var(--space-s); flex-wrap: nowrap; }
.body { gap: var(--space-m); padding-top: var(--space-s); }
.list { list-style: none; margin: 0; padding: 0; gap: var(--space-s); }
.pe { padding: 0 var(--space-m); }
.pe .phead { width: 100%; min-height: var(--control-hit); padding-block: var(--space-s); gap: var(--space-s); background: none; border: 0; color: inherit; text-align: left; flex-wrap: nowrap; }
.pname { overflow-wrap: anywhere; }
.chev { flex: none; transition: transform .15s; }
.flip { transform: rotate(180deg); }
.pbody { gap: var(--space-s); padding-bottom: var(--space-m); }
/* As the plan setup's time stepper: at the largest text size the buttons and value move under the label together. */
.stepper { gap: var(--space-s); flex-wrap: wrap; }
.pe .steps { gap: var(--space-s); flex-wrap: nowrap; flex: none; margin-inline-start: auto; }
/* Wide enough for "10:00", so every row's buttons line up. */
.val { min-width: calc(var(--control-hit) * 1.6); text-align: center; font-variant-numeric: tabular-nums; white-space: nowrap; }
/* A number that opens the keys: a full hit area in the row's height, and a dotted line under it says it can be tapped. */
.val.pick { min-height: var(--control-hit); margin-block: calc((1.2941rem - var(--control-hit)) / 2); padding: 0; border: 0; border-radius: var(--radius-m); background: none; color: inherit; }
.val.pick span { text-decoration: underline dotted var(--color-border-strong); text-decoration-thickness: 2px; text-underline-offset: 5px; }
.val.pick.keyed { box-shadow: inset 0 0 0 1.5px var(--color-action); }
.val.pick.keyed span { text-decoration: none; }
.pe .acts { gap: var(--space-s); flex-wrap: nowrap; }
.pe .acts .ends { gap: var(--space-s); margin-left: auto; flex-wrap: nowrap; }
.addbtn { align-self: flex-start; }
.g8 { gap: var(--space-xs); }
/* Two lines kept, so switching the way doesn't move the exercises (DESIGN.md → no layout jumps). */
.note2 { min-height: calc(2 * 1.4em); }
.frow { gap: var(--space-xs); flex-wrap: nowrap; align-items: center; min-height: var(--control-hit); }
.mfield { display: flex; align-items: center; gap: var(--space-xs); width: 7.5em; flex: none; }
.mfield :deep(input), .mfield :deep(.npick) { text-align: right; }
.field .nfield { min-width: 0; text-align: right; }
.body .field.row { flex-wrap: nowrap; gap: var(--space-s); }
</style>
