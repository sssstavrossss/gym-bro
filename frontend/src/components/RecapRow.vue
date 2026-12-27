<script setup lang="ts">
import { onMounted } from "vue";
import Icon from "./Icon.vue";
import { latestRecap, latestWords, loadLatestRecap, recapLoading } from "../state/recap";
import { openRecap } from "../ui";

/** The last month's recap on Progress, with the months before it behind it. Its room is kept while it loads. */
onMounted(() => { void loadLatestRecap(); });
</script>

<template>
  <button v-if="latestWords" type="button" class="row card mrow" data-recap-row-open @click="openRecap">
    <Icon name="cal" :size="18" class="c2" />
    <span class="col grow txt">
      <span class="t-bodys">Your {{ latestWords.name }}</span>
      <span class="t-label c2 tnum line">{{ latestWords.headline }}</span>
    </span>
    <Icon name="right" :size="16" class="c3" />
  </button>
  <div v-else-if="recapLoading && latestRecap === undefined" class="row card mrow" aria-hidden="true" data-recap-row-place>
    <span class="col grow txt"><span class="t-bodys">&nbsp;</span><span class="t-label line">&nbsp;</span></span>
  </div>
</template>

<style scoped>
.mrow { width: 100%; flex-direction: row; flex-wrap: nowrap; align-items: center; gap: var(--space-m); border: 0; color: inherit; text-align: left; padding-block: var(--space-m); }
button.mrow { cursor: pointer; }
.mrow > svg { flex: none; }
.txt { gap: var(--space-2xs); min-width: 0; }
/* One line, so the row is as high before it's loaded; the sheet has the headline in full. */
.line { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
