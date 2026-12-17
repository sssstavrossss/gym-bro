<script setup lang="ts">
import { signIn } from "../auth/session";
import { boot } from "../state/boot";
import { keptLink } from "../state/share";

// Opened from a link (docs/training.md → Sharing a plan): it waits for the sign-in, and setup for someone new.
const link = keptLink();

function onSignIn() {
  if (boot.config) void signIn(boot.config);
}
</script>

<template>
  <main class="signin">
    <div class="signin-card">
      <header class="screen-head">
        <h1 class="t-title">Gym Bro</h1>
      </header>
      <div v-if="link" class="linkwords">
        <p class="t-body c2" data-signin-link>{{ link.kind === "share" ? "Sign in to see the plan shared with you." : "Sign in to see the plan." }}</p>
        <p class="t-capn c3">New here? You'll set up first, then it opens.</p>
      </div>
      <p v-else class="t-body c2">Sign in to set up your profile and targets.</p>
      <p v-if="boot.configError" class="alert" role="alert">{{ boot.configError }}</p>
      <button v-else type="button" class="btn primary block t-bodys" @click="onSignIn">Sign in</button>
    </div>
  </main>
</template>

<style scoped>
.signin {
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  padding: calc(var(--sat) + var(--space-xl)) var(--space-screen) calc(var(--sab) + var(--space-xl));
}
.signin-card {
  width: min(100%, 480px);
  max-width: 100%;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--space-m);
  min-width: 0;
}
/* Opened from a link: what's waiting, and the setup first for someone new, as one block. */
.linkwords {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
}
.linkwords p {
  margin: 0;
}
.signin-card .t-title,
.signin-card p {
  overflow-wrap: anywhere;
}
</style>
