<script setup lang="ts">
// The editors' Icon row: the kind the food or recipe will show, and a float to pick it by hand (DESIGN.md).
import { computed, ref } from "vue";
import FoodTile from "./FoodTile.vue";
import Icon from "./Icon.vue";
import PopMenu, { type MenuSection } from "./PopMenu.vue";
import { FOOD_ICONS, foodIconLabel } from "../lib/foodIcons";

const props = defineProps<{
  /** Picked by hand, or null to go by the name. */
  pick: string | null;
  /** What the name gives; null while that isn't known. */
  auto: string | null;
  /** What shows until it is: other for a food, dish for a recipe. */
  fallback: string;
}>();
const emit = defineEmits<{ "update:pick": [key: string | null] }>();

const anchor = ref<Element | null>(null);
const shown = computed(() => props.pick ?? props.auto ?? props.fallback);
const sections = computed<MenuSection[]>(() => [{
  items: [{
    id: "auto",
    label: "From the name",
    value: props.auto ? foodIconLabel(props.auto) : "",
    checked: props.pick === null,
    run: (from) => {
      emit("update:pick", null);
      (from as HTMLElement).focus({ preventScroll: true });
    },
  }],
}]);

function choose(key: string, close: () => void) {
  emit("update:pick", key);
  close();
}
</script>

<template>
  <button
    type="button" class="field t-body icf" aria-haspopup="menu" :aria-expanded="Boolean(anchor)" data-icon-field
    @click="anchor = $event.currentTarget as Element"
  >
    <slot />
    <FoodTile :food="shown" />
    <span class="name">{{ foodIconLabel(shown) }}</span>
    <span class="t-label c2 how">{{ pick === null ? "from the name" : "picked" }}</span>
    <span class="sr-only">, icon</span>
    <Icon name="down" :size="16" class="c2 down" />
  </button>
  <PopMenu :anchor="anchor" label="Icon" :sections="sections" @close="anchor = null">
    <template #default="{ close }">
      <div class="grid" role="group" aria-label="Pick one" data-menu-grid="5">
        <button
          v-for="icon in FOOD_ICONS" :key="icon.key" type="button" class="cell" role="menuitemradio" :aria-checked="pick === icon.key"
          :aria-label="icon.label" :title="icon.label" :data-menu-item="icon.key" @click="choose(icon.key, close)"
        >
          <FoodTile :food="icon.key" :chosen="pick === icon.key" />
        </button>
      </div>
      <span class="t-capn c2 cap">{{ pick ? foodIconLabel(pick) : "Follows the name when you rename it" }}</span>
    </template>
  </PopMenu>
</template>

<style scoped>
.icf { width: 100%; text-align: left; }
.name { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.how { flex: none; }
.down { flex: none; }
.grid { display: grid; grid-template-columns: repeat(5, var(--control-hit)); justify-content: center; border-top: 1px solid var(--color-border); margin-top: var(--space-2xs); padding-top: var(--space-2xs); flex: none; }
.cell { width: var(--control-hit); height: var(--control-hit); display: flex; align-items: center; justify-content: center; padding: 0; border: 0; border-radius: var(--radius-m); background: none; color: inherit; }
.cell:active, .cell:focus-visible { background: var(--color-surface-2); }
.cap { flex: none; text-align: center; padding: var(--space-2xs) var(--space-s); min-height: 1lh; }
</style>
