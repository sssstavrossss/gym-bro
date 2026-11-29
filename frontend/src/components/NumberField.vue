<script lang="ts">
import type { DialField } from "../ui";

/** A form's number that can join a row on the wheel: where it is on the page, and its wheel. */
interface Member { el: () => HTMLElement | null; field: () => DialField }
/** The numbers on show, by the row (`group`) each is in. */
const rows = new Map<string, Set<Member>>();
</script>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { dialSpec, type DialId } from "../lib/dial";
import { parseDecimal } from "../lib/numbers";
import { keyboardEntry } from "../lib/viewport";
import { openDialRow } from "../ui";

/**
 * A number in a form (Profile, Setup, the food editor). With a mouse or trackpad it is a text field; on a touch screen it
 * is a button that opens the number wheel (README, *Picking a number*), so the phone's own number pad never comes up.
 * The class the form gives it lands on either one. `commit` comes when a value is done: the field's blur, or the wheel's ✓.
 *
 * Numbers that go together share a `group`, which is the wheel's title for them ("About you"): a tap on one opens the
 * wheel on it with the others on show a ‹ › or a swipe away, in the order they sit on the page, each called by its
 * `short` name ("Height 180"). ✓ keeps each one changed or looked at, each with its own `commit`.
 */
const props = withDefaults(
  defineProps<{
    modelValue: string;
    /** The wheel's preset. */
    dial: DialId;
    /** What the wheel and a screen reader call it: "Birth year", "Height in centimetres". */
    label: string;
    placeholder?: string;
    hint?: string;
    min?: number;
    max?: number;
    /** The wheel's unit word, when it isn't the preset's. */
    unit?: string;
    live?: (value: number) => string;
    /** How a picked number goes into the form, when not as it reads ("2.0" for protein). */
    format?: (value: number) => string;
    inputmode?: "decimal" | "numeric";
    maxlength?: number;
    autofocus?: boolean;
    invalid?: boolean;
    /** The row on the wheel it joins, and that row's title: "About you". */
    group?: string;
    /** Its name on the ‹ › beside it in the row: "Height". */
    short?: string;
  }>(),
  { group: undefined, short: undefined, placeholder: "", hint: undefined, min: undefined, max: undefined, unit: undefined, live: undefined, format: undefined, inputmode: "decimal", maxlength: undefined, autofocus: false, invalid: false },
);
const emit = defineEmits<{ "update:modelValue": [value: string]; commit: [] }>();

const button = ref<HTMLElement | null>(null);

function field(): DialField {
  const spec = dialSpec(props.dial, {
    label: props.label,
    hint: props.hint,
    value: parseDecimal(props.modelValue),
    min: props.min,
    max: props.max,
    unit: props.unit,
    live: props.live,
  });
  return {
    name: props.short ?? props.label,
    spec,
    save: (value) => {
      emit("update:modelValue", props.format ? props.format(value) : String(value));
      emit("commit");
    },
  };
}
const me: Member = { el: () => button.value, field };
// It is in its row while it is on the page (a form's step or section shown), and moves when its group does.
let joined: string | undefined;
function join(group: string | undefined) {
  if (joined) rows.get(joined)?.delete(me);
  joined = group;
  if (joined) rows.set(joined, (rows.get(joined) ?? new Set()).add(me));
}
onMounted(() => join(props.group));
watch(() => props.group, join);
onBeforeUnmount(() => join(undefined));

/** Its row: the numbers in its group that show, in their order on the page. */
function row(): Member[] {
  const members = [...(joined ? rows.get(joined) ?? [] : [])].filter((each) => {
    const el = each.el();
    return el?.isConnected && el.getClientRects().length > 0;
  });
  if (!members.includes(me)) return [me];
  return members.sort((a, b) => (a.el()!.compareDocumentPosition(b.el()!) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}

function pick(event: MouseEvent) {
  const members = row();
  const fields = members.map((each) => each.field());
  const title = members.length > 1 && props.group ? props.group : props.label;
  openDialRow(title, fields, members.indexOf(me), event.currentTarget as Element);
}
</script>

<template>
  <input
    v-if="keyboardEntry" v-autofocus="autofocus" :value="modelValue" type="text" :inputmode="inputmode" :maxlength="maxlength" autocomplete="off"
    :aria-label="label" :placeholder="placeholder" :aria-invalid="invalid || undefined"
    @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)" @blur="emit('commit')"
  />
  <button
    v-else ref="button" type="button" class="npick" :class="{ hinted: !modelValue }" :aria-label="`${label}, ${modelValue || 'not set'}, change`" :aria-invalid="invalid || undefined"
    data-number-pick @click="pick"
  >{{ modelValue || placeholder || "–" }}</button>
</template>

<style scoped>
/* Takes the field's place and its type; the form's own class sets the width and alignment. */
.npick { min-height: 44px; color: var(--text-primary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.npick.hinted { color: var(--text-tertiary); }
.npick:active { opacity: .7; }
</style>
