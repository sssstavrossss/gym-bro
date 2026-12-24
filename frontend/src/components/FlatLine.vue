<script setup lang="ts">
// The line under a lift's chart when it isn't moving up, or while something is being tried for it (docs/training.md →
// Stuck lifts). Nothing otherwise.
import { computed, ref, watch } from "vue";
import StallIcon from "./StallIcon.vue";
import { shortName } from "../lib/exercisePicker";
import { keptText, overLine, overTitle, sentence, tryingDetail, tryingText } from "../lib/liftTries";
import { changeSince, detailText, flagged, readText, type Read } from "../lib/plateau";
import { trainingNumbers } from "../state/behind";
import { exercises } from "../state/exercises";
import { plan } from "../state/plan";
import { answerLift, tryOf } from "../state/plateau";
import { openStuckLift, toastError } from "../ui";

const props = defineProps<{ exerciseId: string; read: Read | undefined; /** There was a new best since then. */ best?: boolean }>();
const tried = computed(() => tryOf(props.exerciseId));
const over = computed(() => tried.value?.state === "over");
const title = computed(() => (!tried.value ? readText(props.read) : over.value ? overTitle(tried.value) : sentence(tryingText(tried.value))));
const line = computed(() => {
  if (!tried.value) return detailText(props.read, props.best);
  if (!over.value) return tryingDetail(tried.value);
  return overLine(trainingNumbers.value ? changeSince(trainingNumbers.value, props.exerciseId, tried.value.from) : null);
});
const nameOf = (id: string) => exercises.items.find((item) => item.id === id)?.name ?? id;
const short = () => shortName(nameOf(props.exerciseId)) || nameOf(props.exerciseId);
/** What it asked and what was answered: it says so in the same room, until you leave or Undo makes it ask again. */
const held = ref<{ title: string; asked: string; done: string } | null>(null);
watch(over, (asks) => { if (asks) held.value = null; });
watch(() => props.exerciseId, () => { held.value = null; });
async function answer(kind: "keep" | "back") {
  const done = kind === "back" ? "back to how it was" : keptText(tried.value!, nameOf(tried.value!.swapTo ?? props.exerciseId));
  held.value = { title: title.value, asked: line.value, done: sentence(done) };
  const failed = await answerLift(props.exerciseId, { answer: kind }, `${short()}: ${done}`);
  if (failed === null) return;
  held.value = null;
  if (failed) toastError(failed);
}
</script>

<template>
  <div v-if="held || title" class="row well fline" :class="{ over: held || over }" data-flat-line :data-kind="read?.kind">
    <StallIcon :kind="read && readText(read) ? read.kind : 'flat'" :size="18" :sw="2.2" class="c2 ic" />
    <span class="col grow g2">
      <span class="t-label">{{ held?.title ?? title }}</span>
      <span v-if="held" class="t-capn c2 both"><span class="off" aria-hidden="true">{{ held.asked }}</span><span>{{ held.done }}</span></span>
      <span v-else class="t-capn c2">{{ line }}</span>
    </span>
    <span v-if="held || over" class="row g8 ends" :class="{ off: held }">
      <button type="button" class="btn sm secondary t-label" :disabled="plan.saving" data-go-back @click="answer('back')">Go back</button>
      <button type="button" class="btn sm primary t-label" :disabled="plan.saving" data-keep @click="answer('keep')">Keep it</button>
    </span>
    <button v-else-if="tried || flagged(read)" type="button" class="btn sm secondary t-label" data-what-to-try @click="openStuckLift(exerciseId)">
      {{ tried ? "Change" : "What to try" }}
    </button>
  </div>
</template>

<style scoped>
.g2 { gap: var(--space-2xs); min-width: 0; }
.g8 { gap: var(--space-s); }
/* As tall as a row with a button in it. */
.fline { gap: var(--space-s); flex-wrap: nowrap; align-items: center; padding: var(--space-s) var(--space-m); min-height: calc(var(--control-hit) + 2 * var(--space-s)); }
.ic { flex: none; }
.over { flex-wrap: wrap; }
.both { display: grid; }
.both > * { grid-area: 1 / 1; }
.off { visibility: hidden; }
.over > .grow { flex-basis: calc(100% - 40px); }
.ends { flex-basis: 100%; justify-content: flex-end; }
html.dt-xl .fline { flex-wrap: wrap; }
</style>
