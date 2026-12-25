<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BottomSheet from "./BottomSheet.vue";
import DaysClash from "./DaysClash.vue";
import Icon from "./Icon.vue";
import NumberField from "./NumberField.vue";
import Segmented from "./Segmented.vue";
import TrainBadge from "./TrainBadge.vue";
import { todayInZone } from "../lib/dates";
import {
  besidePlans,
  kindName,
  kindOfPlan,
  planBadgeKind,
  planName,
  SCRATCH_MINUTES,
  SCRATCH_NAMES,
  scratchDays,
  scratchTotal,
  scratchWorkouts,
  sharedDaysNote,
  startsLine,
  turnsOf,
  WEEKDAYS,
} from "../lib/plan";
import { addInTurn, listInTurn, nameLoad, takeOff, type PlanWeek } from "../lib/sideBySide";
import { endPlan, plan, planById, saveScratchPlan } from "../state/plan";
import { deviceTimeZone } from "../state/profile";
import { daysCheck, editedWeek, scratchStart } from "../state/sideBySide";
import { closePlanChild, closeSheet, toast, toastError, ui } from "../ui";

// A Cardio or Mobility plan from scratch (docs/training.md → Cardio and Mobility plans): a name, the days, one workout
// a day with a name and a usual time, and what to log. Opened from Add a plan, or as the plan's Edit plan.
const open = computed(() => ui.sheet === "plan-scratch");
const target = computed(() => planById(ui.planEditId));
const editing = computed(() => target.value != null);
const kind = computed(() => ui.scratchKind);
const kindLabel = computed(() => kindName(kind.value));

type Log = "sets" | "session";
const LOGS: { value: Log; label: string }[] = [{ value: "sets", label: "Every set" }, { value: "session", label: "Just the session" }];

/** A workout as the sheet edits it: its id (its own while it's `added`), its name, and its usual time as the field holds it. `gone`: taken off a saved plan, in this edit or an earlier one. */
interface Item { id: string; added: boolean; gone?: boolean; name: string; minutes: string }
const name = ref("");
const days = ref<number[]>([]);
/** In the order they take turns, the ones taken off where they stood. */
const items = ref<Item[]>([]);
const kept = computed(() => items.value.filter((item) => !item.gone));
const log = ref<Log>("session");
const confirmingEnd = ref(false);

/** The other plans, whose days the picker marks. */
const beside = computed(() => besidePlans(kind.value, plan.plans, target.value?.id ?? null));
const besideOn = (day: number) => beside.value.find((item) => item.weekdays.includes(day)) ?? null;
const daysLine = computed(() => sharedDaysNote(days.value, beside.value));
const drafted = (list: readonly Item[]) => list.map(({ id, gone, name, minutes }) => ({
  id, gone, name, minutes: Number(minutes), exercises: [], load: target.value?.loads?.[id]?.load ?? (kind.value === "cardio" ? nameLoad(name) : "none"),
}));
/** The week as Train has it: a running plan's by whose turn it is; one workout on each day for a new plan (`starts`) or one just ended. */
function weekOf(on: number[], list: readonly Item[]): { week: PlanWeek; next: string | null } {
  const workouts = drafted(list);
  return (target.value && editedWeek(target.value.id, kind.value, on, workouts))
    ?? { week: workouts.filter((item) => !item.gone).map((workout, at) => ({ day: on[at], workout })), next: null };
}
const week = computed(() => weekOf(days.value, items.value));
/** A new plan's workouts in the order it takes them, and the first: each keeps its day, from the first day to come. */
const startsNow = () => scratchStart(kind.value, days.value, drafted(items.value));
const starts = computed(() => (editing.value ? null : startsNow()));
const orderNote = computed(() =>
  starts.value ? startsLine(starts.value.first, todayInZone(deviceTimeZone())) : "On the days Train has them now. A missed day moves them all on.");
const rows = computed(() => week.value.week.map(({ day, workout }) => ({ day, item: kept.value.find((item) => item.id === workout.id)! })));
/** Edit plan of a Cardio plan, beside other plans: what these days clash with. A new workout reads by its name. */
const daysClash = computed(() =>
  target.value && kind.value === "cardio" ? daysCheck(target.value.id, kind.value, days.value, drafted(items.value)) : null);
