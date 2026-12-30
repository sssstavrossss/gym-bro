<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { allowAi, ApiError, askForAi } from "../api";
import { signIn } from "../auth/session";
import Icon from "../components/Icon.vue";
import SwitchRow from "../components/SwitchRow.vue";
import { askFrom, doubtWords, nextLine, type AiAsking } from "../lib/connect";
import { RIGHTS, toggleRight, type AiRight } from "../lib/connectedAis";
import { boot } from "../state/boot";
import { keepLink, takeLink } from "../state/keptLink";
import { openSettings, toastError } from "../ui";

/** An AI asks to connect (README → Connected AIs): who it is, what it may see, and yes or no. */
const route = useRoute();
const router = useRouter();
/** `broken`: the link names nothing we can answer. `unsure`: it may be fine, but couldn't be checked now. */
const state = ref<"loading" | "broken" | "unsure" | "asking" | "late">("loading");
const asking = ref<AiAsking | null>(null);
const rights = ref<AiRight[]>([]);
const busy = ref(false);
const doubt = computed(() => (asking.value ? doubtWords(asking.value) : null));
/** Why this account can't allow it, whoever asks. */
const refused = computed(() => {
  if (!asking.value) return null;
  if (!asking.value.open) {
    return {
      title: "Not open to this account yet",
      text: "Connecting by signing in is open to a few accounts while we try it. Claude Code with a key works for everyone.",
    };
  }
  if (!asking.value.room) {
    return { title: "No room for another AI", text: `Disconnect one you don't use, then start again in ${asking.value.name}.` };
  }
  return null;
});

onMounted(() => {
  window.addEventListener("pageshow", onShow);
  void ask();
});
onUnmounted(() => window.removeEventListener("pageshow", onShow));

/** Back from the account picker can bring this page as it was left, with its buttons off. */
function onShow(event: PageTransitionEvent) {
  if (event.persisted) window.location.reload();
}

async function ask() {
  state.value = "loading";
  try {
    asking.value = await askForAi(askFrom(route.query));
    rights.value = [...asking.value.rights];
    state.value = "asking";
  } catch (failure) {
    state.value = failure instanceof ApiError && [400, 404].includes(failure.status) ? "broken" : "unsure";
  }
}

/** Leaves for the app that asked. Back doesn't return here: this page is used up. */
function leave(address: string) {
  busy.value = true;
  window.location.replace(address);
}

async function allow(ticket: string) {
  busy.value = true;
  try {
    leave(await allowAi(ticket, rights.value));
  } catch (failure) {
    busy.value = false;
    if (failure instanceof ApiError && failure.status === 410) state.value = "late";
    else toastError(failure instanceof ApiError ? failure.message : "Couldn't connect it. Check your connection and try again.");
  }
}

async function switchAccount() {
  if (!boot.config) return;
  busy.value = true;
  keepLink(route.fullPath);
  try {
    await signIn(boot.config, "select_account");
  } catch {
    takeLink();
    busy.value = false;
    toastError("Couldn't switch account. Check your connection and try again.");
  }
}

function openConnected() {
  void router.replace("/profile");
  openSettings("ai");
}
</script>

