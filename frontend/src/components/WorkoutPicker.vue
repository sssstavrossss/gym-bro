<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import Icon from "./Icon.vue";
import { useBack } from "../back";
import {
  DAY_MUSCLES, inferDay, PICKER_DAYS, PICKER_FILTER, PICKER_KIT, PICKER_MUSCLES, pickerResults, pickerTitle, shortName, type PickerDay, type PickerFilter,
  type PickerStart,
} from "../lib/exercisePicker";
import { photoUrl } from "../lib/exercises";
import { holdLift } from "../lib/holdLift";
import type { DraftExercise } from "../lib/workout";
import { exercises as library } from "../state/exercises";
import { doneExercises, exerciseItem, loadHistory, workoutHistory } from "../state/workout";

// The picker over the workout (README *Logging a workout* → *Picker*): the Exercise tool and the timeline's + Add
// open it for that place, so the workout is never left. It sits where the tools are, over the bottom of the
// timeline; typing sits it on the keyboard with the filters folded away. A tap adds the exercise; held, it lifts out
// and the picker gets out of the way while it's carried onto the timeline (the tools do the carrying).
/**
 * describe: Describe is on, so ✨ opens it from here as it does from Add exercise.
 * carrying: one of its exercises is on its way to the timeline; the picker stays (the finger's events come from it)
 * but can't be seen.
 * start: the filters it opens on (the tray page's ⌕, `trayFilter`), or all of it as it was left (back from Describe);
 * the day read from the workout otherwise.
 */
const props = defineProps<{ exercises: readonly DraftExercise[]; before: string | null; describe?: boolean; carrying?: boolean; start?: PickerStart }>();
const emit = defineEmits<{ pick: [string]; close: []; describe: []; carry: [exerciseId: string, x: number, y: number, touch: boolean] }>();
useBack(() => true, () => emit("close"));

const root = ref<HTMLElement | null>(null);
const grid = ref<HTMLElement | null>(null);
/** All of it as it is now, to open it the same way again (WorkoutSheet keeps it on its trail behind Describe). */
function kept(): PickerStart {
  return { filter: { ...filter }, limit: limit.value, scroll: grid.value?.scrollTop ?? 0 };
}
defineExpose({ kept });
const search = ref<HTMLInputElement | null>(null);
const inferred = computed(() => inferDay(props.exercises.map((each) => exerciseItem(each.exerciseId))));
const chosenDay = ref<PickerDay | null>(null);
const filter = reactive<PickerFilter>({ ...PICKER_FILTER });
watch(inferred, (day) => { if (!chosenDay.value) filter.day = day; }, { immediate: true });
if (props.start) {
  Object.assign(filter, props.start.filter);
  // A day other than the one read from the workout is picked, as a tap on its chip would.
  if (props.start.filter.day && props.start.filter.day !== inferred.value) chosenDay.value = props.start.filter.day;
}
function chooseDay(day: PickerDay) {
  chosenDay.value = day === inferred.value ? null : day;
  filter.day = day;
  filter.muscle = "";
}
function toggle<K extends "muscle" | "kit" | "from">(key: K, value: PickerFilter[K]) {
  filter[key] = (filter[key] === value ? "" : value) as PickerFilter[K];
}

const done = doneExercises;
const have = computed(() => new Set(props.exercises.map((each) => each.exerciseId)));
const results = computed(() => pickerResults(library.items, filter, done.value, have.value));
const STEP = 24;
const limit = ref(props.start?.limit ?? STEP);
watch(() => [filter.query, filter.day, filter.muscle, filter.kit, filter.from], () => { limit.value = STEP; });
const beforeName = computed(() => {
  const at = props.before ? props.exercises.find((each) => each.key === props.before) : null;
  return at ? shortName(exerciseItem(at.exerciseId)?.name ?? "") || null : null;
});
const title = computed(() => pickerTitle(filter, results.value.length, beforeName.value));
const nameOf = (id: string) => exerciseItem(id)?.name ?? id;
const photo = (id: string) => (exerciseItem(id)?.images && library.photos ? photoUrl(library.photos, id, 0) : "");
/** Photos that failed to load (none in development, or offline before they were kept). */
const broken = reactive(new Set<string>());