/** Use the days with no clash: the workouts keep their order. */
function useDays(picked: number[]) {
  days.value = [...picked].sort((a, b) => a - b);
}

let ids = 0;
const newItem = (name = SCRATCH_NAMES[kind.value][0], minutes = SCRATCH_MINUTES[kind.value]): Item =>
  ({ id: `new-${ids++}`, added: true, name, minutes: String(minutes) });

watch(open, (shown) => {
  if (!shown) return;
  confirmingEnd.value = false;
  const current = target.value;
  if (current) {
    name.value = current.name ?? "";
    days.value = [...current.weekdays].sort((a, b) => a - b);
    items.value = listInTurn<Item>(
      current.workouts.map((item) => ({ id: item.id, added: false, name: item.name, minutes: String(item.sessionMinutes ?? item.minutes) })),
      turnsOf(current).order,
      (id) => ({ id, added: false, name: "", minutes: "" }),
    );
    log.value = current.log ?? "session";
    return;
  }
  name.value = "";
  log.value = "session";
  days.value = scratchDays(kind.value, beside.value.flatMap((item) => item.weekdays));
  items.value = scratchWorkouts(kind.value, days.value).map((item) => newItem(item.name, item.minutes));
});

/** A day on adds a workout where the others keep their days; off takes that day's away. A plan needs a day, so the last one stays on. */
function toggleDay(day: number) {
  if (days.value.includes(day)) {
    if (days.value.length === 1) return;
    const its = rows.value.find((row) => row.day === day)!.item;
    days.value = days.value.filter((item) => item !== day);
    items.value = takeOff(items.value, its.id);
    return;
  }
  const grown = [...days.value, day].sort((a, b) => a - b);
  items.value = addInTurn(items.value, newItem(), week.value.week, (list) => weekOf(grown, list).week);
  days.value = grown;
}

const minutesOf = (item: Item) => Number(item.minutes);
const total = computed(() => scratchTotal(kept.value.map((item) => ({ minutes: minutesOf(item) }))));
const shownName = computed(() => name.value.trim() || kindLabel.value);
const logNote = computed(() => {
  if (log.value === "session") return "Log it asks for the minutes, how it felt and a note. Add exercises to a workout later if you want a guide.";
  return kind.value === "cardio"
    ? "Distance and time for each run, ride or swim, as a workout logs them today."
    : "Each workout starts with holds for the whole body, fitted to its time, each ticked off. Change them in the plan.";
});
/** What stops saving, said on the button's line: an empty name or a time out of range. */
const missing = computed(() => {
  if (kept.value.some((item) => !item.name.trim())) return "Give each workout a name.";
  if (kept.value.some((item) => !(minutesOf(item) >= 5 && minutesOf(item) <= 600))) return "A usual time is 5 to 600 minutes.";
  return "";
});
/** The plan of its kind it takes over from, if any. */
const replacing = computed(() => plan.plans.find((item) => item.id !== target.value?.id && kindOfPlan(item) === kind.value) ?? null);

function back() {
  if (editing.value) closePlanChild();
  else ui.sheet = "plan-add";
}

async function save() {
  if (missing.value || plan.saving) return;
  const wasEditing = editing.value;
  const over = replacing.value ? planName(replacing.value) : null;
  const order = wasEditing ? items.value : startsNow().order.map(({ id }) => items.value.find((item) => item.id === id)!);
  const first = order.find((item) => !item.gone)!;
  const error = await saveScratchPlan({
    kind: kind.value,
    name: name.value.trim(),
    log: log.value,
    weekdays: [...days.value],
    workouts: order.map((item) => (item.gone ? { id: item.id, gone: true } : { id: item.added ? null : item.id, name: item.name.trim(), minutes: minutesOf(item) })),
    firstDay: rows.value.find((row) => row.item.id === first.id)!.day,
  }, target.value?.id ?? null);
  if (error) {
    toastError(error);
    return;
  }
  if (wasEditing) closePlanChild();
  else closeSheet();
  const said = wasEditing ? "Plan saved" : "Plan made";
  toast(over ? `${said} · ${over} is under Past plans` : said);
}

