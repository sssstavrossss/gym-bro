<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BottomSheet from "./BottomSheet.vue";
import Icon from "./Icon.vue";
import NumberField from "./NumberField.vue";
import Segmented from "./Segmented.vue";
import { addDays, todayInZone } from "../lib/dates";
import { kindOfPlan, planBadgeKind, planName, upNext } from "../lib/plan";
import { shortDay } from "../lib/workout";
import { EFFORT_OPTIONS, effortOf, SESSION_BACK_DAYS, sessionDayLabel, sessionMinutes, type EffortPick } from "../lib/workoutLog";
import { planById } from "../state/plan";
import { deviceTimeZone } from "../state/profile";
import { logSession, startPlanWorkout, unlogSession, workout } from "../state/workout";
import { closeSheet, openWorkout, toast, toastError, ui } from "../ui";

// Log it (docs/training.md, Logging and links; README → Just the session): a plan workout that logs just the session,
// from Up next. Its day, how long it took, how it felt and a note; Save at the bottom. Nothing takes focus on open,
// so a phone's keyboard comes up only when the note is tapped.
const open = computed(() => ui.sheet === "session-log");
const owner = computed(() => planById(ui.sessionLogPlanId));
const next = computed(() => {
  if (!owner.value) return null;
  return upNext(owner.value, workout.pending.flatMap((draft) => (draft.plan ? [draft.plan] : [])));
});
const today = ref(todayInZone(deviceTimeZone()));
const day = ref(today.value);
const minutes = ref("");
const effort = ref<EffortPick>("");
const notes = ref("");
const saving = ref(false);

watch(open, (shown) => {
  if (!shown) return;
  today.value = todayInZone(deviceTimeZone());
  day.value = today.value;
  minutes.value = next.value ? String(sessionMinutes(next.value.workout)) : "";
  effort.value = "";
  notes.value = "";
});

const kind = computed(() => {
  const plan = owner.value;
  const id = next.value?.workout.id;
  return (plan && id && plan.kinds?.[id]) || (plan ? planBadgeKind(kindOfPlan(plan)) : "strength");
});
const sub = computed(() => (owner.value && next.value ? `${planName(owner.value)} · ~${sessionMinutes(next.value.workout)} min` : ""));
const dayLabel = computed(() => sessionDayLabel(day.value, today.value, shortDay, addDays(today.value, -1)));
const earliest = computed(() => addDays(today.value, -SESSION_BACK_DAYS));
const length = computed(() => Number(minutes.value));
const canSave = computed(() => !!next.value && Number.isFinite(length.value) && length.value >= 5 && length.value <= 600 && !saving.value);

async function save() {
  const current = next.value;
  if (!current || !canSave.value) return;
  saving.value = true;
  const result = await logSession(current, kind.value, { date: day.value, minutes: length.value, effort: effortOf(effort.value), notes: notes.value });
  saving.value = false;
  if ("error" in result) {
    toastError(result.error);
    return;
  }
  closeSheet();
  toast(`${current.workout.name} done · ${result.waiting ? "it goes when you're online" : `${length.value} min`}`, {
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
      <section class="col g8">
        <h3 class="t-label c2 m0">How did it feel? · optional</h3>
        <Segmented v-model="effort" label="How did it feel?" :options="EFFORT_OPTIONS" data-session-effort />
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
.linkbtn { align-self: flex-start; min-height: var(--control-hit); padding: 0; background: none; border: 0; color: var(--color-action); }
</style>
