<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import { ASKED, planCardView, standing, TAGS, tapNote, TROUBLE, type Act, type Doing, type DraftNow, type ShownDraft } from "../lib/aiPlanCard";
import { useCard } from "./host";
import OpenIcon from "./OpenIcon.vue";

const { state, open, call, say, note } = useCard("draft_plan", (answer) => (answer ? planCardView(answer as ShownDraft) : null));
const plan = computed(() => (state.now.is === "ready" ? state.now.answer : null));
const now = shallowRef<DraftNow | null>(null);
const doing = ref<Doing | null>(null);
const word = ref("");
const look = computed(() => plan.value && standing(plan.value, { now: now.value, doing: doing.value, word: word.value }, state));

const unfolded = ref<number | "sets" | null>(null);
const unfold = (part: number | "sets") => { unfolded.value = unfolded.value === part ? null : part; };

/** The other plan cards in this chat: a new draft, or a tap on another card, can leave them behind. */
const others = otherCards();
if (others) others.onmessage = check;
watch(plan, check);

/** None in a browser that keeps them apart, as Firefox can. Each card still asks how its draft stands when it's shown. */
function otherCards() {
  try {
    return new BroadcastChannel("gym-bro-plan");
  } catch {
    return null;
  }
}

function check() {
  if (state.canCall && !look.value?.past) void ask("check");
}

let turn = 0;
/** Gym Bro's answer is how the draft stands. One that was asked for before the last tap says nothing any more. */
async function ask(what: Doing | "check") {
  if (!plan.value || doing.value) return;
  const mine = ++turn;
  if (what !== "check") {
    doing.value = what;
    word.value = "";
  }
  const reply = await call(`${what}_plan`, { draft: plan.value.draft });
  if (mine !== turn) return;
  doing.value = null;
  if (reply.is !== "answer") {
    if (what !== "check") word.value = TROUBLE[what][reply.is];
    return;
  }
  const before = now.value?.state;
  now.value = reply.answer as DraftNow;
  if (what !== "check") note(tapNote(what, now.value));
  if (now.value.state === before) return;
  word.value = "";
  // A card that only found itself behind has nothing to tell.
  if (what !== "check" || !look.value?.past) others?.postMessage(null);
}

function tap({ is, off }: Act) {
  if (off) return;
  if (is === "open") open(plan.value!.openAt!);
  else if (is === "ask") void say(plan.value!.again).then((sent) => { word.value = sent ? ASKED.sent : ASKED.refused; });
  else void ask(is);
}
</script>

<template>
  <section class="card" :class="{ past: look?.past }" :aria-label="plan && look ? `Gym Bro plan, ${look.tag.toLowerCase()}: ${plan.name}` : 'Gym Bro plan'" :aria-busy="state.now.is === 'loading'">
    <template v-if="plan && look">
      <header class="head">
        <div>
          <h1>{{ plan.name }}</h1>
          <p class="small quiet">{{ plan.when }}</p>
        </div>
        <p class="layers small">
          <span v-for="tag in TAGS" :key="tag" class="tag" aria-hidden="true">{{ tag }}</span>
          <span class="tag" :class="{ done: now?.state === 'saved' }" role="status">{{ look.tag }}</span>
        </p>
      </header>
      <dl class="small from">
        <dt class="quiet">You said</dt><dd>{{ plan.said }}</dd>
        <template v-if="plan.had"><dt class="quiet">Gym Bro had</dt><dd>{{ plan.had }}</dd></template>
        <template v-if="plan.swapped.length"><dt class="quiet">Swapped</dt><dd><p v-for="one in plan.swapped" :key="one.text"><span aria-hidden="true">{{ one.text }}</span><span class="unseen">{{ one.said }}</span></p></dd></template>
      </dl>
      <ul class="parts">
        <li v-for="(workout, at) in plan.workouts" :key="at">
          <button type="button" class="fold" :aria-expanded="unfolded === at" @click="unfold(at)">
            <span class="name">{{ workout.name }} <span class="small quiet">{{ look.days[at] }}</span></span>
            <span class="small sum">{{ workout.sum }}</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          </button>
          <ul v-if="unfolded === at" class="in">
            <li v-for="(exercise, nth) in workout.exercises" :key="nth">
              <span class="what">{{ exercise.name }} <span v-if="exercise.insteadOf" class="small quiet">instead of {{ exercise.insteadOf }}</span> <span v-if="exercise.joined" class="small quiet">with the one above</span></span>
              <span class="sum">{{ exercise.what }}</span>
            </li>
          </ul>
        </li>
        <li>
          <button type="button" class="fold" :aria-expanded="unfolded === 'sets'" @click="unfold('sets')">
            <span class="name">Sets a week</span>
            <span class="small sum"><template v-if="plan.sets.top">{{ plan.sets.top.name }} <span aria-hidden="true">{{ plan.sets.top.change.text }}</span><span class="unseen">{{ plan.sets.top.change.said }}</span></template><template v-else>Same as now</template></span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          </button>
          <div v-if="unfolded === 'sets'" class="in">
            <ul class="muscles">
              <li v-for="muscle in plan.sets.muscles" :key="muscle.name">
                <span class="what">{{ muscle.name }}</span>
                <span class="sum"><span aria-hidden="true">{{ muscle.change.text }}</span><span class="unseen">{{ muscle.change.said }}</span></span>
              </li>
            </ul>
            <p class="small quiet">{{ plan.sets.caption }}</p>
          </div>
        </li>
      </ul>
      <div v-if="plan.worth.length" class="note small"><p v-for="line in plan.worth" :key="line">{{ line }}</p></div>
      <!-- As high as its longest words, so a tap moves nothing. -->
      <div class="note small layers">
        <div aria-hidden="true"><p v-for="line in plan.onceMade" :key="line">{{ line }}</p></div>
        <template v-if="state.canCall"><p v-for="line in [TROUBLE.save.refused, TROUBLE.save.silent]" :key="line" aria-hidden="true">{{ line }}</p></template>
        <div role="status"><p v-for="line in look.notes" :key="line">{{ line }}</p></div>
      </div>
      <div v-if="state.canCall || look.acts.length" class="acts">
        <button v-for="(act, at) in look.acts" :key="at" type="button" class="btn" :class="{ main: act.main }" :aria-disabled="act.off || undefined" @click="tap(act)">
          <OpenIcon v-if="act.is === 'open'" />
          <span class="fit">{{ act.words[0] }}<wbr><span v-if="act.words[1]" class="more">{{ act.words[1] }}</span></span>
        </button>
      </div>
      <p class="small quiet fine">Training suggestions, not medical advice.</p>
    </template>
    <div v-else-if="state.now.is === 'failed'" role="status">
      <h1>No draft this time</h1>
      <p class="small quiet">Go on in the chat to get one.</p>
    </div>
    <template v-else>
      <div role="status" class="unseen">Gym Bro is making a plan.</div>
      <div class="head" aria-hidden="true"><div><h1><i class="bone" style="width: 8rem" /></h1><p class="small"><i class="bone" style="width: 11rem" /></p></div></div>
      <p v-for="n in 2" :key="n" class="small" aria-hidden="true"><i class="bone" style="width: 80%" /></p>
      <ul class="parts waiting" aria-hidden="true"><li v-for="n in 5" :key="n" class="fold"><i class="bone" style="width: 30%" /><i class="bone" style="width: 25%" /></li></ul>
      <p class="note small" aria-hidden="true"><i class="bone" style="width: 90%" /><i class="bone" style="width: 60%" /></p>
      <div class="acts" aria-hidden="true"><i class="bone btn">&nbsp;</i></div>
      <p class="small fine">&nbsp;</p>
    </template>
  </section>
