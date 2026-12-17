<script setup lang="ts">
import { computed } from "vue";
import PopMenu, { type MenuItem, type MenuSection } from "./PopMenu.vue";
import { dayMonth, todayInZone } from "../lib/dates";
import { linkLine, shareWhat, type PlanShare } from "../lib/share";
import { deviceTimeZone } from "../state/profile";

// Share, from the link icon by × (docs/training.md → Sharing a plan): Send a link, Copy as text, and Stop the link once
// there is one. Its heading says what goes and what stays. A library page's link only opens that page: nothing is
// kept for it, so there's nothing to stop.
const props = defineProps<{ anchor: Element | null; name: string; library?: boolean; share?: PlanShare | null }>();
const emit = defineEmits<{ close: []; send: []; text: []; stop: [] }>();

const sections = computed<MenuSection[]>(() => {
  const items: MenuItem[] = [
    { id: "send", icon: "link", label: props.share ? "Send the link" : "Send a link", run: () => emit("send") },
    { id: "text", icon: "copy", label: "Copy as text", run: () => emit("text") },
  ];
  if (props.share && !props.library) items.push({ id: "stop", icon: "x", label: "Stop the link", apart: true, run: () => emit("stop") });
  return [{ items }];
});
/** "Link made 3 Dec · 2 started from it", the day where you are. */
const made = computed(() => (props.share ? linkLine(props.share, todayInZone(deviceTimeZone(), new Date(props.share.createdAt)), dayMonth) : ""));
</script>

<template>
  <PopMenu :anchor="anchor" :label="`Share ${name}`" :sections="sections" @close="emit('close')">
    <template #head>
      <div class="col mhead" data-share-head>
        <span class="t-bodys">Share {{ name }}</span>
        <span class="t-capn c2">{{ shareWhat(!!library) }}</span>
        <span v-if="made" class="t-capn c3" data-share-made>{{ made }}</span>
      </div>
    </template>
  </PopMenu>
</template>

<style scoped>
.mhead { gap: var(--space-2xs); padding: var(--space-xs) var(--space-s) var(--space-s); border-bottom: 1px solid var(--color-border); margin-bottom: var(--space-xs); }
</style>
