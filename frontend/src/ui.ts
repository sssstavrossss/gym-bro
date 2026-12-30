import { reactive } from "vue";
import { todayInZone, todayIso } from "./lib/dates";
import { lastPlanDate } from "./lib/dayLog";
import { primeAmount, primeKeyboard, rememberOpener } from "./lib/focusField";
import { keyboardEntry } from "./lib/viewport";
import type { PageCard } from "./lib/cardPages";
import type { DialSpec } from "./lib/dial";
import { overPicker } from "./lib/pickers";
import type { ExerciseArea } from "./lib/exercises";
import type { FoodPage } from "./lib/foodPages";
import type { PlanKindId, ScratchKind, Split } from "./lib/plan";
import type { RaceType } from "./lib/race";
import type { SheetName } from "./lib/layout";
import { emptySelection, type Selection } from "./lib/selection";
import { TOAST_LIFE, TOAST_SHORT, enqueue, frontTimer, toastLife, type QueuedToast, type ToastAction, type ToastMerge } from "./lib/toastQueue";
import { deviceTimeZone } from "./state/profile";

/** Life happens' screens, one per kind. */
export type LifeView = "away" | "sick" | "sore" | "busy" | "race";

/** Add food tabs. Describe shows only when the server can describe meals. */
export type FoodTab = "search" | "describe" | "quick";

export type SettingsView = "main" | "home" | "country" | "ai" | "reset";

