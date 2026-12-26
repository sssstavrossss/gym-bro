<script setup lang="ts">
import { computed, ref } from "vue";
import Icon from "./Icon.vue";
import PopMenu, { type MenuSection } from "./PopMenu.vue";
import { markWholeSelection } from "../lib/quickEntry";
import { keyboardEntry } from "../lib/viewport";

/**
 * The amount screen's layout. The page holds what you read: the name, then the nutrient card, both
 * low on the screen, right above the tray. The tray stays at the bottom of the sheet with everything
 * you tap, by the thumb: a box with the amount in large type and its unit, the tape when the screen
 * has one (`tape` slot), the quick amounts and the buttons. On a touch screen a tap anywhere on the box
 * opens the number keys (the screen asks for them with `pick`) unless the screen has a tape or keypad instead
 * (`pickable` false); with a keyboard the amount is a field. `box-end` sits at the box's right end (a food's
 * Keypad | Tape switch). The unit word opens a menu of the units.
 * When the page is taller than the room above the tray (a small phone, large text), the page scrolls
 * and the tray stays. Logging a food, adding an ingredient and logging a recipe all use it. The
 * state stays with the screen that shows it.
 */
export interface AmountUnit {
  id: string;
  label: string;
  /** At the end of its row in the menu, quieter: "56 g". */
  detail?: string;
  on: boolean;
}
export interface AmountChip {
  id: string;
  label: string;
  /** Quieter, after the label: "56 g", "last time". */
  detail?: string;
  /** The amount shown is this chip's. */
  on?: boolean;
  /** Before the label, for a chip that does rather than sets ("+ Serving"). */
  icon?: string;
}
/** A row under the units in the unit menu: "Add a serving". */
export interface AmountUnitAction {
  id: string;
  icon: string;
  label: string;
}

const props = withDefaults(defineProps<{
  title: string;
  amountText: string;
  /** The field's name for a screen reader: "Amount in g". */
  fieldLabel: string;
  unitWord: string;
  units: readonly AmountUnit[];
  unitsLabel: string;
  unitActions?: readonly AmountUnitAction[];
  chips: readonly AmountChip[];
  /** False when the tape picks the amount: on a touch screen the box is then only the number, not a button. */
  pickable?: boolean;
}>(), { unitActions: () => [], pickable: true });
const emit = defineEmits<{
  input: [event: Event];
  focus: [event: FocusEvent];
  submit: [];
  unit: [id: string];
  unitAction: [id: string];
  chip: [id: string];
  /** The amount was tapped on a touch screen: open the number keys from it. */
  pick: [from: Element];
}>();

const field = ref<HTMLInputElement | null>(null);
const figure = ref<HTMLButtonElement | null>(null);
defineExpose({ field });

/** A tap anywhere on the box is a tap on the amount; the unit word has its own menu. */
function tapBox() {
  if (field.value) field.value.focus();
  else if (figure.value && props.pickable) emit("pick", figure.value);
}

// The unit word is a menu when there is something to choose: another unit, or Add a serving.
const hasMenu = computed(() => props.units.length > 1 || props.unitActions.length > 0);
const menuAt = ref<Element | null>(null);
const menu = computed<MenuSection[]>(() => [{
  title: props.unitsLabel,
  items: [
    ...props.units.map((choice) => ({ id: choice.id, checked: choice.on, label: choice.label, value: choice.detail, run: () => emit("unit", choice.id) })),
    ...props.unitActions.map((action, i) => ({ id: action.id, icon: action.icon, label: action.label, apart: i === 0 && props.units.length > 0, run: () => emit("unitAction", action.id) })),
  ],
}]);
</script>

