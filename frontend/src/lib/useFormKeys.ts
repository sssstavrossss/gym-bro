import { nextTick, reactive, shallowRef, watch, type Ref } from "vue";
import { useNumberTray, type NumberTrayState } from "./useNumberTray";
import { keyboardEntry } from "./viewport";

/**
 * The number keys at the bottom of a form's sheet (a recipe, a plan's workout). A tap on a number opens them on it, Next
 * goes on through the form's numbers with the form scrolling along, and Done, ⌄ or Back puts them away. Each of the
 * form's number buttons names its number in `data-number`.
 */
export function useFormKeys(form: Ref<HTMLElement | null>) {
  const tray = shallowRef<NumberTrayState | null>(null);
  const button = (key: string) => [...(form.value?.querySelectorAll<HTMLElement>("[data-number]") ?? [])].find((el) => el.dataset.number === key);

  watch(
    () => tray.value?.active.key,
    async (key) => {
      if (!key) return;
      // The keys take the bottom of the sheet first, so the middle is the middle of what's left.
      await nextTick();
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      button(key)?.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
    },
  );

  /** Opens the keys on a number of `row`. Open already, they move to it and keep the row they have. */
  function open(row: Parameters<typeof useNumberTray>[0], at: number) {
    if (tray.value) tray.value.select(at);
    else tray.value = useNumberTray({ ...row, start: at });
  }
  /** Ends the number the keys are on and takes them away, for when something else takes over. */
  function close() {
    tray.value?.settle();
    tray.value = null;
  }
  /** Done, ⌄ and Back: the focus goes to the number the keys were on. */
  function done() {
    const key = tray.value?.active.key;
    close();
    if (key) void nextTick(() => button(key)?.focus({ preventScroll: true }));
  }
  // With a mouse or a trackpad the form has text fields instead.
  watch(keyboardEntry, close);

  /** What a real keyboard does while the keys are up. Enter on one of the keys is a tap on it. */
  function onKeydown(event: KeyboardEvent) {
    if (event.key === "Escape" || (event.key === "Enter" && (event.target as Element).matches("[data-cell-num]"))) {
      event.preventDefault();
      event.stopPropagation();
      done();
    } else tray.value?.onKeydown(event);
  }

  /** Are the keys on this number? */
  const on = (key: string) => tray.value?.active.key === key;
  /** A number as its form shows it: as it's typed while the keys are on it, else the form's own `text`. */
  const shown = (key: string, text: string) => {
    const now = tray.value;
    return now && on(key) && now.active.value != null ? now.text(now.active) : text;
  };

  return reactive({ tray, open, close, done, onKeydown, on, shown });
}
