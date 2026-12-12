<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BottomSheet from "./BottomSheet.vue";
import Icon from "./Icon.vue";
import Segmented from "./Segmented.vue";
import TrainBadge from "./TrainBadge.vue";
import { addKindNote, kindName, kindOfPlan, planBadgeKind, PLAN_KIND_ORDER, scratchKind, type PlanKindId } from "../lib/plan";
import { plan } from "../state/plan";
import { closeSheet, openPlan, openPlanScratch, ui } from "../ui";

// Add a plan (docs/training.md → Cardio and Mobility plans): what it's for first, then how. Gym and Hybrid are built
// for you or started from scratch (Your own), in New plan as before; Cardio and Mobility start from scratch in their
// own short setup. Pick a plan and Import come later (step C).
const open = computed(() => ui.sheet === "plan-add");
const KINDS = PLAN_KIND_ORDER.map((value) => ({ value, label: kindName(value) }));

/** Opens on the first kind with no plan running (Gym with none), then on the last one picked. */
const kind = ref<PlanKindId>("gym");
let picked = false;
watch(open, (shown) => {
  if (!shown || picked) return;
  const running = new Set(plan.plans.map(kindOfPlan));
  kind.value = PLAN_KIND_ORDER.find((item) => !running.has(item)) ?? "gym";
});
watch(kind, () => { if (open.value) picked = true; });

const note = computed(() => addKindNote(kind.value, plan.plans));

interface Way { id: "build" | "own"; icon: string; title: string; line: string }
const ways = computed<Way[]>(() => {
  if (scratchKind(kind.value)) {
    return [{ id: "own", icon: "plus", title: "Start from scratch", line: "Your days, a name and a usual time for each. No exercises needed" }];
  }
  const hybrid = kind.value === "hybrid";
  return [
    { id: "build", icon: "layers", title: "Build it for me", line: hybrid ? "Hyrox: strength days and station days that build week by week" : "A few questions, then workouts that get harder week by week" },
    { id: "own", icon: "plus", title: "Start from scratch", line: "Your days and workout names. Add exercises now or later" },
  ];
});

function pick(way: Way["id"]) {
  const chosen = kind.value;
  if (scratchKind(chosen)) {
    openPlanScratch(chosen);
    return;
  }
  openPlan(way === "own" ? "custom" : null, false, null, chosen);
}
</script>

<template>
  <BottomSheet :open="open" label="Add a plan" @close="closeSheet">
    <template #header>
      <div class="row hdr">
        <h2 class="t-head m0 grow">Add a plan</h2>
        <button type="button" class="cbtn" aria-label="Close" @click="closeSheet"><Icon name="x" :size="18" /></button>
      </div>
    </template>
    <div class="col body" data-plan-add-sheet>
      <section class="col g8">
        <h3 class="t-label c2 m0">What's it for?</h3>
        <Segmented v-model="kind" label="What's it for?" :options="KINDS" data-plan-add-kind />
        <!-- Two lines kept, so changing the kind moves nothing under it. -->
        <p class="row t-capn c2 m0 knote" data-plan-add-note>
          <TrainBadge :kind="planBadgeKind(kind)" state="planned" class="kicon" />
          <span class="note2">{{ note }}</span>
        </p>
      </section>
      <ul class="list ways">
        <li v-for="way in ways" :key="way.id">
          <button type="button" class="row prow" :data-plan-add-way="way.id" @click="pick(way.id)">
            <span class="tdisc" aria-hidden="true"><Icon :name="way.icon" :size="18" /></span>
            <span class="col grow g2"><span class="t-bodys">{{ way.title }}</span><span class="t-capn c2 note2">{{ way.line }}</span></span>
            <Icon name="right" :size="16" class="c3" />
          </button>
        </li>
        <!-- Keeps the sheet one height: Cardio and Mobility have one way, Gym and Hybrid two. -->
        <li v-if="ways.length === 1" class="ghostrow" aria-hidden="true" />
      </ul>
    </div>
  </BottomSheet>
</template>

<style scoped>
.m0 { margin: 0; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.g8 { gap: var(--space-s); }
.hdr { gap: var(--space-s); flex-wrap: nowrap; }
.body { gap: var(--space-l); padding-bottom: var(--space-m); }
.list { list-style: none; margin: 0; padding: 0; }
.list > li + li { border-top: 1px solid var(--color-border); }
.prow { width: 100%; min-height: 56px; gap: var(--space-m); padding: var(--space-s) 0; flex-wrap: nowrap; background: none; border: 0; color: inherit; text-align: left; }
.note2 { min-height: calc(2 * 1.35em); }
.knote { gap: var(--space-xs); flex-wrap: nowrap; align-items: flex-start; }
.kicon { flex: none; margin-top: 2px; }
.ghostrow { min-height: calc(56px + 1.35em); border-top: 0 !important; }
</style>
