<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BehindRing from "./BehindRing.vue";
import BottomSheet from "./BottomSheet.vue";
import Icon from "./Icon.vue";
import Segmented from "./Segmented.vue";
import SwitchRow from "./SwitchRow.vue";
import { EQUIPMENT, EXPERIENCES, JOINTS, MAX_MINUTES, MIN_MINUTES, MINUTE_STEP, stepMinutes, toggled, type Experience } from "../lib/plan";
import { MOBILITY_MINUTES, planName } from "../lib/plan";
import { AREA_HINT, canSave, choicesOf, countLine, coveredBy, effectLine, headLine, isPicked, pickLabel, picksOf, prioritiesSummary, PRIORITY_KINDS, togglePick, type PriorityKind, type PriorityPick } from "../lib/priorities";
import { behindLine, type BehindRow } from "../lib/behind";
import { planBehindLine, plansBehind, type TrainingSettings } from "../lib/training";
import { behind as lagging, behindLoaded, loadBehind } from "../state/behind";
import { loadPlan, plan } from "../state/plan";
import { saveTraining, training } from "../state/training";
import { closeTraining, openPlanUpdate, toast, toastError, ui } from "../ui";

/**
 * Your training (README → Your training): time, experience, equipment, areas to go easy on, warm-up and
 * cool-down. Every new plan starts from them. Each change shows at once and is saved on the account.
 * Opened from Settings it sits over Settings, so closing goes back there.
 */
const open = computed(() => ui.sheet === "training" || (ui.trainingOver && ui.sheet !== null));
// The sheet under it closed or changed, so this goes with it.
watch(() => ui.sheet, () => { ui.trainingOver = false; });
// Opened away from Train, the plan may not have loaded yet: its answers stand in until these are saved.
// "Grow hamstrings first" (ui.ts `openGrowFirst`) opens it straight on Priorities with the muscle picked.
watch(() => [open.value, ui.trainingPick] as const, ([shown, muscle], [was]) => {
  if (shown !== was) {
    if (shown && plan.state === "idle") void loadPlan();
    if (shown && !behindLoaded.value) void loadBehind();
    view.value = "main";
  }
  if (shown && muscle) {
    ui.trainingPick = null;
    openPriorities();
    pickBehind(muscle);
  }
});

const answers = computed(() => training.value);
/** The time is the workout's own; the warm-up and cool-down add theirs. */
const totalLine = computed(() => {
  const { warmUp, coolDown, minutes } = answers.value;
  const extra = (warmUp ? MOBILITY_MINUTES : 0) + (coolDown ? MOBILITY_MINUTES : 0);
  const parts = warmUp && coolDown ? "the warm-up and cool-down" : warmUp ? "the warm-up" : "the cool-down";
  return extra ? `The workout itself. With ${parts}, about ${minutes + extra} min in all.` : "The workout itself, warming up included.";
});
/** The plans made with what these no longer are (the warm-up and cool-down they follow at once), updated one at a time. */
const behind = computed(() => plansBehind(plan.plans, answers.value));
const first = computed(() => behind.value[0] ?? null);
const several = computed(() => plan.plans.length > 1);

async function change(next: Partial<TrainingSettings>) {
  const error = await saveTraining({ ...answers.value, ...next });
  if (error) toastError(error);
}

function toggleEquipment(id: (typeof EQUIPMENT)[number]["id"]) {
  const next = toggled(answers.value.equipment, id, EQUIPMENT.map((item) => item.id));
  // A plan needs some equipment, so the last one stays on.
  if (next.length) void change({ equipment: next });
}

function toggleJoint(id: (typeof JOINTS)[number]["id"]) {
  void change({ goEasy: toggled(answers.value.goEasy, id, JOINTS.map((item) => item.id)) });
}

/**
 * Priorities (docs/training.md → Plans that grow): its own screen in the sheet, Balanced or picks from areas, groups
 * or muscles. Picks are a draft until Done, ‹ or ×; Pick priorities with none picked can't be kept, so Done waits and
 * leaving goes back to what was saved.
 */
const view = ref<"main" | "priorities">("main");
const mode = ref<"balanced" | "pick">("balanced");
const draft = ref<string[]>([]);
const kind = ref<PriorityKind>("group");
const MODES = [{ value: "balanced", label: "Balanced" }, { value: "pick", label: "Pick priorities" }];
const chips = computed(() => choicesOf(kind.value));
const savable = computed(() => canSave(mode.value, draft.value));

