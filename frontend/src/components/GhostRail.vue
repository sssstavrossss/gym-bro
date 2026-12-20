<script setup lang="ts">
// The ghost view drawn as the timeline itself (README, *Logging a workout* → *Ghosts*): the same rows, lanes, badges,
// photos and set nodes as WorkoutTimeline.vue, folded the way the ghosts fold them, and the same git rail: main line,
// a branch per exercise, a superset's two branches. Rests, the branch's + and the end's + step aside. A ghost that
// adds or moves something is a dashed node on the branch where it would land (lib/ghostRail.ts says where); one that
// changes a row where it is, a dashed chip on that row (under it, when the row is the one held).
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "./Icon.vue";
import { ghostFolds, type GhostHeld, type GhostItem } from "../lib/timelineGhosts";
import { chipName, chipWord, railPlaces, type RailGhost } from "../lib/ghostRail";
import { LANE_X, setCells, timelineEdges, timelineRows, type Lane, type TimelineRow } from "../lib/timeline";
import { exerciseGroups, exerciseSummary, type DraftExercise } from "../lib/workout";
import { setLabels } from "../lib/setEntry";
import { kindIcon, photoUrl } from "../lib/exercises";
import { exercises as library } from "../state/exercises";
import { exerciseItem, hintsFor } from "../state/workout";

const props = defineProps<{ exercises: DraftExercise[]; held: GhostHeld; items: GhostItem[]; picked: string | null }>();
const emit = defineEmits<{ pick: [id: string] }>();

type GhostRow = TimelineRow & { ghostOf?: RailGhost };
const places = computed(() => railPlaces(props.items, props.exercises, props.held));
const byKey = computed(() => new Map(props.exercises.map((each) => [each.key, each])));
const runs = computed(() => exerciseGroups(props.exercises));
const runOf = (head: string) => runs.value.find((run) => run[0].key === head) ?? [];
const ex = (key: string) => byKey.value.get(key)!;

const rows = computed<GhostRow[]>(() => {
  const folds = new Map(ghostFolds(props.exercises, props.held));
  const base: GhostRow[] = timelineRows({ exercises: props.exercises, isOpen: (head) => folds.get(head) ?? false, live: true, started: true, resting: false, still: true })
    .filter((row) => row.type !== "pause" && row.type !== "rest" && row.type !== "addset" && row.type !== "add")
    // Every branch goes back to the main line: it's the workout as it would be.
    .map((row) => (row.type === "merge" ? { ...row, open: undefined } : row));
  const out = [...base];
  for (const ghost of places.value.rows) {
    let at = out.findIndex((row) => row.key === ghost.after);
    if (at < 0) continue;
    // After the ghosts already hung on the same row.
    while (out[at + 1]?.ghostOf && out[at + 1].ghostOf!.after === ghost.after) at++;
    out.splice(at + 1, 0, { key: `g:${ghost.id}`, type: "set", lane: ghost.lane, state: "next", wide: ghost.wide || ghost.join === "pair" || undefined, exercise: "", index: -1, ghostOf: ghost } as GhostRow);
  }
  return out;
});

