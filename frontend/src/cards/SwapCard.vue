<script setup lang="ts">
import { comingUp, SWAP, swapCardView, type ShownChange } from "../lib/aiSwapCard";
import { useCard } from "./host";
import SavingCard from "./SavingCard.vue";

const card = useCard("prepare_swap", (answer) => (answer ? swapCardView(answer as ShownChange) : null));
</script>

<template>
  <SavingCard :card="card" :words="SWAP" label="Gym Bro change" failed="No swap this time" waiting="Gym Bro is working out the swap.">
    <template #default="{ view, now }">
      <ul>
        <li v-for="workout in comingUp(view, now)" :key="workout.name" class="turn">
          <p class="small quiet">{{ workout.from }}</p>
          <p v-for="one in workout.swapped" :key="one.name" class="pair"><span class="what"><span class="in-it">{{ one.name }}</span> <span class="small quiet">instead of {{ one.insteadOf }}</span></span><span class="sum">{{ one.what }}</span></p>
        </li>
      </ul>
    </template>
    <template #bones>
      <div class="turn" aria-hidden="true"><p class="small"><i class="bone" style="width: 40%" /></p><p><i class="bone" style="width: 85%" /></p></div>
    </template>
  </SavingCard>
</template>

<style>
.turn { padding-block: .625rem; border-top: 1px solid var(--line); }
.in-it { font-weight: 500; }
.past .in-it { color: var(--text-3); }
</style>
