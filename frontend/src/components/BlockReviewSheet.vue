<script setup lang="ts">
import { computed, ref, watch } from "vue";
import Bar from "./Bar.vue";
import BottomSheet from "./BottomSheet.vue";
import Icon from "./Icon.vue";
import InfoTip from "./InfoTip.vue";
import Segmented from "./Segmented.vue";
import {
  aimBand, ANSWERS, answerNote, answerValue, bodyRows, conditioningHeader, conditioningRow, HYBRID_RULE, liftRow, liftsHeader, muscleBars, nextLine,
  reasonLine, reviewSub, setsHeader, statTiles, tipLine, verdictIcon, verdictLabel, VERDICT_RULE, type AnswerValue, type BlockReview,
} from "../lib/blockReview";
import { todayInZone } from "../lib/dates";
import {
  areaBars, isPeriod, minuteBars, periodNext, periodReason, periodRule, periodSub, periodTiles, periodTip, periodTitle, workoutSection,
  type AnyReview, type PeriodReview,
} from "../lib/periodReview";
import { kindOfPlan, planName, scratchKind, type Split } from "../lib/plan";
import { exercises, loadExercises } from "../state/exercises";
import { loadBlockReview, markReview, planById } from "../state/plan";
import { deviceTimeZone } from "../state/profile";
import { NUMBERS } from "../lib/trainingNumbers";
import { closeSheet, openPlan, openPlanScratch, openPlanView, openWorkout, toastError, ui } from "../ui";

// A block's review (docs/training.md → Block review; README → Training plans): the verdict and why, what was done,
// the lifts first weeks against last, sets a week per muscle against the aim, body and food, what the next block
// does with one tip at most, and How was this block?. Opening it marks it seen, so Up next stops offering it.
// A Hybrid block adds its stations and runs; a Cardio or Mobility plan's 6 weeks have their own middle (F3): its
// workouts' pace or how they felt, minutes a week, a Mobility plan's areas, and body and food for Cardio.
const open = computed(() => ui.sheet === "block-review");
const target = computed(() => ui.review);

const review = ref<AnyReview | null>(null);
/** The two shapes: a block's (Gym, Hybrid) and 6 weeks' (Cardio, Mobility). */
const block = computed<BlockReview | null>(() => (review.value && !isPeriod(review.value) ? review.value : null));
const period = computed<PeriodReview | null>(() => (review.value && isPeriod(review.value) ? review.value : null));
const failed = ref("");
const showMore = ref(false);
const answer = ref<AnswerValue>("");
let seq = 0;

async function load() {
  const at = target.value;
  if (!at) return;
  const mine = ++seq;
  failed.value = "";
  if (review.value?.planId !== at.planId || review.value.block !== at.block) review.value = null;
  const got = await loadBlockReview(at.planId, at.block);
  if (mine !== seq) return;
  if (typeof got === "string") {
    if (!review.value) failed.value = got;
    return;
  }
  review.value = got;
  answer.value = answerValue(got.answer);
  // Opened: Up next's line goes. The answer, if there is one, stays as it was.
  const error = await markReview(at.planId, at.block, null);
  if (error && mine === seq) toastError(error);
}

watch(open, (shown) => {
  if (!shown) return;
  showMore.value = false;
  void loadExercises();
  void load();
}, { immediate: true });

const nameOf = (id: string) => exercises.items.find((item) => item.id === id)?.name ?? id;
const today = computed(() => todayInZone(deviceTimeZone()));
const active = computed(() => planById(target.value?.planId));
// The title waits for nothing: a Cardio or Mobility plan's is its weeks, from the plan already loaded.
const periodPlan = computed(() => scratchKind(active.value?.kind) || !!period.value);
const title = computed(() => (periodPlan.value ? periodTitle({ block: target.value?.block ?? 1, kind: active.value?.kind ?? period.value?.kind ?? "cardio" }) : `Block ${target.value?.block ?? ""}`));
const sub = computed(() => {
  if (period.value) return periodSub(active.value ? planName(active.value) : planName({ name: period.value.name, kind: period.value.kind, split: "custom" as Split }), period.value);
  const current = block.value;
  if (!current) return "";
  const name = active.value ? planName(active.value) : planName({ name: current.name, split: current.split as Split });
  return reviewSub(name, current);
});