<template>
  <div class="amount-screen">
    <div class="page">
      <div class="col lead">
        <h3 class="t-head dname">{{ title }}</h3>
        <span class="row gap6 t-label c2 meta"><slot name="meta" /></span>
        <slot name="notice" />
      </div>
      <div class="preview" aria-live="polite">
        <slot name="card" />
      </div>
      <slot name="extra" />
    </div>
    <div class="tray" data-amount-tray data-toast-floor>
      <slot name="alerts" />
      <!-- The number and its unit, and on the right what it comes to. The whole box opens the number keys. -->
      <div class="amount-box" :class="{ tap: !keyboardEntry && pickable }" data-amount-box @click="tapBox">
        <div class="base">
          <!-- The mirror sizes the field to its digits, so the unit sits right after the number. -->
          <span v-if="keyboardEntry" class="autosize">
            <span class="mirror fig" aria-hidden="true">{{ amountText || "0" }}</span>
            <input ref="field" v-autofocus :value="amountText" data-replace="1" class="fig ginput" size="1" inputmode="decimal" autocomplete="off" :aria-label="fieldLabel"
              @beforeinput="markWholeSelection" @focus="emit('focus', $event)" @input="emit('input', $event)" @keydown.enter.prevent="emit('submit')" />
          </span>
          <span v-else-if="!pickable" class="fig gpick tnum" data-amount-pick>{{ amountText || "0" }}</span>
          <button
            v-else ref="figure" type="button" class="fig gpick tnum" :aria-label="`${fieldLabel}, ${amountText || '0'}, change`" data-amount-pick
            @click.stop="emit('pick', $event.currentTarget as Element)"
          >{{ amountText || "0" }}</button>
          <button
            v-if="hasMenu" type="button" class="unitpick t-head" aria-haspopup="menu" :aria-expanded="Boolean(menuAt)" :aria-label="`${unitsLabel}, ${unitWord}, change`" data-amount-unit
            @click.stop="menuAt = $event.currentTarget as Element"
          >{{ unitWord }}<Icon name="down" :size="16" /></button>
          <span v-else class="t-head c2 unitword">{{ unitWord }}</span>
        </div>
        <span class="t-capn c2 subline" aria-live="polite" data-amount-size><slot name="subline" /></span>
        <slot name="box-end" />
      </div>
      <slot name="tape" />
      <!-- One line that scrolls sideways when long serving names or large text don't fit. -->
      <div v-if="chips.length" class="row chips" role="group" aria-label="Quick amounts">
        <button
          v-for="chip in chips" :key="chip.id" type="button" class="chip t-label" :class="{ on: chip.on, act: chip.icon }" :aria-pressed="chip.icon ? undefined : Boolean(chip.on)"
          @click="emit('chip', chip.id)"
        ><Icon v-if="chip.icon" :name="chip.icon" :size="14" /><span>{{ chip.label }}</span><span v-if="chip.detail" class="cdet">{{ chip.detail }}</span></button>
      </div>
      <!-- With a keyboard: what Enter and Esc do. -->
      <p v-if="keyboardEntry" class="t-capn c3 khint keyhint"><slot name="hint" /></p>
      <slot name="note" />
      <div class="row gap8 actions">
        <slot name="actions" />
      </div>
    </div>
    <PopMenu :anchor="menuAt" :label="unitsLabel" :sections="menu" @close="menuAt = null" />
  </div>
</template>

