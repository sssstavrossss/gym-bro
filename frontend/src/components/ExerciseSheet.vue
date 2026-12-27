<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import BottomSheet from "./BottomSheet.vue";
import ExerciseNumbers from "./ExerciseNumbers.vue";
import Icon from "./Icon.vue";
import MuscleMap from "./MuscleMap.vue";
import Segmented from "./Segmented.vue";
import SwipePanels from "./SwipePanels.vue";
import { getExercise, getExerciseVideos, type ExerciseDetail, type HowToVideo } from "../api";
import { demoUrl, exerciseFacts, muscleLabel, photoUrl, recentExercises } from "../lib/exercises";
import { VIDEO_SORTS, sortVideos, videoEmbed, videoLength, videoMeta, videoPage, videoThumb, type VideoSort } from "../lib/videos";
import { exercises } from "../state/exercises";
import { workout, workoutHistory } from "../state/workout";
import { closeExercise, ui, type ExerciseView } from "../ui";

// One exercise's page: Numbers | How to, switched at the bottom (README → Exercise library → Numbers). Numbers is the
// chart card and records (ExerciseNumbers.vue). How to is its key points, its muscles, then videos low for the thumb
// (README → Exercise library → How-to videos), then the steps in a fold. What the list already knows shows at once;
// the steps and videos load from the API. Without videos the photos take their place. From a workout, the library or
// the month recap it opens over that sheet, which stays open under it. Full height, so switching views doesn't move the sheet.
const under = (sheet: string | null) => sheet === "workout" || sheet === "exercises" || sheet === "recap";
const open = computed(() => (ui.sheet === "exercise" || (ui.exerciseOver && under(ui.sheet))) && ui.exercise != null);
watch(() => ui.sheet, (sheet) => { if (!under(sheet)) ui.exerciseOver = false; });
const item = computed(() => exercises.items.find((entry) => entry.id === ui.exercise) ?? null);

/** Done before: in a workout waiting to send or in History (Train's last year). */
function done(id: string) {
  const waiting = workout.pending.map((draft) => ({ exercises: draft.exercises.map((exercise) => exercise.exerciseId) }));
  return recentExercises([...waiting, ...workoutHistory.rows.filter((row) => row.status !== "skipped")], Infinity).includes(id);
}
const view = ref<ExerciseView>("howto");
const VIEWS = [{ value: "numbers", label: "Numbers", icon: "pulse" }, { value: "howto", label: "How to", icon: "info" }];
const detail = ref<ExerciseDetail | null>(null);
const state = ref<"loading" | "ready" | "failed">("loading");
const broken = reactive(new Set<number>());
let latest = 0;

// The videos: "loading" keeps their room, "none" gives it to the photos.
const videos = ref<HowToVideo[]>([]);
const videoState = ref<"loading" | "ready" | "none">("loading");
const sort = ref<VideoSort>("top");
const page = ref(0);
const playing = ref<string | null>(null);
const stepsOpen = ref(false);
const list = computed(() => sortVideos(videos.value, sort.value));
const current = computed(() => list.value[page.value] ?? list.value[0] ?? null);

function pickSort(id: VideoSort) {
  sort.value = id;
  page.value = 0;
  playing.value = null;
}

async function loadVideos(id: string, ticket: number) {
  try {
    const answer = await getExerciseVideos(id);
    if (ticket !== latest) return;
    videos.value = answer.videos;
    videoState.value = answer.available && answer.videos.length ? "ready" : "none";
  } catch {
    if (ticket === latest) videoState.value = "none";
  }
}

async function load(id: string) {
  const ticket = ++latest;
  state.value = "loading";
  detail.value = null;
  broken.clear();
  videos.value = [];
  videoState.value = "loading";
  sort.value = "top";
  page.value = 0;
  playing.value = null;
  stepsOpen.value = false;
  void loadVideos(id, ticket);
  try {
    const response = await getExercise(id);
    if (ticket !== latest) return;
    detail.value = response;
    state.value = "ready";
  } catch {
    if (ticket === latest) state.value = "failed";
  }
}

