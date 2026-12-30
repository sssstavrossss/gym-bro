<script setup lang="ts">
import { computed, ref, shallowRef, watchEffect } from "vue";
import { waitingNote } from "../lib/waitingWorkouts";
import { connection } from "../state/connection";
import { sendWaitingNow, waitingWorkout, workout } from "../state/workout";

/** On a workout the server doesn't have yet: when it goes, or why it couldn't, and Send now. */
const props = defineProps<{ id: string }>();

const gone = computed(() => !waitingWorkout(props.id));
/**
 * What it says, and whether Send now is there. Nothing under the note moves while the workout goes: changed, it stays as
 * it was until the answer, and gone, it stays in place unseen.
 */
const said = shallowRef<{ text: string; canSend: boolean } | null>(null);
watchEffect(() => {
  const tried = workout.tries[props.id];
  if (gone.value || tried?.kind === "sent" || (said.value && !tried && !connection.offline)) return;
  said.value = { text: waitingNote(tried, connection.offline), canSend: !connection.offline && tried?.kind !== "refused" };
});

const sending = ref(false);
async function sendNow() {
  sending.value = true;
  await sendWaitingNow(props.id);
  sending.value = false;
}
</script>

<template>
  <div class="well row wait" role="status" data-wait-note>
    <span class="t-label grow words">
      <span :class="{ gone }">{{ said?.text }}</span>
      <span v-if="gone">Sent. It's on your account now.</span>
    </span>
    <button
      v-if="said?.canSend" type="button" class="btn sm secondary t-label send" :class="{ gone }" :disabled="sending || gone" data-send-now @click="sendNow"
    >{{ sending ? "Sending…" : "Send now" }}</button>
  </div>
</template>

<style scoped>
.wait { gap: var(--space-m); flex-wrap: nowrap; align-items: center; }
.words { display: grid; align-items: center; min-width: 0; font-variant-numeric: tabular-nums; }
.words > span { grid-area: 1 / 1; }
/* As wide as "Sending…", and its hit area doesn't make the note taller. */
.send { flex: none; min-width: 92px; margin-block: -7px; }
.gone { visibility: hidden; }
html.dt-xl .wait { flex-wrap: wrap; }
</style>
