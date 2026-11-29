<script setup lang="ts">
import { computed, ref, watch } from "vue";
import Icon from "./Icon.vue";
import PickChip from "./PickChip.vue";
import { atLocal, clockTime, localDay, startDayLabel, timesProblem } from "../lib/workout";
import { quickTimes, setWorkoutTimes, workout } from "../state/workout";

// The live workout's times, opened from the header's time chip: one line, the start's day and time → "Still going"
// or the time it ended (× takes the end back). A quick workout starts "now"; moving the start back logs one done
// earlier, and an end makes End save it as ending then. On Add exercise before any workout exists (Describe opened
// from Train), the times wait in `quickTimes` and the first exercise starts it with them.
const props = defineProps<{ now: number }>();
const active = computed(() => workout.active ?? quickTimes);

const startDay = ref("");
const startTime = ref("");
const ends = ref<"going" | "at">("going");
const endTime = ref("");
const problem = ref("");

function fill() {
  const current = active.value;
  const started = current.startedAt ?? new Date(props.now).toISOString();
  startDay.value = localDay(started);
  startTime.value = clockTime(started);
  ends.value = current.endedAt ? "at" : "going";
  endTime.value = current.endedAt ? clockTime(current.endedAt) : clockTime(props.now);
  problem.value = "";
}
fill();
watch(() => workout.active?.id, fill);

/** The end is on the start's day, or the next one when its time is earlier (a workout past midnight). */
function endStamp(start: string): string | null {
  const end = atLocal(startDay.value, endTime.value);
  if (!end) return null;
  return Date.parse(end) < Date.parse(start) ? new Date(Date.parse(end) + 86_400_000).toISOString() : end;
}

/** Keeps what was typed when it makes sense; otherwise says why (unless `quiet`) and leaves the workout as it was. */
function apply(quiet = false) {
  const start = atLocal(startDay.value, startTime.value);
  if (!start) return;
  const end = ends.value === "at" ? endStamp(start) : null;
  if (ends.value === "at" && !end) return;
  const why = timesProblem(start, end, Date.now());
  problem.value = quiet ? "" : why ?? "";
  if (!why) setWorkoutTimes(start, end);
}

/** The end chip: a time picked sets the end; × goes back to still going. */
function setEnd(value: string) {
  if (!value) return;
  endTime.value = value;
  ends.value = "at";
  apply();
}
function stillGoing() {
  ends.value = "going";
  apply();
}
function setStart(field: "day" | "time", value: string) {
  if (!value) return;
  if (field === "day") startDay.value = value;
  else startTime.value = value;
  apply();
}

const today = computed(() => localDay(props.now));
const dayLabel = computed(() => startDayLabel(startDay.value, today.value));
const nowTime = () => clockTime(Date.now());
</script>

<template>
  <section v-if="active" class="col times" aria-label="Times" data-workout-times>
    <div class="row strip">
      <PickChip
        type="date" icon="cal" :value="startDay" :label="dayLabel" :max="today" min="2000-01-01" :aria-label="`Day it started: ${dayLabel}`"
        data-start-day @change="setStart('day', $event)"
      />
      <PickChip type="time" :value="startTime" :label="startTime" :aria-label="`Time it started: ${startTime}`" data-start-time @change="setStart('time', $event)" />
      <Icon name="right" :size="16" class="c3 arrow" aria-hidden="true" />
      <span v-if="ends === 'at'" class="row endpair">
        <PickChip type="time" :value="endTime" :label="endTime" tone="set" :aria-label="`Time it ended: ${endTime}`" data-end-time @change="setEnd" />
        <button type="button" class="cbtn clr" aria-label="Still going: clear the end" data-still-going @click="stillGoing"><Icon name="x" :size="14" /></button>
      </span>
      <PickChip
        v-else type="time" value="" label="Still going" :prime="nowTime" tone="quiet" aria-label="Still going. Set when it ended" data-end-time
        @change="setEnd"
      ><span class="live" aria-hidden="true" /><span>Still going</span></PickChip>
    </div>
    <p v-if="problem" class="t-label m0" role="alert" data-times-problem>{{ problem }}</p>
  </section>
</template>

<style scoped>
.m0 { margin: 0; }
.times { gap: var(--space-2xs); }
/* One line under the header: the start's day and time, an arrow, and the end. It wraps only when it must. */
.row.strip { gap: var(--space-xs) var(--space-s); flex-wrap: wrap; min-height: var(--control-hit); }
.row.endpair { gap: var(--space-2xs); flex-wrap: nowrap; }
.arrow { flex: none; }
.live { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--color-action); box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-action) 25%, transparent); }
/* A 30px face in a 44px hit, beside the end time. */
.cbtn.clr { width: var(--control-hit); height: var(--control-hit); margin-left: calc(-1 * var(--space-2xs)); }
</style>