// ---- Typing: the filters fold away and the picker sits on the keyboard ----
const typing = ref(false);
function onFocus() {
  typing.value = true;
}
function onBlur() {
  // After the tap that moved focus has landed, so a cell tapped under the field isn't moved by the filters coming back.
  window.setTimeout(() => { if (document.activeElement !== search.value) typing.value = false; }, 0);
}
/** Scrolling the results puts the keyboard away, so they get the room back. */
function gridScroll() {
  if (typing.value) search.value?.blur();
}

// ---- Holding an exercise: it lifts out, to be dropped where it goes on the timeline ----
/** A touch longer than the tools' hold: the grid scrolls under the same finger. */
const pressing = ref("");
let lifted = false;
const hold = holdLift<string>({
  ms: 300,
  pressing: (id) => { pressing.value = id ?? ""; },
  lift: (id, x, y, touch) => {
    lifted = true;
    search.value?.blur();
    emit("carry", id, x, y, touch);
  },
});
function press(id: string, event: PointerEvent) {
  if (props.carrying) return;
  lifted = false;
  hold.press(id, event);
}
function tapCell(id: string) {
  if (hold.tap()) emit("pick", id);
}
/** Once it's lifted the finger carries it: the grid under it mustn't scroll. Set up front, so the browser waits on it. */
function noScroll(event: TouchEvent) {
  if (props.carrying || lifted) event.preventDefault();
}

// ---- Size: one height whatever it lists, from the bottom of the tools up to under the sheet's header ----
// What sits at the top of the workout and has to stay readable (the times card and what it says, Describe's note)
// counts as header while it's in view.
const HEADER_LIKE = "[data-workout-times], [data-describe-unmatched]";
const height = ref(0);
let bodyEl: Element | null = null;
let bodySizer: ResizeObserver | null = null;
function measure() {
  const el = root.value;
  const body = el?.closest(".sheet")?.querySelector(".sheet-body");
  if (!el || !body) return;
  watchBody(body);
  const bottom = el.getBoundingClientRect().bottom;
  let top = body.getBoundingClientRect().top;
  for (const each of body.querySelectorAll(HEADER_LIKE)) top = Math.max(top, each.getBoundingClientRect().bottom);
  height.value = Math.max(160, Math.min(window.innerHeight * 0.72, bottom - top - 8));
}
/** The times card opened or closed, or the workout scrolled under it: measured again. */
function watchBody(body: Element) {
  if (body === bodyEl) return;
  unwatchBody();
  bodyEl = body;
  body.addEventListener("scroll", measure, { passive: true });
  if (typeof ResizeObserver !== "undefined" && body.firstElementChild) {
    bodySizer = new ResizeObserver(() => measure());
    bodySizer.observe(body.firstElementChild);
  }
}
function unwatchBody() {
  bodyEl?.removeEventListener("scroll", measure);
  bodySizer?.disconnect();
  bodyEl = null;
  bodySizer = null;
}
watch(typing, () => void nextTick(measure));
onMounted(() => {
  if (workoutHistory.state === "idle") void loadHistory();
  measure();
  // Back as it was left: as far down the list.
  if (props.start?.scroll) void nextTick(() => { if (grid.value) grid.value.scrollTop = props.start?.scroll ?? 0; });
  window.addEventListener("resize", measure);
  window.visualViewport?.addEventListener("resize", measure);
  window.visualViewport?.addEventListener("scroll", measure);
  root.value?.focus({ preventScroll: true });
  root.value?.addEventListener("touchmove", noScroll, { passive: false });
});
onBeforeUnmount(() => {
  window.removeEventListener("resize", measure);
  window.visualViewport?.removeEventListener("resize", measure);
  window.visualViewport?.removeEventListener("scroll", measure);
  root.value?.removeEventListener("touchmove", noScroll);
  unwatchBody();
  hold.stop();
});
function keydown(event: KeyboardEvent) {
  if (event.key !== "Escape") return;
  event.stopPropagation();
  emit("close");
}
</script>