/**
 * Left behind lately (docs/training.md → Muscles left behind): as it was when Priorities opened, so numbers coming in
 * later move nothing. A ring marks them on the muscle chips too.
 */
const lagged = ref<BehindRow[]>([]);
const lagWeeks = ref(0);
const laggedIds = computed(() => lagged.value.map((row) => row.id));

function openPriorities() {
  draft.value = [...answers.value.priorities];
  mode.value = draft.value.length ? "pick" : "balanced";
  kind.value = picksOf(draft.value)[0]?.kind ?? "group";
  lagged.value = lagging.value?.rows.filter((row) => row.behind) ?? [];
  lagWeeks.value = lagging.value?.weeks ?? 0;
  view.value = "priorities";
}

/** Keeps the draft when it can be kept, then goes back to Your training or closes. */
function leavePriorities(close = false) {
  const next = mode.value === "balanced" ? [] : draft.value;
  if (savable.value && next.join() !== answers.value.priorities.join()) void change({ priorities: next });
  view.value = "main";
  if (close) closeTraining();
}

function tapChip(pick: PriorityPick) {
  const result = togglePick(draft.value, pick);
  if ("error" in result) toast(result.error);
  else draft.value = result.values;
}

const covering = (pick: PriorityPick) => (isPicked(draft.value, pick) ? null : coveredBy(draft.value, pick));

const muscleOf = (id: string): PriorityPick => ({ kind: "muscle", id });
/** On when it's picked, or inside a bigger pick (Legs has hamstrings). */
const pickedBehind = (id: string) => mode.value === "pick" && (isPicked(draft.value, muscleOf(id)) || !!coveredBy(draft.value, muscleOf(id)));

/** Pick on a left-behind muscle: picks it as a muscle (Pick priorities, the muscles shown); Picked takes it off. */
function pickBehind(id: string) {
  kind.value = "muscle";
  if (mode.value !== "pick") {
    mode.value = "pick";
    if (isPicked(draft.value, muscleOf(id))) return;
  }
  tapChip(muscleOf(id));
}
</script>

