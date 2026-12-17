<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BottomSheet from "./BottomSheet.vue";
import Icon from "./Icon.vue";
import PlanWeek from "./PlanWeek.vue";
import Segmented from "./Segmented.vue";
import ShareMenu from "./ShareMenu.vue";
import TrainBadge from "./TrainBadge.vue";
import { previewPlan } from "../api";
import { dayMonth, todayInZone } from "../lib/dates";
import { daysTag, emptyImported, fromLine, importedOf, importedRowLine, IMPORTED_LINE, OURS_LINE, PLANS_FILTERS, savedText, type PlansFilter } from "../lib/imports";
import {
  BLOCK_WEEKS, builtSplits, dayNote, defaultDays, fitLimit, fitTitle, fittedWords, levelNote, libraryName, replacedName, rowLine, startDay, startText, thirdStat, youLine,
  type LibraryPlan,
} from "../lib/library";
import { libraryLink, OWN_LINK, sharedAsLibrary, SHARED_NOTE, startedLine, type TextPlan } from "../lib/share";
import {
  addKindNote, besidePlans, defaultAnswers, kindDays, kindGoal, kindName, kindNote, kindOfPlan, planBadgeKind, PLAN_KIND_ORDER, planName, splitFor, splitLabel,
  WEEKDAYS, weekdayOf, type PlanAnswers, type PlanKind, type PlanKindId, type PlanPreview, type PlanWorkout,
} from "../lib/plan";
import { longNote, minutesRange, weekRows } from "../lib/runWeeks";
import { usingLine, withTraining } from "../lib/training";
import { exercises, loadExercises } from "../state/exercises";
import { imported, loadImported, saveShared } from "../state/imports";
import { library, loadLibrary } from "../state/library";
import { loadPastPlans, plan, planById, planDraft, startLibraryPlan, undoLibraryPlan } from "../state/plan";
import { deviceTimeZone } from "../state/profile";
import { copyAndSay, loadShared, sendAndSay, shared, startSharedPlan, unstartShared } from "../state/share";
import { training, trainingSaves } from "../state/training";
import { closeSheet, openImportedPlan, openPlan, openPlanAdd, openPlanImport, openPlanView, openTraining, toast, toastError, ui } from "../ui";

// The plan library (docs/training.md → The plan library): written plans of a kind, each fitted to Your training on
// its screen, then (from Explore) the splits built from your answers, with a week of each. From Explore → Plans, or
// Add a plan → Pick a plan, where ‹ goes back. A shared plan's link opens its page here too, fitted to you
// (docs/training.md → Sharing a plan). Plans you imported are listed first, under Imported (docs/training.md →
// Importing a plan); they open on the import's own page.
const open = computed(() => ui.sheet === "plans");
const KINDS = PLAN_KIND_ORDER.map((value) => ({ value, label: kindName(value) }));
const kind = ref<PlanKindId>("gym");
/** The written plan open, by id, so a fresh fit (Your training changed) shows at once. */
const chosenId = ref<string | null>(null);
/** The link code of a shared plan open on the page; null for the library. */
const sharing = ref<string | null>(null);
/** The shared plan as the page shows one: a library plan shared as written keeps its words. Your own link goes to your plan. */
const sharedPage = computed(() => {
  const found = sharing.value && shared.token === sharing.value ? shared.plan : null;
  if (!found || found.mine) return null;
  return sharedAsLibrary(found, found.library ? library.plans.find((item) => item.id === found.library) ?? null : null);
});
const chosen = computed(() => (sharing.value ? sharedPage.value : library.plans.find((item) => item.id === chosenId.value) ?? null));
/** A split built from your answers, open on a week of it. */
const built = ref<PlanKind | null>(null);
const picked = ref<number[]>([]);
/** Every plan, the library's, or the ones you imported. */
const filter = ref<PlansFilter>("all");