export const ui = reactive({
  sheet: null as SheetName | null,
  /**
   * The picker open over whatever is on screen: the number keys (NumberPopup) or the number wheel (NumberDial), as
   * lib/pickers.ts has it for the number tapped. It holds a row of numbers (`fields`, one for most screens), on the one
   * at `at`, under `title`; `origin` is where the wheel springs out of.
   */
  dial: null as null | { picker: "keys" | "wheel"; title: string; fields: DialField[]; at: number; origin: { x: number; y: number } | null },
  foodTab: "search" as FoodTab,
  /** The Add food page the Search tab opens on (the fan's Recipes, My foods and Groups open on theirs). */
  foodPage: "recent" as FoodPage,
  /** Food open in the detail view. Null on the search list. */
  detailFoodId: null as string | null,
  /** Custom food editor. A seed may carry a name and quick-add numbers, never invented nutrients. */
  foodEditor: null as null | {
    id?: string;
    seed?: { name?: string; kcal?: number; protein?: number; fat?: number; carbs?: number; barcode?: string };
    ret: "list" | "detail";
  },
  /** The barcode scanner is open over the search list. */
  foodScan: false,
  editEntryId: null as string | null,
  /** Waiting toasts: [0] is in front and counting down, [1] shows its edge behind, the rest wait unseen. */
  toasts: [] as QueuedToast[],
  weightDate: todayIso(),
  /** Local date the open food sheet will log to. Today unless a past day asked. */
  foodDate: todayIso(),
  accReturn: null as null | "weight",
  keepWeightDraft: false,
  /** Log multi-select. The bar offers Copy to…, Move to…, Save as group, and Delete. */
  selecting: false,
  selected: [] as string[],
  /** Last row clicked, so Shift can extend a range. */
  anchor: null as string | null,
  /** Opened from one row, so closing Copy to… also leaves select mode. */
  copySingle: false,
  /** Copy to… was opened from Add food's "added" card, so closing it goes back there. */
  copyReturn: null as null | "food",
  /** The day sheet copies the entries, or moves them (Move to…: the originals go). */
  copyMode: "copy" as "copy" | "move",
  /** Edit food was opened from a row on Add food's "added" card, so leaving it goes back to the search. */
  editFromAdded: false,
  /** Select mode on Add food's "added" card. The card's own buttons act on it, apart from the log's selection. */
  addedPick: emptySelection() as Selection,
  /** Entries the group sheet will save. */
  groupEntryIds: [] as string[],
  /** Food sheet to reopen after naming a group. Null returns to the log. */
  groupReturn: null as null | "food",
  /** The food sheet was only covered by Save as group or a recipe, so keep its session. */
  resumeFood: false,
  /** Recipe sheet. create with entry ids is Save as recipe. */
  recipeMode: null as null | "create" | "edit" | "log",
  recipeId: null as string | null,
  recipeEntryIds: [] as string[],
  /** Food sheet, select mode, or logging the recipe again (Edit on Log recipe) when the recipe sheet closes. */
  recipeReturn: null as null | "food" | "select" | "log",
  /** Nutrient open in the nutrient sheet, for the day the Home card shows, with that day's kcal target. */
  nutrient: null as null | { key: string; kcalTarget: number | null },
  /** Exercise open in the how-to sheet (Train → Exercises). */
  exercise: null as string | null,
  /** The how-to is open over the workout, the library or the month recap, which stays open under it. */
  exerciseOver: false,
  /** The exercise page's view, as asked for when it opened (null: Numbers when the exercise has been done). */
  exerciseView: null as ExerciseView | null,
  /** The body area the library sheet opens on (Train's Explore chips). */
  exercisesArea: "all" as ExerciseArea,
  /** The library opens with the search field focused only from Train's search button, so browsing an area doesn't raise the keyboard. */
  exercisesSearch: false,
  /** The view the workout sheet opens on, once: Describe from Train's start card. */
  workoutView: null as null | "describe",
  /** The split a new plan opens on: Your own from Build your own, or a kind from Explore → Plans. Null follows the days. */
  planSplit: null as Split | null,
  /**
   * New plan opened from Add a plan, for Gym (its goals only) or Hybrid (Hyrox, no goal row); Back goes to Add a plan.
   * Null otherwise.
   */
  planKind: null as "gym" | "hybrid" | null,
  /** The plan library (components/PlansSheet.vue): the kind it opens on, and whether Add a plan opened it, so ‹ goes back there. */
  plansKind: "gym" as PlanKindId,
  plansFrom: "explore" as "add" | "explore",
  /** A written plan to open the library on (What next, after a plan's last week; a library page's link). */
  plansPick: null as string | null,
  /** A shared plan's link code to open the library's page on, fitted to you (docs/training.md → Sharing a plan). */
  plansShare: null as string | null,
  /** Plans opens on Imported (Save for later, and back from a kept plan), else All. */
  plansFilter: "all" as "all" | "ours" | "imported",
  /**
   * Import a plan (components/PlanImportSheet.vue; docs/training.md → Importing a plan): its kind, what opened it (‹
   * goes back there), and the page it opens on: the sheet, From your workouts, or a kept plan (`importSavedId`).
   */
  importKind: "gym" as PlanKindId,
  importFrom: "add" as "add" | "plans" | "train",
  importStart: "sheet" as "sheet" | "workouts" | "saved",
  importSavedId: null as string | null,
  /** The Cardio or Mobility setup (components/PlanScratchSheet.vue): which, new or Edit plan for `planEditId`. */
  scratchKind: "cardio" as ScratchKind,
  /** The plan sheet opens on Update plan: what Your training's changes would do to it, to confirm. */
  planUpdate: false,
  /** The plan sheet makes a new plan from the current one (`openPlanAfresh`). */
  planAfresh: false,
  /** The active plan the plan sheet changes (Edit plan, Update plan, Make a new plan); null makes a new one beside the others. */
  planEditId: null as string | null,
  /** The plan whose next workout Log it is logging (components/SessionLogSheet.vue). */
  sessionLogPlanId: null as string | null,
  /** Log it for a run a life event moved onto the bike: its distance is a ride's. */
  sessionLogBike: false,
  /**
   * Life happens (components/LifeSheet.vue): the screen open (the kinds to pick from, or one kind's), the event it
   * changes (null: a new one), whether it came from the kinds, so ‹ goes back there, and a new race's day and type
   * when an import's check page adds the race its plan ends with.
   */
  life: { view: "pick", id: null, fromPick: false } as { view: "pick" | LifeView; id: string | null; fromPick: boolean; race?: { day: string; type: RaceType } | null },
  /** The plan workout open in the editor (components/PlanWorkoutSheet.vue). */
  planWorkoutId: null as string | null,
  /** The plan open in its sheet (components/PlanViewSheet.vue): an active or past plan's id (null: the first active plan). */
  planViewId: null as string | null,
  /** Edit plan or a workout's editor opened from the plan's sheet: Back and saving go back to it. */
  planReturn: false,
  /** The clash Fix is open on (components/FixSheet.vue), by its key in lib/sideBySide.ts `clashesOf`. */
  fixKey: null as string | null,
  /** The block review open (components/BlockReviewSheet.vue): its plan, its block, and what opened it, for Back. */
  review: null as { planId: string; block: number; from: ReviewFrom } | null,
  /** The lift "What to try" is about (components/StuckLiftSheet.vue). */
  stuckId: null as string | null,
  /** It's open over the exercise page, which stays open under it. */
  stuckOver: false,
  /** How strength went through the cut going now ("Steady", "+4%"), as Home's diet row says it (components/CutSheet.vue). */
  cutStrength: "",
  /** The block review is open over the exercise page (from its plan strip), which stays open under it, as it was. */
  reviewOver: false,
  /** The swipe card whose pages the card pages sheet picks. */
  cardPages: "progress" as PageCard,
  /** The card pages sheet is open over another sheet (a cog on Add food or a recipe), which stays open under it. */
  cardPagesOver: false,
  /** The + fan's editor is open over the fan (from its cog), which stays open under it. */
  fanPagesOver: false,
  /** Your training is open over Settings, so closing it goes back there. */
  trainingOver: false,
  /** Your training opens on Priorities with this muscle picked ("Grow hamstrings first"), then it's cleared. */
  trainingPick: null as string | null,
  /** Import opened over Settings: closing it goes back there. */
  importOver: false,
  /** Life happens' Race opened over an import's check page (Add the race to Life happens): closing it goes back there. */
  lifeOver: false,
  /** The page Settings opens on: its list, Home sections (from Home when every card is off), the food country (from its toast), or Connected AIs (from the Allow page). */
  settingsView: "main" as SettingsView,
});

