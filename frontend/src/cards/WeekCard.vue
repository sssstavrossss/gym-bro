<script setup lang="ts">
import { computed } from "vue";
import { BESIDE, weekCardView, type Bar, type Graph, type ShownWeek } from "../lib/aiWeekCard";
import { useCard } from "./host";

const { state, open, retry } = useCard("show_week", (answer) => (answer ? weekCardView(answer as ShownWeek) : null));
const week = computed(() => (state.now.is === "ready" ? state.now.answer : null));
const failed = computed(() => state.now.is === "failed");

const DAYS = ["M", "T", "W", "T", "F", "S", "S"];
const SLOT = 12;
const W = SLOT * DAYS.length;
const H = 26;

const middle = (day: number) => (day + 0.5) * SLOT;
const tall = (level: number) => Math.max(2, level * (H - 2));
/** What a bar is drawn as; an outline sits inside its edge. */
function box(bar: Exclude<Bar, { look: "dash" }>, day: number) {
  const inset = bar.look === "open" ? 0.75 : 0;
  const height = tall(bar.level);
  return { x: day * SLOT + 1.5 + inset, y: H - height + inset, width: SLOT - 3 - 2 * inset, height: Math.max(1, height - 2 * inset) };
}
/** `h0` makes a lone point a dot. */
const line = (points: Extract<Graph, { kind: "line" }>["points"]) =>
  points.map(({ day, level }, at) => `${at ? "L" : "M"}${middle(day)} ${(4 + (1 - level) * (H - 8)).toFixed(1)}`).join("") + (points.length ? "h0" : "");
</script>

<template>
  <section class="card" :aria-label="week ? `Gym Bro, ${week.title.join('')}` : 'Gym Bro, your week'" :aria-busy="state.now.is === 'loading'">
    <template v-if="week">
      <header class="head">
        <h1>{{ week.title[0] }}<wbr><span class="more">{{ week.title[1] }}</span></h1>
        <p class="small quiet" :class="{ beside: week.sub[0] === BESIDE }">{{ week.sub[0] }}<wbr><span class="more">{{ week.sub[1] }}</span></p>
      </header>
      <table>
        <thead>
          <tr class="small quiet">
            <th scope="col"><span class="unseen">What</span></th>
            <th scope="col" class="graph"><span class="days" aria-hidden="true"><i v-for="(day, at) in DAYS" :key="at">{{ day }}</i></span><span class="unseen">Day by day</span></th>
            <th scope="col" class="before">{{ week.heads[0] }}</th>
            <th scope="col">{{ week.heads[1] }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in week.rows" :key="row.label">
            <th scope="row">
              <span class="label">{{ row.label }}</span>
              <span class="small quiet" :aria-hidden="row.hintSaid ? true : undefined">{{ row.hint }}</span>
              <span v-if="row.hintSaid" class="unseen">{{ row.hintSaid }}</span>
            </th>
            <td class="graph">
              <svg :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="row.said || 'nothing yet'">
                <path v-if="row.graph.kind === 'line'" :d="line(row.graph.points)" class="line" />
                <template v-else-if="row.graph.kind === 'bars'">
                  <template v-for="(bar, day) in row.graph.bars" :key="day">
                    <line v-if="bar?.look === 'dash'" :x1="day * SLOT + 3" :x2="(day + 1) * SLOT - 3" :y1="H - 1" :y2="H - 1" class="dash" />
                    <rect v-else-if="bar" v-bind="box(bar, day)" rx="1.5" :class="bar.look" />
                  </template>
                  <line v-if="row.graph.aim !== null" x1="0" :x2="W" :y1="H - tall(row.graph.aim)" :y2="H - tall(row.graph.aim)" class="aim" />
                </template>
                <template v-else>
                  <circle v-for="(dot, day) in row.graph.dots" :key="day" :cx="middle(day)" :cy="H / 2" :r="dot ? 3.75 : 1.5" :class="dot === 'done' ? 'on' : dot === 'left' ? 'open' : 'off'" />
                </template>
              </svg>
            </td>
            <td class="before">{{ row.before }}</td>
            <td class="now">{{ row.now }}</td>
          </tr>
        </tbody>
      </table>
      <p v-if="week.off" class="note">{{ week.off }}</p>
      <footer>
        <p class="small quiet key">{{ week.key }}</p>
        <button v-if="week.openAt && state.canOpen" type="button" @click="open(week.openAt)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></svg>
          <span class="fit">Open<wbr><span class="more"> in Gym Bro</span></span>
        </button>
      </footer>
    </template>
    <template v-else>
      <div role="status" class="head">
        <h1><template v-if="failed">Couldn't load<wbr><span class="more"> your week</span></template><i v-else class="bone" style="width: 40%" /></h1>
        <p class="small quiet"><template v-if="failed">{{ state.canRetry ? "Nothing is lost." : "Ask for it again." }}</template><i v-else class="bone" style="width: 60%" /></p>
      </div>
      <div class="small heads" aria-hidden="true" />
      <div v-for="n in 4" :key="n" class="row" aria-hidden="true"><i class="bone" :class="{ still: failed }" style="width: 30%" /><i class="bone" :class="{ still: failed }" style="width: 40%" /></div>
      <footer>
        <button v-if="failed && state.canRetry" type="button" @click="retry">Try again</button>
        <i v-else-if="!failed" class="bone button">&nbsp;</i>
      </footer>
    </template>
  </section>
</template>
