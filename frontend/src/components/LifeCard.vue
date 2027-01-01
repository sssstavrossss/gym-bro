<script setup lang="ts">
import { computed, reactive } from "vue";
import Icon from "./Icon.vue";
import { dialSpec } from "../lib/dial";
import { answeredToast, bodyOf, dueLine, dueTitle, endedToast, followLine, isLive, lifeCard, lifeIcon, shownEvents, soreDue, type LifeEntry, type SoreAnswer } from "../lib/life";
import { planName } from "../lib/plan";
import { clockText, loggedToast, paceText, RACE_START, raceCard, type RaceWindow } from "../lib/race";
import { NUMBERS } from "../lib/trainingNumbers";
import { answerLifeEvent, deleteLifeEvent, endLifeEvent, life, raceResult, saveLife } from "../state/life";
import { plan as plans } from "../state/plan";
import { raceLink, races } from "../state/sideBySide";
import { saveTraining, training } from "../state/training";
import { logRace, raceChanged } from "../state/workout";
import { openDialRow, openLife, toast, toastError } from "../ui";

/**
 * Life happens on Train (docs/training.md → Life events): the events on now or coming sit above the plans in one card,
 * a row each, live first; every plan follows them. Change opens its screen; End (I'm back, I'm better, Better now,
 * Cancel) ends it today, with Undo. A Sore or hurt asks "Knees better?" from its last day until answered: Yes, back in;
 * A week more; Go easy for good. A race (docs/training.md → Race day) counts down, asks for Your time on its day (Log it,
 * Didn't race), then says how it went until its easy days are over.
 */
const props = defineProps<{ today: string }>();

const named = computed(() => plans.plans.map((item) => ({ id: item.id, name: planName(item) })));
const rows = computed(() => shownEvents(life.events, props.today).map((event) => {
  const race = event.kind === "race" ? races.value.find((item) => item.id === event.id) ?? null : null;
  if (race) {
    const card = raceCard(race, races.value, props.today);
    return { event, due: false, race, state: card.state, title: card.title, when: card.when, subs: card.subs, end: "Cancel" };
  }
  const due = soreDue(event, props.today);
  const card = lifeCard(event, props.today, named.value);
  const shown = { ...card, ...(due ? { title: dueTitle(event), sub: dueLine(event, props.today), when: "today" } : {}) };
  return { event, due, race: null, state: null, title: shown.title, when: shown.when, subs: [shown.sub], end: shown.end };
}));
const follow = computed(() => followLine(rows.value.length, named.value.map((item) => item.name)));

function change(event: LifeEntry) {
  openLife(event.kind, event.id);
}

/** Undo puts it back as it was, so it asks again; the joints Go easy for good `added` also go back out of Your training. */
function undoing(event: LifeEntry, added: string[] = []) {
  const was = bodyOf(event);
  return {
    label: "Undo",
    run: () => {
      // Shortened, it's changed back; gone, it's made again.
      const still = life.events.some((item) => item.id === event.id);
      void saveLife(still ? event.id : null, was).then((failed) => { if (failed) toastError(failed); });
      if (added.length) void saveTraining({ ...training.value, goEasy: training.value.goEasy.filter((joint) => !added.includes(joint)) }).then((failed) => { if (failed) toastError(failed); });
    },
  };
}

async function answer(event: LifeEntry, said: SoreAnswer) {
  const easy: readonly string[] = training.value.goEasy;
  const added = said === "keep" ? event.joints.filter((joint) => !easy.includes(joint)) : [];
  const error = await answerLifeEvent(event.id, said);
  if (error) {
    toastError(error);
    return;
  }
  const to = life.events.find((item) => item.id === event.id)?.to ?? event.to;
  toast(answeredToast(event, said, to), undoing(event, added));
}

// A race: Your time, picked on the number keys before Log it, by race.
const times = reactive<Record<string, number>>({});
const paceOf = (race: RaceWindow, seconds: number | undefined | null) => (seconds != null && race.km != null ? paceText(seconds, race.km) : "");