let toastSeq = 0;
const toastClock = frontTimer(TOAST_LIFE, () => dismissToast());

/**
 * Shows a toast at the bottom of the screen. It waits behind the ones already showing, and its time (4 s, or 6 s
 * with a button) starts when it reaches the front. One with Undo cuts plain toasts ahead of it to a second each.
 * Toasts with the same `merge` kind arriving back to back become one.
 */
export function toast(text: string, action?: ToastAction, options: { error?: boolean; merge?: ToastMerge } = {}): void {
  const spec = { text, ...(action ? { action } : {}), ...(options.error ? { error: true } : {}), ...(options.merge ? { merge: options.merge } : {}) };
  const next = enqueue(ui.toasts, spec, ++toastSeq);
  ui.toasts = next.queue;
  if (next.restart) toastClock.start(toastLife(ui.toasts[0]));
  else if (next.cut) toastClock.shorten(TOAST_SHORT);
}

/** A failure: the alert icon, announced at once. */
export function toastError(text: string): void {
  toast(text, undefined, { error: true });
}

/** Takes the front toast away (its time ran out, it was thrown off, or its button was tapped). The next one comes forward. */
export function dismissToast(id?: number): void {
  const front = ui.toasts[0];
  if (!front || (id != null && front.id !== id)) return;
  ui.toasts = ui.toasts.slice(1);
  toastClock.stop();
  if (ui.toasts.length) toastClock.start(toastLife(ui.toasts[0]));
}

export function runToastAction(): void {
  const front = ui.toasts[0];
  if (!front) return;
  dismissToast(front.id);
  front.action?.run();
}

/** A finger (or the pointer) on the front toast stops its clock until it lets go. */
export function holdToast(held: boolean): void {
  if (held) toastClock.pause();
  else toastClock.resume();
}

/** Clears every toast at once (sign-out, tests). */
export function clearToasts(): void {
  ui.toasts = [];
  toastClock.stop();
}

export function openSettings(view: SettingsView = "main"): void {
  ui.settingsView = view;
  ui.sheet = "settings";
}

export function openNotifications(): void {
  ui.sheet = "notifications";
}

/**
 * Picks which pages a swipe card shows. From Home it is a sheet of its own. From a cog inside
 * another sheet it opens over that sheet, so what was typed there stays.
 */
export function openCardPages(card: PageCard): void {
  ui.cardPages = card;
  if (ui.sheet && ui.sheet !== "card-pages") {
    ui.cardPagesOver = true;
    return;
  }
  ui.cardPagesOver = false;
  ui.sheet = "card-pages";
}

export function closeCardPages(): void {
  if (ui.cardPagesOver) ui.cardPagesOver = false;
  else closeSheet();
}

/**
 * Arranges the + fan's pages. It opens over the fan (its cog) or Settings, so closing it goes back
 * to what was under it.
 */
export function openFanPages(): void {
  if (ui.sheet && ui.sheet !== "fan-pages") {
    ui.fanPagesOver = true;
    return;
  }
  ui.fanPagesOver = false;
  ui.sheet = "fan-pages";
}

