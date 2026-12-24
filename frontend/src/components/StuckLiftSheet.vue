<script setup lang="ts">
// Why a lift may be stuck, from your own log, and one thing to try for some weeks (docs/training.md → Stuck lifts).
// "Try it" goes on to that thing's advice page, where Confirm changes the plan and Cancel goes back.
import { computed, ref, watch } from "vue";
import BottomSheet from "./BottomSheet.vue";
import Icon from "./Icon.vue";
import InfoTip from "./InfoTip.vue";
import StallIcon from "./StallIcon.vue";
import { ApiError, getLiftTries, type LiftReading, type LiftTryKind, type LiftTryOption } from "../api";
import { addDays, todayInZone } from "../lib/dates";
import { shortName } from "../lib/exercisePicker";
import { growing, stepWeeksOf } from "../lib/growth";
import { liftChecks, weeksWithoutLight } from "../lib/liftChecks";
import { BY_HAND, blockEnd, keptText, optionWords, overTitle, plainName, sentence, startDay, tryingText, type Start } from "../lib/liftTries";
import { blockAt } from "../lib/plan";
import { plateauInfo, readText, sinceText } from "../lib/plateau";
import { volumeAim } from "../lib/priorities";
import { NUMBERS } from "../lib/trainingNumbers";
import { behindAim, behindCounted, loadBehind, trainingNumbers } from "../state/behind";
import { exercises, loadExercises } from "../state/exercises";
import { plan as plans } from "../state/plan";
import { answerLift, plateau, tryOf } from "../state/plateau";
import { deviceTimeZone } from "../state/profile";
import { comingDays } from "../state/sideBySide";
import { closeStuckLift, toastError, ui } from "../ui";

const open = computed(() => (ui.sheet === "stuck" || ui.stuckOver) && ui.stuckId != null);
const id = computed(() => ui.stuckId ?? "");
const read = computed(() => plateau.value?.lifts[id.value]);
const tried = computed(() => tryOf(id.value));
const over = computed(() => tried.value?.state === "over");
/** A lift no longer read as stuck is asked about as what was tried for it. */
const reading = computed((): LiftReading => (read.value?.kind === "slip" || (read.value?.kind !== "flat" && (tried.value?.kind === "easier" || tried.value?.kind === "lighter")) ? "slip" : "flat"));

const itemOf = (exerciseId: string) => exercises.items.find((item) => item.id === exerciseId);
const nameOf = (exerciseId: string) => itemOf(exerciseId)?.name ?? exerciseId;
const short = (exerciseId: string) => shortName(nameOf(exerciseId)) || nameOf(exerciseId);

// Another sheet opening takes this one with it.
watch(() => ui.sheet, () => { ui.stuckOver = false; });

// ---- The options ----
const step = ref<"choose" | "advice">("choose");
const state = ref<"loading" | "ready" | "failed">("loading");
const failure = ref("");
const planId = ref<string | null>(null);
const options = ref<LiftTryOption[]>([]);
/** The plan's lighter weeks taken early with what's being tried taken back, as the options are read. */
const lighterPlaces = ref<number[]>([]);
const pickedKind = ref<LiftTryKind | null>(null);
const error = ref("");
/** As it was when the sheet opened, so the dates stay the ones shown. */
const today = ref(todayInZone(deviceTimeZone()));
let latest = 0;
/** Counts the times it's opened or closed: an answer that comes after is no longer this sheet's to show. */
let opening = 0;

/** Asks for the options. Ones already shown stay until the answer, and what's picked stays picked while it's still offered. */
async function load() {
  const ticket = ++latest;
  if (state.value !== "ready") state.value = "loading";
  try {
    const answer = await getLiftTries(id.value, reading.value);
    if (ticket !== latest) return;
    planId.value = answer.planId;
    options.value = answer.options;
    lighterPlaces.value = answer.lighterPlaces;
    if (!answer.options.some((option) => option.kind === pickedKind.value)) {
      pickedKind.value = (answer.options.find((option) => option.kind === tried.value?.kind) ?? answer.options[0])?.kind ?? null;
      step.value = "choose";
    }
    state.value = "ready";
  } catch (caught) {
    if (ticket !== latest || state.value === "ready") return;
    failure.value = caught instanceof ApiError ? caught.message : "What to try needs a connection.";
    state.value = "failed";
  }
}