// ---- The rail, drawn from where the nodes landed (as WorkoutTimeline.vue does) ----
const list = ref<HTMLOListElement | null>(null);
const stretches = ref<{ key: string; d: string; cls: string[] }[]>([]);
const railH = ref(0);
function draw() {
  const el = list.value;
  if (!el) return;
  const top = el.getBoundingClientRect().top;
  // Each node's middle and half its height: a line stops at a node's edge, never runs under it.
  const at = new Map<string, { y: number; h: number }>();
  el.querySelectorAll<HTMLElement>("[data-node]").forEach((node) => {
    const box = node.getBoundingClientRect();
    at.set(node.dataset.node!, { y: box.top + box.height / 2 - top, h: box.height / 2 });
  });
  railH.value = el.scrollHeight;
  const ghostKeys = new Set(rows.value.filter((row) => row.ghostOf).map((row) => row.key));
  const edges = timelineEdges(rows.value).map((edge) => {
    // A join: the new branch leaves the exercise it joins, not the main line.
    const to = rows.value.find((row) => row.key === edge.to);
    if (to?.ghostOf?.join === "pair") {
      const n = rows.value.indexOf(to);
      const exRow = rows.value.slice(0, n).reverse().find((row) => row.type === "exercise");
      if (exRow) return { ...edge, from: exRow.key, fromLane: exRow.lane };
    }
    return edge;
  });
  const out: { key: string; d: string; cls: string[] }[] = [];
  edges.forEach((edge, n) => {
    const a = at.get(edge.from);
    const b = at.get(edge.to);
    if (!a || !b) return;
    const x0 = LANE_X[edge.fromLane];
    const x1 = LANE_X[edge.toLane];
    const fork = edge.fromLane === 0 && edge.toLane === 1 ? at.get(`fork:${edge.to}`) : undefined;
    const y0 = fork ? fork.y + fork.h : a.y + a.h;
    const y1 = b.y - b.h;
    if (y1 <= y0) return;
    const cls = [ghostKeys.has(edge.to) ? "ghost" : edge.kind, `lane${Math.max(edge.fromLane, edge.toLane) > 0 ? 1 : 0}`];
    const bend = Math.min(26, (y1 - y0) / 2);
    const d = x0 === x1 ? `M${x0} ${y0} V${y1}`
      : edge.toLane > edge.fromLane ? `M${x0} ${y0} C${x0} ${y0 + bend / 2} ${x1} ${y0 + bend / 2} ${x1} ${y0 + bend} V${y1}`
      : `M${x0} ${y0} V${y1 - bend} C${x0} ${y1 - bend / 2} ${x1} ${y1 - bend / 2} ${x1} ${y1}`;
    out.push({ key: `${n}`, d, cls });
  });
  stretches.value = out;
}
let observer: ResizeObserver | null = null;
onMounted(() => {
  if (typeof ResizeObserver !== "undefined" && list.value) {
    observer = new ResizeObserver(() => draw());
    observer.observe(list.value);
  }
  void nextTick(draw);
});
onBeforeUnmount(() => observer?.disconnect());
watch(rows, () => void nextTick(draw), { deep: true });

// ---- What each row shows ----
const nameOf = (exercise: DraftExercise) => exerciseItem(exercise.exerciseId)?.name ?? exercise.exerciseId;
const photo = (exercise: DraftExercise) => (exerciseItem(exercise.exerciseId)?.images && library.photos ? photoUrl(library.photos, exercise.exerciseId, 0) : "");
const placeOf = (head: string) => runs.value.findIndex((run) => run[0].key === head) + 1;
const kindOf = (head: string) => kindIcon(exerciseItem(runOf(head)[0]?.exerciseId ?? ""));
const forked = (row: GhostRow) => row.type === "exercise" && runOf(row.head).length === 1 && !runOf(row.head)[0]?.timed;
const letterOf = (exercise: DraftExercise) => {
  const run = runs.value.find((each) => each.includes(exercise)) ?? [];
  return run.length > 1 ? "ABCDEFGHIJ"[run.indexOf(exercise)] ?? "" : "";
};
function line(exercise: DraftExercise) {
  const summary = exerciseSummary(exercise.sets, exerciseItem(exercise.exerciseId)?.measure ?? "weight_reps", exercise.exerciseId);
  const n = exercise.sets.length;
  const ticked = exercise.sets.filter((set) => set.doneAt).length;
  if (summary) return ticked === n ? summary : `${ticked} of ${n} · ${summary}`;
  return `${n} ${n === 1 ? "set" : "sets"}`;
}
/** A set's numbers in the timeline's own words, its hints grey where none is picked yet (#417). */
const cellsOf = (exercise: DraftExercise, index: number) => setCells(exercise.sets[index], exerciseItem(exercise.exerciseId)?.measure ?? "weight_reps", hintsFor(exercise, index));
const nodeLabel = (exercise: DraftExercise, index: number) => `${letterOf(exercise)}${setLabels(exercise.sets)[index]}`;
const chipsOf = (key: string) => places.value.chips.get(key) ?? [];
const isHeld = (row: GhostRow) => places.value.heldRow === row.key;
const heldPhoto = computed(() => {
  const held = props.held;
  if (held.kind === "tool") return held.pick ? (exerciseItem(held.pick)?.images && library.photos ? photoUrl(library.photos, held.pick, 0) : "") : "";
  const found = byKey.value.get(held.key);
  return found ? photo(found) : "";
});
/** One chip sits at the row's end; several (what's held) get a line of their own under it. */
const chipLine = (row: GhostRow) => isHeld(row) || chipsOf(row.key).length > 1;
const rowClass = (row: GhostRow) => ["ev", row.ghostOf ? "gh" : row.type, row.state, `l${row.lane}`, {
  forked: forked(row), wide: row.wide, held: isHeld(row), main: row.ghostOf?.main, join: !!row.ghostOf?.join, slim: row.ghostOf?.ghost.slim,
  over: !!row.ghostOf && props.picked === row.ghostOf.id, away: row.ghostOf?.ghost.tone === "away", lined: chipLine(row) && chipsOf(row.key).length > 0,
}];
</script>