export function closeFanPages(): void {
  if (ui.fanPagesOver) ui.fanPagesOver = false;
  else closeSheet();
}

/** Your training (components/TrainingSheet.vue). From Settings it opens over it, so closing goes back there. */
export function openTraining(): void {
  if (ui.sheet && ui.sheet !== "training") {
    ui.trainingOver = true;
    return;
  }
  ui.trainingOver = false;
  ui.sheet = "training";
}

/**
 * Grow a muscle first (docs/training.md → Muscles left behind): Your training opens straight on Priorities with the
 * muscle picked. Done keeps it, as any pick, and Update plan takes it into the plan.
 */
export function openGrowFirst(muscle: string): void {
  ui.trainingPick = muscle;
  openTraining();
}

export function closeTraining(): void {
  if (ui.trainingOver) ui.trainingOver = false;
  else closeSheet();
}

/** What works offline, what is waiting to send, and how old the numbers are. */
export function openOffline(): void {
  ui.sheet = "offline";
}

/** Detail for one ring on the Home nutrient card. */
export function openNutrient(key: string, kcalTarget: number | null): void {
  ui.nutrient = { key, kcalTarget };
  ui.sheet = "nutrient";
}

/** The exercise library on its own sheet, from the search button on Train or an Explore chip (its area). */
export function openExercises(area: ExerciseArea = "all", search = false): void {
  ui.exercisesArea = area;
  ui.exercisesSearch = search;
  ui.exerciseOver = false;
  ui.sheet = "exercises";
}

export type ExerciseView = "numbers" | "howto";

/**
 * One exercise's page: its numbers, or how to do it (photos, muscles and steps). `view` picks one; without it, Numbers
 * when the exercise is in your history. From the workout, the library or the month recap it opens over it.
 */
export function openExercise(id: string, view: ExerciseView | null = null): void {
  ui.exercise = id;
  ui.exerciseView = view;
  if (ui.sheet === "workout" || ui.sheet === "exercises" || ui.sheet === "recap") {
    ui.exerciseOver = true;
    return;
  }
  ui.exerciseOver = false;
  ui.sheet = "exercise";
}

export function closeExercise(): void {
  if (ui.exerciseOver) ui.exerciseOver = false;
  else closeSheet();
}

/** The workout being logged, full height. Starting one is up to the caller (state/workout.ts). `describe` opens it on
 * Describe a workout instead of the list. */
export function openWorkout(view: "describe" | null = null): void {
  // Describe opens in its box (components/GrowBox.vue): prime the keyboard in this tap, for iOS.
  if (view === "describe") primeKeyboard();
  ui.workoutView = view;
  ui.exerciseOver = false;
  ui.sheet = "workout";
}

/**
 * New plan, beside the others (components/PlanSheet.vue), starting on `split` when given; or with `planId`, Edit plan
 * for that one. From the plan's sheet (`fromView`), Back and saving go back to it.
 */
export function openPlan(split: Split | null = null, fromView = false, planId: string | null = null, kind: "gym" | "hybrid" | null = null): void {
  ui.planEditId = planId;
  ui.planSplit = split;
  ui.planKind = kind;
  ui.planUpdate = false;
  ui.planAfresh = false;
  ui.planReturn = fromView;
  ui.sheet = "plan";
}

/**
 * Add a plan (components/PlanAddSheet.vue): what it's for, Gym, Hybrid, Cardio or Mobility, then how: built for you
 * or from scratch. From Your plans → Add and Make a plan.
 */
export function openPlanAdd(): void {
  ui.planKind = null;
  ui.planEditId = null;
  ui.planReturn = false;
  ui.sheet = "plan-add";
}

/**
 * A Cardio or Mobility plan's setup (components/PlanScratchSheet.vue): new from Add a plan, or with `planId` its Edit
 * plan. From the plan's sheet (`fromView`), Back and saving go back to it.
 */
export function openPlanScratch(kind: ScratchKind, planId: string | null = null, fromView = false): void {
  ui.scratchKind = kind;
  ui.planEditId = planId;
  ui.planKind = null;
  ui.planReturn = fromView;
  ui.sheet = "plan-scratch";
}

/** A plan's own sheet: its workouts and its history, active or past (null: the first active plan). */
export function openPlanView(id: string | null = null): void {
  ui.planViewId = id;
  ui.planReturn = false;
  ui.sheet = "plan-view";
}

