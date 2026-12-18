<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BottomSheet from "./BottomSheet.vue";
import Icon from "./Icon.vue";
import PickChip from "./PickChip.vue";
import Segmented from "./Segmented.vue";
import { previewLife } from "../api";
import { addDays, diffDays, shortDate, spanLabel, todayInZone, weekStart } from "../lib/dates";
import { bodyOf, clash, jointWords, LIFE_KINDS, savedToast, sickWords, swapLine, trimmed, type LifeBody } from "../lib/life";
import { EQUIPMENT, JOINTS, planName, scratchKind, toggled, type EquipmentPreset, type Joint, type LifeWorkout } from "../lib/plan";
import { RACE_TYPES, raceDate, raceSteps, raceTitle, raceType, whenTo, wouldNest, type RaceType } from "../lib/race";
import { NUMBERS } from "../lib/trainingNumbers";
import { exercises } from "../state/exercises";
import { deleteLifeEvent, life, saveLife } from "../state/life";
import { plan as plans } from "../state/plan";
import { deviceTimeZone } from "../state/profile";
import { racePlans } from "../state/sideBySide";
import { closeLife, pickLife, toast, toastError, ui, type LifeView } from "../ui";

/**
 * Life happens (docs/training.md → Life events): its kinds, then each kind's screen, for a new event or a change to one.
 * Away (no training, or with what's there), Not 100% (lighter or rest), Sore or hurt (joints, for 1, 2 or 4 weeks) and
 * Busy (shorter workouts or fewer days), and Race (its day, what it is, a name: docs/training.md → Race day). Each takes
 * an optional note, never focused by itself. Every plan running follows what's saved. Away with what's there and Sore
 * or hurt list what changes, as the server remakes it; Race lists what each plan does, by date.
 */
const cfg = NUMBERS.life;
// It opens over an import's check page for the race the plan ends with (ui.ts `openRaceOver`), which stays under it.
const open = computed(() => ui.sheet === "life" || (ui.lifeOver && ui.sheet !== null));
watch(() => ui.sheet, () => { ui.lifeOver = false; });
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
// Away with what's there: Your training's kit chips, Body weight to start, and minutes as Busy's.
const awayMode = ref<"none" | "kit">("none");
const AWAY_MODES = [{ value: "none", label: "No training" }, { value: "kit", label: "Train with what's there" }];
const kit = ref<EquipmentPreset[]>([]);
const awayMinutes = ref(cfg.busyMinutes);
/** At least one stays on, as in Your training. */
function toggleKit(id: EquipmentPreset) {
  const next = toggled(kit.value, id, EQUIPMENT.map((item) => item.id));
  if (next.length) kit.value = next;
}
function stepAway(by: number) {
  awayMinutes.value = Math.min(cfg.maxMinutes, Math.max(cfg.minMinutes, awayMinutes.value + by));
}

// Sore or hurt: where, for 1, 2 or 4 weeks from today.
const joints = ref<Joint[]>([]);
const SORE_WEEKS = [{ value: "1", label: "1 week" }, { value: "2", label: "2 weeks" }, { value: "4", label: "4 weeks" }];
const soreWeeks = ref("2");
const soreFrom = computed(() => (editing.value?.kind === "sore" ? editing.value.from : today.value));
const soreTo = computed(() => addDays(soreFrom.value, Number(soreWeeks.value) * 7 - 1));
const toggleJoint = (id: Joint) => { joints.value = toggled(joints.value, id, JOINTS.map((item) => item.id)); };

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

// Race: its day (4 weeks out to start), what it is and a name; then what changes, by date (lib/race.ts `raceSteps`).
const raceOn = ref("");
const raceKind = ref<RaceType>("10k");
const raceName = ref("");
const raceShown = computed(() => raceTitle({ mode: raceKind.value, name: raceName.value }));
/** Inside another race's own taper or easy days, it just races (lib/race.ts `raceWindows`). */
const raceNested = computed(() => wouldNest(life.events, { day: raceOn.value, type: raceKind.value }, ui.life.id));
const raceRail = computed(() => (open.value && view.value === "race" && raceOn.value
  ? raceSteps({ type: raceKind.value, day: raceOn.value, title: raceShown.value, nested: raceNested.value }, racePlans(raceOn.value, ui.life.id, today.value), today.value)
  : []));
