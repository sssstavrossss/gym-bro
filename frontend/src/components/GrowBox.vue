<script setup lang="ts">
// A box of words that sits by the thumb, over the button that sends it, and grows upward as you write: Describe a
// workout, Import a recipe and Import a plan. It starts three lines tall and stops growing at about half a phone's
// height, then scrolls. Describe a meal has its own box (DescribeBox) for the photo beside the words. Import a plan puts
// its photos or PDF above the words (slot `above`) and its Add button under them (slot `below`).

withDefaults(
  defineProps<{
    placeholder: string;
    /** The field's name for screen readers ("What you did"). */
    label: string;
    maxlength: number;
    /** Take focus on mount: writing is what the screen is for. The opening tap primes the keyboard (ui.ts). */
    focus?: boolean;
    disabled?: boolean;
    /** The keyboard's return key: "go" where Enter sends, "enter" where it is a new line. */
    enterkeyhint?: "go" | "enter";
  }>(),
  { focus: false, disabled: false, enterkeyhint: "enter" },
);

const text = defineModel<string>({ required: true });
const emit = defineEmits<{ keydown: [event: KeyboardEvent] }>();
const slots = defineSlots<{ above?: () => unknown; below?: () => unknown }>();
</script>

<template>
  <div class="field gbox" :class="{ stacked: slots.above || slots.below }">
    <slot name="above" />
    <!-- A hidden copy of the words sizes the box, so every line shows (the autosize grid of DescribeBox). -->
    <div class="autosize t-body">
      <span class="mirror" aria-hidden="true">{{ (text || placeholder) + " " }}</span>
      <textarea
        v-model="text"
        v-autofocus="focus"
        :data-no-autofocus="focus ? undefined : ''"
        rows="1"
        :maxlength="maxlength"
        :placeholder="placeholder"
        :disabled="disabled"
        :aria-label="label"
        :enterkeyhint="enterkeyhint"
        autocomplete="off"
        @keydown="emit('keydown', $event)"
      />
    </div>
    <slot name="below" />
  </div>
</template>

<style scoped>
.gbox { padding: var(--space-m); align-items: stretch; flex: none; }
.gbox.stacked { flex-direction: column; gap: var(--space-s); }
/* Three lines empty; past about half the screen the words scroll inside the box instead of pushing it higher. */
.autosize { display: grid; flex: 1; min-width: 0; min-height: 64px; max-height: 40dvh; overflow-y: auto; overscroll-behavior: contain; }
.autosize > * { grid-area: 1 / 1; padding: 0; font: inherit; letter-spacing: inherit; white-space: pre-wrap; overflow-wrap: break-word; }
.mirror { visibility: hidden; }
/* main.css sets every phone field to at least 16px so iOS doesn't zoom; the copy must match the field. */
@media (hover: none) and (pointer: coarse) {
  .mirror { font-size: max(16px, 1rem); }
}
.gbox textarea { border: 0; outline: 0; background: transparent; color: inherit; min-width: 0; overflow: hidden; resize: none; }
.gbox textarea::placeholder { color: var(--text-tertiary); }
</style>