const main = computed(() => block.value?.lifts.filter((lift) => lift.main) ?? []);
const rest = computed(() => block.value?.lifts.filter((lift) => !lift.main) ?? []);
const lifts = computed(() => [...main.value, ...(showMore.value ? rest.value : [])].map((lift) => ({ id: lift.exerciseId, name: nameOf(lift.exerciseId), ...liftRow(lift) })));
const conditioning = computed(() => block.value?.conditioning?.map((item) => ({ id: item.workoutId, name: item.name, ...conditioningRow(item) })) ?? []);
const muscles = computed(() => (block.value ? muscleBars(block.value) : []));
const band = computed(() => (block.value ? aimBand(block.value) : { left: 0, width: 0 }));
const body = computed(() => (review.value && review.value.kind !== "mobility" ? bodyRows(review.value.body) : []));
const tip = computed(() => (period.value ? periodTip(period.value) : block.value ? tipLine(block.value, nameOf) : null));
const reason = computed(() => (period.value ? periodReason(period.value) : block.value ? reasonLine(block.value, nameOf) : ""));
const rule = computed(() => (period.value ? periodRule(period.value) : block.value?.conditioning?.length ? HYBRID_RULE : VERDICT_RULE));
const tiles = computed(() => (period.value ? periodTiles(period.value) : block.value ? statTiles(block.value) : []));
const workouts = computed(() => (period.value ? workoutSection(period.value) : null));
const minutes = computed(() => (period.value ? minuteBars(period.value) : null));
const areas = computed(() => (period.value?.kind === "mobility" ? areaBars(period.value) : []));
const next = computed(() => (period.value ? periodNext(period.value) : block.value ? nextLine(block.value, today.value) : ""));
const ask = computed(() => (periodPlan.value ? `How were these ${NUMBERS.review.periodWeeks} weeks?` : "How was this block?"));
// Edit plan goes with a tip that changes the plan, while the plan is running.
const canEdit = computed(() => !!active.value);

const back = computed(() => {
  const from = target.value?.from;
  if (from === "history") return () => openPlanView(target.value!.planId);
  if (from === "done") return () => openWorkout();
  return null;
});

function editPlan() {
  const at = target.value;
  if (!at || !active.value) return;
  ui.planViewId = at.planId;
  const kind = scratchKind(active.value.kind) ? kindOfPlan(active.value) : null;
  if (kind === "cardio" || kind === "mobility") openPlanScratch(kind, at.planId, at.from === "history");
  else openPlan(null, at.from === "history", at.planId);
}

async function answerWith(value: AnswerValue) {
  const at = target.value;
  if (!at || !value) return;
  const was = answer.value;
  answer.value = value;
  const error = await markReview(at.planId, at.block, Number(value));
  if (error) {
    answer.value = was;
    toastError(error);
  }
}
</script>

