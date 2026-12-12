<script setup lang="ts">
import { ref, watch } from "vue";
import Segmented from "./Segmented.vue";
import type { DraftWorkout } from "../lib/workout";
import { EFFORT_OPTIONS, effortOf, effortPick, type EffortPick } from "../lib/workoutLog";
import { changeDone } from "../state/workout";
import { toast, toastError } from "../ui";

// How it felt and a note, on Workout done (docs/training.md, Logging and links): both optional, nothing picked to
// start with, saved as they're made (a tap, shown by the pill itself; the note when it's left, with a toast). The note never takes focus by itself.
const props = defineProps<{ draft: DraftWorkout }>();

const effort = ref<EffortPick>(effortPick(props.draft.effort));
const notes = ref(props.draft.notes ?? "");
watch(() => props.draft.id, () => {
  effort.value = effortPick(props.draft.effort);
  notes.value = props.draft.notes ?? "";
});

async function pick(value: EffortPick) {
  const was = props.draft.effort ?? null;
  // A second tap on the one picked takes it back.
  const next = effortOf(value) === was ? null : effortOf(value);
  effort.value = effortPick(next);
  const error = await changeDone(props.draft, { effort: next });
  if (error) {
    effort.value = effortPick(was);
    toastError(error);
    return;
  }
}

async function saveNote() {
  const text = notes.value.trim() || null;
  if (text === (props.draft.notes ?? null)) return;
  const error = await changeDone(props.draft, { notes: text });
  if (error) toastError(error);
  else toast(text ? "Note saved" : "Note removed");
}
</script>

<template>
  <section class="col g8" aria-labelledby="done-felt" data-done-feel>
    <h3 id="done-felt" class="t-label c2 m0">How did it feel? · optional</h3>
    <Segmented :model-value="effort" label="How did it feel?" :options="EFFORT_OPTIONS" data-done-effort @update:model-value="pick" />
    <input
      v-model="notes" class="field t-body" type="text" maxlength="2000" autocomplete="off" enterkeyhint="done" aria-label="Note" placeholder="Note · optional"
      data-no-autofocus data-done-note @change="saveNote" @keydown.enter="($event.target as HTMLInputElement).blur()"
    />
  </section>
</template>

<style scoped>
.m0 { margin: 0; }
.g8 { gap: var(--space-s); }
</style>