<template>
  <main class="screen connect" :class="{ mid: state !== 'asking' }" data-connect :data-state="state">
    <p v-if="state === 'loading'" class="t-body c2 m0">Loading…</p>

    <template v-else-if="state === 'broken'">
      <h1 class="t-title">This link doesn't work</h1>
      <p class="t-body c2 m0">Start again in the app you came from. Nothing was connected.</p>
      <button type="button" class="btn primary block t-bodys" @click="router.replace('/today')">Open Gym Bro</button>
    </template>

    <template v-else-if="state === 'unsure'">
      <h1 class="t-title">Couldn't check who is asking</h1>
      <p class="t-body c2 m0">Nothing was connected. Your connection may be down, or the app that asked isn't answering.</p>
      <div class="row pair">
        <button type="button" class="btn secondary t-bodys" @click="router.replace('/today')">Open Gym Bro</button>
        <button type="button" class="btn primary t-bodys" @click="ask">Try again</button>
      </div>
    </template>

    <template v-else-if="asking && state === 'late'">
      <h1 class="t-title">Start again in {{ asking.name }}</h1>
      <p class="t-body c2 m0">This page was open for more than 10 minutes, so it no longer works. Nothing was connected.</p>
      <button type="button" class="btn primary block t-bodys" :disabled="busy" @click="leave(asking.back)">Back to {{ asking.name }}</button>
    </template>

    <template v-else-if="asking">
      <h1 class="t-title">{{ refused ? refused.title : `Let ${asking.name} use your\u00a0Gym\u00a0Bro?` }}</h1>
      <div class="card acc">
        <div class="row arow">
          <span class="disc" aria-hidden="true"><Icon name="user" :size="16" /></span>
          <span class="col grow">
            <span class="t-body" data-account>{{ asking.account ?? "Your account" }}</span>
            <span class="t-capn c2">The Gym Bro account it connects to</span>
          </span>
          <button v-if="asking.open" type="button" class="btn sm secondary t-label" aria-label="Switch account" :disabled="busy" @click="switchAccount">Switch</button>
        </div>
      </div>
      <p v-if="refused" class="t-body c2 m0">{{ refused.text }}</p>
      <template v-else>
        <div v-if="doubt" class="alert row warn" role="note" data-doubt>
          <Icon name="alert" :size="16" />
          <span class="col grow">
            <span class="t-bodys">{{ doubt.title }}</span>
            <span class="t-label c2">{{ doubt.text }}</span>
          </span>
        </div>
        <div class="card rights">
          <SwitchRow v-for="right in RIGHTS" :key="right.key" :title="right.title" :caption="right.caption" :on="rights.includes(right.key)" :disabled="busy" :data-right="right.key" @toggle="rights = toggleRight(rights, right.key)" />
        </div>
        <p class="t-capn c2 m0"><template v-if="!doubt">Allow this only if you just started it in {{ asking.name }}. </template>What it reads becomes part of your chat with it. It can't change or delete anything, or see what's switched off here. Change this any time in Settings.</p>
      </template>
      <div class="col end">
        <p class="t-capn c2 m0" data-next>{{ refused ? "Nothing was connected." : nextLine(asking, rights) }}</p>
        <div class="row pair">
          <button type="button" class="btn secondary t-bodys" :disabled="busy" @click="leave(asking.back)">{{ refused ? `Back to ${asking.name}` : "Not now" }}</button>
          <button v-if="!asking.open" type="button" class="btn primary t-bodys" :disabled="busy" @click="switchAccount">Switch account</button>
          <button v-else-if="!asking.room" type="button" class="btn primary t-bodys" @click="openConnected">See connected AIs</button>
          <button v-else type="button" class="btn primary t-bodys" :disabled="busy || !rights.length" @click="allow(asking.ticket)">Allow</button>
        </div>
      </div>
    </template>
  </main>
</template>

<style scoped>
.m0 { margin: 0; overflow-wrap: anywhere; }
.t-title { overflow-wrap: anywhere; }
/* As tall as the screen, so the buttons are where a thumb is. */
.screen.connect { width: 100%; max-width: 480px; min-height: 100%; margin: 0 auto; padding-top: calc(var(--sat) + var(--space-l)); }
.screen.connect.mid { justify-content: center; }
.acc { padding-block: var(--space-xs); }
.arow { min-height: 52px; gap: var(--space-m); }
.arow .grow { min-width: 0; gap: var(--space-2xs); overflow-wrap: anywhere; }
.rights { gap: 0; padding-block: var(--space-2xs); }
.warn { gap: var(--space-s); align-items: flex-start; }
.warn svg { margin-top: 2px; }
.warn .grow { min-width: 0; gap: var(--space-xs); overflow-wrap: anywhere; }
.end { gap: var(--space-m); margin-top: auto; }
.end > p { text-align: center; }
.pair { gap: var(--space-s); flex-wrap: wrap; align-items: stretch; }
.pair > .btn { flex: 1 1 0; }
.is-desktop .screen.connect { min-height: 0; }
.is-desktop .end { margin-top: 0; }
</style>
