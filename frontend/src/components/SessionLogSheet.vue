<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BottomSheet from "./BottomSheet.vue";
import Icon from "./Icon.vue";
import NumberField from "./NumberField.vue";
import Segmented from "./Segmented.vue";
import { addDays, todayInZone } from "../lib/dates";
import { kindOfPlan, planBadgeKind, planName } from "../lib/plan";
import { distanceExercise, hardNote, isBike, logWell, targetOf, weeksNow, withPending } from "../lib/runWeeks";
import { NUMBERS } from "../lib/trainingNumbers";
import { shortDay } from "../lib/workout";
import { EFFORT_OPTIONS, effortOf, SESSION_BACK_DAYS, sessionDayLabel, sessionMinutes, type EffortPick } from "../lib/workoutLog";
import { planById } from "../state/plan";
import { planNext } from "../state/sideBySide";
import { deviceTimeZone } from "../state/profile";
import { logSession, pendingForPlans, startPlanWorkout, unlogSession, workout } from "../state/workout";
import { closeSheet, openWorkout, toast, toastError, ui } from "../ui";

// Log it (docs/training.md, Logging and links; README → Just the session): a plan workout that logs just the session,
// from Up next. Its day, how long it took, how it felt and a note; Save at the bottom. Nothing takes focus on open,
// so a phone's keyboard comes up only when the note is tapped.
const open = computed(() => ui.sheet === "session-log");
const owner = computed(() => planById(ui.sessionLogPlanId));
const next = computed(() => {
  if (!owner.value) return null;
  return planNext(owner.value, workout.pending.flatMap((draft) => (draft.plan ? [draft.plan] : [])));
});
const today = ref(todayInZone(deviceTimeZone()));
const day = ref(today.value);
const minutes = ref("");
const km = ref("");
const effort = ref<EffortPick>("");
const notes = ref("");
const saving = ref(false);

watch(open, (shown) => {
  if (!shown) return;
  today.value = todayInZone(deviceTimeZone());
  day.value = today.value;
  minutes.value = next.value ? String(usual.value) : "";
  km.value = "";
  effort.value = "";
  notes.value = "";
});

const kind = computed(() => {
  const plan = owner.value;
  const id = next.value?.workout.id;
  return (plan && id && plan.kinds?.[id]) || (plan ? planBadgeKind(kindOfPlan(plan)) : "strength");
});
// A written Cardio plan's weeks (docs/training.md → The plan library → Weeks): this week's time to start with, and
// what the session is in a well; Hard says the week can be done again.
const weeks = computed(() => (owner.value ? weeksNow(owner.value, pendingForPlans.value) : null));
const target = computed(() => (next.value ? targetOf(next.value.workout, weeks.value) : null));
const life = computed(() => ({ bike: ui.sessionLogBike }));
const bike = computed(() => !!next.value && isBike(next.value.workout.name, life.value));
const usual = computed(() => target.value?.minutes ?? (next.value ? sessionMinutes(next.value.workout) : 0));
const well = computed(() => (target.value && next.value ? logWell(target.value, next.value.workout.name, bike.value) : ""));
const sub = computed(() => {
  if (!owner.value || !next.value) return "";
  return `${planName(owner.value)}${target.value && weeks.value ? ` · week ${weeks.value.week}` : ""} · ~${usual.value} min`;
});
const hard = computed(() => (weeks.value && Number(effort.value) >= NUMBERS.runWeeks.hardEffort ? hardNote(weeks.value) : ""));
/** A run's or a ride's distance, optional: the exercise it's saved on, or null for anything else. */
const distanceId = computed(() => (next.value ? distanceExercise(next.value.workout.name, life.value) : null));
const distance = computed(() => (km.value.trim() ? Number(km.value) : null));
const distanceOk = computed(() => distance.value === null || (Number.isFinite(distance.value) && distance.value > 0 && distance.value <= 200));
const dayLabel = computed(() => sessionDayLabel(day.value, today.value, shortDay, addDays(today.value, -1)));
const earliest = computed(() => addDays(today.value, -SESSION_BACK_DAYS));
const length = computed(() => Number(minutes.value));
const canSave = computed(() => !!next.value && Number.isFinite(length.value) && length.value >= 5 && length.value <= 600 && distanceOk.value && !saving.value);

/** " · week 3 done, week 4 next" or " · all 9 weeks done", as the save moves the weeks on. */
function movedLine(): string {
  const before = weeks.value;
  if (!before) return "";
  const after = withPending(before, 1);
  if (after.finished && !before.finished) return ` · all ${before.of} weeks done`;
  return after.week > before.week ? ` · week ${before.week} done, week ${after.week} next` : "";
}