<template>
  <ol ref="list" class="tl gtl" aria-label="Where it can go, and what it can become" data-ghost-rail>
    <svg class="rail" :height="railH" width="110" aria-hidden="true">
      <path v-for="path in stretches" :key="path.key" :d="path.d" :class="path.cls" fill="none" />
    </svg>
    <li
      v-for="row in rows" :key="row.key" :class="rowClass(row)" :data-row="row.key"
      :data-item="row.type === 'exercise' && !row.ghostOf ? `ex:${row.exercise}` : undefined" :data-own="isHeld(row) ? '' : undefined"
      :role="row.ghostOf ? 'button' : undefined" :tabindex="row.ghostOf ? 0 : undefined" :data-ghost="row.ghostOf?.id"
      @click="row.ghostOf && emit('pick', row.ghostOf.id)" @keydown.enter="row.ghostOf && emit('pick', row.ghostOf.id)"
    >
      <!-- A ghost: a dashed node where it would land, and what it does -->
      <template v-if="row.ghostOf">
        <span class="nodehit" :style="{ left: `${LANE_X[row.lane]}px` }" aria-hidden="true">
          <span v-if="row.ghostOf.join" class="node gnode big" :data-node="row.key"><img v-if="heldPhoto" :src="heldPhoto" alt="" /><Icon v-else :name="row.ghostOf.ghost.icon" :size="14" /></span>
          <span v-else class="node gnode" :class="{ fork: row.ghostOf.main }" :data-node="row.key"><Icon :name="row.ghostOf.ghost.icon" :size="row.ghostOf.main ? 12 : 10" :sw="2.4" /></span>
        </span>
        <span class="glabel ell" :class="row.ghostOf.ghost.slim ? 't-capn' : 't-label'">{{ row.ghostOf.ghost.label }}</span>
      </template>
      <template v-else>
        <svg v-if="row.type === 'exercise' || row.type === 'set'" class="tie" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 0 C55 0 45 100 100 100" vector-effect="non-scaling-stroke" />
        </svg>
        <span v-if="forked(row) && row.type === 'exercise'" class="fork above" :class="{ on: row.state !== 'next' }" :data-node="`fork:${row.key}`" aria-hidden="true">
          <Icon :name="kindOf(row.head)" :size="13" :sw="2.4" /><span class="forkn tnum">{{ placeOf(row.head) }}</span>
        </span>
        <span class="nodehit" :style="{ left: `${LANE_X[row.lane]}px` }" aria-hidden="true">
          <span v-if="row.type === 'exercise'" class="node" :data-node="row.key"><span class="ph"><img v-if="photo(ex(row.exercise))" :src="photo(ex(row.exercise))" alt="" /></span></span>
          <span v-else-if="row.type === 'set'" class="node" :data-node="row.key">
            <Icon v-if="ex(row.exercise).sets[row.index]?.type === 'warmup'" name="flame" :size="10" :sw="row.state === 'done' ? 2.6 : 2" />
            <Icon v-else-if="ex(row.exercise).sets[row.index]?.type === 'drop'" name="stairs" :size="10" :sw="row.state === 'done' ? 2.6 : 2" />
            <Icon v-else-if="ex(row.exercise).sets[row.index]?.rir === 0" name="bolt" :size="10" :sw="row.state === 'done' ? 2.6 : 2" />
            <Icon v-else-if="row.state === 'done'" name="check" :size="9" :sw="3.6" />
            <span v-else class="nn tnum">{{ nodeLabel(ex(row.exercise), row.index) }}</span>
          </span>
          <span v-else-if="row.type === 'run'" class="node fork" :class="{ on: row.state !== 'next' }" :data-node="row.key"><Icon :name="kindOf(row.head)" :size="13" :sw="2.4" /><span class="forkn tnum">{{ placeOf(row.head) }}</span></span>
          <span v-else class="node" :data-node="row.key">
            <Icon v-if="row.type === 'start'" name="play" :size="9" :sw="2.6" />
            <Icon v-else-if="row.type === 'merge' && row.state === 'done'" name="check" :size="9" :sw="3.4" />
          </span>
        </span>

        <div class="grow min0 col body">
          <div class="row main0">
            <span v-if="row.type === 'start'" class="t-capn c2">The workout</span>
            <span v-else-if="row.type === 'part'" class="t-cap c2">{{ row.label }}</span>
            <span v-else-if="row.type === 'run'" class="t-capn c2 row g2"><Icon name="link" :size="12" />{{ runOf(row.head).length > 2 ? "Circuit" : "Superset" }} · rest after each round</span>
            <span v-else-if="row.type === 'exercise'" class="col g0 min0 grow">
              <span class="ell" :class="isHeld(row) ? 't-bodys' : 't-body'"><span v-if="row.letter" class="t-capn c3 letter">{{ row.letter }}</span>{{ nameOf(ex(row.exercise)) }}</span>
              <span class="t-capn c2 ell">{{ line(ex(row.exercise)) }}</span>
            </span>
            <span v-else-if="row.type === 'set'" class="t-bodys tnum setnum grow ell">
              <template v-for="cell in cellsOf(ex(row.exercise), row.index)" :key="cell.field">
                <span v-if="cell.between" class="x t-capn"> {{ cell.between }} </span>
                <span v-if="cell.field === 'rir'" class="u t-capn">RIR </span><span :class="{ hinted: cell.hint }">{{ cell.n }}</span><span v-if="cell.unit" class="u t-capn"> {{ cell.unit }}</span>
              </template>
            </span>
            <!-- One change for this row: a chip at its end -->
            <span v-if="!chipLine(row)" class="row g2 tail">
              <button
                v-for="ghost in chipsOf(row.key)" :key="ghost.id" type="button" class="btn sm gchip t-capn" :class="[ghost.tone, { over: picked === ghost.id }]"
                :data-ghost="ghost.id" :aria-label="chipName(ghost)" @click.stop="emit('pick', ghost.id)"
              ><Icon :name="ghost.icon" :size="14" /><span>{{ chipWord(ghost) }}</span></button>
            </span>
          </div>
          <!-- What's held: what changes it, a line of chips under it -->
          <div v-if="chipLine(row) && chipsOf(row.key).length" class="row chips">
            <button
              v-for="ghost in chipsOf(row.key)" :key="ghost.id" type="button" class="btn sm gchip t-capn" :class="[ghost.tone, { over: picked === ghost.id }]"
              :data-ghost="ghost.id" :aria-label="chipName(ghost)" @click.stop="emit('pick', ghost.id)"
            ><Icon :name="ghost.icon" :size="14" /><span>{{ chipWord(ghost) }}</span></button>
          </div>
        </div>
      </template>
    </li>
  </ol>
