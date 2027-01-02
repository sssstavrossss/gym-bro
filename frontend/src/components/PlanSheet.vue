<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BottomSheet from "./BottomSheet.vue";
import Icon from "./Icon.vue";
import DaysClash from "./DaysClash.vue";
import PlanWeek from "./PlanWeek.vue";
import Segmented from "./Segmented.vue";
import SwitchRow from "./SwitchRow.vue";
import TrainBadge from "./TrainBadge.vue";
import { previewPlan } from "../api";
import {
  answersOf,
  besidePlans,
  defaultAnswers,
  droppedOwn,
  easeInFor,
  GOALS,
  kindNote,
  kindOfPlan,
  lighterCaption,
  onlyKeptChanged,
  planBadgeKind,
  planKindOf,
  planName,
  previewSummary,
  remakes,
  sharedDaysNote,
  splitFor,
  splitsFor,
  toggled,
  WEEKDAYS,
  workoutChangeLines,
  workoutChanges,
  type PlanAnswers,
  type PlanPreview,
  type Split,
} from "../lib/plan";
import { aimLine, setChangesLine, stepWeeksOf, volumeRows, workoutGrowLine } from "../lib/growth";
import { kindIcon } from "../lib/planHistory";
import { trainingChanges, trainingFrom, usingLine, withTraining } from "../lib/training";
import { exercises, loadExercises } from "../state/exercises";
import { daysCheck } from "../state/sideBySide";
import { endPlan, plan, planById, planDraft, savePlan } from "../state/plan";
import { training } from "../state/training";
import { closePlanChild, closeSheet, openTraining, toast, toastError, ui } from "../ui";

// New plan / Edit plan (docs/training.md, decision 3 and 8). The server makes the workouts; the preview shows
// what the answers make before anything is saved.
const open = computed(() => ui.sheet === "plan");
// The plan it changes (Edit plan, Update plan); none makes a new one beside the others (Your plans → Add).
const target = computed(() => planById(ui.planEditId));
// Make a new plan after a break (`openPlanAfresh`) is New plan, filled in from the plan it replaces.
const afresh = computed(() => target.value != null && ui.planAfresh);
const editing = computed(() => target.value != null && !ui.planAfresh);
const answers = ref<PlanAnswers>(defaultAnswers());
const choosingSplit = ref(false);
const confirmingEnd = ref(false);
const preview = ref<PlanPreview | null>(null);
const previewState = ref<"loading" | "ready" | "failed">("loading");

/**
 * A new plan: its goal and days as last picked (here, or a kind in Explore → Plans), the rest from Your training.
 * From Add a plan, Gym keeps to the gym goals and Hybrid is Hyrox, and Your own takes the kind.
 */
function newAnswers(split: Split | null): PlanAnswers {
  const asked = ui.planKind;
  const goal = asked === "hybrid" ? "hyrox" : asked === "gym" && planDraft.goal === "hyrox" ? "muscle" : planDraft.goal;
  return { ...withTraining(defaultAnswers(), training.value), goal, weekdays: [...planDraft.weekdays], split, ...(asked ? { kind: asked } : {}) };
}
/** From Add a plan: the kind it was opened for. Back goes there, and Gym or Hybrid picks the goals shown. */
const fromAdd = computed(() => !target.value && ui.planKind != null);
/** Gym's goals without Hyrox when Add a plan asked for Gym; Hybrid has no goal row. */
const goals = computed(() => (ui.planKind === "gym" && !target.value ? GOALS.filter((item) => item.value !== "hyrox") : GOALS));
const showGoal = computed(() => !(ui.planKind === "hybrid" && !target.value));
function back() {
  if (fromAdd.value) ui.sheet = "plan-add";
  else closePlanChild();
}

