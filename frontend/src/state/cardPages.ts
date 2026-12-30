import { computed, reactive } from "vue";
import { DEFAULT_HIDDEN_PAGES, movePage, toggleHidden, type PageCard } from "../lib/cardPages";
import { accountList, saveList } from "./accountLists";

const HIDDEN_LISTS = { macros: "macrosHidden", progress: "progressHidden", training: "trainingNumbersHidden" } as const;
const ORDER_LISTS = { macros: "macrosOrder", progress: "progressOrder", training: "trainingNumbersOrder" } as const;

const hiddenOn = (card: PageCard) => computed(() => accountList(HIDDEN_LISTS[card]) ?? DEFAULT_HIDDEN_PAGES[card]);
const orderOf = (card: PageCard) => computed(() => accountList(ORDER_LISTS[card]) ?? []);

/** Hidden pages per Home card, shared by the cards and the sheet that picks them. Saved on the account. */
export const cardPages = reactive({ macros: hiddenOn("macros"), progress: hiddenOn("progress"), training: hiddenOn("training") });

/** Each card's page order (empty is the default). Saved on the account, like the hidden pages. */
export const pageOrder = reactive({ macros: orderOf("macros"), progress: orderOf("progress"), training: orderOf("training") });

export function setPageShown<T extends string>(card: PageCard, all: readonly T[], page: T, shown: boolean): void {
  saveList(HIDDEN_LISTS[card], toggleHidden(all, cardPages[card], page, shown));
}

/** Moves a page to a place in the card's full list (hidden pages count). */
export function setPagePlace<T extends string>(card: PageCard, all: readonly T[], page: T, to: number): void {
  saveOrder(card, movePage(all, pageOrder[card], page, to));
}

export function resetPageOrder(card: PageCard): void {
  saveOrder(card, []);
}

function saveOrder(card: PageCard, next: readonly string[]): void {
  if (next.join() === pageOrder[card].join()) return;
  saveList(ORDER_LISTS[card], next);
}
