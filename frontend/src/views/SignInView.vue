<script setup lang="ts">
import { ref } from "vue";
import { signIn } from "../auth/session";
import Toast from "../components/Toast.vue";
import { useReloadOnReturn } from "../lib/useReloadOnReturn";
import { boot } from "../state/boot";
import { keptLink, type KeptLink } from "../state/keptLink";
import { toastError } from "../ui";

// Opened from a link (state/keptLink.ts): it waits for the sign-in, and setup for someone new.
const link = keptLink();

function waiting(link: KeptLink): string {
  if (link.kind === "connect") return `Sign in to connect ${link.app}.`;
  return link.kind === "share" ? "Sign in to see the plan shared with you." : "Sign in to see the plan.";
}

/** On the way to Entra. A second trip there would undo the first. */
const leaving = ref(false);
useReloadOnReturn();

async function onSignIn() {
  if (!boot.config) return;
  leaving.value = true;
  try {
    await signIn(boot.config);
  } catch {
    leaving.value = false;
    toastError("Couldn't open the sign-in page. Check your connection and try again.");
  }
}
</script>

<template>
  <main class="signin">
    <div class="signin-card">
      <header class="screen-head">
        <h1 class="t-title">Gym Bro</h1>
      </header>
      <div v-if="link" class="linkwords">
        <p class="t-body c2" data-signin-link>{{ waiting(link) }}</p>
        <p class="t-capn c3">New here? You'll set up first, then it {{ link.kind === "connect" ? "asks" : "opens" }}.</p>
      </div>
      <p v-else class="t-body c2">Sign in to set up your profile and targets.</p>
      <p v-if="boot.configError" class="alert" role="alert">{{ boot.configError }}</p>
      <button v-else type="button" class="btn primary block t-bodys" :disabled="leaving" @click="onSignIn">Sign in</button>
    </div>
    <Toast />
  </main>
</template>

<style scoped>
.signin {
  --tabbar-h: var(--sab);
  position: relative;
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
/* As wide as the card on any screen. */
.signin :deep(.toast) {
  max-width: 480px;
  margin: 0 auto;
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
