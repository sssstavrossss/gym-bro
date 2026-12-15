<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BottomSheet from "./BottomSheet.vue";
import Icon from "./Icon.vue";
import PickChip from "./PickChip.vue";
import Segmented from "./Segmented.vue";
import { addDays, diffDays, shortDate, spanLabel, todayInZone, weekStart } from "../lib/dates";
import { bodyOf, clash, LIFE_KINDS, savedToast, sickWords, trimmed, type LifeBody } from "../lib/life";
import { planName, scratchKind } from "../lib/plan";
import { NUMBERS } from "../lib/trainingNumbers";
import { exercises } from "../state/exercises";
import { deleteLifeEvent, life, saveLife } from "../state/life";
import { plan as plans } from "../state/plan";
import { deviceTimeZone } from "../state/profile";
import { closeSheet, pickLife, toast, toastError, ui } from "../ui";

/**
 * Life happens (docs/training.md → Life events): its kinds, then each kind's screen, for a new event or a change to one.
 * Away (with no training: Away with what's there comes with D3), Not 100% (lighter or rest) and Busy (shorter workouts
 * or fewer days). Each takes an optional note, never focused by itself. Every plan running follows what's saved.
 */
const cfg = NUMBERS.life;
const open = computed(() => ui.sheet === "life");
const view = computed(() => ui.life.view);
const editing = computed(() => (ui.life.id ? life.events.find((event) => event.id === ui.life.id) ?? null : null));
const today = computed(() => todayInZone(deviceTimeZone()));
const back = computed(() => (ui.life.fromPick ? () => { ui.life = { view: "pick", id: null, fromPick: false }; } : null));
const names = computed(() => plans.plans.map((item) => planName(item)));
const everyPlan = computed(() => {
  const list = names.value;
  if (!list.length) return "Every plan waits.";
  return `${list.length > 1 ? "Every plan waits" : "Your plan waits"}: ${list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : list[0]}.`;
});

const note = ref("");

// Away: its dates. With no training, every plan waits.
const awayFrom = ref("");
const awayTo = ref("");
const awayDays = computed(() => diffDays(awayTo.value, awayFrom.value) + 1);
const longAway = computed(() => awayDays.value >= NUMBERS.easeBack.awayDays);
function setFrom(day: string) {
  awayFrom.value = day;
  if (awayTo.value < day) awayTo.value = day;
}

// Not 100%: lighter or rest, for today, 3 days or a week.
const feel = ref<"lighter" | "rest">("lighter");
const FEELS = [{ value: "lighter", label: "Lighter" }, { value: "rest", label: "Rest" }];
const sickDays = ref(String(cfg.sickDays[1] ?? cfg.sickDays[0]));
const SICK_LENGTHS = cfg.sickDays.map((days) => ({ value: String(days), label: days === 1 ? "Today" : days === 7 ? "A week" : `${days} days` }));
const sickFrom = computed(() => editing.value?.kind === "sick" ? editing.value.from : today.value);