watch(open, (shown) => {
  if (!shown) return;
  // Goal, days, Ease in and the split are the plan's own; the rest is Your training, and saving brings the plan up to it.
  // Back after a break, a new plan eases in to start with.
  answers.value = target.value
    ? { ...withTraining(answersOf(target.value), training.value), ...(ui.planAfresh ? { easeIn: true } : {}) }
    : newAnswers(ui.planSplit);
  choosingSplit.value = false;
  confirmingEnd.value = false;
  reviewing.value = editing.value && ui.planUpdate;
  if (reviewing.value) void loadExercises();
});
// A new plan's goal and days are kept for next time, and for the weeks Explore → Plans shows.
watch(() => [answers.value.goal, answers.value.weekdays] as const, ([goal, weekdays]) => {
  if (!open.value || editing.value) return;
  planDraft.goal = goal;
  planDraft.weekdays = [...weekdays];
});
// Your training opens over the sheet from its line; the plan follows what changes there.
watch(training, () => {
  if (!open.value) return;
  answers.value = target.value ? withTraining(answers.value, training.value) : newAnswers(answers.value.split);
});
/** Your training changed after the plan was made: saving brings the plan up to it. */
const changes = computed(() => (target.value ? trainingChanges(trainingFrom(answersOf(target.value)), training.value, target.value.split !== "hyrox") : []));
const trainingChanged = computed(() => changes.value.length > 0);

/** Update plan: what the changes do, side by side, before saving; Edit plan goes to the full setup. */
const reviewing = ref(false);
const nameOf = (id: string) => exercises.items.find((item) => item.id === id)?.name ?? id;
const findExercise = (id: string) => exercises.items.find((item) => item.id === id);
/** Each workout now and once updated: its size and swaps, the sets that change, and how its priorities step up. */
const workoutDiffs = computed(() => {
  const current = target.value;
  if (!current || !preview.value) return [];
  const steps = stepWeeksOf(current);
  return workoutChanges(current.workouts, preview.value.workouts).map((change, index) => {
    const now = preview.value!.workouts[index];
    const was = current.workouts.find((item) => item.name === now.name) ?? current.workouts[index];
    const grows = workoutGrowLine(now, steps, nameOf);
    const extra = [setChangesLine(was, now, nameOf), grows ? `Steps up: ${grows}` : ""].filter(Boolean);
    const lines = workoutChangeLines(change, nameOf).filter((line) => !(extra.length && line === "No change"));
    return { ...change, lines: [...lines, ...extra] };
  });
});
/** Only the warm-up, cool-down or priorities change: the workouts stay, with their edits. */
const keepsWorkouts = computed(() => (target.value ? onlyKeptChanged(answersOf(target.value), answers.value) : false));
/** Priorities changed: each grown muscle's sets a week, now and once updated (week 1 to the last step). */
const priorityChange = computed(() => changes.value.some((item) => item.label === "Priorities"));
const volume = computed(() => {
  const current = target.value;
  if (!current || !preview.value || !priorityChange.value) return [];
  const picks = training.value.priorities.length ? training.value.priorities : current.priorities ?? [];
  const steps = stepWeeksOf(current);
  return volumeRows(
    { workouts: current.workouts, days: current.weekdays.length, stepWeeks: (current.priorities ?? []).length ? steps : [] },
    { workouts: preview.value.workouts, days: answers.value.weekdays.length, stepWeeks: steps },
    picks,
    findExercise,
  );
});

// The preview follows the answers and the plan they're for, a moment after the last change.
let previewTimer: number | undefined;
let previewSeq = 0;
watch([open, answers, target], ([shown]) => {
  window.clearTimeout(previewTimer);
  if (!shown) return;
  previewTimer = window.setTimeout(refreshPreview, 250);
}, { deep: true });
// A workout sent from the phone moves the turns on: until the next preview has them, they're the plan's own.
watch(target, () => {
  if (preview.value) preview.value.turns = null;
});

