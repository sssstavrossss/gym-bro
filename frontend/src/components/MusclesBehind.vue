<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import Bar from "./Bar.vue";
import BehindRing from "./BehindRing.vue";
import Icon from "./Icon.vue";
import InfoTip from "./InfoTip.vue";
import {
  behindInfo, behindScale, behindSub, growLabel, notYetLine, pairLine, pairName, pairSets, pickLine, setsText, tagOf,
} from "../lib/behind";
import { NUMBERS } from "../lib/trainingNumbers";
import { behind, behindAim, behindCounted, behindExperience, behindLoaded, loadBehind, refreshNumbers } from "../state/behind";
import { dayNow } from "../state/newDay";
import { openGrowFirst } from "../ui";

/**
 * Progress → Strength, under This week (docs/training.md → Muscles left behind): each muscle's sets a week over the
 * same weeks as your usual, the ones left behind, two balance pairs, and the one muscle to grow first.
 */
const failed = ref(false);
onMounted(async () => {
  await loadBehind();
  failed.value = !behindLoaded.value;
});
// A new week moves the weeks it's over.
watch(dayNow, () => void refreshNumbers());

const title = `Last ${NUMBERS.card.week.usual.weeks} weeks`;
const info = behindInfo();
const sub = computed(() => behindSub(behindAim.value, behindExperience.value));
const data = computed(() => behind.value);
const scale = computed(() => (data.value ? behindScale(data.value) : { scale: 1, left: 0, width: 0 }));
const rows = computed(() => (data.value?.rows ?? []).map((row) => ({
  ...row,
  tag: tagOf(row),
  value: setsText(row.sets),
  pct: row.sets / scale.value.scale,
  hit: row.sets >= behindAim.value.low && row.sets <= behindAim.value.high,
})));
const pairs = computed(() => (data.value?.pairs ?? []).map((pair) => ({ ...pair, key: pair.ids.join("-"), name: pairName(pair), sets: pairSets(pair), line: pairLine(pair), grow: pair.sets })));
const pick = computed(() => data.value?.pick ?? null);
</script>

<template>
  <section class="card col g12 behind" aria-labelledby="behind-title" data-behind-card>
    <div class="col g2">
      <div class="row chead">
        <h2 id="behind-title" class="t-head m0 grow">{{ title }}</h2>
        <InfoTip :label="`About ${title}`">{{ info }}</InfoTip>
      </div>
      <span class="t-capn c2" data-behind-sub>{{ sub }}</span>
    </div>

    <p v-if="!behindLoaded" class="t-body c2 m0" role="status">{{ failed ? "Couldn't load your weeks." : "Loading…" }}</p>
    <p v-else-if="!data" class="t-body c2 m0" data-behind-not-yet>{{ notYetLine(behindCounted.length) }}</p>
    <template v-else>
      <div v-if="pick" class="row well tip" data-behind-tip :data-behind-why="pick.why">
        <Icon name="info" :size="16" class="c2 tipi" />
        <span class="col g8 grow">
          <span class="t-capn" data-behind-tip-line>{{ pickLine(data) }}</span>
          <span class="row g8">
            <button type="button" class="btn sm primary t-label" data-behind-grow @click="openGrowFirst(pick.id)">{{ growLabel(pick) }}</button>
          </span>
        </span>
      </div>

      <ul class="list mrows" aria-label="Sets a week per muscle">
        <li v-for="row in rows" :key="row.id" class="mrow" :data-behind-muscle="row.id" :data-behind="row.behind ? 'yes' : undefined">
          <span class="col g2 mname">
            <span class="t-label" :class="row.minor ? 'c2' : ''">{{ row.name }}</span>
            <span class="t-capn c2 mtag" data-behind-tag><template v-if="row.tag"><BehindRing v-if="row.tag.ring" class="tring" />{{ row.tag.text }}</template></span>
          </span>
          <span class="mbar">
            <Bar :pct="row.pct" :hit="row.hit" />
            <span class="aimband" aria-hidden="true" :style="{ left: `${scale.left * 100}%`, width: `${scale.width * 100}%` }" />
          </span>
          <span class="t-bodys tnum mval" data-num>{{ row.value }}</span>
        </li>
      </ul>

      <section class="col g8" aria-labelledby="behind-balance">
        <h3 id="behind-balance" class="t-label c2 m0">Balance</h3>
        <ul class="list pairs">
          <li v-for="pair in pairs" :key="pair.key" class="col g2" :data-behind-pair="pair.key" :data-drifted="pair.drifted ? 'yes' : undefined">
            <span class="row prow">
              <span class="t-label grow">{{ pair.name }}</span>
              <span class="t-capn c2 tnum">{{ pair.sets }}</span>
            </span>
            <span class="split" aria-hidden="true"><i class="sa" :style="{ flexGrow: pair.grow[0] }" /><i class="sb" :style="{ flexGrow: pair.grow[1] }" /></span>
            <span class="t-capn c2" data-behind-pair-line>{{ pair.line }}</span>
          </li>
        </ul>
      </section>

      <p class="t-capn c3 m0">Working sets: a main muscle counts the set, a helping one half.</p>
    </template>
  </section>
</template>

<style scoped>
.behind { min-width: 0; }
.m0 { margin: 0; }
.list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.g8 { gap: var(--space-s); }
.g12 { gap: var(--space-m); }
.chead { align-items: center; gap: var(--space-s); flex-wrap: nowrap; }
.tip { gap: var(--space-s); align-items: flex-start; flex-wrap: nowrap; padding: var(--space-m); }
.tipi { flex: none; margin-top: 2px; }
/* The icon stays beside the words at the largest text size too. */
html.dt-xl .tip { flex-wrap: nowrap; }
/* A row a muscle: its name and tag (the tag's line kept, so nothing moves), the bar with the aim's band, the average. */
.mrows { gap: 0; }
.mrow { display: grid; grid-template-columns: 8rem minmax(0, 1fr) 2.25rem; align-items: center; column-gap: var(--space-m); padding-block: var(--space-xs); border-bottom: 1px solid var(--color-border); }
.mrow:last-child { border-bottom: 0; }
.mtag { min-height: 1lh; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; }
.tring { margin-right: 4px; }
.mval { text-align: right; font-variant-numeric: tabular-nums; }
.mbar { position: relative; }
.aimband { position: absolute; top: calc(-1 * var(--space-2xs)); bottom: calc(-1 * var(--space-2xs)); border-left: 1px solid var(--text-tertiary); border-right: 1px solid var(--text-tertiary); pointer-events: none; }
html.dt-xl .mrow { grid-template-columns: minmax(0, 1fr) 3.5rem; row-gap: var(--space-2xs); }
html.dt-xl .mname { grid-column: 1; grid-row: 1; }
html.dt-xl .mval { grid-column: 2; grid-row: 1; }
html.dt-xl .mbar { grid-column: 1 / -1; grid-row: 2; }
html.dt-xl .mtag { white-space: normal; }
/* Balance: a pair's two sides on one bar, no colour for good or bad. */
.pairs { gap: var(--space-m); }
.prow { gap: var(--space-s); align-items: baseline; flex-wrap: wrap; }
.split { display: flex; gap: 2px; height: 6px; border-radius: 3px; overflow: hidden; background: var(--color-track); }
.split i { display: block; height: 100%; flex-basis: 0; }
.sa { background: var(--color-progress); }
.sb { background: color-mix(in srgb, var(--color-progress) 45%, var(--color-track)); }
</style>