const saveRace = () => save({ kind: "race", from: raceOn.value, to: raceOn.value, mode: raceKind.value, name: raceName.value.trim() || null });

/** Each screen starts from the event it changes, else from what's usual. */
function fill() {
  const event = editing.value;
  note.value = event?.note ?? "";
  awayFrom.value = event?.kind === "away" ? event.from : today.value;
  awayTo.value = event?.kind === "away" ? event.to : addDays(today.value, 6);
  awayMode.value = event?.kind === "away" && event.mode === "kit" ? "kit" : "none";
  kit.value = (event?.kind === "away" && event.equipment.length ? event.equipment : cfg.awayKit) as EquipmentPreset[];
  awayMinutes.value = event?.kind === "away" && event.minutes ? event.minutes : cfg.busyMinutes;
  joints.value = event?.kind === "sore" ? [...event.joints] as Joint[] : [];
  const soreDays = event?.kind === "sore" ? diffDays(event.to, event.from) + 1 : 14;
  soreWeeks.value = SORE_WEEKS.reduce((best, item) => (Math.abs(Number(item.value) * 7 - soreDays) < Math.abs(Number(best.value) * 7 - soreDays) ? item : best)).value;
  feel.value = event?.kind === "sick" && event.mode === "rest" ? "rest" : "lighter";
  if (event?.kind === "sick") {
    const days = diffDays(event.to, event.from) + 1;
    sickDays.value = String(cfg.sickDays.reduce((best, value) => (Math.abs(value - days) < Math.abs(best - days) ? value : best), cfg.sickDays[0]));
  } else sickDays.value = String(cfg.sickDays[1] ?? cfg.sickDays[0]);
  busyWeek.value = event?.kind === "busy" && weekStart(event.from) > weekStart(today.value) ? "next" : "this";
  busyMode.value = event?.kind === "busy" && event.mode === "fewer" ? "fewer" : "short";
  busyMinutes.value = event?.kind === "busy" && event.minutes ? event.minutes : cfg.busyMinutes;
  keep.value = Object.fromEntries(fewerPlans.value.map((item) => [item.id, event?.kind === "busy" && event.planDays[item.id] != null ? event.planDays[item.id] : daysOf(item.id) - 1]));
  const told = event ? null : ui.life.race ?? null;
  raceOn.value = event?.kind === "race" ? event.from : told?.day ?? addDays(today.value, 28);
  raceKind.value = event?.kind === "race" ? raceType(event.mode) : told?.type ?? "10k";
  raceName.value = event?.kind === "race" ? event.name ?? "" : "";
}
watch(() => [open.value, ui.life.view, ui.life.id] as const, ([shown]) => { if (shown) fill(); }, { immediate: true });

const KIND_TITLES: Record<string, string> = { away: "Away", sick: "Not 100%", busy: "Busy", sore: "Sore or hurt", race: "Race" };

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
  closeLife();
  const made = id ?? life.events.find((event) => !ids.has(event.id))?.id ?? null;
  toast(savedToast(body, today.value), {
    label: "Undo",
    run: () => {
      const undo = was && id ? saveLife(id, was) : made ? deleteLifeEvent(made) : Promise.resolve(null);
      void undo.then((failed) => { if (failed) toastError(failed); });
    },
  });
}

const saveAway = () => save({
  kind: "away", from: awayFrom.value, to: awayTo.value, mode: awayMode.value,
  ...(awayMode.value === "kit" ? { equipment: [...kit.value], minutes: awayMinutes.value } : {}),
});
const saveSore = () => save({ kind: "sore", from: soreFrom.value, to: soreTo.value, mode: null, joints: [...joints.value] });

