<script setup lang="ts">
import { RIGHTS, rightCaption, type AiRight } from "../lib/connectedAis";
import SwitchRow from "./SwitchRow.vue";

/** What an AI may do, a switch each: Settings → Connected AIs, and the Allow page. */
defineProps<{ rights: readonly AiRight[]; disabled: boolean }>();
const emit = defineEmits<{ tap: [right: AiRight] }>();
</script>

<template>
  <SwitchRow v-for="right in RIGHTS" :key="right.key" :title="right.title" :caption="rightCaption(right.key, rights)" :on="rights.includes(right.key)" :disabled="disabled" :data-right="right.key" @toggle="emit('tap', right.key)" />
</template>