</template>

<style scoped>
.min0 { min-width: 0; }
.g0 { gap: 0; }
.g2 { gap: var(--space-2xs); align-items: center; }
.tnum { font-variant-numeric: tabular-nums; }
.ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.tl {
  --gutter: 84px; --gutter-wide: 112px; --lane0: 21px; --lane1: 49px; --lane2: 77px; position: relative; list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column;
  -webkit-user-select: none; user-select: none; -webkit-touch-callout: none;
  --tl-done: var(--color-action); --tl-on-done: var(--color-on-action); --tl-branch: var(--rail-branch); --tl-branch-node: var(--rail-branch-done);
}
.rail { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; z-index: 0; }
.rail path { stroke-width: var(--line-rail); stroke-linecap: round; opacity: .5; }
.rail .done { stroke: var(--tl-done); }
.rail .done.lane1 { stroke: var(--tl-branch); }
.rail .next { stroke: var(--color-border-strong); stroke-dasharray: 2 5; }

.ev { position: relative; display: flex; align-items: center; min-height: var(--control-hit); padding-left: var(--gutter); min-width: 0; --lx: var(--lane0); --tie-end: var(--gutter); }
.ev.l1 { --lx: var(--lane1); }
.ev.l2 { --lx: var(--lane2); }
.ev.wide { padding-left: var(--gutter-wide); --tie-end: var(--gutter-wide); }
.ev.start { min-height: 28px; }
.ev.merge, .ev.knot { min-height: 22px; }
.ev.merge.done { min-height: 30px; }
.ev.run { min-height: 36px; margin-top: var(--space-s); }
.ev.forked { margin-top: 42px; }
.ev.set { min-height: 40px; }
.ev.exercise { --nr: 20px; }
.ev.set { --nr: 10px; }
/* Everything already there steps back: its words fade, and its nodes mix toward the background but stay solid, so no
   line shows through them */
