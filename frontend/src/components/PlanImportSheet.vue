<script setup lang="ts">
import { computed, markRaw, nextTick, ref, watch } from "vue";
import BottomSheet from "./BottomSheet.vue";
import ExerciseBrowser from "./ExerciseBrowser.vue";
import GrowBox from "./GrowBox.vue";
import Icon from "./Icon.vue";
import TrainBadge from "./TrainBadge.vue";
import { dayMonth, todayInZone } from "../lib/dates";
import { leftLine } from "../lib/describe";
import {
  asLibrary, checkRow, choiceNote, daysLead, deleteWords, draftName, endRace, exampleLine, fromWorkoutsRow, howLine, inUseLine, keptNote, leadLine, leadNote,
  leftOutLines, LINK_OPENED, matchingLine, missing, missingLine, NOT_FITTED, NOT_KEPT_AFTER, notKeptLines, otherLine, pastedLink, savedText, WEEKS_AFTER,
  weeksNotes, weeksOf, withExercise, workoutHead,
} from "../lib/imports";
import { dayNote, defaultDays, easyWords, fitLimit, fitTitle, fittedWords, kitWords, replacedName, startDay, startText, thirdStat, youLine, type LibraryChange } from "../lib/library";
import { checkWeeks, eachRange, longNote } from "../lib/runWeeks";
import { besidePlans, kindName, kindOfPlan, planBadgeKind, planName, WEEKDAYS, weekdayOf, type PlanKindId } from "../lib/plan";
import { NUMBERS } from "../lib/trainingNumbers";
import { connection } from "../state/connection";
import { describe, loadDescribe } from "../state/describe";
import { exercises, loadExercises } from "../state/exercises";
import {
  addFiles, canRead, changeDraft, check, clearCheck, deleteImported, importedById, importing, loadImported, openFound, openSaved, readPlan, refitCheck, removePdf,
  removePhoto, resetImporting, saveCheck, startImported, undoImported,
} from "../state/imports";
import { library, loadLibrary } from "../state/library";
import { loadPastPlans, plan, planById } from "../state/plan";
import { deviceTimeZone } from "../state/profile";
import { training, trainingSaves } from "../state/training";
import { closeSheet, openPlanAdd, openPlanImport, openPlans, openPlanView, openRaceOver, openSharedPlan, openTraining, toast, toastError, ui } from "../ui";

// Import a plan (docs/training.md → Importing a plan). One sheet: From your workouts at the top (the workouts you
// repeat, made a plan), and at the bottom, by the thumb, a box for the plan's words, photos or a PDF, which Claude reads.
// Either way the check page shows it as the library shows a plan, fitted to you; tap an exercise to pick its match or
// leave it out. Then Use it now, or Save for later: either way it's kept in Plans under Imported, and opens here again.
const open = computed(() => ui.sheet === "plan-import");
const view = ref<"sheet" | "check" | "pick">("sheet");
/** The exercise being matched: its workout and place in the plan's words. */
const pickAt = ref<{ w: number; e: number } | null>(null);
const picked = ref<number[]>([]);
const confirming = ref(false);
const using = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);
const sheetRef = ref<InstanceType<typeof BottomSheet> | null>(null);
const confirmEl = ref<HTMLElement | null>(null);

/** Each view opens at its top, but back from Pick a match the check page is where it was, at the row tapped. */
let checkTop = 0;
watch(view, async (next, before) => {
  const body = sheetRef.value?.body;
  if (!body) return;
  if (before === "check") checkTop = body.scrollTop;
  await nextTick();
  body.scrollTop = next === "check" && before === "pick" ? checkTop : 0;
});
/** Delete's question opens at the very end of the page: brought into sight, buttons and all. */
watch(confirming, async (on) => {
  if (!on) return;
  await nextTick();
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  confirmEl.value?.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
});

const kind = computed<PlanKindId>(() => check.draft?.kind ?? importing.kind);
const zone = () => deviceTimeZone();
/** A moment's local date: "2026-12-17". */
const localOn = (instant: string) => todayInZone(zone(), new Date(instant));

let beginSeq = 0;
/** The sheet as it was asked for: a fresh one, straight to From your workouts, or a kept plan. */
async function begin() {
  const at = ++beginSeq;
  confirming.value = false;
  pickAt.value = null;
  void loadExercises();
  void loadDescribe();
  if (ui.importStart === "saved") {
    let saved = importedById(ui.importSavedId);
    if (!saved) {
      clearCheck();
      view.value = "check";
      await loadImported();
      if (at !== beginSeq) return;
      saved = importedById(ui.importSavedId);
    }
    if (!saved) {
      toastError("That plan isn't under Imported any more.");
      openPlans(ui.importKind, plansFrom(), null, "imported");
      return;
    }
    openSaved(saved);
    startDays();
    view.value = "check";
    return;
  }
  const found = resetImporting(ui.importKind);
  if (ui.importStart !== "workouts") {
    view.value = "sheet";
    return;
  }
  clearCheck();
  view.value = "check";
  await found;
  if (at !== beginSeq || !open.value) return;
  if (openFound()) startDays();
  else view.value = "sheet";
}

