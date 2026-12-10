<script setup lang="ts">
import { computed } from "vue";
import Icon from "./Icon.vue";
import { LINE_COLORS } from "../lib/linesChart";
import type { PickSlot } from "../lib/trainingCard";
import { NUMBERS } from "../lib/trainingNumbers";
import { exercises } from "../state/exercises";
import { profile } from "../state/profile";
import { trainingCard } from "../state/trainingCard";

/**
 * The Training numbers pages sheet's lines (README → Training numbers on Home): the Big three, each in the colour its
 * line has on the card, with Swap. Picking opens the library in the sheet (CardPagesSheet); Reset goes back to the
 * defaults (squat, bench, deadlift).
 */
const emit = defineEmits<{
  /** Pick an exercise for a place. */
  pick: [slot: PickSlot, index: number];
  reset: [slot: PickSlot];
}>();

const data = computed(() => trainingCard.data);
const bigThree = computed(() => data.value?.bigThree ?? NUMBERS.card.bigThree);
const nameOf = (id: string) => data.value?.names[id] ?? exercises.items.find((item) => item.id === id)?.name ?? id;
const own = computed(() => ({ bigThree: !!profile.saved?.bigThree?.length }));
const sections = computed(() => [
  { slot: "bigThree" as const, title: "Big three", ids: bigThree.value, hint: own.value.bigThree ? "" : "Squat, bench press and deadlift" },
]);
</script>

<template>
  <div class="col picks" data-training-picks>
    <section v-for="section in sections" :key="section.slot" class="col" :data-picks="section.slot">
      <div class="row head">
        <h3 class="t-label c2 m0 grow">{{ section.title }} lines</h3>
        <button
          v-if="own[section.slot]" type="button" class="btn sm secondary t-label hb"
          :aria-label="`Reset ${section.title} lines`" data-picks-reset @click="emit('reset', section.slot)"
        >
          <Icon name="undo" :size="14" /> Reset
        </button>
      </div>
      <p class="t-capn c2 m0 hint">{{ section.hint || "Picked by you" }}</p>
      <div v-for="(id, index) in section.ids" :key="id" class="row pick" :data-pick="id">
        <!-- At the largest text size the row wraps: the buttons go under the name, the colour stays with it. -->
        <span class="who">
          <span class="sw" :style="{ background: LINE_COLORS[index] }" aria-hidden="true" />
          <span class="t-body name">{{ nameOf(id) }}</span>
        </span>
        <button type="button" class="btn sm secondary t-label" :aria-label="`Swap ${nameOf(id)}`" data-pick-swap @click="emit('pick', section.slot, index)">
          <Icon name="swap" :size="14" /> Swap
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.m0 { margin: 0; }
.picks { gap: var(--space-m); margin-top: var(--space-xs); }
.picks section { gap: 0; }
/* The heading row stays as tall as the heading whether or not Reset shows. */
.head { align-items: center; min-height: var(--control-chip); }
.hb { margin-block: calc((var(--control-chip) - var(--control-hit)) / 2); }
.hint { margin-bottom: var(--space-xs); }
.pick { align-items: center; justify-content: flex-end; gap: var(--space-s); min-height: var(--control-hit); }
.who { display: flex; align-items: center; gap: var(--space-s); flex: 1 1 auto; min-width: 0; }
.pick + .pick { border-top: 1px solid var(--color-border); }
.sw { width: 10px; height: 10px; border-radius: 50%; flex: none; }
.name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
