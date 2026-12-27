<script setup lang="ts">
// A finished month on one page (README → Month recap): what happened in a sentence, the month at a glance, its numbers
// beside the month before, the lifts that moved, and one thing worth a look. ‹ › go through the months with something logged.
import { computed, ref, shallowReactive, watch } from "vue";
import { useRouter } from "vue-router";
import BottomSheet from "./BottomSheet.vue";
import Icon from "./Icon.vue";
import InfoTip from "./InfoTip.vue";
import MonthShape from "./MonthShape.vue";
import RecapTable from "./RecapTable.vue";
import { ApiError, getRecap, ServerUnreachable, type RecapResponse } from "../api";
import { todayIso } from "../lib/dates";
import { monthTitle, recapInfo, type Look } from "../lib/monthRecap";
import { progressView } from "../state/progressView";
import { latestRecap, loadLatestRecap, wordsOf } from "../state/recap";
import { closeSheet, openExercise, openWeight, toastError, ui } from "../ui";

const router = useRouter();
const open = computed(() => ui.sheet === "recap" && latestRecap.value != null);

/** The month it opened on and the older ones, as they loaded since. */
const loaded = shallowReactive(new Map<string, RecapResponse>());
const at = ref("");
const answerOf = (month: string) => (month === latestRecap.value?.month ? latestRecap.value : loaded.get(month));
const answer = computed(() => answerOf(at.value) ?? latestRecap.value!);
const words = computed(() => wordsOf(answer.value));
const available = computed(() => latestRecap.value?.available ?? []);
const older = computed(() => available.value[available.value.indexOf(answer.value.month) + 1] ?? null);
const newer = computed(() => available.value[available.value.indexOf(answer.value.month) - 1] ?? null);
const titleOf = (month: string) => monthTitle(month, todayIso());

/** Loads a month, or says why it can't. */
async function load(month: string): Promise<string | null> {
  if (answerOf(month)) return null;
  try {
    loaded.set(month, await getRecap(month));
    return null;
  } catch (caught) {
    if (caught instanceof ServerUnreachable) return `${titleOf(month)} isn't on this phone yet. It loads when you're back online.`;
    return caught instanceof ApiError ? caught.message : `Couldn't load ${titleOf(month)}.`;
  }
}

let wanted = "";
// Opening asks for the newest again, as a late log changes it, and forgets the others and a month still on its way. The
// one it opens on stays, also when a newer one turns out to be there.
watch(open, (now) => {
  if (!now) return;
  loaded.clear();
  wanted = "";
  at.value = latestRecap.value!.month;
  loaded.set(at.value, latestRecap.value!);
  void loadLatestRecap();
});
// The month before is loaded ahead, so ‹ answers at once.
watch(() => open.value && older.value, (month) => { if (month) void load(month); });

/** The month shown stays until the next one is here. */
async function go(month: string | null) {
  if (!month) return;
  wanted = month;
  const failed = await load(month);
  if (wanted !== month || !open.value) return;
  if (failed) toastError(failed);
  else at.value = month;
}

const LOOK_ICONS: Record<Look["kind"], string> = { strength: "dumbbell", weigh: "scale", food: "food" };
function look(kind: Look["kind"]) {
  if (kind === "weigh") return openWeight();
  progressView.value = kind === "strength" ? "strength" : "body";
  closeSheet();
  void router.push("/progress");
}
</script>

