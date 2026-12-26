import { computed, reactive, ref } from "vue";
import { alongRow } from "./dial";
import { cornerKey, keyText, leftNumber, pressNumberKey, stepped, stepKeyText, typedText, type KeyNumber } from "./numberKeys";

/**
 * A row of numbers on the number keys, one of them active: the state behind components/NumberTray.vue. The numbers stay
 * with whoever shows them: `nums` reads them, and `put` keeps one, or null once an empty number is emptied again
 * (`typing`: more digits may follow).
 * `reached` is called as the keys come to a number, before anything is typed on it.
 */
export function useNumberTray(row: { nums: () => KeyNumber[]; put: (key: string, value: number | null, typing?: boolean) => void; start?: number; reached?: () => void }) {
  const at = ref(row.start ?? 0);
  /** What was typed last onto the active number, and the number its screen kept of it. */
  const entry = ref<{ text: string; kept: number | null } | null>(null);
  const nums = computed(row.nums);
  const active = computed(() => nums.value[at.value]);
  /** What has been typed onto the active number, until something else changes it. Null: the next press starts it again. */
  const typed = computed(() => (entry.value && entry.value.kept === active.value.value ? entry.value.text : null));
  /** The active number when it was reached, for one left under its least. */
  let before: number | null;
  /** The numbers that were empty when they were reached: ⌫ empties one of these again. */
  const wasEmpty = new Set<string>();
  function reach(index: number) {
    at.value = index;
    before = active.value.value;
    if (before === null) wasEmpty.add(active.value.key);
    row.reached?.();
  }
  reach(at.value);

  /** Ends the active number, as leaving it does. */
  function settle() {
    const num = active.value;
    const value = leftNumber(num, before);
    entry.value = null;
    if (value !== num.value) row.put(num.key, value);
  }
  function select(index: number) {
    settle();
    reach(index);
  }
  function put(value: number) {
    entry.value = null;
    row.put(active.value.key, value);
  }
  /** One step from the number as it would be left: "82" on a body weight is 82.0 by then, not 8.2. From 0 for one just cleared. */
  function step(by: 1 | -1) {
    const cleared = typed.value !== null && active.value.value === null;
    settle();
    put(stepped(cleared ? { ...active.value, value: 0 } : active.value, by));
  }
  function press(key: string) {
    const num = active.value;
    const next = pressNumberKey(num, typed.value, key);
    if (!next) {
      navigator.vibrate?.(20);
      return;
    }
    const emptied = key === "⌫" && next.value === 0 && !next.text.includes(".") && wasEmpty.has(num.key);
    row.put(num.key, emptied ? null : next.value, true);
    entry.value = emptied ? null : { text: next.text, kept: active.value.value };
  }
  function text(num: KeyNumber): string {
    if (num.key === active.value.key && typed.value !== null) return typedText(num, typed.value);
    return keyText(num, num.value ?? num.ghost);
  }
  /** The same keys on a real keyboard: digits, the point, Backspace, and the arrows as + and −. True when it was one. */
  function hardwareKey(key: string): boolean {
    const point = key === "." || key === ",";
    if (/^\d$/.test(key)) press(key);
    else if (point && cornerKey(active.value) === ".") press(".");
    else if (point && cornerKey(active.value) === "½") press("½");
    else if (key === "Backspace") press("⌫");
    else if (key === "ArrowUp" || key === "ArrowRight") step(1);
    else if (key === "ArrowDown" || key === "ArrowLeft") step(-1);
    else return point;
    return true;
  }
  /** For numbers that stay on a screen: what a keyboard does while one of them has the focus. */
  function onKeydown(event: KeyboardEvent) {
    if (!event.metaKey && !event.ctrlKey && !event.altKey && hardwareKey(event.key)) event.preventDefault();
  }

  return reactive({
    at, nums, active,
    corner: computed(() => cornerKey(active.value)),
    stepText: computed(() => stepKeyText(active.value)),
    last: computed(() => at.value === nums.value.length - 1),
    text, select, press, put, step, settle, hardwareKey, onKeydown,
    /** Along the row, round from the last to the first. */
    go: (by: 1 | -1) => select(alongRow(at.value, by, nums.value.length)),
  });
}
export type NumberTrayState = ReturnType<typeof useNumberTray>;