function pickTime(race: RaceWindow, from: Element, logged: boolean) {
  const value = (logged ? race.seconds : times[race.id]) ?? null;
  openDialRow("Your time", [{
    name: "Time",
    spec: dialSpec("set.seconds", {
      label: `${race.title}, your time`, value, start: RACE_START[race.type], min: NUMBERS.race.minSeconds, max: NUMBERS.race.maxSeconds, unit: "", live: (seconds) => paceOf(race, seconds),
    }),
    save: (seconds) => {
      if (logged) void log(race, seconds, race.seconds);
      else times[race.id] = seconds;
    },
  }], 0, from);
}

/** Log it, or Change time (`was`: the time it had, which Undo puts back). Undo of a first log takes it back. */
async function log(race: RaceWindow, seconds: number | null, was?: number | null) {
  const changing = was !== undefined;
  const error = await logRace(race, seconds, RACE_START[race.type], changing ? "keep" : raceLink(race))
    ?? await raceResult(race.id, "raced", seconds);
  if (error) {
    toastError(error);
    return;
  }
  delete times[race.id];
  toast(loggedToast(race, seconds, races.value), {
    label: "Undo",
    run: () => void (changing ? log(race, was, undefined) : unrace(race.id)),
  });
}

/** Takes the answer back: the session goes, and the race asks again. */
async function unrace(id: string) {
  const failed = await raceResult(id, null);
  if (failed) toastError(failed);
  raceChanged();
}

async function noRace(race: RaceWindow) {
  const failed = await raceResult(race.id, "skipped");
  if (failed) {
    toastError(failed);
    return;
  }
  raceChanged();
  toast(`${race.title} left out: nothing logged, and every plan goes on tomorrow`, { label: "Undo", run: () => void unrace(race.id) });
}

/** Cancel, before it: the race goes and its taper with it; Undo makes it again. */
async function cancelRace(event: LifeEntry, race: RaceWindow) {
  const error = await deleteLifeEvent(event.id);
  if (error) {
    toastError(error);
    return;
  }
  toast(`${race.title} cancelled: the taper goes too`, undoing(event));
}

async function end(event: LifeEntry) {
  // Better now: a Sore or hurt ended early is a yes, back in.
  const said = event.kind === "sore" && isLive(event, props.today) && event.from < props.today ? answeredToast(event, "yes", event.to) : endedToast(event, props.today);
  const error = await endLifeEvent(event.id);
  if (error) {
    toastError(error);
    return;
  }
  toast(said, undoing(event));
}
</script>

