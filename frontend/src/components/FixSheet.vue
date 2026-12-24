<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BottomSheet from "./BottomSheet.vue";
import Icon from "./Icon.vue";
import InfoTip from "./InfoTip.vue";
import TrainBadge from "./TrainBadge.vue";
import { addDays, todayInZone } from "../lib/dates";
import { planBadgeKind, scratchKind, type PlanKindId } from "../lib/plan";
import {
  CLASH_RESEARCH, CLASH_SHORT, CLASH_WHY, clashesOf, dayShort, daysText, daysWithout, fixOptions, giverOf, ITEM_WORDS, pairLine, templateClashes,
  templateOf, weekItems, weekly,
} from "../lib/sideBySide";
import { weekStart } from "../lib/trainingNumbers";
import { addWeekChange, mainPlanId, plan, undoWeekChange } from "../state/plan";
import { deviceTimeZone } from "../state/profile";
import { sidePlans } from "../state/sideBySide";
import { closeSheet, openPlan, openPlanScratch, toast, toastError, ui } from "../ui";

// Fix on a clash between plans (docs/training.md → Plans side by side): the week around it, why it matters, and what
// to do about it, each just for this week; the plan that gives way first. Nothing changes until the button. With a
// week that repeats, days for the plan that would avoid it every week.
const open = computed(() => ui.sheet === "fix");
const today = ref(todayInZone(deviceTimeZone()));
const plans = computed(() => (open.value ? sidePlans(today.value) : []));
const items = computed(() => weekItems(plans.value, plan.week, today.value));
const clash = computed(() => clashesOf(items.value, plan.week, today.value).find((each) => each.key === ui.fixKey) ?? null);
const main = computed(() => mainPlanId());
const options = computed(() => (clash.value ? fixOptions(clash.value, { plans: plans.value, changes: plan.week, today: today.value, main: main.value }) : []));
const picked = ref("");
const chosen = computed(() => options.value.find((option) => option.id === picked.value) ?? options.value[0] ?? null);
const saving = ref(false);
watch(open, (now) => {
  if (!now) return;
  today.value = todayInZone(deviceTimeZone());
  picked.value = options.value[0]?.id ?? "";
});

const nameOf = (id: string) => plans.value.find((each) => each.id === id)?.name ?? "";
const kindOf = (id: string) => (plans.value.find((each) => each.id === id)?.kind ?? "gym") as PlanKindId;
const giver = computed(() => (clash.value ? giverOf(clash.value, main.value) : null));
/** "Upper / Lower is your main plan, so 10K base gives way first". */
const whoLine = computed(() => {
  const c = clash.value;
  if (!c || !giver.value) return "";
  const mainHere = c.a.planId === main.value || c.b.planId === main.value;
  return mainHere
    ? `${nameOf(main.value!)} is your main plan, so ${nameOf(giver.value)} gives way first`
    : `Neither is your main plan, so either can give way`;
});

/** This week a day a row: what each plan does, the two days of the clash marked. */
const days = computed(() => {
  const monday = weekStart(today.value);
  return Array.from({ length: 7 }, (_, at) => {
    const date = addDays(monday, at);
    return { date, label: `${dayShort(date)} ${Number(date.slice(8))}`, here: items.value.filter((item) => item.date === date) };
  });
});
const hot = (date: string) => !!clash.value && (clash.value.a.date === date || clash.value.b.date === date);
const inClash = (key: string) => !!clash.value && (clash.value.a.key === key || clash.value.b.key === key);

// The usual week (docs/training.md → Plans side by side → Days that avoid clashes): when every plan's week repeats and
// the clash is in it, the days for the plan that gives way that avoid it, or why none do.
const usual = computed(() => {
  if (!clash.value || !giver.value || !weekly(plans.value, plan.week, today.value)) return null;
  const templates = plans.value.map((each) => templateOf(each, plan.week, today.value));
  if (!templateClashes(templates).length) return null;
  const mine = plans.value.find((each) => each.id === giver.value)!;
  const best = daysWithout(mine, templates.filter((each) => each.id !== mine.id), plan.week, today.value);
  const workouts = templates.reduce((sum, each) => sum + each.days.length, 0);
  const legs = templates.reduce((sum, each) => sum + each.loads.filter((load) => load === "legs").length, 0);
  return { name: mine.name, now: daysText(mine.weekdays), best: best.length ? daysText(best) : "", workouts, legs };
});
function changeDays() {
  const id = giver.value;
  if (!id) return;
  const kind = kindOf(id);
  if (scratchKind(kind)) openPlanScratch(kind, id);
  else openPlan(null, false, id);
}

async function apply() {
  const option = chosen.value;
  if (!option || saving.value) return;
  saving.value = true;
  const saved = await addWeekChange(option.change);
  saving.value = false;
  if (typeof saved === "string") return toastError(saved);
  closeSheet();
  toast(option.id === "keep" ? "Kept both, this week" : `${option.label}: done`, {
    label: "Undo",
    run: async () => {
      const error = await undoWeekChange(saved.id);
      if (error) toastError(error);
    },
  });
}
</script>