// Busy: this week or next, shorter workouts or fewer days.
const busyWeek = ref<"this" | "next">("this");
const BUSY_WEEKS = [{ value: "this", label: "This week" }, { value: "next", label: "Next week" }];
const busyFrom = computed(() => addDays(weekStart(today.value), busyWeek.value === "this" ? 0 : 7));
const busyMode = ref<"short" | "fewer">("short");
const BUSY_MODES = [{ value: "short", label: "Shorter workouts" }, { value: "fewer", label: "Fewer days" }];
const busyMinutes = ref(cfg.busyMinutes);
const keep = ref<Record<string, number>>({});
/** The plans that can go with fewer days: those with more than one. */
const fewerPlans = computed(() => plans.plans.filter((item) => new Set(item.weekdays).size > 1));
const daysOf = (id: string) => new Set(plans.plans.find((item) => item.id === id)?.weekdays ?? []).size;
const nameOf = (id: string) => exercises.items.find((item) => item.id === id)?.name ?? id;
/** What shorter workouts do to each workout: the exercises dropped from the end, the main lifts kept. */
const busyRows = computed(() => plans.plans.flatMap((item) => {
  if (scratchKind(item.kind)) return [{ key: item.id, name: planName(item), line: "As planned" }];
  return item.workouts.filter((workout) => workout.exercises.length).map((workout) => {
    const kept = trimmed(workout.exercises, busyMinutes.value, item.minutes);
    const dropped = workout.exercises.slice(kept.length).map((exercise) => nameOf(exercise.exerciseId));
    return {
      key: workout.id, name: names.value.length > 1 ? `${planName(item)} · ${workout.name}` : workout.name,
      line: dropped.length ? `${workout.exercises.length} → ${kept.length} exercises · drops ${dropped.join(", ")}` : "No change",
    };
  });
}));
function stepMinutes(by: number) {
  busyMinutes.value = Math.min(cfg.maxMinutes, Math.max(cfg.minMinutes, busyMinutes.value + by));
}
function stepKeep(id: string, by: number) {
  keep.value = { ...keep.value, [id]: Math.min(daysOf(id) - 1, Math.max(1, (keep.value[id] ?? 1) + by)) };
}

/** Each screen starts from the event it changes, else from what's usual. */
function fill() {
  const event = editing.value;
  note.value = event?.note ?? "";
  awayFrom.value = event?.kind === "away" ? event.from : today.value;
  awayTo.value = event?.kind === "away" ? event.to : addDays(today.value, 6);
  feel.value = event?.kind === "sick" && event.mode === "rest" ? "rest" : "lighter";
  if (event?.kind === "sick") {
    const days = diffDays(event.to, event.from) + 1;
    sickDays.value = String(cfg.sickDays.reduce((best, value) => (Math.abs(value - days) < Math.abs(best - days) ? value : best), cfg.sickDays[0]));
  } else sickDays.value = String(cfg.sickDays[1] ?? cfg.sickDays[0]);
  busyWeek.value = event?.kind === "busy" && weekStart(event.from) > weekStart(today.value) ? "next" : "this";
  busyMode.value = event?.kind === "busy" && event.mode === "fewer" ? "fewer" : "short";
  busyMinutes.value = event?.kind === "busy" && event.minutes ? event.minutes : cfg.busyMinutes;
  keep.value = Object.fromEntries(fewerPlans.value.map((item) => [item.id, event?.kind === "busy" && event.planDays[item.id] != null ? event.planDays[item.id] : daysOf(item.id) - 1]));
}
watch(() => [open.value, ui.life.view, ui.life.id] as const, ([shown]) => { if (shown) fill(); }, { immediate: true });

const KIND_TITLES: Record<string, string> = { away: "Away", sick: "Not 100%", busy: "Busy", sore: "Sore or hurt" };

async function save(body: LifeBody) {
  const id = ui.life.id;
  const other = clash(life.events, body, id);
  if (other) {
    toastError(`That overlaps ${KIND_TITLES[other.kind]} ${spanLabel(other.from, other.to)}: change that one instead.`);
    return;
  }
  const was = editing.value ? bodyOf(editing.value) : null;
  const ids = new Set(life.events.map((event) => event.id));
  const error = await saveLife(id, { ...body, note: note.value.trim() || null });
  if (error) {
    toastError(error);
    return;
  }
  closeSheet();
  const made = id ?? life.events.find((event) => !ids.has(event.id))?.id ?? null;
  toast(savedToast(body, today.value), {
    label: "Undo",
    run: () => {
      const undo = was && id ? saveLife(id, was) : made ? deleteLifeEvent(made) : Promise.resolve(null);
      void undo.then((failed) => { if (failed) toastError(failed); });
    },
  });
}

