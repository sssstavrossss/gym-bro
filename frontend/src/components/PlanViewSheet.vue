<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BottomSheet from "./BottomSheet.vue";
import Icon from "./Icon.vue";
import InfoTip from "./InfoTip.vue";
import Segmented from "./Segmented.vue";
import ShareMenu from "./ShareMenu.vue";
import SwitchRow from "./SwitchRow.vue";
import { acrossFoot, acrossRows, acrossWorkout, giveLine, mainLine, type AcrossNames } from "../lib/across";
import { dayMonth, todayInZone } from "../lib/dates";
import { kindOfPlan, mobilityLine, planLine, planName, planWeek, scratchKind, workoutLine, type PlanWorkout } from "../lib/plan";
import { growLine, stepWeeksOf, unmetLine, workoutGrowLine } from "../lib/growth";
import { lifeHistory } from "../lib/life";
import { listed } from "../lib/priorities";
import { LOAD_WORDS } from "../lib/sideBySide";
import { NUMBERS } from "../lib/trainingNumbers";
import { endLine, historyRows, historyStats, spanOf, type PlanHistory } from "../lib/planHistory";
import { isBike, ordinal, runWords, targetOf, weekRows, weeksNow } from "../lib/runWeeks";
import { exercises, loadExercises } from "../state/exercises";
import { life as lifeEvents, loadLife } from "../state/life";
import { logOf, logTag, planLog, planLogToast, PLAN_LOGS, sessionLine, type PlanLog } from "../lib/workoutLog";
import { deletePast, loadPlanHistory, mainPlanId, pastPlans, plan, PLAN_OFFLINE, planById, planOfKind, repeatWeek, setMainPlan, setPlanLog, useAgain } from "../state/plan";
import { acrossWith, againFirst, planNext } from "../state/sideBySide";
import { deviceTimeZone } from "../state/profile";
import { copyAndSay, reopenShare, sendAndSay, sharePlan, stopShare } from "../state/share";
import { pendingForPlans, workout } from "../state/workout";
import { LINK_STOPPED, shareLink, type TextPlan } from "../lib/share";
import { closeSheet, openBlockReview, openPastPlans, openPlan, openPlanScratch, openPlanView, openPlanWorkout, toast, toastError, ui } from "../ui";

// A plan's own sheet (docs/training.md, Plan history): its workouts, and its history as a record, newest first. The
// active plan's workouts open in the editor; a past plan's are read only, with Use again and Delete. A version opens
// as it was.
const open = computed(() => ui.sheet === "plan-view");
// An active plan (none named: the first), or a past one by its id.
const active = computed(() => planById(ui.planViewId) ?? (ui.planViewId ? null : plan.plans[0] ?? null));
const pastId = computed(() => (active.value ? null : ui.planViewId));
const past = computed(() => (pastId.value ? pastPlans.rows.find((row) => row.id === pastId.value) ?? null : null));
const planId = computed(() => pastId.value ?? active.value?.id ?? null);
// Use again ends only the active plan of the past one's kind (docs/training.md → Several plans).
const ending = computed(() => (past.value ? planOfKind(past.value.kind) : null));

const tab = ref<"workouts" | "history">("workouts");

// Plans side by side (docs/training.md → Plans side by side): with several plans, the main one gives way last on a
// clash, and each workout says what it is next to the others (set by hand in its editor). Not for Mobility.
const several = computed(() => !!active.value && !pastId.value && plan.plans.length > 1);
const isMain = computed(() => !!active.value && mainPlanId() === active.value.id);
const othersText = computed(() => listed(plan.plans.filter((item) => item.id !== active.value?.id).map(planName)));
/** Sets a week count across the plans (one of them gives way for them, lib/across.ts): the main plan's words say so. */
const forSets = computed(() => (plan.plans.some((item) => item.across) ? "On a clash, and for sets a week," : "On a clash,"));
const mainCaption = computed(() => {
  if (isMain.value) return `${forSets.value} ${othersText.value} gives way first.`;
  const main = planById(mainPlanId());
  return `${main ? planName(main) : "Another plan"} is. ${forSets.value} this one gives way first.`;
});
async function toggleMain() {
  const current = active.value;
  if (!current) return;
  // Off: the next plan takes over as main.
  const id = isMain.value ? plan.plans.find((item) => item.id !== current.id)?.id : current.id;
  if (!id) return;
  const error = await setMainPlan(id);
  if (error) return toastError(error);
  const main = planById(id);
  toast(`${main ? planName(main) : "It"} is your main plan. ${forSets.value} ${listed(plan.plans.filter((item) => item.id !== id).map(planName))} gives way first.`);
}
const loadOf = (item: PlanWorkout) => (several.value && kindOfPlan(active.value!) !== "mobility" ? active.value?.loads?.[item.id]?.load ?? null : null);
const versionNo = ref<number | null>(null);
const confirmingAgain = ref(false);
const confirmingDelete = ref(false);
const busy = ref(false);