/** What opened a block's review: Up next, Workout done, the plan's History, an exercise's plan strip, Home's. */
export type ReviewFrom = "train" | "done" | "history" | "exercise" | "home";

/**
 * A block's review (components/BlockReviewSheet.vue; docs/training.md → Block review), from Up next, Workout done,
 * the plan's History, or a chart's plan strip (docs/training.md → Plans on the charts). Back goes to Workout done or
 * History as they were; from an exercise's page it opens over the page, and ← or × comes back to it as it was. From
 * Up next and Home there's only ×.
 */
export function openBlockReview(planId: string, block: number, from: ReviewFrom): void {
  ui.review = { planId, block, from };
  if (from === "exercise" && ui.exercise != null && (ui.sheet === "exercise" || ui.exerciseOver)) {
    ui.reviewOver = true;
    return;
  }
  ui.reviewOver = false;
  ui.sheet = "block-review";
}

/** The review closes: back to the exercise page it opened over, else shut. */
export function closeReview(): void {
  if (ui.reviewOver) ui.reviewOver = false;
  else closeSheet();
}

/**
 * What to try for a stuck lift (components/StuckLiftSheet.vue; docs/training.md → Stuck lifts). From the exercise's
 * page it opens over it, and × goes back there.
 */
export function openStuckLift(exerciseId: string): void {
  ui.stuckId = exerciseId;
  if (ui.exercise != null && (ui.sheet === "exercise" || ui.exerciseOver)) {
    ui.stuckOver = true;
    return;
  }
  ui.stuckOver = false;
  ui.sheet = "stuck";
}

export function closeStuckLift(): void {
  if (ui.stuckOver) ui.stuckOver = false;
  else closeSheet();
}

/** How steep the cut is (components/CutSheet.vue; docs/training.md → Steep cuts), from Home's diet row, which says how strength went. */
export function openCut(strength: string): void {
  ui.cutStrength = strength;
  ui.sheet = "cut";
}

/** The month recap, on the newest one (state/recap.ts). */
export function openRecap(): void {
  ui.sheet = "recap";
}

/** Fix on a clash between plans (components/FixSheet.vue; docs/training.md → Plans side by side), from Up next. */
export function openFix(key: string): void {
  ui.fixKey = key;
  ui.sheet = "fix";
}

/** Past plans: ended ones, to look back at, use again or delete (components/PastPlansSheet.vue). */
export function openPastPlans(): void {
  ui.planReturn = false;
  ui.sheet = "past-plans";
}

/** Back from Edit plan or a workout's editor: to the plan's sheet when it opened them, else closed. */
export function closePlanChild(): void {
  if (!ui.planReturn) {
    closeSheet();
    return;
  }
  ui.planReturn = false;
  ui.sheet = "plan-view";
}

/**
 * Make a new plan, back after a break: the New plan pages, filled in from the current plan, and saving starts the
 * sequence over from today (docs/training.md → Long breaks).
 */
export function openPlanAfresh(planId: string): void {
  ui.planEditId = planId;
  ui.planKind = null;
  ui.planReturn = false;
  ui.planSplit = null;
  ui.planUpdate = false;
  ui.planAfresh = true;
  ui.sheet = "plan";
}

/** Update plan: the plan sheet showing what Your training's changes do to the plan `planId`, to confirm or edit. */
export function openPlanUpdate(planId: string): void {
  ui.planEditId = planId;
  ui.planKind = null;
  ui.planReturn = false;
  ui.planSplit = null;
  ui.planUpdate = true;
  ui.planAfresh = false;
  ui.trainingOver = false;
  ui.sheet = "plan";
}

/**
 * The plan library (components/PlansSheet.vue): written plans of a kind, fitted to you, and in Explore the splits
 * built from your answers. From Explore → Plans, or Add a plan → Pick a plan (Back goes back there).
 */
export function openPlans(kind: PlanKindId = "gym", from: "add" | "explore" = "explore", pick: string | null = null, filter: "all" | "imported" = "all"): void {
  ui.plansKind = kind;
  ui.plansFrom = from;
  ui.plansPick = pick;
  ui.plansShare = null;
  ui.plansFilter = filter;
  ui.trainingOver = false;
  ui.sheet = "plans";
}

/**
 * Import a plan (components/PlanImportSheet.vue): paste it, photos or a PDF of it, or From your workouts; then the
 * check page. From Add a plan, Plans' Imported, or Train (after a Strong or Hevy import, straight to From your workouts).
 */