watch(open, (shown) => {
  if (!shown) return;
  kind.value = ui.plansKind;
  chosenId.value = null;
  built.value = null;
  menuAt.value = null;
  sharing.value = ui.plansShare;
  ui.plansShare = null;
  filter.value = ui.plansFilter;
  ui.plansFilter = "all";
  void loadImported();
  if (sharing.value) void loadShared(sharing.value);
  // What next, after a plan's last week: straight to the plan it leads on to.
  const pick = ui.plansPick;
  ui.plansPick = null;
  const opened = () => {
    const item = pick ? library.plans.find((each) => each.id === pick) : null;
    if (item && chosenId.value !== item.id) openWritten(item);
  };
  opened();
  void loadLibrary().then(opened);
  void loadExercises();
});
watch(trainingSaves, () => {
  if (!open.value) return;
  void loadLibrary();
  if (sharing.value) void loadShared(sharing.value);
});
// A shared plan opens on the days it was shared with, or yours when its kind's plan has as many.
watch(() => sharedPage.value?.id, () => {
  if (sharedPage.value) picked.value = defaultDays(sharedPage.value, plan.plans);
});
// Your own link: it's your plan, so that's what opens.
watch(() => (open.value && sharing.value && shared.token === sharing.value ? shared.plan?.mine : null), (mine) => {
  if (!mine) return;
  if (!planById(mine)) void loadPastPlans();
  openPlanView(mine);
  toast(OWN_LINK);
});
watch(kind, () => {
  chosenId.value = null;
  built.value = null;
});

const fromAdd = computed(() => ui.plansFrom === "add");
const listed = computed(() => library.plans.filter((item) => item.kind === kind.value));
const builtRows = computed(() => (fromAdd.value ? [] : builtSplits(kind.value)));
const importedRows = computed(() => importedOf(imported.plans, kind.value));
/** Imported comes first, in All only when there are any; Written by us after it. */
const showImported = computed(() => filter.value === "imported" || (filter.value === "all" && importedRows.value.length > 0));
const showOurs = computed(() => filter.value !== "imported");
const empty = computed(() => emptyImported(kind.value));
const importedFrom = (item: (typeof imported.plans)[number]) => fromLine(item, todayInZone(deviceTimeZone(), new Date(item.createdAt)), dayMonth);

function openWritten(item: LibraryPlan) {
  chosenId.value = item.id;
  picked.value = defaultDays(item, plan.plans);
}

/** The link was stopped: the library's plans instead. */
function exploreInstead() {
  sharing.value = null;
}

/** ‹: from a plan to the list, from the list to Add a plan when it opened this. */
function back() {
  if (chosenId.value) chosenId.value = null;
  else if (built.value) built.value = null;
  else if (fromAdd.value) openPlanAdd();
}
const canBack = computed(() => !sharing.value && (!!chosenId.value || !!built.value || fromAdd.value));
const title = computed(() => chosen.value?.name ?? (sharing.value ? "Shared plan" : built.value ? splitLabel(built.value.split) : "Plans"));

// ---------- One written plan, fitted to you ----------
const nameOf = (id: string) => exercises.items.find((item) => item.id === id)?.name ?? id;
const limit = computed(() => (chosen.value ? fitLimit(chosen.value, training.value) : 0));
const words = computed(() => (chosen.value ? fittedWords(chosen.value, limit.value, nameOf) : null));
const beside = computed(() => (chosen.value ? besidePlans(chosen.value.kind, plan.plans, null) : []));
const besideOn = (day: number) => beside.value.find((item) => item.weekdays.includes(day)) ?? null;
const daysNote = computed(() => (chosen.value ? dayNote(chosen.value, picked.value, beside.value, !!sharing.value) : ""));
const level = computed(() => (chosen.value ? levelNote(chosen.value, training.value.experience) : ""));
const third = computed(() => (chosen.value ? thirdStat(chosen.value) : null));
// A Cardio plan's weeks (docs/training.md → The plan library → Weeks): each week's runs, on the bike when it's fitted so.
const onBike = computed(() => !!chosen.value?.fit.changes.some((change) => change.why === "bike"));
const weeks = computed(() => (chosen.value?.weeks ? weekRows(chosen.value.fit.workouts, onBike.value) : []));
const each = computed(() => (chosen.value ? (weeks.value.length && minutesRange(chosen.value.fit.workouts)) || `~${chosen.value.fit.minutes} min` : ""));
const long = computed(() => (chosen.value && weeks.value.length ? longNote(chosen.value.fit.workouts, training.value.minutes) : ""));

function toggleDay(day: number) {
  if (picked.value.includes(day)) {
    if (picked.value.length > 1) picked.value = picked.value.filter((item) => item !== day);
  } else picked.value = [...picked.value, day].sort((a, b) => a - b);
}

