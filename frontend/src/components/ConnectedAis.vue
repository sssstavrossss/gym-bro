<script lang="ts">
/** Every switch still being saved when the view was left, so opening it again doesn't read the rights from before. */
let leftSaving: Promise<void> = Promise.resolve();
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import CappedList from "./CappedList.vue";
import Icon from "./Icon.vue";
import RightSwitches from "./RightSwitches.vue";
import WaysIn from "./WaysIn.vue";
import { ApiError, endAiConnection, getAiAddress, getAiCalls, getAiConnections, makeAiConnection, putAiRights } from "../api";
import { copyText } from "../device/share";
import { callLine, connectCommand, connectionLine, disconnectWords, endsLine, freshRows, LET_IN, RIGHTS, rightsSaver, whenLabel, type AiCall, type AiConnection } from "../lib/connectedAis";
import { connection } from "../state/connection";
import { deviceTimeZone } from "../state/profile";
import { toast, toastError } from "../ui";

/** Settings → Connected AIs (README → Connected AIs): connect one, choose what it may see, read what it did, disconnect. */
const state = ref<"loading" | "failed" | "ready">("loading");
const rows = ref<AiConnection[]>([]);
/** The address an AI signs in at. Null when this account can only make keys. */
const address = ref<string | null>(null);
/** The ways to connect are unfolded under the list. */
const adding = ref(false);
const now = ref(new Date());
const zone = deviceTimeZone();
/** The connection just made, with its key. The key is only ever here, and goes when this view does. */
const made = ref<{ row: AiConnection; key: string } | null>(null);
const command = computed(() => (made.value ? connectCommand(window.location.origin, made.value.key) : ""));
const busy = ref(false);
const copyFailed = ref(false);
const openId = ref<string | null>(null);
const confirming = ref(false);
const everyRight = RIGHTS.map((right) => right.key);
/** What each connection did, by its id. Missing while it loads. */
const calls = reactive<Record<string, AiCall[] | "failed">>({});
const off = computed(() => busy.value || connection.offline);

onMounted(() => {
  void load();
  document.addEventListener("visibilitychange", lookAgain);
});
onBeforeUnmount(() => document.removeEventListener("visibilitychange", lookAgain));

async function load() {
  try {
    await leftSaving;
    [rows.value, address.value] = await Promise.all([getAiConnections(), getAiAddress()]);
    state.value = "ready";
  } catch {
    state.value = "failed";
  }
}

/** An AI that signs in is allowed in another tab, so back here the list may have one more. */
async function lookAgain() {
  if (document.visibilityState !== "visible" || !address.value || busy.value) return;
  const before = rows.value.length;
  const fresh = await getAiConnections().catch(() => null);
  if (!fresh || busy.value || rows.value.length !== before) return;
  if (fresh.some((row) => !rows.value.some((old) => old.id === row.id))) adding.value = false;
  rows.value = freshRows(rows.value, fresh);
}

function failed(failure: unknown, what: string) {
  toastError(failure instanceof ApiError ? failure.message : `${what} Check your connection and try again.`);
}

async function make() {
  busy.value = true;
  try {
    const answer = await makeAiConnection();
    rows.value.push(answer.connection);
    copyFailed.value = false;
    adding.value = false;
    openId.value = null;
    made.value = { row: rows.value[rows.value.length - 1], key: answer.key };
  } catch (failure) {
    failed(failure, "Couldn't make a key.");
  } finally {
    busy.value = false;
  }
}

async function copyAndFinish() {
  if (!(await copyText(command.value))) {
    copyFailed.value = true;
    return;
  }
  made.value = null;
  toast("Copied · run it once on your computer");
}

async function end(row: AiConnection, said?: string) {
  busy.value = true;
  await saver.settled();
  try {
    await endAiConnection(row.id);
    rows.value = rows.value.filter((item) => item.id !== row.id);
    made.value = null;
    openId.value = null;
    confirming.value = false;
    if (said) toast(said);
  } catch (failure) {
    failed(failure, `Couldn't disconnect ${row.name}.`);
  } finally {
    busy.value = false;
  }
}