export function openPlanImport(kind: PlanKindId, from: "add" | "plans" | "train", start: "sheet" | "workouts" = "sheet"): void {
  ui.importKind = kind;
  ui.importFrom = from;
  ui.importStart = start;
  ui.importSavedId = null;
  ui.trainingOver = false;
  ui.sheet = "plan-import";
}

/** A plan kept under Imported, on its check page; ‹ goes back to Plans on Imported. */
export function openImportedPlan(id: string, kind: PlanKindId): void {
  ui.importKind = kind;
  ui.importFrom = "plans";
  ui.importStart = "saved";
  ui.importSavedId = id;
  ui.trainingOver = false;
  ui.sheet = "plan-import";
}

/** A link someone sent (`/p/…`): the shared plan on the library's page, fitted to you, with Use this plan. */
export function openSharedPlan(token: string): void {
  openPlans();
  ui.plansShare = token;
}

/** Import workouts from a Strong or Hevy export (components/ImportSheet.vue). From Settings it opens over it. */
export function openImport(): void {
  if (ui.sheet && ui.sheet !== "import") {
    ui.importOver = true;
    return;
  }
  ui.importOver = false;
  ui.sheet = "import";
}

export function closeImport(): void {
  if (ui.importOver) ui.importOver = false;
  else closeSheet();
}

/** Life happens: its kinds (no `view`), one kind's screen for a new event, or an event to change (`id`). */
export function openLife(view: "pick" | LifeView = "pick", id: string | null = null): void {
  ui.life = { view, id, fromPick: false };
  ui.lifeOver = false;
  ui.sheet = "life";
}

/** A new race on `day`, over the sheet open (an import's check page), which stays under it: closing goes back there. */
export function openRaceOver(day: string, type: RaceType): void {
  ui.life = { view: "race", id: null, fromPick: false, race: { day, type } };
  if (ui.sheet && ui.sheet !== "life") {
    ui.lifeOver = true;
    return;
  }
  ui.lifeOver = false;
  ui.sheet = "life";
}

/** Life happens closes: back to the sheet it opened over, else shut. */
export function closeLife(): void {
  if (ui.lifeOver) ui.lifeOver = false;
  else closeSheet();
}

/** From Life happens' kinds to one of them; ‹ comes back. */
export function pickLife(view: LifeView): void {
  ui.life = { view, id: null, fromPick: true };
}

/** Log it: the plan's next workout, just the session (docs/training.md, Logging and links). */
export function openSessionLog(planId: string, bike = false): void {
  ui.sessionLogPlanId = planId;
  ui.sessionLogBike = bike;
  ui.sheet = "session-log";
}

/** Edit one of the plan's workouts by hand. From the plan's sheet (`fromView`), Back and saving go back to it. */
export function openPlanWorkout(id: string, fromView = false): void {
  ui.planWorkoutId = id;
  ui.planReturn = fromView;
  ui.sheet = "plan-workout";
}

export function openRecalculate(): void {
  ui.sheet = "recalculate";
}

export function openWeight(): void {
  // No primeKeyboard: the weight field never takes focus on open, and a phone picks on its own picker.
  // Priming would leave the hidden text proxy focused and raise the letter keyboard over the sheet.
  rememberOpener();
  ui.editEntryId = null;
  ui.sheet = "weight";
}

/** Goal weight is picked on the number keys on a phone, so nothing primes the keyboard. */
export function openGoalWeight(): void {
  rememberOpener();
  ui.sheet = "goal-weight";
}

export function openAccuracy(from?: "weight"): void {
  if (from === "weight") ui.keepWeightDraft = true;
  ui.accReturn = from ?? null;
  ui.sheet = "accuracy";
}

export function closeAccuracy(): void {
  const back = ui.accReturn === "weight";
  ui.accReturn = null;
  ui.sheet = back ? "weight" : null;
  if (!back) ui.keepWeightDraft = false;
}

/** Step back inside the food sheet. True when a layer closed and the sheet stays open. */
export function closeFoodLayer(): boolean {
  if (ui.foodEditor) {
    const ret = ui.foodEditor.ret;
    ui.foodEditor = null;
    if (ret !== "detail") ui.detailFoodId = null;
    return true;
  }
  if (ui.foodScan) {
    ui.foodScan = false;
    return true;
  }
  if (ui.sheet === "food" && ui.editEntryId && ui.editFromAdded) {
    leaveAddedEdit();
    return true;
  }
  if (ui.sheet === "food" && ui.addedPick.selecting) {
    endAddedPick();
    return true;
  }
  if (ui.sheet === "food" && ui.detailFoodId && !ui.editEntryId) {
    ui.detailFoodId = null;
    return true;
  }
  return false;
}

