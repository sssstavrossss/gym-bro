<script setup lang="ts">
import { computed } from "vue";
import Icon from "./Icon.vue";
import PickChip from "./PickChip.vue";
import { clockTime, localDay, pastMinutes, startDayLabel } from "../lib/workout";
import { setPastTimes, workout } from "../state/workout";

// When a workout logged afterwards was done (README, *Logging a workout*): one line, "Done [day] [Add times]", the
// times optional; with them it's "Done [day] [18:00] → [19:05] ×" and the line under it says how long it took. The
// line under is always there, so nothing moves as times come and go.
const draft = computed(() => workout.past?.draft ?? null);
const today = computed(() => localDay(Date.now()));
const from = computed(() => (draft.value?.startedAt ? clockTime(draft.value.startedAt) : ""));
const to = computed(() => (draft.value?.endedAt ? clockTime(draft.value.endedAt) : ""));
const under = computed(() => pastMinutes(draft.value?.startedAt ?? null, draft.value?.endedAt ?? null)
  || (from.value ? "Add when it ended" : "Times are optional. With them, History shows how long it took."));

/** An hour on from "HH:MM", round the clock. */
function hourOn(time: string): string {
  const [h, m] = time.split(":").map(Number);
  const total = (h * 60 + m + 60) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}
/** Another day keeps the times of day. */
function setDay(value: string) {
  const current = draft.value;
  if (!current || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value > today.value) return;
  const [start, end] = [from.value, to.value];
  current.date = value;
  if (start) setPastTimes(start, end || null);
}
function setFrom(value: string) {
  if (value) setPastTimes(value, to.value || hourOn(value));
}
function setTo(value: string) {
  if (value && from.value) setPastTimes(from.value, value);
}
</script>

<template>
  <div v-if="draft" class="col when" data-past-times>
    <div class="row wline">
      <span class="t-label c2">Done</span>
      <PickChip type="date" icon="cal" :value="draft.date" :label="startDayLabel(draft.date, today)" :max="today" min="2000-01-01" aria-label="Day of the workout" @change="setDay" />
      <template v-if="from">
        <PickChip type="time" :value="from" :label="from" aria-label="Time it started" data-past-from @change="setFrom" />
        <Icon name="right" :size="14" class="c3" />
        <PickChip type="time" :value="to" :label="to || 'End'" :tone="to ? 'set' : 'need'" aria-label="Time it ended" data-past-to @change="setTo" />
        <button type="button" class="cbtn" aria-label="No times" data-past-no-times @click="setPastTimes(null, null)"><Icon name="x" :size="14" /></button>
      </template>
      <PickChip v-else type="time" icon="clock" value="" label="Add times" tone="quiet" prime="18:00" aria-label="Time it started" data-past-add-times @change="setFrom" />
    </div>
    <span class="t-capn c3 tnum" data-past-minutes>{{ under }}</span>
  </div>
</template>

<style scoped>
.when { gap: 2px; }
/* The chips keep to one line; past the phone's width the times wrap under the day. */
.wline { gap: var(--space-xs); align-items: center; min-height: var(--control-hit); }
.tnum { font-variant-numeric: tabular-nums; }
</style>