const history = ref<PlanHistory | null>(null);
const historyState = ref<"loading" | "ready" | "failed">("loading");
let seq = 0;
async function load() {
  const id = planId.value;
  if (!id) return;
  const mine = ++seq;
  if (history.value?.id !== id) {
    history.value = null;
    historyState.value = "loading";
  }
  const found = await loadPlanHistory(id);
  if (mine !== seq) return;
  if (found) {
    history.value = found;
    historyState.value = "ready";
  } else if (!history.value) {
    historyState.value = "failed";
  }
}

// A different plan, or one just ended, starts on its workouts; coming back from Edit plan or the editor keeps the tab.
watch([planId, pastId], () => {
  tab.value = "workouts";
});
watch(open, (shown) => {
  if (!shown) return;
  versionNo.value = null;
  confirmingAgain.value = false;
  confirmingDelete.value = false;
  shareAt.value = null;
  void loadExercises();
  if (lifeEvents.state === "idle" || lifeEvents.state === "failed") void loadLife();
  void load();
}, { immediate: true });
// A change to the active plan is a new version: History follows it.
watch(() => active.value?.version, () => {
  if (open.value && !pastId.value) void load();
});

const nameOf = (id: string) => exercises.items.find((item) => item.id === id)?.name ?? id;
const names = (item: PlanWorkout) => item.exercises.map((exercise) => nameOf(exercise.exerciseId)).join(" · ");

// Sets counted across plans (docs/training.md → Plans side by side → Sets counted across plans): a plan that gives way
// shows each muscle's sets a week with the plans before it, and its workouts as they run beside them; the plan it gives
// way to, a line that opens it.
const across = computed(() => (active.value && several.value ? active.value.across ?? null : null));
const acrossNames = computed<AcrossNames & { main: string }>(() => {
  const main = planById(across.value?.with[0] ?? null);
  return {
    plan: active.value ? planName(active.value) : "This plan",
    others: active.value ? acrossWith(active.value) : "another plan",
    main: main ? planName(main) : "Another plan",
    stationsMain: !!main && kindOfPlan(main) === "hybrid",
  };
});
const acrossList = computed(() => (across.value?.muscles.length && active.value ? acrossRows(across.value, active.value.workouts, acrossNames.value, nameOf) : []));
const acrossFootLine = computed(() => (across.value && active.value ? acrossFoot(across.value, acrossNames.value, kindOfPlan(active.value) === "hybrid") : ""));
const giving = computed(() => {
  const current = active.value;
  if (!current || !several.value) return [];
  return plan.plans.flatMap((other) => {
    if (other.id === current.id || !other.across?.with.includes(current.id)) return [];
    const line = mainLine(other.across, { name: planName(other), weekdays: other.weekdays, workouts: other.workouts });
    return line ? [{ id: other.id, ...line }] : [];
  });
});
/** A workout as it runs beside the other plans: fewer sets, the left-out exercises gone; and the line that says so. */
const shownOf = (item: PlanWorkout) => (across.value && active.value ? acrossWorkout(item, across.value, active.value.minutes) : item);
const giveOf = (item: PlanWorkout) => (across.value ? giveLine(item, across.value, acrossNames.value.others, nameOf) : "");

/** What the active plan grows first, and its exercises' sets by week (docs/training.md → Plans that grow). */
const grows = computed(() => (active.value && !pastId.value ? growLine(active.value) : ""));
const unmet = computed(() => (active.value && !pastId.value ? unmetLine(active.value) : ""));
const growsOf = (item: PlanWorkout) => (active.value && !pastId.value ? workoutGrowLine(item, stepWeeksOf(active.value), nameOf) : "");

// Up next, as Train has it: where the plan is now.
const next = computed(() => {
  if (pastId.value || !active.value) return null;
  const waiting = workout.pending.flatMap((draft) => (draft.plan ? [draft.plan] : []));
  return planNext(active.value, waiting);
});

const version = computed(() => (versionNo.value != null ? history.value?.versions.find((item) => item.number === versionNo.value) ?? null : null));
const title = computed(() => {
  if (past.value) return planName(past.value);
  if (active.value) return planName(active.value);
  return history.value ? planName(history.value) : "Plan";
});
const sub = computed(() => {
  if (version.value) return `Version ${version.value.number} · from ${dayMonth(version.value.fromDate)}`;
  if (past.value) return `${spanOf(past.value.startDate, past.value.endedOn)} · ${endLine(past.value.endReason, past.value.replacedBy)}`;
  if (active.value) return `${planLine(active.value)} · since ${dayMonth(active.value.startDate)}`;
  return "";
});