async function save() {
  const current = next.value;
  if (!current || !canSave.value) return;
  saving.value = true;
  const moved = movedLine();
  const km = distanceId.value && distance.value ? { exerciseId: distanceId.value, km: distance.value } : null;
  const result = await logSession(current, kind.value, { date: day.value, minutes: length.value, effort: effortOf(effort.value), notes: notes.value, distance: km });
  saving.value = false;
  if ("error" in result) {
    toastError(result.error);
    return;
  }
  closeSheet();
  toast(`${current.workout.name} done · ${result.waiting ? "it goes when you're online" : `${length.value} min${km ? ` · ${km.km} km` : ""}${moved}`}`, {
    label: "Undo",
    run: () => {
      void unlogSession(result.id).then((ok) => { if (!ok) toastError("Couldn't undo. Try again when you're online."); });
    },
  });
}

/** Every set this time: the workout starts as a plan workout does. */
function everySet() {
  const current = next.value;
  if (!current || workout.active) return;
  startPlanWorkout(current);
  openWorkout();
}
</script>

<template>
  <BottomSheet :open="open" :label="next?.workout.name ?? 'Log it'" @close="closeSheet">
    <template #header>
      <div class="row hdr">
        <span class="col grow g2">
          <h2 class="t-head m0" data-session-title>{{ next?.workout.name }}</h2>
          <span class="t-capn c2">{{ sub }}</span>
        </span>
        <button type="button" class="cbtn" aria-label="Close" @click="closeSheet"><Icon name="x" :size="18" /></button>
      </div>
    </template>
    <div class="col body" data-session-log>
      <p v-if="well" class="well t-capn c2 m0 runwell" data-session-well>{{ well }}</p>
      <div class="frow">
        <span class="t-body c2 grow">Day</span>
        <button type="button" class="cbtn" aria-label="Day before" :disabled="day <= earliest" @click="day = addDays(day, -1)"><Icon name="left" :size="16" /></button>
        <span class="t-label dayl tnum" data-session-day>{{ dayLabel }}</span>
        <button type="button" class="cbtn" aria-label="Day after" :disabled="day >= today" @click="day = addDays(day, 1)"><Icon name="right" :size="16" /></button>
      </div>
      <div class="frow">
        <span class="t-body c2 grow">Time</span>
        <span class="field t-body mfield"><NumberField v-model="minutes" class="bare grow t-body" dial="session.minutes" label="Minutes" :min="5" :max="600" /><span class="c2">min</span></span>
      </div>
      <div v-if="distanceId" class="col g4" data-session-distance>
        <div class="frow">
          <span class="t-body c2 grow">Distance · optional</span>
          <span class="field t-body mfield"><NumberField v-model="km" class="bare grow t-body" dial="session.km" label="Distance in km" inputmode="decimal" :min="0.1" :max="200" :invalid="!distanceOk" data-no-autofocus /><span class="c2">km</span></span>
        </div>
        <span class="t-capn c3">With a distance, the 6-week review compares your pace.</span>
      </div>
      <section class="col g8">
        <h3 class="t-label c2 m0">How did it feel? · optional</h3>
        <Segmented v-model="effort" label="How did it feel?" :options="EFFORT_OPTIONS" data-session-effort />
        <!-- Hard's line keeps its room, empty, so picking Hard doesn't push the note down. -->
        <span v-if="weeks && !weeks.finished" class="t-capn c3 swap">
          <span data-session-hard>{{ hard }}</span>
          <span class="ghost" aria-hidden="true">{{ hardNote(weeks) }}</span>
        </span>
      </section>
      <label class="col g4">
        <span class="t-label c2">Note · optional</span>
        <input v-model="notes" class="field t-body" type="text" maxlength="2000" autocomplete="off" enterkeyhint="done" data-no-autofocus data-session-note />
      </label>
      <button v-if="!workout.active" type="button" class="linkbtn t-label" data-session-every-set @click="everySet">Log every set instead</button>
    </div>
    <template #footer>
      <button type="button" class="btn primary block t-bodys" :disabled="!canSave" data-session-save @click="save"><Icon name="check" :size="16" /> Save</button>
    </template>
  </BottomSheet>
</template>

<style scoped>
.m0 { margin: 0; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.g4 { gap: var(--space-xs); }
.g8 { gap: var(--space-s); }
.hdr { gap: var(--space-s); flex-wrap: nowrap; }
.body { gap: var(--space-m); }
.frow { display: flex; align-items: center; gap: var(--space-xs); min-height: var(--control-hit); }
/* The day keeps one width, so the arrows don't move as it changes. */
.dayl { min-width: 9.5em; text-align: center; }
.mfield { display: flex; align-items: center; gap: var(--space-xs); width: 7.5em; }
.mfield :deep(input), .mfield :deep(.npick) { text-align: right; }
.runwell { padding: var(--space-s) var(--space-m); }
.swap { display: grid; }
.swap > * { grid-area: 1 / 1; }
.ghost { visibility: hidden; }
.linkbtn { align-self: flex-start; min-height: var(--control-hit); padding: 0; background: none; border: 0; color: var(--color-action); }
</style>