async function unfold(row: AiConnection) {
  confirming.value = false;
  openId.value = openId.value === row.id ? null : row.id;
  if (!openId.value) return;
  now.value = new Date();
  try {
    calls[row.id] = await getAiCalls(row.id);
  } catch {
    calls[row.id] ??= "failed";
  }
}

const saver = rightsSaver({
  put: putAiRights,
  read: async (id) => (await getAiConnections()).find((row) => row.id === id)?.rights,
  failed: (failure) => failed(failure, "Couldn't change what it may do."),
});
watch(() => connection.offline, (offline) => {
  if (!offline) rows.value.forEach(saver.recheck);
});
onBeforeUnmount(() => { leftSaving = leftSaving.then(saver.settled); });
</script>

<template>
  <div class="col body" data-ai>
    <p v-if="state === 'loading'" class="t-body c2 m0">Loading…</p>
    <p v-else-if="state === 'failed'" class="t-body c2 m0" role="alert">Couldn't load your connected AIs. Check your connection and try again.</p>
    <template v-else>
      <p v-if="connection.offline" class="t-body c2 m0" data-ai-offline>Changing these needs a connection.</p>

      <section v-if="made" class="col group" aria-labelledby="ai-key" data-ai-key>
        <h3 id="ai-key" class="t-bodys gtitle"><Icon name="link" :size="16" /> Your key</h3>
        <div class="col key">
          <p class="t-body c2 m0">Run this once on your computer, then ask Claude Code about your week. The key is shown only now.</p>
          <code class="well t-label cmd" data-ai-command>{{ command }}</code>
          <p v-if="copyFailed" class="t-body m0" role="alert">Couldn't copy it. Select the text and copy it yourself.</p>
        </div>
        <RightSwitches :rights="made.row.rights" :disabled="off" @tap="saver.tap(made.row, $event)" />
        <p class="t-capn c2 gnote">{{ LET_IN }}</p>
        <div class="row pair">
          <button type="button" class="btn secondary t-bodys" :disabled="off" @click="end(made.row)">Cancel</button>
          <button type="button" class="btn primary t-bodys" :disabled="busy" data-ai-copy @click="copyAndFinish">Copy and finish</button>
        </div>
      </section>

      <section v-else-if="!rows.length" class="col group intro" aria-label="Connect an AI">
        <p class="t-body c2 m0">Ask about your training and food in the AI you already use. It sees only what you allow, and saves nothing without you.</p>
        <WaysIn v-if="address" :address="address" :disabled="off" @key="make" />
        <template v-else>
          <button type="button" class="btn primary block t-bodys" :disabled="off" data-ai-make @click="make">Make a key</button>
          <p class="t-capn c2 m0">For Claude Code on your own computer.</p>
        </template>
      </section>

      <template v-else>
        <section class="col group list" aria-label="Your connected AIs">
          <div v-for="row in rows" :key="row.id" class="col" data-ai-row>
            <button type="button" class="arow" :aria-expanded="openId === row.id" @click="unfold(row)">
              <span class="disc" aria-hidden="true"><Icon name="sparkle" :size="16" /></span>
              <span class="col grow">
                <span class="t-body">{{ row.name }}</span>
                <!-- As high as its longest words while the switches show, so a tap on one moves nothing. -->
                <span class="t-capn c2 line">
                  <span v-if="openId === row.id" aria-hidden="true">{{ connectionLine({ ...row, rights: everyRight }, now) }}</span>
                  <span data-ai-line>{{ connectionLine(row, now) }}</span>
                </span>
              </span>
              <Icon name="down" :size="16" class="chev" :class="{ flip: openId === row.id }" />
            </button>
            <div v-if="openId === row.id" class="col detail">
              <div class="col">
                <RightSwitches :rights="row.rights" :disabled="off" @tap="saver.tap(row, $event)" />
              </div>
              <div class="col" data-ai-calls>
                <h3 class="t-label c2 m0">What it did</h3>
                <p v-if="!calls[row.id]" class="t-label c2 m0 call">Loading…</p>
                <p v-else-if="calls[row.id] === 'failed'" class="t-label c2 m0 call">Couldn't load it</p>
                <p v-else-if="!calls[row.id].length" class="t-label c2 m0 call">Nothing yet</p>
                <CappedList v-else tag="ul" :max-rows="5" :watch-key="calls[row.id]" class="calls">
                  <li v-for="(call, index) in (calls[row.id] as AiCall[])" :key="index" class="call t-label">
                    <Icon :name="callLine(call).icon" :size="14" class="c3" />
                    <span class="grow">{{ callLine(call).text }}</span>
                    <span class="t-capn c2 when">{{ whenLabel(call.at, now, zone) }}</span>
                  </li>
                </CappedList>
              </div>
              <div v-if="confirming" class="col confirm" role="alertdialog" aria-labelledby="ai-end" aria-describedby="ai-end-d">
                <h4 id="ai-end" class="t-bodys m0">Disconnect {{ row.name }}?</h4>
                <p id="ai-end-d" class="t-label c2 m0">{{ disconnectWords(row) }}</p>
                <div class="row cbtns">
                  <button type="button" class="btn sm secondary t-label" :disabled="off" data-ai-end @click="end(row, `Disconnected ${row.name}`)">Disconnect</button>
                  <button type="button" class="btn sm primary t-label" @click="confirming = false">Keep</button>
                </div>
              </div>
              <div v-else class="row endrow">
                <span class="t-capn c2 grow" data-ai-ends>{{ endsLine(row, now, zone) }}</span>
                <button type="button" class="btn sm secondary t-label" :disabled="off" @click="confirming = true">Disconnect</button>
              </div>
            </div>
          </div>
        </section>
        <section v-if="address && adding" class="col group intro" aria-label="Connect another">
          <WaysIn :address="address" :disabled="off" @key="make" />
        </section>
        <button v-else type="button" class="btn secondary block t-bodys" :disabled="off" data-ai-make @click="address ? (adding = true) : make()">Connect another</button>
      </template>
    </template>
  </div>