async function end() {
  if (!target.value) return;
  const error = await endPlan(target.value.id);
  if (error) {
    toastError(error);
    return;
  }
  closeSheet();
  toast("Plan ended · it's under Past plans");
}
</script>

<template>
  <BottomSheet :open="open" :label="editing ? 'Edit plan' : `New ${kindLabel} plan`" full :back="editing && !ui.planReturn ? null : back" @close="closeSheet">
    <template #header>
      <div class="row hdr">
        <button v-if="!editing || ui.planReturn" type="button" class="cbtn" :aria-label="editing ? 'Back to the plan' : 'Back to Add a plan'" data-scratch-back @click="back"><Icon name="left" :size="18" /></button>
        <span class="col grow g2">
          <h2 class="t-head m0">{{ editing ? "Edit plan" : "New plan" }}</h2>
          <span class="t-capn c2">{{ kindLabel }} · {{ editing ? planName(target!) : "from scratch" }}</span>
        </span>
        <button type="button" class="btn sm primary t-label commit" :disabled="!!missing || plan.saving" data-scratch-save @click="save">{{ editing ? "Save plan" : "Start this plan" }}</button>
        <button type="button" class="cbtn" aria-label="Close" @click="closeSheet"><Icon name="x" :size="18" /></button>
      </div>
    </template>

    <div class="col setup" :data-plan-scratch="kind">
      <label class="field row namerow">
        <span class="t-label c2">Name</span>
        <input v-model="name" class="t-body grow nfield" type="text" maxlength="30" autocomplete="off" :placeholder="kindLabel" aria-label="Plan name" data-no-autofocus data-scratch-name />
      </label>

      <section class="col g8">
        <h3 class="t-label c2 m0">Days</h3>
        <div class="dpick" role="group" aria-label="Days" data-scratch-days>
          <button
            v-for="(day, index) in WEEKDAYS" :key="day" type="button" class="dbtn" :aria-pressed="days.includes(index)"
            :aria-label="besideOn(index) ? `${day}, ${planName(besideOn(index)!)}'s day` : day" @click="toggleDay(index)"
          ><span class="t-label">{{ day[0] }}</span><TrainBadge v-if="besideOn(index)" class="taken" :kind="planBadgeKind(kindOfPlan(besideOn(index)!))" state="planned" /></button>
        </div>
        <span v-if="daysLine" class="t-capn c3 note2" data-scratch-days-note>{{ daysLine }}</span>
        <DaysClash :check="daysClash" @use="useDays" />
      </section>

      <!-- One workout a day, on the day Train has it: its name (a suggestion or typed) and its usual time. -->
      <section class="col g8">
        <h3 class="row t-label c2 m0 whead"><span class="grow">Workouts</span><span class="t-capn c3" data-scratch-total>{{ rows.length }} a week · ~{{ total }} min</span></h3>
        <ol class="col wlist">
          <li v-for="{ day, item } in rows" :key="item.id" class="card inset wcard" :data-scratch-workout="WEEKDAYS[day].slice(0, 3)">
            <div class="row wrow">
              <span class="col wday"><span class="t-label c3">{{ WEEKDAYS[day].slice(0, 3) }}</span><span v-if="item.id === week.next" class="t-capn wnext" data-scratch-next>Next</span><span v-else-if="item.id === starts?.first?.workout.id" class="t-capn wnext" data-scratch-first>First</span></span>
              <input v-model="item.name" class="t-body grow wname" type="text" maxlength="30" autocomplete="off" :aria-label="`${WEEKDAYS[day]}'s workout`" data-no-autofocus data-scratch-workout-name />
              <span class="field t-body mfield"><NumberField v-model="item.minutes" class="bare grow t-body" dial="session.minutes" :label="`${item.name || 'Workout'}, usual time in minutes`" :min="5" :max="600" data-no-autofocus /><span class="c2">min</span></span>
            </div>
            <!-- Always there, one line that scrolls sideways, so a tap never moves the rows under it. -->
            <div class="row chips" role="group" :aria-label="`Names for ${WEEKDAYS[day]}`">
              <button
                v-for="suggestion in SCRATCH_NAMES[kind]" :key="suggestion" type="button" class="chip t-capn" :class="{ on: item.name === suggestion }"
                :aria-pressed="item.name === suggestion" :data-scratch-chip="suggestion" @click="item.name = suggestion"
              >{{ suggestion }}</button>
            </div>
          </li>
        </ol>
        <span class="t-capn c3 note2" data-scratch-starts>{{ orderNote }}</span>
      </section>

      <section class="col g8">
        <h3 class="t-label c2 m0">What to log</h3>
        <Segmented v-model="log" label="What to log" :options="LOGS" data-scratch-log />
        <span class="t-capn c2 note2" data-scratch-log-note>{{ logNote }}</span>
      </section>

      <div class="well col g4" data-scratch-summary>
        <span class="t-bodys">{{ shownName }} · {{ days.length }} {{ days.length === 1 ? "day" : "days" }}</span>
        <span class="t-capn c2">{{ missing || (starts?.comes ?? rows.map((row) => row.item)).map((item) => item.name.trim()).join(" → ") }}</span>
        <span class="t-capn c2">No blocks or lighter weeks: Up next counts the week ("1 of {{ days.length }} this week").</span>
      </div>

      <div v-if="editing" class="col g8">
        <div v-if="confirmingEnd" class="well col g8" role="alertdialog" aria-labelledby="scratch-end" data-scratch-end-confirm>
          <span id="scratch-end" class="t-bodys">End {{ shownName }}?</span>
          <span class="t-capn c2">It moves to Past plans with its history. Workouts you've done stay in History.</span>
          <div class="row g8">
            <button type="button" class="btn sm primary t-label" @click="confirmingEnd = false">Keep</button>
            <button type="button" class="btn sm secondary t-label" :disabled="plan.saving" data-scratch-end-yes @click="end">End plan</button>
          </div>
        </div>
        <button v-else type="button" class="btn sm secondary t-label endbtn" data-scratch-end @click="confirmingEnd = true">End plan</button>
      </div>
    </div>
  </BottomSheet>
