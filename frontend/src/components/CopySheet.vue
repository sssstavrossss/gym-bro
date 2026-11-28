<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRouter } from "vue-router";
import BottomSheet from "./BottomSheet.vue";
import Icon from "./Icon.vue";
import { acceptCopyDate, copyDates, copyDayLabel, moveStart } from "../lib/copyDays";
import { lastPlanDate } from "../lib/dayLog";
import { shortDate, todayInZone } from "../lib/dates";
import { int } from "../lib/format";
import { deviceTimeZone } from "../state/profile";
import { copySelected, discardCopies, findEntry, moveSelected, undoMove, viewed, type LogEntry } from "../state/log";
import { closeCopy, endSelect, toast, ui } from "../ui";

const router = useRouter();
const open = computed(() => ui.sheet === "copy");
/** Move to… takes the entries off the day they're on, so that day can't be picked. */
const moving = computed(() => ui.copyMode === "move");
const verb = computed(() => (moving.value ? "Move" : "Copy"));
const today = computed(() => viewed.today || todayInZone(deviceTimeZone()));
const setup = computed(() => viewed.setupDate);
/** The rows being sent, kept while a move takes them off their day so the sheet doesn't empty under the finger. */
const sending = ref<LogEntry[] | null>(null);
const list = computed(() => sending.value ?? ui.selected
  .map((id) => findEntry(id))
  .filter((entry): entry is LogEntry => entry !== null)
  .sort((a, b) => a.time.localeCompare(b.time)));
const from = computed(() => list.value[0]?.localDate ?? today.value);
const kcal = computed(() => list.value.reduce((sum, entry) => sum + entry.kcal, 0));
const days = computed(() => copyDates(today.value, setup.value));
const target = ref(today.value);
const custom = ref("");
const error = ref("");
const saving = ref(false);
const keys = ref<Record<string, string>>({});

watch(open, (isOpen) => {
  if (!isOpen) return;
  sending.value = null;
  target.value = moving.value ? moveStart(from.value, today.value, days.value) : today.value;
  custom.value = "";
  error.value = "";
  const next: Record<string, string> = {};
  for (const entry of list.value) next[entry.id] = crypto.randomUUID();
  keys.value = next;
});

function named(day: string): string {
  return copyDayLabel(day, today.value) ?? shortDate(day);
}
function choose(day: string) {
  if (!acceptCopyDate(day, today.value, setup.value)) return;
  if (moving.value && day === from.value) {
    error.value = "They're already on that day.";
    return;
  }
  error.value = "";
  target.value = day;
  custom.value = days.value.includes(day) ? "" : day;
}
function pickCustom(event: Event) {
  const value = (event.target as HTMLInputElement).value;
  if (acceptCopyDate(value, today.value, setup.value)) choose(value);
}
const times = computed(() => {
  const rows = list.value;
  if (!rows.length) return "";
  return rows[0].time === rows[rows.length - 1].time ? rows[0].time : `${rows[0].time}–${rows[rows.length - 1].time}`;
});
/** "tomorrow", "today", "yesterday" or the date, for the button and the toast. */
function inSentence(day: string): string {
  return copyDayLabel(day, today.value)?.toLowerCase() ?? shortDate(day);
}
const buttonLabel = computed(() => inSentence(target.value));

async function copy() {
  if (saving.value || !list.value.length) return;
  if (!acceptCopyDate(target.value, today.value, setup.value)) {
    error.value = "Pick a day from setup to a year ahead.";
    return;
  }
  if (moving.value && target.value === from.value) {
    error.value = "They're already on that day.";
    return;
  }
  saving.value = true;
  error.value = "";
  const rows = list.value.slice();
  const count = rows.length;
  const total = kcal.value;
  const source = from.value;
  if (moving.value) {
    sending.value = rows;
    const moved = await moveSelected(rows, target.value, keys.value);
    saving.value = false;
    if (!moved.ok) {
      sending.value = null;
      error.value = moved.message;
      return;
    }
    const move = moved.move;
    done(source, `Moved ${count} item${count > 1 ? "s" : ""} · ${int(total)} kcal to ${inSentence(target.value)}`, () => { void undoMove(move); });
    return;
  }
  const result = await copySelected(rows, target.value, keys.value);
  saving.value = false;
  if (!result.ok) {
    error.value = result.message;
    return;
  }
  const copies = result.copies;
  done(source, `Copied ${count} item${count > 1 ? "s" : ""} · ${int(total)} kcal to ${inSentence(target.value)}`, () => { void discardCopies(copies); });
}