<style scoped>
/* Its own class: a parent's scoped `.body` would also reach this root and change the gap. */
.amount-screen { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
.page { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; display: flex; flex-direction: column; gap: var(--space-s); padding-bottom: var(--space-m); }
/* The same line and spacing as a sheet's footer. */
.tray { flex: none; display: flex; flex-direction: column; gap: var(--space-m); padding-top: var(--space-m); border-top: 1px solid var(--color-border); }
.gap6, .gap8 { gap: var(--space-s); }
.lead { gap: 0; }
/* The name and card sit low, right above the tray; the room left over goes under the header. */
.page > .lead { margin-top: auto; }
.lead .meta { flex-wrap: nowrap; max-width: 100%; }
.dname { margin: 0; overflow-wrap: anywhere; font-size: max(16px, 0.8824rem); line-height: 1.1; }

.amount-box {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  column-gap: var(--space-s); row-gap: 0;
  padding: var(--space-s) var(--space-m); border-radius: var(--radius-l); background: var(--color-surface-2);
  box-shadow: var(--d-sunk); cursor: text;
}
/* On a touch screen the box is one button: it presses as one, but not while the unit is the one pressed. */
.amount-box.tap { cursor: pointer; -webkit-tap-highlight-color: transparent; transition: background-color .12s; }
.amount-box.tap:active:not(:has(.unitpick:active)) { background: var(--color-hover); }
.base { min-width: 0; max-width: 100%; display: flex; align-items: baseline; column-gap: var(--space-xs); }
.autosize { display: inline-grid; min-height: 44px; min-width: 0; max-width: 100%; }
.autosize > * { grid-area: 1 / 1; }
/* The Weight sheet's big number, a little smaller so the name and card keep their room. */
.fig { font-size: min(2.6rem, 46px); line-height: 1.1; font-weight: 700; letter-spacing: -0.03em; }
.mirror { visibility: hidden; white-space: pre; padding-right: 0.08em; }
/* On a touch screen the number is a button that opens the number keys, as big as the field it replaces. */
.gpick { min-height: 44px; padding: 0 var(--space-xs); margin-left: calc(-1 * var(--space-xs)); border: 0; border-radius: var(--radius-m); background: none; color: var(--text-primary); white-space: nowrap; }
.tnum { font-variant-numeric: tabular-nums; }
.ginput { width: 0; min-width: 100%; background: transparent; border: 0; outline: 0; padding: 0; caret-color: var(--text-primary); }
.unitword, .unitpick { font-size: max(16px, 0.8824rem); line-height: 1.1; }
/* The unit word with a ▾: a menu of the units, 44px tall like the number beside it. */
.unitpick {
  display: inline-flex; align-items: center; gap: 2px; min-height: 44px; min-width: 0; padding: 0 var(--space-xs);
  border: 0; border-radius: var(--radius-m); background: none; color: var(--text-secondary); white-space: nowrap;
}
.unitpick:active { background: var(--color-hover); }
.subline { text-align: right; margin-left: auto; }
.subline:empty { display: none; }

.preview { display: flex; flex-direction: column; height: var(--nutrient-card-height); padding: var(--space-box) var(--space-box) 0; border-radius: var(--radius-l); background: var(--color-surface-2); flex: none; width: 100%; align-self: stretch; box-sizing: border-box; box-shadow: var(--d-edge); }

/* Edge to edge, so a chip that doesn't fit shows it scrolls. Equal widths when they all fit.
   `.tray` outranks the large-text rule that lets every `.row` wrap. */
.tray .chips {
  flex-wrap: nowrap; gap: var(--space-xs); overflow-x: auto; scrollbar-width: none; overscroll-behavior-x: contain;
  margin-inline: calc(-1 * var(--space-screen)); padding-inline: var(--space-screen);
}
.chips::-webkit-scrollbar { display: none; }
.chips .chip { flex: 1 0 auto; justify-content: center; white-space: nowrap; gap: var(--space-xs); }
/* A size's weight or "last time", quieter after the label. */
.chips .cdet { color: var(--text-secondary); font-weight: 400; }
.chips .chip.on .cdet { color: inherit; opacity: .75; }
.chips .chip.act { flex: none; }
/* The number alone (the tape picks it): the same size and place as the button it replaces. */
span.gpick { display: inline-flex; align-items: center; }
.khint { margin: 0; text-align: center; }
.actions { flex: none; flex-wrap: wrap; }
/* Copy, Delete and Save share one row: each keeps 12px either side of its label, and Save takes
   the rest at its own text width. Only when even that doesn't fit (very narrow, large text) does Save wrap. */
.actions :slotted(.btn) { padding-inline: var(--space-m); }
.actions :slotted(.btn.primary) { width: auto; flex: 1 1 auto; min-width: 0; }
/* The name, amount and unit stay near the default size so the largest text cannot cover them. */
html.dt-xl .dname { font-size: 22px; line-height: 1.15; overflow-wrap: normal; }
html.dt-xl .unitword { font-size: 18px; }
html.dt-xl .lead .meta { flex-wrap: wrap; }
/* Type inside the card stays near the default size. Value columns stay narrow
   enough that "Added sugars" stays on one line. */
html.dt-xl .preview :deep(.heads),
html.dt-xl .preview :deep(.list.paired .nrow) { grid-template-columns: minmax(max-content, 1fr) 72px 72px; }
html.dt-xl .preview :deep(.heads.pcts),
html.dt-xl .preview :deep(.list.paired.pcts .nrow) { grid-template-columns: minmax(max-content, 1fr) 64px 40px 72px; }
html.dt-xl .preview :deep(.name) { white-space: nowrap; overflow: visible; text-overflow: clip; }
</style>
