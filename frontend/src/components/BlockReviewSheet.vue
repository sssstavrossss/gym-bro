<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import Bar from "./Bar.vue";
import BehindRing from "./BehindRing.vue";
import BottomSheet from "./BottomSheet.vue";
import Icon from "./Icon.vue";
import InfoTip from "./InfoTip.vue";
import Segmented from "./Segmented.vue";
import {
  aimBand, ANSWERS, answerNote, answerValue, bodyRows, conditioningHeader, conditioningRow, HYBRID_RULE, liftRow, liftsHeader, muscleBars, nextLine,
  reasonLine, reviewSub, setsHeader, statTiles, tipLine, verdictIcon, verdictLabel, VERDICT_RULE, withLine, type AnswerValue, type BlockReview,
} from "../lib/blockReview";
import { todayInZone } from "../lib/dates";
import {
  areaBars, isPeriod, minuteBars, periodNext, periodReason, periodRule, periodSub, periodTiles, periodTip, periodTitle, workoutSection,
  type AnyReview, type PeriodReview,
} from "../lib/periodReview";
import { answersOf, kindOfPlan, planName, scratchKind, type Split } from "../lib/plan";
import { picksText, type PriorityPick } from "../lib/priorities";
import {
  growAsk, growDone, growPick, keptLine, picksFor, startingPicks, swapKey, swapsIntro, swapsSub, swapsTitle, swapsToast, swapWhy,
  type ReviewSwaps, type SwapItem, type SwapPick,
} from "../lib/swaps";
import { exercises, loadExercises } from "../state/exercises";
import { answerSwaps, loadBlockReview, markReview, planById, savePlan } from "../state/plan";
import { deviceTimeZone } from "../state/profile";
import { NUMBERS } from "../lib/trainingNumbers";
import { closeReview, openPlan, openPlanScratch, openPlanView, openWorkout, toast, toastError, ui } from "../ui";

// A block's review (docs/training.md → Block review; README → Training plans): the verdict and why, what was done,
// the lifts first weeks against last, sets a week per muscle against the aim, body and food, what the next block
// does with one tip at most, and How was this block?. Opening it marks it seen, so Up next stops offering it.
// A Hybrid block adds its stations and runs; a Cardio or Mobility plan's 6 weeks have their own middle (F3): its
// workouts' pace or how they felt, minutes a week, a Mobility plan's areas, and body and food for Cardio.
// Plans that grow (B3): a muscle under its aim gets Apply (grow it first next block), and the next block's accessory
// swaps open a second screen in this sheet, "Swaps for block N"; ← comes back to the review where it was left.
const open = computed(() => ui.sheet === "block-review" || (ui.reviewOver && ui.review != null));
// Over the exercise page: another sheet opening (Edit plan) takes its place.
watch(() => ui.sheet, () => { ui.reviewOver = false; });
const target = computed(() => ui.review);

const review = ref<AnyReview | null>(null);
/** The two shapes: a block's (Gym, Hybrid) and 6 weeks' (Cardio, Mobility). */
const block = computed<BlockReview | null>(() => (review.value && !isPeriod(review.value) ? review.value : null));
const period = computed<PeriodReview | null>(() => (review.value && isPeriod(review.value) ? review.value : null));
const failed = ref("");
const showMore = ref(false);
const answer = ref<AnswerValue>("");
let seq = 0;
const sheet = ref<InstanceType<typeof BottomSheet> | null>(null);
/** The review, or the next block's swaps over it. */
const screen = ref<"review" | "swaps">("review");
const swaps = ref<ReviewSwaps | null>(null);
/** The swaps sheet's rows set to Swap, by `swapKey`. */
const picked = ref<Set<string>>(new Set());
/** What Apply did on the tip, so its line says so. */
const grown = ref<{ pick: PriorityPick; replaced: PriorityPick | null } | null>(null);
let reviewScroll = 0;