const saveAway = () => save({ kind: "away", from: awayFrom.value, to: awayTo.value, mode: "none" });
const saveSick = () => save({ kind: "sick", from: sickFrom.value, to: addDays(sickFrom.value, Number(sickDays.value) - 1), mode: feel.value });
const saveBusy = () => save({
  kind: "busy", from: busyFrom.value, to: addDays(busyFrom.value, 6), mode: busyMode.value,
  ...(busyMode.value === "short" ? { minutes: busyMinutes.value } : { planDays: Object.fromEntries(fewerPlans.value.map((item) => [item.id, keep.value[item.id] ?? 1])) }),
});
const busyReady = computed(() => busyMode.value === "short" || fewerPlans.value.length > 0);
const saveText = computed(() => {
  if (view.value === "away") return `${editing.value ? "Save · " : ""}Away ${spanLabel(awayFrom.value, awayTo.value)}`;
  if (view.value === "sick") return `${feel.value === "lighter" ? "Lighter" : "Rest"} ${sickWords(Number(sickDays.value))}`;
  return busyWeek.value === "this" ? "Busy this week" : "Busy next week";
});
const SUBS: Record<string, string> = {
  away: "A holiday, a work trip, a new baby, a move",
  sick: "You know best how you feel",
  busy: "Main lifts keep their sets; the rest give way",
};
const titleOf = (id: string) => KIND_TITLES[id] ?? "Life happens";
</script>