/** "5 exercises · 14 sets · ~50 min"; a Mobility workout's holds. */
function workoutLine(item: PlanWorkout, mobility: boolean): string {
  const count = item.exercises.length;
  const sets = item.exercises.reduce((sum, exercise) => sum + exercise.sets, 0);
  const what = mobility ? (count === 1 ? "hold" : "holds") : count === 1 ? "exercise" : "exercises";
  return count ? `${count} ${what} · ${sets} sets · ~${item.minutes} min` : `~${item.minutes} min`;
}
const namesLine = (item: PlanWorkout) => item.exercises.map((exercise) => libraryName(nameOf(exercise.exerciseId))).join(" · ");

/** Use this plan: a written one, or a shared one from its link (a plan its split named keeps that name). */
async function useWritten() {
  const item = chosen.value;
  const token = sharing.value;
  if (!item || !picked.value.length) return;
  const days = [...picked.value];
  const replaced = replacedName(item.kind, plan.plans);
  const result = token ? await startSharedPlan(token, days, item.name) : await startLibraryPlan(item.id, days);
  if (typeof result === "string") {
    toastError(result);
    return;
  }
  closeSheet();
  const today = weekdayOf(todayInZone(deviceTimeZone()));
  toast(startText(item.name, startDay(days, today), replaced), {
    label: "Undo",
    run: async () => {
      const error = await undoLibraryPlan(result.id);
      if (error) toastError(error);
      else if (token) unstartShared(token);
    },
  });
}

/** Save for later, from a link: kept under Imported, which then shows. */
const savingShared = ref(false);
async function saveSharedPlan() {
  const item = chosen.value;
  const token = sharing.value;
  if (!item || !token || savingShared.value) return;
  savingShared.value = true;
  const kept = await saveShared(token, item.name);
  savingShared.value = false;
  if (typeof kept === "string") {
    toastError(kept);
    return;
  }
  sharing.value = null;
  kind.value = kept.kind;
  filter.value = "imported";
  toast(savedText(kept.name));
}
/** Saved from this link before: it's under Imported. */
function openSavedShared() {
  const id = shared.plan?.saved;
  if (id && chosen.value) openImportedPlan(id, chosen.value.kind);
}

/** A shared plan you already started from its link: when, and your plan to open. */
const startedOn = computed(() => (sharing.value && shared.plan?.started ? startedLine(shared.plan.started.on, dayMonth) : ""));
function openStarted() {
  const id = shared.plan?.started?.planId;
  if (!id) return;
  if (!planById(id)) void loadPastPlans();
  openPlanView(id);
}

// ---------- Share a library page (docs/training.md → Sharing a plan): its link opens this page, fitted to them ----------
const menuAt = ref<Element | null>(null);
/** The page as text: the plan as it's fitted to you, with the page's link last. */
const pageText = computed<TextPlan | null>(() => {
  const item = chosen.value;
  if (!item || sharing.value) return null;
  return {
    name: item.name, kind: item.kind, goal: item.goal, weekdays: item.sample, minutes: item.fit.minutes,
    blockWeeks: BLOCK_WEEKS, lighterWeek: true, priorities: item.priorities, workouts: item.fit.workouts,
  };
});
function sendPage() {
  const item = chosen.value;
  if (item) void sendAndSay(libraryLink(item.id, location.origin), item.name);
}
function copyPage() {
  const item = chosen.value;
  if (item && pageText.value) void copyAndSay(pageText.value, nameOf, libraryLink(item.id, location.origin));
}

// ---------- A split built from your answers: a week of it ----------
const preview = ref<PlanPreview | null>(null);
const previewState = ref<"loading" | "ready" | "failed">("loading");

/** The plan a split makes: your days when they fit it, its goal, and Your training. */
const answers = computed<PlanAnswers | null>(() => {
  if (!built.value) return null;
  const goal = kindGoal(built.value, planDraft.goal);
  const weekdays = kindDays(built.value, planDraft.weekdays);
  const split = built.value.split === splitFor(weekdays.length, goal) ? null : built.value.split;
  return { ...withTraining(defaultAnswers(), training.value), goal, weekdays, split };
});

