<script setup lang="ts">
import { computed } from "vue";
import Icon from "./Icon.vue";
import { bodyOf, endedToast, followLine, lifeCard, lifeIcon, shownEvents, type LifeEntry } from "../lib/life";
import { planName } from "../lib/plan";
import { endLifeEvent, life, saveLife } from "../state/life";
import { plan as plans } from "../state/plan";
import { openLife, toast, toastError } from "../ui";

/**
 * Life happens on Train (docs/training.md → Life events): the events on now or coming sit above the plans in one card,
 * a row each, live first; every plan follows them. Change opens its screen; End (I'm back, I'm better, Cancel) ends
 * it today, with Undo.
 */
const props = defineProps<{ today: string }>();

const named = computed(() => plans.plans.map((item) => ({ id: item.id, name: planName(item) })));
const rows = computed(() => shownEvents(life.events, props.today).map((event) => ({ event, ...lifeCard(event, props.today, named.value) })));
const follow = computed(() => followLine(rows.value.length, named.value.map((item) => item.name)));

/** Its own screen; Sore or hurt has none until step D3, so the kinds. */
function change(event: LifeEntry) {
  if (event.kind === "sore") openLife("pick");
  else openLife(event.kind, event.id);
}

async function end(event: LifeEntry) {
  const was = bodyOf(event);
  const said = endedToast(event, props.today);
  const error = await endLifeEvent(event.id);
  if (error) {
    toastError(error);
    return;
  }
  toast(said, {
    label: "Undo",
    run: () => {
      // Shortened, it's changed back; gone, it's made again.
      const still = life.events.some((item) => item.id === event.id);
      void saveLife(still ? event.id : null, was).then((failed) => { if (failed) toastError(failed); });
    },
  });
}
</script>

<template>
  <section v-if="rows.length" class="card col g8 lifecard" aria-label="Life happens" data-life-card>
    <ul class="list">
      <li v-for="row in rows" :key="row.event.id" class="nrow col g8" :data-life-event="row.event.kind">
        <div class="row top">
          <span class="tdisc" aria-hidden="true"><Icon :name="lifeIcon(row.event.kind)" :size="18" :sw="2.2" /></span>
          <span class="col grow g2">
            <span class="row nhead"><span class="t-bodys grow" data-life-title>{{ row.title }}</span><span class="t-capn c3">{{ row.when }}</span></span>
            <span class="t-capn c2">{{ row.sub }}</span>
            <span v-if="row.event.note" class="t-capn c3 enote" data-life-note-line>"{{ row.event.note }}"</span>
          </span>
        </div>
        <div class="row g8 nbtns indent">
          <button type="button" class="btn sm secondary t-label" :disabled="life.saving" data-life-change @click="change(row.event)">Change</button>
          <button type="button" class="btn sm secondary t-label" :disabled="life.saving" data-life-end @click="end(row.event)">{{ row.end }}</button>
        </div>
      </li>
    </ul>
    <span v-if="follow" class="t-capn c3">{{ follow }}</span>
  </section>
</template>

<style scoped>
.g2 { gap: var(--space-2xs); min-width: 0; }
.g8 { gap: var(--space-s); }
.list { list-style: none; margin: 0; padding: 0; }
.list > li + li { border-top: 1px solid var(--color-border); }
.nrow { padding-block: var(--space-m); }
.nrow:first-child { padding-top: 0; }
.nrow:last-child { padding-bottom: 0; }
.row.top { gap: var(--space-m); flex-wrap: nowrap; align-items: flex-start; }
.row.nhead { gap: 0 var(--space-s); flex-wrap: wrap; align-items: baseline; }
/* Under the words, past the disc, so the buttons line up with the title. */
.indent { padding-left: calc(var(--control-s) + var(--space-m)); }
.nbtns { flex-wrap: wrap; }
.enote { font-style: italic; overflow-wrap: anywhere; }
</style>
