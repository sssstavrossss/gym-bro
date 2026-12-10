<script setup lang="ts">
import Icon from "./Icon.vue";
import { KEYPAD_ROWS } from "../lib/foodKeypad";

/** The app's number keypad (`lib/foodKeypad.ts` has the rules): digits, "." and ⌫, each a 44px key. It only says which key. */
const props = withDefaults(defineProps<{ decimal?: boolean }>(), { decimal: true });
const emit = defineEmits<{ key: [string] }>();
function press(key: string) {
  if (key === "." && !props.decimal) return;
  emit("key", key);
}
</script>

<template>
  <div class="keypad" role="group" aria-label="Number keypad" data-amount-keypad>
    <div v-for="(row, index) in KEYPAD_ROWS" :key="index" class="krow">
      <button
        v-for="key in row" :key="key" type="button" class="key" :class="{ dim: key === '.' && !decimal }" :aria-label="key === '⌫' ? 'Delete digit' : key"
        :data-key="key" @click="press(key)"
      >
        <Icon v-if="key === '⌫'" name="back" :size="22" :sw="1.8" />
        <span v-else class="t-ns">{{ key }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.keypad { display: flex; flex-direction: column; gap: var(--space-s); flex: none; max-width: 100%; }
.krow { display: flex; gap: var(--space-s); }
.key {
  flex: 1 1 0; min-width: var(--control-hit); height: var(--control-btn); border: 0; border-radius: var(--radius-m); background: var(--color-surface-2);
  color: var(--text-primary); display: flex; align-items: center; justify-content: center; box-shadow: var(--d-control); -webkit-tap-highlight-color: transparent;
}
.key .t-ns { font-size: min(1.2941rem, 30px); }
.key:active { background: var(--color-hover); }
.key.dim { opacity: .3; }
</style>