<template>
  <BottomSheet :open="open" :label="view === 'pick' ? 'Life happens' : titleOf(view)" :full="view === 'away' || view === 'busy'" :back="view === 'pick' ? null : back" @close="closeSheet">
    <template #header>
      <div class="row hdr">
        <button v-if="view !== 'pick' && ui.life.fromPick" type="button" class="cbtn" aria-label="Back to Life happens" data-life-back @click="back?.()"><Icon name="left" :size="18" /></button>
        <h2 v-if="view === 'pick'" class="t-head m0 grow">Life happens</h2>
        <span v-else class="col grow g2"><h2 class="t-head m0">{{ titleOf(view) }}</h2><span class="t-capn c2">{{ SUBS[view] }}</span></span>
        <button type="button" class="cbtn" aria-label="Close" @click="closeSheet"><Icon name="x" :size="18" /></button>
      </div>
    </template>

    <!-- The kinds: each its own screen. -->
    <div v-if="view === 'pick'" class="col setup" data-life-pick>
      <p class="t-label c2 m0">Tell the plans and they work around it. Every plan you run follows it, and none of it counts as missed.</p>
      <ul class="list">
        <li v-for="kind in LIFE_KINDS" :key="kind.id">
          <button type="button" class="row prow" :data-life-kind="kind.id" @click="pickLife(kind.id as 'away' | 'sick' | 'busy')">
            <span class="disc" aria-hidden="true"><Icon :name="kind.icon" :size="16" /></span>
            <span class="col grow g2"><span class="t-body">{{ kind.title }}</span><span class="t-capn c2">{{ kind.sub }}</span></span>
            <Icon name="right" :size="16" class="c3" />
          </button>
        </li>
      </ul>
      <span class="t-capn c3">Training suggestions, not medical advice.</span>
    </div>

    <!-- Away: its dates; every plan waits. -->
    <div v-else-if="view === 'away'" class="col setup" data-life-away>
      <div class="row dates">
        <span class="col g2"><span class="t-capn c2">From</span><PickChip type="date" icon="cal" :value="awayFrom" :label="shortDate(awayFrom)" :min="addDays(today, -cfg.pastDays)" :max="addDays(today, cfg.aheadDays)" aria-label="First day away" data-life-from @change="setFrom" /></span>
        <span class="col g2"><span class="t-capn c2">To</span><PickChip type="date" icon="cal" :value="awayTo" :label="shortDate(awayTo)" :min="awayFrom" :max="addDays(awayFrom, (cfg.maxDays.away ?? 365) - 1)" aria-label="Last day away" data-life-to @change="awayTo = $event" /></span>
        <span class="t-capn c3 tnum grow rt" data-life-days>{{ awayDays }} {{ awayDays === 1 ? "day" : "days" }}</span>
      </div>
      <label class="col g4">
        <span class="t-label c2">Note · optional</span>
        <input v-model="note" class="field t-body" type="text" :maxlength="cfg.noteMax" autocomplete="off" enterkeyhint="done" data-no-autofocus placeholder="Christmas at my parents'" data-life-note />
      </label>
      <ul class="col g8 bullets t-capn c2">
        <li>{{ everyPlan }}</li>
        <li>These days don't count as missed. Your weeks on plan skip them, This week leaves them out of your usual, and reviews count only the days you were there.</li>
        <li v-if="!longAway">Back on {{ shortDate(addDays(awayTo, 1)) }}, where you left off.</li>
        <li v-else>Back after {{ awayDays }} days: where you left off, with lifts easing back in over a few workouts. No question when you're back.</li>
        <li>Train anyway on any day: it counts, and the event stays.</li>
      </ul>
    </div>

    <!-- Not 100%: lighter or rest, the person decides. The neck check is a hint only. -->
    <div v-else-if="view === 'sick'" class="col setup" data-life-sick>
      <Segmented v-model="feel" label="Lighter or rest" :options="FEELS" data-life-feel />
      <p class="t-capn c2 m0 note4">{{ feel === "lighter"
        ? "Each workout keeps its exercises with a third fewer sets and 2 more reps in reserve. Weights stay; nothing is chased, and a dip doesn't offer Go lighter. It counts as done."
        : "Every plan waits, and these days don't count as missed. The first workout back is lighter, then you're on as before." }}</p>
      <div class="col g8">
        <span class="t-label c2">For how long</span>
        <Segmented v-model="sickDays" label="For how long" :options="SICK_LENGTHS" data-life-length />
        <span class="t-capn c3">"I'm better" on Train ends it early.</span>
      </div>
      <label class="col g4">
        <span class="t-label c2">Note · optional</span>
        <input v-model="note" class="field t-body" type="text" :maxlength="cfg.noteMax" autocomplete="off" enterkeyhint="done" data-no-autofocus placeholder="Head cold" data-life-note />
      </label>
      <div class="row well tip">
        <Icon name="info" :size="16" class="c2" />
        <span class="t-capn grow">A rule of thumb: only above the neck, like a runny nose, lighter is usually fine. A fever, chest or stomach: rest.</span>
      </div>
      <span class="t-capn c3">Training suggestions, not medical advice.</span>
    </div>

    <!-- Busy: this week or next, shorter or fewer. -->
    <div v-else class="col setup" data-life-busy>
      <div class="col g4">
        <Segmented v-model="busyWeek" label="Which week" :options="BUSY_WEEKS" data-life-week />
        <span class="t-capn c3">{{ spanLabel(busyFrom, addDays(busyFrom, 6)) }}</span>
      </div>
      <label class="col g4">
        <span class="t-label c2">Note · optional</span>
        <input v-model="note" class="field t-body" type="text" :maxlength="cfg.noteMax" autocomplete="off" enterkeyhint="done" data-no-autofocus placeholder="Deadline Friday" data-life-note />
      </label>
      <Segmented v-model="busyMode" label="How" :options="BUSY_MODES" data-life-busy-mode />
      <div v-if="busyMode === 'short'" class="col g12 abox">
        <div class="row stepper">
          <span class="t-label c2 grow">Time per workout</span>
          <span class="row steps">
            <button type="button" class="cbtn" :aria-label="`${cfg.minuteStep} minutes less`" :disabled="busyMinutes <= cfg.minMinutes" @click="stepMinutes(-cfg.minuteStep)"><Icon name="minus" :size="16" /></button>
            <span class="t-ns val" aria-live="polite" data-life-minutes>{{ busyMinutes }} min</span>
            <button type="button" class="cbtn" :aria-label="`${cfg.minuteStep} minutes more`" :disabled="busyMinutes >= cfg.maxMinutes" @click="stepMinutes(cfg.minuteStep)"><Icon name="plus" :size="16" /></button>
          </span>
        </div>
        <ul class="list diffs" data-life-busy-rows>
          <li v-for="row in busyRows" :key="row.key" class="col g2"><span class="t-bodys">{{ row.name }}</span><span class="t-capn c2">{{ row.line }}</span></li>
        </ul>
        <span class="t-capn c3">Accessories go first, from the end; the main lifts keep their sets. A priority step that falls this week waits for the next.</span>
      </div>
      <div v-else class="col g12 abox">
        <div v-for="item in fewerPlans" :key="item.id" class="row stepper" :data-life-keep="planName(item)">
          <span class="t-label c2 grow">{{ planName(item) }}</span>
          <span class="row steps">
            <button type="button" class="cbtn" aria-label="A day less" :disabled="(keep[item.id] ?? 1) <= 1" @click="stepKeep(item.id, -1)"><Icon name="minus" :size="16" /></button>
            <span class="t-ns val" aria-live="polite">{{ keep[item.id] ?? 1 }} of {{ daysOf(item.id) }}</span>
            <button type="button" class="cbtn" aria-label="A day more" :disabled="(keep[item.id] ?? 1) >= daysOf(item.id) - 1" @click="stepKeep(item.id, 1)"><Icon name="plus" :size="16" /></button>
          </span>
        </div>
        <span v-if="fewerPlans.length" class="t-capn c2">Nothing is skipped: a plan is an order, so the next workouts wait for the week after. The week counts as on plan with those days.</span>
        <span v-else class="t-capn c2">Your plans have one day a week each: nothing to drop. Shorter workouts can still help.</span>
      </div>
    </div>

    <template v-if="view !== 'pick'" #footer>
      <button
        type="button" class="btn primary block t-bodys" :disabled="life.saving || (view === 'busy' && !busyReady)" data-life-save
        @click="view === 'away' ? saveAway() : view === 'sick' ? saveSick() : saveBusy()"
      >{{ saveText }}</button>
    </template>
  </BottomSheet>