/** Closes the sheet with the toast and its Undo, and shows the day the entries went to. */
function done(source: string, text: string, undo: () => void) {
  const to = target.value;
  // From Add food's card the sheet comes back, so the log stays where it is.
  const toFood = ui.copyReturn === "food";
  ui.copySingle = false;
  endSelect();
  closeCopy(true);
  toast(text, { label: "Undo", run: undo });
  if (to !== source && !toFood) void router.push(to === today.value ? "/log" : `/log/${to}`);
}
</script>

<template>
  <BottomSheet :open="open" :label="`${verb} to`" @close="closeCopy()">
    <template #header>
      <div class="row hdr">
        <div class="col grow">
          <h2 class="t-head">{{ verb }} {{ list.length }} item{{ list.length === 1 ? "" : "s" }} to…</h2>
          <span class="t-label c2">{{ int(kcal) }} kcal · from {{ named(from) }}</span>
        </div>
        <button type="button" class="cbtn" aria-label="Close" @click="closeCopy()">
          <Icon name="x" :size="18" />
        </button>
      </div>
    </template>
    <div class="opts col" role="radiogroup" aria-label="Day">
      <button
        v-for="day in days"
        :key="day"
        type="button"
        role="radio"
        :aria-checked="target === day"
        :aria-disabled="moving && day === from ? 'true' : undefined"
        class="opt row"
        :class="{ on: target === day, here: moving && day === from }"
        @click="choose(day)"
      >
        <span class="t-body grow">{{ named(day) }}<span v-if="day === from" class="c3"> · {{ moving ? "they're here" : "same day (duplicate)" }}</span></span>
        <span class="t-label c3">{{ copyDayLabel(day, today) ? shortDate(day) : "" }}</span>
        <span class="radio" :class="{ on: target === day }"><Icon v-if="target === day" name="check" :size="12" :sw="3.2" /></span>
      </button>
      <label class="opt row" :class="{ on: !!custom && target === custom }">
        <span class="t-body grow">{{ custom ? named(custom) : "Another date…" }}</span>
        <Icon name="cal" :size="16" class="c2" />
        <input
          v-autofocus
          class="dinput"
          type="date"
          :min="setup || undefined"
          :max="lastPlanDate(today)"
          :value="custom"
          aria-label="Pick another date"
          @change="pickCustom"
        />
      </label>
    </div>
    <p class="t-label c2 note"><Icon name="clock" :size="13" /> Times are kept ({{ times }}). Tap an entry afterwards to change it.</p>
    <p v-if="error" class="t-label err" role="alert">{{ error }}</p>
    <button type="button" class="btn primary block t-bodys" :disabled="saving || !list.length" @click="copy">
      {{ saving ? (moving ? "Moving…" : "Copying…") : `${verb} to ${buttonLabel}` }}
    </button>
  </BottomSheet>
</template>

<style scoped>
.hdr { gap: var(--space-m); align-items: center; }
.opts { gap: 0; }
.opt { position: relative; min-height: 48px; gap: var(--space-m); border-bottom: 1px solid var(--color-border); text-align: left; width: 100%; }
.radio { width: 22px; height: 22px; border-radius: var(--radius-m); border: 1.5px solid var(--text-tertiary); display: flex; align-items: center; justify-content: center; flex: none; }
.radio.on { background: var(--color-action); border-color: var(--color-action); color: var(--color-on-action); }
/* Above 0 so WebKit will focus the date control. Still invisible on the row. */
.dinput { position: absolute; inset: 0; opacity: 0.02; width: 100%; height: 100%; cursor: pointer; font-size: 16px; color: transparent; }
.note { margin: 0; display: flex; align-items: center; gap: var(--space-s); }
.err { margin: 0; color: var(--text-primary); }
.can-hover .opt:hover { background: rgba(255, 255, 255, .03); }
/* Move to…: the day the entries are on stays in the list, so nothing shifts, but can't be picked. */
.opt.here { cursor: default; }
.opt.here .t-body, .opt.here .radio { opacity: .4; }
</style>
