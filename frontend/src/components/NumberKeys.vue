<script setup lang="ts">
import Icon from "./Icon.vue";
import { pickers } from "../lib/pickers";
import type { Corner } from "../lib/numberKeys";

/**
 * The app's number keys (`lib/numberKeys.ts` has the rules): digits as on the food keypad, a point, ½ or 00 where the
 * number needs one, and a fourth column with one step up, one step down and a tall Next. `finish` is the last number's
 * word for it ("Done"). A press never takes the focus, so a keyboard's own keys go on working.
 */
defineProps<{ corner: Corner; step: string; finish: string | null }>();
const emit = defineEmits<{ key: [string]; step: [1 | -1]; next: [] }>();

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
const CORNER_NAMES = { ".": "Point", "½": "½, a half", "00": "00, double zero" } as const;
const left = pickers().hand === "left";
/** A digit's place: with the fourth column on the left, the digits move one to the right. */
const column = (n: number) => (left ? n + 1 : n);
</script>

<template>
  <div class="keys" :class="{ left }" role="group" aria-label="Number keys" data-number-keys @mousedown.prevent>
    <button
      v-for="(digit, index) in DIGITS" :key="digit" type="button" class="key" :style="{ gridRow: Math.floor(index / 3) + 1, gridColumn: column((index % 3) + 1) }"
      :data-key="digit" @click="emit('key', digit)"
    >{{ digit }}</button>
    <button v-if="corner" type="button" class="key" :style="{ gridRow: 4, gridColumn: column(1) }" :aria-label="CORNER_NAMES[corner]" :data-key="corner" @click="emit('key', corner)">{{ corner }}</button>
    <button type="button" class="key" :style="{ gridRow: 4, gridColumn: corner ? column(2) : `${column(1)} / span 2` }" data-key="0" @click="emit('key', '0')">0</button>
    <button type="button" class="key" :style="{ gridRow: 4, gridColumn: column(3) }" aria-label="Delete digit" data-key="⌫" @click="emit('key', '⌫')"><Icon name="back" :size="22" :sw="1.8" /></button>

    <button type="button" class="key side" style="grid-row: 1" :aria-label="`+${step}, more`" data-key="+" @click="emit('step', 1)"><i>+</i>{{ step }}</button>
    <button type="button" class="key side" style="grid-row: 2" :aria-label="`−${step}, less`" data-key="-" @click="emit('step', -1)"><i>−</i>{{ step }}</button>
    <button type="button" class="key side next" :class="{ done: finish }" style="grid-row: 3 / span 2" data-key="next" @click="emit('next')">
      <template v-if="finish"><Icon name="check" :size="16" :sw="3" />{{ finish }}</template>
      <template v-else>Next<Icon name="right" :size="16" /></template>
    </button>
  </div>
</template>

<style scoped>
.keys { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); grid-template-rows: repeat(4, var(--control-btn)); gap: var(--space-s); flex: none; touch-action: manipulation; }
.key {
  display: flex; align-items: center; justify-content: center; min-width: 0; height: 100%; padding: 0; border: 0; border-radius: var(--radius-m);
  background: var(--color-surface-2); color: var(--text-primary); box-shadow: var(--d-control); font-size: min(1.2941rem, 30px); font-weight: 600;
  font-variant-numeric: tabular-nums; -webkit-tap-highlight-color: transparent; user-select: none; -webkit-user-select: none;
}
.key:active { background: var(--color-hover); }
/* What the fourth column does is quieter than the digits, so the digits stay one block. */
.side { grid-column: 4; gap: 2px; background: transparent; color: var(--text-secondary); box-shadow: inset 0 0 0 1px var(--color-border-strong); font-size: min(1.06rem, 24px); }
.left .side { grid-column: 1; }
.side i { font-style: normal; font-weight: 500; }
.side:active { background: var(--color-surface-2); }
/* A narrow key puts the icon over its word. */
.next { flex-wrap: wrap; align-content: center; gap: var(--space-2xs); padding: 0 var(--space-xs); color: var(--text-primary); font-size: min(.94rem, 21px); }
.next.done { gap: var(--space-xs); background: var(--color-action); color: var(--color-on-action); box-shadow: none; }
</style>
