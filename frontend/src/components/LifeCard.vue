<script setup lang="ts">
import { computed } from "vue";
import Icon from "./Icon.vue";
import { answeredToast, bodyOf, dueLine, dueTitle, endedToast, followLine, isLive, lifeCard, lifeIcon, shownEvents, soreDue, type LifeEntry, type SoreAnswer } from "../lib/life";
import { planName } from "../lib/plan";
import { answerLifeEvent, endLifeEvent, life, saveLife } from "../state/life";
import { plan as plans } from "../state/plan";
import { saveTraining, training } from "../state/training";
import { openLife, toast, toastError } from "../ui";

/**
 * Life happens on Train (docs/training.md → Life events): the events on now or coming sit above the plans in one card,
 * a row each, live first; every plan follows them. Change opens its screen; End (I'm back, I'm better, Better now,
 * Cancel) ends it today, with Undo. A Sore or hurt asks "Knees better?" from its last day until answered: Yes, back in;
 * A week more; Go easy for good.
 */
const props = defineProps<{ today: string }>();

const named = computed(() => plans.plans.map((item) => ({ id: item.id, name: planName(item) })));
const rows = computed(() => shownEvents(life.events, props.today).map((event) => {
  const due = soreDue(event, props.today);
  const card = lifeCard(event, props.today, named.value);
  return { event, due, ...card, ...(due ? { title: dueTitle(event), sub: dueLine(event, props.today), when: "today" } : {}) };
}));
const follow = computed(() => followLine(rows.value.length, named.value.map((item) => item.name)));

function change(event: LifeEntry) {
  openLife(event.kind, event.id);
}

/** Undo puts it back as it was, so it asks again; Go easy for good also takes the joints back out of Your training. */
function undoing(event: LifeEntry, trainingWas: typeof training.value | null = null) {
  const was = bodyOf(event);
  return {
    label: "Undo",
    run: () => {
      // Shortened, it's changed back; gone, it's made again.
      const still = life.events.some((item) => item.id === event.id);
      void saveLife(still ? event.id : null, was).then((failed) => { if (failed) toastError(failed); });
      if (trainingWas) void saveTraining(trainingWas).then((failed) => { if (failed) toastError(failed); });
    },
  };
}

async function answer(event: LifeEntry, said: SoreAnswer) {
  const trainingWas = said === "keep" ? { ...training.value } : null;
  const error = await answerLifeEvent(event.id, said);
  if (error) {
    toastError(error);
    return;
  }
  const to = life.events.find((item) => item.id === event.id)?.to ?? event.to;
  toast(answeredToast(event, said, to), undoing(event, trainingWas));
}

async function end(event: LifeEntry) {
  // Better now: a Sore or hurt ended early is a yes, back in.
  const said = event.kind === "sore" && isLive(event, props.today) && event.from < props.today ? answeredToast(event, "yes", event.to) : endedToast(event, props.today);
  const error = await endLifeEvent(event.id);
  if (error) {
    toastError(error);
    return;
  }
  toast(said, undoing(event));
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
        <div v-if="row.due" class="row g8 nbtns indent" data-life-ask>
          <button type="button" class="btn sm primary t-label" :disabled="life.saving" data-life-answer="yes" @click="answer(row.event, 'yes')">Yes, back in</button>
          <button type="button" class="btn sm secondary t-label" :disabled="life.saving" data-life-answer="more" @click="answer(row.event, 'more')">A week more</button>
          <button type="button" class="btn sm secondary t-label" :disabled="life.saving" data-life-answer="keep" @click="answer(row.event, 'keep')">Go easy for good</button>
        </div>
        <div v-else class="row g8 nbtns indent">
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
