<script setup lang="ts">
import { ref } from "vue";
import Icon from "./Icon.vue";
import { copyText } from "../device/share";
import { claudeLink } from "../lib/connect";
import { toast, toastError } from "../ui";

/** The ways to connect an AI (README → Connected AIs): Claude in one tap, another one by its address, or a key. */
const props = defineProps<{ address: string; disabled: boolean }>();
defineEmits<{ key: [] }>();
const pasting = ref(false);

async function copy() {
  if (await copyText(props.address)) toast("Copied · paste it in the other AI");
  else toastError("Couldn't copy it. Select the address and copy it yourself.");
}
</script>

<template>
  <div class="col ways" data-ai-ways>
    <a class="btn primary block t-bodys" :href="claudeLink(address)" target="_blank" rel="noopener noreferrer">Connect Claude</a>
    <div class="col">
      <button type="button" class="way" :aria-expanded="pasting" @click="pasting = !pasting">
        <span class="col grow"><span class="t-body">Another AI</span><span class="t-capn c2">Paste Gym Bro's address into it</span></span>
        <Icon name="down" :size="16" class="c3 chev" :class="{ flip: pasting }" />
      </button>
      <div v-if="pasting" class="row paste">
        <code class="well t-label grow" data-ai-address>{{ address }}</code>
        <button type="button" class="btn sm secondary t-label" @click="copy"><Icon name="copy" :size="14" /> Copy</button>
      </div>
      <button type="button" class="way" :disabled="disabled" data-ai-make @click="$emit('key')">
        <span class="col grow"><span class="t-body">Claude Code</span><span class="t-capn c2">Make a key, for your own computer</span></span>
        <Icon name="right" :size="16" class="c3" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.ways { gap: var(--space-s); }
.way { width: 100%; min-height: 52px; display: flex; align-items: center; gap: var(--space-m); text-align: left; }
.way .grow { min-width: 0; }
.way:not(:first-child) { border-top: 1px solid var(--color-border); }
.way:disabled { opacity: .35; cursor: default; }
.chev.flip { transform: rotate(180deg); }
.paste { gap: var(--space-s); padding-bottom: var(--space-s); }
.paste code { min-width: 0; background: var(--color-surface); font-family: ui-monospace, Menlo, monospace; overflow-wrap: anywhere; user-select: all; -webkit-user-select: all; }
</style>