<template>
  <div
    ref="root" class="picker col" :class="{ typing, carrying }" :style="height ? { height: `${height}px` } : undefined"
    role="dialog" aria-label="Add exercise" tabindex="-1" data-workout-picker @keydown="keydown"
  >
    <div class="row phead">
      <label class="field row grow psearch">
        <Icon name="search" :size="16" class="c2" />
        <input
          ref="search" v-model="filter.query" class="t-label grow" type="search" :placeholder="`Search all ${library.items.length} exercises`" aria-label="Search exercises"
          autocomplete="off" enterkeyhint="search" data-no-autofocus @focus="onFocus" @blur="onBlur" @keydown.enter="search?.blur()"
        />
        <button v-if="filter.query" type="button" class="clr c2" aria-label="Clear search" @click="filter.query = ''"><Icon name="x" :size="16" /></button>
      </label>
      <button v-if="describe" type="button" class="cbtn" aria-label="Describe a workout" data-describe-workout @click="emit('describe')"><Icon name="sparkle" :size="18" /></button>
      <button type="button" class="cbtn" aria-label="Close the picker" data-picker-close @click="emit('close')"><Icon name="down" :size="18" /></button>
    </div>
    <div v-show="!typing" class="col filters">
      <div class="frow" role="group" aria-label="Day">
        <span class="t-capn c3 flbl">Day</span>
        <button
          v-for="each in PICKER_DAYS" :key="each.id" type="button" class="chip t-label" :class="{ on: filter.day === each.id }"
          :aria-pressed="filter.day === each.id" :aria-label="each.id === inferred ? `${each.label}, from the workout` : undefined" :data-picker-day="each.id"
          @click="chooseDay(each.id)"
        ><span>{{ each.label }}</span><Icon v-if="each.id === inferred" name="sparkle" :size="12" /></button>
      </div>
      <div class="frow" role="group" aria-label="Muscle">
        <span class="t-capn c3 flbl">Muscle</span>
        <button
          v-for="each in PICKER_MUSCLES" :key="each.id" type="button" class="chip t-label" :class="{ on: filter.muscle === each.id, day: DAY_MUSCLES[filter.day].includes(each.id) }"
          :aria-pressed="filter.muscle === each.id" :data-picker-muscle="each.id" @click="toggle('muscle', each.id)"
        >{{ each.label }}</button>
      </div>
      <div class="frow" role="group" aria-label="Kit">
        <span class="t-capn c3 flbl">Kit</span>
        <button
          v-for="each in PICKER_KIT" :key="each.id" type="button" class="chip t-label" :class="{ on: filter.kit === each.id }"
          :aria-pressed="filter.kit === each.id" :data-picker-kit="each.id" @click="toggle('kit', each.id)"
        >{{ each.label }}</button>
      </div>
      <div class="frow" role="group" aria-label="From">
        <span class="t-capn c3 flbl">From</span>
        <button type="button" class="chip t-label" :class="{ on: filter.from === 'done' }" :aria-pressed="filter.from === 'done'" data-picker-from="done" @click="toggle('from', 'done')">Done before</button>
        <button type="button" class="chip t-label" :class="{ on: filter.from === 'new' }" :aria-pressed="filter.from === 'new'" data-picker-from="new" @click="toggle('from', 'new')">New to you</button>
      </div>
    </div>
    <p class="t-capn c2 m0 ptitle" data-picker-title>{{ title }} <span class="c3">· tap to add</span></p>
    <!-- A press in the grid keeps the search focused: were it to blur, the filters would come back under the finger
         and move the cell from under it before the tap lands (WebKit). Scrolling still puts the keyboard away. -->
    <div ref="grid" class="grid" data-picker-results @mousedown.prevent @scroll.passive="gridScroll" @touchmove.passive="gridScroll">
      <button
        v-for="item in results.slice(0, limit)" :key="item.id" type="button" class="pcell" :aria-label="`Add ${nameOf(item.id)}`"
        :class="{ pressing: pressing === item.id }" :data-picker-item="item.id"
        @pointerdown="press(item.id, $event)" @click="tapCell(item.id)" @contextmenu.prevent
      >
        <span class="ph">
          <img v-if="photo(item.id) && !broken.has(item.id)" :src="photo(item.id)" alt="" draggable="false" loading="lazy" @error="broken.add(item.id)" />
          <span class="plus"><Icon name="plus" :size="10" :sw="3" /></span>
        </span>
        <span class="t-capn lbl">{{ shortName(item.name) || item.name }}</span>
      </button>
      <p v-if="!results.length" class="t-label c2 m0 none">{{ filter.muscle || filter.kit || filter.from ? "Nothing matches. Try fewer filters." : "Nothing matches." }}</p>
      <button v-if="results.length > limit" type="button" class="btn sm secondary t-label more" @click="limit += STEP">Show more</button>
    </div>
  </div>
