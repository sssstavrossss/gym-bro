<script setup lang="ts">
// The share of your burn you're under, on a bar whose colour is the muscle a cut that size still leaves room to build:
// it runs out toward the line, as the studies have it, rather than stopping there (docs/training.md → Steep cuts).
import { computed } from "vue";
import { pct, type CutWords } from "../lib/cut";
import { NUMBERS } from "../lib/trainingNumbers";

const props = defineProps<CutWords["scale"]>();

const { steepShare } = NUMBERS.card.cut;
/** The bar's right end. A share past either end sits on it. */
const MAX = 0.4;
const at = (share: number) => `${(Math.min(1, Math.max(0, share / MAX)) * 100).toFixed(2)}%`;
const line = at(steepShare);
const said = computed(() => {
  const under = (share: number) => `${pct(share)} ${share < 0 ? "over" : "under"} your burn`;
  const likely = props.range ? `, likely ${pct(props.range[0])} to ${pct(props.range[1])}` : "";
  return `${props.name}: ${under(props.share)}${props.range && props.range[0] < 0 ? "" : likely}. Muscle mostly stops growing past ${pct(steepShare)}.`;
});
</script>

<template>
  <div class="scale" data-cut-scale role="img" :aria-label="said">
    <span class="you t-capn tnum" :style="{ left: `clamp(2.2em, ${at(share)}, 100% - 2.2em)` }">{{ name }} {{ share < 0 ? "−" : "" }}{{ pct(share) }}</span>
    <span v-if="range" class="range" :style="{ left: at(range[0]), width: `calc(${at(range[1])} - ${at(range[0])})` }" />
    <span class="dot" :style="{ left: at(share) }" />
    <span class="bar" :style="{ '--line': line }" />
    <span class="tick" :style="{ left: line }" />
    <span class="words t-capn c2"><span :style="{ width: line }">Room to build muscle</span><span class="tnum">Past {{ pct(steepShare) }}: little</span></span>
  </div>
</template>

<style scoped>
.scale { --up: 0px; position: relative; height: calc(66px + 2 * var(--up)); margin: 0 var(--space-2xs); }
.scale > * { position: absolute; }
.you { top: 0; transform: translateX(-50%); white-space: nowrap; color: var(--text-primary); font-weight: 600; }
.range { top: calc(23px + var(--up)); height: 8px; box-sizing: border-box; border: 1.5px solid var(--text-secondary); border-top: 0; border-bottom: 0; background: linear-gradient(var(--text-secondary), var(--text-secondary)) center / 100% 1.5px no-repeat; }
.dot { top: calc(21px + var(--up)); width: 12px; height: 12px; margin-left: -6px; border-radius: 50%; background: var(--text-primary); box-shadow: 0 0 0 2px var(--color-surface); }
.bar { left: 0; right: 0; top: calc(37px + var(--up)); height: 10px; border-radius: 5px; background: linear-gradient(to right, var(--color-hit), transparent var(--line)), var(--color-track); }
.tick { top: calc(35px + var(--up)); width: 2px; height: 14px; margin-left: -1px; background: var(--text-primary); }
.words { left: 0; right: 0; top: calc(50px + var(--up)); display: flex; white-space: nowrap; }
.words > span:last-child { padding-left: var(--space-2xs); }
/* Room for the words above and under the bar at the largest text. */
html.dt-xl .scale { --up: 12px; }
</style>
