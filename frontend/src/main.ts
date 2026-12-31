import { createApp } from "vue";
import { createRouter, createWebHistory } from "vue-router";
import App from "./App.vue";
import { installBack } from "./back";
import { vAutofocus } from "./lib/autofocus";
import { keepPageAtTop } from "./lib/pageTop";
import { routes } from "./router";
import { applyAccent, applyTheme, readAccent, readTheme } from "./lib/theme";
import { keepLink } from "./state/keptLink";
import "./styles/main.css";
import "./styles/depth.css";

applyTheme(readTheme());
applyAccent(readAccent());
// A shared plan's link, a library page's, or an AI asking to connect: kept before signing in leaves the page, opened
// once you're in.
keepLink(location.pathname + location.search);

const router = createRouter({
  history: createWebHistory(),
  routes,
});

function dynamicType() {
  const px = parseFloat(getComputedStyle(document.documentElement).fontSize) || 17;
  document.documentElement.classList.toggle("dt-l", px >= 22);
  document.documentElement.classList.toggle("dt-xl", px >= 28);
}
dynamicType();
window.addEventListener("resize", dynamicType);
keepPageAtTop(window, document);

if ("serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
}

installBack(router);

createApp(App).directive("autofocus", vAutofocus).use(router).mount("#app");