<template>
  <BottomSheet :open="open" :label="view === 'priorities' ? 'Priorities' : 'Your training'" :back="view === 'priorities' ? () => leavePriorities() : null" @close="view === 'priorities' ? leavePriorities(true) : closeTraining()">
    <template #header>
      <div v-if="view === 'priorities'" class="row hdr">
        <button type="button" class="cbtn" aria-label="Back to Your training" data-priorities-back @click="leavePriorities()"><Icon name="left" :size="18" /></button>
        <h2 class="t-head m0 grow">Priorities</h2>
        <button type="button" class="cbtn" aria-label="Close" @click="leavePriorities(true)"><Icon name="x" :size="18" /></button>
      </div>
      <div v-else class="row hdr">
        <h2 class="t-head m0 grow">Your training</h2>
        <button type="button" class="cbtn" aria-label="Close" @click="closeTraining"><Icon name="x" :size="18" /></button>
      </div>
    </template>

    <!-- Priorities: Balanced, or picks. The box keeps its height either way, so switching moves nothing. -->
    <div v-if="view === 'priorities'" class="col setup" data-priorities>
      <div v-if="lagged.length" class="col well lbwell" data-behind-prio>
        <span class="t-label c2">Left behind lately</span>
        <ul class="list">
          <li v-for="row in lagged" :key="row.id" class="row lbrow" :data-behind-prio-muscle="row.id">
            <span class="col g2 grow">
              <span class="row lbname"><BehindRing /><span class="t-bodys">{{ row.name }}</span></span>
              <span class="t-capn c2">{{ behindLine(row, lagWeeks) }}{{ row.helping ? ", only from other lifts" : "" }}</span>
            </span>
            <button
              type="button" class="btn sm t-label lbbtn" :class="pickedBehind(row.id) ? 'secondary' : 'primary'"
              :aria-label="`${pickedBehind(row.id) ? 'Picked' : 'Pick'} ${row.name.toLowerCase()}`" data-behind-pick @click="pickBehind(row.id)"
            >{{ pickedBehind(row.id) ? "Picked" : "Pick" }}</button>
          </li>
        </ul>
      </div>
      <Segmented :model-value="mode" label="Priorities" :options="MODES" data-priorities-mode @update:model-value="mode = $event as 'balanced' | 'pick'" />
      <div class="col g8 pbox">
        <template v-if="mode === 'balanced'">
          <span class="t-bodys">Every muscle the same</span>
          <span class="t-capn c2">Every muscle gets an even share of the sets, the same all block. Best when nothing lags, or to keep it simple.</span>
          <span class="t-capn c3">Pick priorities to grow an area, a group or a muscle first. You can come back to Balanced any time.</span>
        </template>
        <template v-else>
          <Segmented :model-value="kind" label="Pick from" :options="PRIORITY_KINDS" data-priorities-kind @update:model-value="kind = $event as PriorityKind" />
          <div class="row wrap chipbox" role="group" :aria-label="`Priorities: ${kind}s`">
            <button
              v-for="chip in chips" :key="chip.id" type="button" class="chip t-label"
              :class="{ on: isPicked(draft, chip) || covering(chip), dim: covering(chip) }"
              :aria-pressed="isPicked(draft, chip)" :data-priority="`${chip.kind}:${chip.id}`" @click="tapChip(chip)"
            ><span class="row chipin"><span>{{ pickLabel(chip) }}</span><BehindRing v-if="chip.kind === 'muscle' && laggedIds.includes(chip.id)" class="cring" :on="isPicked(draft, chip) || !!covering(chip)" /></span></button>
          </div>
          <span class="t-capn c3 note1">{{ kind === "area" ? AREA_HINT : "" }}</span>
          <span class="row g8 headrow"><span class="t-label clip" data-priorities-head>{{ headLine(draft, kind) }}</span><span class="t-capn c3 tnum">{{ countLine(draft, kind) }}</span></span>
          <span class="t-capn c2 note3" data-priorities-effect>{{ effectLine(draft, kind, answers.experience) }}</span>
        </template>
      </div>
    </div>

    <div v-else class="col setup" data-training-sheet>
      <p class="t-label c2 m0">Every plan you make starts from these. Change them here or in Settings → Training.</p>

      <div class="col g2">
      <div class="row stepper">
        <span class="t-label c2 grow">Time per workout</span>
        <span class="row steps">
          <button type="button" class="cbtn" aria-label="5 minutes less" :disabled="answers.minutes <= MIN_MINUTES" @click="change({ minutes: stepMinutes(answers.minutes, -MINUTE_STEP) })"><Icon name="minus" :size="16" /></button>
          <span class="t-ns val" aria-live="polite" data-training-minutes>{{ answers.minutes }} min</span>
          <button type="button" class="cbtn" aria-label="5 minutes more" :disabled="answers.minutes >= MAX_MINUTES" @click="change({ minutes: stepMinutes(answers.minutes, MINUTE_STEP) })"><Icon name="plus" :size="16" /></button>
        </span>
      </div>
      <span class="t-capn c2" data-training-total>{{ totalLine }}</span>
      </div>

      <div class="col g8">
        <span class="t-label c2">Experience</span>
        <Segmented :model-value="answers.experience" label="Experience" :options="EXPERIENCES" @update:model-value="change({ experience: $event as Experience })" />
      </div>

      <div class="col g8">
        <div class="row lrow"><span class="t-label c2 grow">Equipment</span><span class="t-capn c3">pick all you have</span></div>
        <div class="row wrap" role="group" aria-label="Equipment">
          <button
            v-for="item in EQUIPMENT" :key="item.id" type="button" class="chip t-label" :class="{ on: answers.equipment.includes(item.id) }"
            :aria-pressed="answers.equipment.includes(item.id)" @click="toggleEquipment(item.id)"
          ><span>{{ item.label }}</span></button>
        </div>
      </div>

      <div class="col g8">
        <span class="t-label c2">Go easy on</span>
        <div class="row wrap" role="group" aria-label="Go easy on">
          <button
            v-for="item in JOINTS" :key="item.id" type="button" class="chip t-label" :class="{ on: answers.goEasy.includes(item.id) }"
            :aria-pressed="answers.goEasy.includes(item.id)" @click="toggleJoint(item.id)"
          ><span>{{ item.label }}</span></button>
        </div>
      </div>

      <!-- Priorities: a row like the others, opening its own screen, so choosing moves nothing here. -->
      <button type="button" class="row prow" data-priorities-row @click="openPriorities">
        <span class="col grow g2">
          <span class="t-label c2">Priorities</span>
          <span class="t-bodys" data-priorities-summary>{{ prioritiesSummary(answers.priorities) }}</span>
        </span>
        <Icon name="right" :size="16" class="c3" />
      </button>

      <div class="col">
        <SwitchRow title="Mobility warm-up" caption="Moves for the muscles you'll train. 3 min, before the workout's time." :on="answers.warmUp" data-training-warm-up @toggle="change({ warmUp: !answers.warmUp })" />
        <SwitchRow title="Cool-down" caption="Stretches for the muscles you trained. 3 min, after the workout's time." :on="answers.coolDown" data-training-cool-down @toggle="change({ coolDown: !answers.coolDown })" />
        <SwitchRow
          title="Growth follows your diet"
          caption="On a cut, priority sets hold instead of stepping up. When gaining, they step up a week more. At maintenance, as planned."
          :on="answers.followDiet ?? true" data-training-follow-diet @toggle="change({ followDiet: !(answers.followDiet ?? true) })"
        />
      </div>

      <div v-if="first" class="well col g8" data-training-plan-note>
        <span class="t-label">{{ planBehindLine(first.changes, several ? planName(first.plan) : null) }}</span>
        <button type="button" class="btn sm primary t-label upd" data-training-update @click="openPlanUpdate(first.plan.id)">{{ several ? `Update ${planName(first.plan)}` : "Update plan" }}</button>
      </div>
      <p v-else-if="plan.plans.length" class="t-capn c2 m0" data-training-plan-note>{{ several ? "Your plans use these." : "Your plan uses these." }} The warm-up and cool-down switch on {{ several ? "them" : "it" }} at once.</p>
      <span class="t-capn c3">Training suggestions, not medical advice.</span>
    </div>

    <template v-if="view === 'priorities'" #footer>
      <button type="button" class="btn primary block t-bodys" :disabled="!savable" data-priorities-done @click="leavePriorities()">Done</button>
    </template>
  </BottomSheet>