<template>
  <BottomSheet :open="open" :label="`${title} review`" full :back="back" @close="closeSheet">
    <template #header>
      <div class="row hdr">
        <button v-if="back" type="button" class="cbtn" :aria-label="target?.from === 'history' ? 'Back to the plan' : 'Back to Workout done'" data-review-back @click="back()"><Icon name="left" :size="18" /></button>
        <span class="col grow g2">
          <h2 class="t-head m0" data-review-title>{{ title }}</h2>
          <span class="t-capn c2" data-review-sub>{{ sub || " " }}</span>
        </span>
        <button type="button" class="cbtn" aria-label="Close" @click="closeSheet"><Icon name="x" :size="18" /></button>
      </div>
    </template>

    <div v-if="review" class="col body" data-block-review :data-verdict="review.verdict">
      <!-- The verdict and its reason, with the rule behind it a tap away. -->
      <div class="row verdict">
        <span class="disc" aria-hidden="true"><Icon :name="verdictIcon(review.verdict)" :size="18" /></span>
        <span class="col grow g2">
          <span class="t-head" data-review-verdict>{{ verdictLabel(review.verdict) }}</span>
          <span class="t-capn c2" data-review-reason>{{ reason }}</span>
        </span>
        <InfoTip label="How the verdict is worked out">{{ rule }}</InfoTip>
      </div>

      <!-- Did you do it: three numbers, no red. -->
      <div class="row stats" data-review-stats>
        <div v-for="tile in tiles" :key="tile.key" class="col stat" :data-review-stat="tile.key">
          <span class="t-bodys num">{{ tile.value }}</span>
          <span class="t-capn c2">{{ tile.label }}</span>
        </div>
      </div>

      <!-- A Cardio plan's workouts: runs with their pace, or each one done and how it felt. -->
      <section v-if="workouts" class="col" aria-labelledby="review-workouts">
        <h3 id="review-workouts" class="row t-label c2 m0 sect"><span class="grow">{{ workouts.title }}</span><span class="t-capn c3">{{ workouts.hint }}</span></h3>
        <ul class="list">
          <li v-for="row in workouts.rows" :key="row.id" class="row lrow" :data-review-workout="row.name">
            <span class="t-body grow lname">{{ row.name }}</span>
            <span v-if="row.span" class="t-capn c2 num lspan">{{ row.span }}</span>
            <span class="tag t-label ltag num" :class="row.tone">{{ row.tag }}</span>
          </li>
        </ul>
      </section>

      <!-- A Hybrid block's circuits and runs come first: they're what the plan is for. -->
      <section v-if="conditioning.length && block" class="col" aria-labelledby="review-conditioning">
        <h3 id="review-conditioning" class="row t-label c2 m0 sect"><span class="grow">Stations and runs</span><span class="t-capn c3">{{ conditioningHeader(block) }}</span></h3>
        <ul class="list">
          <li v-for="row in conditioning" :key="row.id" class="row lrow" :data-review-conditioning="row.name">
            <span class="t-body grow lname">{{ row.name }}</span>
            <span v-if="row.span" class="t-capn c2 num lspan">{{ row.span }}</span>
            <span class="tag t-label ltag num" :class="row.tone">{{ row.tag }}</span>
          </li>
        </ul>
      </section>

      <section v-if="areas.length" class="col" aria-labelledby="review-areas">
        <h3 id="review-areas" class="row t-label c2 m0 sect"><span class="grow">Areas</span><span class="t-capn c3">sessions that stretched it</span></h3>
        <div class="col well mwell">
          <div v-for="item in areas" :key="item.key" class="col g2" :data-review-area="item.key">
            <div class="row g8 wline"><span class="t-label grow">{{ item.label }}</span><span class="t-capn num" :class="item.low ? 'c1' : 'c2'">{{ item.value }}</span></div>
            <Bar :pct="item.pct" :hit="item.hit" />
          </div>
        </div>
      </section>

      <section v-if="minutes && minutes.bars.length && period" class="col" aria-labelledby="review-minutes">
        <h3 id="review-minutes" class="row t-label c2 m0 sect"><span class="grow">Minutes a week</span><span class="t-capn c3">plan {{ period.planMinutes }}</span></h3>
        <div class="col well mwell">
          <div v-for="item in minutes.bars" :key="item.key" class="col g2" :data-review-week="item.key">
            <div class="row g8 wline"><span class="t-label grow">{{ item.label }}</span><span class="t-capn num" :class="item.low ? 'c1' : 'c2'">{{ item.value }}</span></div>
            <div class="mbar">
              <Bar :pct="item.pct" :hit="item.hit" />
              <span class="aimband" aria-hidden="true" :style="{ left: `${minutes.aim * 100}%`, width: '0%' }" />
            </div>
          </div>
        </div>
      </section>

      <section v-if="lifts.length" class="col" aria-labelledby="review-lifts">
        <h3 id="review-lifts" class="row t-label c2 m0 sect"><span class="grow">Lifts</span><span class="t-capn c3">{{ block ? liftsHeader(block) : "" }}</span></h3>
        <ul class="list">
          <li v-for="lift in lifts" :key="lift.id" class="row lrow" :data-review-lift="lift.id">
            <span class="t-body grow lname">{{ lift.name }}</span>
            <span v-if="lift.span" class="t-capn c2 num lspan">{{ lift.span }}</span>
            <span class="tag t-label ltag num" :class="lift.tone">{{ lift.tag }}</span>
          </li>
        </ul>
        <button v-if="rest.length" type="button" class="btn sm secondary t-label morebtn" :aria-expanded="showMore" data-review-more @click="showMore = !showMore">
          {{ showMore ? "Fewer" : `${rest.length} more ${rest.length === 1 ? "lift" : "lifts"}` }}
        </button>
      </section>

      <section v-if="muscles.length && block" class="col" aria-labelledby="review-sets">
        <h3 id="review-sets" class="row t-label c2 m0 sect"><span class="grow">Sets a week</span><span class="t-capn c3">{{ setsHeader(block) }}</span></h3>
        <div class="col well mwell">
          <div v-for="item in muscles" :key="item.muscle" class="col g2" :data-review-muscle="item.muscle">
            <div class="row g8 wline"><span class="t-label grow">{{ item.label }}</span><span class="t-capn num" :class="item.under ? 'c1' : 'c2'">{{ item.value }}</span></div>
            <div class="mbar">
              <Bar :pct="item.pct" :hit="item.hit" />
              <span class="aimband" aria-hidden="true" :style="{ left: `${band.left * 100}%`, width: `${band.width * 100}%` }" />
            </div>
          </div>
        </div>
      </section>

      <section v-if="body.length" class="col" aria-labelledby="review-body">
        <h3 id="review-body" class="t-label c2 m0 sect">Body and food</h3>
        <ul class="list">
          <li v-for="row in body" :key="row.key" class="row brow" :data-review-body="row.key"><span class="t-label c2 bk">{{ row.label }}</span><span class="t-capn grow">{{ row.text }}</span></li>
        </ul>
      </section>

      <section class="col g8" aria-labelledby="review-next">
        <h3 id="review-next" class="t-label c2 m0">{{ review.next ? (period ? `Next ${NUMBERS.review.periodWeeks} weeks` : "Next block") : "After it" }}</h3>
        <p class="t-capn c2 m0" data-review-next>{{ next }}</p>
        <div v-if="tip" class="row well tip" :data-review-tip="review.tip?.kind">
          <Icon name="info" :size="16" class="c2" />
          <span class="t-capn grow">{{ tip.line }}</span>
          <button v-if="tip.edit && canEdit" type="button" class="btn sm secondary t-label" data-review-edit @click="editPlan">Edit plan</button>
        </div>
      </section>

      <!-- One optional question, kept with the block, by the thumb. -->
      <section class="col g8 ask" aria-labelledby="review-ask" data-review-ask>
        <h3 id="review-ask" class="t-label c2 m0">{{ ask }}</h3>
        <Segmented :model-value="answer" :label="ask" :options="[...ANSWERS]" @update:model-value="answerWith" />
        <span class="t-capn c3 note1">{{ answerNote(answer ? Number(answer) : null, periodPlan) }}</span>
      </section>
    </div>
    <div v-else-if="failed" class="col body" role="status">
      <span class="t-label c2">{{ failed }}</span>
      <button type="button" class="btn sm secondary t-label retry" @click="load">Try again</button>
    </div>
    <p v-else class="t-capn c2 m0 body" role="status">Loading the review…</p>
  </BottomSheet>
