<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BottomSheet from "./BottomSheet.vue";
import Icon from "./Icon.vue";
import PageDragList from "./PageDragList.vue";
import { isDefaultOrder, orderPages, pageGroups, pageIds, pageRows } from "../lib/cardPages";
import { cardPages, pageOrder, resetPageOrder, setPagePlace, setPageShown } from "../state/cardPages";
import { closeCardPages, ui } from "../ui";

/**
 * Picks which pages a swipe card shows, and their order, on Home and on every macros card. Each
 * switch and each move applies at once. The card's first default page (Macros, Weight, Workouts) moves but
 * stays on. A page switched off keeps its place, so switching it back on puts it where it was.
 * A card with groups (Training numbers) lists each group under its name, and pages move within their group.
 * From a cog inside another sheet it opens over that sheet.
 */
const open = computed(() => ui.sheet === "card-pages" || (ui.cardPagesOver && ui.sheet !== null));
// The sheet under it closed or changed (a save, a toast's Undo), so this goes with it.
watch(() => ui.sheet, () => { ui.cardPagesOver = false; });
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

const said = ref("");
function reset() {
  resetPageOrder(card.value);
  said.value = "Default order";
}
</script>

<template>
  <BottomSheet :open="open" :label="title" @close="closeCardPages">
    <template #header>
      <div class="row hdr">
        <h2 class="t-head grow">{{ title }}</h2>
        <button type="button" class="cbtn" aria-label="Close" @click="closeCardPages"><Icon name="x" :size="18" /></button>
      </div>
    </template>
    <div class="col body" :data-card-pages-sheet="card">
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