watch([open, id, reading, () => plans.plans], ([now, lift], [was, before]) => {
  // Still the same sheet: the plan the options were worked out from has changed, or how the lift is read.
  if (now && was && lift === before) return void load();
  opening++;
  // An answer still on its way is about the last lift.
  latest++;
  if (!now) return;
  state.value = "loading";
  step.value = "choose";
  pickedKind.value = null;
  error.value = "";
  options.value = [];
  planId.value = null;
  today.value = todayInZone(deviceTimeZone());
  if (!exercises.items.length) void loadExercises();
  void loadBehind().then(load);
}, { immediate: true });

// ---- When a try would start ----
const running = computed(() => plans.plans.find((item) => item.id === planId.value) ?? null);
const current = computed(() => (running.value ? { ...running.value, lighterPlaces: lighterPlaces.value } : null));
const coming = computed(() => (current.value
  // Far enough to reach the block after a lighter week.
  ? comingDays(current.value, today.value, current.value.weekdays.length * (current.value.blockWeeks + 2))
    .map((day) => ({ date: day.date, from: day.from, workoutId: day.workout.id, position: day.position, exerciseIds: day.workout.exercises.map((item) => item.exerciseId) }))
  : []));
function isLight(position: number) {
  const at = blockAt(position, current.value!);
  return at.early || (current.value!.lighterWeek !== false && at.week === current.value!.blockWeeks);
}
/** The day a try counts from, as Confirm sends it: never further ahead than the server takes. */
function startOf(option: LiftTryOption): Start {
  const swap = tried.value?.kind === "swap" ? tried.value.swapTo : null;
  const at = startDay(coming.value, swap ? [id.value, swap] : [id.value], isLight, option.position) ?? { date: today.value, afterLight: false };
  const last = addDays(today.value, NUMBERS.plateau.tries.aheadDays);
  return at.date > last ? { date: last, afterLight: false } : at;
}
/** The weeks the block adds sets in, when anything in the plan grows. */
const stepWeeks = computed(() => {
  const weeks = current.value ? stepWeeksOf(current.value) : [];
  return current.value?.workouts.some((item) => growing(item, weeks).length) ? weeks : [];
});

// ---- What your log says ----
const checks = computed(() => {
  const answer = trainingNumbers.value;
  if (!answer || !read.value) return [];
  return liftChecks({
    answer, id: id.value, read: read.value, counted: behindCounted.value,
    // The aim the options are read with: this plan's.
    aim: current.value ? volumeAim(current.value.experience) : behindAim.value,
    lighterOff: current.value?.lighterWeek === false,
  });
});
const words = computed(() => options.value.map((option) => optionWords(option, {
  id: id.value,
  name: nameOf,
  equipment: (exerciseId) => itemOf(exerciseId)?.equipment,
  muscle: trainingNumbers.value?.muscles?.[id.value]?.main[0] ?? null,
  reading: reading.value,
  weeks: read.value?.kind === "flat" || read.value?.kind === "slip" ? read.value.weeks : 0,
  today: today.value,
  coming: coming.value,
  start: startOf(option),
  weightFell: checks.value.some((row) => row.id === "weight" && row.tag === "down"),
  withoutLight: trainingNumbers.value ? weeksWithoutLight(trainingNumbers.value, id.value) : null,
  stepWeeks: stepWeeks.value,
  trying: tried.value,
  lighterOut: (running.value?.lighterPlaces ?? []).length > lighterPlaces.value.length,
  minutes: (workoutId) => running.value?.workouts.find((item) => item.id === workoutId)?.minutes,
  block: option.position != null && current.value ? blockEnd(current.value, option.position, coming.value) : null,
})));
const picked = computed(() => words.value.find((item) => item.kind === pickedKind.value) ?? words.value[0] ?? null);
const advice = computed(() => step.value === "advice" && picked.value != null);
const isTrying = (kind: LiftTryKind) => tried.value?.kind === kind;
/** The swap running is the one that can be kept from here: it goes back by itself, so it never asks. */
const keepSwap = computed(() => tried.value?.kind === "swap" && picked.value?.kind === "swap");