async function load() {
  const at = target.value;
  if (!at) return;
  const mine = ++seq;
  failed.value = "";
  if (review.value?.planId !== at.planId || review.value.block !== at.block) {
    review.value = null;
    swaps.value = null;
    grown.value = null;
  }
  const got = await loadBlockReview(at.planId, at.block);
  if (mine !== seq) return;
  if (typeof got === "string") {
    if (!review.value) failed.value = got;
    return;
  }
  review.value = got;
  swaps.value = isPeriod(got) ? null : got.swaps ?? null;
  answer.value = answerValue(got.answer);
  // Opened: Up next's line goes. The answer, if there is one, stays as it was.
  const error = await markReview(at.planId, at.block, null);
  if (error && mine === seq) toastError(error);
}

watch(open, (shown) => {
  if (!shown) return;
  showMore.value = false;
  screen.value = "review";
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
/** Other plans counted in sets a week (docs/training.md → Sets counted across plans), by name; an ended one is "another plan". */
const withText = computed(() => {
  const ids = block.value?.with ?? [];
  return withLine([...new Set(ids.map((id) => {
    const other = planById(id);
    return other ? planName(other) : "another plan";
  }))]);
});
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
  if (screen.value === "swaps") return backToReview;
  const from = target.value?.from;
  if (from === "history") return () => openPlanView(target.value!.planId);
  if (from === "done") return () => openWorkout();
  if (from === "exercise") return closeReview;
  return null;
});

const backLabel = computed(() => {
  const from = target.value?.from;
  if (from === "history") return "Back to the plan";
  if (from === "exercise") return `Back to ${exercises.items.find((item) => item.id === ui.exercise)?.name ?? "the exercise"}`;
  return "Back to Workout done";
});

function editPlan() {
  const at = target.value;
  if (!at || !active.value) return;
  ui.planViewId = at.planId;
  const kind = scratchKind(active.value.kind) ? kindOfPlan(active.value) : null;
  if (kind === "cardio" || kind === "mobility") openPlanScratch(kind, at.planId, at.from === "history");
  else openPlan(null, at.from === "history", at.planId);
}

// Apply on a muscle under its aim: it grows first next block, while that block hasn't begun. A Gym plan from a split.
const grow = computed(() => {
  const current = block.value;
  const plan = active.value;
  if (!current?.next || current.next.starts != null || current.tip?.kind !== "underAim" || !current.tip.muscle) return null;
  if (!plan || scratchKind(plan.kind) || plan.kind === "hybrid" || plan.split === "hyrox") return null;
  return growPick(current.tip.muscle, plan.priorities ?? []);
});
const tipText = computed(() => {
  const line = tip.value?.line ?? "";
  const nextBlock = block.value?.next?.block ?? 0;
  if (grown.value) return growDone(grown.value.pick, nextBlock, grown.value.replaced);
  return grow.value ? growAsk(line, grow.value.pick, nextBlock) : line;
});

/** The swaps as they are now, after Apply changed the plan (what's offered follows its exercises). */
async function refreshSwaps() {
  const at = target.value;
  if (!at) return;
  const got = await loadBlockReview(at.planId, at.block);
  if (typeof got !== "string" && !isPeriod(got) && target.value?.planId === at.planId && target.value.block === at.block) swaps.value = got.swaps ?? null;
}

async function applyGrow() {
  const offer = grow.value;
  const plan = active.value;
  const nextBlock = block.value?.next?.block;
  if (!offer || !plan || !nextBlock) return;
  const before = [...(plan.priorities ?? [])];
  const error = await savePlan({ ...answersOf(plan), priorities: offer.values }, plan.id);
  if (error) {
    toastError(error);
    return;
  }
  grown.value = { pick: offer.pick, replaced: offer.replaced };
  void refreshSwaps();
  toast(`Block ${nextBlock} grows ${picksText(offer.values)}`, {
    label: "Undo",
    run: async () => {
      const now = planById(plan.id);
      if (!now) return;
      const undone = await savePlan({ ...answersOf(now), priorities: before }, plan.id);
      if (undone) toastError(undone);
      else {
        grown.value = null;
        void refreshSwaps();
      }
    },
  });
}

function openSwaps() {
  if (!swaps.value?.open) return;
  reviewScroll = sheet.value?.body?.scrollTop ?? 0;
  picked.value = startingPicks(swaps.value);
  screen.value = "swaps";
  void nextTick(() => sheet.value?.body?.scrollTo({ top: 0 }));
}

