<script setup lang="ts">
import { nextTick, ref } from "vue";
import Icon from "./Icon.vue";
import SwitchRow from "./SwitchRow.vue";
import type { PageRow } from "../lib/cardPages";
import { stepIndex } from "../lib/reorder";
import { useRowDrag } from "../lib/rowDrag";

/**
 * A card's pages, or one group of them, in the pages sheet (CardPagesSheet): a switch a page and a grip to move it
 * within this list. Drag a row by its handle, or press and hold the row; the handle also moves with ↑ and ↓. The
 * locked page moves but stays on.
 */
const props = defineProps<{
  rows: readonly PageRow[];
  shown: (id: string) => boolean;
  locked?: string;
}>();
const emit = defineEmits<{
  toggle: [id: string];
  /** Move a page to a place in this list; `said` is what a screen reader hears. */
  place: [id: string, to: number];
  said: [text: string];
}>();

const list = ref<HTMLElement | null>(null);
const { drag, settling, onGrip, onRowDown, onMove, onUp, onCancel, offset, wasHeld } = useRowDrag({
  list,
  selector: "[data-page-row]",
  drop(from, to) {
    const row = props.rows[from];
    emit("place", row.id, to);
    announce(row.title, to);
  },
});

function flip(id: string) {
  // The press that picked a row up isn't a tap on its switch.
  if (wasHeld()) return;
  emit("toggle", id);
}
function announce(name: string, index: number) {
  emit("said", `${name}, ${index + 1} of ${props.rows.length}`);
}
async function onGripKey(event: KeyboardEvent, index: number) {
  const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
  if (!step) return;
  event.preventDefault();
  const to = stepIndex(index, step, props.rows.length);
  if (to === index) return;
  const row = props.rows[index];
  emit("place", row.id, to);
  announce(row.title, to);
  await nextTick();
  list.value?.querySelector<HTMLElement>(`[data-page-row="${row.id}"] [data-page-grip]`)?.focus();
}
</script>

<template>
  <div
    ref="list"
    class="col drag-list"
    :class="{ dragging: drag, settling }"
    @pointermove="onMove"
    @pointerup="onUp"
    @pointercancel="onCancel"
  >
    <div
      v-for="(row, index) in rows"
      :key="row.id"
      class="drag-line drag-row"
      :class="{ off: !shown(row.id) && row.id !== locked, lifted: drag?.from === index }"
      :style="{ transform: offset(index) ? `translateY(${offset(index)}px)` : undefined }"
      :data-page-row="row.id"
      @pointerdown="onRowDown($event, index)"
      @contextmenu.prevent
    >
      <button
        type="button"
        class="grip"
        :aria-label="`Move ${row.title}, ${index + 1} of ${rows.length}`"
        aria-keyshortcuts="ArrowUp ArrowDown"
        data-grip
        data-page-grip
        @pointerdown="onGrip($event, index)"
        @keydown="onGripKey($event, index)"
      >
        <Icon name="grip" :size="20" />
      </button>
      <SwitchRow
        class="grow"
        :title="row.title"
        :caption="row.caption"
        :on="shown(row.id)"
        :locked="row.id === locked"
        :data-page-switch="row.id"
        @toggle="flip(row.id)"
      />
    </div>
  </div>
</template>

<style scoped>
/* Off pages keep their place, a step dimmer, so the swipe order reads at a glance. */
.drag-row.off :deep(.col) { opacity: .55; }
</style>