watch(() => (open.value ? `${ui.importKind}|${ui.importStart}|${ui.importSavedId}` : ""), (key) => {
  if (key) void begin();
});
watch(trainingSaves, () => {
  if (open.value && view.value !== "sheet") void refitCheck();
});

/** Where Plans goes back to: Add a plan when that's where this started. */
const plansFrom = () => (ui.importFrom === "add" ? "add" : ui.importFrom === "plans" ? ui.plansFrom : "explore");

/** ‹: from a match to the page, from a page read or made to the sheet, from a kept one to Plans; from the sheet to where it opened. */
function back() {
  if (view.value === "pick") {
    view.value = "check";
    pickAt.value = null;
  } else if (view.value === "check" && ui.importStart !== "saved") view.value = "sheet";
  else if (view.value === "check" || ui.importFrom === "plans") openPlans(kind.value, plansFrom(), null, "imported");
  else if (ui.importFrom === "add") openPlanAdd();
}
const canBack = computed(() => view.value !== "sheet" || ui.importFrom !== "train");
const backLabel = computed(() => {
  if (view.value === "pick") return "Back to the plan";
  if (view.value === "check" && ui.importStart !== "saved") return "Back to Import a plan";
  if (view.value === "check" || ui.importFrom === "plans") return "Back to Plans";
  return "Back to Add a plan";
});

// ---------- The sheet: From your workouts, and the box ----------
const foundRow = computed(() => (importing.found && importing.foundKind === importing.kind ? fromWorkoutsRow(importing.found, importing.kind) : null));
const foundThin = computed(() => !importing.found?.enough || !importing.found.draft);
function openFromWorkouts() {
  if (!openFound()) return;
  startDays();
  view.value = "check";
}

const readable = computed(() => canRead() && !connection.offline && !(describe.limit > 0 && describe.left <= 0));
const left = computed(() => leftLine({ limit: describe.limit, left: describe.left, nextAt: describe.nextAt }, zone()));

async function onFiles(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = "";
  const wrong = await addFiles(files);
  if (wrong) toastError(wrong);
}

/** Read the plan; a Gym Bro link pasted alone opens its plan instead. */
async function read() {
  const link = pastedLink(importing.text, location.host);
  if (link?.kind === "share") {
    openSharedPlan(link.token);
    toast(LINK_OPENED);
    return;
  }
  if (link?.kind === "library") {
    await loadLibrary();
    const item = library.plans.find((each) => each.id === link.id);
    if (item) {
      openPlans(item.kind, "explore", item.id);
      toast(LINK_OPENED);
      return;
    }
  }
  if (await readPlan()) {
    startDays();
    view.value = "check";
  }
}

// Cmd/Ctrl+Enter reads; Enter alone is a new line (a plan is pasted a line a day).
function onKey(event: KeyboardEvent) {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && readable.value) {
    event.preventDefault();
    void read();
  }
}

// ---------- The check page ----------
const saved = computed(() => importedById(check.savedId));
const lib = computed(() => (check.draft && check.fit ? asLibrary(check.draft, check.fit) : null));
const title = computed(() => {
  if (view.value === "pick") return "Pick a match";
  if (view.value === "check" && check.draft) return draftName(check.draft.name, check.source);
  return "Import a plan";
});
const subline = computed(() => {
  if (view.value === "pick") return pickItem.value ? matchingLine(pickItem.value) : "";
  if (view.value === "sheet") return `A ${kindName(importing.kind)} plan`;
  if (!check.draft) return kindName(kind.value);
  const made = saved.value ? dayMonth(localOn(saved.value.createdAt)) : "";
  const how = saved.value
    ? check.source === "workouts" ? `made ${made}` : check.source === "link" ? `saved ${made} from a link` : `imported ${made}`
    : check.origin === "workouts" ? "from your workouts" : "imported";
  return `${kindName(kind.value)} · ${how}`;
});

const lead = computed(() => {
  if (!check.draft) return "";
  const made = saved.value ? { on: localOn(saved.value.createdAt), dayMonth } : null;
  return leadLine(check.draft, check.origin, check.source, check.photos, made, check.origin === "workouts" ? importing.found ?? undefined : undefined);
});
const missingCount = computed(() => (check.draft ? missing(check.draft) : 0));

const name = computed({
  get: () => check.draft?.name ?? "",
  set: (value: string) => {
    if (!check.draft) return;
    const next = { ...check.draft, name: value };
    if (check.savedId && value.trim()) changeDraft(next, 800);
    else check.draft = markRaw(next);
  },
});