let seq = 0;
watch(answers, async (next) => {
  const at = ++seq;
  preview.value = null;
  if (!next) return;
  previewState.value = "loading";
  try {
    const made = await previewPlan(next);
    if (at !== seq) return;
    preview.value = made;
    previewState.value = "ready";
  } catch {
    if (at === seq) previewState.value = "failed";
  }
}, { deep: true });

/** With other plans: whether this one runs beside them or takes over from one (docs/training.md → Several plans). */
const builtNote = computed(() => (built.value ? kindNote(built.value.split, plan.plans, null) : ""));

function useBuilt() {
  if (!answers.value) return;
  planDraft.goal = answers.value.goal;
  planDraft.weekdays = [...answers.value.weekdays];
  openPlan(answers.value.split);
}
</script>

<template>
  <BottomSheet :open="open" :label="title" full :back="canBack ? back : null" @close="closeSheet">
    <template #header>
      <div class="row hdr">
        <button v-if="canBack" type="button" class="cbtn" :aria-label="chosenId || built ? 'Back to Plans' : 'Back to Add a plan'" @click="back"><Icon name="left" :size="18" /></button>
        <span class="col grow g2">
          <h2 class="t-head m0">{{ title }}</h2>
          <span v-if="chosen" class="t-capn c2">{{ kindName(chosen.kind) }} · {{ sharing ? "shared plan" : "written plan" }}</span>
        </span>
        <button v-if="chosen && !sharing" type="button" class="cbtn" aria-label="Share" data-library-share @click="menuAt = $event.currentTarget as Element"><Icon name="link" :size="18" /></button>
        <button type="button" class="cbtn" aria-label="Close" @click="closeSheet"><Icon name="x" :size="18" /></button>
      </div>
    </template>

    <!-- A shared plan's link, while it's on its way, or stopped, or out of reach. -->
    <div v-if="sharing && !chosen" class="col body" data-shared-state>
      <div class="well col g4" aria-live="polite">
        <span class="t-bodys">{{ shared.state === "stopped" ? "This link was stopped" : shared.state === "failed" ? "Couldn't open the plan" : "Getting the plan…" }}</span>
        <span class="t-capn c2">{{ shared.state === "stopped" ? "Whoever shared it stopped it, or the plan is gone. They can send you a new one." : shared.state === "failed" ? "Opening a shared plan needs a connection." : "\u00a0" }}</span>
      </div>
    </div>

    <!-- The list: written plans of a kind, then (from Explore) the splits built from your answers. -->
    <div v-else-if="!chosen && !built" class="col body" data-plans>
      <div class="col g8">
        <Segmented v-model="kind" label="Kind of plan" :options="KINDS" data-plans-kind />
        <Segmented v-model="filter" size="compact" class="full" label="Whose plans" :options="PLANS_FILTERS" data-plans-filter />
      </div>

      <section v-if="showImported" class="col g8" data-plans-imported>
        <div class="col g4">
          <h3 class="t-label c2 m0">Imported</h3>
          <p class="t-capn c3 m0">{{ IMPORTED_LINE }}</p>
        </div>
        <ul v-if="importedRows.length" class="list col">
          <li v-for="item in importedRows" :key="item.id">
            <button type="button" class="row krow" :data-plans-imported-plan="item.id" @click="openImportedPlan(item.id, item.kind)">
              <span class="col grow g2">
                <span class="row khead">
                  <span class="t-bodys">{{ item.name }}</span>
                  <span class="tag t-capn">{{ daysTag(item) }}</span>
                  <span v-if="item.inUse" class="tag t-capn use-tag" data-plans-in-use>In use</span>
                </span>
                <span class="t-capn c2">{{ importedFrom(item) }}</span>
                <span class="t-capn c3">{{ importedRowLine(item) }}</span>
              </span>
              <Icon name="right" :size="16" class="c3" />
            </button>
          </li>
        </ul>
        <div v-else-if="imported.state === 'loading'" class="well col g4" aria-live="polite">
          <span class="t-bodys">Getting your plans…</span>
          <span class="t-capn c2">&nbsp;</span>
        </div>
        <div v-else class="well col g8" data-plans-imported-empty>
          <span class="col g4">
            <span class="t-bodys">{{ empty.title }}</span>
            <span class="t-capn c2">{{ empty.line }}</span>
          </span>
          <button type="button" class="btn sm secondary t-label self" data-plans-import @click="openPlanImport(kind, 'plans')"><Icon name="download" :size="14" /> Import a plan</button>
        </div>
      </section>

      <div v-if="showOurs" class="col g4">
        <h3 class="t-label c2 m0">Written by us</h3>
        <p class="t-capn c3 m0">{{ OURS_LINE }}</p>
      </div>
      <ul v-if="showOurs && listed.length" class="list col">
        <li v-for="item in listed" :key="item.id">
          <button type="button" class="row krow" :data-library-plan="item.id" @click="openWritten(item)">
            <span class="col grow g2">
              <span class="row khead"><span class="t-bodys">{{ item.name }}</span><span class="tag t-capn">{{ item.days }} {{ item.days === 1 ? "day" : "days" }}</span></span>
              <span class="t-capn c2">{{ item.for }}</span>
              <span class="t-capn c3">{{ rowLine(item) }}</span>
            </span>
            <Icon name="right" :size="16" class="c3" />
          </button>
        </li>
      </ul>
      <div v-else-if="showOurs" class="well col g4" aria-live="polite">
        <span class="t-bodys">{{ library.state === "failed" ? "Couldn't show the plans" : "Getting the plans…" }}</span>
        <span class="t-capn c2">{{ library.state === "failed" ? "The library needs a connection the first time." : " " }}</span>
      </div>
      <template v-if="showOurs && builtRows.length">
        <div class="col g4">
          <h3 class="t-label c2 m0">Built from your answers</h3>
          <p class="t-capn c3 m0">Your days pick the split; Your training picks the exercises.</p>
        </div>
        <ul class="list col">
          <li v-for="item in builtRows" :key="item.split">
            <button type="button" class="row krow" :data-plan-kind="item.split" @click="built = item">
              <span class="col grow g2">
                <span class="row khead"><span class="t-bodys">{{ splitLabel(item.split) }}</span><span class="tag t-capn">{{ item.days }}</span></span>
                <span class="t-capn c2">{{ item.line }}</span>
                <span class="t-capn c3">{{ item.goals }}</span>
              </span>
              <Icon name="right" :size="16" class="c3" />
            </button>
          </li>
        </ul>
      </template>
    </div>

    <!-- One written plan, fitted to you: your days, then its workouts as you'd do them, and what changed. -->
    <div v-else-if="chosen && words" class="col body" :data-library-detail="chosen.id" :data-shared="sharing ?? undefined">
      <div class="col g4">
        <p class="t-bodys m0">{{ chosen.for }}</p>
        <p v-if="sharing" class="t-capn c2 m0" data-shared-note>{{ SHARED_NOTE }}</p>
        <p v-if="level" class="t-capn c2 m0" data-library-level>{{ level }}</p>
      </div>
      <dl class="gstats">
        <div><dt class="t-capn c2">Days</dt><dd class="t-bodys">{{ chosen.days }} a week</dd></div>
        <div><dt class="t-capn c2">Each</dt><dd class="t-bodys" data-library-each>{{ each }}</dd></div>
        <div v-if="third"><dt class="t-capn c2">{{ third.label }}</dt><dd class="t-bodys">{{ third.value }}</dd></div>
      </dl>
      <section class="col g4">
        <h3 class="t-label c2 m0">How it works</h3>
        <p class="t-capn c2 m0">{{ chosen.how }}</p>
      </section>

      <section class="col g8">
        <h3 class="t-label c2 m0">Days</h3>
        <div class="dpick" role="group" aria-label="Days" data-library-days>
          <button
            v-for="(day, index) in WEEKDAYS" :key="day" type="button" class="dbtn" :aria-pressed="picked.includes(index)"
            :aria-label="besideOn(index) ? `${day}, ${planName(besideOn(index)!)}'s day` : day" @click="toggleDay(index)"
          ><span class="t-label">{{ day[0] }}</span><TrainBadge v-if="besideOn(index)" class="taken" :kind="planBadgeKind(kindOfPlan(besideOn(index)!))" state="planned" /></button>
        </div>
        <span class="t-capn c3 note2" data-library-days-note>{{ daysNote }}</span>
      </section>

      <section v-if="weeks.length" class="col g8" data-library-weeks>
        <h3 class="t-label c2 m0">Week by week</h3>
        <ol class="list nws">
          <li v-for="row in weeks" :key="row.week" class="row wkrow" :data-library-week="row.week">
            <span class="t-label c3 wkn">Week {{ row.week }}</span>
            <span class="t-capn c2 grow wkwords">{{ row.words }}</span>
            <span v-if="row.minutes" class="t-capn c3 tnum wkend">~{{ row.minutes }}</span>
          </li>
        </ol>
      </section>
      <section v-else class="col g8">
        <h3 class="t-label c2 m0">Workouts, fitted to you</h3>
        <ol class="list nws">
          <li v-for="item in chosen.fit.workouts" :key="item.name" class="col nw" data-library-workout>
            <span class="row pwhead"><span class="t-bodys grow">{{ item.name }}</span><span class="t-label c2">{{ workoutLine(item, chosen.kind === "mobility") }}</span></span>
            <span v-if="item.exercises.length" class="t-capn c3 names">{{ namesLine(item) }}</span>
          </li>
        </ol>
      </section>

      <div class="well col g4" data-library-fit>
        <span class="t-bodys">{{ fitTitle(chosen) }}</span>
        <span v-if="chosen.fit.poor.length" class="t-capn c2">Most of {{ chosen.fit.poor.join(" and ") }} needs kit you don't have. Build it for me makes a {{ kindName(chosen.kind) }} plan from what you have.</span>
        <span v-for="line in words.lines" :key="line" class="t-capn c2">{{ line }}</span>
        <span v-if="words.dropped" class="t-capn c2">{{ words.dropped }}</span>
        <span v-if="long" class="t-capn c2" data-library-long>{{ long }}</span>
        <span v-if="!chosen.fit.changes.length" class="t-capn c2">{{ chosen.kind === "mobility" ? "It needs no kit, and its time is its own." : chosen.kind === "cardio" ? "Nothing in it loads what you go easy on." : "You have what it needs, and it fits your time." }}</span>
        <span class="t-capn c3">After it starts it's your plan: edit any workout, and it grows and gets reviewed as every plan does.{{ sharing ? " It doesn't change when theirs does." : "" }}</span>
      </div>

      <button type="button" class="row using" :aria-label="`Your training: ${youLine(training)}. Change`" data-plan-using @click="openTraining">
        <Icon name="user" :size="16" class="c2" />
        <span class="t-label c2 grow">{{ youLine(training) }}</span>
        <Icon name="edit" :size="14" class="c3" />
      </button>
    </div>

    <!-- A split built from your answers: a week of it, made from your days and Your training. -->
    <div v-else-if="built" class="col body" :data-plan-kind-week="built.split">
      <p class="t-label c2 m0">{{ built.line }}.</p>
      <div aria-live="polite">
        <PlanWeek v-if="preview && previewState === 'ready' && answers" :preview="preview" :weekdays="answers.weekdays" :minutes="answers.minutes" />
        <div v-else class="well col g4">
          <template v-if="previewState === 'failed'">
            <span class="t-bodys">Couldn't show the plan</span>
            <span class="t-capn c2">Seeing a plan needs a connection.</span>
          </template>
          <template v-else>
            <span class="t-bodys">Making a week of it…</span>
            <span class="t-capn c2">&nbsp;</span>
          </template>
        </div>
      </div>
      <button type="button" class="row using" :aria-label="`Your training: ${usingLine(training)}. Change`" data-plan-using @click="openTraining">
        <Icon name="user" :size="16" class="c2" />
        <span class="t-label c2 grow">{{ usingLine(training) }}</span>
        <Icon name="edit" :size="14" class="c3" />
      </button>
    </div>

    <template v-if="chosen" #footer>
      <div v-if="startedOn" class="col use">
        <p class="t-capn c2 m0" data-shared-started>{{ startedOn }}</p>
        <button type="button" class="btn primary block t-bodys" data-shared-open @click="openStarted">Open your plan</button>
      </div>
      <!-- A link's plan: kept under Imported for later, or used now. -->
      <div v-else-if="sharing" class="col use">
        <p class="t-capn c2 m0" data-library-note>{{ addKindNote(chosen.kind, plan.plans) }}</p>
        <div class="row g8 two">
          <button v-if="shared.plan?.saved" type="button" class="btn secondary t-bodys" data-shared-saved @click="openSavedShared">In Imported</button>
          <button v-else type="button" class="btn secondary t-bodys" :disabled="savingShared" data-shared-save @click="saveSharedPlan">Save for later</button>
          <button type="button" class="btn primary t-bodys" :disabled="plan.saving || !picked.length" data-library-use @click="useWritten">Use this plan</button>
        </div>
      </div>
      <div v-else class="col use">
        <p class="t-capn c2 m0" data-library-note>{{ addKindNote(chosen.kind, plan.plans) }}</p>
        <button type="button" class="btn primary block t-bodys" :disabled="plan.saving || !picked.length" data-library-use @click="useWritten">Use this plan</button>
      </div>
    </template>
    <template v-else-if="sharing && shared.state === 'stopped'" #footer>
      <button type="button" class="btn secondary block t-bodys" data-shared-explore @click="exploreInstead">Explore plans</button>
    </template>
    <template v-else-if="sharing && shared.state === 'failed'" #footer>
      <button type="button" class="btn secondary block t-bodys" data-shared-again @click="loadShared(sharing)">Try again</button>
    </template>
    <template v-else-if="built" #footer>
      <div class="col use">
        <p v-if="builtNote" class="t-capn c2 m0" data-plan-kind-note>{{ builtNote }}</p>
        <button type="button" class="btn primary block t-bodys" :disabled="previewState !== 'ready'" data-plan-kind-use @click="useBuilt">Use this plan</button>
      </div>
    </template>
  </BottomSheet>
  <ShareMenu v-if="chosen && !sharing" :anchor="menuAt" :name="chosen.name" library @close="menuAt = null" @send="sendPage" @text="copyPage" />