/** The active plan's workouts as they are; a past plan's as its last version had them; a version's as it was. */
const workouts = computed<PlanWorkout[]>(() => {
  if (version.value) return version.value.content?.workouts ?? [];
  if (!pastId.value) return active.value?.workouts ?? [];
  return history.value?.versions.at(-1)?.content?.workouts ?? [];
});

const today = computed(() => todayInZone(deviceTimeZone()));
const stats = computed(() => (history.value ? historyStats(history.value, today.value) : []));
const rows = computed(() => {
  if (!history.value) return [];
  const now = next.value && active.value
    ? {
      block: next.value.block, week: next.value.week, blockWeeks: active.value.blockWeeks, next: next.value.workout.name,
      // A Cardio or Mobility plan has no blocks: the plan's own week, or the one it follows.
      ...(weeks.value
        ? { title: weeks.value.finished ? `All ${weeks.value.of} weeks done` : `Week ${weeks.value.week} of ${weeks.value.of} · ${ordinal(Math.min(weeks.value.done + 1, Math.max(1, weeks.value.per)))} of ${weeks.value.per}` }
        : scratchKind(active.value.kind) ? { title: `Week ${planWeek(active.value.startDate, today.value)}` } : {}),
    }
    : null;
  const life = lifeHistory(lifeEvents.events, history.value.startDate, history.value.endedOn ?? today.value, today.value);
  return historyRows(history.value, { now, nameOf, replacedBy: past.value?.replacedBy, life });
});
const versionRow = computed(() => (versionNo.value != null ? rows.value.find((row) => row.version === versionNo.value) ?? null : null));

const back = computed(() => {
  if (versionNo.value != null) return () => { versionNo.value = null; };
  if (pastId.value) return () => openPastPlans();
  return null;
});

/** Edit plan: a Cardio or Mobility plan's own setup, else New plan's questions. */
function editPlan() {
  const current = active.value;
  if (!current) return;
  if (scratchKind(current.kind)) openPlanScratch(current.kind, current.id, true);
  else openPlan(null, true, current.id);
}

// A written Cardio plan's weeks (docs/training.md → The plan library → Weeks): week by week, where it is, and Repeat.
const weeks = computed(() => (active.value && !pastId.value ? weeksNow(active.value, pendingForPlans.value) : null));
const weeksBike = computed(() => workouts.value.some((item) => item.weeks?.length && isBike(item.name)));
const weekList = computed(() => (weeks.value ? weekRows(workouts.value, weeksBike.value) : []));
const weeksNote = computed(() => {
  const now = weeks.value;
  if (!now) return "";
  const warm = workouts.value.find((item) => item.weeks?.length)?.weeks?.[0]?.warmUp ?? 0;
  const per = Math.max(1, now.per);
  return `A week moves on after ${per} ${per === 1 ? "session" : "sessions"} done. Skipped or missed ones wait, so a break never moves you ahead.${warm ? ` Each session starts with ${warm} minutes of brisk walking.` : ""} After week ${now.of}, it keeps going.`;
});
/** Repeat: this week once a session of it is done; before then, the week before (never once they're all done). */
const repeatOf = computed(() => {
  const now = weeks.value;
  if (!now || now.finished) return null;
  if (now.done > 0) return { week: now.week, label: "Repeat this week" };
  return now.week > 1 && !now.again ? { week: now.week - 1, label: `Repeat week ${now.week - 1}` } : null;
});
async function repeatFromSheet() {
  const current = active.value;
  const now = weeks.value;
  const pick = repeatOf.value;
  if (!current || !now || !pick) return;
  const error = await repeatWeek(current.id, pick.week);
  if (error) {
    toastError(error);
    return;
  }
  const target = targetOf(workouts.value.find((item) => item.weeks?.length) ?? {}, { week: pick.week });
  const words = pick.week === now.week
    ? `Week ${pick.week} starts again: ${now.done} done ${now.done === 1 ? "session stays" : "sessions stay"} in History`
    : `Week ${pick.week} again${target ? `: ${runWords(target, weeksBike.value)}` : ""}`;
  toast(words, {
    label: "Undo",
    run: async () => {
      const undoError = await repeatWeek(current.id, null);
      if (undoError) toastError(undoError);
    },
  });
}
/** "This week 6 × (3 min run, 1½ min walk)", for a workout that follows the weeks. */
const thisWeek = (item: PlanWorkout) => (weeks.value ? targetOf(item, weeks.value) : null);

/** The line beside a workout's name: its sets and time, or for just the session its usual time (this week's, with weeks). */
const lineOf = (item: PlanWorkout) => {
  const target = thisWeek(item);
  if (target) return target.km && !weeksBike.value ? `${target.km} km` : `~${target.minutes} min`;
  return active.value && logOf(active.value, item) === "session" ? sessionLine(item) : workoutLine(shownOf(item));
};

