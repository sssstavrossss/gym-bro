<script setup lang="ts">
// "Your cut", from Home's diet row: how far under your burn you eat, what that leaves for muscle, and the rate beside
// it, which only the last button changes (docs/training.md → Steep cuts).
import { computed, ref, watch } from "vue";
import BottomSheet from "./BottomSheet.vue";
import CutScale from "./CutScale.vue";
import Icon from "./Icon.vue";
import InfoTip from "./InfoTip.vue";
import Segmented from "./Segmented.vue";
import { cutInfo, cutWords, pct, suggestedRate } from "../lib/cut";
import { int } from "../lib/format";
import { goalLine } from "../lib/goalLine";
import { goalText, rateText } from "../lib/units";
import { trainingNumbers } from "../state/behind";
import { changeRate, cutSaving, diet, keepCut, rateUnit } from "../state/cut";
import { profile } from "../state/profile";
import { weightUnit } from "../state/units";
import { closeSheet, openWeight, toastError, ui } from "../ui";

const cut = computed(() => diet.value?.cut ?? null);
const open = computed(() => ui.sheet === "cut" && cut.value != null);
const words = computed(() => (diet.value && cut.value ? cutWords(diet.value, cut.value, ui.cutStrength, rateUnit) : null));

/** This rate and the slower ones: a steep cut has no use for a faster one here. */
const targets = computed(() => (words.value?.fix === "rate" && cut.value ? [cut.value.target, ...cut.value.slower] : []));
const options = computed(() => targets.value.map((item) => ({ value: String(item.rateKg), label: rateText(item.rateKg!, weightUnit()) })).reverse());
const picked = ref("");
const error = ref("");
watch(open, (now) => {
  if (!now || !cut.value) return;
  picked.value = String(suggestedRate(cut.value.slower));
  error.value = "";
}, { immediate: true });

const next = computed(() => targets.value.find((item) => String(item.rateKg) === picked.value) ?? null);
const same = computed(() => next.value?.rateKg === cut.value?.target.rateKg);
/** When the goal weight would be reached at a rate, as on Profile. */
function goalBy(rateKg: number | null): string | null {
  const line = goalLine({
    goal: "lose",
    weightKg: profile.weight?.trendKg ?? profile.weight?.usedKg ?? null,
    goalKg: profile.saved?.goalWeightKg ?? null,
    rateKg,
    today: trainingNumbers.value!.to,
  });
  return line?.kind === "way" ? line.by : null;
}
const changes = computed(() => {
  const [now, then] = [cut.value?.target, next.value];
  if (!now || !then) return [];
  const [from, to] = [goalBy(now.rateKg), goalBy(then.rateKg)];
  return [
    { name: "Eat", from: int(now.kcal), to: `${int(then.kcal)} kcal` },
    { name: "Under your burn", from: pct(now.share), to: pct(then.share) },
    ...(from && to ? [{ name: `At ${goalText(profile.saved!.goalWeightKg, weightUnit())} ${weightUnit()}`, from, to }] : []),
  ];
});

/** Closes on success; else says what went wrong ("" is a second tap while the first is still saving). */
async function answer(sent: Promise<string | null>) {
  error.value = "";
  const failed = await sent;
  if (!open.value) {
    if (failed) toastError(failed);
  } else if (failed === null) closeSheet();
  else error.value = failed;
}
const keep = () => answer(keepCut(words.value?.fix === "rate" ? `Kept at ${rateUnit(cut.value!.target.rateKg!)} a week for this cut` : "Left as it is for this cut"));
const change = () => answer(changeRate(next.value!.rateKg!, cut.value!.target.rateKg!));
</script>