// ---- Answers ----
const saving = computed(() => plans.saving);
async function answer(body: Parameters<typeof answerLift>[1], done: string) {
  error.value = "";
  const at = opening;
  const failed = await answerLift(id.value, body, done);
  if (at !== opening) {
    if (failed) toastError(failed);
  } else if (failed === null) closeStuckLift();
  else if (failed) error.value = failed;
}
function confirm() {
  const option = options.value.find((item) => item.kind === picked.value!.kind)!;
  void answer({ answer: option.kind, reading: reading.value, from: startOf(option).date }, `${short(id.value)}: ${picked.value!.done}`);
}
const stop = () => void answer({ answer: "back" }, `${short(id.value)}: back to how it was`);
const keep = () => void answer({ answer: "keep" }, `${short(id.value)}: ${keptText(tried.value!, nameOf(tried.value!.swapTo ?? id.value))}`);
const leave = () => void answer(
  { answer: "leave", reading: reading.value },
  `Quiet about ${short(id.value)} for ${NUMBERS.plateau.tries.quietWeeks} weeks`,
);
const back = () => {
  step.value = "choose";
  error.value = "";
};
const verdict = computed(() => readText(read.value) || (tried.value ? sentence(tryingText(tried.value)) : ""));
const kind = computed(() => (read.value && readText(read.value) ? read.value.kind : "flat"));
const info = `${plateauInfo()} Slow stretches are normal, and come more often the longer you've trained. It's never said on a cut or right after a break.`;
</script>

