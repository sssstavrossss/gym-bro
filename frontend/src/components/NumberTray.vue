<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import Icon from "./Icon.vue";
import NumberKeys from "./NumberKeys.vue";
import type { NumberTrayState } from "../lib/useNumberTray";

/**
 * A row of numbers that go together, one line about the active one, and the number keys (README, *Picking a number*).
 * A tap on a number, or Next, moves the keys to it. The line keeps its height when it is empty, so moving along the row
 * never moves anything. With more numbers than fit, the row scrolls sideways to the active one.
 */
const props = defineProps<{
  tray: NumberTrayState;
  /** About the active number: what it comes to as it changes, or its hint. */
  line: string;
  lineIcon?: string;
  /** A number worth offering beside the line ("Usual 1:45"). */
  tip?: { label: string; value: number };
  /** For numbers that stay on their screen, with its own Save: Next goes round from the last to the first, and there is no Done. */
  round?: boolean;
}>();
const emit = defineEmits<{ done: [] }>();

const cells = ref<HTMLElement | null>(null);
/** The active number has the focus, so a keyboard types onto it and a screen reader reads it. */
function focusActive() {
  const cell = cells.value?.children[props.tray.at] as HTMLElement | undefined;
  cell?.focus({ preventScroll: true });
  cell?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
watch(() => props.tray.at, () => void nextTick(focusActive));
/** The number for a screen reader as it changes under the keys. Moving along the row says nothing: the focus reads that one. */
const said = ref("");
watch([() => props.tray.at, () => `${props.tray.text(props.tray.active)} ${props.tray.active.unit}`], ([at, text], [was]) => (said.value = at === was ? text : ""));
/** A tap on the number the keys are on already gives it the focus too: Safari never focuses a button by itself. */
function select(index: number) {
  props.tray.select(index);
  focusActive();
}
defineExpose({ focusActive });

const finish = computed(() => (props.tray.last && !props.round ? "Done" : null));
function next() {
  if (finish.value) emit("done");
  else props.tray.go(1);
}
</script>

<template>
  <div class="col tray" data-number-tray>
    <span class="sr-only" aria-live="polite" data-tray-said>{{ said }}</span>
    <div ref="cells" class="cells">
      <button
        v-for="(num, index) in tray.nums" :key="num.key" type="button" class="cell" :class="{ on: index === tray.at, ghost: num.value == null }" :aria-pressed="index === tray.at"
        :aria-label="`${num.name}, ${tray.text(num)} ${num.unit}${num.value == null ? ', not set' : ''}`" :data-cell-num="num.key" @click="select(index)"
      >
        <span v-if="tray.nums.length > 1" class="t-capm c2 name">{{ num.name }}</span>{{ " " }}
        <span class="value"><span class="figure">{{ tray.text(num) }}</span>{{ " " }}<span v-if="num.unit" class="t-capn c2 unit">{{ num.unit }}</span></span>
      </button>
    </div>
    <div class="row about">
      <span class="t-capn c2 grow line" aria-live="polite" data-tray-line><Icon v-if="lineIcon && line" :name="lineIcon" :size="12" />{{ line }}</span>
      <button v-if="tip" type="button" class="chip t-label" data-tray-tip @click="tray.put(tip.value)">{{ tip.label }}</button>
    </div>
    <NumberKeys :corner="tray.corner" :step="tray.stepText" :finish="finish" @key="tray.press" @step="tray.step" @next="next" />
  </div>
</template>

<style scoped>
.tray { gap: var(--space-s); font-variant-numeric: tabular-nums; }
.cells { display: flex; gap: var(--space-s); overflow-x: auto; scrollbar-width: none; }
.cells::-webkit-scrollbar { display: none; }
.cell {
  flex: 1 0 76px; min-width: max-content; display: flex; flex-direction: column; align-items: flex-start; justify-content: center; min-height: 52px; padding: var(--space-xs) var(--space-m);
  border: 0; border-radius: var(--radius-m); background: var(--color-surface-2); color: var(--text-primary); box-shadow: var(--d-sunk); text-align: left; overflow: hidden;
  -webkit-tap-highlight-color: transparent;
}
.cell.on { box-shadow: inset 0 0 0 1.5px var(--color-action); }
.cell:focus-visible { outline-offset: -2px; }
.name { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.value { display: flex; align-items: baseline; font-size: min(1.18rem, 27px); font-weight: 700; line-height: 1.2; white-space: nowrap; }
.unit { margin-left: 3px; }
.ghost .figure { color: var(--text-tertiary); }
/* As tall as the chip beside it, whether there is one or not. */
.about { flex-wrap: nowrap; align-items: center; gap: var(--space-s); min-height: var(--control-chip); }
.line { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.about .chip { flex: none; margin-block: -7px; }
</style>
