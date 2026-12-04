<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BottomSheet from "./BottomSheet.vue";
import ExerciseBrowser from "./ExerciseBrowser.vue";
import Icon from "./Icon.vue";
import PageDragList from "./PageDragList.vue";
import TrainingPicks from "./TrainingPicks.vue";
import { isDefaultOrder, orderPages, pageGroups, pageIds, pageRows } from "../lib/cardPages";
import { pickProblem, placePick, type PickSlot } from "../lib/trainingCard";
import { NUMBERS } from "../lib/trainingNumbers";
import { cardPages, pageOrder, resetPageOrder, setPagePlace, setPageShown } from "../state/cardPages";
import { exercises, loadExercises } from "../state/exercises";
import { savePicks, trainingCard } from "../state/trainingCard";
import { closeCardPages, toastError, ui } from "../ui";

/**
 * Picks which pages a swipe card shows, and their order, on Home and on every macros card. Each
 * switch and each move applies at once. The card's first default page (Macros, Weight, Workouts) moves but
 * stays on. A page switched off keeps its place, so switching it back on puts it where it was.
 * A card with groups (Training numbers) lists each group under its name, and pages move within their group.
 * From a cog inside another sheet it opens over that sheet. Training numbers also lists the card's lines (the Big
 * three and Your lifts); Swap or Add a lift opens the exercise library in the sheet, and ← or Back returns.
 */
const open = computed(() => ui.sheet === "card-pages" || (ui.cardPagesOver && ui.sheet !== null));
// The sheet under it closed or changed (a save, a toast's Undo), so this goes with it.
watch(() => ui.sheet, () => { ui.cardPagesOver = false; });
/** The line being picked, while the library shows. */
const picking = ref<{ slot: PickSlot; index: number } | null>(null);
watch(open, (now) => {
  picking.value = null;
  if (now && ui.cardPages === "training") void loadExercises();
});
const card = computed(() => ui.cardPages);
const TITLES = { macros: "Macros card pages", progress: "Progress pages", training: "Training numbers pages" } as const;
const HINTS = {
  macros: "Pick the panels you can swipe to on every macros card, and drag them into order: Home, adding a food and recipes.",
  progress: "Pick the charts you can swipe to on Home, and drag them into the order you swipe through.",
  training: "Pick the charts you can swipe to, and drag them into order within each group. A page shows once it has something to draw.",
} as const;
const title = computed(() => TITLES[card.value]);
const hint = computed(() => HINTS[card.value]);
const ids = computed(() => pageIds(card.value));
const ordered = computed(() => orderPages(ids.value, pageOrder[card.value]));
/** The groups, each its rows in swipe order; a card without groups is one untitled group. */
const groups = computed(() => {
  const byId = new Map(pageRows(card.value).map((row) => [row.id, row]));
  return pageGroups(card.value).map((group) => ({
    title: group.title,
    rows: ordered.value.filter((id) => group.pages.includes(id)).map((id) => byId.get(id)!),
  }));
});
const changed = computed(() => !isDefaultOrder(ids.value, pageOrder[card.value]));

function shown(id: string) {
  return !cardPages[card.value].includes(id);
}
function flip(id: string) {
  setPageShown(card.value, ids.value, id, !shown(id));
}
/** A move within a group goes to the place in the whole list of the page now at that spot in the group. */
function place(rows: readonly { id: string }[], id: string, to: number) {
  setPagePlace(card.value, ids.value, id, ordered.value.indexOf(rows[to].id));
}

const lists = computed(() => ({
  bigThree: trainingCard.data?.bigThree ?? NUMBERS.card.bigThree,
  lifts: (trainingCard.data?.picks ?? []).slice(0, NUMBERS.card.lines),
}));
const pickTitle = computed(() => {
  const now = picking.value;
  if (!now) return "";
  const id = lists.value[now.slot][now.index];
  const name = id ? trainingCard.data?.names[id] ?? exercises.items.find((item) => item.id === id)?.name ?? id : "";
  return name ? `Swap ${name}` : "Add a lift";
});
async function picked(id: string) {
  const now = picking.value;
  if (!now) return;
  const { bigThree, lifts } = lists.value;
  const problem = pickProblem(now.slot, now.index, exercises.items.find((item) => item.id === id), bigThree, lifts);
  if (problem) {
    toastError(problem);
    return;
  }
  picking.value = null;
  const error = await savePicks(now.slot, placePick(now.slot === "bigThree" ? bigThree : lifts, now.index, id));
  if (error) toastError(error);
}
async function removePick(index: number) {
  const error = await savePicks("lifts", lists.value.lifts.filter((_, at) => at !== index));
  if (error) toastError(error);
}
async function resetPicks(slot: PickSlot) {
  const error = await savePicks(slot, []);
  if (error) toastError(error);
}

const said = ref("");
function reset() {
  resetPageOrder(card.value);
  said.value = "Default order";
}
</script>

<template>
  <BottomSheet :open="open" :label="picking ? pickTitle : title" :full="!!picking" :back="picking ? () => (picking = null) : null" @close="closeCardPages">
    <template #header>
      <div class="row hdr">
        <button v-if="picking" type="button" class="cbtn" :aria-label="`Back to ${title}`" @click="picking = null"><Icon name="left" :size="18" /></button>
        <h2 class="t-head grow">{{ picking ? pickTitle : title }}</h2>
        <button v-if="!picking" type="button" class="cbtn" aria-label="Close" @click="closeCardPages"><Icon name="x" :size="18" /></button>
      </div>
    </template>
    <div v-if="picking" class="col body" data-picks-library>
      <ExerciseBrowser title="Exercises" title-id="card-picks-title" :action="lists[picking.slot][picking.index] ? 'swap' : 'add'" bare recent @pick="picked" />
    </div>
    <div v-else class="col body" :data-card-pages-sheet="card">
      <p class="t-capn c2 m0">{{ hint }}</p>
      <template v-for="group in groups" :key="group.title">
        <h3 v-if="group.title" class="t-label c2 m0 sect">{{ group.title }}</h3>
        <PageDragList
          :rows="group.rows"
          :shown="shown"
          :locked="ids[0]"
          :data-page-group="group.title || undefined"
          @toggle="flip"
          @place="(id, to) => place(group.rows, id, to)"
          @said="said = $event"
        />
      </template>
      <TrainingPicks v-if="card === 'training'" @pick="(slot, index) => (picking = { slot, index })" @remove="removePick" @reset="resetPicks" />
      <div v-if="changed" class="row">
        <button type="button" class="btn sm secondary t-label" data-reset-order @click="reset"><Icon name="undo" :size="14" /> Reset order</button>
      </div>
      <p class="sr-only" aria-live="polite">{{ said }}</p>
    </div>
  </BottomSheet>
</template>

<style scoped>
.hdr { gap: var(--space-s); align-items: center; }
.m0 { margin: 0; }
.body { gap: var(--space-s); }
.sect { margin-top: var(--space-xs); }
</style>