/** What the plan's workouts log (docs/training.md → Logging and links): a new version, with Undo. */
async function changeLog(log: PlanLog) {
  const current = active.value;
  if (!current || log === planLog(current)) return;
  const was = planLog(current);
  const name = planName(current);
  const error = await setPlanLog(current.id, log);
  if (error) {
    toastError(error);
    return;
  }
  const saved = planById(current.id);
  toast(`${planLogToast(name, log)}${saved?.version ? ` · v${saved.version}` : ""}`, {
    label: "Undo",
    run: async () => {
      const undoError = await setPlanLog(current.id, was);
      if (undoError) toastError(undoError);
    },
  });
}

// ---------- Share (docs/training.md → Sharing a plan): a running plan, or a past one as it ended ----------
const shareAt = ref<Element | null>(null);
const canShare = computed(() => !version.value && (!!past.value || (!!active.value && !pastId.value)));
const liveShare = computed(() => (pastId.value ? past.value?.share : active.value?.share) ?? null);
/** The plan as Copy as text writes it: the running plan, or a past one's last version. */
const textPlan = computed<TextPlan | null>(() => {
  const current = active.value;
  if (current && !pastId.value) {
    return {
      name: planName(current), kind: kindOfPlan(current), goal: current.goal, weekdays: current.weekdays, minutes: current.minutes,
      blockWeeks: current.blockWeeks, lighterWeek: current.lighterWeek ?? true, priorities: current.priorities, workouts: current.workouts,
    };
  }
  const content = history.value?.versions.at(-1)?.content;
  if (!past.value || !content) return null;
  return {
    name: planName(past.value), kind: past.value.kind, goal: content.goal, weekdays: content.weekdays, minutes: content.minutes,
    blockWeeks: content.blockWeeks, lighterWeek: content.lighterWeek, priorities: content.priorities, workouts: content.workouts,
  };
});
/** Send a link: the plan's one link, made the first time. */
async function sendPlanLink() {
  const id = planId.value;
  if (!id) return;
  const name = title.value;
  const live = liveShare.value;
  // A link already made goes at once, while the tap still lets the phone open its share sheet.
  if (live) {
    void sendAndSay(shareLink(live.token, location.origin), name);
    return;
  }
  const made = await sharePlan(id);
  if (typeof made === "string") toastError(made);
  else void sendAndSay(shareLink(made.token, location.origin), name);
}
function copyPlanText() {
  const live = liveShare.value;
  if (textPlan.value) void copyAndSay(textPlan.value, nameOf, live ? shareLink(live.token, location.origin) : null);
  else toastError("The plan isn't here yet: try again in a moment.");
}
/** Stop the link, with Undo: the same link opens again. */
async function stopPlanLink() {
  const id = planId.value;
  const live = liveShare.value;
  if (!id || !live) return;
  const error = await stopShare(id);
  if (error) {
    toastError(error);
    return;
  }
  toast(LINK_STOPPED, {
    label: "Undo",
    run: async () => {
      const undoError = await reopenShare(id, live.token);
      if (undoError) toastError(undoError);
    },
  });
}

async function again() {
  const id = pastId.value;
  if (!id || busy.value) return;
  if (ending.value && !confirmingAgain.value) {
    confirmingAgain.value = true;
    return;
  }
  busy.value = true;
  const name = title.value;
  // A Cardio or Mobility plan's workouts go back on the days they were put on, which its history has.
  const record = await loadPlanHistory(id);
  const error = record ? await useAgain(id, againFirst(record)) : PLAN_OFFLINE;
  busy.value = false;
  if (error) {
    toastError(error);
    return;
  }
  closeSheet();
  toast(`${name} starts again from week 1`);
}

async function remove() {
  const id = pastId.value;
  if (!id || busy.value) return;
  busy.value = true;
  const name = title.value;
  const error = await deletePast(id);
  busy.value = false;
  if (error) {
    toastError(error);
    return;
  }
  if (pastPlans.rows.length) openPastPlans();
  else closeSheet();
  toast(`${name} deleted · its workouts stay in History`);
}
</script>

