<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useBack } from "../back";
import { useDialogFocus } from "../lib/focusTrap";
import { sheetFit } from "../lib/layout";
import { vp } from "../lib/viewport";

/** back: what system Back does while the sheet shows a screen with a ← (that ←). Without it, Back closes the sheet. */
const props = defineProps<{ open: boolean; label: string; full?: boolean; back?: (() => void) | null }>();
const emit = defineEmits<{ close: [] }>();
useBack(
  () => props.open,
  () => (props.back ? props.back() : emit("close")),
);
const root = ref<HTMLElement | null>(null);
/** The part that scrolls, for a sheet that puts it back where it was (WorkoutSheet). */
const body = ref<HTMLElement | null>(null);
defineExpose({ body });
const restoreFocus = useDialogFocus(() => props.open, root);
const dy = ref(0);
const dragging = ref(false);
const keyboard = ref(0);
/** How far iOS scrolled the view up to show a field low in the sheet; the sheet's top follows it (`--view-shift`). */
const shift = ref(0);
/** The keyboard is up, whether it covers the sheet or iOS scrolled the view up for it: no room for the home indicator. */
const raised = ref(false);
/** Tap Build in Settings five times: the raw numbers iOS gives, on screen, to fix the keyboard on a real phone. */
const kbDebug = ref("");
let startY = 0;
let lastY = 0;
let lastT = 0;
let v = 0;

/**
 * Fits the sheet to the part of the screen that shows (`sheetFit`), measured from its own frame: iOS scrolls the view
 * up for a field at the bottom as a visual-viewport pan in Safari, or a page scroll in a Home Screen app.
 */
function syncKeyboard() {
  const viewport = window.visualViewport;
  const frame = root.value?.getBoundingClientRect();
  const fit = viewport && frame ? sheetFit(frame.top, frame.height, viewport.offsetTop, viewport.height) : { shift: 0, bottom: 0 };
  keyboard.value = fit.bottom;
  shift.value = fit.shift;
  raised.value = !!viewport && !!frame && frame.height - viewport.height >= 120;
  kbDebug.value = debugOn() && viewport && frame
    ? [
        `inner ${window.innerHeight} scrollY ${Math.round(window.scrollY)}`,
        `vv ${Math.round(viewport.height)} top ${Math.round(viewport.offsetTop)}`,
        `frame ${Math.round(frame.top)} h ${Math.round(frame.height)} app ${Math.round(document.querySelector(".app")?.scrollTop ?? 0)}`,
        `shift ${fit.shift} bottom ${fit.bottom}`,
      ].join("\n")
    : "";
}
function debugOn(): boolean {
  try {
    return localStorage.getItem("gymbro-kbdebug") === "1";
  } catch {
    return false;
  }
}
/** A scroll of the page or of what holds the sheet moves it; a list scrolling inside it doesn't. */
function onScroll(event: Event) {
  const target = event.target;
  if (target === document || (target instanceof Node && root.value && target.contains(root.value))) syncKeyboard();
}
watch(
  () => props.open,
  (open) => {
    if (open) void nextTick(syncKeyboard);
  },
);

onMounted(() => {
  syncKeyboard();
  window.visualViewport?.addEventListener("resize", syncKeyboard);
  window.visualViewport?.addEventListener("scroll", syncKeyboard);
  window.addEventListener("scroll", onScroll, true);
});
onBeforeUnmount(() => {
  window.visualViewport?.removeEventListener("resize", syncKeyboard);
  window.visualViewport?.removeEventListener("scroll", syncKeyboard);
  window.removeEventListener("scroll", onScroll, true);
});

function down(e: PointerEvent) {
  const t = e.target as HTMLElement;
  if (vp.desktop || t.closest("button, input, a")) return;
  dragging.value = true;
  startY = lastY = e.clientY;
  lastT = e.timeStamp;
  v = 0;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}
function move(e: PointerEvent) {
  if (!dragging.value) return;
  dy.value = Math.max(0, e.clientY - startY);
  const dt = e.timeStamp - lastT;
  if (dt > 0) v = (e.clientY - lastY) / dt;
  lastY = e.clientY;
  lastT = e.timeStamp;
}
function up() {
  if (!dragging.value) return;
  dragging.value = false;
  if (dy.value > 120 || v > 0.6) emit("close");
  dy.value = 0;
}

const sheetStyle = computed(() => {
  const style: Record<string, string> = {};
  if (keyboard.value > 0) style["--keyboard"] = `${keyboard.value}px`;
  if (shift.value > 0) style["--view-shift"] = `${shift.value}px`;
  if (dy.value) style.transform = `translateY(${dy.value}px)`;
  return style;
});
</script>