async function refreshPreview() {
  const seq = ++previewSeq;
  if (!answers.value.weekdays.length || !answers.value.equipment.length) {
    previewState.value = "ready";
    preview.value = null;
    return;
  }
  if (!preview.value) previewState.value = "loading";
  try {
    // An existing plan's preview is what saving would give it: a change of priorities keeps its workouts and edits.
    const made = await previewPlan(answers.value, target.value && !afresh.value ? target.value.id : null);
    if (seq !== previewSeq) return;
    preview.value = made;
    previewState.value = "ready";
  } catch {
    if (seq === previewSeq) previewState.value = "failed";
  }
}

const title = computed(() => (reviewing.value ? "Update plan" : editing.value ? "Edit plan" : "New plan"));
const split = computed(() => answers.value.split ?? splitFor(answers.value.weekdays.length, answers.value.goal));
const splits = computed(() => splitsFor(answers.value.goal));
// Hyrox has its own split: a split picked by hand that the new goal can't take goes back to the goal's own.
watch(() => answers.value.goal, (goal) => {
  if (answers.value.split && !splitsFor(goal).some((item) => item.id === answers.value.split)) answers.value.split = null;
});
const lighterWeek = computed(() => answers.value.lighterWeek ?? true);
const summary = computed(() => (preview.value ? previewSummary(preview.value, lighterWeek.value) : null));
const easeIn = computed(() => easeInFor(answers.value));
/** Saving remakes every workout from the answers, so hand edits go (not when only the warm-up or cool-down changes). */
const editedNames = computed(() =>
  remakes(target.value, split.value, answers.value) ? (target.value?.workouts ?? []).filter((item) => item.edited).map((item) => item.name) : []);
/** Your own plan with fewer days: the last workouts go. */
const dropped = computed(() => droppedOwn(target.value, split.value, answers.value.weekdays.length));

// Several plans (docs/training.md → Several plans): what this one does to the others, and their days on the picker.
const askedKind = computed(() => answers.value.kind ?? target.value?.kind ?? null);
const kind = computed(() => planKindOf(split.value, askedKind.value));
const kindLine = computed(() => kindNote(split.value, plan.plans, target.value?.id ?? null, askedKind.value));
const beside = computed(() => besidePlans(kind.value, plan.plans, target.value?.id ?? null));
const besideOn = (day: number) => beside.value.find((item) => item.weekdays.includes(day)) ?? null;
const daysLine = computed(() => sharedDaysNote(answers.value.weekdays, beside.value));
/** Edit plan, beside other plans: what these days clash with, read from the preview's workouts once it's in. */
const daysClash = computed(() => {
  const current = target.value;
  if (!current || !editing.value) return null;
  const shown = preview.value && previewState.value === "ready" && preview.value.loads ? preview.value : null;
  const workouts = shown
    ? shown.workouts.map((item, at) => ({ ...item, load: shown.loads![at] ?? "none" }))
    : current.workouts.map((item) => ({ ...item, load: current.loads?.[item.id]?.load ?? "none" }));
  return daysCheck(current.id, kind.value, answers.value.weekdays, workouts, undefined, shown?.turns);
});
/** The plan of its kind it takes over from, if any. */
const replacing = computed(() => plan.plans.find((item) => item.id !== target.value?.id && kindOfPlan(item) === kind.value) ?? null);
const missing = computed(() =>
  !answers.value.weekdays.length ? "Pick at least one day." : !answers.value.equipment.length ? "Pick the equipment you have." : "");

/** The split follows the days until one is picked by hand. A plan needs a day, so the last one stays on. */
function toggleDay(day: number) {
  const next = toggled(answers.value.weekdays, day, [0, 1, 2, 3, 4, 5, 6]);
  if (next.length) answers.value.weekdays = next;
}

function pickSplit(id: Split) {
  answers.value.split = id === splitFor(answers.value.weekdays.length, answers.value.goal) ? null : id;
}