<template>
  <BottomSheet :open="open" :label="title" full :back="back" @close="closeSheet">
    <template #header>
      <div class="row hdr">
        <button v-if="back" type="button" class="cbtn" :aria-label="versionNo != null ? 'Back to History' : 'Back to Past plans'" data-plan-view-back @click="back()"><Icon name="left" :size="18" /></button>
        <span class="col grow g2">
          <h2 class="t-head m0" data-plan-view-title>{{ title }}</h2>
          <span class="t-capn c2" data-plan-view-sub>{{ sub }}</span>
        </span>
        <button v-if="canShare" type="button" class="cbtn" aria-label="Share" data-plan-share @click="shareAt = $event.currentTarget as Element"><Icon name="link" :size="18" /></button>
        <button type="button" class="cbtn" aria-label="Close" @click="closeSheet"><Icon name="x" :size="18" /></button>
      </div>
    </template>

    <div class="col body" data-plan-view :data-plan-view-past="pastId ? '' : undefined">
      <!-- A version, as it was: its workouts, read only. -->
      <template v-if="version">
        <p v-if="versionRow" class="well t-capn m0 row vnote" data-plan-version-note>
          <Icon name="info" :size="14" class="c2" />
          <span class="grow">{{ [versionRow.title, versionRow.line, versionRow.used].filter(Boolean).join(". ") }}.</span>
        </p>
        <ol class="list" :aria-label="`Version ${version.number}`" data-plan-version>
          <li v-for="item in workouts" :key="item.id" class="row prow" :data-plan-workout="item.name">
            <span class="col grow g2">
              <span class="row nhead"><span class="t-bodys grow">{{ item.name }}</span><span class="t-label c2">{{ workoutLine(item) }}</span></span>
              <span class="t-capn c2 names">{{ names(item) }}</span>
              <span v-if="mobilityLine(item)" class="t-capn c2">{{ mobilityLine(item) }}</span>
            </span>
          </li>
        </ol>
      </template>

      <template v-else>
        <SwitchRow v-if="several" title="Main plan" :caption="mainCaption" :on="isMain" data-plan-main-switch @toggle="toggleMain" />
        <Segmented v-model="tab" size="compact" class="full" label="Show" :options="[{ value: 'workouts', label: 'Workouts' }, { value: 'history', label: 'History' }]" />

        <!-- Workouts: the active plan's open in the editor; a past plan's are read only. -->
        <template v-if="tab === 'workouts'">
          <section v-if="active && !pastId" class="col g8" data-plan-log>
            <h3 class="t-label c2 m0">What to log</h3>
            <Segmented :model-value="planLog(active)" label="What to log" :options="PLAN_LOGS" @update:model-value="changeLog" />
            <span class="t-capn c2">For every {{ planName(active) }} workout, unless the workout logs its own way.</span>
          </section>
          <section v-if="weeks && weekList.length" class="col g8" data-plan-weeks>
            <div class="row chead">
              <h3 class="t-label c2 m0 grow">Week by week</h3>
              <button v-if="repeatOf" type="button" class="btn sm secondary t-label" :disabled="plan.saving" data-plan-repeat-week @click="repeatFromSheet"><Icon name="refresh" :size="14" /> {{ repeatOf.label }}</button>
            </div>
            <ol class="list nws">
              <li v-for="row in weekList" :key="row.week" class="row wkrow" :class="{ now: row.week === weeks.week }" :aria-current="row.week === weeks.week ? 'step' : undefined" :data-plan-week="row.week">
                <span class="t-label wkn" :class="row.week === weeks.week ? 'c1' : 'c3'">Week {{ row.week }}</span>
                <span class="col grow g2 wkwords">
                  <span class="t-capn" :class="row.week < weeks.week ? 'c3' : 'c2'">{{ row.words }}</span>
                  <span v-if="row.week === weeks.week" class="t-capn c1" data-plan-week-now>Now · {{ weeks.done }} of {{ weeks.per }} done{{ weeks.again ? " · again" : "" }}</span>
                </span>
                <span class="wkend">
                  <Icon v-if="row.week < weeks.week" name="check" :size="14" class="c3" />
                  <span v-else-if="row.minutes" class="t-capn c3 tnum">~{{ row.minutes }}</span>
                </span>
              </li>
            </ol>
            <p class="t-capn c3 m0">{{ weeksNote }}</p>
          </section>
          <div v-if="grows" class="row well growrow" data-plan-grows>
            <Icon name="climb" :size="16" class="c2 gicon" />
            <span class="col grow g2">
              <span class="t-capn">{{ grows }}</span>
              <span v-if="unmet" class="t-capn c2" data-plan-unmet>{{ unmet }}</span>
            </span>
            <InfoTip label="How priorities grow a plan">
              A group or muscle you pick goes up toward the top of your range of sets a week, as your time allows, and its
              exercises move earlier, after the main lift. In each step week its exercises gain a set, up to 6. To make
              room, other muscles give up sets first, never below 6 a week, then the workout's rests go 15 seconds shorter
              (never under a minute), and it runs at most 10% over its time.
              An exercise brought in goes only on a day for the same half of the body. An area leans the plan toward
              it without steps. The lighter week halves everything. How was this block? sets the next block's steps:
              Too much holds them, Too easy adds one. Growth follows your diet: on a cut the steps hold, since a muscle
              grows much less in a deficit while the sets you do keep it; when gaining, there's a step more. Switch it
              off in Your training.
            </InfoTip>
          </div>
          <!-- Sets counted across plans: the plan that gives way, each muscle with the plans before it. -->
          <section v-if="acrossList.length" class="col g8" data-across>
            <div class="row chead">
              <h3 class="t-label c2 m0 grow">Sets a week, with {{ acrossNames.others }}</h3>
              <span class="t-capn c3 tnum">aim {{ across!.aim.low }}–{{ across!.aim.high }}</span>
              <InfoTip label="How sets are counted across plans">
                Each muscle's working sets a week are added up across your plans, as This week counts them: lifting and
                Hyrox stations count, a muscle that only helps counts half, and runs, the row and the SkiErg don't count.
                Over the top of your aim, the plan that isn't main gives sets up: accessories first, then the exercise with
                the most sets. A workout's first lift, a station and a priority's exercises never give way. An exercise
                goes down a set at a time, and from {{ NUMBERS.priorities.minSets }} sets it's left out, never 1. The plan
                keeps at least {{ NUMBERS.priorities.keepSets }} a week for each muscle it works. Nothing changes in the
                plan itself: the sets come back when the other plan ends, or when this one is made main.
              </InfoTip>
            </div>
            <ul class="list diffs">
              <li v-for="row in acrossList" :key="row.muscle" class="col g2" :data-across-muscle="row.muscle">
                <span class="row nhead"><span class="t-bodys grow">{{ row.label }}</span><span class="t-capn tnum" :class="row.still ? 'c1' : 'c2'">{{ row.total }} <span class="c3">· {{ row.here }} here + {{ row.there }} {{ acrossNames.others }}</span></span></span>
                <span v-if="row.changes" class="t-capn c2" data-across-changes>{{ row.changes }}</span>
                <span v-if="row.stillLine" class="t-capn c3" data-across-still>{{ row.stillLine }}</span>
                <span v-if="row.sideLine" class="t-capn c3">{{ row.sideLine }}</span>
              </li>
            </ul>
            <span class="t-capn c3" data-across-foot>{{ acrossFootLine }}</span>
          </section>
          <!-- The plan others give way to: a line for each, opening it. -->
          <button v-for="line in giving" :key="line.id" type="button" class="row well acrossline" :data-across-main="line.id" @click="openPlanView(line.id)">
            <Icon name="layers" :size="16" class="c2 gicon" />
            <span class="col grow g2">
              <span class="t-label">{{ line.title }}</span>
              <span class="t-capn c2">{{ line.sub }}</span>
            </span>
            <Icon name="right" :size="16" class="c3" />
          </button>
          <p v-if="pastId && !workouts.length" class="t-capn c2 m0">{{ historyState === "failed" ? "Couldn't load its workouts. Looking back needs a connection." : "Loading its workouts…" }}</p>
          <ol class="list" aria-label="Workouts" data-plan-workouts>
            <li v-for="item in workouts" :key="item.id" :data-plan-workout="item.name" :aria-current="next?.workout.id === item.id ? 'step' : undefined">
              <button v-if="!pastId" type="button" class="row prow" :aria-label="`Edit ${item.name}, ${lineOf(item)}${item.edited ? ', edited by you' : ''}`" @click="openPlanWorkout(item.id, true)">
                <span class="col grow g2">
                  <span class="row nhead"><span class="t-bodys grow">{{ item.name }}</span><span class="t-label c2">{{ lineOf(item) }}</span></span>
                  <span v-if="thisWeek(item)" class="t-capn c2" data-plan-this-week>This week {{ runWords(thisWeek(item)!, weeksBike) }}</span>
                  <span v-else class="t-capn c2 names">{{ names(shownOf(item)) }}</span>
                  <span v-if="giveOf(item)" class="t-capn c1" :data-across-workout="item.name">{{ giveOf(item) }}</span>
                  <span v-if="growsOf(item)" class="t-capn c1" data-plan-steps>{{ growsOf(item) }}</span>
                  <span v-if="mobilityLine(item)" class="t-capn c2" data-plan-mobility>{{ mobilityLine(item) }}</span>
                  <span class="t-capn" :class="item.log ? 'c1' : 'c3'">
                    <span data-plan-log-tag>{{ active ? logTag(active, item) : "" }}</span><template v-if="loadOf(item)"> · <span :class="loadOf(item) === 'legs' || loadOf(item) === 'key' ? 'c1' : 'c3'" data-plan-load>{{ LOAD_WORDS[loadOf(item)!] }}</span></template><template v-if="next?.workout.id === item.id"> · Next</template><template v-if="item.edited"> · <span data-plan-edited>Edited by you</span></template>
                  </span>
                </span>
                <Icon name="right" :size="16" class="c3" />
              </button>
              <span v-else class="row prow">
                <span class="col grow g2">
                  <span class="row nhead"><span class="t-bodys grow">{{ item.name }}</span><span class="t-label c2">{{ workoutLine(item) }}</span></span>
                  <span class="t-capn c2 names">{{ names(item) }}</span>
                  <span v-if="mobilityLine(item)" class="t-capn c2">{{ mobilityLine(item) }}</span>
                </span>
              </span>
            </li>
          </ol>
          <p v-if="weeks" class="t-capn c3 m0">Edit plan keeps the weeks. Giving a workout its own time there stops its weeks: it stays at that time.</p>
        </template>

        <!-- History: a few numbers, then the record, newest first. -->
        <template v-else>
          <template v-if="history">
            <div class="row stats" data-plan-stats>
              <span v-for="item in stats" :key="item.value" class="col g2"><span class="t-bodys">{{ item.value }}</span><span class="t-capn c2">{{ item.label }}</span></span>
            </div>
            <ol class="hist" :aria-label="`History of ${title}`" data-plan-history>
              <li v-for="(row, index) in rows" :key="row.key" class="hev" :class="{ now: row.now, last: index === rows.length - 1 }" :data-plan-history-row="row.key">
                <span class="hnode" aria-hidden="true"><Icon :name="row.icon" :size="14" :sw="2.4" /></span>
                <span class="col grow g2 htext">
                  <span class="row nhead"><span class="t-bodys grow">{{ row.title }}</span><span class="t-capn c3">{{ row.date }}</span></span>
                  <span v-if="row.line" class="t-capn c2">{{ row.line }}</span>
                  <span v-if="row.note" class="t-capn c3 enote" data-plan-history-note>"{{ row.note }}"</span>
                  <button v-if="row.review && planId" type="button" class="well blk revrow" :data-plan-review="row.review.block" @click="openBlockReview(planId, row.review.block, 'history')">
                    <span class="col grow g2"><span class="t-label">{{ row.review.title }}</span><span class="t-capn c2">{{ row.review.sub }}</span></span>
                    <Icon name="right" :size="16" class="c3" />
                  </button>
                  <span v-else-if="row.well" class="well t-capn blk"><Icon name="layers" :size="14" class="c2" /> {{ row.well }}</span>
                  <span v-if="row.version" class="row vrow">
                    <span class="tag t-capn">Version {{ row.version }}</span>
                    <span class="t-capn c3 grow">{{ row.used }}</span>
                    <button type="button" class="btn sm secondary t-label" :aria-label="`See version ${row.version}`" :data-plan-see="row.version" @click="versionNo = row.version">See it</button>
                  </span>
                </span>
              </li>
            </ol>
          </template>
          <div v-else-if="historyState === 'failed'" class="row note">
            <span class="t-label c2 grow">Couldn't load its history. Looking back needs a connection.</span>
            <button type="button" class="btn sm secondary t-label" @click="load">Try again</button>
          </div>
          <p v-else class="t-capn c2 m0">Loading its history…</p>
        </template>

        <!-- A past plan: Delete at the end, away from the thumb's main button. -->
        <div v-if="pastId" class="col g8 delwrap">
          <div v-if="confirmingDelete" class="card outline col confirm" role="alertdialog" aria-labelledby="pd-h" aria-describedby="pd-d" data-plan-delete-confirm>
            <h3 id="pd-h" class="t-head m0">Delete {{ title }}?</h3>
            <p id="pd-d" class="t-label c2 m0">Its history goes. Workouts you did from it stay in History.</p>
            <div class="row cbtns">
              <button type="button" class="btn sm secondary t-label" :disabled="busy" data-plan-delete-yes @click="remove">Delete</button>
              <button type="button" class="btn sm primary t-label" @click="confirmingDelete = false">Keep it</button>
            </div>
          </div>
          <button v-else type="button" class="btn sm secondary t-label endbtn" data-plan-delete @click="confirmingDelete = true"><Icon name="trash" :size="14" /> Delete plan</button>
        </div>
      </template>
    </div>

    <!-- What you do stays by the thumb: Edit plan, or Use again for a past one. A version has nothing to do. -->
    <template v-if="!version" #footer>
      <template v-if="pastId">
        <div v-if="confirmingAgain && ending" class="col g8 again" role="alertdialog" aria-labelledby="pa-d" data-plan-again-confirm>
          <span id="pa-d" class="t-label">This ends {{ planName(ending) }}. It moves to Past plans with its history.</span>
          <div class="row g8 abtns">
            <button type="button" class="btn secondary t-bodys" @click="confirmingAgain = false">Keep {{ planName(ending) }}</button>
            <button type="button" class="btn primary t-bodys" :disabled="busy" data-plan-again-yes @click="again">Use again</button>
          </div>
        </div>
        <button v-else type="button" class="btn primary block t-bodys" :disabled="busy || !past" data-plan-again @click="again"><Icon name="refresh" :size="16" /> Use again</button>
      </template>
      <button v-else type="button" class="btn secondary block t-bodys" data-plan-edit @click="editPlan">Edit plan</button>
    </template>
  </BottomSheet>
  <ShareMenu v-if="canShare" :anchor="shareAt" :name="title" :share="liveShare" @close="shareAt = null" @send="sendPlanLink" @text="copyPlanText" @stop="stopPlanLink" />
