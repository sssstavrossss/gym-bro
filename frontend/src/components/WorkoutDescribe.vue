<script setup lang="ts">
import { describeWorkoutHint, describeWorkoutNote } from "../lib/describeWorkout";
import { connection } from "../state/connection";
import { workoutDescribe } from "../state/workoutDescribe";

// The workout sheet's Describe screen, above the box: the note, what went wrong, and the hint. Like Describe a meal
// it reads as a chat: this sits at the bottom, by the box and Find exercises in the sheet's footer (WorkoutSheet).
</script>

<template>
  <div class="col body" data-workout-describe>
    <p class="t-capn c3 m0">{{ describeWorkoutNote }}</p>
    <p v-if="connection.offline" class="well t-label c2 m0" role="status">Describing needs a connection. + Exercise works offline.</p>
    <p v-if="workoutDescribe.error" class="err t-label" role="alert">{{ workoutDescribe.error }}</p>
    <p class="t-label c2 m0">{{ describeWorkoutHint }}</p>
    <!-- Find exercises says "Finding…"; this tells a screen reader, and nothing on screen moves. -->
    <p class="sr-only" role="status">{{ workoutDescribe.finding ? "Finding exercises…" : "" }}</p>
  </div>
</template>

<style scoped>
.m0 { margin: 0; }
/* Short, so it sits at the bottom next to the box, as a chat's last lines do. */
.body { gap: var(--space-m); flex: 1 0 auto; }
.body > :first-child { margin-top: auto; }
.err { margin: 0; padding: var(--space-m); border-radius: var(--radius-l); border: 1px dashed var(--text-tertiary); }
</style>