/** The days it opens on: the plan's own, or the days it fits around your other plans. */
function startDays() {
  if (!check.draft || !check.fit) return;
  picked.value = check.draft.weekdays.length ? [...check.draft.weekdays].sort((a, b) => a - b) : defaultDays(asLibrary(check.draft, check.fit), plan.plans);
}
function toggleDay(day: number) {
  if (picked.value.includes(day)) {
    if (picked.value.length > 1) picked.value = picked.value.filter((item) => item !== day);
  } else picked.value = [...picked.value, day].sort((a, b) => a - b);
  if (check.savedId && check.draft) changeDraft({ ...check.draft, weekdays: [...picked.value] }, 600);
}
const beside = computed(() => besidePlans(kind.value, plan.plans, null));
const besideOn = (day: number) => beside.value.find((item) => item.weekdays.includes(day)) ?? null;
const daysNote = computed(() => (lib.value && check.draft && check.fit ? dayNote(lib.value, picked.value, beside.value, false, daysLead(check.draft, check.source, check.fit, check.origin)) : ""));
const how = computed(() => (check.draft && check.fit ? howLine(check.draft, check.fit, check.origin, check.source, training.value.minutes) : ""));
const third = computed(() => (lib.value ? thirdStat(lib.value) : null));

const nameOf = (id: string) => exercises.items.find((item) => item.id === id)?.name ?? id;
const why = (change: LibraryChange) => (change.why === "easy" ? easyWords(change.joint) : kitWords(change.need));
/** The plan's workouts as the page lists them: each exercise as written, and what fitting made of it. */
const workouts = computed(() => {
  if (!check.draft || !check.fit) return [];
  const fit = check.fit.fit;
  return check.draft.workouts.map((workout, w) => ({
    w,
    name: workout.name,
    head: workoutHead(workout, fit.workouts.find((item) => item.name === workout.name), kind.value),
    rows: workout.exercises.map((item, e) => ({ e, ...checkRow(item, workout.name, fit, nameOf, why) })),
  }));
});

const fromWorkouts = computed(() => check.source === "workouts");
const words = computed(() => (lib.value ? fittedWords(lib.value, fitLimit(lib.value, training.value), nameOf) : null));
const fitNone = computed(() => {
  if (kind.value === "mobility") return "It needs no kit, and its time is its own.";
  if (kind.value === "cardio") return "Nothing in it loads what you go easy on.";
  return saved.value?.cutToTime ? "You have what it needs, and it fits your time." : "You have what it needs.";
});
const notKept = computed(() => notKeptLines(check.draft?.notKept));

// ---------- Week by week: an imported Cardio plan that keeps its weeks (docs/training.md → Weeks from an import) ----------
/** Weeks shown before All N weeks. */
const WEEKS_FIRST = 4;
const withWeeks = computed(() => !!check.draft && weeksOf(check.draft) > 0);
const onBike = computed(() => !!check.fit?.fit.changes.some((change) => change.why === "bike"));
const weekList = computed(() => (withWeeks.value && check.fit ? checkWeeks(check.fit.fit.workouts, onBike.value) : []));
const allWeeks = ref(false);
const openWeek = ref<number | null>(null);
watch(() => check.draft?.weeks, () => {
  allWeeks.value = false;
  openWeek.value = null;
});
const shownWeeks = computed(() => (allWeeks.value ? weekList.value : weekList.value.slice(0, WEEKS_FIRST)));
const weekNames = computed(() => (check.fit && check.fit.fit.workouts.length > 1 ? check.fit.fit.workouts.map((item) => item.name).join(" · ") : ""));
const toggleWeek = (week: number) => { openWeek.value = openWeek.value === week ? null : week; };
const each = computed(() => (withWeeks.value && check.fit ? eachRange(check.fit.fit.workouts) : `~${check.fit?.minutes ?? 0} min`));
const planSays = computed(() => (check.draft && check.fit ? weeksNotes(check.draft, check.fit.fit.workouts) : []));
const long = computed(() => (withWeeks.value && check.fit ? longNote(check.fit.fit.workouts, training.value.minutes) : ""));
/** With weeks, the workouts list is there only for an exercise to pick or put back. */
const showWorkouts = computed(() => !withWeeks.value || workouts.value.some((item) => item.rows.some((row) => row.state !== "kept")));
const leftOut = computed(() => (check.origin === "workouts" && importing.found ? leftOutLines(importing.found.leftOut, nameOf, dayMonth) : []));
const other = computed(() => (check.origin === "workouts" ? importing.found?.leftOut.other ?? null : null));
const otherWords = computed(() => otherLine(other.value));
function openOther() {
  const to = other.value?.kind;
  if (to) openPlanImport(to, ui.importFrom, "workouts");
}

// ---------- Pick a match ----------
const pickItem = computed(() => (pickAt.value && check.draft ? check.draft.workouts[pickAt.value.w]?.exercises[pickAt.value.e] ?? null : null));
function openPick(w: number, e: number) {
  pickAt.value = { w, e };
  view.value = "pick";
}
function changeAt(change: { exerciseId: string } | { out: true }) {
  const at = pickAt.value;
  if (!at || !check.draft) return;
  changeDraft(withExercise(check.draft, at.w, at.e, change));
  pickAt.value = null;
  view.value = "check";
}

