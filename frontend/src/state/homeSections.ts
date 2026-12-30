import { computed, reactive } from "vue";
import { knownSections, toggleSection, type HomeSection } from "../lib/homeSections";
import { accountList, saveList } from "./accountLists";

/** Home cards switched off, shared by Home and Settings → Home sections. Saved on the account. */
export const homeSections = reactive({ hidden: computed(() => knownSections(accountList("homeHidden") ?? [])) });

export function sectionShown(id: HomeSection): boolean {
  return !homeSections.hidden.includes(id);
}

export function setSectionShown(id: HomeSection, shown: boolean): void {
  saveList("homeHidden", toggleSection(homeSections.hidden, id, shown));
}