<template>
  <Transition name="sheet" @after-leave="restoreFocus">
    <div v-if="open" ref="root" class="sheet-root" :class="{ panel: vp.desktop }" role="dialog" aria-modal="true" :aria-label="label" tabindex="-1">
      <div class="scrim" @click="emit('close')" />
      <div class="sheet" :class="{ dragging, full: full && !vp.desktop, kb: raised }" :style="sheetStyle">
        <div class="drag-zone" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up">
          <div class="grabber-row"><div class="grabber" /></div>
          <slot name="header" />
        </div>
        <div ref="body" class="sheet-body">
          <slot />
        </div>
        <div v-if="$slots.footer" class="sheet-foot" data-toast-floor>
          <slot name="footer" />
        </div>
      </div>
      <pre v-if="kbDebug && full" class="kbdebug" aria-hidden="true">{{ kbDebug }}</pre>
      <!-- Behind the keyboard: iOS's keyboard and its ^ ˅ ✓ bar float with gaps and glass that showed the page under the sheet. -->
      <div v-if="keyboard > 0 && !vp.tablet && !vp.desktop" class="kbfill" :style="{ height: `${keyboard}px` }" aria-hidden="true" />
    </div>
  </Transition>
</template>

<style scoped>
.sheet-root { position: absolute; inset: 0; z-index: 30; overscroll-behavior: none; }
.scrim { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.6); transition: opacity .3s; }
.sheet {
  position: absolute; left: 0; right: 0;
  bottom: var(--keyboard, 0px);
  top: auto;
  /* The top stays in sight when iOS scrolls the view up for a field at the bottom (--view-shift). */
  max-height: calc(100dvh - var(--sat) - var(--keyboard, 0px) - var(--view-shift, 0px) - 10px);
  background: var(--color-surface); border-radius: var(--radius-xl) var(--radius-xl) 0 0;
  padding: var(--space-m) var(--space-screen) max(var(--sab), var(--space-screen));
  display: flex; flex-direction: column; gap: var(--space-m);
  overflow: hidden; min-height: 0;
  transition: transform .3s cubic-bezier(.2, .8, .2, 1);
  box-shadow: var(--d-edge), 0 -10px 30px rgb(0 0 0 / .45);
}
.sheet.dragging { transition: none; }
/* With the keyboard up the home indicator is under it, so the sheet needs no room for it. */
.sheet.kb { padding-bottom: var(--space-s); }
.kbdebug { position: fixed; left: 4px; top: calc(var(--sat) + 4px); z-index: 99; margin: 0; padding: 4px 6px; font: 11px/1.3 ui-monospace, monospace; background: rgba(0, 0, 0, 0.75); color: #fff; border-radius: 6px; pointer-events: none; }
.kbfill { position: absolute; left: 0; right: 0; bottom: 0; background: var(--color-surface); pointer-events: none; }
.drag-zone { display: flex; flex-direction: column; gap: var(--space-m); touch-action: none; flex: none; }
.grabber-row { display: flex; justify-content: center; }
.grabber { width: 36px; height: 5px; border-radius: 3px; background: var(--color-track); }
.sheet-body {
  flex: 1 1 auto; min-height: 0;
  overflow-x: hidden; overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  touch-action: pan-y;
  display: flex; flex-direction: column; gap: var(--space-m);
}
.sheet-foot {
  flex: none; display: flex; flex-direction: column; gap: var(--space-m);
  padding-top: var(--space-m); border-top: 1px solid var(--color-border);
  background: var(--color-surface);
}
.is-tablet .sheet { left: max(16px, calc(50% - 300px)); right: max(16px, calc(50% - 300px)); }
.is-tablet .sheet:not(.full) {
  bottom: max(16px, var(--keyboard, 0px));
  border-radius: var(--radius-xl);
  max-height: calc(100dvh - var(--sat) - 32px - var(--keyboard, 0px));
}
/* Food sheet matches the prototype: full height, not a short panel over Today. */
.sheet.full {
  top: calc(var(--sat) + 10px + var(--view-shift, 0px));
  bottom: var(--keyboard, 0px);
  max-height: calc(100dvh - var(--sat) - 10px - var(--keyboard, 0px) - var(--view-shift, 0px));
}
.is-tablet .sheet.full {
  top: max(24px, calc(100dvh - 900px));
  bottom: max(16px, var(--keyboard, 0px));
}
.panel .scrim { background: rgba(0, 0, 0, 0.45); }
.panel .sheet {
  top: 12px; bottom: max(12px, var(--keyboard, 0px)); right: 12px; left: auto;
  width: 460px; max-height: calc(100dvh - 24px - var(--keyboard, 0px));
  border-radius: var(--radius-xl); padding: var(--space-xl) var(--space-xl) var(--space-xl);
}
.panel .grabber-row { display: none; }
.sheet-enter-active, .sheet-leave-active { transition: opacity .3s; }
.sheet-enter-active .sheet, .sheet-leave-active .sheet { transition: transform .3s cubic-bezier(.2, .8, .2, 1); }
.sheet-enter-from .scrim, .sheet-leave-to .scrim { opacity: 0; }
.sheet-enter-from .sheet, .sheet-leave-to .sheet { transform: translateY(100%); }
.sheet-enter-from.panel .sheet, .sheet-leave-to.panel .sheet { transform: translateX(24px); }
</style>
