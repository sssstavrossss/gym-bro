<script setup lang="ts">
import { computed } from "vue";
import Icon from "./Icon.vue";
import TrainBadge from "./TrainBadge.vue";
import { kindOfPlan, planBadgeKind, planName, workoutsFrom } from "../lib/plan";
import type { DraftWorkout } from "../lib/workout";
import { linkChoices, linkPlan, linkToast, workoutKindOf, type PlanLink } from "../lib/workoutLog";
import { plan } from "../state/plan";
import { planNext, weekOf } from "../state/sideBySide";
import { changeDone, exerciseItem, linkDone, workout, workoutHistory } from "../state/workout";
import { toast, toastError } from "../ui";

// Count it for a plan? (docs/training.md, Logging and links): on Workout done, for a workout done outside every plan
// when a plan of its kind runs (and had started by its day). A tap saves, with Undo; nothing picked leaves it as it
// is, and History's row says "Link?" until it's answered. An answer can change here, from History, any time.
const props = defineProps<{ draft: DraftWorkout }>();

const kind = computed(() => props.draft.kind
  ?? workoutHistory.rows.find((row) => row.id === props.draft.id)?.kind
  ?? workoutKindOf(props.draft.exercises.map((exercise) => exerciseItem(exercise.exerciseId)?.category)));
const target = computed(() => linkPlan({
  kind: kind.value,
  date: props.draft.date,
  status: props.draft.skipped && !props.draft.exercises.length ? "skipped" : "done",
  planWorkoutId: props.draft.plan?.workoutId ?? null,
  planLink: props.draft.planLink ?? null,
  planId: props.draft.linkPlanId ?? null,
}, plan.plans));
/** The plan's next workout. Counted as one already, its row names that one instead (`counted`). */
const next = computed(() => {
  if (!target.value) return null;
  const waiting = workout.pending.filter((item) => item.id !== props.draft.id).flatMap((item) => (item.plan ? [item.plan] : []));
  return planNext(target.value, waiting);
});
const counted = computed(() => (props.draft.planLink === "instead" && target.value
  ? target.value.workouts.find((item) => item.id === props.draft.plan?.workoutId)?.name ?? null
  : null));
const after = computed(() => {
  const plan = target.value;
  const now = next.value;
  return plan && now && plan.workouts.length > 1 ? workoutsFrom(plan.workouts, now.turns, weekOf(plan.id).swaps)(now.position + 1).workout.name : null;
});
const choices = computed(() => (target.value ? linkChoices(target.value, next.value, after.value, counted.value) : []));
const picked = computed(() => props.draft.planLink ?? null);
const badge = computed(() => (target.value ? planBadgeKind(kindOfPlan(target.value)) : "strength"));

async function pick(value: PlanLink) {
  const plan = target.value;
  if (!plan || value === picked.value) return;
  const as = value === "instead" ? counted.value ?? next.value?.workout.name ?? null : null;
  const { undo, error } = await linkDone(props.draft, value, plan.id, next.value);
  if (error) {
    toastError(error);
    return;
  }
  toast(linkToast(value, plan, as), {
    label: "Undo",
    run: () => {
      void changeDone(props.draft, undo).then((failed) => { if (failed) toastError(failed); });
    },
  });
}
</script>

<template>
  <section v-if="target" class="col g4 offer" aria-labelledby="done-link" data-plan-offer>
    <h3 id="done-link" class="row g8 t-label c2 m0 ohead"><TrainBadge :kind="badge" state="done" /> Count it for {{ planName(target) }}?</h3>
    <div class="col" role="radiogroup" aria-labelledby="done-link">
      <button
        v-for="choice in choices" :key="choice.value" type="button" class="row lrow" role="radio" :aria-checked="picked === choice.value"
        :data-link="choice.value" @click="pick(choice.value)"
      >
        <span class="radio" :class="{ on: picked === choice.value }" aria-hidden="true"><Icon v-if="picked === choice.value" name="check" :size="14" :sw="2.6" /></span>
        <span class="col grow g2"><span class="t-bodys">{{ choice.title }}</span><span class="t-capn c2 line2">{{ choice.line }}</span></span>
      </button>
    </div>
    <span class="t-capn c3">Either way it counts in your week, your totals and the graphs. You can change this from History.</span>
  </section>
</template>

<style scoped>
.m0 { margin: 0; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.g4 { gap: var(--space-xs); }
.g8 { gap: var(--space-s); }
.offer { padding: var(--space-m); border-radius: var(--radius-l); background: var(--color-surface-2); }
.ohead { align-items: center; flex-wrap: nowrap; }
.lrow { width: 100%; min-height: var(--control-hit); gap: var(--space-m); padding: var(--space-s) 0; flex-wrap: nowrap; align-items: flex-start; background: none; border: 0; color: inherit; text-align: left; }
/* Two lines kept, so a choice's line changing never moves the rows under it. */
.line2 { min-height: calc(2 * 1.35em); }
.radio { flex: none; width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; box-shadow: inset 0 0 0 2px var(--color-border); }
.radio.on { background: var(--color-action); color: var(--color-on-action); box-shadow: none; }
</style>