</template>

<style>
ul, dl, dd { padding: 0; list-style: none; }
p, dd, .name, .what { overflow-wrap: anywhere; }

.head { display: grid; grid-template-columns: 1fr auto; gap: .25rem .5rem; align-items: start; }
.layers { display: grid; }
.layers > * { grid-area: 1 / 1; justify-self: end; }
.layers > [aria-hidden] { visibility: hidden; }
.note.layers > * { justify-self: start; }
.tag { padding: .125rem .5rem; border: 1px solid var(--edge); border-radius: 6px; color: var(--text-2); white-space: nowrap; }
.tag.done { border-color: transparent; background: var(--ink); color: var(--on-ink); }

.from { display: grid; grid-template-columns: auto 1fr; gap: .125rem .75rem; padding-bottom: .75rem; color: var(--text-2); }

.parts > li { border-top: 1px solid var(--line); }
.fold { display: grid; grid-template-columns: 1fr auto 1rem; align-items: center; gap: 0 .5rem; width: 100%; min-height: 44px; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; }
.fold svg { width: 1rem; height: 1rem; color: var(--text-3); transition: transform .15s; }
.fold[aria-expanded="true"] svg { transform: rotate(180deg); }
.name { font-weight: 500; }
.name .small { font-weight: 400; }
.sum { color: var(--text-2); }
.in { padding: 0 1.5rem .75rem 0; }
.in li { display: flex; flex-wrap: wrap; gap: 0 .5rem; padding-block: .125rem; }
.what { flex: 1 1 7rem; }
.muscles { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(8.4rem, 100%), 1fr)); gap: 0 1.5rem; margin-bottom: .5rem; }
.muscles .what { flex-basis: 0; }

.acts { display: flex; gap: .5rem; min-height: 44px; }
.acts .btn { flex: 1 1 0; }
.main { border-color: transparent; background: var(--ink); color: var(--on-ink); }
.main:active { background: var(--text-2); }
/* A quick answer comes before it fades. */
.btn[aria-disabled] { opacity: .45; transition: opacity .15s .4s; }
.fine { padding-top: .5rem; text-align: center; }

/* What's behind steps back, and can still be read. */
.past :is(h1, .from, .parts, .sum) { color: var(--text-3); }

.waiting .fold { grid-template-columns: 1fr 1fr; }
.waiting .bone + .bone { justify-self: end; }
.note > .bone { display: block; margin-block: .35em; }

/* A small phone or a bigger text size: what stood side by side goes below. */
@container (max-width: 15.5rem) {
  .head, .from { grid-template-columns: 1fr; }
  .head .layers > * { justify-self: start; }
  .fold { grid-template-columns: 1fr 1rem; padding-block: .25rem; }
  .fold .sum { grid-area: 2 / 1; }
}
@container (max-width: 9.75rem) { .btn svg { display: none; } }
</style>