async function save() {
  if (missing.value || plan.saving) return;
  const wasEditing = editing.value;
  const over = replacing.value ? planName(replacing.value) : null;
  const error = await savePlan(answers.value, target.value?.id ?? null, afresh.value);
  if (error) {
    toastError(error);
    return;
  }
  const updated = reviewing.value;
  if (fromAdd.value) closeSheet();
  else closePlanChild();
  const said = updated ? "Plan updated" : wasEditing ? "Plan saved" : "Plan made";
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
  <BottomSheet :open="open" :label="title" :back="ui.planReturn || fromAdd ? back : null" @close="closeSheet">
    <template #header>
      <div class="row hdr">
        <!-- Opened from the plan's sheet or Add a plan: back to it. -->
        <button v-if="ui.planReturn || fromAdd" type="button" class="cbtn" :aria-label="fromAdd ? 'Back to Add a plan' : 'Back to the plan'" data-plan-back @click="back"><Icon name="left" :size="18" /></button>
        <h2 class="t-head m0 grow">{{ title }}</h2>
        <!-- Finishing goes at the top: the plan starts, saves or updates from here, before ×. -->
        <button v-if="reviewing" type="button" class="btn sm primary t-label commit" :disabled="!!missing || plan.saving || !trainingChanged || previewState !== 'ready'" data-plan-update-save @click="save">Update plan</button>
        <button v-else type="button" class="btn sm primary t-label commit" :disabled="!!missing || plan.saving || (!editing && previewState !== 'ready')" data-plan-save @click="save">
          {{ editing ? "Save plan" : "Start this plan" }}
        </button>
        <button type="button" class="cbtn" aria-label="Close" @click="closeSheet"><Icon name="x" :size="18" /></button>
      </div>
    </template>

    <!-- A new plan: goal and days, then what they make before it starts. The rest comes from Your training. -->
    <div v-if="!editing" class="col setup" data-plan-new>
      <div class="col g8">
        <Segmented v-if="showGoal" v-model="answers.goal" size="compact" class="full" label="Goal" :options="goals" />
        <!-- With other plans: what this one does to them. Two lines kept, so changing the goal moves nothing. -->
        <p v-if="kindLine" class="row t-capn c2 m0 knote" data-plan-kind-note>
          <Icon :name="kindIcon(kind)" :size="14" class="c2 kicon" />
          <span class="note2">{{ kindLine }}</span>
        </p>
      </div>
      <div class="col g8">
        <div class="dpick" role="group" aria-label="Days you train" data-plan-days>
          <button
            v-for="(day, index) in WEEKDAYS" :key="day" type="button" class="dbtn" :aria-pressed="answers.weekdays.includes(index)"
            :aria-label="besideOn(index) ? `${day}, ${planName(besideOn(index)!)}'s day` : day" @click="toggleDay(index)"
          ><span class="t-label">{{ day[0] }}</span><TrainBadge v-if="besideOn(index)" class="taken" :kind="planBadgeKind(kindOfPlan(besideOn(index)!))" state="planned" /></button>
        </div>
        <span v-if="daysLine" class="t-capn c3 note2" data-plan-days-note>{{ daysLine }}</span>
        <DaysClash :check="daysClash" @use="(days) => (answers.weekdays = days)" />
      </div>
      <div class="col g16" data-plan-preview aria-live="polite">
        <PlanWeek v-if="preview && previewState === 'ready'" :preview="preview" :weekdays="answers.weekdays" :minutes="answers.minutes" :strip="false" :lighter-week="lighterWeek" />
        <div v-else class="well col g4">
          <template v-if="previewState === 'failed'">
            <span class="t-bodys">Couldn't show the plan</span>
            <span class="t-capn c2">Making a plan needs a connection.</span>
          </template>
          <template v-else>
            <span class="t-bodys">Making your plan…</span>
            <span class="t-capn c2">&nbsp;</span>
          </template>
        </div>
      </div>

      <button type="button" class="row using" :aria-label="`Your training: ${usingLine(training)}. Change`" data-plan-using @click="openTraining">
        <Icon name="user" :size="16" class="c2" />
        <span class="t-label c2 grow">{{ usingLine(training) }}</span>
        <Icon name="edit" :size="14" class="c3" />
      </button>

      <div class="col g8">
        <button type="button" class="btn sm secondary t-label splitbtn" :aria-expanded="choosingSplit" @click="choosingSplit = !choosingSplit">Change split</button>
        <div v-if="choosingSplit" class="row wrap" role="radiogroup" aria-label="Split">
          <button
            v-for="item in splits" :key="item.id" type="button" role="radio" class="chip t-label" :class="{ on: split === item.id }"
            :aria-checked="split === item.id" @click="pickSplit(item.id)"
          ><span>{{ item.label }}</span></button>
        </div>
      </div>

      <div class="col g4">
        <span class="t-capn c2">If a doctor has told you about a heart condition, or you get chest pain, faintness or dizziness when active, check with them before you start.</span>
        <span class="t-capn c3">Training suggestions, not medical advice.</span>
      </div>
    </div>

    <!-- Update plan: Your training's changes, and what they do to each workout, to confirm. -->
    <div v-else-if="reviewing" class="col setup" data-plan-update>
      <p class="t-label c2 m0">{{ !trainingChanged ? "Your plan is up to date with Your training." : keepsWorkouts ? "Priorities change only sets and order. The workouts stay, with your edits." : "Your training has changed since this plan was made. Updating makes its workouts again from it." }}</p>
      <div v-if="trainingChanged" class="compare" data-plan-update-answers>
        <span class="t-capn c2"></span>
        <span class="t-capn c2">Now</span>
        <span class="t-capn c2">New</span>
        <template v-for="item in changes" :key="item.label">
          <span class="t-label c2">{{ item.label }}</span>
          <span class="t-label">{{ item.now }}</span>
          <span class="t-label">{{ item.next }}</span>
        </template>
        <!-- Priorities: each grown muscle's sets a week, worked out from the workouts now and as they'd be. -->
        <template v-if="volume.length">
          <span class="t-capn c2 wide" data-plan-update-volume>Sets a week</span>
          <template v-for="row in volume" :key="row.label">
            <span class="t-label c2">{{ row.label }}</span>
            <span class="t-label tnum">{{ row.now }}</span>
            <span class="t-label tnum" :data-plan-volume="row.label">{{ row.next }}</span>
          </template>
          <span class="t-capn c3 wide">{{ aimLine(answers.experience) }}</span>
        </template>
      </div>
      <div class="col g4" data-plan-update-workouts aria-live="polite">
        <template v-if="missing">
          <span class="t-bodys">{{ missing }}</span>
        </template>
        <template v-else-if="previewState === 'failed'">
          <span class="t-bodys">Couldn't show the changes</span>
          <span class="t-capn c2">Updating a plan needs a connection.</span>
        </template>
        <template v-else-if="!workoutDiffs.length">
          <span class="t-capn c2">Working out the changes…</span>
        </template>
        <ul v-else class="list diffs">
          <li v-for="item in workoutDiffs" :key="item.name" class="col g2" :data-plan-update-workout="item.name">
            <span class="t-bodys">{{ item.name }}</span>
            <span v-for="line in item.lines" :key="line" class="t-capn c2">{{ line }}</span>
          </li>
        </ul>
      </div>

      <p v-if="editedNames.length" class="well t-label m0" data-plan-edits-note>
        Your changes to {{ editedNames.join(", ") }} won't be kept.
      </p>
    </div>

    <!-- Edit plan: what the plan has of its own. The rest is Your training, from its line. -->
    <div v-else class="col setup" data-plan-setup>
      <div class="col g8">
        <Segmented v-model="answers.goal" size="compact" class="full" label="Goal" :options="GOALS" />
        <!-- With other plans: what this one does to them. Two lines kept, so changing the goal moves nothing. -->
        <p v-if="kindLine" class="row t-capn c2 m0 knote" data-plan-kind-note>
          <Icon :name="kindIcon(kind)" :size="14" class="c2 kicon" />
          <span class="note2">{{ kindLine }}</span>
        </p>
      </div>
      <div class="col g8">
        <div class="dpick" role="group" aria-label="Days you train" data-plan-days>
          <button
            v-for="(day, index) in WEEKDAYS" :key="day" type="button" class="dbtn" :aria-pressed="answers.weekdays.includes(index)"
            :aria-label="besideOn(index) ? `${day}, ${planName(besideOn(index)!)}'s day` : day" @click="toggleDay(index)"
          ><span class="t-label">{{ day[0] }}</span><TrainBadge v-if="besideOn(index)" class="taken" :kind="planBadgeKind(kindOfPlan(besideOn(index)!))" state="planned" /></button>
        </div>
        <span v-if="daysLine" class="t-capn c3 note2" data-plan-days-note>{{ daysLine }}</span>
        <DaysClash :check="daysClash" @use="(days) => (answers.weekdays = days)" />
      </div>

      <div class="col g4">
        <button type="button" class="row using" :aria-label="`Your training: ${usingLine(training)}. Change`" data-plan-using @click="openTraining">
          <Icon name="user" :size="16" class="c2" />
          <span class="t-label c2 grow">{{ usingLine(training) }}</span>
          <Icon name="edit" :size="14" class="c3" />
        </button>
        <p v-if="trainingChanged" class="t-capn c2 m0" data-plan-training-changed>Your training has changed since this plan was made. Saving brings the plan up to date.</p>
      </div>

      <SwitchRow title="Ease in" caption="The first 2 weeks stop further from failure, with smaller load steps." :on="easeIn" data-plan-ease-in @toggle="answers.easeIn = !easeIn" />
      <SwitchRow title="Lighter week" :caption="lighterCaption(target?.blockWeeks ?? 6)" :on="lighterWeek" data-plan-lighter-week @toggle="answers.lighterWeek = !lighterWeek" />

      <div class="well col g4" data-plan-preview aria-live="polite">
        <template v-if="missing">
          <span class="t-bodys">{{ missing }}</span>
          <span class="t-capn c2">The plan shows here.</span>
        </template>
        <template v-else-if="summary">
          <span class="t-bodys">{{ summary.title }}</span>
          <span class="t-capn c2">{{ preview!.workouts.map((workout) => workout.name).join(" → ") }}</span>
          <span class="t-capn c2">{{ summary.line }}</span>
        </template>
        <template v-else-if="previewState === 'failed'">
          <span class="t-bodys">Couldn't show the plan</span>
          <span class="t-capn c2">Making a plan needs a connection.</span>
        </template>
        <template v-else>
          <span class="t-bodys">Making your plan…</span>
          <span class="t-capn c2">&nbsp;</span>
        </template>
        <button type="button" class="btn sm secondary t-label splitbtn" :aria-expanded="choosingSplit" @click="choosingSplit = !choosingSplit">Change split</button>
        <div v-if="choosingSplit" class="row wrap" role="radiogroup" aria-label="Split">
          <button
            v-for="item in splits" :key="item.id" type="button" role="radio" class="chip t-label" :class="{ on: split === item.id }"
            :aria-checked="split === item.id" @click="pickSplit(item.id)"
          ><span>{{ item.label }}</span></button>
        </div>
      </div>

      <p v-if="editedNames.length" class="well t-label m0" data-plan-edits-note>
        Saving remakes the workouts from these answers. Your changes to {{ editedNames.join(", ") }} won't be kept.
      </p>
      <p v-else-if="dropped.length" class="well t-label m0" data-plan-drops-note>
        With {{ answers.weekdays.length === 1 ? "1 day" : `${answers.weekdays.length} days` }}, saving drops {{ dropped.join(", ") }} from your plan.
      </p>

      <div class="col g4">
        <span class="t-capn c2">If a doctor has told you about a heart condition, or you get chest pain, faintness or dizziness when active, check with them before you start.</span>
        <span class="t-capn c3">Training suggestions, not medical advice.</span>
      </div>

      <div class="col g8 endwrap">
        <div v-if="confirmingEnd" class="card outline col confirm" role="alertdialog" aria-labelledby="pe-h" aria-describedby="pe-d">
          <h3 id="pe-h" class="t-head m0">End your plan?</h3>
          <p id="pe-d" class="t-label c2 m0">It moves to Past plans with its history, where you can use it again. Workouts you've done stay in History.</p>
          <div class="row cbtns">
            <button type="button" class="btn sm secondary t-label" @click="end">End plan</button>
            <button type="button" class="btn sm primary t-label" @click="confirmingEnd = false">Keep it</button>
          </div>
        </div>
        <button v-else type="button" class="btn sm secondary t-label endbtn" @click="confirmingEnd = true"><Icon name="trash" :size="14" /> End plan</button>
      </div>
    </div>

    <!-- What you do stays by the thumb: Edit plan from Update plan, and Build your own on a new plan. Nothing else, no bar. -->
    <template v-if="reviewing || (!editing && split !== 'custom')" #footer>
      <button v-if="reviewing" type="button" class="btn secondary block t-bodys" data-plan-update-edit @click="reviewing = false">Edit plan</button>
      <!-- A new plan of your own: empty workouts, one for each day, to fill. -->
      <button v-else type="button" class="btn secondary block t-bodys" data-build-own @click="pickSplit('custom')">Build your own</button>
    </template>
  </BottomSheet>
</template>

<style scoped>
.m0 { margin: 0; }
.g4 { gap: var(--space-xs); }
.g8 { gap: var(--space-s); }
.g16 { gap: var(--space-m); }
/* Your training, in a line you can tap to change it. */
.using { width: 100%; min-height: var(--control-hit); gap: var(--space-s); padding: 0; background: none; border: 0; color: inherit; text-align: left; flex-wrap: nowrap; }
.using .grow { min-width: 0; overflow-wrap: anywhere; }
/* At XL the icons stay beside the words; only the words wrap. */
.dt-xl .using { flex-wrap: nowrap; }
.hdr { gap: var(--space-s); flex-wrap: nowrap; }
.commit { flex: none; white-space: nowrap; }
/* Another plan's day: its badge on the day's top right, as on Home's strip. */
.dbtn > .taken { position: absolute; top: 0; right: 0; box-shadow: 0 0 0 2px var(--color-surface); pointer-events: none; }
.knote { gap: var(--space-xs); flex-wrap: nowrap; align-items: flex-start; }
.kicon { flex: none; margin-top: 2px; }
.note2 { min-height: calc(2 * 1.35em); }
.setup { gap: var(--space-l); }
.wrap { flex-wrap: wrap; column-gap: var(--space-s); row-gap: 0; }
.splitbtn, .endbtn { align-self: flex-start; }
.confirm { gap: var(--space-s); }
.cbtns { gap: var(--space-s); }
.g2 { gap: var(--space-2xs); }
.list { list-style: none; margin: 0; padding: 0; }
/* Update plan: Now and New side by side, as Recalculate shows a new target. */
.compare { display: grid; grid-template-columns: auto minmax(0, 1fr) minmax(0, 1fr); gap: var(--space-s) var(--space-m); align-items: baseline; }
.compare > * { overflow-wrap: anywhere; }
.tnum { font-variant-numeric: tabular-nums; }
.compare > .wide { grid-column: 1 / -1; }
.diffs { display: flex; flex-direction: column; }
.diffs > li { padding-block: var(--space-s); }
.diffs > li + li { border-top: 1px solid var(--color-border); }
</style>