.tl { --act: var(--color-action); --strong: var(--color-border-strong); --dimmed: 50%; }
.ev:not(.gh):not(.held) {
  --color-action: color-mix(in srgb, var(--act) var(--dimmed), var(--color-bg));
  --color-border-strong: color-mix(in srgb, var(--strong) var(--dimmed), var(--color-bg));
  --tl-done: var(--color-action); --tl-branch-node: color-mix(in srgb, var(--rail-branch-done) var(--dimmed), var(--color-bg));
}
.ev:not(.gh):not(.held) > .body .main0 > :not(.tail) { opacity: .55; }
.ev:not(.gh):not(.held) .ph img { opacity: .5; }
.ev:not(.gh):not(.held) .node, .ev:not(.gh):not(.held) .fork { color: color-mix(in srgb, currentColor var(--dimmed), var(--color-bg)); }
/* What's held: a box with the same room on every side (--space-m), the node in it like the rows' */
.ev.held { padding-block: var(--space-m); padding-right: var(--space-m); margin-bottom: var(--space-xs); }
.ev.held:not(.forked) { margin-top: var(--space-xs); }
.ev.held::before { content: ""; position: absolute; inset: 0 0 0 calc(var(--lx) - var(--nr) - var(--space-m)); border-radius: var(--radius-m); background: var(--color-surface-2); z-index: 0; }
.ev.set { --head: 24px; }
.ev.exercise { --head: 40px; }
.ev.run { --head: 24px; --nr: 11px; }
.ev.held .main0 { min-height: var(--head); }
.ev.held > .nodehit { top: calc(var(--space-m) + var(--head) / 2); }
.ev.held .tie { display: none; }
/* The chips' 44px hit reaches past their 30px face: the last line gives that back, so the room under them is --space-m */
.ev.held .chips { margin-bottom: calc((var(--control-chip) - var(--control-hit)) / 2); }
.rail { z-index: 1; }
.ev > * { position: relative; z-index: 1; }
.ev > .nodehit { position: absolute; }
.body { padding-block: var(--space-2xs); }
.main0 { flex-wrap: nowrap; align-items: center; gap: var(--space-s); min-width: 0; }
.tail { flex: none; margin-left: auto; }
.chips { flex-wrap: wrap; gap: 0 var(--space-xs); margin-top: calc(var(--space-2xs) * -1); }
.letter { margin-right: var(--space-xs); }
.setnum { color: var(--text-primary); }
.setnum .u { color: var(--text-secondary); }
.setnum .x, .setnum .hinted { color: var(--text-tertiary); }
.ev.set.now .setnum .hinted { color: var(--text-secondary); }

.tie { position: absolute; left: calc(var(--lx) + var(--nr) + 3px); width: calc(var(--tie-end) - var(--lx) - var(--nr) - 3px); top: 50%; height: calc(50% - .5px); overflow: visible; pointer-events: none; }
.tie path { fill: none; stroke: var(--color-border); stroke-width: 1px; }
.ev.lined .tie { height: 22px; top: 22px; }
.ev.exercise:not(.held)::after, .ev.set:not(.held)::after { content: ""; position: absolute; left: var(--tie-end); right: 0; bottom: 0; height: 1px; background: var(--color-border); pointer-events: none; }

