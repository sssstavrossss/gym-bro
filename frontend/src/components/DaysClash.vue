<script setup lang="ts">
import { computed } from "vue";
import { listed } from "../lib/priorities";
import { CLASH_SHORT, daysText, templateLine } from "../lib/sideBySide";
import type { DaysCheck } from "../state/sideBySide";
import Icon from "./Icon.vue";

// Under Edit plan's day picker, with other plans running (docs/training.md → Plans side by side → Days that avoid
// clashes): the first clash these days make in the usual week and days that have none, or that nothing clashes. The
// box keeps two rows' height, so a tap on a day never moves what's below.
const props = defineProps<{ check: DaysCheck | null }>();
const emit = defineEmits<{ use: [days: number[]] }>();
const first = computed(() => props.check?.clashes[0] ?? null);
const more = computed(() => ((props.check?.clashes.length ?? 0) > 1 ? `, and ${props.check!.clashes.length - 1} more` : ""));
</script>

<template>
  <div v-if="check" class="col clashbox" data-days-clash>
    <div v-if="first" class="row well clash" data-days-clash-line>
      <Icon name="alert" :size="16" class="c2 cicon" />
      <span class="col grow g2">
        <span class="t-label">{{ templateLine(first) }}</span>
        <span class="t-capn c2">{{ CLASH_SHORT[first.kind] }}{{ more }}. {{ check.suggest.length ? `${daysText(check.suggest)} has none.` : `No ${check.count} days avoid it.` }}</span>
      </span>
      <button v-if="check.suggest.length" type="button" class="btn sm secondary t-label use" data-days-clash-use @click="emit('use', [...check.suggest])">Use {{ daysText(check.suggest) }}</button>
    </div>
    <div v-else class="row well clash" data-days-clash-none>
      <Icon name="check" :size="16" class="c2 cicon" />
      <span class="col grow g2">
        <span class="t-label">No clashes with {{ listed(check.others) }}</span>
        <span class="t-capn c2">These days put no heavy legs the day before a key run.</span>
      </span>
    </div>
  </div>
</template>

<style scoped>
.clashbox { min-height: 76px; }
.clash { gap: var(--space-s); flex-wrap: nowrap; align-items: center; padding: var(--space-s) var(--space-m); }
.cicon { flex: none; }
.use { flex: none; }
</style>