export function closeSheet(): void {
  ui.sheet = null;
  ui.accReturn = null;
  ui.keepWeightDraft = false;
  ui.editEntryId = null;
  ui.detailFoodId = null;
  ui.foodEditor = null;
  ui.foodScan = false;
  ui.editFromAdded = false;
  ui.addedPick = emptySelection();
}

/** A row on Add food's "added" card opens Edit food in the same sheet. Save, Delete or Back return to the search. */
export function editAdded(id: string): void {
  primeAmount(keyboardEntry.value);
  ui.addedPick = emptySelection();
  ui.editFromAdded = true;
  ui.editEntryId = id;
}

export function leaveAddedEdit(): void {
  ui.editFromAdded = false;
  ui.editEntryId = null;
  ui.detailFoodId = null;
}

export function endAddedPick(): void {
  ui.addedPick = emptySelection();
}

export function openAdd(): void {
  ui.editEntryId = null;
  ui.sheet = "chooser";
}

export function openFood(tab: FoodTab = "search", date?: string, page: FoodPage = "recent"): void {
  // Search opens on its lists with the keyboard down. Describe opens on its words, so it primes the iOS keyboard; so
  // does Quick Add, but only where its numbers are typed (on a phone they are picked on the number keys).
  if (tab === "describe" || (tab === "quick" && keyboardEntry.value)) primeKeyboard();
  const today = todayInZone(deviceTimeZone());
  ui.editEntryId = null;
  ui.detailFoodId = null;
  ui.foodEditor = null;
  ui.foodScan = false;
  ui.foodTab = tab;
  ui.foodPage = page;
  ui.foodDate = date && date <= lastPlanDate(today) ? date : today;
  ui.sheet = "food";
}

/** The scanner opens over the food search list. Back returns to the list. */
export function openFoodScan(): void {
  ui.detailFoodId = null;
  ui.foodEditor = null;
  ui.foodScan = true;
}

/** Home's scan button: the food sheet for that day, straight to the scanner. */
export function openFoodWithScan(date?: string): void {
  openFood("search", date);
  openFoodScan();
}

/** The fan's New food: Add food on My foods, with the new food form open over it. Closing it leaves My foods showing. */
export function openNewFoodFrom(date?: string): void {
  openFood("search", date, "mine");
  primeKeyboard();
  ui.foodEditor = { ret: "list" };
}

export function startSelect(id?: string): void {
  ui.selecting = true;
  ui.selected = id ? [id] : [];
  ui.anchor = id ?? null;
}

export function endSelect(): void {
  ui.selecting = false;
  ui.selected = [];
  ui.anchor = null;
}

/**
 * Copies the entries in `ui.selected`. single: opened from one row's Copy to…, so closing it also leaves select mode.
 * returnTo "food": from Add food's card, which comes back with its search when Copy to… closes.
 */
export function openCopy(single = false, returnTo: "food" | null = null, mode: "copy" | "move" = "copy"): void {
  primeKeyboard();
  ui.copySingle = single;
  ui.copyReturn = returnTo;
  ui.copyMode = mode;
  ui.sheet = "copy";
}

/** Move to…: the same day sheet as Copy to…, but the entries leave the day they're on. */
export function openMove(single = false, returnTo: "food" | null = null): void {
  openCopy(single, returnTo, "move");
}

export function openGroupSheet(ids: string[], returnTo: "food" | null): void {
  primeKeyboard();
  ui.groupEntryIds = ids.slice();
  ui.groupReturn = returnTo;
  ui.sheet = "group";
}

function clearRecipe(): void {
  ui.recipeMode = null;
  ui.recipeId = null;
  ui.recipeEntryIds = [];
  ui.recipeReturn = null;
}

export function openRecipeCreate(returnTo: "food" | null): void {
  if (ui.sheet === "recipe" && ui.recipeMode === "create" && ui.recipeId == null) return;
  // No primeKeyboard: the recipe form opens with the keyboard down. Its fields opt out of autofocus.
  ui.recipeMode = "create";
  ui.recipeId = null;
  ui.recipeEntryIds = [];
  ui.recipeReturn = returnTo;
  ui.sheet = "recipe";
}