<template>
  <section v-if="rows.length" class="card col g8 lifecard" aria-label="Life happens" data-life-card>
    <ul class="list">
      <li v-for="row in rows" :key="row.event.id" class="nrow col g8" :data-life-event="row.event.kind">
        <div class="row top">
          <span class="tdisc" aria-hidden="true"><Icon :name="lifeIcon(row.event.kind)" :size="18" :sw="2.2" /></span>
          <span class="col grow g2">
            <span class="row nhead"><span class="t-bodys grow" data-life-title>{{ row.title }}</span><span class="t-capn c3">{{ row.when }}</span></span>
            <span v-for="(sub, at) in row.subs" :key="at" class="t-capn c2" :class="{ tnum: row.race }" data-life-sub>{{ sub }}</span>
            <span v-if="row.event.note" class="t-capn c3 enote" data-life-note-line>"{{ row.event.note }}"</span>
          </span>
        </div>
        <template v-if="row.race">
          <template v-if="row.state === 'ask'">
            <!-- Your time: a field that opens the number keys, the pace beside it, always there so nothing moves. -->
            <div class="row g8 nbtns indent timerow">
              <button
                type="button" class="field t-body tnum tpick" :class="{ hinted: times[row.race.id] == null }" :disabled="life.saving"
                :aria-label="`Your time, ${times[row.race.id] == null ? 'not set' : clockText(times[row.race.id])}, change`" data-race-time
                @click="pickTime(row.race, $event.currentTarget as Element, false)"
              >{{ times[row.race.id] == null ? "Your time" : clockText(times[row.race.id]) }}</button>
              <span v-if="row.race.km != null" class="t-capn c2 tnum pace" data-race-pace>{{ paceOf(row.race, times[row.race.id]) || "\u00a0" }}</span>
            </div>
            <div class="row g8 nbtns indent">
              <button type="button" class="btn sm primary t-label" :disabled="life.saving" data-race-log @click="log(row.race, times[row.race.id] ?? null)"><Icon name="check" :size="14" /> Log it</button>
              <button type="button" class="btn sm secondary t-label" :disabled="life.saving" data-race-skip @click="noRace(row.race)">Didn't race</button>
            </div>
          </template>
          <div v-else-if="row.state === 'raced'" class="row g8 nbtns indent">
            <button type="button" class="btn sm secondary t-label" :disabled="life.saving" data-race-change-time @click="pickTime(row.race, $event.currentTarget as Element, true)">Change time</button>
          </div>
          <div v-else-if="row.state === 'skipped'" class="row g8 nbtns indent">
            <button type="button" class="btn sm secondary t-label" :disabled="life.saving" data-race-undo @click="unrace(row.race.id)">I did race</button>
          </div>
          <div v-else class="row g8 nbtns indent">
            <button type="button" class="btn sm secondary t-label" :disabled="life.saving" data-life-change @click="change(row.event)">Change</button>
            <button type="button" class="btn sm secondary t-label" :disabled="life.saving" data-life-end @click="cancelRace(row.event, row.race)">Cancel</button>
          </div>
        </template>
        <div v-else-if="row.due" class="row g8 nbtns indent" data-life-ask>
          <button type="button" class="btn sm primary t-label" :disabled="life.saving" data-life-answer="yes" @click="answer(row.event, 'yes')">Yes, back in</button>
          <button type="button" class="btn sm secondary t-label" :disabled="life.saving" data-life-answer="more" @click="answer(row.event, 'more')">A week more</button>
          <button type="button" class="btn sm secondary t-label" :disabled="life.saving" data-life-answer="keep" @click="answer(row.event, 'keep')">Go easy for good</button>
        </div>
        <div v-else class="row g8 nbtns indent">
          <button type="button" class="btn sm secondary t-label" :disabled="life.saving" data-life-change @click="change(row.event)">Change</button>
          <button type="button" class="btn sm secondary t-label" :disabled="life.saving" data-life-end @click="end(row.event)">{{ row.end }}</button>
        </div>
      </li>
    </ul>
    <span v-if="follow" class="t-capn c3">{{ follow }}</span>
  </section>
</template>

<style scoped>
.g2 { gap: var(--space-2xs); min-width: 0; }
.g8 { gap: var(--space-s); }
.list { list-style: none; margin: 0; padding: 0; }
.list > li + li { border-top: 1px solid var(--color-border); }
.nrow { padding-block: var(--space-m); }
.nrow:first-child { padding-top: 0; }
.nrow:last-child { padding-bottom: 0; }
.row.top { gap: var(--space-m); flex-wrap: nowrap; align-items: flex-start; }
.row.nhead { gap: 0 var(--space-s); flex-wrap: wrap; align-items: baseline; }
/* Under the words, past the disc, so the buttons line up with the title. */
.indent { padding-left: calc(var(--control-s) + var(--space-m)); }
.nbtns { flex-wrap: wrap; }
.enote { font-style: italic; overflow-wrap: anywhere; }
.tnum { font-variant-numeric: tabular-nums; }
/* Your time: a field that opens the number keys, the pace beside it, always there so nothing moves. */
.timerow { align-items: center; flex-wrap: nowrap; }
.tpick { min-height: var(--control-hit); width: 8em; text-align: left; white-space: nowrap; }
.tpick.hinted { color: var(--text-tertiary); }
.pace { min-width: 6em; white-space: nowrap; }
</style>