<template>
  <BottomSheet :open="open" :label="advice ? picked!.title : 'Why it may be stuck'" :back="advice ? back : null" @close="closeStuckLift">
    <template #header>
      <div class="row hdr">
        <button v-if="advice" type="button" class="cbtn" aria-label="Back to what to try" data-advice-back @click="back"><Icon name="left" :size="18" /></button>
        <div class="col grow g2">
          <h2 class="t-head m0">{{ advice ? picked!.title : plainName(nameOf(id)) }}</h2>
          <span class="t-label c2">{{ advice ? `${plainName(nameOf(id))} · ${picked!.span}` : reading === "slip" ? "Why it may be going down" : "Why it may be stuck" }}</span>
        </div>
        <button type="button" class="cbtn" aria-label="Close" @click="closeStuckLift"><Icon name="x" :size="18" /></button>
      </div>
    </template>
    <!-- Both steps share the room, every option's advice too, so the sheet keeps its height from one to the other. -->
    <div class="stack">
      <div class="col body" :class="{ off: advice }" :inert="advice" data-stuck-sheet>
        <div v-if="verdict" class="row verdict" data-stuck-verdict>
          <span class="disc filled" aria-hidden="true"><StallIcon :kind="kind" :size="18" :sw="2.2" /></span>
          <span class="col grow g2">
            <span class="t-bodys">{{ verdict }}</span>
            <span v-if="read?.weeks" class="t-capn c2">{{ sinceText(read) }}</span>
          </span>
          <InfoTip label="How flat is worked out">{{ info }}</InfoTip>
        </div>

        <section v-if="checks.length" class="col" aria-labelledby="stuck-log">
          <h3 id="stuck-log" class="t-label c2 m0 sect">What your log says</h3>
          <ul class="list">
            <li v-for="item in checks" :key="item.id" class="row crow" :data-check="item.id">
              <span class="t-label cname">{{ item.name }}</span>
              <span class="t-capn c2 grow">{{ item.text }}</span>
              <span v-if="item.tag" class="tag t-capn ctag">{{ item.tag }}</span>
              <Icon v-else-if="item.tag === ''" name="check" :size="16" class="ok" />
            </li>
          </ul>
        </section>

        <!-- Over: it asks Keep it or Go back before anything else is tried. -->
        <p v-if="over" class="t-label m0" data-stuck-over>{{ overTitle(tried!) }}. Keep it, or go back first.</p>
        <section v-else class="col tries" aria-labelledby="stuck-try">
          <h3 id="stuck-try" class="t-label c2 m0 sect">Try one thing</h3>
          <p v-if="state === 'loading'" class="t-label c2 m0" role="status">Loading…</p>
          <div v-else-if="state === 'failed'" class="col g8" role="alert" data-tries-failed>
            <p class="t-label c2 m0">{{ failure }}</p>
            <button type="button" class="btn sm secondary t-label again" @click="load"><Icon name="refresh" :size="14" /> Try again</button>
          </div>
          <template v-else-if="!words.length && planId == null">
            <p class="t-label c2 m0">It's not in your plan, so try it by hand.</p>
            <ul class="list" data-by-hand>
              <li v-for="item in BY_HAND[reading]" :key="item.title" class="col g2 hand">
                <span class="t-body">{{ item.title }}</span>
                <span class="t-capn c2">{{ item.text }}</span>
              </li>
            </ul>
          </template>
          <p v-else-if="!words.length" class="t-label c2 m0">Nothing to try in your plan right now.</p>
          <div v-else class="col opts" role="radiogroup" aria-labelledby="stuck-try">
            <button
              v-for="(item, index) in words" :key="item.kind" type="button" role="radio" class="row opt"
              :aria-checked="picked!.kind === item.kind" :data-try="item.kind" @click="pickedKind = item.kind"
            >
              <span class="radio" :class="{ on: picked!.kind === item.kind }"><Icon v-if="picked!.kind === item.kind" name="check" :size="12" :sw="3.2" /></span>
              <span class="col grow g2">
                <span class="row t-body otitle">{{ item.title }}<span v-if="isTrying(item.kind)" class="tag t-capn">trying</span><span v-else-if="index === 0" class="tag t-capn">fits best</span></span>
                <span class="t-capn c2">{{ item.text }}</span>
              </span>
            </button>
          </div>
        </section>
      </div>
      <div
        v-for="item in words" :key="item.kind" class="col pane" :class="{ off: !advice || picked!.kind !== item.kind }"
        :inert="!advice || picked!.kind !== item.kind" data-advice :data-advice-of="item.kind"
      >
        <p class="t-body m0">{{ item.why }}</p>
        <section class="col">
          <h3 class="t-label c2 m0 sect">What changes</h3>
          <ul class="list">
            <li v-for="(change, index) in item.changes" :key="index" class="row crow">
              <span class="t-label grow">{{ change.name }}</span>
              <span class="row vals tnum"><span class="t-label c2">{{ change.from }}</span><Icon name="right" :size="14" class="c3" /><span class="sr-only">to</span><span class="t-bodys">{{ change.to }}</span></span>
            </li>
          </ul>
          <p class="t-capn c2 m0 rest">{{ item.rest }}</p>
        </section>
        <section class="col">
          <h3 class="t-label c2 m0 sect">When</h3>
          <ul class="list">
            <li class="row crow"><span class="t-label grow">Starts</span><span class="t-label">{{ item.starts }}</span></li>
            <li class="row crow"><span class="t-label grow">Ends</span><span class="t-label">{{ item.ends }}</span></li>
          </ul>
          <p v-if="item.light" class="t-capn c2 m0 rest">{{ item.light }}</p>
        </section>
      </div>
    </div>
    <template #footer>
      <p v-if="error" class="t-label m0" role="alert" data-stuck-error>{{ error }}</p>
      <div v-if="advice" class="row g8 foot">
        <button type="button" class="btn secondary t-bodys grow" data-advice-cancel @click="back">Cancel</button>
        <button type="button" class="btn primary t-bodys grow" :disabled="saving" data-advice-confirm @click="confirm">Confirm</button>
      </div>
      <div v-else-if="over" class="row g8 foot">
        <button type="button" class="btn secondary t-bodys grow" :disabled="saving" data-stop @click="stop">Go back</button>
        <button type="button" class="btn primary t-bodys grow" :disabled="saving" data-keep-it @click="keep">Keep it</button>
      </div>
      <div v-else class="row g8 foot">
        <button v-if="tried" type="button" class="btn secondary t-bodys grow" :disabled="saving" data-stop @click="stop">Stop trying</button>
        <button v-else type="button" class="btn secondary t-bodys grow" :disabled="saving" data-leave @click="leave">Leave it be</button>
        <button v-if="keepSwap" type="button" class="btn primary t-bodys grow" :disabled="saving" data-keep-it @click="keep">Keep it</button>
        <button
          v-else-if="state !== 'ready' || words.length" type="button" class="btn primary t-bodys grow" data-try-it
          :disabled="state !== 'ready' || isTrying(picked!.kind)" @click="step = 'advice'"
        >Try it</button>
      </div>
    </template>
  </BottomSheet>