// ---------- Use it now, Save for later, Delete ----------
const footNote = computed(() => (check.savedId ? keptNote(kind.value, plan.plans) : choiceNote(kind.value, plan.plans)));
const inUse = computed(() => (saved.value?.inUse ? inUseLine(kind.value, saved.value.inUse.since, dayMonth) : ""));
const busy = computed(() => using.value || check.saving || plan.saving);

/** A plan that ends with a race: Add the race to Life happens, on its week's day as the days picked fall from today. */
const race = computed(() => (withWeeks.value && check.fit && !inUse.value ? endRace(check.fit.fit.workouts, picked.value, todayInZone(zone())) : null));
function addRace() {
  if (race.value) openRaceOver(race.value.day, race.value.type);
}

async function saveForLater() {
  if (busy.value || !picked.value.length) return;
  const kept = await saveCheck(picked.value);
  if (typeof kept === "string") {
    toastError(kept);
    return;
  }
  openPlans(kept.kind, plansFrom(), null, "imported");
  toast(savedText(kept.name));
}

/** Use it now (Use this plan on a kept one): kept under Imported first, then started, with Undo. */
async function useIt() {
  if (busy.value || !check.draft || !picked.value.length) return;
  using.value = true;
  try {
    const days = [...picked.value];
    const replaced = replacedName(kind.value, plan.plans);
    const kept = await saveCheck(days);
    if (typeof kept === "string") {
      toastError(kept);
      return;
    }
    const started = await startImported(kept.id, days);
    if (typeof started === "string") {
      toastError(started);
      return;
    }
    closeSheet();
    const today = weekdayOf(todayInZone(zone()));
    toast(startText(kept.name, startDay(days, today), replaced), {
      label: "Undo",
      run: async () => {
        const error = await undoImported(started.id);
        if (error) toastError(error);
      },
    });
  } finally {
    using.value = false;
  }
}

function openInUse() {
  const id = saved.value?.inUse?.planId;
  if (!id) return;
  if (!planById(id)) void loadPastPlans();
  openPlanView(id);
}

const deleting = computed(() => (check.draft ? deleteWords(draftName(check.draft.name, check.source)) : null));
async function remove() {
  const id = check.savedId;
  const gone = check.draft ? draftName(check.draft.name, check.source) : "";
  if (!id) return;
  const error = await deleteImported(id);
  if (error) {
    toastError(error);
    return;
  }
  confirming.value = false;
  openPlans(kind.value, plansFrom(), null, "imported");
  toast(`${gone} deleted`);
}
</script>

