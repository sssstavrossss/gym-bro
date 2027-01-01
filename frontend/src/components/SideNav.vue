<script setup lang="ts">
import { computed } from "vue";
import { useRoute } from "vue-router";
import AccuracyDot from "./AccuracyDot.vue";
import Icon from "./Icon.vue";
import { int } from "../lib/format";
import { dayInView, dayTotals } from "../state/log";
import { profile, weightCaption } from "../state/profile";
import { inbox } from "../state/inbox";
import { openFood, openWeight } from "../ui";

const route = useRoute();
const items = [
  { to: "/today", label: "Today", icon: "sun" },
  { to: "/train", label: "Train", icon: "dumbbell" },
  { to: "/progress", label: "Progress", icon: "cal" },
  { to: "/profile", label: "Profile", icon: "user" },
];
const active = (to: string) => route.path === to || route.path.startsWith(to + "/");
const weight = computed(() => weightCaption(profile.weight));
const eaten = computed(() => {
  const totals = dayTotals();
  const target = profile.targets?.kcal;
  return target == null ? `Eaten ${int(totals.kcal)}` : `Eaten ${int(totals.kcal)} / ${int(target)}`;
});
</script>

<template>
  <aside class="side">
    <div class="brand row">
      <span class="mark" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M9 16h14M6 12v8M26 12v8M11 9v14M21 9v14" /></svg></span>
      <span class="t-head">Gym Bro</span>
    </div>

    <button type="button" class="add row" @click="openFood('search', route.path.startsWith('/log') || route.path.startsWith('/today') ? dayInView() || undefined : undefined)">
      <Icon name="plus" :size="18" :sw="2.6" /><span class="t-bodys grow">Add food</span><kbd>N</kbd>
    </button>
    <button type="button" class="add2 row" @click="openWeight">
      <Icon name="scale" :size="18" /><span class="t-bodys grow">Log weight</span><kbd>W</kbd>
    </button>

    <nav class="nav col" aria-label="Main">
      <RouterLink v-for="i in items" :key="i.to" :to="i.to" class="item row" :class="{ on: active(i.to) }" :aria-current="active(i.to) ? 'page' : undefined">
        <span class="ic"><Icon :name="i.icon" :size="20" /><span v-if="i.to === '/profile' && inbox.badge > 0" class="bullet" aria-hidden="true" /></span><span class="t-bodys">{{ i.label }}</span><span v-if="i.to === '/profile' && inbox.badge > 0" class="sr-only">Unread</span>
      </RouterLink>
    </nav>

    <span class="grow" />
    <div class="glance col">
      <span class="row gap">
        <span class="t-label c2">{{ weight.low ? "Trend" : weight.label }}</span>
        <AccuracyDot v-if="weight.low" />
      </span>
      <span class="t-head">{{ weight.value }}</span>
      <span v-if="weight.note" class="t-label c2">{{ weight.note }}</span>
      <span class="t-label c2">{{ eaten }}</span>
    </div>
    <p class="keys t-label c2" aria-label="N or slash add food. Q quick add. W weight. Escape close.">
      <span class="chunk"><kbd>N</kbd><span>or</span><kbd>/</kbd><span>add food</span></span>
      <span class="chunk"><kbd>Q</kbd><span>quick add</span></span>
      <span class="chunk"><kbd>W</kbd><span>weight</span></span>
      <span class="chunk"><kbd>Esc</kbd><span>close</span></span>
    </p>
  </aside>
</template>

<style scoped>
.side { position: absolute; top: 0; bottom: 0; left: 0; width: 240px; z-index: 20; display: flex; flex-direction: column; gap: var(--space-m); padding: var(--space-xl) var(--space-screen) var(--space-xl); background: var(--color-bg); border-right: 1px solid var(--color-border); }
.brand { gap: var(--space-m); padding: 0 var(--space-s) var(--space-l); }
.mark { width: 30px; height: 30px; border-radius: var(--radius-s); background: var(--color-action); color: var(--color-on-action); display: flex; align-items: center; justify-content: center; }
.add, .add2 { height: 44px; border-radius: var(--radius-pill); padding: 0 var(--space-l) 0 var(--space-l); gap: var(--space-m); text-align: left; }
.add { background: var(--color-action); color: var(--color-on-action); }
.add2 { background: var(--color-surface-2); }
kbd { font: 600 11px/1 Inter, sans-serif; padding: var(--space-2xs) var(--space-s); border-radius: var(--radius-xs); border: 1px solid currentColor; color: inherit; }
.nav { gap: var(--space-2xs); margin-top: var(--space-l); }
.item { height: 44px; padding: 0 var(--space-m); gap: var(--space-m); border-radius: var(--radius-m); color: var(--text-secondary); text-decoration: none; }
.ic { position: relative; display: inline-flex; }
.bullet { position: absolute; top: 0; right: 0; width: 8px; height: 8px; border-radius: 50%; background: var(--text-primary); }
.item.on { background: var(--color-surface); color: var(--text-primary); }
.glance { gap: var(--space-s); padding: var(--space-m); border-radius: var(--radius-m); background: var(--color-surface); }
.gap { gap: var(--space-s); }
.keys {
  display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-m);
  margin: 0; padding: 0; line-height: 1;
}
.chunk { display: inline-flex; align-items: center; gap: var(--space-m); white-space: nowrap; }
.keys kbd {
  display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box;
  min-width: 1.6em; min-height: 1.6em; padding: var(--space-2xs) var(--space-s); line-height: 1;
}
</style>