/** From the recipe list, or from Edit on Log recipe, which it goes back to when closed or saved. */
export function openRecipeEdit(id: string, returnTo: "food" | "log" = "food"): void {
  // No primeKeyboard: the recipe form opens with the keyboard down. Its fields opt out of autofocus.
  ui.recipeMode = "edit";
  ui.recipeId = id;
  ui.recipeEntryIds = [];
  ui.recipeReturn = returnTo;
  ui.sheet = "recipe";
}

export function openRecipeLog(id: string): void {
  primeAmount(keyboardEntry.value);
  ui.recipeMode = "log";
  ui.recipeId = id;
  ui.recipeEntryIds = [];
  ui.recipeReturn = "food";
  ui.sheet = "recipe";
}

export function openRecipeFromEntries(ids: string[], returnTo: "food" | "select"): void {
  // No primeKeyboard: the recipe form opens with the keyboard down. Its fields opt out of autofocus.
  ui.recipeMode = "create";
  ui.recipeId = null;
  ui.recipeEntryIds = ids.slice();
  ui.recipeReturn = returnTo;
  ui.sheet = "recipe";
}

export function closeRecipeSheet(): void {
  const back = ui.recipeReturn;
  if (back === "log" && ui.recipeId) {
    openRecipeLog(ui.recipeId);
    return;
  }
  clearRecipe();
  if (back === "food") {
    ui.resumeFood = true;
    ui.sheet = "food";
    return;
  }
  ui.sheet = null;
}

/** Saved from Select mode leaves the selection. Saved from the food sheet returns there. */
export function finishRecipeSave(): void {
  const back = ui.recipeReturn;
  closeRecipeSheet();
  if (back === "select") endSelect();
}

export function closeGroupSheet(): void {
  const back = ui.groupReturn;
  ui.groupReturn = null;
  ui.groupEntryIds = [];
  if (back === "food") {
    ui.resumeFood = true;
    ui.sheet = "food";
    return;
  }
  ui.sheet = null;
}

/** Saved from Select mode leaves the selection. Saved from the food sheet returns there. */
export function finishGroupSave(): void {
  const back = ui.groupReturn;
  closeGroupSheet();
  if (back !== "food") endSelect();
}

/** done: the copy was made, so a selection on Add food's card ends too. */
export function closeCopy(done = false): void {
  const single = ui.copySingle;
  const back = ui.copyReturn;
  ui.copySingle = false;
  ui.copyReturn = null;
  if (back === "food") {
    // The card lent its ids to Copy to…; its own selection stays until the copy is made.
    endSelect();
    if (done) endAddedPick();
    ui.resumeFood = true;
    ui.sheet = "food";
    return;
  }
  closeSheet();
  if (single) endSelect();
}

export function openEdit(id: string, date?: string): void {
  primeAmount(keyboardEntry.value);
  const today = todayInZone(deviceTimeZone());
  ui.editEntryId = id;
  ui.foodDate = date && date <= lastPlanDate(today) ? date : ui.foodDate || today;
  ui.foodTab = "quick";
  ui.sheet = "food";
}

/** One number in a row on the picker: its short name in the row ("Reps"), what it is, and where it's kept. */
export interface DialField {
  name: string;
  spec: DialSpec;
  save: (value: number, step: number) => void;
}

/**
 * Opens the number keys (or the wheel, `ui.dial`) over the screen for one number (lib/dial.ts `dialSpec`). `from` is the
 * number tapped. Done calls `save` with the number and the step it was picked on; × closes it.
 */
export function openDial(spec: DialSpec, from: Element | null, save: (value: number, step: number) => void): void {
  openDialRow(spec.label, [{ name: spec.unit, spec, save }], 0, from);
}

/**
 * Opens the picker on a row of numbers that go together (Quick add's four), on `fields[at]`, under `title`. On the keys
 * a tap, Next or Tab moves along the row; on the wheel ‹ and › by the ✓, a swipe off the ring, or Tab. Done (the
 * wheel's ✓) keeps every number that changed, each with its own `save`; × keeps none.
 */
export function openDialRow(title: string, fields: DialField[], at: number, from: Element | null): void {
  const box = from?.getBoundingClientRect();
  ui.dial = { picker: overPicker(fields[at].spec.id), title, fields, at, origin: box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null };
}

export function closeDial(): void {
  ui.dial = null;
}
