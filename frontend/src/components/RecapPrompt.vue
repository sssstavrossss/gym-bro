<script setup lang="ts">
import { computed, ref, watch } from "vue";
import Icon from "./Icon.vue";
import { addMonths, monthKey, todayIso } from "../lib/dates";
import { offeredOn } from "../lib/monthRecap";
import { profile } from "../state/profile";
import { latestRecap, latestWords, loadLatestRecap } from "../state/recap";
import { openRecap } from "../ui";

/** Last month's recap, on Home in the first week of a month. ✕ hides that month's on this device; Progress keeps it. */
const KEY = "gymbro-recap-dismissed";
const emit = defineEmits<{ shown: [boolean] }>();
function read(): string | null {
  try { return localStorage.getItem(KEY); } catch { return null; }
}
const dismissed = ref(read());
const today = computed(() => profile.weight?.asOf || todayIso());
const month = computed(() => addMonths(monthKey(today.value), -1));
const offered = computed(() => offeredOn(today.value) && dismissed.value !== month.value);
const show = computed(() => offered.value && latestRecap.value?.month === month.value && latestWords.value?.home != null);
watch([offered, month], () => {
  if (offered.value && latestRecap.value?.month !== month.value) void loadLatestRecap();
}, { immediate: true });

function dismiss() {
  dismissed.value = month.value;
  try { localStorage.setItem(KEY, month.value); } catch { /* still hidden for this visit */ }
}
/** Home's suggestion stack needs to know whether this card shows. */
watch(show, (value) => emit("shown", value), { immediate: true });
</script>

<template>
  <section v-if="show" class="card outline mr" aria-labelledby="mr-h" data-recap-prompt>
    <div class="grid">
      <span class="disc ic" aria-hidden="true"><Icon name="cal" :size="16" /></span>
      <div class="col grow txt">
        <p id="mr-h" class="t-bodys m0">Your {{ latestWords!.name }}</p>
        <span class="t-label c2 tnum">{{ latestWords!.home }}</span>
      </div>
      <button type="button" class="btn sm primary t-label go" :aria-label="`See your ${latestWords!.name}`" data-recap-see @click="openRecap">See</button>
      <button type="button" class="cbtn x" :aria-label="`Dismiss your ${latestWords!.name}`" @click="dismiss"><Icon name="x" :size="16" /></button>
    </div>
  </section>
</template>

<style scoped>
/* The same layout as the recalculate prompt: one row on a phone, the button under the text in a narrow column. */
.mr { container-type: inline-size; }
.grid { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; grid-template-areas: "ic txt go x"; align-items: center; column-gap: var(--space-m); row-gap: var(--space-s); }
@container (max-width: 340px) {
  .grid { grid-template-columns: auto minmax(0, 1fr) auto; grid-template-areas: "ic txt x" ". go go"; }
  .go { justify-self: start; }
}
.m0 { margin: 0; }
.ic { grid-area: ic; }
.txt { grid-area: txt; min-width: 0; gap: 1px; }
.go { grid-area: go; }
.x { grid-area: x; color: var(--text-secondary); margin: calc((var(--control-s) - var(--control-hit)) / 2); }
</style>