<template>
  <BottomSheet ref="sheetRef" :open="open" :label="title" full :back="canBack ? back : null" @close="closeSheet">
    <template #header>
      <div class="row hdr">
        <button v-if="canBack" type="button" class="cbtn" :aria-label="backLabel" @click="back"><Icon name="left" :size="18" /></button>
        <span class="col grow g2">
          <h2 class="t-head m0">{{ title }}</h2>
          <span class="t-capn c2" data-plan-import-sub>{{ subline }}</span>
        </span>
        <button v-if="view !== 'pick'" type="button" class="cbtn" aria-label="Close" @click="closeSheet"><Icon name="x" :size="18" /></button>
      </div>
    </template>

    <!-- The sheet: From your workouts at the top; what to bring in at the bottom, over the box. -->
    <div v-if="view === 'sheet'" class="col body ibody" data-plan-import>
      <section class="col g8">
        <h3 class="t-label c2 m0">From your workouts</h3>
        <button
          type="button" class="row prow well frow" :disabled="!foundRow || foundThin" :aria-busy="!foundRow && importing.foundState !== 'failed'"
          data-plan-import-found @click="openFromWorkouts"
        >
          <span class="tdisc" :class="{ rest: !foundRow || foundThin }" aria-hidden="true"><Icon name="clock" :size="18" /></span>
          <span class="col grow g2">
            <template v-if="foundRow">
              <span class="t-bodys">{{ foundRow.title }}</span>
              <span class="t-capn c2 note2">{{ foundRow.line }}</span>
            </template>
            <template v-else-if="importing.foundState === 'failed'">
              <span class="t-bodys">Couldn't look at your workouts</span>
              <span class="t-capn c2 note2">That needs a connection. Bringing one in works the same way.</span>
            </template>
            <template v-else>
              <span class="t-bodys">Looking at your workouts…</span>
              <span class="t-capn c2 note2">&nbsp;</span>
            </template>
          </span>
          <Icon v-if="foundRow && !foundThin" name="right" :size="16" class="c3" />
        </button>
      </section>

      <section class="col g8 bring">
        <h3 class="t-label c2 m0">Or bring one in</h3>
        <p class="t-capn c3 m0">Paste a plan from a coach, a site or a chat, or add photos or a PDF of it. Claude reads the workouts, and you check them before anything starts. What you send isn't kept.</p>
        <p v-if="connection.offline" class="well t-label c2 m0" role="status">Reading a plan needs a connection. From your workouts does too.</p>
        <p v-if="importing.error" class="err t-label m0" role="alert" data-plan-import-error>{{ importing.error }}</p>
        <p class="t-label c2 m0">{{ exampleLine(importing.kind) }}</p>
        <p class="sr-only" role="status">{{ importing.reading ? "Reading the plan…" : "" }}</p>
      </section>
    </div>

    <!-- Pick a match: the library, or leave it out. -->
    <div v-else-if="view === 'pick'" class="col body" data-plan-import-pick>
      <button v-if="pickItem && !pickItem.out" type="button" class="btn sm secondary t-label self" data-plan-import-leave-out @click="changeAt({ out: true })">Leave it out</button>
      <ExerciseBrowser title="Exercises" title-id="plan-import-match-title" action="match" bare @pick="changeAt({ exerciseId: $event })" />
    </div>

    <!-- On its way: a kept plan, or one made from your workouts. -->
    <div v-else-if="!check.draft || !check.fit || !lib" class="col body">
      <div class="well col g4" aria-live="polite">
        <span class="t-bodys">{{ ui.importStart === "saved" ? "Getting the plan…" : "Making it from your workouts…" }}</span>
        <span class="t-capn c2">&nbsp;</span>
      </div>
    </div>

    <!-- The check page: the library's page, with each exercise as the plan wrote it. -->
    <div v-else class="col body" data-plan-import-check :data-plan-import-saved="check.savedId ?? undefined">
      <div class="col g4">
        <p class="t-bodys m0" data-plan-import-lead>{{ lead }}</p>
        <p class="t-capn c2 m0" data-plan-import-lead-note>{{ leadNote(check.origin, check.source, check.draft) }}</p>
        <p v-if="!fromWorkouts" class="t-capn m0" data-plan-import-missing>{{ missingLine(missingCount) }}</p>
      </div>
      <label class="col g8">
        <span class="t-label c2">Name</span>
        <input v-model="name" class="field t-body" data-no-autofocus autocomplete="off" maxlength="30" :placeholder="draftName('', check.source)" data-plan-import-name />
      </label>
      <dl class="gstats">
        <div><dt class="t-capn c2">Days</dt><dd class="t-bodys">{{ lib.days }} a week</dd></div>
        <div><dt class="t-capn c2">Each</dt><dd class="t-bodys" data-plan-import-each>{{ each }}</dd></div>
        <div v-if="third"><dt class="t-capn c2">{{ third.label }}</dt><dd class="t-bodys">{{ third.value }}</dd></div>
      </dl>
      <section v-if="!withWeeks" class="col g4">
        <h3 class="t-label c2 m0">How it works</h3>
        <p class="t-capn c2 m0">{{ how }}</p>
      </section>

      <section class="col g8">
        <h3 class="t-label c2 m0">Days</h3>
        <div class="dpick" role="group" aria-label="Days" data-plan-import-days>
          <button
            v-for="(day, index) in WEEKDAYS" :key="day" type="button" class="dbtn" :aria-pressed="picked.includes(index)"
            :aria-label="besideOn(index) ? `${day}, ${planName(besideOn(index)!)}'s day` : day" @click="toggleDay(index)"
          ><span class="t-label">{{ day[0] }}</span><TrainBadge v-if="besideOn(index)" class="taken" :kind="planBadgeKind(kindOfPlan(besideOn(index)!))" state="planned" /></button>
        </div>
        <span class="t-capn c3 note2" data-plan-import-days-note>{{ daysNote }}</span>
      </section>

      <section v-if="withWeeks" class="col g8" data-plan-import-weeks>
        <div class="row whead">
          <h3 class="t-label c2 m0 grow">Week by week</h3>
          <span v-if="weekNames" class="t-capn c3">{{ weekNames }}</span>
        </div>
        <ol class="list">
          <li v-for="row in shownWeeks" :key="row.week" class="col">
            <button type="button" class="row wkrow" :aria-expanded="openWeek === row.week" :data-plan-import-week="row.week" @click="toggleWeek(row.week)">
              <span class="t-label c3 wkn">Week {{ row.week }}</span>
              <span class="t-capn c2 grow wkwords">{{ row.words }}</span>
              <span class="t-capn c3 tnum wkend">{{ row.time }}</span>
              <Icon name="down" :size="14" class="c3 chev" :class="{ flip: openWeek === row.week }" />
            </button>
            <ul v-if="openWeek === row.week" class="list sess" data-plan-import-sessions>
              <li v-for="session in row.sessions" :key="session.name" class="row srow2" data-plan-import-session>
                <span class="t-capn c2 sname">{{ session.name }}</span>
                <span class="col grow g2 swords">
                  <span class="t-capn">{{ session.words }}</span>
                  <span v-if="session.note" class="t-capn c3">{{ session.note }}</span>
                </span>
                <span class="t-capn c3 tnum wkend">~{{ session.minutes }}</span>
              </li>
            </ul>
          </li>
        </ol>
        <button v-if="weekList.length > WEEKS_FIRST" type="button" class="btn sm secondary t-label self" data-plan-import-weeks-all @click="allWeeks = !allWeeks">
          {{ allWeeks ? `First ${WEEKS_FIRST} weeks` : `All ${weekList.length} weeks` }}
        </button>
      </section>

      <button v-if="race" type="button" class="row well racerow" data-plan-import-race @click="addRace">
        <Icon name="flag" :size="16" class="c2" />
        <span class="col grow g2">
          <span class="t-label">{{ race.title }}</span>
          <span class="t-capn c2">{{ race.line }}</span>
        </span>
        <Icon name="right" :size="14" class="c3" />
      </button>

      <section v-if="showWorkouts" class="col g8">
        <h3 class="t-label c2 m0">{{ fromWorkouts ? "Workouts" : "Workouts, fitted to you" }}</h3>
        <div v-for="workout in workouts" :key="workout.w" class="col wk" data-plan-import-workout>
          <span class="row pwhead"><span class="t-bodys grow">{{ workout.name }}</span><span class="t-label c2">{{ workout.head }}</span></span>
          <ul v-if="workout.rows.length" class="list">
            <li v-for="row in workout.rows" :key="row.e">
              <button type="button" class="row erow" :class="row.state" :data-plan-import-row="row.state" @click="openPick(workout.w, row.e)">
                <span class="col grow g2">
                  <span class="t-body ename">{{ row.name }}</span>
                  <span class="t-capn" :class="row.state === 'missing' ? '' : row.state === 'kept' || row.state === 'swapped' ? 'c2' : 'c3'">{{ row.line }}<template v-if="row.written && row.state !== 'missing'"> · <span class="c3">“{{ row.written }}”</span></template></span>
                </span>
                <span v-if="row.state === 'missing'" class="btn sm secondary t-label pickbtn" aria-hidden="true"><Icon name="swap" :size="14" /> Pick</span>
                <Icon v-else name="swap" :size="14" class="c3" />
              </button>
            </li>
          </ul>
        </div>
      </section>

      <div v-if="planSays.length" class="well col g4" data-plan-import-plan-says>
        <span class="t-bodys">As the plan says</span>
        <span v-for="line in planSays" :key="line" class="t-capn c2">{{ line }}</span>
      </div>
      <div v-if="fromWorkouts" class="well col g4" data-plan-import-left-out>
        <span class="t-bodys">{{ leftOut.length || otherWords ? "Left out" : "As you do it" }}</span>
        <span v-for="line in leftOut" :key="line" class="t-capn c2">{{ line }}</span>
        <button v-if="otherWords" type="button" class="row linkrow" data-plan-import-other @click="openOther">
          <span class="t-capn c2 grow">{{ otherWords }}</span>
          <Icon name="right" :size="14" class="c3" />
        </button>
        <span class="t-capn c3">{{ NOT_FITTED }}</span>
      </div>
      <div v-else-if="words" class="well col g4" data-plan-import-fit>
        <span class="t-bodys">{{ fitTitle(lib) }}</span>
        <span v-if="check.fit.fit.poor.length" class="t-capn c2">Most of {{ check.fit.fit.poor.join(" and ") }} needs kit you don't have. Build it for me makes a {{ kindName(kind) }} plan from what you have.</span>
        <span v-for="line in words.lines" :key="line" class="t-capn c2">{{ line }}</span>
        <span v-if="words.dropped" class="t-capn c2">{{ words.dropped }}</span>
        <span v-if="long" class="t-capn c2" data-plan-import-long>{{ long }}</span>
        <span v-if="!check.fit.fit.changes.length" class="t-capn c2">{{ fitNone }}</span>
      </div>
      <div v-if="!fromWorkouts" class="well col g4" data-plan-import-not-kept>
        <span class="t-bodys">{{ notKept.length ? "Not kept" : "After it starts" }}</span>
        <span v-for="line in notKept" :key="line" class="t-capn c2">{{ line }}</span>
        <span class="t-capn c3">{{ withWeeks ? WEEKS_AFTER : NOT_KEPT_AFTER }}</span>
      </div>

      <button v-if="!fromWorkouts" type="button" class="row using" :aria-label="`Your training: ${youLine(training)}. Change`" @click="openTraining">
        <Icon name="user" :size="16" class="c2" />
        <span class="t-label c2 grow">{{ youLine(training) }}</span>
        <Icon name="edit" :size="14" class="c3" />
      </button>

      <!-- A kept one: Delete at the end, away from the thumb's main button. -->
      <template v-if="check.savedId && deleting">
        <div v-if="confirming" ref="confirmEl" class="card outline col confirm" role="alertdialog" aria-labelledby="pi-del-h" aria-describedby="pi-del-d">
          <h3 id="pi-del-h" class="t-head m0">{{ deleting.title }}</h3>
          <p id="pi-del-d" class="t-label c2 m0">{{ deleting.line }}</p>
          <div class="row g8">
            <button type="button" class="btn sm secondary t-label" data-plan-import-delete-yes @click="remove">Delete</button>
            <button type="button" class="btn sm primary t-label" @click="confirming = false">Keep it</button>
          </div>
        </div>
        <button v-else type="button" class="btn sm secondary t-label self" data-plan-import-delete @click="confirming = true"><Icon name="trash" :size="14" /> Delete plan</button>
      </template>
    </div>

    <template v-if="view === 'sheet'" #footer>
      <div class="col tray">
        <GrowBox
          v-model="importing.text" placeholder="Paste the plan here" label="The plan" :maxlength="NUMBERS.imports.maxText * 2" :disabled="importing.reading"
          data-plan-import-text @keydown="onKey"
        >
          <template v-if="importing.photos.length || importing.pdf" #above>
            <div class="docs row">
              <div v-if="importing.pdf" class="doc pdf">
                <span class="pdfmark t-capn" aria-hidden="true">PDF</span>
                <span class="col g2 pdftext">
                  <span class="t-label ell">{{ importing.pdf.name }}</span>
                  <span class="t-capn c2">{{ importing.pdf.pages ? `${importing.pdf.pages} ${importing.pdf.pages === 1 ? "page" : "pages"}` : "PDF" }}</span>
                </span>
                <button type="button" class="tx" :aria-label="`Remove ${importing.pdf.name}`" :disabled="importing.reading" @click="removePdf"><span><Icon name="x" :size="12" :sw="2.6" /></span></button>
              </div>
              <div v-for="(photo, at) in importing.photos" :key="at" class="doc photo">
                <img :src="photo.url" alt="" />
                <button type="button" class="tx" :aria-label="`Remove photo ${at + 1}`" :disabled="importing.reading" @click="removePhoto(at)"><span><Icon name="x" :size="12" :sw="2.6" /></span></button>
              </div>
            </div>
          </template>
          <template #below>
            <div class="foot">
              <button type="button" class="btn sm secondary t-label" :disabled="importing.reading || importing.addingFiles" data-plan-import-files @click="fileInput?.click()">
                <Icon name="camera" :size="14" /><span>{{ importing.addingFiles ? "Adding…" : "Add photos or a PDF" }}</span>
              </button>
              <input ref="fileInput" type="file" accept="image/*,application/pdf" multiple hidden @change="onFiles" />
            </div>
          </template>
        </GrowBox>
        <button type="button" class="btn primary block t-bodys" :disabled="!readable" data-plan-import-read @click="read">
          <Icon name="sparkle" :size="18" /><span>{{ importing.reading ? "Reading the plan…" : "Read the plan" }}</span>
        </button>
        <p v-if="left" class="t-capn c3 left m0" role="status">{{ left }}</p>
      </div>
    </template>
    <template v-else-if="view === 'check' && check.draft && check.fit" #footer>
      <div v-if="inUse" class="col use">
        <p class="t-capn c2 m0 note2" data-plan-import-in-use>{{ inUse }}</p>
        <button type="button" class="btn primary block t-bodys" data-plan-import-open @click="openInUse">Open your plan</button>
      </div>
      <div v-else-if="check.savedId" class="col use">
        <p class="t-capn c2 m0 note2">{{ footNote }}</p>
        <button type="button" class="btn primary block t-bodys" :disabled="busy || !picked.length" data-plan-import-use @click="useIt">Use this plan</button>
      </div>
      <div v-else class="col use">
        <p class="t-capn c2 m0 note2">{{ footNote }}</p>
        <div class="row g8 two">
          <button type="button" class="btn secondary t-bodys" :disabled="busy || !picked.length" data-plan-import-save @click="saveForLater">Save for later</button>
          <button type="button" class="btn primary t-bodys" :disabled="busy || !picked.length" data-plan-import-use @click="useIt">Use it now</button>
        </div>
      </div>
    </template>
  </BottomSheet>