// What changes (Away with what's there, Sore or hurt): the server remakes each plan's workouts; the minutes are fitted
// here, as Busy's are, so changing them doesn't ask again.
const preview = ref<{ planId: string; workouts: LifeWorkout[] }[] | null>(null);
const previewState = ref<"idle" | "loading" | "ready" | "failed">("idle");
const previewBody = computed<LifeBody | null>(() => {
  if (!open.value) return null;
  if (view.value === "away" && awayMode.value === "kit") return { kind: "away", from: awayFrom.value, to: awayTo.value, mode: "kit", equipment: [...kit.value], minutes: awayMinutes.value };
  if (view.value === "sore" && joints.value.length) return { kind: "sore", from: soreFrom.value, to: soreTo.value, mode: null, joints: [...joints.value] };
  return null;
});
const previewKey = computed(() => {
  const body = previewBody.value;
  return body ? `${body.kind}|${(body.equipment ?? []).join(",")}|${(body.joints ?? []).join(",")}` : "";
});
let previewSeq = 0;
let previewTimer = 0;
let previewKind = "";
watch(previewKey, (key) => {
  window.clearTimeout(previewTimer);
  const body = previewBody.value;
  const seq = ++previewSeq;
  // Another kind's rows go; the same kind's stay until the new ones come.
  if (!key || !body || body.kind !== previewKind) preview.value = null;
  previewKind = body?.kind ?? "";
  if (!key || !body) {
    previewState.value = "idle";
    return;
  }
  if (!preview.value) previewState.value = "loading";
  previewTimer = window.setTimeout(() => {
    previewLife(body).then(
      (plans) => { if (seq === previewSeq) { preview.value = plans; previewState.value = "ready"; } },
      () => { if (seq === previewSeq) previewState.value = "failed"; },
    );
  }, 200);
}, { immediate: true });
/** Each workout's line: its swaps, what the minutes drop and the time; Cardio and Mobility stay as planned away. */
const changeRows = computed(() => {
  const body = previewBody.value;
  if (!body || !preview.value) return [];
  const away = body.kind === "away";
  const several = plans.plans.length > 1;
  const rows = plans.plans.flatMap((item) => {
    const name = planName(item);
    if (away && scratchKind(item.kind)) return [{ key: item.id, name, line: "As planned" }];
    const remade = new Map((preview.value?.find((each) => each.planId === item.id)?.workouts ?? []).map((each) => [each.id, each]));
    return item.workouts.filter((workout) => workout.exercises.length || remade.has(workout.id)).map((workout) => ({
      key: workout.id, name: several ? `${name} · ${workout.name}` : workout.name,
      line: swapLine(workout, remade.get(workout.id) ?? null, away ? awayMinutes.value : null, item.minutes, nameOf),
    }));
  });
  if (away) return rows;
  const changed = rows.filter((row) => row.line !== "No change");
  return changed.length && changed.length < rows.length ? [...changed, { key: "rest", name: "The rest", line: "No change" }] : changed;
});
const saveSick = () => save({ kind: "sick", from: sickFrom.value, to: addDays(sickFrom.value, Number(sickDays.value) - 1), mode: feel.value });
const saveBusy = () => save({
  kind: "busy", from: busyFrom.value, to: addDays(busyFrom.value, 6), mode: busyMode.value,
  ...(busyMode.value === "short" ? { minutes: busyMinutes.value } : { planDays: Object.fromEntries(fewerPlans.value.map((item) => [item.id, keep.value[item.id] ?? 1])) }),
});
const busyReady = computed(() => busyMode.value === "short" || fewerPlans.value.length > 0);
const soreLength = computed(() => SORE_WEEKS.find((item) => item.value === soreWeeks.value)?.label ?? "");
const saveText = computed(() => {
  if (view.value === "away") return `${editing.value ? "Save · " : ""}Away ${spanLabel(awayFrom.value, awayTo.value)}`;
  if (view.value === "sore") return joints.value.length ? `${editing.value ? "Save · " : ""}Easy on ${jointWords(joints.value)}, ${soreLength.value}` : "Pick where";
  if (view.value === "sick") return `${feel.value === "lighter" ? "Lighter" : "Rest"} ${sickWords(Number(sickDays.value))}`;
  if (view.value === "race") return `${editing.value ? "Save · " : ""}${raceShown.value} · ${raceDate(raceOn.value)}`;
  return busyWeek.value === "this" ? "Busy this week" : "Busy next week";
});
const SUBS: Record<string, string> = {
  away: "A holiday, a work trip, a new baby, a move",
  sick: "You know best how you feel",
  sore: "The plans work around it, then ease it back in",
  busy: "Main lifts keep their sets; the rest give way",
  race: "Every plan tapers for it, then eases back",
};
const titleOf = (id: string) => KIND_TITLES[id] ?? "Life happens";
</script>