</template>

<style scoped>
.m0 { margin: 0; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.g4 { gap: var(--space-xs); }
.g8 { gap: var(--space-s); }
.g12 { gap: var(--space-m); }
.row.hdr { gap: var(--space-s); flex-wrap: nowrap; }
.setup { gap: var(--space-l); padding-bottom: var(--space-m); }
.list { list-style: none; margin: 0; padding: 0; }
.list > li + li { border-top: 1px solid var(--color-border); }
.prow { width: 100%; min-height: 56px; gap: var(--space-m); padding: var(--space-s) 0; flex-wrap: nowrap; background: none; border: 0; color: inherit; text-align: left; font: inherit; }
.disc { display: inline-grid; place-items: center; width: var(--control-s); height: var(--control-s); flex: none; border-radius: 50%; background: var(--color-surface-2); color: var(--text-secondary); }
.dates { gap: var(--space-m); flex-wrap: wrap; align-items: flex-end; }
.rt { text-align: right; padding-bottom: var(--space-s); }
.tnum { font-variant-numeric: tabular-nums; white-space: nowrap; }
.bullets { margin: 0; padding-left: 1.1em; }
/* At the largest text size the buttons and the value move under the label together. */
.stepper { gap: var(--space-s); flex-wrap: wrap; align-items: center; }
.steps { gap: var(--space-s); flex-wrap: nowrap; flex: none; margin-inline-start: auto; align-items: center; }
.val { min-width: 4.5em; text-align: center; font-variant-numeric: tabular-nums; white-space: nowrap; }
.diffs { display: flex; flex-direction: column; }
.diffs > li { padding-block: var(--space-s); }
/* The box under a switch holds the taller side's height, and the line over it four lines, so switching moves nothing. */
.abox { min-height: 300px; }
.note4 { min-height: calc(1.35em * 4); }
.tip { gap: var(--space-s); flex-wrap: nowrap; align-items: center; padding: var(--space-s) var(--space-m); }
</style>
