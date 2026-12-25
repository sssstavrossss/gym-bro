<script setup lang="ts">
import { computed } from "vue";
import { todayInZone } from "../lib/dates";
import { blockNote, dayNames, dayWords, eachMinutes, mobilityLine, planKindOf, splitLabel, WEEKDAYS, weekdayOf, workoutLine, type PlanPreview } from "../lib/plan";
import { exercises } from "../state/exercises";
import { deviceTimeZone } from "../state/profile";
import { startingDays } from "../state/sideBySide";

// What a plan makes, before it starts: its split and block, the week, and each workout with its days and exercises. The
// days are the ones Train will have, from the first of them to come (README → The plan on Train).
// New plan and Explore → Plans show it. New plan has its day picker right above, so it leaves out the week's strip.
const props = withDefaults(defineProps<{ preview: PlanPreview; weekdays: number[]; minutes: number; strip?: boolean; lighterWeek?: boolean }>(), { strip: true, lighterWeek: true });

const nameOf = (id: string) => exercises.items.find((item) => item.id === id)?.name ?? id;
const today = computed(() => todayInZone(deviceTimeZone()));
const coming = computed(() => {
  const { split, workouts, loads } = props.preview;
  const made = { kind: planKindOf(split), weekdays: props.weekdays, workouts: workouts.map((item, at) => ({ ...item, load: loads?.[at] ?? "none" })) };
  return startingDays(made, today.value).filter((day) => !day.out);
});
const daysOf = (id: string) => dayNames([...new Set(coming.value.filter((day) => day.workout.id === id).map((day) => weekdayOf(day.date)))].sort((a, b) => a - b));
const week = computed(() => WEEKDAYS.map((day, index) => {
  const on = props.weekdays.includes(index);
  const name = coming.value.find((item) => weekdayOf(item.date) === index)?.workout.name;
  return { day, on, label: `${day}, ${on ? name ?? "training day" : "rest day"}` };
}));
</script>

<template>
  <div class="col g16">
    <dl class="gstats">
      <div><dt class="t-capn c2">Split</dt><dd class="t-bodys">{{ splitLabel(preview.split) }}</dd></div>
      <div><dt class="t-capn c2">Block</dt><dd class="t-bodys">{{ preview.blockWeeks }} weeks</dd></div>
      <div><dt class="t-capn c2">Each</dt><dd class="t-bodys">~{{ eachMinutes(preview.workouts, minutes) }} min</dd></div>
    </dl>
    <ol v-if="strip" class="wkstrip" aria-label="Your week" data-plan-week>
      <li v-for="day in week" :key="day.day" class="wkday" :data-state="day.on ? 'planned' : 'rest'">
        <span class="wkdisc t-bodys" aria-hidden="true">{{ day.day[0] }}</span>
        <span class="sr-only">{{ day.label }}</span>
      </li>
    </ol>
    <ol class="list nws">
      <li v-for="item in preview.workouts" :key="item.id" class="col nw" :data-plan-new-workout="item.name">
        <span class="row pwhead"><span class="t-bodys grow">{{ item.name }}</span><span class="t-label c2">{{ workoutLine(item) }}</span></span>
        <span class="t-capn c2" data-plan-new-days>{{ daysOf(item.id) || "From week 2" }}<span v-if="item.id === coming[0]?.workout.id" class="wnext" data-plan-new-first> · First, {{ dayWords(coming[0].date, today) }}</span></span>
        <span v-if="item.exercises.length" class="t-capn c3 names">{{ item.exercises.map((exercise) => nameOf(exercise.exerciseId)).join(" · ") }}</span>
        <span v-if="mobilityLine(item)" class="t-capn c3">{{ mobilityLine(item) }}</span>
      </li>
    </ol>
    <p class="t-capn c2 m0" data-plan-block-note>{{ blockNote(preview, lighterWeek) }}</p>
  </div>
</template>

<style scoped>
.m0 { margin: 0; }
.g16 { gap: var(--space-m); }
.list { list-style: none; margin: 0; padding: 0; }
/* The workouts, one under the other with a line between. */
.nws { display: flex; flex-direction: column; }
.nw { gap: var(--space-2xs); padding: var(--space-s) 0; min-width: 0; }
.nws > li + li { border-top: 1px solid var(--color-border); }
.row.pwhead { gap: 0 var(--space-s); flex-wrap: wrap; }
.pwhead > .grow { flex-shrink: 0; }
.names { overflow-wrap: anywhere; }
.wnext { color: var(--color-action); }
</style>