</template>

<style scoped>
.m0 { margin: 0; }
.g8 { gap: var(--space-s); }
.g2 { gap: var(--space-2xs); }
.upd { align-self: flex-start; }
.hdr { gap: var(--space-s); flex-wrap: nowrap; }
.setup { gap: var(--space-l); }
.lrow { gap: var(--space-s); }
.wrap { flex-wrap: wrap; column-gap: var(--space-s); row-gap: 0; }
/* At the largest text size the buttons and the value move under the label together. */
.stepper { gap: var(--space-s); flex-wrap: wrap; }
.steps { gap: var(--space-s); flex-wrap: nowrap; flex: none; margin-inline-start: auto; }
.val { min-width: var(--control-hit); text-align: center; font-variant-numeric: tabular-nums; white-space: nowrap; }
.prow { width: 100%; min-height: 56px; gap: var(--space-m); padding: var(--space-s) 0; flex-wrap: nowrap; background: none; border: 0; color: inherit; text-align: left; font: inherit; }
/* The box holds the tallest content (13 muscles in four rows), so Balanced and the lists move nothing. */
.pbox { min-height: 330px; }
.chipbox { min-height: calc(4 * var(--control-hit)); align-content: flex-start; }
.chip.dim { opacity: 0.55; }
.chipin { gap: 0; align-items: center; flex-wrap: nowrap; }
.cring { margin-left: 5px; }
.list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.lbwell { gap: var(--space-s); padding: var(--space-m); }
.lbrow { gap: var(--space-s); align-items: center; flex-wrap: nowrap; padding-block: var(--space-2xs); }
/* The ring stays by the name at every text size; at the largest the button goes under the words. */
.lbname { gap: 6px; align-items: center; flex-wrap: nowrap; }
/* Wide enough for Picked, so the tap moves nothing. */
.lbbtn { flex: none; min-width: 6.5em; justify-content: center; }
.note1 { min-height: 1.35em; }
/* Three lines kept, so picking moves nothing under it. */
.note3 { min-height: calc(1.35em * 3); }
.headrow { justify-content: space-between; align-items: baseline; flex-wrap: nowrap; }
.clip { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.headrow > .tnum { flex: none; font-variant-numeric: tabular-nums; }
</style>