<template>
  <BottomSheet :open="open && !!clash" label="Fix a clash" full @close="closeSheet">
    <template #header>
      <div class="row hdr">
        <span class="col grow g2">
          <h2 class="t-head m0" data-fix-title>{{ clash ? pairLine(clash) : "" }}</h2>
          <span class="t-capn c2">{{ clash ? CLASH_SHORT[clash.kind] : "" }}</span>
        </span>
        <button type="button" class="cbtn" aria-label="Close" @click="closeSheet"><Icon name="x" :size="18" /></button>
      </div>
    </template>
    <div v-if="clash" class="col setup" data-fix>
      <ol class="list fweek" aria-label="This week">
        <li v-for="day in days" :key="day.date" class="row fday" :class="{ hot: hot(day.date), past: day.date < today }" :data-fix-day="day.date">
          <span class="t-label fdn" :class="hot(day.date) ? 'c1' : 'c3'">{{ day.label }}</span>
          <span class="col grow g2">
            <span v-if="!day.here.length" class="t-capn c3">Rest</span>
            <span v-for="item in day.here" :key="item.key" class="row fitem">
              <TrainBadge :kind="planBadgeKind(kindOf(item.planId))" :state="item.done ? 'done' : 'planned'" />
              <span class="t-capn" :class="inClash(item.key) ? 'c1' : 'c2'">{{ item.name }}<span class="c3">{{ item.done ? " · done" : "" }}{{ item.light ? " · lighter legs" : ITEM_WORDS[item.load] ? ` · ${ITEM_WORDS[item.load]}` : "" }}</span></span>
            </span>
          </span>
        </li>
      </ol>

      <div class="row well tip">
        <Icon name="info" :size="16" class="c2" />
        <span class="t-capn grow">{{ CLASH_WHY[clash.kind] }}</span>
        <InfoTip label="Why this is a clash">{{ CLASH_RESEARCH }}</InfoTip>
      </div>

      <div class="col g8">
        <span class="t-label c2" data-fix-who>{{ whoLine }}</span>
        <div class="col" role="radiogroup" aria-label="Fix it">
          <button
            v-for="option in options" :key="option.id" type="button" class="row orow" role="radio" :aria-checked="chosen?.id === option.id"
            :data-fix-option="option.change.kind" @click="picked = option.id"
          >
            <span class="radio" :class="{ on: chosen?.id === option.id }" aria-hidden="true"><Icon v-if="chosen?.id === option.id" name="check" :size="14" :sw="2.6" /></span>
            <span class="col grow g2"><span class="t-bodys">{{ option.title }}</span><span class="t-capn c2">{{ option.line }}</span></span>
          </button>
        </div>
      </div>

      <div v-if="usual" class="col g8 well" data-fix-usual>
        <span class="t-label">Every week, with these days</span>
        <template v-if="usual.best">
          <span class="t-capn c2">{{ usual.name }} on {{ usual.best }} instead of {{ usual.now }} has no clash at all.</span>
          <button type="button" class="btn sm secondary t-label self" data-fix-days @click="changeDays">Change days</button>
        </template>
        <span v-else class="t-capn c2">No days for {{ usual.name }} avoid it: {{ usual.workouts }} workouts in 7 days, {{ usual.legs }} of them legs. Fix it each week, or a plan with fewer legs days would.</span>
      </div>
    </div>
    <template #footer>
      <button type="button" class="btn primary block t-bodys" :disabled="saving || !chosen" data-fix-apply @click="apply">{{ chosen?.label ?? "Keep both" }}</button>
    </template>
  </BottomSheet>
</template>

<style scoped>
.m0 { margin: 0; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.g8 { gap: var(--space-s); }
.c1 { color: var(--text-primary); }
.row.hdr { gap: var(--space-s); flex-wrap: nowrap; }
.setup { gap: var(--space-l); padding-bottom: var(--space-m); }
.list { list-style: none; margin: 0; padding: 0; }
.self { align-self: flex-start; }
/* The week as a list, the two days in the clash marked with the accent's edge. */
.fweek > li { padding-block: var(--space-xs); }
.fday { gap: var(--space-m); flex-wrap: nowrap; align-items: baseline; }
.fday.hot { box-shadow: inset 3px 0 0 var(--color-action); padding-left: var(--space-s); }
.fday.past { opacity: 0.6; }
.fdn { width: 4.2em; flex: none; white-space: nowrap; }
.fitem { gap: var(--space-xs); flex-wrap: nowrap; align-items: center; }
.tip { gap: var(--space-s); flex-wrap: nowrap; align-items: center; padding: var(--space-s) var(--space-m); }
.tip :deep(.itip) { margin: calc((var(--control-hit) - 18px) / -2); margin-left: 0; }
/* The options: PlanOffer's radio rows. */
.orow { width: 100%; min-height: 56px; gap: var(--space-m); padding: var(--space-s) 0; flex-wrap: nowrap; align-items: flex-start; background: none; border: 0; color: inherit; text-align: left; font: inherit; }
.orow + .orow { border-top: 1px solid var(--color-border); }
.radio { flex: none; width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; box-shadow: inset 0 0 0 2px var(--color-border); }
.radio.on { background: var(--color-action); color: var(--color-on-action); box-shadow: none; }
</style>
