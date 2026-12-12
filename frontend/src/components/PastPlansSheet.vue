<script setup lang="ts">
import { computed, watch } from "vue";
import BottomSheet from "./BottomSheet.vue";
import Icon from "./Icon.vue";
import { todayInZone } from "../lib/dates";
import { planName } from "../lib/plan";
import { endLine, kindIcon, pastLine } from "../lib/planHistory";
import { loadPastPlans, pastPlans } from "../state/plan";
import { deviceTimeZone } from "../state/profile";
import { closeSheet, openPlanView, ui } from "../ui";

// Past plans (docs/training.md, Plan history): plans ended or replaced, latest first, each with its dates, how much was
// done and how it ended. One opens in the plan's sheet, read only, to use again or delete.
const open = computed(() => ui.sheet === "past-plans");
watch(open, (shown) => {
  if (shown) void loadPastPlans();
});
const today = computed(() => todayInZone(deviceTimeZone()));
</script>

<template>
  <BottomSheet :open="open" label="Past plans" full @close="closeSheet">
    <template #header>
      <div class="row hdr">
        <h2 class="t-head m0 grow">Past plans</h2>
        <button type="button" class="cbtn" aria-label="Close" @click="closeSheet"><Icon name="x" :size="18" /></button>
      </div>
    </template>
    <div class="col body" data-past-plans-sheet>
      <ul v-if="pastPlans.rows.length" class="list">
        <li v-for="row in pastPlans.rows" :key="row.id">
          <button type="button" class="row prow" :data-past-plan="planName(row)" @click="openPlanView(row.id)">
            <span class="tdisc" aria-hidden="true"><Icon :name="kindIcon(row.kind)" :size="18" :sw="2.2" /></span>
            <span class="col grow g2">
              <span class="t-bodys">{{ planName(row) }}</span>
              <span class="t-capn c2">{{ pastLine(row, today) }}</span>
              <span class="t-capn c3" data-past-plan-end>{{ endLine(row.endReason, row.replacedBy) }}</span>
            </span>
            <Icon name="right" :size="16" class="c3" />
          </button>
        </li>
      </ul>
      <p v-else-if="pastPlans.state === 'failed'" class="t-label c2 m0">Couldn't load your past plans. Looking back needs a connection.</p>
      <p v-else-if="pastPlans.state === 'loading'" class="t-label c2 m0">Loading…</p>
      <p v-else class="t-label c2 m0">No past plans yet.</p>
      <span class="t-capn c3">A plan comes here when you end it or a new one takes its place. Its workouts stay in History.</span>
    </div>
  </BottomSheet>
</template>

<style scoped>
.m0 { margin: 0; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.hdr { gap: var(--space-s); flex-wrap: nowrap; }
.body { gap: var(--space-l); }
.list { list-style: none; margin: 0; padding: 0; }
.list > li + li { border-top: 1px solid var(--color-border); }
.prow { width: 100%; min-height: 56px; gap: var(--space-m); padding: var(--space-s) 0; flex-wrap: nowrap; background: none; border: 0; color: inherit; text-align: left; }
</style>