<template>
  <BottomSheet :open="open" :label="open ? `Your ${words.name}` : 'Your month'" full @close="closeSheet">
    <template #header>
      <div v-if="open" class="row hdr">
        <span class="col grow g2">
          <h2 class="t-head m0" data-recap-title>Your {{ words.name }}</h2>
          <span class="t-capn c2 tnum">{{ words.logged }}</span>
        </span>
        <!-- Both stay in place at the ends, greyed, so the header never moves. -->
        <button type="button" class="cbtn" :aria-label="older ? `Show ${titleOf(older)}` : 'No older month'" :disabled="!older" data-recap-older @click="go(older)"><Icon name="left" :size="18" /></button>
        <button type="button" class="cbtn" :aria-label="newer ? `Show ${titleOf(newer)}` : 'No newer month'" :disabled="!newer" data-recap-newer @click="go(newer)"><Icon name="right" :size="18" /></button>
        <button type="button" class="cbtn" aria-label="Close" @click="closeSheet"><Icon name="x" :size="18" /></button>
      </div>
    </template>
    <div v-if="open" class="col body" data-recap>
      <div class="row verdict">
        <span class="col grow g2" aria-live="polite">
          <span class="t-head" data-recap-headline>{{ words.headline }}</span>
          <span class="t-capn c2 tnum" data-recap-sub>{{ words.sub }}</span>
        </span>
        <InfoTip label="How this is worked out">{{ recapInfo() }}</InfoTip>
      </div>

      <MonthShape :answer="answer" :rows="words.rows" />
      <RecapTable v-if="words.rows.length" :words="words" />

      <section v-if="words.lifts.length" class="col" aria-labelledby="recap-lifts">
        <div class="row sect"><h3 id="recap-lifts" class="t-label c2 m0 grow">Lifts that moved</h3><span class="t-capn c3">{{ words.liftsHint }}</span></div>
        <ul class="list">
          <li v-for="lift in words.lifts" :key="lift.id">
            <button type="button" class="row lrow" :data-recap-lift="lift.id" @click="openExercise(lift.id, 'numbers')">
              <span class="t-body grow lname">{{ lift.name }}</span>
              <span class="t-capn c2 tnum lkg">{{ lift.from }} → {{ lift.to }}</span>
              <span class="tag t-label ltag tnum" :class="{ up: lift.up }">{{ lift.change }}</span>
            </button>
          </li>
        </ul>
      </section>

      <button v-if="words.look" type="button" class="row well tip" :data-recap-look="words.look.kind" @click="look(words.look.kind)">
        <Icon :name="LOOK_ICONS[words.look.kind]" :size="16" class="c2" />
        <span class="col grow g2">
          <span class="t-capn c3">Worth a look in {{ words.next }}</span>
          <span class="t-label">{{ words.look.text }}</span>
          <span class="t-capn c2 tnum">{{ words.look.sub }}</span>
        </span>
        <Icon name="right" :size="16" class="c3" />
      </button>
    </div>
  </BottomSheet>
</template>

<style scoped>
.m0 { margin: 0; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.hdr { gap: 0; flex-wrap: nowrap; }
.hdr .cbtn:disabled { opacity: 0.35; }
.body { gap: var(--space-l); min-width: 0; }
/* Room for a headline on two lines, so paging through months never moves what is under it. */
.verdict { gap: var(--space-s); flex-wrap: nowrap; align-items: center; min-height: 3.5rem; }
.sect { gap: var(--space-s); align-items: baseline; }
.list { list-style: none; margin: 0; padding: 0; }
.list > li + li { border-top: 1px solid var(--color-border); }
.lrow { width: 100%; min-height: var(--control-hit); gap: var(--space-s); flex-wrap: nowrap; align-items: center; background: none; border: 0; padding: 0; color: inherit; text-align: left; cursor: pointer; }
.lname { min-width: 0; }
.lkg { flex: none; white-space: nowrap; }
.ltag { min-width: 4.4em; text-align: center; justify-content: center; }
.ltag.up { background: color-mix(in srgb, var(--color-hit) 18%, transparent); color: var(--text-primary); }
.tip { width: 100%; gap: var(--space-m); flex-wrap: nowrap; align-items: center; border: 0; color: inherit; text-align: left; cursor: pointer; }
.tip > svg { flex: none; }
html.dt-xl .verdict, html.dt-xl .tip { flex-wrap: nowrap; }
html.dt-xl .lrow { flex-wrap: wrap; padding-block: var(--space-xs); }
html.dt-xl .lname { flex: 1 0 100%; }
</style>
