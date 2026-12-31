<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import Icon from "./Icon.vue";
import NumberKeys from "./NumberKeys.vue";
import type { KeyNumber } from "../lib/numberKeys";
import type { NumberTrayState } from "../lib/useNumberTray";

/**
 * A row of numbers that go together, one line about the active one, and the number keys (README, *Picking a number*).
 * A tap on a number, or Next, moves the keys to it. The line keeps its height when it is empty, so moving along the row
 * never moves anything. With more numbers than fit, the row scrolls sideways to the active one.
 */
const props = defineProps<{
  tray: NumberTrayState;
  /** About the active number: what it comes to as it changes, or its hint. Left out, the tray has no line. */
  line?: string;
  lineIcon?: string;
  /** A number worth offering beside the line ("Usual 1:45"). */
  tip?: { label: string; value: number };
  /** For numbers that stay on their screen, with its own Save: Next goes round from the last to the first, and there is no Done. One number alone has a tall + and − in place of Next. */
  round?: boolean;
  /**
   * For a tray that a number in a form opens (`useFormKeys`): it has a ⌄ that puts it away. "one" shows only the number
   * the keys are on, where the form's own fields are the row.
   */
  form?: "row" | "one";
}>();
const emit = defineEmits<{ done: [] }>();

const cells = ref<HTMLElement | null>(null);
/**
 * The active number has the focus, so a keyboard types onto it and a screen reader reads it. Only the row scrolls to it:
 * `scrollIntoView` would scroll the whole app to keys that are still on their way up.
 */
function focusActive() {
  const row = cells.value;
  const cell = row?.children[props.form === "one" ? 0 : props.tray.at] as HTMLElement | undefined;
  if (!row || !cell) return;
  cell.focus({ preventScroll: true });
  const [space, spot] = [row.getBoundingClientRect(), cell.getBoundingClientRect()];
  row.scrollLeft += Math.min(0, spot.left - space.left) || Math.max(0, spot.right - space.right);
}
watch(() => props.tray.at, () => void nextTick(focusActive));
onMounted(() => {
  if (props.form) focusActive();
});
/**
 * The number for a screen reader as it changes under the keys. Moving along the row says nothing: the focus reads that
 * one. With only the active number shown the focus stays where it is, so the move is said.
 */
const said = ref("");
watch([() => props.tray.at, () => `${props.tray.text(props.tray.active)} ${props.tray.active.unit}`], ([at, text], [was]) => {
  said.value = at === was ? text : props.form === "one" ? `${spoken(props.tray.active)}, ${text}${props.tray.active.value == null ? ", not set" : ""}` : "";
});
const spoken = (num: KeyNumber) => num.spoken ?? num.name;
/** A number in the words and the order it shows them, so speech control finds it by what is on the screen. */
const words = (num: KeyNumber) =>
  [num.name, num.note, `${props.tray.text(num)} ${num.unit}`.trim(), num.spoken, num.value == null && "not set"].filter(Boolean).join(", ");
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
    <div class="row numbers">
      <div v-if="form === 'one'" ref="cells" class="grow only">
        <button type="button" class="now" :aria-label="words(tray.active)" :data-cell-num="tray.active.key" @click="select(tray.at)">
          <span class="t-bodys cut">{{ tray.active.name }}&nbsp;</span>
          <span class="t-bodys" :class="{ c3: tray.active.value == null }">{{ tray.text(tray.active) }}{{ tray.active.unit && `\u00a0${tray.active.unit}` }}</span>
        </button>
        <span class="t-capn c2 cut" aria-live="polite" data-tray-line>{{ line }}</span>
      </div>
      <div v-else ref="cells" class="cells grow" :class="{ beside: form }">
        <button
          v-for="(num, index) in tray.nums" :key="num.key" type="button" class="cell" :class="{ on: index === tray.at, ghost: num.value == null }" :aria-pressed="index === tray.at"
          :aria-label="words(num)" :data-cell-num="num.key" @click="select(index)"
        >
          <span v-if="round || tray.nums.length > 1" class="t-capm c2 head"><span class="name">{{ num.name }}</span>{{ " " }}<span v-if="num.note" class="c3 note"><span>{{ num.note }}</span></span></span>{{ " " }}
          <span class="value"><span class="figure">{{ tray.text(num) }}</span>{{ " " }}<span v-if="num.unit" class="t-capn c2 unit">{{ num.unit }}</span></span>
        </button>
      </div>
      <button v-if="form" type="button" class="cbtn" aria-label="Hide the keys" data-tray-hide @click="emit('done')"><Icon name="down" :size="18" /></button>
    </div>
    <div v-if="form !== 'one' && line !== undefined" class="row about">
      <span class="t-capn c2 grow line" aria-live="polite" data-tray-line><Icon v-if="lineIcon && line" :name="lineIcon" :size="12" />{{ line }}</span>
      <button v-if="tip" type="button" class="chip t-label" data-tray-tip @click="tray.put(tip.value)">{{ tip.label }}</button>
    </div>
    <NumberKeys :corner="tray.corner" :step="tray.stepText" :side="round && tray.nums.length === 1 ? 'single' : 'row'" :finish="finish" @key="tray.press" @step="tray.step" @next="next" />
  </div>