<template>
  <BottomSheet :open="open" label="Your cut" @close="closeSheet">
    <template #header>
      <div class="row hdr">
        <div class="col grow g2">
          <h2 class="t-head m0">Your cut</h2>
          <span class="t-label c2">{{ words?.since }}</span>
        </div>
        <button type="button" class="cbtn" aria-label="Close" @click="closeSheet"><Icon name="x" :size="18" /></button>
      </div>
    </template>
    <div v-if="words" class="col body" data-cut-sheet>
      <div class="row verdict">
        <span class="col grow g2">
          <span class="t-bodys" data-cut-title>{{ words.title }}</span>
          <span class="t-capn c2 tnum">{{ words.lead }}</span>
        </span>
        <InfoTip label="How this is worked out">{{ cutInfo() }}</InfoTip>
      </div>
      <CutScale v-bind="words.scale" />
      <p class="t-label m0">{{ words.say }}</p>

      <ul class="list" aria-label="What makes the number">
        <li v-for="item in words.lines" :key="item.name" class="row crow" :data-cut-line="item.name">
          <span class="t-label cname">{{ item.name }}</span>
          <span class="t-capn c2 grow tnum">{{ item.text }}</span>
          <span v-if="item.tag" class="tag t-capn ctag tnum">{{ item.tag }}</span>
          <Icon v-else-if="item.tag === ''" name="check" :size="16" class="ok" />
        </li>
      </ul>

      <section v-if="words.fix === 'rate'" class="col well pace" aria-labelledby="cut-pace" data-cut-pace>
        <div class="row phead">
          <h3 id="cut-pace" class="col grow g2 m0"><span class="t-label">Rate</span><span class="t-capn c2">{{ weightUnit() }}/wk</span></h3>
          <Segmented v-model="picked" size="compact" :label="`Rate, ${weightUnit()} a week`" :options="options" />
        </div>
        <ul class="list">
          <li v-for="item in changes" :key="item.name" class="row crow">
            <span class="t-label grow">{{ item.name }}</span>
            <span class="row vals tnum"><span class="t-label c2">{{ item.from }}</span><Icon name="right" :size="14" class="c3" /><span class="sr-only">to</span><span class="t-bodys">{{ item.to }}</span></span>
          </li>
        </ul>
      </section>
      <p v-else-if="words.fix === 'eat'" class="t-label m0 well fixline" data-cut-short><b>Eat to your target.</b> That's about {{ int(words.short) }} kcal more a day, and {{ pct(cut!.target.share) }} under. Nothing to change.</p>
    </div>
    <template v-if="words && cut && (words.fix === 'rate' || words.fix === 'weigh' || (words.fix && !cut.kept))" #footer>
      <p v-if="error" class="t-label m0" role="alert" data-cut-error>{{ error }}</p>
      <div class="row g8 foot">
        <button v-if="words.fix === 'weigh'" type="button" class="btn secondary t-bodys grow" data-cut-weigh @click="openWeight">Log weight</button>
        <template v-else>
          <button v-if="!cut.kept" type="button" class="btn secondary t-bodys grow" :disabled="cutSaving" data-cut-keep @click="keep">{{ words.fix === "rate" ? `Keep ${rateUnit(cut.target.rateKg!)}` : "Leave it be" }}</button>
          <button v-if="words.fix === 'rate'" type="button" class="btn primary t-bodys grow" :disabled="cutSaving || same" data-cut-change @click="change">Change to {{ rateUnit(next?.rateKg ?? cut.target.rateKg!) }}</button>
        </template>
      </div>
    </template>
  </BottomSheet>
</template>

<style scoped>
.m0 { margin: 0; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.g8 { gap: var(--space-s); }
.hdr { gap: var(--space-s); flex-wrap: nowrap; }
.body { gap: var(--space-m); min-width: 0; }
.verdict { gap: var(--space-s); flex-wrap: nowrap; align-items: center; }
.list { list-style: none; margin: 0; padding: 0; }
.list > li + li { border-top: 1px solid var(--color-border); }
.crow { min-height: 36px; gap: 0 var(--space-s); flex-wrap: nowrap; align-items: center; }
.cname { flex: none; width: 5.4em; }
.ctag { color: var(--text-primary); }
.ok { flex: none; color: var(--color-hit); }
.pace { padding: var(--space-s) var(--space-m); gap: var(--space-xs); }
.phead { gap: var(--space-s); align-items: center; flex-wrap: nowrap; min-height: var(--control-hit); }
.fixline { padding: var(--space-s) var(--space-m); }
.fixline b { font-weight: 600; }
.vals { gap: var(--space-xs); flex-wrap: nowrap; align-items: center; }
.foot { flex-wrap: nowrap; width: 100%; }
.foot .btn { flex: 1 1 0; }
html.dt-xl .crow, html.dt-xl .phead { flex-wrap: wrap; padding-block: var(--space-xs); }
html.dt-xl .cname { width: 100%; }
html.dt-xl .verdict { flex-wrap: nowrap; }
</style>