<template>
  <BottomSheet :open="open" :label="view === 'pick' ? 'Life happens' : titleOf(view)" :full="view !== 'pick' && view !== 'sick'" :back="view === 'pick' ? null : back" @close="closeLife">
    <template #header>
      <div class="row hdr">
        <button v-if="view !== 'pick' && ui.life.fromPick" type="button" class="cbtn" aria-label="Back to Life happens" data-life-back @click="back?.()"><Icon name="left" :size="18" /></button>
        <h2 v-if="view === 'pick'" class="t-head m0 grow">Life happens</h2>
        <span v-else class="col grow g2"><h2 class="t-head m0">{{ titleOf(view) }}</h2><span class="t-capn c2">{{ SUBS[view] }}</span></span>
        <button type="button" class="cbtn" aria-label="Close" @click="closeLife"><Icon name="x" :size="18" /></button>
      </div>
    </template>

    <!-- The kinds: each its own screen. -->
    <div v-if="view === 'pick'" class="col setup" data-life-pick>
      <p class="t-label c2 m0">Tell the plans and they work around it. Every plan you run follows it, and none of it counts as missed.</p>
      <ul class="list">
        <li v-for="kind in LIFE_KINDS" :key="kind.id">
          <button type="button" class="row prow" :data-life-kind="kind.id" @click="pickLife(kind.id as LifeView)">
            <span class="disc" aria-hidden="true"><Icon :name="kind.icon" :size="16" /></span>
            <span class="col grow g2"><span class="t-body">{{ kind.title }}</span><span class="t-capn c2">{{ kind.sub }}</span></span>
            <Icon name="right" :size="16" class="c3" />
          </button>
        </li>
      </ul>
      <span class="t-capn c3">Training suggestions, not medical advice.</span>
    </div>

    <!-- Away: its dates, then no training (every plan waits) or training with what's there. -->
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
      <Segmented v-model="awayMode" label="Training while away" :options="AWAY_MODES" data-life-away-mode />
      <div v-if="awayMode === 'none'" class="col abox">
        <ul class="col g8 bullets t-capn c2">
          <li>{{ everyPlan }}</li>
          <li>These days don't count as missed. Your weeks on plan skip them, This week leaves them out of your usual, and reviews count only the days you were there.</li>
          <li v-if="!longAway">Back on {{ shortDate(addDays(awayTo, 1)) }}, where you left off.</li>
          <li v-else>Back after {{ awayDays }} days: where you left off, with lifts easing back in over a few workouts. No question when you're back.</li>
          <li>Train anyway on any day: it counts, and the event stays.</li>
        </ul>
      </div>
      <div v-else class="col g12 abox" data-life-kit-box>
        <div class="col g8">
          <div class="row lrow"><span class="t-label c2 grow">What's there</span><span class="t-capn c3">pick all</span></div>
          <div class="row wrap" role="group" aria-label="What's there">
            <button
              v-for="item in EQUIPMENT" :key="item.id" type="button" class="chip t-label" :class="{ on: kit.includes(item.id) }"
              :aria-pressed="kit.includes(item.id)" :data-life-kit="item.id" @click="toggleKit(item.id)"
            ><span>{{ item.label }}</span></button>
          </div>
        </div>
        <div class="row stepper">
          <span class="t-label c2 grow">Time per workout</span>
          <span class="row steps">
            <button type="button" class="cbtn" :aria-label="`${cfg.minuteStep} minutes less`" :disabled="awayMinutes <= cfg.minMinutes" @click="stepAway(-cfg.minuteStep)"><Icon name="minus" :size="16" /></button>
            <span class="t-ns val" aria-live="polite" data-life-away-minutes>{{ awayMinutes }} min</span>
            <button type="button" class="cbtn" :aria-label="`${cfg.minuteStep} minutes more`" :disabled="awayMinutes >= cfg.maxMinutes" @click="stepAway(cfg.minuteStep)"><Icon name="plus" :size="16" /></button>
          </span>
        </div>
        <div class="col g8">
          <span class="t-label c2">While away</span>
          <ul v-if="changeRows.length" class="list diffs" data-life-changes>
            <li v-for="row in changeRows" :key="row.key" class="col g2"><span class="t-bodys">{{ row.name }}</span><span class="t-capn c2">{{ row.line }}</span></li>
          </ul>
          <span v-else class="t-capn c2" data-life-changes-state>{{ previewState === "failed" ? "What changes shows when you're online." : "Working it out…" }}</span>
          <span class="t-capn c3">Same days and order. Each lift keeps its own numbers: a swapped one starts from its own history, and your usual lifts pick up where they were when you're back. You kept training, so nothing eases back in.</span>
        </div>
      </div>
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

    <!-- Sore or hurt: where, for how long, and what changes; then Train asks if it's better. -->
    <div v-else-if="view === 'sore'" class="col setup" data-life-sore>
      <div class="col g8">
        <span class="t-label c2">Where</span>
        <div class="row wrap" role="group" aria-label="Where">
          <button
            v-for="item in JOINTS" :key="item.id" type="button" class="chip t-label" :class="{ on: joints.includes(item.id) }"
            :aria-pressed="joints.includes(item.id)" :data-life-joint="item.id" @click="toggleJoint(item.id)"
          ><span>{{ item.label }}</span></button>
        </div>
      </div>
      <div class="col g8">
        <span class="t-label c2">For how long</span>
        <Segmented v-model="soreWeeks" label="For how long" :options="SORE_WEEKS" data-life-sore-length />
        <span class="t-capn c3">On its last day Train asks: better, a week more, or go easy for good.</span>
      </div>
      <label class="col g4">
        <span class="t-label c2">Note · optional</span>
        <input v-model="note" class="field t-body" type="text" :maxlength="cfg.noteMax" autocomplete="off" enterkeyhint="done" data-no-autofocus placeholder="Tweaked it on the stairs" data-life-note />
      </label>
      <div class="col g8 sbox">
        <span class="t-label c2">What changes</span>
        <ul v-if="changeRows.length" class="list diffs" data-life-changes>
          <li v-for="row in changeRows" :key="row.key" class="col g2"><span class="t-bodys">{{ row.name }}</span><span class="t-capn c2">{{ row.line }}</span></li>
        </ul>
        <span v-else class="t-capn c2" data-life-changes-state>{{ !joints.length ? "Pick where it's sore." : previewState === "failed" ? "What changes shows when you're online." : previewState === "ready" ? "Nothing in your plans loads it." : "Working it out…" }}</span>
        <span class="t-capn c3">Swapped as Go easy on does, for a while only: the same movement first, else a glute or hinge lift, else left out. After, they come back lighter for a week: a third fewer sets and 2 more reps in reserve.</span>
      </div>
      <span class="t-capn c3">If it gets worse, or isn't better in 4 weeks, see a doctor or physio. Training suggestions, not medical advice.</span>
    </div>

    <!-- Busy: this week or next, shorter or fewer. -->
    <div v-else-if="view === 'busy'" class="col setup" data-life-busy>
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

    <!-- Race: the day, what it is, a name and a note; then what each plan does, by date. -->
    <div v-else-if="view === 'race'" class="col setup" data-life-race>
      <div class="row dates">
        <span class="col g2"><span class="t-capn c2">On</span><PickChip type="date" icon="cal" :value="raceOn" :label="shortDate(raceOn)" :min="today" :max="addDays(today, cfg.aheadDays)" aria-label="Race day" data-race-day @change="raceOn = $event" /></span>
        <span class="t-capn c3 tnum grow rt" data-race-when>{{ whenTo(today, raceOn) }}</span>
      </div>
      <div class="col g8">
        <span class="t-label c2">What</span>
        <div class="row wrap" role="radiogroup" aria-label="What">
          <button
            v-for="item in RACE_TYPES" :key="item.id" type="button" class="chip t-label" role="radio" :class="{ on: raceKind === item.id }"
            :aria-checked="raceKind === item.id" :data-race-type="item.id" @click="raceKind = item.id"
          ><span>{{ item.label }}</span></button>
        </div>
      </div>
      <label class="col g4">
        <span class="t-label c2">Name · optional</span>
        <input v-model="raceName" class="field t-body" type="text" :maxlength="NUMBERS.race.nameMax" autocomplete="off" enterkeyhint="next" data-no-autofocus placeholder="City 10K" data-race-name />
      </label>
      <label class="col g4">
        <span class="t-label c2">Note · optional</span>
        <input v-model="note" class="field t-body" type="text" :maxlength="cfg.noteMax" autocomplete="off" enterkeyhint="done" data-no-autofocus placeholder="Aiming for under 55" data-life-note />
      </label>
      <div class="col g8 racebox">
        <span class="t-label c2">What changes</span>
        <ol class="col rail" data-race-steps>
          <li v-for="(step, at) in raceRail" :key="at" class="row rrow" :class="{ quiet: step.quiet }" :data-race-step="step.race ? 'race' : step.title">
            <span class="dot" :class="{ race: step.race }" aria-hidden="true"><Icon v-if="step.race" name="flag" :size="12" :sw="2.4" /></span>
            <span class="col grow g2">
              <span class="row nhead"><span class="t-bodys grow">{{ step.title }}</span><span class="t-capn c3 tnum">{{ raceDate(step.date) }}</span></span>
              <span v-for="(line, index) in step.lines" :key="index" class="t-capn c2">{{ line }}</span>
            </span>
          </li>
        </ol>
        <span class="t-capn c3">A race inside another's taper or easy days just races: no taper of its own.</span>
      </div>
    </div>

    <template v-if="view !== 'pick'" #footer>
      <button
        type="button" class="btn primary block t-bodys" :disabled="life.saving || (view === 'busy' && !busyReady) || (view === 'sore' && !joints.length)" data-life-save
        @click="view === 'away' ? saveAway() : view === 'sick' ? saveSick() : view === 'sore' ? saveSore() : view === 'race' ? saveRace() : saveBusy()"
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
/* What changes keeps room for a few workouts, so picking a joint moves nothing under it. */
.sbox { min-height: 240px; }
.lrow { gap: var(--space-s); }
.wrap { flex-wrap: wrap; column-gap: var(--space-s); row-gap: 0; }
.note4 { min-height: calc(1.35em * 4); }
.tip { gap: var(--space-s); flex-wrap: nowrap; align-items: center; padding: var(--space-s) var(--space-m); }
/* Race: the rail keeps its height while the race or the day changes. */
.racebox { min-height: 720px; }
.rail { list-style: none; margin: 0; padding: 0; gap: 0; }
.rrow { gap: var(--space-m); flex-wrap: nowrap; align-items: flex-start; padding-block: var(--space-s); }
.rrow.quiet { opacity: 0.75; }
.dt-xl .rrow { flex-wrap: nowrap; }
.row.nhead { gap: 0 var(--space-s); flex-wrap: wrap; align-items: baseline; }
.dot { width: 14px; height: 14px; flex: none; margin-top: 3px; border-radius: 50%; box-shadow: inset 0 0 0 2px var(--color-action); display: grid; place-items: center; }
.dot.race { width: 20px; height: 20px; margin: 0 -3px; background: var(--color-action); color: var(--color-on-action); box-shadow: none; }
</style>