</template>

<style scoped>
.m0 { margin: 0; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.g4 { gap: var(--space-xs); }
.g8 { gap: var(--space-s); }
.hdr { gap: var(--space-s); flex-wrap: nowrap; }
.commit { flex: none; white-space: nowrap; }
.setup { gap: var(--space-l); padding-top: var(--space-s); padding-bottom: var(--space-m); }
.note2 { min-height: calc(2 * 1.35em); }
.namerow { flex-wrap: nowrap; gap: var(--space-s); }
.nfield { min-width: 0; text-align: right; }
.dbtn > .taken { position: absolute; top: 0; right: 0; box-shadow: 0 0 0 2px var(--color-surface); pointer-events: none; }
.whead { align-items: baseline; }
.wlist { list-style: none; margin: 0; padding: 0; gap: var(--space-s); }
.wcard { padding: var(--space-xs) var(--space-m); }
.wrow { gap: var(--space-s); flex-wrap: nowrap; min-height: var(--control-hit); }
.wday { width: 2.4em; flex: none; gap: 0; line-height: 1.2; }
.wnext { color: var(--color-action); }
/* The day has a line of its own at the largest text: its Next goes beside it, so the card is no taller. */
html.dt-xl .wday { flex-direction: row; align-items: baseline; gap: var(--space-xs); width: auto; }
.wname { min-width: 0; border: 0; background: none; color: inherit; padding: 0; outline: none; }
.mfield { display: flex; align-items: center; gap: var(--space-xs); width: 6.5em; flex: none; }
.mfield :deep(input), .mfield :deep(.npick) { text-align: right; }
/* One line that scrolls sideways, to the card's edges. The global chip: a compact face in a 44px hit (DESIGN.md). */
.chips { gap: var(--space-xs); flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; margin-inline: calc(-1 * var(--space-m)); padding-inline: var(--space-m); }
.chips::-webkit-scrollbar { display: none; }
.chips .chip { flex: none; padding-inline: var(--space-s); }
.endbtn { align-self: flex-start; }
</style>