</template>

<style scoped>
.m0 { margin: 0; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.g4 { gap: var(--space-xs); }
.g8 { gap: var(--space-s); }
.hdr { gap: var(--space-s); flex-wrap: nowrap; }
.body { gap: var(--space-l); padding-bottom: var(--space-m); }
.list { list-style: none; margin: 0; padding: 0; }
.list > li + li { border-top: 1px solid var(--color-border); }
.prow { width: 100%; min-height: 56px; gap: var(--space-m); padding: var(--space-s) 0; flex-wrap: nowrap; background: none; border: 0; color: inherit; text-align: left; }
.note2 { min-height: calc(2 * 1.35em); }
.self { align-self: flex-start; }
/* The sheet: short content sits at the bottom, by the box, as a chat's last lines do. */
.ibody { flex: 1 0 auto; }
.bring { margin-top: auto; }
.frow { padding: var(--space-s) var(--space-m); }
.frow:disabled { opacity: 1; cursor: default; }
.err { padding: var(--space-m); border-radius: var(--radius-l); border: 1px dashed var(--text-tertiary); }
.tray { gap: var(--space-m); }
.left { text-align: center; margin-top: calc(var(--space-s) - var(--space-m)); }
.foot { display: flex; margin-bottom: calc((var(--control-hit) - var(--control-chip)) / -2); }
.foot .btn { --btn-bg: var(--color-hover); }
.docs { gap: var(--space-s); flex-wrap: wrap; }
.doc { position: relative; height: 64px; border-radius: var(--radius-m); background: var(--color-surface-2); box-shadow: var(--d-edge); }
.doc.photo { width: 52px; }
.doc.photo img { width: 100%; height: 100%; object-fit: cover; border-radius: inherit; }
.doc.pdf { display: flex; align-items: center; gap: var(--space-s); padding: 0 var(--space-m) 0 var(--space-s); max-width: 100%; min-width: 0; }
.pdfmark { flex: none; padding: 2px var(--space-xs); border-radius: 4px; background: var(--color-action); color: var(--color-on-action); font-weight: 700; }
.pdftext { min-width: 0; }
.ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* × on a photo or the PDF: a small face in a full-size hit. */
.tx { position: absolute; top: calc(var(--control-hit) / -2 + var(--space-xs)); right: calc(var(--control-hit) / -2 + var(--space-xs)); width: var(--control-hit); height: var(--control-hit); display: flex; align-items: center; justify-content: center; padding: 0; border: 0; background: none; color: var(--text-primary); }
.tx span { width: 24px; height: 24px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: var(--color-bg); box-shadow: 0 0 0 1px var(--color-border); }
/* The check page. */
.dbtn { position: relative; }
.dbtn > .taken { position: absolute; top: 0; right: 0; box-shadow: 0 0 0 2px var(--color-surface); pointer-events: none; }
.wk { gap: var(--space-2xs); }
.row.pwhead { gap: 0 var(--space-s); flex-wrap: wrap; align-items: baseline; padding-top: var(--space-xs); }
.pwhead > .grow { flex-shrink: 0; }
.erow { width: 100%; min-height: var(--control-hit); gap: var(--space-s); padding: var(--space-xs) 0; flex-wrap: nowrap; background: none; border: 0; color: inherit; text-align: left; }
.ename { overflow-wrap: anywhere; }
.erow.out .ename, .erow.fitted-out .ename { color: var(--text-tertiary); text-decoration: line-through; }
.pickbtn { flex: none; pointer-events: none; }
/* Week by week: a row a week (tap for its sessions), the time on the right. */
.whead { gap: var(--space-s); flex-wrap: wrap; align-items: baseline; }
.wkrow { width: 100%; min-height: var(--control-hit); gap: var(--space-s); flex-wrap: nowrap; align-items: baseline; padding: var(--space-xs) 0; background: none; border: 0; color: inherit; text-align: left; font: inherit; }
.wkn { width: 4.6em; flex: none; }
.wkwords { min-width: 0; overflow-wrap: anywhere; }
.wkend { width: 3.6em; flex: none; text-align: right; }
.chev { flex: none; align-self: center; }
.chev.flip { transform: rotate(180deg); }
.sess { margin: 0 0 var(--space-s) calc(4.6em + var(--space-s)); }
.sess > li + li { border-top: 0; }
.srow2 { gap: var(--space-s); flex-wrap: nowrap; align-items: baseline; padding: var(--space-2xs) 0; }
.sname { width: 6.5em; flex: none; }
.racerow > .grow { min-width: 0; }
.racerow { width: 100%; gap: var(--space-s); flex-wrap: nowrap; align-items: center; min-height: var(--control-hit); padding: var(--space-s) var(--space-m); border: 0; color: inherit; text-align: left; font: inherit; }
.using, .linkrow { width: 100%; min-height: var(--control-hit); gap: var(--space-s); padding: 0; background: none; border: 0; color: inherit; text-align: left; flex-wrap: nowrap; }
.using .grow { min-width: 0; overflow-wrap: anywhere; }
.confirm { gap: var(--space-s); padding: var(--space-m); }
.use { gap: var(--space-s); }
/* Save for later / Use it now: side by side, the main one by the right thumb; stacked at the largest text, the main one last. */
.two { flex-wrap: nowrap; }
.two > .btn { flex: 1 1 0; min-width: 0; }
.dt-xl .two { flex-direction: column; }
.dt-xl .two > .btn { flex: none; width: 100%; }
.dt-xl .using, .dt-xl .erow, .dt-xl .prow, .dt-xl .racerow { flex-wrap: nowrap; }
.dt-xl .wkrow { flex-wrap: wrap; }
.dt-xl .wkn { width: auto; flex: 1 1 auto; }
.dt-xl .wkwords { order: 3; flex-basis: 100%; }
.dt-xl .sess { margin-left: 0; }
.dt-xl .srow2 { flex-wrap: wrap; }
.dt-xl .sname { width: auto; flex: 1 1 auto; }
.dt-xl .swords { order: 3; flex-basis: 100%; }
</style>
