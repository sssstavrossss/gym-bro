<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import Icon from "./Icon.vue";
import Segmented from "./Segmented.vue";
import { COPY_DAY, dayLine, type CopyDayRow } from "../lib/copyDay";
import { photoUrl } from "../lib/exercises";
import type { MenuSection } from "./PopMenu.vue";
import { exercises as library } from "../state/exercises";
import { exerciseItem } from "../state/workout";
import { copyDayIn, copyDaySections, copyDaysLoading, copying, doneCopyDays, loadCopyDays, planCopyDays } from "../state/copyDay";
import { plan } from "../state/plan";

// Copy a day (README, *Logging a workout*), in an empty live workout: the last days done and the plan's days, a tap
// each, so a workout done before (or the plan's) needn't be built again exercise by exercise (state/copyDay.ts).
// More days… asks the sheet to open the rest as a menu.
const emit = defineEmits<{ menu: [anchor: Element, sections: MenuSection[]] }>();
onMounted(loadCopyDays);

const nameOf = (id: string) => exerciseItem(id)?.name ?? id;
type Tab = "done" | "plan";
const tab = ref<Tab>(doneCopyDays.value.length || !planCopyDays.value.length ? "done" : "plan");
const planLabel = computed(() => (plan.plans.length > 1 ? "Your plans" : "Your plan"));
const tabs = computed(() => [{ value: "done" as Tab, label: "Done before" }, { value: "plan" as Tab, label: planLabel.value }]);
const both = computed(() => doneCopyDays.value.length > 0 && planCopyDays.value.length > 0);
const showing = computed<Tab>(() => (both.value ? tab.value : planCopyDays.value.length && !doneCopyDays.value.length ? "plan" : "done"));
const list = computed(() => (showing.value === "plan" ? planCopyDays.value : doneCopyDays.value).slice(0, COPY_DAY.shown));
const moreDone = computed(() => showing.value === "done" && doneCopyDays.value.length > COPY_DAY.shown);
const shown = computed(() => doneCopyDays.value.length > 0 || planCopyDays.value.length > 0 || copyDaysLoading.value);
const faces = (day: CopyDayRow) => day.exercises.slice(0, COPY_DAY.faces).map((id) => ({ id, src: exerciseItem(id)?.images && library.photos ? photoUrl(library.photos, id, 0) : "" }));
</script>

<template>
  <section v-if="shown" class="col copy" aria-labelledby="copy-day-h" data-copy-day>
    <div class="row chead">
      <Icon name="copy" :size="16" class="c2" />
      <h3 id="copy-day-h" class="t-label m0 grow">Copy a day</h3>
      <Segmented v-if="both" v-model="tab" size="compact" label="Copy from" :options="tabs" />
      <span v-else-if="showing === 'plan'" class="t-capn c2">{{ planLabel }}</span>
    </div>
    <p class="t-capn c2 m0">Its exercises and sets come in, with numbers from your last time.</p>
    <ul class="days">
      <li v-for="day in list" :key="`${day.kind}-${day.id}`">
        <button type="button" class="row dayrow" :disabled="copying" :aria-label="`Copy ${day.name}${day.when ? `, ${day.when}` : ''}: ${day.exercises.length} exercises`" :data-copy-row="day.id" @click="copyDayIn(day)">
          <span class="faces" aria-hidden="true">
            <span v-for="(face, k) in faces(day)" :key="face.id" class="face" :style="{ zIndex: COPY_DAY.faces - k }"><img v-if="face.src" :src="face.src" alt="" loading="lazy" /></span>
          </span>
          <span class="col grow g2 min0">
            <span class="t-bodys ell">{{ day.name }}<span v-if="day.when" class="t-capn c2"> · {{ day.when }}</span></span>
            <span class="t-capn c2 ell">{{ dayLine(day.exercises, nameOf) }}</span>
          </span>
          <span class="t-capn c2 tnum">{{ day.exercises.length }}</span>
        </button>
      </li>
      <li v-if="copyDaysLoading" class="t-capn c3 dayrow">Finding your last days…</li>
    </ul>
    <button v-if="moreDone" type="button" class="row more t-label c2" data-copy-more @click="emit('menu', $event.currentTarget as Element, copyDaySections(COPY_DAY.shown))">
      More days… <Icon name="right" :size="14" />
    </button>
  </section>
</template>

<style scoped>
.m0 { margin: 0; }
.min0 { min-width: 0; }
.ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tnum { font-variant-numeric: tabular-nums; }
.copy { margin: var(--space-m) 0 0; padding: var(--space-m); gap: var(--space-s); border-radius: var(--radius-l, 16px); background: var(--color-surface-2); }
.chead { gap: var(--space-s); align-items: center; min-height: var(--control-s, 30px); }
.days { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.dayrow {
  width: 100%; gap: var(--space-s); align-items: center; padding: var(--space-s) 0; min-height: 56px; border: 0; border-top: 1px solid var(--color-border);
  background: none; color: inherit; text-align: left; font: inherit;
}
.days li:first-child .dayrow { border-top: 0; }
.faces { display: flex; flex: none; width: 64px; }
.face { width: 30px; height: 30px; border-radius: 50%; overflow: hidden; background: var(--color-surface); border: 2px solid var(--color-surface-2); margin-right: -12px; position: relative; }
.face img { width: 100%; height: 100%; object-fit: cover; }
.more { gap: var(--space-2xs); align-items: center; border: 0; background: none; padding: 0; min-height: var(--control-hit); align-self: flex-start; font: inherit; }
</style>