</template>

<style scoped>
.use { gap: var(--space-s); }
.m0 { margin: 0; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.g4 { gap: var(--space-xs); }
.g8 { gap: var(--space-s); }
.hdr { gap: var(--space-s); flex-wrap: nowrap; }
.body { gap: var(--space-l); padding-bottom: var(--space-m); }
.list { list-style: none; margin: 0; padding: 0; }
.list > li + li { border-top: 1px solid var(--color-border); }
.krow { width: 100%; min-height: 56px; gap: var(--space-m); padding: var(--space-s) 0; background: none; border: 0; color: inherit; text-align: left; flex-wrap: nowrap; }
.krow .grow { min-width: 0; }
.row.khead { gap: var(--space-xs) var(--space-s); flex-wrap: wrap; }
.note2 { min-height: calc(2 * 1.35em); }
.dbtn { position: relative; }
.dbtn > .taken { position: absolute; top: 0; right: 0; box-shadow: 0 0 0 2px var(--color-surface); pointer-events: none; }
.nws { display: flex; flex-direction: column; }
.nw { gap: var(--space-2xs); padding: var(--space-s) 0; min-width: 0; }
.row.pwhead { gap: 0 var(--space-s); flex-wrap: wrap; }
.pwhead > .grow { flex-shrink: 0; }
.names { overflow-wrap: anywhere; }
.wkrow { gap: var(--space-s); flex-wrap: nowrap; align-items: baseline; padding: var(--space-xs) 0; }
.wkn { width: 4.6em; flex: none; }
.wkend { width: 2.6em; flex: none; text-align: right; }
/* At the largest text: the week and its time (or ✓) on one line, what it is under them. */
html.dt-xl .wkrow { flex-wrap: wrap; }
html.dt-xl .wkn { width: auto; flex: 1 1 auto; }
html.dt-xl .wkend { order: 1; width: auto; }
html.dt-xl .wkwords { order: 2; flex-basis: 100%; }
/* Your training, in a line you can tap to change it; at XL the icons stay beside the words. */
.using { width: 100%; min-height: var(--control-hit); gap: var(--space-s); padding: 0; background: none; border: 0; color: inherit; text-align: left; flex-wrap: nowrap; }
.using .grow { min-width: 0; overflow-wrap: anywhere; }
.dt-xl .using, .dt-xl .krow { flex-wrap: nowrap; }
.self { align-self: flex-start; }
.use-tag { border-color: var(--color-action); color: var(--text-primary); }
/* Save for later / Use this plan: side by side, the main one by the right thumb; stacked at the largest text, the main one last. */
.two { flex-wrap: nowrap; }
.two > .btn { flex: 1 1 0; min-width: 0; }
.dt-xl .two { flex-direction: column; }
.dt-xl .two > .btn { flex: none; width: 100%; }
</style>