watch(() => (open.value ? ui.exercise : null), (id) => {
  if (id) view.value = ui.exerciseView ?? (done(id) ? "numbers" : "howto");
  if (id) void load(id);
  // Closed: the player stops.
  else playing.value = null;
}, { immediate: true });

const shown = computed(() => detail.value ?? item.value);
const photos = computed(() => {
  const base = detail.value?.photos ?? exercises.photos;
  const count = shown.value?.images ?? 0;
  return base ? Array.from({ length: Math.min(count, 2) }, (_, index) => index).filter((index) => !broken.has(index)) : [];
});
const credit = computed(() => {
  const own = detail.value?.source === "gym-bro";
  const steps = own ? "Steps written for Gym Bro" : videoState.value === "none" ? "Photos and steps: free-exercise-db, public domain" : "Steps: free-exercise-db, public domain";
  return videoState.value === "ready" ? `${steps} · Videos: YouTube` : steps;
});
const stepsLine = computed(() => {
  if (stepsOpen.value) return "Tap to fold away";
  if (state.value === "loading") return "Loading…";
  if (state.value === "failed") return "Couldn't load the steps";
  const count = detail.value?.instructions.length ?? 0;
  if (!count) return "None for this one yet";
  return `${count} step${count === 1 ? "" : "s"}, ${detail.value?.source === "gym-bro" ? "written for Gym Bro" : "from free-exercise-db"}`;
});
</script>

