import { onMounted, onUnmounted } from "vue";

/** Back from another site can bring a page as it was left, with its buttons off and its calls waiting. It opens again instead. */
export function useReloadOnReturn(): void {
  const onShow = (event: PageTransitionEvent) => {
    if (event.persisted) window.location.reload();
  };
  onMounted(() => window.addEventListener("pageshow", onShow));
  onUnmounted(() => window.removeEventListener("pageshow", onShow));
}