</template>

<style scoped>
.m0 { margin: 0; overflow-wrap: anywhere; }
.body { gap: var(--space-m); }
/* The same cards as Settings' own groups. */
.group { min-width: 0; padding: 14px var(--space-l) var(--space-2xs); border-radius: var(--radius-l); background: var(--color-surface-2); --btn-bg: var(--color-surface); --cap-bg: var(--color-surface-2); box-shadow: var(--d-edge); }
.gtitle { margin: 0; padding-bottom: 6px; display: flex; align-items: center; gap: var(--space-s); }
.gtitle svg { color: var(--text-secondary); flex: none; }
.gnote { margin: 0; padding: var(--space-s) 0 var(--space-m); border-top: 1px solid var(--color-border); }
.key { gap: var(--space-s); padding-bottom: var(--space-s); }
.cmd { background: var(--color-surface); font-family: ui-monospace, Menlo, monospace; overflow-wrap: anywhere; user-select: all; -webkit-user-select: all; }
.pair { gap: var(--space-s); padding-bottom: var(--space-m); flex-wrap: wrap; }
.pair > .btn { flex: 1 1 0; }
.intro { gap: var(--space-m); padding-bottom: 14px; }
.list { padding-block: var(--space-2xs); }
.list > * + * { border-top: 1px solid var(--color-border); }
.arow { min-height: 56px; width: 100%; display: flex; align-items: center; gap: var(--space-m); padding: var(--space-xs) 0; text-align: left; }
.arow .grow { min-width: 0; gap: var(--space-2xs); }
.line { display: grid; }
.line > * { grid-area: 1 / 1; }
.line > [aria-hidden] { visibility: hidden; }
.disc { background: var(--color-surface); }
.chev { flex: none; color: var(--text-tertiary); }
.chev.flip { transform: rotate(180deg); }
.detail { gap: var(--space-m); padding-bottom: var(--space-s); }
:deep(.calls) { list-style: none; margin: 0; padding: 0; }
.call { min-height: var(--control-chip); display: flex; align-items: center; gap: var(--space-s); }
.call .grow { min-width: 0; overflow-wrap: anywhere; }
.when { flex: none; font-variant-numeric: tabular-nums; }
.endrow { gap: var(--space-s); min-height: var(--control-hit); }
.confirm { gap: var(--space-s); }
.cbtns { gap: var(--space-s); flex-wrap: wrap; }
</style>