<template>
  <BottomSheet :open="open" :label="shown?.name ?? 'Exercise'" full @close="closeExercise">
    <template #header>
      <div class="row hdr">
        <div class="col grow">
          <h2 class="t-head m0">{{ shown?.name }}</h2>
          <span v-if="shown" class="t-label c2">{{ exerciseFacts(shown) }}</span>
        </div>
        <button type="button" class="cbtn" aria-label="Close" @click="closeExercise"><Icon name="x" :size="18" /></button>
      </div>
    </template>
    <div v-if="shown && view === 'numbers'" class="col body">
      <ExerciseNumbers :exercise-id="shown.id" :measure="shown.measure" />
    </div>
    <div v-else-if="shown" class="col body" data-exercise-sheet>
      <section v-if="detail?.keyPoints?.length" class="col gap-s" aria-labelledby="exercise-points" data-exercise-points>
        <h3 id="exercise-points" class="t-label c2 m0">Key points</h3>
        <ul class="t-body points">
          <li v-for="point in detail.keyPoints" :key="point"><Icon name="check" :size="14" :sw="2.6" class="tick" /><span>{{ point }}</span></li>
        </ul>
      </section>

      <section class="row muscles" aria-label="Muscles" data-exercise-muscles>
        <MuscleMap :primary="shown.primaryMuscles" :secondary="shown.secondaryMuscles" />
        <div class="col grow groups">
          <div class="col gap-xs">
            <h3 class="t-label c2 m0 key"><span class="dot main" aria-hidden="true" />Main</h3>
            <div class="row tags">
              <span v-for="m in shown.primaryMuscles" :key="m" class="tag t-capn">{{ muscleLabel(m) }}</span>
            </div>
          </div>
          <div v-if="shown.secondaryMuscles.length" class="col gap-xs">
            <h3 class="t-label c2 m0 key"><span class="dot help" aria-hidden="true" />Helping</h3>
            <div class="row tags">
              <span v-for="m in shown.secondaryMuscles" :key="m" class="tag t-capn">{{ muscleLabel(m) }}</span>
            </div>
          </div>
        </div>
      </section>

      <!-- Videos, low for the thumb: the sorts centred over them, one a swipe, a tap plays it here. -->
      <section v-if="videoState !== 'none'" class="col media" aria-label="How-to videos" data-exercise-videos>
        <div class="row sorts" role="group" aria-label="Sort videos">
          <button
            v-for="entry in VIDEO_SORTS" :key="entry.id" type="button" class="chip ring t-label" :class="{ on: sort === entry.id }"
            :aria-pressed="sort === entry.id" :disabled="videoState !== 'ready'" @click="pickSort(entry.id)"
          >{{ entry.label }}</button>
        </div>
        <div v-if="videoState === 'loading'" class="video wait" aria-hidden="true" />
        <SwipePanels
          v-else :key="sort" :count="list.length" label="Videos" :names="list.map((video) => video.title)" tight :edges="false"
          @change="(at) => { page = at; playing = null; }"
        >
          <div v-for="video in list" :key="video.id" class="video" :data-video="video.id">
            <iframe
              v-if="playing === video.id" :src="videoEmbed(video.id)" :title="video.title"
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"
            />
            <button v-else type="button" class="poster" :aria-label="`Play ${video.title}, ${video.channel}, ${videoLength(video.seconds)}`" @click="playing = video.id">
              <img :src="videoThumb(video.id)" alt="" decoding="async" loading="lazy" />
              <span class="cbtn filled play" aria-hidden="true"><Icon name="play" :size="22" /></span>
              <span class="t-capn len tnum">{{ videoLength(video.seconds) }}</span>
            </button>
          </div>
        </SwipePanels>
        <!-- Two title lines and one meta line always, so a swipe or the load doesn't move what's under it. -->
        <div class="row cap" data-video-caption>
          <span class="col grow g2">
            <span class="t-label two">{{ current?.title ?? "" }}</span>
            <span class="t-capn c2 ell">{{ current ? videoMeta(current, sort) : "\u00a0" }}</span>
          </span>
          <a
            v-if="current" class="cbtn quiet" :href="videoPage(current.id)" target="_blank" rel="noopener noreferrer"
            :aria-label="`Open ${current.title} on YouTube`"
          ><Icon name="external" :size="16" /></a>
          <span v-else class="cbtn quiet" aria-hidden="true" />
        </div>
      </section>
      <div v-else-if="photos.length" class="row pics">
        <img
          v-for="index in photos" :key="index" :src="photoUrl(detail?.photos ?? exercises.photos, shown.id, index)"
          :alt="index === 0 ? 'Start position' : 'End position'" decoding="async" @error="broken.add(index)"
        />
      </div>

      <!-- The steps in a box: a chevron disc that turns, and the open box holds them. -->
      <section class="col fold" :class="{ open: stepsOpen }" data-exercise-fold>
        <button
          type="button" class="row fhead" :aria-expanded="stepsOpen" aria-controls="exercise-steps"
          :disabled="state !== 'ready' || !detail?.instructions.length" @click="stepsOpen = !stepsOpen"
        >
          <span class="col grow g2">
            <span class="t-body">Step by step</span>
            <span class="t-capn c2">{{ stepsLine }}</span>
          </span>
          <span class="cbtn fit chev" aria-hidden="true"><Icon name="down" :size="18" /></span>
        </button>
        <ol v-if="stepsOpen && detail" id="exercise-steps" class="t-body steps" data-exercise-steps>
          <li v-for="(step, index) in detail.instructions" :key="index">{{ step }}</li>
        </ol>
      </section>

      <div class="row foot">
        <span class="t-capn c3 grow">{{ credit }}</span>
        <a class="btn sm secondary t-label" :href="demoUrl(shown.name)" target="_blank" rel="noopener noreferrer">
          <Icon name="search" :size="14" /> More on YouTube
        </a>
      </div>
    </div>
    <template v-if="shown" #footer>
      <Segmented v-model="view" label="Show" :options="VIEWS" data-exercise-view />
    </template>
  </BottomSheet>
</template>

