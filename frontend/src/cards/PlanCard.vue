<script setup lang="ts">
import { ref } from "vue";
import { PLAN, planCardView, workoutDays, type ShownDraft } from "../lib/aiPlanCard";
import { useCard } from "./host";
import SavingCard from "./SavingCard.vue";

const card = useCard("draft_plan", (answer) => (answer ? planCardView(answer as ShownDraft) : null));

const unfolded = ref<number | "sets" | null>(null);
const unfold = (part: number | "sets") => { unfolded.value = unfolded.value === part ? null : part; };
</script>

<template>
  <SavingCard :card="card" :words="PLAN" label="Gym Bro plan" failed="No draft this time" waiting="Gym Bro is making a plan.">
    <template #default="{ view, now }">
      <dl class="small from">
        <dt class="quiet">You said</dt><dd>{{ view.said }}</dd>
        <template v-if="view.had"><dt class="quiet">Gym Bro had</dt><dd>{{ view.had }}</dd></template>
        <template v-if="view.swapped.length"><dt class="quiet">Swapped</dt><dd><p v-for="one in view.swapped" :key="one.text"><span aria-hidden="true">{{ one.text }}</span><span class="unseen">{{ one.said }}</span></p></dd></template>
      </dl>
      <ul class="parts">
        <li v-for="(workout, at) in view.workouts" :key="at">
          <button type="button" class="fold" :aria-expanded="unfolded === at" @click="unfold(at)">
            <span class="name">{{ workout.name }} <span class="small quiet">{{ workoutDays(view, now)[at] }}</span></span>
            <span class="small sum">{{ workout.sum }}</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          </button>
          <ul v-if="unfolded === at" class="in">
            <li v-for="(exercise, nth) in workout.exercises" :key="nth" class="pair">
              <span class="what">{{ exercise.name }} <span v-if="exercise.insteadOf" class="small quiet">instead of {{ exercise.insteadOf }}</span> <span v-if="exercise.joined" class="small quiet">with the one above</span></span>
              <span class="sum">{{ exercise.what }}</span>
            </li>
          </ul>
        </li>
        <li>
          <button type="button" class="fold" :aria-expanded="unfolded === 'sets'" @click="unfold('sets')">
            <span class="name">Sets a week</span>
            <span class="small sum"><template v-if="view.sets.top">{{ view.sets.top.name }} <span aria-hidden="true">{{ view.sets.top.change.text }}</span><span class="unseen">{{ view.sets.top.change.said }}</span></template><template v-else>Same as now</template></span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          </button>
          <div v-if="unfolded === 'sets'" class="in">
            <ul class="muscles">
              <li v-for="muscle in view.sets.muscles" :key="muscle.name" class="pair">
                <span class="what">{{ muscle.name }}</span>
                <span class="sum"><span aria-hidden="true">{{ muscle.change.text }}</span><span class="unseen">{{ muscle.change.said }}</span></span>
              </li>
            </ul>
            <p class="small quiet">{{ view.sets.caption }}</p>
          </div>
        </li>
      </ul>
    </template>
    <template #fine><p class="small quiet fine">Training suggestions, not medical advice.</p></template>
    <template #bones>
      <p v-for="n in 2" :key="n" class="small" aria-hidden="true"><i class="bone" style="width: 80%" /></p>
      <ul class="parts waiting" aria-hidden="true"><li v-for="n in 5" :key="n" class="fold"><i class="bone" style="width: 30%" /><i class="bone" style="width: 25%" /></li></ul>
    </template>
  </SavingCard>
</template>

<style>
.from { display: grid; grid-template-columns: auto 1fr; gap: .125rem .75rem; padding-bottom: .75rem; color: var(--text-2); }

.parts > li { border-top: 1px solid var(--line); }
.fold { display: grid; grid-template-columns: 1fr auto 1rem; align-items: center; gap: 0 .5rem; width: 100%; min-height: 44px; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; }
.fold svg { width: 1rem; height: 1rem; color: var(--text-3); transition: transform .15s; }
.fold[aria-expanded="true"] svg { transform: rotate(180deg); }
.name { font-weight: 500; }
.name .small { font-weight: 400; }
.in { padding: 0 1.5rem .75rem 0; }
.in li { padding-block: .125rem; }
.muscles { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(8.4rem, 100%), 1fr)); gap: 0 1.5rem; margin-bottom: .5rem; }
.muscles .what { flex-basis: 0; }
.fine { padding-top: .5rem; text-align: center; }
.past :is(.from, .parts) { color: var(--text-3); }

.waiting .fold { grid-template-columns: 1fr 1fr; }
.waiting .bone + .bone { justify-self: end; }

/* What stood side by side goes below, as in the rest of the card. */
@container (max-width: 15.5rem) {
  .from { grid-template-columns: 1fr; }
  .fold { grid-template-columns: 1fr 1rem; padding-block: .25rem; }
  .fold .sum { grid-area: 2 / 1; }
}
</style>
