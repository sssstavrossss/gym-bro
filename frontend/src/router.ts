import { CONNECT_PATH } from "./lib/connect";
import ConnectView from "./views/ConnectView.vue";
import LogView from "./views/LogView.vue";
import ProfileView from "./views/ProfileView.vue";
import ProgressView from "./views/ProgressView.vue";
import SetupView from "./views/SetupView.vue";
import TodayView from "./views/TodayView.vue";
import TrainView from "./views/TrainView.vue";

export const routes = [
  { path: "/", redirect: "/today" },
  { path: "/today", component: TodayView },
  { path: "/log", component: LogView },
  { path: "/log/:date", component: LogView },
  { path: "/train", component: TrainView },
  { path: "/progress", component: ProgressView },
  { path: "/profile", component: ProfileView },
  { path: "/setup", component: SetupView },
  { path: CONNECT_PATH, component: ConnectView },
  // A shared plan's link and a library page's (state/keptLink.ts keeps them through sign-in, then opens them on Train).
  { path: "/p/:token", redirect: "/train" },
  { path: "/library/:id", redirect: "/train" },
];