</template>

<style scoped>
.tray { gap: var(--space-s); font-variant-numeric: tabular-nums; }
.numbers { flex-wrap: nowrap; align-items: center; gap: var(--space-s); }
.cells { display: flex; gap: var(--space-s); min-width: 0; overflow-x: auto; scrollbar-width: none; }
.cells::-webkit-scrollbar { display: none; }
.cell {
  flex: 1 0 76px; min-width: max-content; display: flex; flex-direction: column; align-items: flex-start; justify-content: center; min-height: 52px; padding: var(--space-xs) var(--space-m);
  border: 0; border-radius: var(--radius-m); background: var(--color-surface-2); color: var(--text-primary); box-shadow: var(--d-sunk); text-align: left; overflow: hidden;
  -webkit-tap-highlight-color: transparent;
}
/* Beside ⌄ the plan's four numbers still fit on a phone, "10:00" of rest included. */
.beside .cell { flex-basis: 60px; padding-inline: var(--space-s); }
.cell.on { box-shadow: inset 0 0 0 1.5px var(--color-action); }
.cell:focus-visible { outline-offset: -2px; }
/* The number the keys are on, and under it what it comes to. The line keeps its height when it is empty. */
.only { display: flex; flex-direction: column; min-width: 0; }
.only .now { display: flex; min-width: 0; min-height: 24px; padding: 0; border: 0; background: none; color: var(--text-primary); text-align: left; white-space: nowrap; }
.only > .cut { min-height: 1.4em; }
.cut { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.head { display: flex; align-self: stretch; min-width: 0; white-space: nowrap; }
.name { flex: none; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
/*
 * No width of its own, so the cells stay as even as their numbers let them. One that doesn't fit wraps under the empty
 * start of its line, out of sight: cut short, "last 102.5" would read as "last 1".
 */
.note { display: flex; flex: 1 1 auto; flex-wrap: wrap; align-content: flex-start; width: 0; height: 1lh; overflow: hidden; }
.note::before { content: ""; height: 1lh; }
.note span::before { content: "\00a0· "; }
.value { display: flex; align-items: baseline; font-size: min(1.18rem, 27px); font-weight: 700; line-height: 1.2; white-space: nowrap; }
.unit { margin-left: 3px; }
.ghost .figure { color: var(--text-tertiary); }
/* As tall as the chip beside it, whether there is one or not. */
.about { flex-wrap: nowrap; align-items: center; gap: var(--space-s); min-height: var(--control-chip); }
.line { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.about .chip { flex: none; margin-block: -7px; }
</style>
