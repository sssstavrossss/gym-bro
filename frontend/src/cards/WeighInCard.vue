<script setup lang="ts">
import { computed, ref } from "vue";
import WeightTrendPlot from "../components/WeightTrendPlot.vue";
import { WEIGH_IN, weighInCardView, weighInNow, type PreparedWeighIn, type WeighInAnswer, type WeighInNow } from "../lib/aiWeighInCard";
import { useCard } from "./host";
import SavingCard from "./SavingCard.vue";

const card = useCard("prepare_weigh_in", (answer) => ((answer as WeighInAnswer | null)?.weighIn ? weighInCardView(answer as PreparedWeighIn, null) : null));
const now = ref<WeighInNow | null>(null);
const fresh = computed(() => (card.state.now.is === "ready" ? weighInCardView(card.state.now.answer.prepared, now.value) : undefined));
</script>

<template>
  <SavingCard v-model:now="now" :card="card" :words="WEIGH_IN" :read="(answer) => weighInNow(answer as WeighInAnswer)" :fresh="fresh" label="Gym Bro" failed="No weigh-in this time" waiting="Gym Bro is putting the weigh-in together.">
    <template #default="{ view }">
      <p class="number"><span class="big">{{ view.number }} <span class="unit">{{ view.unit }}</span></span><span v-if="view.change" class="small quiet">{{ view.change }}</span></p>
      <WeightTrendPlot
        v-if="view.graph" class="picture" title="Weight" range="30d" :days="view.graph.days" :weigh-ins="view.graph.weighIns" :weight-unit="view.unit"
        :selected="view.graph.day" :pan="0" :preview="view.graph.notLogged"
      />
      <dl v-if="view.trend || view.expected">
        <div v-if="view.trend"><dt>Trend <span class="small quiet">{{ view.trend.give }}</span></dt><dd><span v-if="view.trend.from" class="sum">{{ view.trend.from }}</span> <b>{{ view.trend.to }}</b></dd></div>
        <div v-if="view.expected"><dt>Expected <span class="small quiet">from your food</span></dt><dd>{{ view.expected }}</dd></div>
      </dl>
    </template>
    <template #bones>
      <p class="number" aria-hidden="true"><span class="big"><i class="bone" style="width: 5.5rem" /></span><i class="bone" style="width: 7rem" /></p>
      <p class="picture to-come" aria-hidden="true"><i class="bone still" /></p>
      <dl aria-hidden="true"><div><dt><i class="bone" style="width: 6rem" /></dt><dd><i class="bone" style="width: 6rem" /></dd></div><div><dt><i class="bone" style="width: 8rem" /></dt><dd><i class="bone" style="width: 5rem" /></dd></div></dl>
    </template>
  </SavingCard>
</template>

<style>
/* What the app's graph is drawn with. Its line is this blue on Mono there too (styles/main.css). */
.card {
  --text-primary: var(--text); --text-tertiary: var(--text-3); --color-surface: var(--face); --color-surface-2: #2a2e37; --chart-line: #7db1ff;
}

.number { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 .75rem; padding-bottom: .75rem; }
.big { font-size: 1.75rem; font-weight: 600; line-height: 1.2; letter-spacing: -.01em; }
.unit { font-size: .875rem; font-weight: 400; letter-spacing: 0; color: var(--text-2); }

.picture { padding-bottom: .5rem; }
.to-come { height: calc(160px + .5rem); }
.to-come .bone { display: block; height: 140px; }

dl { padding-block: .5rem; border-top: 1px solid var(--line); }
dl > div { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 .75rem; }
dd { margin-left: auto; text-align: right; }
:is(dt, dd) > * { white-space: nowrap; }
b { font-weight: 600; }

.past :is(.number, .unit, dl) { color: var(--text-3); }
/* The drawing fades and its numbers stay readable. */
.past .picture :is(path, circle, line, rect) { opacity: .55; }
</style>