</template>

<style scoped>
.m0 { margin: 0; }
/* Over the tools, its bottom on theirs; typing, it goes down onto the keyboard over Discard and End. */
.picker {
  position: absolute; left: 0; right: 0; bottom: calc(100% + var(--space-m) + 8px); z-index: 3; box-sizing: border-box;
  gap: var(--space-xs); padding: var(--space-s); border-radius: var(--radius-l);
  background: var(--color-float, var(--color-surface)); box-shadow: var(--d-float); outline: none;
  animation: picker-in .22s cubic-bezier(.2, .8, .2, 1); -webkit-user-select: none; user-select: none; -webkit-touch-callout: none;
}
.picker.typing { bottom: 0; }
/* Carrying one of its exercises: out of sight and out of the way, still there for the finger's events. */
.picker.carrying { opacity: 0; transform: translateY(16px); pointer-events: none; transition: opacity .15s, transform .15s; }
@keyframes picker-in { from { opacity: 0; transform: translateY(32px); } }
@media (prefers-reduced-motion: reduce) { .picker { animation: none; } }
.phead { gap: var(--space-xs); flex-wrap: nowrap; align-items: center; flex: none; }
.psearch { min-width: 0; }
.psearch input[type="search"]::-webkit-search-cancel-button { -webkit-appearance: none; }
.clr { display: grid; place-items: center; width: var(--control-hit); height: var(--control-hit); margin-right: calc(-1 * var(--space-m)); border: 0; background: none; }
.cbtn { flex: none; }
.filters { gap: 0; flex: none; }
/* Each row scrolls sideways on its own, edge to edge in the panel; the chips' 44px hits touch row to row. */
.frow {
  display: flex; align-items: center; gap: var(--space-2xs); overflow-x: auto; scrollbar-width: none; flex: none;
  margin: 0 calc(-1 * var(--space-s)); padding: 0 var(--space-s);
}
.frow::-webkit-scrollbar { display: none; }
.frow .chip { flex: none; white-space: nowrap; }
.frow .chip.day:not(.on) { color: var(--text-primary); }
.flbl { flex: none; width: 4.4em; } /* grows with the text size, so the longest (Muscle) never runs into its chips */
.ptitle { flex: none; padding-top: var(--space-2xs); }
.grid {
  flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none;
  display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); grid-auto-rows: max-content; align-content: start; gap: var(--space-xs) 0;
  /* max-content rows: more rows than fit would otherwise shrink to their minimum, and a clipped name's is 0 */
}
.grid::-webkit-scrollbar { display: none; }
.pcell {
  display: grid; justify-items: center; align-content: start; gap: var(--space-2xs); min-width: 0; min-height: var(--control-hit);
  padding: var(--space-xs) var(--space-2xs); border: 0; background: none; color: var(--text-primary); font: inherit; touch-action: pan-y;
}
.ph { position: relative; transition: transform .3s cubic-bezier(.2, .8, .2, 1); width: 48px; height: 48px; border-radius: 50%; background: var(--color-surface-2); box-shadow: 0 0 0 1.5px var(--color-border-strong); }
/* Held: the photo sinks a little over the hold, so it's clear it's about to lift. */
.pcell.pressing .ph { transform: scale(.9); }
.ph img { width: 100%; height: 100%; border-radius: 50%; object-fit: cover; pointer-events: none; }
.plus {
  position: absolute; right: -3px; bottom: -3px; display: grid; place-items: center; width: 18px; height: 18px; border-radius: 50%;
  background: var(--color-action); color: var(--color-on-action); box-shadow: 0 0 0 2px var(--color-float, var(--color-surface));
}
.lbl { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-secondary); letter-spacing: -.01em; }
.none { grid-column: 1 / -1; padding: var(--space-m) 0; text-align: center; }
.more { grid-column: 1 / -1; justify-self: center; margin-top: var(--space-s); }
</style>
