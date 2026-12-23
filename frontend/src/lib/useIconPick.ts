import { onScopeDispose, ref, watch } from "vue";
import { getNameIcons } from "../api";

export const ICON_LOOKUP_MS = 300;

/** What a blank name gives. */
const BLANK = { food: "other", recipe: "dish" } as const;

export interface StoredIcon {
  icon?: string;
  iconPick?: string | null;
}

/**
 * An editor's Icon row: the kind picked by hand (null: from the name), and what the name alone gives, asked of
 * the server as it is typed. The last name asked wins; without an answer the last one stays.
 */
export function useIconPick(kind: "food" | "recipe", name: () => string) {
  const pick = ref<string | null>(null);
  /** Null until known: a new row, or a stored pick whose name hasn't been answered for yet. */
  const auto = ref<string | null>(null);
  let saved: string | null = null;
  let asked = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function ask(text: string) {
    const turn = ++asked;
    clearTimeout(timer);
    if (!text) {
      auto.value = BLANK[kind];
      return;
    }
    timer = setTimeout(() => {
      void getNameIcons(text).then((answer) => {
        if (turn === asked) auto.value = answer[kind];
      }).catch(() => undefined);
    }, ICON_LOOKUP_MS);
  }
  watch(() => name().trim(), ask, { immediate: true });
  onScopeDispose(() => clearTimeout(timer));

  /** Takes a saved food or recipe, or nothing for a new one. */
  function reset(stored?: StoredIcon) {
    saved = stored?.iconPick ?? null;
    pick.value = saved;
    auto.value = (saved === null && stored?.icon) || null;
  }

  /** The write's `icon`: nothing while the pick is as it was saved. */
  function write(): { icon?: string } {
    return pick.value === saved ? {} : { icon: pick.value ?? "auto" };
  }

  return { pick, auto, reset, write };
}