</template>

<style scoped>
.m0 { margin: 0; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.g8 { gap: var(--space-s); }
.hdr { gap: var(--space-s); flex-wrap: nowrap; }
.body { gap: var(--space-l); }
.list { list-style: none; margin: 0; padding: 0; }
.list > li + li { border-top: 1px solid var(--color-border); }
.prow { width: 100%; min-height: 56px; gap: var(--space-m); padding: var(--space-s) 0; flex-wrap: nowrap; background: none; border: 0; color: inherit; text-align: left; }
/* The name keeps its line; a long summary goes under it rather than squeezing it. */
.row.nhead { gap: 0 var(--space-s); flex-wrap: wrap; align-items: baseline; }
.nhead > .grow { flex-shrink: 0; }
.names { overflow-wrap: anywhere; }
.stats { justify-content: space-between; gap: var(--space-m); flex-wrap: nowrap; }
.vnote { gap: var(--space-s); align-items: flex-start; flex-wrap: nowrap; padding: var(--space-s) var(--space-m); }
/* What the plan grows first: a line and its i, like a note. The i's hit area reaches into the padding. */
.growrow { gap: var(--space-s); flex-wrap: nowrap; align-items: center; padding: var(--space-s) var(--space-m); }
.growrow :deep(.itip) { margin: calc((var(--control-hit) - 18px) / -2); margin-left: 0; }
.gicon { flex: none; }
/* Sets counted across plans: the muscles, and the main plan's line to the plan giving way. */
.diffs { display: flex; flex-direction: column; }
.diffs > li { padding-block: var(--space-s); }
.tnum { font-variant-numeric: tabular-nums; white-space: nowrap; }
.chead :deep(.itip) { margin: calc((var(--control-hit) - 18px) / -2); margin-left: 0; }
.acrossline { width: 100%; min-height: var(--control-hit); gap: var(--space-s); flex-wrap: nowrap; align-items: center; padding: var(--space-s) var(--space-m); border: 0; color: inherit; text-align: left; font: inherit; }
.c1 { color: var(--text-primary); }
/* History: the workout timeline's rail, newest first. The past in the accent; now as a ring on a dashed line. */
.hist { list-style: none; margin: 0; padding: 0; }
.hev { position: relative; display: flex; gap: var(--space-m); padding-bottom: var(--space-l); }
.hev::before { content: ""; position: absolute; left: 11px; top: 24px; bottom: 0; width: var(--line-rail); background: var(--color-action); }
.hev.last { padding-bottom: 0; }
.hev.last::before { display: none; }
.hnode { flex: none; width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; background: var(--color-action); color: var(--color-on-action); }
.hev.now .hnode { background: var(--color-surface); color: var(--color-action); box-shadow: inset 0 0 0 var(--line-rail) var(--color-action); }
.hev.now::before { background: repeating-linear-gradient(var(--color-action) 0 4px, transparent 4px 8px); }
.htext { padding-top: 2px; }
.blk { display: flex; gap: var(--space-xs); align-items: center; padding: var(--space-xs) var(--space-s); margin-top: var(--space-2xs); }
/* A block over with its review: the summary opens it. */
.revrow { width: 100%; min-height: var(--control-hit); border: 0; color: inherit; text-align: left; font: inherit; }
.vrow { gap: var(--space-s); align-items: center; margin-top: var(--space-2xs); flex-wrap: nowrap; }
.note { gap: var(--space-s); }
.confirm { gap: var(--space-s); padding: var(--space-m); }
.cbtns { gap: var(--space-s); justify-content: flex-end; }
.endbtn { align-self: flex-start; }
.again { width: 100%; }
.enote { font-style: italic; overflow-wrap: anywhere; }
.abtns { flex-wrap: nowrap; }
.abtns > .btn { flex: 1 1 0; min-width: 0; }
/* Week by week: the header keeps a button's height, so Repeat going doesn't move the list. */
.chead { gap: var(--space-s); flex-wrap: nowrap; align-items: center; min-height: var(--control-hit); }
.nws { display: flex; flex-direction: column; }
.wkrow { gap: var(--space-s); flex-wrap: nowrap; align-items: baseline; padding: var(--space-xs) 0; }
.wkn { width: 4.6em; flex: none; }
.wkend { width: 2.6em; flex: none; display: flex; justify-content: flex-end; }
/* At the largest text: the week and its time (or ✓) on one line, what it is under them. */
html.dt-xl .wkrow { flex-wrap: wrap; }
html.dt-xl .wkn { width: auto; flex: 1 1 auto; }
html.dt-xl .wkend { order: 1; width: auto; }
html.dt-xl .wkwords { order: 2; flex-basis: 100%; }
.wkrow.now { background: var(--color-surface-2); margin-inline: calc(-1 * var(--space-s)); padding-inline: var(--space-s); border-radius: var(--radius-m); }
.list > li.now, .list > li.now + li { border-top-color: transparent; }
</style>
