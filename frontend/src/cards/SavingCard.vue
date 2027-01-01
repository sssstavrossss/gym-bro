<script setup lang="ts" generic="T extends Savable, N extends SavingNow = SavingNow">
// A card with something to save in Gym Bro: its head, what saving it changes, and the buttons. What it is goes in the middle.
import { computed, ref, watch } from "vue";
import { isPast, standing, tapNote, type Act, type Doing, type Savable, type SavingNow, type SavingWords } from "../lib/aiSaving";
import type { Card } from "./host";
import OpenIcon from "./OpenIcon.vue";

const props = defineProps<{
  card: Card<T>;
  words: SavingWords;
  label: string;
  failed: string;
  waiting: string;
  /** How it stands, from what its tools answer, when that's put another way. */
  read?: (answer: unknown) => N;
  /** What's different by now from what the card was made with. */
  fresh?: Partial<Savable>;
}>();
/** What Gym Bro last said about it; null before it said anything. */
const now = defineModel<N | null>("now", { default: null });
defineSlots<{ default(shown: { view: T; now: N | null; doing: Doing | null }): unknown; fine?(): unknown; bones(): unknown }>();

const { state, open, call, say, note } = props.card;
const view = computed(() => (state.now.is === "ready" ? { ...state.now.answer, ...props.fresh } : null));
/** What the card asked when it came. */
const asked = computed(() => (state.now.is === "ready" ? state.now.answer.asks : undefined));
const doing = ref<Doing | null>(null);
const word = ref("");
const look = computed(() => view.value && standing(props.words, view.value, { now: now.value, doing: doing.value, word: word.value }, state));

/** The other cards in this chat that save to the same place: a newer one, or a tap on another, can leave them behind. */
const others = otherCards();
if (others) others.onmessage = check;
watch(() => state.now, check);

/** None in a browser that keeps them apart, as Firefox can. Each card still asks how it stands when it's shown. */
function otherCards() {
  try {
    return new BroadcastChannel(`gym-bro-${props.words.to}`);
  } catch {
    return null;
  }
}

/** An older one stays older. One that's out of date or replaced isn't once what changed is taken back. */
function check() {
  if (state.canCall && now.value?.state !== "older") void ask("check");
}

let turn = 0;
/** Gym Bro's answer is how it stands. One that was asked for before the last tap says nothing any more. */
async function ask(what: Doing | "check") {
  if (!view.value || doing.value) return;
  const mine = ++turn;
  if (what !== "check") {
    doing.value = what;
    word.value = "";
  }
  const { key, saveWith } = view.value;
  const reply = await call(props.words.tools[what], what === "save" ? { ...key, ...saveWith } : key);
  if (mine !== turn) return;
  doing.value = null;
  if (reply.is !== "answer") {
    if (what !== "check") word.value = props.words.trouble[what][reply.is];
    return;
  }
  const before = now.value?.state;
  const answer = props.read ? props.read(reply.answer) : (reply.answer as N);
  now.value = answer;
  if (what !== "check") note(tapNote(props.words, what, answer));
  if (answer.state === before) return;
  word.value = "";
  // A card that only found itself behind has nothing to tell.
  if (what !== "check" || !isPast(answer.state)) others?.postMessage(null);
}

function tap({ is, off }: Act) {
  if (off) return;
  if (is === "open") open(view.value!.openAt!);
  else if (is === "ask") void say(view.value!.again!).then((sent) => { word.value = props.words.asked[sent ? "sent" : "refused"]; });
  else void ask(is);
}
</script>

<template>
  <section class="card" :class="{ past: look?.past }" :aria-label="view && look ? `${label}, ${look.tag.toLowerCase()}: ${view.name}` : label" :aria-busy="state.now.is === 'loading'">
    <template v-if="view && look">
      <header class="head">
        <div>
          <h1>{{ view.name }}</h1>
          <p class="small quiet">{{ view.sub }}</p>
        </div>
        <p class="layers small">
          <span v-for="tag in words.tags" :key="tag" class="tag" aria-hidden="true">{{ tag }}</span>
          <span class="tag" :class="{ done: now?.state === 'saved' }" role="status">{{ look.tag }}</span>
        </p>
      </header>
      <slot :view="view" :now="now" :doing="doing" />
      <div v-if="view.worth.length" class="note small"><p v-for="line in view.worth" :key="line">{{ line }}</p></div>
      <!-- As high as its longest words, so a tap moves nothing. -->
      <div class="note small layers">
        <div aria-hidden="true"><p v-for="line in view.onceSaved" :key="line" :class="{ ask: line === asked }">{{ line }}</p></div>
        <template v-if="state.canCall"><template v-for="tapped in words.trouble"><p v-for="line in tapped" :key="line" aria-hidden="true">{{ line }}</p></template></template>
        <div role="status"><p v-for="line in look.notes" :key="line" :class="{ ask: line === view.asks }">{{ line }}</p></div>
      </div>
      <div v-if="state.canCall || look.acts.length" class="acts">
        <button v-for="(act, at) in look.acts" :key="at" type="button" class="btn" :class="{ main: act.main }" :aria-disabled="act.off || undefined" @click="tap(act)">
          <OpenIcon v-if="act.is === 'open'" />
          <span class="fit">{{ act.words[0] }}<wbr><span v-if="act.words[1]" class="more">{{ act.words[1] }}</span></span>
        </button>
      </div>
      <slot name="fine" />
    </template>
    <div v-else-if="state.now.is === 'failed'" role="status">
      <h1>{{ failed }}</h1>
      <p class="small quiet">Go on in the chat to get one.</p>
    </div>
    <template v-else>
      <div role="status" class="unseen">{{ waiting }}</div>
      <div class="head" aria-hidden="true"><div><h1><i class="bone" style="width: 8rem" /></h1><p class="small"><i class="bone" style="width: 11rem" /></p></div></div>
      <slot name="bones" />
      <p class="note small" aria-hidden="true"><i class="bone" style="width: 90%" /><i class="bone" style="width: 60%" /></p>
      <div class="acts" aria-hidden="true"><i class="bone btn">&nbsp;</i></div>
      <slot name="fine" />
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

/* An exercise and what it asks, which goes below when there's no room beside it. */
.pair { display: flex; flex-wrap: wrap; gap: 0 .5rem; }
.what { flex: 1 1 7rem; }
.sum { color: var(--text-2); }
.ask { color: var(--text); font-weight: 600; }

.acts { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: .5rem; min-height: 44px; }
.main { border-color: transparent; background: var(--ink); color: var(--on-ink); }
.main:active { background: var(--text-2); }
/* A quick answer comes before it fades. */
.btn[aria-disabled] { opacity: .45; transition: opacity .15s .4s; }

/* What's behind steps back, and can still be read. */
.past :is(h1, .sum) { color: var(--text-3); }

.note > .bone { display: block; margin-block: .35em; }

/* A small phone or a bigger text size: what stood side by side goes below. */
@container (max-width: 15.5rem) {
  .head { grid-template-columns: 1fr; }
  .head .layers > * { justify-self: start; }
}
/* Two buttons stand on each other, and one alone keeps the room of two, so a tap moves nothing. */
@container (max-width: 12.5rem) {
  .acts { grid-auto-flow: row; grid-template-rows: 1fr 1fr; }
  .acts > :only-child { grid-row: 2; }
}
@container (max-width: 9.75rem) { .btn svg { display: none; } }
</style>