</template>

<style scoped>
.m0 { margin: 0; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.g8 { gap: var(--space-s); }
/* The header and the verdict stay one row at the large text sizes: the words wrap, not the × or the icons. */
.row.hdr { gap: var(--space-s); flex-wrap: nowrap; }
.body { gap: var(--space-l); padding-top: var(--space-s); padding-bottom: var(--space-m); min-width: 0; }
.num { font-variant-numeric: tabular-nums; }
.c1 { color: var(--text-primary); }
.list { list-style: none; margin: 0; padding: 0; }
.list > li + li { border-top: 1px solid var(--color-border); }
.row.verdict { gap: var(--space-m); flex-wrap: nowrap; align-items: flex-start; }
.disc {
  display: grid; place-items: center; flex: none; width: var(--control-s); height: var(--control-s); margin-top: var(--space-2xs);
  border-radius: 50%; background: var(--color-action); color: var(--color-on-action);
}
.verdict :deep(.itip) { margin: calc((var(--control-hit) - 18px) / -2); margin-left: 0; }
/* Workout done's tiles. */
.stats { gap: var(--space-s); flex-wrap: nowrap; }
.stat { flex: 1 1 0; min-width: 0; gap: var(--space-2xs); padding: var(--space-m); border-radius: var(--radius-l); background: var(--color-surface-2); }
html.dt-xl .stats { flex-wrap: wrap; }
html.dt-xl .stat { flex-basis: 100%; }
.sect { padding-bottom: var(--space-xs); align-items: baseline; gap: var(--space-s); }
.lrow { min-height: var(--control-hit); gap: var(--space-s); flex-wrap: nowrap; align-items: center; }
.lname { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lspan { flex: none; white-space: nowrap; }
/* The large text sizes put a long lift's numbers under its name. */
html.dt-xl .lrow { flex-wrap: wrap; padding-block: var(--space-xs); }
html.dt-xl .lname { white-space: normal; }
.ltag { flex: none; min-width: 4.2em; justify-content: center; text-align: center; white-space: nowrap; }
.ltag.up { background: var(--color-action); color: var(--color-on-action); }
.ltag.down { color: var(--text-primary); }
.ltag.few { color: var(--text-tertiary); }
.morebtn { align-self: flex-start; margin-top: var(--space-xs); }
.mwell { gap: var(--space-s); padding: var(--space-m); }
.row.wline { flex-wrap: nowrap; align-items: baseline; }
html.dt-xl .row.wline { flex-wrap: wrap; }
.mbar { position: relative; }
.aimband { position: absolute; top: calc(-1 * var(--space-2xs)); bottom: calc(-1 * var(--space-2xs)); border-left: 1px solid var(--text-tertiary); border-right: 1px solid var(--text-tertiary); pointer-events: none; }
.brow { min-height: var(--control-hit); gap: var(--space-s); flex-wrap: nowrap; align-items: center; }
.bk { flex: none; width: 4.6em; }
.tip { gap: var(--space-s); flex-wrap: nowrap; align-items: center; padding: var(--space-s) var(--space-m); }
.ask { padding-top: var(--space-s); }
/* One line, whichever note shows, so answering moves nothing. */
.note1 { min-height: 1.35em; }
.retry { align-self: flex-start; }
</style>
