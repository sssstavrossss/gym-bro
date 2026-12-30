import { computed } from "vue";
import { readFanLayout, sameFan, writeFanLayout, type FanLayout } from "../lib/fanPages";
import { accountList, saveList } from "./accountLists";

/** The + fan's pages, for the fan and its editor. Saved on the account; empty there is the default. */
export const fanLayout = computed<FanLayout>(() => readFanLayout(accountList("fanPages") ?? []));

export function saveFanLayout(pages: FanLayout): void {
  if (sameFan(pages, fanLayout.value)) return;
  saveList("fanPages", writeFanLayout(pages));
}