function backToReview() {
  screen.value = "review";
  void nextTick(() => sheet.value?.body?.scrollTo({ top: reviewScroll }));
}

const swapping = computed(() => swaps.value?.items.filter((item) => picked.value.has(swapKey(item))).length ?? 0);
const isSwapped = (item: SwapItem) => picked.value.has(swapKey(item));

function toggleSwap(item: SwapItem) {
  const next = new Set(picked.value);
  const key = swapKey(item);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  picked.value = next;
}

/** Swap the rows set to Swap, or Keep all with none. The answer before comes back with Undo. */
async function answerSwapsWith(keys: Set<string>) {
  const at = target.value;
  const current = swaps.value;
  if (!at || !current) return;
  const chosen = picksFor(current, keys);
  const before: SwapPick[] | null = current.state ? picksFor(current, new Set(current.items.filter((item) => item.swapped).map(swapKey))) : null;
  const result = await answerSwaps(at.planId, at.block, chosen);
  if (typeof result === "string") {
    toastError(result);
    return;
  }
  swaps.value = result.swaps;
  backToReview();
  toast(swapsToast(chosen.length, current.block), {
    label: "Undo",
    run: async () => {
      const undone = await answerSwaps(at.planId, at.block, before);
      if (typeof undone === "string") toastError(undone);
      else if (target.value?.planId === at.planId && target.value.block === at.block) swaps.value = undone.swaps;
    },
  });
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
  <BottomSheet ref="sheet" :open="open" :label="screen === 'swaps' ? `Swaps for block ${swaps?.block ?? ''}` : `${title} review`" full :back="back" @close="closeReview">
    <template #header>
      <div v-if="screen === 'swaps' && swaps" class="row hdr">
        <button type="button" class="cbtn" aria-label="Back to the review" data-swaps-back @click="backToReview"><Icon name="left" :size="18" /></button>
        <span class="col grow g2">
          <h2 class="t-head m0" data-swaps-title>Swaps for block {{ swaps.block }}</h2>
          <span class="t-capn c2">Starts with your next workout</span>
        </span>
        <button type="button" class="cbtn" aria-label="Close" @click="closeReview"><Icon name="x" :size="18" /></button>
      </div>
      <div v-else class="row hdr">
        <button v-if="back" type="button" class="cbtn" :aria-label="backLabel" data-review-back @click="back()"><Icon name="left" :size="18" /></button>
        <span class="col grow g2">
          <h2 class="t-head m0" data-review-title>{{ title }}</h2>
          <span class="t-capn c2" data-review-sub>{{ sub || " " }}</span>
        </span>
        <button type="button" class="cbtn" aria-label="Close" @click="closeReview"><Icon name="x" :size="18" /></button>
      </div>
    </template>

    <!-- The next block's swaps, like Update plan's list: each row can stay as it is. -->
    <div v-if="screen === 'swaps' && swaps" class="col body" data-swaps>
      <p class="t-label c2 m0">{{ swapsIntro(swaps.goEasy) }}</p>
      <ul class="list">
        <li v-for="item in swaps.items" :key="swapKey(item)" class="row swrow" :data-swap="item.from">
          <span class="col grow g2">
            <span class="t-capn c3">{{ item.workout }}</span>
            <!-- Both texts take the cell, one hidden, so Keep and Swap change the words and not the row's height. -->
            <span class="t-body stack">
              <span :class="{ hide: !isSwapped(item) }" :aria-hidden="!isSwapped(item)">{{ nameOf(item.from) }} → {{ nameOf(item.to) }}</span>
              <span class="c2" :class="{ hide: isSwapped(item) }" :aria-hidden="isSwapped(item)">{{ nameOf(item.from) }}</span>
            </span>
            <span class="t-capn c2 ell">{{ isSwapped(item) ? swapWhy(item) : "stays" }}</span>
          </span>
          <button type="button" class="btn sm secondary t-label kbtn" :aria-pressed="!isSwapped(item)" :aria-label="`${isSwapped(item) ? 'Keep' : 'Swap'} ${nameOf(item.from)}`" @click="toggleSwap(item)">{{ isSwapped(item) ? "Keep" : "Swap" }}</button>
        </li>
      </ul>
      <p class="t-capn c3 m0">{{ keptLine(swaps.kept, nameOf) }}</p>
    </div>
    <div v-else-if="review" class="col body" data-block-review :data-verdict="review.verdict">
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
        <p v-if="withText" class="t-capn c3 m0 withline" data-review-with>{{ withText }}</p>
        <div class="col well mwell">
          <div v-for="item in muscles" :key="item.muscle" class="col g2" :data-review-muscle="item.muscle">
            <div class="row g8 wline">
              <span class="t-label grow">{{ item.label }}<span v-if="item.behind" class="t-capn c2 rtag" data-review-behind><BehindRing class="rring" />left behind</span></span>
              <span class="t-capn num" :class="item.under ? 'c1' : 'c2'">{{ item.value }}</span>
            </div>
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
          <span class="t-capn grow" data-review-tip-line>{{ tipText }}</span>
          <button v-if="grow && !grown" type="button" class="btn sm secondary t-label" data-review-apply @click="applyGrow">Apply</button>
          <button v-else-if="tip.edit && canEdit && !grown" type="button" class="btn sm secondary t-label" data-review-edit @click="editPlan">Edit plan</button>
        </div>
        <!-- The next block's accessory swaps: opt in, a row each, main lifts stay. -->
        <button v-if="swaps" type="button" class="row well swaprow" :disabled="!swaps.open" data-review-swaps :data-state="swaps.state ?? 'ask'" @click="openSwaps">
          <Icon name="swap" :size="16" class="c2" />
          <span class="col grow g2">
            <span class="t-label">{{ swapsTitle(swaps) }}</span>
            <span class="t-capn c2 sub2">{{ swapsSub(swaps) }}</span>
          </span>
          <Icon v-if="swaps.open" name="right" :size="16" class="c3" />
        </button>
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

    <template v-if="screen === 'swaps' && swaps" #footer>
      <div class="row g8 foot">
        <button type="button" class="btn secondary t-bodys grow" data-swaps-keep @click="answerSwapsWith(new Set())">Keep all</button>
        <button type="button" class="btn primary t-bodys grow" data-swaps-swap :disabled="!swapping" @click="answerSwapsWith(picked)">Swap {{ swapping }}</button>
      </div>
    </template>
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
.withline { padding-bottom: var(--space-xs); }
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
/* Under the aim block after block (docs/training.md → Muscles left behind): the ring and its words by the name. */
.rtag { white-space: nowrap; margin-left: var(--space-xs); }
.rring { margin-right: 4px; vertical-align: 0; }
.aimband { position: absolute; top: calc(-1 * var(--space-2xs)); bottom: calc(-1 * var(--space-2xs)); border-left: 1px solid var(--text-tertiary); border-right: 1px solid var(--text-tertiary); pointer-events: none; }
.brow { min-height: var(--control-hit); gap: var(--space-s); flex-wrap: nowrap; align-items: center; }
.bk { flex: none; width: 4.6em; }
.tip, .swaprow { gap: var(--space-s); flex-wrap: nowrap; align-items: center; padding: var(--space-s) var(--space-m); }
.swaprow { width: 100%; min-height: var(--control-hit); border: 0; color: inherit; text-align: left; font: inherit; cursor: pointer; }
.swaprow:disabled { cursor: default; }
.swrow { min-height: var(--control-hit); gap: var(--space-s); flex-wrap: nowrap; align-items: center; padding-block: var(--space-xs); }
.ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* Two lines kept for the row's second line, so answering (a shorter line) moves nothing under it. */
.sub2 { min-height: 2lh; }
.stack { display: grid; }
.stack > * { grid-area: 1 / 1; }
.stack > .hide { visibility: hidden; }
/* Keep and Swap take one width, so a tap changes the word and moves nothing. */
.kbtn { flex: none; min-width: 5.2em; justify-content: center; }
.foot { flex-wrap: nowrap; }
.ask { padding-top: var(--space-s); }
/* One line, whichever note shows, so answering moves nothing. */
.note1 { min-height: 1.35em; }
.retry { align-self: flex-start; }
</style>