.nodehit { position: absolute; top: 50%; transform: translate(-50%, -50%); z-index: 2; width: var(--control-hit); height: var(--control-hit); display: flex; align-items: center; justify-content: center; pointer-events: none; }
.ev.lined:not(.held) > .nodehit { top: 22px; }
.ev.run:not(.held) .nodehit { top: 18px; }
.node {
  position: relative; box-sizing: border-box; flex: none; width: 12px; height: 12px; border-radius: 50%; background: var(--color-bg); box-shadow: inset 0 0 0 2px var(--color-border-strong);
  display: flex; align-items: center; justify-content: center; color: var(--text-tertiary);
}
.ev.start.done .node, .ev.merge.done .node { background: var(--tl-done); color: var(--tl-on-done); box-shadow: none; }
.ev.start .node { width: 18px; height: 18px; }
.ev.merge.done .node { width: 16px; height: 16px; }
.ev.knot .node, .ev.merge .node { width: 8px; height: 8px; box-shadow: inset 0 0 0 1.5px var(--color-border-strong); }
.ev.exercise .node { width: 36px; height: 36px; background: none; box-shadow: none; }
.ph { width: 100%; height: 100%; border-radius: 50%; overflow: hidden; display: flex; align-items: center; justify-content: center; background: var(--color-surface-2); box-shadow: 0 0 0 1.5px var(--color-border-strong); }
.ph img { width: 100%; height: 100%; object-fit: cover; }
.ev.exercise.done .ph { box-shadow: 0 0 0 1.5px var(--tl-done); }
.ev.set .node { width: 20px; height: 20px; }
.nn { font-size: 10px; font-weight: 700; line-height: 1; letter-spacing: -0.02em; }
.ev.set.done .node { width: 18px; height: 18px; background: var(--tl-done); box-shadow: none; color: var(--tl-on-done); }
.ev.l1.set.done .node, .ev.l2.set.done .node { background: var(--tl-branch-node); }
.ev.set.now .node { width: 22px; height: 22px; color: var(--text-primary); box-shadow: inset 0 0 0 2px var(--color-action); }
.fork {
  position: relative; box-sizing: border-box; width: 22px; height: 22px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
  background: var(--color-bg); color: var(--color-action); box-shadow: inset 0 0 0 1.75px var(--color-action);
}
.fork.above { position: absolute; z-index: 1; left: var(--lane0); top: -21px; transform: translate(-50%, -50%); }
.fork.on { background: var(--color-action); color: var(--color-on-action); box-shadow: none; }
.forkn {
  position: absolute; left: 12px; top: 10px; box-sizing: border-box; min-width: 14px; height: 14px; padding: 0 3px; border-radius: 7px; display: flex; align-items: center; justify-content: center;
  font-size: 9px; font-weight: 800; line-height: 1; background: var(--color-bg); color: var(--color-action); box-shadow: 0 0 0 2px var(--color-surface), inset 0 0 0 1.5px var(--color-action);
}
.fork.on .forkn { background: var(--color-action); color: var(--color-on-action); }

/* A ghost row: a dashed node on its lane and its words, on a faint wash of the action colour; the row is the button */
.ev.gh { min-height: 36px; cursor: pointer; color: var(--act); margin-block: 1px; }
.ev.gh.slim { min-height: 32px; }
.ev.gh::after { content: ""; position: absolute; inset: -4px 0; }
.ev.gh::before { content: ""; position: absolute; inset: 1px 0 1px calc(var(--lx) - 18px); border-radius: var(--radius-m); background: color-mix(in srgb, var(--act) 9%, transparent); z-index: 0; }
.gnode { width: 20px; height: 20px; background: color-mix(in srgb, var(--act) 18%, var(--color-bg)); box-shadow: none; border: 1.5px dashed var(--act); color: var(--act); }
.gnode.fork { width: 22px; height: 22px; }
.gnode.big { width: 36px; height: 36px; overflow: hidden; }
.gnode.big img { width: 100%; height: 100%; object-fit: cover; opacity: .45; }
.ev.gh.join { min-height: 48px; }
.ev.gh.join::before { inset-inline-start: calc(var(--lx) - 26px); }
.glabel { color: var(--act); font-weight: 600; }
/* There's time to read: a long one wraps to two lines rather than cut off */
.ev.gh:not(.slim) .glabel { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; padding-block: 6px; }
.ev.gh.slim .glabel { font-weight: 500; }
.ev.gh.over .gnode { background: var(--act); color: var(--color-on-action); border-style: solid; }
.ev.gh.over::before { background: color-mix(in srgb, var(--act) 20%, transparent); }
.rail .ghost { stroke: var(--act); stroke-dasharray: 3 3; opacity: 1; }
/* A chip: what changes a row where it is. The small button's face, dashed, in the action colour; Delete in plain ink */
.gchip { color: var(--act); --btn-bg: transparent; }
.gchip::before { box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--act) 75%, transparent); background: color-mix(in srgb, var(--act) 9%, transparent); }
.gchip { font-weight: 600; }
.gchip.away { color: var(--text-primary); }
.gchip.away::before { box-shadow: inset 0 0 0 1.5px var(--strong); background: transparent; }
.gchip.over { color: var(--color-on-action); }
.gchip.over::before { background: var(--act); box-shadow: none; }
.gchip.away.over { color: var(--color-bg); }
.gchip.away.over::before { background: var(--text-primary); }
.gchip :deep(svg) { flex: none; }
.gchip span { white-space: nowrap; }
</style>