</template>

<style scoped>
.m0 { margin: 0; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.g8 { gap: var(--space-s); }
.hdr { gap: var(--space-s); flex-wrap: nowrap; }
.stack { display: grid; grid-template-columns: minmax(0, 1fr); align-items: start; }
.stack > * { grid-area: 1 / 1; }
.off { visibility: hidden; }
.body, .pane { min-width: 0; }
.body { gap: var(--space-m); }
.pane { gap: var(--space-l); }
.row.verdict { gap: var(--space-m); flex-wrap: nowrap; align-items: center; }
.sect { padding-bottom: var(--space-2xs); }
.list { list-style: none; margin: 0; padding: 0; }
.list > li + li { border-top: 1px solid var(--color-border); }
.crow { min-height: 38px; gap: 0 var(--space-s); flex-wrap: nowrap; align-items: center; }
.cname { flex: none; width: 7.4em; }
.ctag { color: var(--text-primary); }
.ok { flex: none; color: var(--color-hit); }
/* Room for three options before they're here, so they don't push the sheet up. */
.tries { min-height: calc(3 * (var(--control-hit) + 2 * var(--space-s))); }
.again { align-self: flex-start; }
.hand { padding: var(--space-s) 0; }
.opts { gap: 0; }
.opt { width: 100%; min-height: var(--control-hit); gap: var(--space-m); padding: var(--space-s) 0; flex-wrap: nowrap; align-items: center; background: none; border: 0; border-bottom: 1px solid var(--color-border); color: inherit; font: inherit; text-align: left; cursor: pointer; }
.opt:last-child { border-bottom: 0; padding-bottom: 0; }
.otitle { gap: var(--space-s); }
.radio { width: 22px; height: 22px; border-radius: var(--radius-m); border: 1.5px solid var(--text-tertiary); display: flex; align-items: center; justify-content: center; flex: none; }
.radio.on { background: var(--color-action); border-color: var(--color-action); color: var(--color-on-action); }
/* Two full exercise names don't fit beside the day: they take the line under it instead. */
.crow:has(.vals) { flex-wrap: wrap; padding-block: var(--space-xs); }
.crow:has(.vals) > .grow { flex: 1 0 auto; }
.vals { gap: var(--space-xs); flex-wrap: wrap; align-items: center; justify-content: flex-end; margin-left: auto; }
.rest { padding-top: var(--space-xs); }
.foot { flex-wrap: nowrap; width: 100%; }
.foot .btn { flex: 1 1 0; }
html.dt-xl .crow { flex-wrap: wrap; padding-block: var(--space-xs); }
html.dt-xl .cname { width: 100%; }
/* The circle stays beside its option. */
html.dt-xl .opt { flex-wrap: nowrap; }
</style>