<style scoped>
.m0 { margin: 0; }
/* The large text sizes wrap every .row (main.css); the × stays beside the name. */
.row.hdr { gap: var(--space-s); align-items: flex-start; flex-wrap: nowrap; }
.body { gap: var(--space-l); padding-bottom: var(--space-l); }
.gap-s { gap: var(--space-s); }
.pics { gap: var(--space-s); }
/* The photos have white backgrounds in both themes. */
.pics img { width: calc(50% - var(--space-s) / 2); aspect-ratio: 3 / 2; object-fit: cover; border-radius: var(--radius-m); background: var(--color-surface-2); }
/* The map stays its size; the names beside it wrap. */
.body .muscles { gap: var(--space-l); align-items: flex-start; flex-wrap: nowrap; }
.groups { gap: var(--space-m); min-width: 0; }
.gap-xs { gap: var(--space-xs); }
.key { display: flex; align-items: center; gap: var(--space-xs); }
.dot { width: var(--space-s); height: var(--space-s); border-radius: var(--radius-pill); flex: none; }
.dot.main { background: var(--muscle-main); }
.dot.help { background: var(--muscle-help); }
.tags { flex-wrap: wrap; gap: var(--space-xs); }
.g2 { gap: var(--space-2xs); min-width: 0; }
.points { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-s); }
.points li { display: flex; gap: var(--space-s); align-items: baseline; }
.tick { color: var(--color-action); flex: none; position: relative; top: 2px; }
.tnum { font-variant-numeric: tabular-nums; }
.media { gap: var(--space-xs); }
.row.sorts { flex-wrap: nowrap; justify-content: safe center; gap: var(--space-xs); overflow-x: auto; scrollbar-width: none; margin-inline: calc(-1 * var(--space-screen)); padding-inline: var(--space-screen); }
.sorts .chip { flex: none; }
.video { position: relative; width: 100%; aspect-ratio: 16 / 9; border-radius: var(--radius-m); overflow: hidden; background: #000; }
.video.wait { background: var(--color-surface-2); }
.video iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
.poster { position: absolute; inset: 0; padding: 0; border: 0; background: none; }
.poster img { width: 100%; height: 100%; object-fit: cover; display: block; }
.play { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); --s: var(--control-fab); }
/* Light on dark over any thumbnail, in both themes. Black behind a video, as behind the scanner's camera. */
.len { position: absolute; right: var(--space-s); bottom: var(--space-s); padding: 0 var(--space-xs); border-radius: var(--radius-s); background: rgb(0 0 0 / .72); color: var(--text-on-scrim); }
.row.cap { gap: var(--space-s); flex-wrap: nowrap; align-items: flex-start; }
/* Always two lines tall, so a one-line title does not make the page jump on swipe. */
.two { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; min-height: calc(2 * 0.9412rem); }
.ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* Quiet: no disc until pressed, secondary ink. */
.cbtn.quiet { flex: none; color: var(--text-secondary); margin-top: calc((var(--control-hit) - 1.2rem) / -2); margin-right: calc(var(--space-s) * -1); }
.cbtn.quiet::before { background: transparent; }
.cbtn.quiet:active::before { background: var(--color-surface-2); }
.fold { border-radius: var(--radius-m); background: var(--color-surface-2); }
.row.fhead { width: 100%; min-height: calc(var(--control-hit) + 2 * var(--space-s)); gap: var(--space-m); flex-wrap: nowrap; padding: var(--space-s) var(--space-s) var(--space-s) var(--space-m); border: 0; background: none; color: inherit; text-align: left; }
.chev::before { background: var(--color-surface); }
.chev :deep(svg) { transition: transform .25s cubic-bezier(0.3, 1.4, 0.5, 1); }
.fold.open .chev :deep(svg) { transform: rotate(180deg); }
.fhead:disabled .chev { opacity: .4; }
.steps { margin: 0; padding: var(--space-m) var(--space-m) var(--space-m) calc(var(--space-m) + 1.3em); display: flex; flex-direction: column; gap: var(--space-s); border-top: 1px solid var(--color-border); }
.foot { gap: var(--space-m); }
.foot .btn { flex: none; text-decoration: none; }
</style>
