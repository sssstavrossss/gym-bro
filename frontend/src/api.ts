import type { AiAsk, AiAsking } from "./lib/connect";
import type { AiCall, AiConnection, AiRight } from "./lib/connectedAis";
import type { ResetSummary } from "./lib/reset";
import { accessToken } from "./auth/session";
import type { CatalogFood, OwnServing } from "./lib/foodAmount";
import type { FoodPicker } from "./lib/foodKeypad";
import type { SetPicker } from "./lib/setDock";
import type { LabelFill } from "./lib/customFood";
import type { ImportSource, RecipeImportResult } from "./lib/recipeImport";
import { kg as formatKg } from "./lib/format";
import { dispositionName } from "./lib/download";
import { asSent, asShown } from "./lib/growth";
import type { LookupStatus } from "./lib/barcode";
import type { ExerciseItem, ExerciseMeasure } from "./lib/exercises";
import type { Estimate, ExerciseRecords } from "./lib/records";
import type { RecordKind } from "./lib/trainingNumbers";
import type { LibraryPlan } from "./lib/library";
import type { PlanShare, SharedPlan } from "./lib/share";
import type { FromWorkouts, ImportDraft, ImportedPlan, ImportFit, PlanRead } from "./lib/imports";
import type { LifeWorkout, Plan, PlanAnswers, PlanExercise, PlanPreview, PlanReturn } from "./lib/plan";
import { jointsOf, type LifeBody, type LifeEntry, type SoreAnswer } from "./lib/life";
import type { AnyReview } from "./lib/periodReview";
import type { PastPlan, PlanBlock, PlanHistory } from "./lib/planHistory";
import type { Load, WeekChange, WeekChangeBody } from "./lib/sideBySide";
import type { ReviewSwaps, SwapPick } from "./lib/swaps";
import { easyOn, trainingAfter, type TrainingSettings } from "./lib/training";
import type { LiftProgress } from "./lib/strength";
import type { TimedBlockBody } from "./lib/timed";
import type { MuscleSets, VolumeTarget } from "./lib/muscleVolume";
import type { SavedSet, WorkoutRequestBody } from "./lib/workout";
import type { ImportRequest, WorkoutApp } from "./lib/importCsv";
import type { FatLimitsSetting, SodiumLimitSetting } from "./lib/nutrientCards";
import type { FoodUnit } from "./lib/foodUnits";
import { e2eSession } from "./auth/e2e";
import { loadPublicConfig, type PublicConfig } from "./auth/publicConfig";
import { recallAnswer, rememberAnswer, updateAnswer } from "./offline/cache";
import { noteAnswer, noteNoAnswer } from "./state/connection";

export class ServerUnreachable extends Error {
  constructor() {
    super("Server unreachable, try again.");
    this.name = "ServerUnreachable";
  }
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}

/** 4xx the server means, as opposed to "not now" (sign-in, timeout, rate limit). */
export function refused(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status >= 400 && error.status < 500 && ![401, 408, 429].includes(error.status);
}

export class AuthRedirect extends Error {
  constructor() {
    super("Redirecting to sign-in.");
    this.name = "AuthRedirect";
  }
}

export interface HealthResponse {
  status: string;
  databaseReachable: boolean;
}

export interface MeResponse {
  objectId: string;
  displayName: string | null;
  email: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface ProfileResponse {
  sex: "male" | "female";
  birthYear: number;
  heightCm: number;
  activity: string;
  goal: "lose" | "maintain" | "gain";
  rateKgPerWeek: number | null;
  goalWeightKg: number;
  proteinSetting: string;
  proteinGramsPerKg: number;
  fatSetting: string;
  fatPercent: number;
  timeZone: string;
  /** The app keeps timeZone on the device's zone. False once a zone was picked by hand. */
  timeZoneFollowsDevice?: boolean;
  /** The food country in use, as an ISO code: its foods come first in search and Describe. */
  foodCountry?: string;
  /** The food country is the time zone's. False once a country was picked by hand. */
  foodCountryFollowsZone?: boolean;
  /** Display units. Values stay in kg and cm. */
  weightUnit?: "kg" | "lb";
  heightUnit?: "cm" | "ftin";
  /** Food amounts in g and ml, or oz and fl oz. Entries stay in grams and ml. */
  foodUnit?: FoodUnit;
  /** Saturated fat and cholesterol limits on the Fats card. Display only. */
  fatLimits?: FatLimitsSetting;
  /** The sodium limit on the Carbs card and Progress. Display only. */
  sodiumLimit?: SodiumLimitSetting;
  /** Home cards and card pages switched off, on every device. Null until the app first saves them. */
  homeHidden?: string[] | null;
  macrosHidden?: string[] | null;
  progressHidden?: string[] | null;
  /** Each card's pages in swipe order, hidden ones included. Null until the app first saves one; absent from an older server. */
  macrosOrder?: string[] | null;
  progressOrder?: string[] | null;
  /** The + fan's pages, each its action ids joined by commas; empty is the default. Null until first saved. */
  fanPages?: string[] | null;
  /** Your training, which every new plan starts from. Null until first saved; absent from an older server. */
  training?: TrainingSettings | null;
  /** The Training numbers card's pages switched off, and their order; null until first saved. */
  trainingNumbersHidden?: string[] | null;
  trainingNumbersOrder?: string[] | null;
  /** The card's picks: the big three and Your lifts; null for the defaults. */
  bigThree?: string[] | null;
  cardLifts?: string[] | null;
  /** The rest set by hand for each exercise, in seconds (README → Rest timer). Absent from an older server. */
  exerciseRests?: Record<string, number> | null;
  /** How a live workout's set numbers are picked: "pad" or "strips"; null (the pad) until switched. */
  setPicker?: string | null;
  /** How a food's amount is picked on a touch screen: "keypad" or "tape"; null (the keypad) until switched. */
  foodPicker?: string | null;
}

export type TrendState = "normal" | "low_accuracy" | "fresh_start";

export interface FreshStartResponse {
  date: string;
  previousDate: string;
  daysSincePrevious: number;
  weeksSincePrevious: number;
  recalculatePending: boolean;
}

export interface WeightResponse {
  asOf: string;
  trendKg: number | null;
  trendState: TrendState | null;
  reasons: string[];
  latestKg: number | null;
  latestDate: string | null;
  weighInsInWindow: number;
  windowDays: number;
  /** One standard deviation around today's trend, kg. */
  bandKg: number | null;
  /** Trend change over the last 2 weeks up to the latest weigh-in, kg a week. Null until 4 weigh-ins over 14 days. */
  rateKgPerWeek: number | null;
  usedKg: number | null;
  source: "trend" | "setup" | "none";
  goalReached: boolean;
  /** Too few weigh-ins to measure the burn, two weeks past setup or a fresh start: Home asks for weekly ones. */
  weighInNudge?: boolean;
  freshStart: FreshStartResponse | null;
}

export interface TargetsResponse {
  effectiveDate: string;
  bmr: number;
  tdee: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  floorApplied: boolean;
  reason: string;
  reasons: string[];
  weightKg: number;
}

export interface ProfileStateResponse {
  profile: ProfileResponse | null;
  weight: WeightResponse;
  targets: TargetsResponse | null;
  citation: string;
  openFoodFacts: string;
}

export interface PreviewResponse {
  age: number;
  bmr: number;
  tdee: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  floorApplied: boolean;
  weightKg: number;
  weightSource: string;
}

export interface ProfileBody {
  sex: string;
  birthYear: number;
  heightCm: number;
  activity: string;
  goal: string;
  rateKgPerWeek: number | null;
  goalWeightKg: number;
  proteinSetting: string;
  proteinGramsPerKg: number;
  fatSetting: string;
  fatPercent: number;
  timeZone: string;
}

export interface WeighInWriteResponse {
  localDate: string;
  kg: number;
  replaced: boolean;
  notice: string | null;
  trend: WeightResponse;
}

export interface ConfirmWeighInBody {
  error: string;
  code: "confirm_weigh_in";
  kg: number;
  localDate: string;
  previousTrendKg: number;
  limitKg: number;
}

export type WeighInWriteResult =
  | { saved: WeighInWriteResponse; confirm?: undefined }
  | { saved?: undefined; confirm: ConfirmWeighInBody };

export interface WeightChartPoint {
  date: string;
  trendKg: number | null;
  weighInKg: number | null;
  /** One standard deviation around the trend, kg. */
  bandKg: number | null;
  realWeighIn: boolean;
  estimated: boolean;
  gap: boolean;
  /** Between weigh-ins at most a week apart: the trend is drawn solid. */
  measured: boolean;
}

export interface WeightChartResponse {
  asOf: string;
  days: number;
  trendKg: number | null;
  trendState: TrendState | null;
  reasons: string[];
  goalReached: boolean;
  freshStart: FreshStartResponse | null;
  series: WeightChartPoint[];
}

export interface WeighInRow {
  localDate: string;
  kg: number;
  /** False only when this is the account's last weigh-in. The server decides. */
  canDelete: boolean;
}

export interface FreshStartDecisionResponse {
  accepted: boolean;
  wrote: boolean;
  targets: TargetsResponse | null;
}

export type FoodSearchRow = CatalogFood & {
  owned?: boolean;
  sourceId?: string;
  barcode?: string | null;
  /** The kind to draw (lib/foodIcons), and the one picked by hand on an own food. Missing on answers kept from before. */
  icon?: string;
  iconPick?: string | null;
};

export interface FoodSearchResponse {
  query: string;
  foods: FoodSearchRow[];
  /** The spelling help's words ("kjøttdeig" for "kjottdeig") when they added foods after the ones found as typed. */
  correctedQuery?: string | null;
}

export interface RecentFood extends FoodSearchRow {
  amount: number;
  unit: string;
  /** The clock time it was last logged at, where it was logged: "2026-12-26T14:05:00". */
  loggedAt: string;
  /** Its other logged amounts, newest first. An answer kept from an older version has none. */
  earlier?: { amount: number; unit: string }[];
  /** Its last logs, newest first, `RECENT_LOGS` at most. An answer kept from an older version has none. */
  logs?: RecentLog[];
}

export type RecentLog = Pick<LogEntryResponse, "id" | "localDate" | "time" | "amount" | "unit" | "revision">;

export interface RecentFoodsResponse {
  foods: RecentFood[];
  /** It holds every change of the log up to this one (`LogEntryResponse.revision`). An answer kept from an older version has none. */
  revision?: number;
}

export type OffFoodRow = Omit<FoodSearchRow, "id"> & { id: string | null };

export interface OffSearchResponse {
  query: string;
  local: FoodSearchRow[];
  openFoodFacts: {
    status: "ok" | "rate_limited" | "unavailable";
    missingKcal: number;
    results: OffFoodRow[];
  };
}

export interface LogEntryResponse {
  id: string;
  localDate: string;
  loggedAt: string;
  time: string;
  timeZone: string;
  foodId: string | null;
  groupId: string | null;
  source: string;
  grams: number | null;
  name: string;
  amount: number;
  unit: string;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  saturatedFat: number | null;
  sugars: number | null;
  fiber: number | null;
  salt: number | null;
  nutrients?: Record<string, number | null> | null;
  idempotencyKey: string;
  deletedAt: string | null;
  /** Raised on every write of the person's entries: of two answers about an entry, the higher is newer. */
  revision: number;
  icon?: string;
}

export interface LogListResponse {
  localDate: string;
  /** The person's revision the list was read at: it holds every write up to it and none after. */
  revision: number;
  totals: {
    kcal: number;
    protein: number;
    fat: number;
    carbs: number;
    saturatedFat: number | null;
    sugars: number | null;
    fiber: number | null;
    salt: number | null;
    nutrients?: Record<string, number | null> | null;
  };
  entries: LogEntryResponse[];
}

export interface TargetsDayResponse {
  date: string;
  firstTargetDate: string | null;
  targets: TargetsResponse | null;
}

export interface DayStatusResponse {
  localDate: string;
  complete: boolean;
  fasting: boolean;
}

export interface LogDaysResponse {
  from: string;
  to: string;
  setupDate: string;
  today: string;
  firstTargetDate: string | null;
  loggedDates: string[];
}

export interface LogCreateBody {
  idempotencyKey: string;
  localDate: string;
  timeZone: string;
  name?: string;
  time?: string | null;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  amount?: number;
  unit?: string;
  foodId?: string | null;
  groupId?: string | null;
}

export interface LogCopyItem {
  id: string;
  idempotencyKey: string;
}

export interface LogCopyResponse {
  localDate: string;
  entries: LogEntryResponse[];
}

export interface SavedGroupItem {
  id: string;
  foodId: string | null;
  name: string;
  amount: number;
  unit: string;
  grams: number | null;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  quick: boolean;
  available: boolean;
}

export interface SavedGroup {
  id: string;
  name: string;
  createdAt: string;
  kcal: number;
  items: SavedGroupItem[];
}

export interface GroupLogResponse {
  localDate: string;
  time: string;
  entries: LogEntryResponse[];
  skipped: { name: string; notice: string }[];
  notice: string;
}

export interface LogPatchBody {
  name?: string;
  time?: string;
  localDate?: string;
  timeZone?: string;
  kcal?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
  amount?: number;
  unit?: string;
}

let configPromise: Promise<PublicConfig> | null = null;

async function authHeaders(): Promise<Record<string, string>> {
  const e2e = e2eSession();
  if (e2e) {
    return { "X-Test-Oid": e2e.oid, "X-Test-Name": "Test User" };
  }
  configPromise ??= loadPublicConfig();
  const config = await configPromise;
  const token = await accessToken(config);
  if (!token) throw new AuthRedirect();
  return { Authorization: `Bearer ${token}` };
}

function isGateway(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

function deviceOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  // The phone knows it has no network: don't wait on a token refresh or a fetch that can't work.
  if (deviceOffline()) {
    noteNoAnswer();
    throw new ServerUnreachable();
  }
  try {
    const headers = await authHeaders();
    const response = await fetch(path, {
      ...init,
      cache: "no-store",
      headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
    });
    if (isGateway(response.status)) noteNoAnswer();
    else noteAnswer();
    return response;
  } catch (error) {
    if (error instanceof AuthRedirect) throw error;
    noteNoAnswer();
    throw new ServerUnreachable();
  }
}

/** Asks the server whether it is there, without signing in. An answer brings the app back online. */
export async function ping(): Promise<void> {
  if (deviceOffline()) return;
  try {
    const response = await fetch("/api/health", { cache: "no-store" });
    if (isGateway(response.status)) noteNoAnswer();
    else noteAnswer();
  } catch {
    noteNoAnswer();
  }
}

let getsSent = 0;
/** By path, the number (`getsSent`) of the request whose answer is kept. */
const keptOf = new Map<string, number>();

/**
 * A GET the app can show offline. Online, it asks the server and keeps the answer on the phone.
 * When the server can't be reached, it returns the last kept answer, or throws ServerUnreachable
 * when there is none (or the kept one won't do: `orKept` false).
 */
async function cachedJson<T>(path: string, orKept = true): Promise<T> {
  return (await answerOrKept<T>(path, orKept)).body;
}

/** The same, and whether it's the kept answer. */
async function answerOrKept<T>(path: string, orKept = true): Promise<{ body: T; kept: boolean }> {
  const sent = ++getsSent;
  try {
    const body = await jsonOrThrow<T>(await request(path));
    // A slow answer never replaces the kept one of a request sent after it.
    if (sent > (keptOf.get(path) ?? 0)) {
      keptOf.set(path, sent);
      void rememberAnswer(path, body);
    }
    return { body, kept: false };
  } catch (error) {
    if (!orKept || !(error instanceof ServerUnreachable)) throw error;
    const kept = await recallAnswer<T>(path);
    if (kept === null) throw error;
    return { body: kept, kept: true };
  }
}

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    if (body.error) return body.error;
  } catch {
    // The body was not JSON.
  }
  return `Request failed (${response.status}).`;
}

async function jsonOrThrow<T>(response: Response): Promise<T> {
  if (isGateway(response.status)) throw new ServerUnreachable();
  if (!response.ok) throw new ApiError(await readError(response), response.status);
  return (await response.json()) as T;
}

export async function getHealth(): Promise<HealthResponse> {
  const response = await fetch("/api/health", { cache: "no-store" });
  if (!response.ok) throw new Error(`Health check failed (${response.status}).`);
  return (await response.json()) as HealthResponse;
}

const PROFILE = "/api/profile";
let profileSaves = 0;

export async function getProfile(): Promise<ProfileStateResponse> {
  const saves = profileSaves;
  const state = await cachedJson<ProfileStateResponse>(PROFILE);
  // Something was saved while this was on its way, and it may not be in this answer: ask again.
  return saves === profileSaves ? state : getProfile();
}

/** A save the server took goes into the profile kept for offline too. A GET still on its way may not have it, so that answer isn't kept. */
function profileSaved(change: (old: ProfileStateResponse | null) => ProfileStateResponse | null): void {
  profileSaves++;
  keptOf.set(PROFILE, ++getsSent);
  void updateAnswer(PROFILE, change);
}

export async function putProfile(body: ProfileBody): Promise<ProfileStateResponse> {
  const saves = profileSaves;
  const state = await jsonOrThrow<ProfileStateResponse>(await request(PROFILE, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
  const alone = saves === profileSaves;
  profileSaved(() => state);
  // A setting saved meanwhile may not be in this answer. The profile is saved either way, so a failed look isn't an error.
  return alone ? state : getProfile().catch(() => state);
}

export interface SettingsBody {
  timeZone?: string;
  timeZoneFollowsDevice?: boolean;
  /** An ISO code picked by hand. Send foodCountryFollowsZone false with it. */
  foodCountry?: string;
  foodCountryFollowsZone?: boolean;
  weightUnit?: "kg" | "lb";
  heightUnit?: "cm" | "ftin";
  foodUnit?: FoodUnit;
  fatLimits?: FatLimitsSetting;
  sodiumLimit?: SodiumLimitSetting;
  homeHidden?: string[];
  macrosHidden?: string[];
  progressHidden?: string[];
  macrosOrder?: string[];
  progressOrder?: string[];
  fanPages?: string[];
  /** Every field, each time. */
  training?: TrainingSettings;
  trainingNumbersHidden?: string[];
  trainingNumbersOrder?: string[];
  /** Three different lifts; empty for the defaults. */
  bigThree?: string[];
  /** Up to three lifts outside the big three; empty for the defaults. */
  cardLifts?: string[];
  /** Rests by exercise, merged into the saved ones: a number sets one, null forgets it. */
  exerciseRests?: Record<string, number | null>;
  /** "Use my usual weights" (true) or "Ease in again" (false) after a break. */
  easeOff?: boolean;
  setPicker?: SetPicker;
  foodPicker?: FoodPicker;
}

export interface SettingsResponse {
  timeZone: string;
  timeZoneFollowsDevice: boolean;
  foodCountry: string;
  foodCountryFollowsZone: boolean;
  weightUnit: "kg" | "lb";
  heightUnit: "cm" | "ftin";
  foodUnit: FoodUnit;
  fatLimits: FatLimitsSetting;
  sodiumLimit: SodiumLimitSetting;
  homeHidden: string[] | null;
  macrosHidden: string[] | null;
  progressHidden: string[] | null;
  macrosOrder?: string[] | null;
  progressOrder?: string[] | null;
  /** The + fan's pages, each its action ids joined by commas; empty is the default. Null until first saved. */
  fanPages?: string[] | null;
  training?: TrainingSettings | null;
  trainingNumbersHidden?: string[] | null;
  trainingNumbersOrder?: string[] | null;
  bigThree?: string[] | null;
  cardLifts?: string[] | null;
  exerciseRests?: Record<string, number> | null;
  setPicker?: string | null;
  foodPicker?: string | null;
}

/** Display preferences. Saving one never changes the targets or adds history. */
export async function putSettings(body: SettingsBody): Promise<SettingsResponse> {
  const settings = await jsonOrThrow<SettingsResponse>(await request("/api/profile/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
  // Only the ones sent: another save's answer can come in after this one with an older value of the rest.
  const sent = Object.fromEntries(Object.entries(settings).filter(([name]) => name in body));
  profileSaved((old) => (old?.profile ? { ...old, profile: { ...old.profile, ...sent } } : null));
  return settings;
}

/** What a profile would give. `fresh` previews a fresh start: the formula at the restarted trend, as accepting one saves. */
export async function previewTargets(body: ProfileBody, fresh = false): Promise<PreviewResponse> {
  return jsonOrThrow(await request(fresh ? "/api/targets/preview?fresh=true" : "/api/targets/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

export async function putWeighIn(date: string, kg: number, timeZone: string, confirm = false): Promise<WeighInWriteResult> {
  const response = await request(`/api/weigh-ins/${date}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kg, timeZone, confirm }),
  });
  if (response.status === 409) {
    const body = (await response.json()) as Partial<ConfirmWeighInBody>;
    if (body.code === "confirm_weigh_in" && body.kg != null && body.localDate && body.previousTrendKg != null) {
      return {
        confirm: {
          error: body.error ?? `Is ${formatKg(body.kg)} kg right?`,
          code: "confirm_weigh_in",
          kg: body.kg,
          localDate: body.localDate,
          previousTrendKg: body.previousTrendKg,
          limitKg: body.limitKg ?? 3,
        },
      };
    }
    throw new ApiError(body.error ?? "Request failed (409).", 409);
  }
  return { saved: await jsonOrThrow<WeighInWriteResponse>(response) };
}

export async function deleteWeighIn(date: string): Promise<void> {
  const response = await request(`/api/weigh-ins/${date}`, { method: "DELETE" });
  if (response.status === 204) return;
  await jsonOrThrow(response);
}

export async function listWeighIns(): Promise<{ weighIns: WeighInRow[] }> {
  return cachedJson("/api/weigh-ins");
}

export interface ProgressDay {
  date: string;
  logged: boolean;
  kcal: number | null;
  protein: number | null;
  targetKcal: number | null;
  targetProtein: number | null;
  trendKg: number | null;
  fat?: number | null;
  carbs?: number | null;
  targetFat?: number | null;
  targetCarbs?: number | null;
  /** Grams of fibre that day. A food without a fibre figure counts as 0. Null on a day with nothing logged. */
  fiber?: number | null;
  /** One standard deviation around the trend, kg. */
  trendBandKg?: number | null;
  /** Between weigh-ins at most a week apart: the trend is drawn solid. */
  trendMeasured?: boolean;
  /** Grams of saturated fat that day. Unknown counts as 0; null on a day with nothing logged. */
  saturatedFat?: number | null;
  /** Milligrams of sodium that day: each entry's sodium, or its salt ÷ 2.5. Unknown counts as 0; null on a day with nothing logged. */
  sodiumMg?: number | null;
  /** The daily burn (TDEE) in effect that day, kcal. Null before the first target. */
  burnKcal?: number | null;
  /** The BMR in effect that day, kcal. */
  bmrKcal?: number | null;
  /** How unsure the burn is that day, kcal: it widens 60 kcal a week after it was set, up to the formula's 350. */
  burnSdKcal?: number | null;
  /** The burn was measured from intake and weight, not the formula alone. */
  burnMeasured?: boolean;
}

/** Today's burn, its spread, and the day it was last set (a recalculation or fresh start, else setup). */
export interface ProgressBurn {
  kcal: number;
  bmrKcal: number;
  sdKcal: number;
  measured: boolean;
  setOn: string;
}

export interface ProgressResponse {
  range: string;
  from: string;
  to: string;
  today: string;
  weight: {
    currentKg: number | null;
    currentDate: string | null;
    changeKg: number | null;
    trendChangeKg: number | null;
    /** Today's trend, its band, and the rate (see WeightResponse). */
    trendKg: number | null;
    bandKg: number | null;
    rateKgPerWeek: number | null;
    count: number;
    weighIns: { date: string; kg: number }[];
  };
  intake: {
    loggedDays: number;
    averageKcal: number | null;
    averageProtein: number | null;
  };
  days: ProgressDay[];
  /** Null without a target. Absent from an older server. */
  burn?: ProgressBurn | null;
  /** The first day with a log or a weigh-in. Absent from an older server. */
  earliest?: string | null;
}

/** `range` is 7d, 30d, 90d, 6m, 1y (a year at most, from your first day) or all; each ends today. */
export async function getProgress(range: string): Promise<ProgressResponse> {
  return cachedJson(`/api/progress?range=${encodeURIComponent(range)}`);
}

/**
 * The 7 days ending on `to` (or today), straight from the server and not kept for offline: the Home card puts their
 * intake into the year it holds after a log change. Weight numbers in it are as of `to`; the card doesn't use them.
 */
export async function getProgressWeek(to: string | null): Promise<ProgressResponse> {
  return jsonOrThrow(await request(`/api/progress?range=7d${to ? `&to=${to}` : ""}`));
}

/** A day of a recap's month. `trendKg` ends with the last day the weight is known; `measured` is solid, else dashed. */
export interface RecapDay {
  date: string;
  trendKg: number | null;
  measured: boolean;
  kcal: number | null;
  protein: number | null;
  targetKcal: number | null;
  targetProtein: number | null;
  workouts: number;
}

/** A month in the recap's table. Calories and protein are null with too few logged days. */
export interface RecapMonth {
  /** YYYY-MM. */
  month: string;
  foodDays: number;
  kcal: number | null;
  protein: number | null;
  targetKcal: number | null;
  targetProtein: number | null;
  weighIns: number;
  /** The trend at the month's end, or on its last weigh-in when that's too far from it. */
  weight: { kg: number; on: string } | null;
  workouts: number;
  sets: number;
  records: number;
  /** Days off training that lead the month, and its workouts on each side of them. */
  break: { from: string; to: string; days: number; before: number; after: number } | null;
}

/** A finished month looked back on (`GET /api/recap`; README → Month recap). */
export interface RecapResponse {
  month: string;
  from: string;
  to: string;
  days: RecapDay[];
  /** The trend on the day before the month, where its weight line starts. */
  trendBefore: number | null;
  /** The last months, this one last. */
  months: RecapMonth[];
  weightChange: { kg: number; from: string; to: string; kgPerWeek: number; aimKgPerWeek: number | null } | null;
  /** Cut to the month's days. */
  phases: DietPhase[];
  /** Every finished month with something logged, newest first. */
  available: string[];
}

/** The last finished month without `month` (YYYY-MM). Kept for offline use, like Progress. */
export async function getRecap(month: string | null = null): Promise<RecapResponse> {
  return cachedJson(`/api/recap${month ? `?month=${month}` : ""}`);
}

/** Progress → Strength (`GET /api/workouts/strength`): done workouts and sets in the range, and each lift's estimated max by day. */
export interface StrengthResponse {
  range: string;
  from: string;
  to: string;
  workouts: number;
  sets: number;
  lifts: LiftProgress[];
}

/** Kept for offline use, like Progress. */
export async function getStrength(range: string): Promise<StrengthResponse> {
  return cachedJson(`/api/workouts/strength?range=${encodeURIComponent(range)}`);
}

export interface MusclesResponse {
  /** Monday of this week. */
  from: string;
  to: string;
  workouts: number;
  /** The plan's experience; null with no plan. */
  experience: string | null;
  target: VolumeTarget;
  muscles: MuscleSets[];
}

export interface SwapOption {
  id: string;
  /** "movement": a core exercise for the same movement; "muscle": the same main muscle. */
  why: "movement" | "muscle";
}

export interface SwapsResponse {
  exerciseId: string;
  /** True when a plan's equipment and go-easy areas narrowed the list. */
  planKit: boolean;
  options: SwapOption[];
}

/** What an exercise can be swapped for in a workout. Kept for offline use. */
export async function getSwaps(exerciseId: string): Promise<SwapsResponse> {
  return cachedJson(`/api/exercises/${encodeURIComponent(exerciseId)}/swaps`);
}

/** Sets per muscle this week, for Progress → Strength. Kept for offline use, like Progress. */
export async function getMuscles(): Promise<MusclesResponse> {
  return cachedJson("/api/workouts/muscles");
}

/** A ticked-off set of a workout, as the exercise page lists it. */
export interface ExerciseDaySet { type: "warmup" | "working" | "drop"; kg: number | null; reps: number | null; rir: number | null; seconds: number | null; metres: number | null }

/**
 * A workout of one exercise: its totals, best set by estimated max (with its range), heaviest weight and best pace;
 * its value for each record the exercise keeps (the chart's points), the records it beat (in the announce order,
 * against every workout before it), and its ticked-off sets.
 */
export interface ExerciseDay {
  workoutId: string;
  date: string;
  sets: number;
  reps: number;
  volumeKg: number;
  seconds: number;
  metres: number;
  best: { kg: number; reps: number; rir: number | null; estimate: Estimate } | null;
  heaviest: number | null;
  bestPace: number | null;
  values: Partial<Record<RecordKind, number>>;
  new: RecordKind[];
  done: ExerciseDaySet[];
  /** The plan the workout was done from; null for one from no plan (absent from an older server). */
  planId?: string | null;
}

/** One exercise's numbers (`GET /api/workouts/exercises/{id}`): records so far, and a row per workout in the range. */
export interface ExerciseNumbersResponse extends ExerciseRecords {
  exerciseId: string;
  measure: ExerciseMeasure;
  range: string;
  from: string;
  to: string;
  days: ExerciseDay[];
  totals: { workouts: number; sets: number; reps: number; volumeKg: number; seconds: number; metres: number };
}

/** Kept for offline use, like Progress. */
export async function getExerciseNumbers(exerciseId: string, range: string): Promise<ExerciseNumbersResponse> {
  return cachedJson(`/api/workouts/exercises/${encodeURIComponent(exerciseId)}?range=${encodeURIComponent(range)}`);
}

/** One week of training: workouts against what it needs to count, and its totals (seconds is time trained). */
export interface TrainingWeek {
  start: string;
  workouts: number;
  /** The plan's days in the week; null before a plan or with none. */
  planned: number | null;
  needed: number;
  met: boolean;
  sets: number;
  reps: number;
  volumeKg: number;
  metres: number;
  seconds: number;
  /** Each plan's own week, when a plan ran in it (docs/training.md → Your plans this week). */
  plans?: PlanWeekLine[];
}

/**
 * A plan's own week (docs/training.md → Your plans this week): its planned days in order, its workouts done that week
 * and the ones linked as extra, and what it planned against what got done, in hard sets or minutes.
 */
export interface PlanWeekLine {
  planId: string;
  name: string | null;
  split: string;
  kind: string;
  main: boolean;
  unit: "sets" | "min";
  days: string[];
  done: number;
  extra: number;
  planned: number;
  amount: number;
}

/** Training by the week (`GET /api/workouts/weeks`) and the run of weeks on plan, or active weeks with no plan. */
export interface TrainingWeeksResponse {
  range: string;
  from: string;
  to: string;
  plan: { days: number; startDate: string } | null;
  weeks: TrainingWeek[];
  run: { kind: "plan" | "free"; weeks: number; pauses: number; thisWeekDone: number; thisWeekNeeded: number };
}

/** Kept for offline use, like Progress. */
export async function getTrainingWeeks(range: string): Promise<TrainingWeeksResponse> {
  return cachedJson(`/api/workouts/weeks?range=${encodeURIComponent(range)}`);
}

/** A lift's best set on a day: its est. max, how far off it likely is either way (kg; possibly twice that), and the set. */
export interface LiftPoint {
  date: string;
  value: number;
  likely: number;
  /** The load: for a body-weight move, its share of the day's trend weight plus any added. */
  kg: number;
  reps: number;
  rir: number | null;
  /** The day's trend weight, for a body-weight move. */
  bodyKg: number | null;
  /** The day was light on purpose (a lighter week), so the Strength line leaves it out. Absent on a normal day, and in an answer kept from before. */
  light?: boolean;
  /** The reps in reserve the plan asked for that day. Absent for a workout done without a plan. */
  planRir?: number;
}

export interface CardLift { exerciseId: string; bodyWeight: boolean; points: LiftPoint[] }

/** The big three's latest est. maxes over trend weight on a day; `likely` is a share either way. */
export interface RelativePoint { date: string; totalKg: number; weightKg: number; ratio: number; dots: number | null; likely: number }

/** Estimated VO2 max on a run day, from the best run of the look-back. */
export interface Vo2Point { date: string; value: number; likely: number; runDate: string; metres: number; seconds: number; fiveKSeconds: number }

export interface CardWeek {
  start: string;
  workouts: number;
  planned: number | null;
  needed: number;
  met: boolean;
  sets: number;
  volumeKg: number;
  seconds: number;
  cardioSeconds: number;
  /** New records set that week. */
  records: number;
  /** The average RIR of the week's working sets that logged one. Absent from an answer cached before it was sent. */
  rir?: number | null;
  /** Sets per muscle (a main muscle's in full, a helping one's as half) and the days it was a main one. */
  muscles?: Record<string, { sets: number; days: number }>;
  /**
   * The week's totals up to the weekday today is (on a Wednesday, Monday to Wednesday), so a week still going is held
   * against your usual by the same day. Absent from an answer cached before it was sent.
   */
  soFar?: { workouts: number; sets: number; volumeKg: number; seconds: number; cardioSeconds: number } | null;
  /** Each plan's own week, as `TrainingWeek` has it. Absent from an answer cached before it was sent. */
  plans?: PlanWeekLine[];
  /**
   * How the week's protein went. Absent for a week that ends before the first target, for every week with no food
   * logged in the answer's range, and from an answer cached before it was sent.
   */
  protein?: WeekProtein;
}

/** A week's protein against the user's own targets (docs/training.md → Training card pages). */
export interface WeekProtein {
  /** The average a day over the counted days; null when the week has too few. */
  grams: number | null;
  /** The same per kg of their trend weight; null without a weigh-in. */
  perKg: number | null;
  /** The protein target on the week's last day (today for this week). */
  target: number;
  counted: number;
  /** Seven, first day first. `grams` is what was logged; only `hit` and `short` days count. */
  days: { grams: number | null; state: "hit" | "short" | "none" | "today" | "coming" }[];
}

/** A run of days on one diet phase, from the targets' calories against their burn. */
export interface DietPhase {
  kind: "cut" | "maintain" | "bulk";
  from: string;
  to: string;
}

/** A target at a rate, and how far under the burn it is (`share` is of the burn). */
export interface CutTarget {
  rateKg: number | null;
  kcal: number;
  protein: number;
  under: number;
  share: number;
}

/** The cut going now (docs/training.md → Steep cuts). */
export interface CutNow {
  since: string;
  /** The rate changed on this day of the cut: the days before it no longer count. */
  changedOn: string | null;
  /** planned: too few days logged to say what was eaten, so only `target` is known. */
  state: "planned" | "fine" | "unsure" | "steep";
  rateKg: number | null;
  target: CutTarget;
  /** Days with enough food logged, of the days it looks at. */
  counted: number;
  of: number;
  eaten: { kcal: number; protein: number } | null;
  /** The average day under the burn, and its range as the burn is unsure. */
  under: { kcal: number; low: number; high: number; share: number; lowShare: number; highShare: number } | null;
  /** What each slower rate would be, quickest first. */
  slower: CutTarget[];
  /** Said to keep it, for this cut. */
  kept: boolean;
}

export interface DietNow {
  /** Trains regularly: a cut is only called steep then. */
  trains: boolean;
  burn: { kcal: number; sd: number; measured: boolean; setOn: string };
  cut: CutNow | null;
}

/** Home's Training numbers card (`GET /api/workouts/numbers`), worked out on each request. */
export interface TrainingNumbersResponse {
  range: string;
  from: string;
  to: string;
  earliest: string | null;
  plan: { days: number; startDate: string } | null;
  weeks: CardWeek[];
  run: TrainingWeeksResponse["run"];
  /** Most done first. */
  lifts: CardLift[];
  names: Record<string, string>;
  bigThree: string[];
  picks: string[];
  sex: "male" | "female" | null;
  relative: RelativePoint[];
  vo2: Vo2Point[];
  /**
   * Each lift's muscles. Absent, like `phases`, from an answer cached before they were sent, as is `isolation` (absent
   * is a compound lift).
   */
  muscles?: Record<string, { main: string[]; helping: string[]; isolation?: boolean }>;
  phases?: DietPhase[];
  /** Null without a target yet; absent from an answer cached before it was sent. */
  diet?: DietNow | null;
}

/** Kept for offline use, like Progress. */
export async function getTrainingNumbers(range: string): Promise<TrainingNumbersResponse> {
  return cachedJson(`/api/workouts/numbers?range=${encodeURIComponent(range)}`);
}

export interface NutrientWeekResponse {
  from: string;
  to: string;
  loggedDays: number;
  /** Daily average over the logged days before today, by nutrient key. Empty when there are none. */
  average: Record<string, number | null>;
}

/** The seven days ending on `date`. */
export async function getNutrientWeek(date: string): Promise<NutrientWeekResponse> {
  return cachedJson(`/api/nutrients/week?date=${encodeURIComponent(date)}`);
}

export interface NutrientSourceFood {
  id: string;
  name: string;
  brand: string | null;
  /** g or ml: the unit of 100 behind per100. */
  basis: string;
  per100: number;
}

export interface NutrientSourcesResponse {
  nutrient: string;
  foods: NutrientSourceFood[];
}

/** Foods the user has logged, richest in `key` per 100 g first. */
export async function getNutrientSources(key: string): Promise<NutrientSourcesResponse> {
  return jsonOrThrow(await request(`/api/nutrients/${encodeURIComponent(key)}/sources`));
}

export async function getWeightChart(days = 30): Promise<WeightChartResponse> {
  return cachedJson(`/api/weight/chart?days=${days}`);
}

/**
 * What a weigh-in on a day should show: the last weigh-in plus the food since, less the current
 * burn. `bigDay` is the day before when it was over 130% of its target; `habit` when most weigh-ins
 * follow a big day (then it evens out). `sure` says whether the weigh-in counts fully for the burn.
 */
export interface WeighInExpectation {
  date: string;
  from: string;
  days: number;
  startKg: number;
  expectedKg: number;
  ateKcal: number;
  loggedDays: number;
  burn: number;
  bigDay: { date: string; kcal: number; targetKcal: number } | null;
  habit: boolean;
  sure: boolean;
}

/** Null when there is no weigh-in in the 4 weeks before (after the settling week) or no food logged. */
export async function getExpectedWeight(date: string): Promise<WeighInExpectation | null> {
  const body = await jsonOrThrow<{ expected: WeighInExpectation | null }>(await request(`/api/weight/expected?date=${encodeURIComponent(date)}`));
  return body.expected;
}

export async function decideFreshStart(accept: boolean): Promise<FreshStartDecisionResponse> {
  return jsonOrThrow(await request("/api/weight/fresh-start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accept }),
  }));
}

/** "Keep my goal" on goal reached, saved for the latest weigh-in and goal on every device. */
export async function keepGoal(): Promise<void> {
  const response = await request("/api/weight/keep-goal", { method: "POST" });
  if (response.status === 204) return;
  await jsonOrThrow(response);
}

/** "Keep it" about a steep cut (`keep` false takes it back), saved for this cut on every device. */
export async function putCutKept(keep: boolean): Promise<void> {
  const response = await request("/api/profile/cut-kept", { method: keep ? "PUT" : "DELETE" });
  if (response.status === 204) return;
  await jsonOrThrow(response);
}

export async function searchFoods(query: string): Promise<FoodSearchResponse> {
  return jsonOrThrow(await request(`/api/foods/search?q=${encodeURIComponent(query)}`));
}

export async function listRecentFoods(): Promise<RecentFoodsResponse> {
  return cachedJson("/api/foods/recents");
}

export async function searchOpenFoodFacts(query: string): Promise<OffSearchResponse> {
  return jsonOrThrow(await request("/api/foods/search/open-food-facts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  }));
}

export async function getFood(id: string): Promise<FoodSearchRow> {
  return cachedJson(`/api/foods/${id}`);
}

export interface BarcodeLookup {
  code: string;
  status: LookupStatus;
  food: FoodSearchRow | null;
}

/** The food for a barcode: own foods, then the catalogue, then Open Food Facts. A miss is not an error. */
export async function lookupBarcode(code: string): Promise<BarcodeLookup> {
  return jsonOrThrow(await request(`/api/foods/barcode/${encodeURIComponent(code)}`));
}

/** One food Claude found in a described meal. food is null when nothing in the catalogue fit. */
export interface DescribeItem {
  phrase: string;
  name: string;
  guessed: boolean;
  food: FoodSearchRow | null;
  amount: number;
  unit: string;
}

export interface DescribeResult {
  id: string;
  /** The words sent. Empty when only a photo was. */
  text: string;
  /** A photo was sent. The server doesn't keep it. */
  photo: boolean;
  /** With a photo: the foods Claude saw in it, "Fried egg, rice". Null without one. */
  seen: string | null;
  items: DescribeItem[];
  /** Descriptions left in the last 24 hours after this one. Null when read back without asking Claude. */
  left: number | null;
}

export interface DescribeRecent {
  id: string;
  text: string;
  photo: boolean;
  seen: string | null;
  foods: number;
  kcal: number;
  loggedAt: string;
}

export interface DescribeOverview {
  available: boolean;
  /** Descriptions a person can send in 24 hours, and how many are left. */
  limit: number;
  left: number;
  /** When one frees up, set only when none are left. */
  nextAt: string | null;
  recent: DescribeRecent[];
}

/** Whether this server can describe meals, and the ones this person logged lately. */
export async function getDescribe(): Promise<DescribeOverview> {
  return cachedJson("/api/describe");
}

/** A shrunk JPEG for Describe, base64 without the data URL prefix. */
export interface DescribePhoto {
  mediaType: string;
  data: string;
}

/** What Describe sends. */
export interface DescribeNote {
  text: string;
  photo?: DescribePhoto | null;
  /** Links an edited retry to the attempt before it. */
  retryOf?: string | null;
  /** The wall clock when it was sent, "HH:MM". It tells Claude whether "a bowl" is breakfast or a late snack. */
  time?: string | null;
}

/** Claude reads the words, the photo, or both, and picks foods from the catalogue. Nothing is logged. */
export async function describeMeal(note: DescribeNote): Promise<DescribeResult> {
  const { text, photo, retryOf, time } = note;
  return jsonOrThrow(await request("/api/describe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text,
      ...(retryOf ? { retryOf } : {}),
      ...(photo ? { photo: { mediaType: photo.mediaType, data: photo.data } } : {}),
      ...(time ? { time } : {}),
    }),
  }));
}

/** Claude reads the nutrition table in a label photo for New food. Nothing is saved; it counts toward Describe's limit. */
export async function readLabel(photo: DescribePhoto): Promise<LabelFill & { left: number }> {
  return jsonOrThrow(await request("/api/foods/label", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ photo: { mediaType: photo.mediaType, data: photo.data } }),
  }));
}

/** Ingredients from a recipe link or pasted text, matched to foods for the recipe form. Nothing is saved; it counts toward Describe's limit. */
export async function importRecipe(source: ImportSource): Promise<RecipeImportResult> {
  return jsonOrThrow(await request("/api/recipes/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(source),
  }));
}

/** One exercise from "Describe a workout": a library id and the sets the words gave. Values the words lack are null. */
export interface DescribedWorkoutExercise {
  exerciseId: string;
  superset: boolean;
  sets: { kg: number | null; reps: number | null; seconds: number | null; metres: number | null }[];
}

export interface DescribedWorkout {
  exercises: DescribedWorkoutExercise[];
  /** Exercises the words named that aren't in the library. */
  unmatched: string[];
  left: number;
}

/** Claude names the exercises and sets in the words. Nothing is saved; it counts toward Describe's limit. */
export async function describeWorkout(text: string): Promise<DescribedWorkout> {
  return jsonOrThrow(await request("/api/workouts/describe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  }));
}

/** Settings → Connected AIs, oldest first. */
export async function getAiConnections(): Promise<AiConnection[]> {
  return jsonOrThrow(await request("/api/ai/connections"));
}

/** A new connection with its key. The server keeps no copy of the key, so this answer is the only one with it. */
export async function makeAiConnection(): Promise<{ connection: AiConnection; key: string }> {
  return jsonOrThrow(await request("/api/ai/connections", { method: "POST" }));
}

/** What a connection may see from now on. */
export async function putAiRights(id: string, rights: readonly AiRight[]): Promise<void> {
  const response = await request(`/api/ai/connections/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rights }),
  });
  if (response.status === 204) return;
  await jsonOrThrow(response);
}

/** Ends a connection. Its key opens nothing from here. */
export async function endAiConnection(id: string): Promise<void> {
  const response = await request(`/api/ai/connections/${id}`, { method: "DELETE" });
  if (response.status === 204) return;
  await jsonOrThrow(response);
}

/** What a connection looked at, newest first. */
export async function getAiCalls(id: string): Promise<AiCall[]> {
  return jsonOrThrow(await request(`/api/ai/connections/${id}/calls`));
}

/** The address to give an AI that connects by signing in, or null when this account can't connect one that way. */
export async function getAiAddress(): Promise<string | null> {
  return (await jsonOrThrow<{ address: string | null }>(await request("/api/ai/sign-in"))).address;
}

/** Who is asking on the Allow page. 424 when that couldn't be checked now, 400 when the link is broken. */
export async function askForAi(ask: AiAsk): Promise<AiAsking> {
  return jsonOrThrow(await request("/api/ai/sign-in", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(ask),
  }));
}

/** Allows it, and says where to send the browser. 410 when the page was open too long. */
export async function allowAi(ticket: string, rights: readonly AiRight[]): Promise<string> {
  const response = await request("/api/ai/sign-in/allow", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ticket, rights }),
  });
  return (await jsonOrThrow<{ back: string }>(response)).back;
}

/** Settings → Reset data: what each reset would delete. */
export async function getResetSummary(): Promise<ResetSummary> {
  return jsonOrThrow(await request("/api/reset"));
}

/** Deletes every workout and the plan. Nutrition stays. */
export async function resetTraining(): Promise<{ workouts: number; plan: boolean }> {
  return jsonOrThrow(await request("/api/reset/training", { method: "POST" }));
}

/** Deletes the food log, and with `foods` the caller's own foods, recipes and groups. Training stays. */
export async function resetNutrition(foods: boolean): Promise<{ entries: number; foods: number; recipes: number; groups: number }> {
  return jsonOrThrow(await request("/api/reset/nutrition", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ foods }),
  }));
}

/** A past description with the amounts it was logged with. No call to Claude. */
export async function getDescription(id: string): Promise<DescribeResult> {
  return jsonOrThrow(await request(`/api/describe/${id}`));
}

export interface DescribeLoggedItem {
  phrase: string;
  name: string;
  guessed: boolean;
  foodId: string;
  amount: number;
  unit: string;
}

/** Keeps what was added, so using this description again gives the same foods and amounts. */
export async function markDescriptionLogged(id: string, items: DescribeLoggedItem[]): Promise<void> {
  const response = await request(`/api/describe/${id}/logged`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items }),
  });
  if (response.status === 204) return;
  await jsonOrThrow(response);
}

export interface CustomFoodBody {
  name: string;
  brand: string | null;
  barcode: string | null;
  basis: "g" | "serving";
  nutrientBasis: "per_100" | "per_serving";
  kcalPer100: number;
  proteinPer100: number;
  fatPer100: number;
  carbsPer100: number;
  saturatedFatPer100?: number | null;
  sugarsPer100?: number | null;
  fiberPer100?: number | null;
  saltPer100?: number | null;
  servingQuantity: number | null;
  servingLabel: string | null;
  /** As on RecipeWrite. */
  icon?: string;
}

/** What a name alone gives a food and a recipe, for the editors' "From the name". */
export async function getNameIcons(name: string): Promise<{ food: string; recipe: string }> {
  return jsonOrThrow(await request(`/api/foods/icon?name=${encodeURIComponent(name)}`));
}

export async function listMyFoods(): Promise<{ foods: FoodSearchRow[] }> {
  return cachedJson("/api/foods/mine");
}

export async function createCustomFood(body: CustomFoodBody): Promise<FoodSearchRow> {
  return jsonOrThrow(await request("/api/foods", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

export async function updateCustomFood(id: string, body: CustomFoodBody): Promise<FoodSearchRow> {
  return jsonOrThrow(await request(`/api/foods/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

export async function deleteCustomFood(id: string): Promise<void> {
  const response = await request(`/api/foods/${id}`, { method: "DELETE" });
  if (response.status === 204) return;
  await jsonOrThrow(response);
}

/** Undo for deleting one of your own foods. Returns the food as `GET /api/foods/{id}` does. */
export async function restoreCustomFood(id: string): Promise<FoodSearchRow> {
  return jsonOrThrow(await request(`/api/foods/${id}/restore`, { method: "POST" }));
}

export async function createServing(foodId: string, body: { name: string; grams: number }): Promise<OwnServing> {
  return jsonOrThrow(await request(`/api/foods/${foodId}/servings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

export async function updateServing(foodId: string, servingId: string, body: { name: string; grams: number }): Promise<OwnServing> {
  return jsonOrThrow(await request(`/api/foods/${foodId}/servings/${servingId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

export async function deleteServing(foodId: string, servingId: string): Promise<void> {
  const response = await request(`/api/foods/${foodId}/servings/${servingId}`, { method: "DELETE" });
  if (response.status === 204) return;
  await jsonOrThrow(response);
}

export async function confirmFoodBasis(id: string, basis: "g" | "ml"): Promise<FoodSearchRow> {
  return jsonOrThrow(await request(`/api/foods/${id}/basis`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ basis }),
  }));
}

export async function getTargets(date: string): Promise<TargetsDayResponse> {
  return cachedJson(`/api/targets?date=${encodeURIComponent(date)}`);
}

export async function getDayStatus(date: string, timeZone: string): Promise<DayStatusResponse> {
  const query = new URLSearchParams({ date, timeZone });
  return cachedJson(`/api/day-status?${query}`);
}

export async function putDayStatus(date: string, body: { fasting: boolean; timeZone: string }): Promise<DayStatusResponse> {
  return jsonOrThrow(await request(`/api/day-status/${date}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

export async function listLogDays(from: string, to: string, timeZone: string): Promise<LogDaysResponse> {
  const query = new URLSearchParams({ from, to, timeZone });
  return cachedJson(`/api/log-days?${query}`);
}

/** Kept for offline use by state/dayLists.ts, which keeps each day's list in step with the changes since. */
export async function listLogEntries(date: string): Promise<LogListResponse> {
  return jsonOrThrow(await request(`/api/log-entries?date=${encodeURIComponent(date)}`));
}

export async function addLogEntry(body: LogCreateBody): Promise<LogEntryResponse> {
  return jsonOrThrow(await request("/api/log-entries", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

export async function patchLogEntry(id: string, body: LogPatchBody): Promise<LogEntryResponse> {
  return jsonOrThrow(await request(`/api/log-entries/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

export async function listGroups(): Promise<{ groups: SavedGroup[] }> {
  return cachedJson("/api/groups");
}

export async function createGroup(body: { name: string; entryIds: string[] }): Promise<SavedGroup> {
  return jsonOrThrow(await request("/api/groups", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

export async function deleteGroup(id: string): Promise<void> {
  const response = await request(`/api/groups/${id}`, { method: "DELETE" });
  if (response.status === 204) return;
  await jsonOrThrow(response);
}

/** Undo for deleting a group. Returns the group as `GET /api/groups/{id}` does. */
export async function restoreGroup(id: string): Promise<SavedGroup> {
  return jsonOrThrow(await request(`/api/groups/${id}/restore`, { method: "POST" }));
}

export interface RecipeIngredient {
  id: string;
  foodId: string;
  name: string;
  amount: number;
  unit: string;
  grams: number | null;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  saturatedFat?: number | null;
  sugars?: number | null;
  fiber?: number | null;
  salt?: number | null;
  /** The rest of the panel for this amount; null where the food doesn't say. */
  nutrients?: Record<string, number | null> | null;
  available: boolean;
}

export interface RecipeMacros {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

export interface Recipe {
  id: string;
  name: string;
  portions: number;
  finishedGrams: number | null;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  saturatedFat?: number | null;
  sugars?: number | null;
  fiber?: number | null;
  salt?: number | null;
  /** The whole recipe's panel past the label basics. */
  nutrients?: Record<string, number | null> | null;
  perPortion: RecipeMacros;
  perGram: RecipeMacros | null;
  notice: string;
  createdAt: string;
  updatedAt: string;
  ingredients: RecipeIngredient[];
  icon?: string;
  iconPick?: string | null;
}

export interface RecipeWrite {
  name: string;
  portions: number;
  finishedGrams: number | null;
  ingredients: { foodId: string; amount: number; unit: string }[];
  /** A kind picked by hand, or "auto" to go by the name again. Left out, the stored pick stays. */
  icon?: string;
}

export async function listRecipes(): Promise<{ recipes: Recipe[] }> {
  return cachedJson("/api/recipes");
}

export async function getRecipe(id: string): Promise<Recipe> {
  return cachedJson(`/api/recipes/${id}`);
}

export async function createRecipe(body: RecipeWrite): Promise<Recipe> {
  return jsonOrThrow(await request("/api/recipes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

export async function updateRecipe(id: string, body: RecipeWrite): Promise<Recipe> {
  return jsonOrThrow(await request(`/api/recipes/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

export async function deleteRecipe(id: string): Promise<void> {
  const response = await request(`/api/recipes/${id}`, { method: "DELETE" });
  if (response.status === 204) return;
  await jsonOrThrow(response);
}

/** Undo for deleteRecipe. */
export async function restoreRecipe(id: string): Promise<Recipe> {
  return jsonOrThrow(await request(`/api/recipes/${id}/restore`, { method: "POST" }));
}

export async function logRecipe(id: string, body: { localDate: string; timeZone: string; time: string | null; idempotencyKey: string; amount: number; unit: "portion" | "g" }): Promise<LogEntryResponse> {
  return jsonOrThrow(await request(`/api/recipes/${id}/log`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

export async function logGroup(id: string, body: { localDate: string; timeZone: string; time: string | null; idempotencyKey: string }): Promise<GroupLogResponse> {
  return jsonOrThrow(await request(`/api/groups/${id}/log`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

export async function copyLogEntries(body: { localDate: string; timeZone: string; items: LogCopyItem[] }): Promise<LogCopyResponse> {
  return jsonOrThrow(await request("/api/log-entries/copy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

export interface RecalculateNumbers {
  bmr: number;
  tdee: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  floorApplied: boolean;
}

/** A logged day under 20% of its target. Counted unless the person leaves it out. */
export interface RecalculateLowDay {
  date: string;
  kcal: number;
  targetKcal: number | null;
  included: boolean;
}

export interface RecalculateCalendarDay {
  date: string;
  kcal: number | null;
  targetKcal: number | null;
  status: "low" | "over" | "normal" | "nolog";
  counted: boolean;
}

/** The least-squares line through the weigh-ins the period reads. */
export interface RecalculateFit {
  weighIns: number;
  first: string;
  last: string;
  rateKgPerWeek: number;
}

/** The confidence-weighted step from the old burn toward where the readings point, at most `cap` kcal either way. */
export interface RecalculateStep {
  prior: number;
  /** Where the readings point, ± measuredSd. */
  measured: number;
  measuredSd: number;
  burn: number;
  gain: number;
  cap: number;
  capped: boolean;
}

/** A stretch of weigh-ins (about a week; a weekly weigher's are one each): the weight the food in between predicts, and the burn the change implies. */
export interface BurnReading {
  from: string;
  to: string;
  days: number;
  startKg: number;
  endKg: number;
  /** The weight the food in between predicts with the burn before this recalculation. */
  expectedKg: number;
  ateKcal: number;
  burn: number;
  /** The share of its days with a log; the rest are filled with the average logged day. */
  loggedShare: number;
  bigDayBefore: boolean;
  /** The big day before it counts against it: it isn't a weekly habit. */
  bloated: boolean;
  sure: boolean;
}

/** regular: 4+ weigh-ins in 28 days. sparse: fewer, but 2+ in 56 days (looks back 8 weeks, moves at most 3%). rare: not measured. */
export type BurnTier = "regular" | "sparse" | "rare";

export interface RecalculateReview {
  from: string;
  to: string;
  periodDays: number;
  /** The period was cut to the last 8 weeks. */
  capped: boolean;
  lastUpdate: string | null;
  /** The first weigh-in day the slope reads after the settling week, when that week falls inside the read. */
  settledFrom: string | null;
  lowDays: RecalculateLowDay[];
  calendar: RecalculateCalendarDay[];
  includedDays: number;
  measured: boolean;
  blocked: string | null;
  weighInsNeeded: number;
  averageKcal: number | null;
  fit: RecalculateFit | null;
  tier: BurnTier;
  /** The weigh-ins the burn reads: the last 4 weeks, or 8 when there are few, from the end of the settling week. */
  window: { from: string; to: string; weighIns: number };
  readings: BurnReading[];
  step: RecalculateStep | null;
  burn: number;
  burnSdKcal: number;
  /** How far the burn is from the formula's, as a share (0.28 = 28% above), when that is more than 25%. */
  farShare: number | null;
  proposed: RecalculateNumbers;
  formula: RecalculateNumbers;
  /** The target with every low day counted, and with every one left out. Null without low days. */
  countedKcal: number | null;
  leftOutKcal: number | null;
}

export async function getRecalculateBanner(): Promise<{ show: boolean; weekStart: string | null }> {
  return jsonOrThrow(await request("/api/recalculate/banner"));
}

export async function dismissRecalculateBanner(): Promise<void> {
  const response = await request("/api/recalculate/banner/dismiss", { method: "POST" });
  if (response.status === 204) return;
  await jsonOrThrow(response);
}

export async function getRecalculate(): Promise<RecalculateReview> {
  return jsonOrThrow(await request("/api/recalculate"));
}

export async function previewRecalculate(exclude: string[], includeZero: string[]): Promise<RecalculateReview> {
  return jsonOrThrow(await request("/api/recalculate/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ exclude, includeZero }),
  }));
}

/** What a recalculation saved: `recalculation_adaptive`, `recalculation_kept`, or `recalculation_formula`, the burn, and the new target. */
export interface RecalculateSaved {
  reason: string;
  burn: number;
  targets: TargetsResponse;
}

export async function saveRecalculate(exclude: string[], includeZero: string[], mode: "adaptive" | "formula"): Promise<RecalculateSaved> {
  return jsonOrThrow(await request("/api/recalculate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ exclude, includeZero, mode }),
  }));
}

export async function declineRecalculate(exclude: string[], includeZero: string[]): Promise<void> {
  await jsonOrThrow(await request("/api/recalculate/decline", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ exclude, includeZero }),
  }));
}

export interface NotificationSettings {
  configured: boolean;
  enabled: boolean;
  publicKey: string;
  types?: { id: string; enabled: boolean }[];
}

export interface TargetRecalculationDetails {
  from: string;
  to: string;
  periodDays: number;
  countedDays: number;
  lowDays: number;
  lowCounted: number;
  measured: boolean;
  weighIns: number;
  rateKgPerWeek: number | null;
  averageKcal: number | null;
  measuredBurn: number | null;
  measuredSd: number | null;
  priorBurn: number | null;
  stepPercent: number | null;
  /** Saved from the rolling readings on; older rows leave these out. */
  readings?: number | null;
  lessSure?: number | null;
  tier?: BurnTier | null;
  burn?: number | null;
  burnSd?: number | null;
  capKcal?: number | null;
  capped?: boolean | null;
  formulaBurn?: number | null;
  far?: boolean | null;
}

export interface TargetProfileChange {
  field: string;
  from: string;
  to: string;
}

export interface TargetHistoryRow {
  kind: "target" | "declined";
  date: string;
  kcal: number;
  suggestedKcal: number | null;
  protein: number;
  fat: number;
  carbs: number;
  burn: number;
  previousKcal: number | null;
  previousBurn: number | null;
  weightKg: number | null;
  reasons: string[];
  floorApplied: boolean;
  recalculation: TargetRecalculationDetails | null;
  changes: TargetProfileChange[] | null;
  periodFrom: string | null;
  periodTo: string | null;
}

export interface TargetHistoryPage {
  rows: TargetHistoryRow[];
  total: number;
  more: boolean;
}

export interface InboxItem {
  id: number;
  type: string;
  title: string;
  body: string;
  link: string;
  createdAt: string;
  readAt: string | null;
}

export interface InboxResponse {
  unread: number;
  /** Unread that light the Profile tab's dot. The recalculate reminder shows on Home instead, so it isn't counted. */
  badge?: number;
  items: InboxItem[];
}

export async function getInbox(): Promise<InboxResponse> {
  return jsonOrThrow(await request("/api/notifications/inbox"));
}

export async function getUnreadCount(): Promise<{ count: number; badge?: number }> {
  return jsonOrThrow(await request("/api/notifications/inbox/unread"));
}

export async function markNotificationRead(id: number): Promise<InboxItem> {
  return jsonOrThrow(await request(`/api/notifications/inbox/${id}/read`, { method: "POST" }));
}

export async function markAllNotificationsRead(): Promise<void> {
  const response = await request("/api/notifications/inbox/read", { method: "POST" });
  if (response.status === 204) return;
  await jsonOrThrow(response);
}

/** Everything the caller has entered: a zip of CSV files and one JSON file, with the name the server gave it. */
export async function getExport(): Promise<{ blob: Blob; name: string }> {
  const response = await request("/api/export");
  if (response.status === 502 || response.status === 503 || response.status === 504) throw new ServerUnreachable();
  if (!response.ok) throw new ApiError(await readError(response), response.status);
  return { blob: await response.blob(), name: dispositionName(response.headers.get("Content-Disposition")) ?? "gym-bro-export.zip" };
}

export async function getNotifications(): Promise<NotificationSettings> {
  return jsonOrThrow(await request("/api/notifications"));
}

export async function putNotifications(enabled: boolean): Promise<NotificationSettings> {
  return jsonOrThrow(await request("/api/notifications", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  }));
}

export async function putNotificationType(type: string, enabled: boolean): Promise<NotificationSettings> {
  return jsonOrThrow(await request("/api/notifications", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type, enabled }),
  }));
}

export async function getTargetHistory(offset = 0, limit = 20): Promise<TargetHistoryPage> {
  return jsonOrThrow(await request(`/api/profile/history?offset=${offset}&limit=${limit}`));
}

export async function savePushSubscription(subscription: { endpoint: string; keys: { p256dh: string; auth: string } }): Promise<void> {
  await jsonOrThrow(await request("/api/notifications/subscription", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(subscription),
  }));
}

/** The entry as deleted, also when it was deleted before. */
export async function deleteLogEntry(id: string): Promise<LogEntryResponse> {
  return jsonOrThrow(await request(`/api/log-entries/${id}`, { method: "DELETE" }));
}

export async function restoreLogEntry(id: string): Promise<LogEntryResponse> {
  return jsonOrThrow(await request(`/api/log-entries/${id}/restore`, { method: "POST" }));
}

export interface ExercisesResponse {
  /** Changes only with a deploy that changes the library. */
  version: string;
  /** The photo folder: `{photos}/{id}/{n}.webp`. */
  photos: string;
  exercises: ExerciseItem[];
}

export interface ExerciseDetail extends ExerciseItem {
  instructions: string[];
  /** 3 or 4 short cues from the steps, at the top of the how-to card; none when it has no steps. */
  keyPoints: string[];
  /** The photo folder, or null when the exercise has no photos. */
  photos: string | null;
  source: string;
  licence: string;
}

/**
 * The exercise library. The kept copy (offline/cache) is sent back as If-None-Match, so an unchanged
 * library costs a 304 and no download; with no connection the kept copy is used.
 */
export async function getExercises(): Promise<ExercisesResponse> {
  const path = "/api/exercises";
  const kept = await recallAnswer<ExercisesResponse>(path);
  try {
    const response = await request(path, kept ? { headers: { "If-None-Match": `"${kept.version}"` } } : undefined);
    if (response.status === 304 && kept) return kept;
    const body = await jsonOrThrow<ExercisesResponse>(response);
    void rememberAnswer(path, body);
    return body;
  } catch (error) {
    if (!(error instanceof ServerUnreachable) || !kept) throw error;
    return kept;
  }
}

export async function getExercise(id: string): Promise<ExerciseDetail> {
  return cachedJson(`/api/exercises/${encodeURIComponent(id)}`);
}

/** One how-to video from YouTube (README → Exercise library → How-to videos). Likes are null when hidden. */
export interface HowToVideo {
  id: string;
  title: string;
  channel: string;
  seconds: number;
  views: number;
  likes: number | null;
  published: string;
}

export interface ExerciseVideosResponse {
  /** False when videos can't be had now (no key, YouTube down or out of quota): the card shows its search link. */
  available: boolean;
  /** YouTube's best match first. */
  videos: HowToVideo[];
}

/** Not kept for offline: the videos need the network to play anyway. */
export async function getExerciseVideos(id: string): Promise<ExerciseVideosResponse> {
  return jsonOrThrow(await request(`/api/exercises/${encodeURIComponent(id)}/videos`));
}

/** A saved workout (README → Workouts). */
export interface WorkoutResponse {
  id: string;
  kind: string;
  date: string;
  name: string | null;
  status: "done" | "skipped";
  startedAt: string | null;
  endedAt: string | null;
  notes: string | null;
  planWorkoutId: string | null;
  sequencePosition: number | null;
  /** Whose turn of the plan it took, when that was another's. */
  planTurnId?: string | null;
  /** The exercises that were lighter in it. Null when the account doesn't know, missing from a copy kept before it was added. */
  lighter?: string[] | null;
  updatedAt: string;
  sets: SavedSet[];
  /** How it felt: 1, 5 or 10, or null. Missing from a copy kept before it was added. */
  effort?: number | null;
  /** For a free workout: "instead", "extra" or "none" (lib/workoutLog.ts). */
  planLink?: string | null;
  /** The plan it was done in (or counts for, as an extra). */
  plan?: { id: string; version: number | null; block: number | null; week: number | null } | null;
  /** Blocks done on the clock, with their scores (lib/timed.ts). Missing from a workout saved before they existed. */
  blocks?: TimedBlockBody[];
}

export interface PreviousSets {
  workoutId: string;
  date: string;
  sets: SavedSet[];
  /** The workout before that one with the exercise (load suggestions). Missing from copies kept before it was added. */
  earlier?: { workoutId: string; date: string; sets: SavedSet[] } | null;
  /** The best working set so far by estimated max (personal records). Missing from copies kept before it was added. */
  best?: { workoutId: string; date: string; kg: number; reps: number; rir: number | null; estimatedMax: number } | null;
  /** Every record so far and the rep records (lib/records.ts). Missing from copies kept before it was added. */
  records?: ExerciseRecords;
  /** Set while the lift eases back in after a break (docs/training.md → Long breaks). */
  back?: EaseBackInfo | null;
  /** The weight a try for a stuck lift starts it at, until it's done again; never with `back`. */
  start?: { kg: number; kind: LiftTryKind } | null;
  /**
   * The last two workouts the app didn't make lighter for it, newest first, which the next weight is judged from. Null
   * when they're this one and `earlier`; missing from copies kept before it was added.
   */
  normal?: { workoutId: string; date: string; sets: SavedSet[] }[] | null;
}

/**
 * A break the lift's muscles had, that it eases back in from: the last day trained before it, the first day back
 * (today while still away), its length, the share of the usual weight it starts at, the lift's sets the last time
 * before it, whether "Use my usual weights" was said while easing in from it, and whether today's workout is the last one
 * it eases in for (missing from copies kept before it was added).
 */
export interface EaseBackInfo {
  lastBefore: string;
  back: string;
  days: number;
  share: number;
  workoutId: string;
  date: string;
  sets: SavedSet[];
  off: boolean;
  ends?: boolean;
}

/** Saves a whole workout under the app's own id. Sent again, it replaces the first copy. */
export async function putWorkout(id: string, body: WorkoutRequestBody): Promise<WorkoutResponse> {
  return jsonOrThrow(await request(`/api/workouts/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

/** The library exercise for each name from another app's export, or null when it isn't clear (Import). */
export async function matchExercises(names: readonly string[]): Promise<Record<string, string | null>> {
  const body = await jsonOrThrow<{ matches: { name: string; exerciseId: string | null }[] }>(await request("/api/exercises/match", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ names }),
  }));
  return Object.fromEntries(body.matches.map((match) => [match.name, match.exerciseId]));
}

/** Saves up to 100 imported workouts as done. Ones already imported from the same file are skipped. */
export async function importWorkouts(source: WorkoutApp, timeZone: string, workouts: ImportRequest[]): Promise<{ added: number; skipped: number }> {
  return jsonOrThrow(await request("/api/workouts/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source, timeZone, workouts }),
  }));
}

/** Each exercise's sets from the last workout that had it, for "Last time". Kept for offline use. */
export async function getPreviousSets(exerciseIds: readonly string[], except?: string): Promise<Record<string, PreviousSets>> {
  const query = new URLSearchParams();
  for (const id of [...exerciseIds].sort()) query.append("exercise", id);
  if (except) query.set("except", except);
  const body = await cachedJson<{ exercises: Record<string, PreviousSets> }>(`/api/workouts/previous?${query}`);
  return body.exercises;
}

/** One row of the workout history (`GET /api/workouts`). */
export interface WorkoutSummary {
  id: string;
  kind: string;
  date: string;
  name: string | null;
  status: string;
  startedAt: string | null;
  endedAt: string | null;
  planWorkoutId: string | null;
  sequencePosition: number | null;
  updatedAt: string;
  exercises: string[];
  sets: number;
  volumeKg: number;
  /** Distance covered (README → Workouts). Missing from copies kept before it was added. */
  metres?: number;
  /** How it felt, and the plan answer (lib/workoutLog.ts). Missing from copies kept before they were added. */
  effort?: number | null;
  planLink?: string | null;
  plan?: { id: string } | null;
}

/** Workouts from one date through another (up to 366 days), newest first. Kept for offline use (`kept`: it's that copy). */
export async function listWorkouts(from: string, to: string): Promise<{ workouts: WorkoutSummary[]; kept: boolean }> {
  const { body, kept } = await answerOrKept<{ workouts: WorkoutSummary[] }>(`/api/workouts?from=${from}&to=${to}`);
  return { workouts: body.workouts, kept };
}

export async function getWorkout(id: string): Promise<WorkoutResponse> {
  return cachedJson(`/api/workouts/${encodeURIComponent(id)}`);
}

export async function deleteWorkout(id: string): Promise<void> {
  const response = await request(`/api/workouts/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (response.status === 204) return;
  await jsonOrThrow(response);
}

interface PlansBody {
  plan: Plan | null;
  plans?: Plan[];
  week?: WeekChange[];
  tries?: LiftTry[];
}

export interface Plans {
  plans: Plan[];
  week: WeekChange[];
  tries: LiftTry[];
}

const plansOf = (body: PlansBody): Plans => ({
  plans: (body.plans ?? (body.plan ? [body.plan] : [])).map(asShown),
  week: body.week ?? [],
  tries: body.tries ?? [],
});

/**
 * Every active plan, one per kind, Gym first (an older server sends only `plan`), this week's fixes to them (Plans
 * side by side) and the answers about stuck lifts. Kept for offline use (`kept`: it's that copy); `orKept` false asks
 * only the server.
 */
export async function getPlans(orKept = true): Promise<Plans & { kept: boolean }> {
  const { body, kept } = await answerOrKept<PlansBody>("/api/plan", orKept);
  return { ...plansOf(body), kept };
}

/** What can be tried for a stuck lift (docs/training.md → Stuck lifts). */
export type LiftTryKind = "sets" | "reps" | "swap" | "easier" | "lighter";

export type LiftTryAnswer = LiftTryKind | "leave" | "keep" | "back";

/** What the numbers say about a lift: the same for weeks, or going down. */
export type LiftReading = "flat" | "slip";

/** Where a lift's latest answer stands: running, ran its course (keep or go back?), or not to be brought up. */
export interface LiftTry {
  exerciseId: string;
  /** The plan it's tried in; null for a lift left be. */
  planId: string | null;
  kind: LiftTryKind | "leave";
  state: "trying" | "over" | "quiet";
  from: string;
  until: string;
  kg?: number | null;
  swapTo?: string | null;
  /** What `sets` or `reps` went to; null when that differs between its workouts. */
  sets?: number | null;
  reps?: { repMin: number; repMax: number } | null;
  quietUntil?: string | null;
}

/** An exercise in a workout as an option shows it: a week's `sets`, lean and all, and what each of the block's steps adds. */
export interface LiftTryExercise {
  exerciseId: string;
  sets: number;
  repMin: number | null;
  repMax: number | null;
  restSeconds: number;
  grow?: number;
}

/** One thing to try, as the advice page shows it. */
export interface LiftTryOption {
  kind: LiftTryKind;
  weeks: number;
  changes: {
    workoutId: string;
    name: string;
    from: LiftTryExercise;
    to: LiftTryExercise;
    minutesFrom: number;
    minutesTo: number;
  }[];
  /** Other exercises it moves, when the plan grows some muscles first: no `from` for one that comes in, no `to` for one that goes. */
  others?: { workoutId: string; name: string; from: LiftTryExercise | null; to: LiftTryExercise | null }[] | null;
  kg?: { from: number; to: number } | null;
  /** `sets`: the main muscle's sets a week in the plan, against the aim. */
  muscle?: { id: string; setsFrom: number; setsTo: number; low: number; high: number } | null;
  /** `easier`: reps in reserve, the last day's, what the plan asked for that day, and what it asks for next. */
  effort?: { from: number; planned: number; to: number } | null;
  swapTo?: string | null;
  /** `lighter`: the plan's place the lighter week starts at. */
  position?: number | null;
}

const liftTryPath = (exerciseId: string) => `/api/plan/tries/${encodeURIComponent(exerciseId)}`;

/**
 * The things to try for a lift; no active plan has it: `planId` null and none. The options are read with what's being
 * tried taken back, `lighterPlaces` (`Plan.lighterPlaces`) too.
 */
export async function getLiftTries(
  exerciseId: string, reading: LiftReading,
): Promise<{ exerciseId: string; planId: string | null; lighterPlaces: number[]; options: LiftTryOption[] }> {
  return jsonOrThrow(await request(`${liftTryPath(exerciseId)}?reading=${reading}`));
}

/** Confirms a try, leaves the lift be, keeps the change or goes back. `from` is the day its weeks count from, today if left out. */
export async function putLiftTry(exerciseId: string, body: { answer: LiftTryAnswer; reading?: LiftReading; from?: string }): Promise<Plans> {
  return plansOf(await jsonOrThrow<PlansBody>(await request(liftTryPath(exerciseId), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })));
}

/** Undoes `answer`, when it's still the lift's last one. */
export async function deleteLiftTry(exerciseId: string, answer: LiftTryAnswer): Promise<Plans> {
  return plansOf(await jsonOrThrow<PlansBody>(await request(`${liftTryPath(exerciseId)}?answer=${answer}`, { method: "DELETE" })));
}

/** Makes a plan the main one: on a clash, the others give way first. Every running plan comes back. */
export async function putMainPlan(planId: string): Promise<Plan[]> {
  const body = await jsonOrThrow<{ plans: Plan[] }>(await request("/api/plan/main", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ planId }),
  }));
  return body.plans.map(asShown);
}

/** A workout's tag next to other plans, set by hand; null goes by what it holds again. The plan comes back. */
export async function putWorkoutLoad(workoutId: string, load: Load | null): Promise<Plan> {
  return shownPlan(await request(`/api/plan/workouts/${encodeURIComponent(workoutId)}/load`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ load }),
  }));
}

/** Fix on a clash, just for this week: a move, a swap, lighter legs or Keep both. The change comes back. */
export async function postWeekChange(change: WeekChangeBody): Promise<WeekChange> {
  return jsonOrThrow<WeekChange>(await request("/api/plan/week", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(change),
  }));
}

/** Undoes a fix. */
export async function deleteWeekChange(id: string): Promise<void> {
  const response = await request(`/api/plan/week/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (response.status === 204 || response.status === 404) return;
  await jsonOrThrow(response);
}

/** A plan's sets as the app shows them, the priorities' lean in (lib/growth.ts). */
async function shownPlan(response: Response): Promise<Plan> {
  return asShown(await jsonOrThrow<Plan>(response));
}

/** Which plan a call is about. */
const planQuery = (planId: string) => `?planId=${encodeURIComponent(planId)}`;

/** What the answers would make, not saved; with a plan's id, what saving them would give that plan (its edits kept). */
export async function previewPlan(answers: PlanAnswers, planId: string | null = null): Promise<PlanPreview> {
  return asShown(await jsonOrThrow<PlanPreview>(await request("/api/plan/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...answers, ...(planId ? { planId } : {}) }),
  })));
}

/**
 * Makes a plan from the answers (`planId` null: a new one, which takes over from one of its kind), or remakes the
 * plan `planId`; `startOver` ends that one and starts a new one from today.
 */
export async function putPlan(answers: PlanAnswers, timeZone: string, planId: string | null, startOver = false): Promise<Plan> {
  const plan = await shownPlan(await request("/api/plan", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...answers, timeZone, ...(planId ? { planId } : { add: true }), ...(startOver ? { startOver: true } : {}) }),
  }));
  profileSaved((old) => (old?.profile ? { ...old, profile: { ...old.profile, training: trainingAfter(answers, old.profile.training) } } : null));
  return plan;
}

/** A Cardio or Mobility plan from scratch: its name, days, a workout a day and what it logs (`PUT /api/plan` with its kind). */
export interface ScratchPlanBody {
  kind: "cardio" | "mobility";
  /** Empty takes the kind's name. */
  name: string;
  log: "sets" | "session";
  weekdays: number[];
  /** One a day in order; a kept workout sends its id. One taken off (`gone`) is listed too, where it stood. */
  workouts: ({ id: string | null; name: string; minutes: number } | { id: string; gone: true })[];
  /** The weekday the setup shows the first of them on, for Use again. */
  firstDay: number;
}

/** Makes a Cardio or Mobility plan beside the others (`planId` null) or changes that one. The plan comes back. */
export async function putScratchPlan(body: ScratchPlanBody, timeZone: string, planId: string | null): Promise<Plan> {
  return shownPlan(await request("/api/plan", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, timeZone, ...(planId ? { planId } : { add: true }) }),
  }));
}

/** Back after a break: start the block again, or pick up where you left. The plan comes back. */
export async function putPlanReturn(planId: string, choice: PlanReturn): Promise<Plan> {
  return shownPlan(await request(`/api/plan/return${planQuery(planId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ choice }),
  }));
}

/** Change, before the first workout back: the answer is undone and Up next asks again. The plan comes back. */
export async function deletePlanReturn(planId: string): Promise<Plan> {
  return shownPlan(await request(`/api/plan/return${planQuery(planId)}`, { method: "DELETE" }));
}

/** Saves one plan workout as edited by hand; the whole plan comes back. */
export async function putPlanWorkout(id: string, exercises: PlanExercise[], name?: string, log?: { log: "sets" | "session"; sessionMinutes?: number | null }): Promise<Plan> {
  return shownPlan(await request(`/api/plan/workouts/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ exercises: exercises.map(asSent), name, log: log?.log, sessionMinutes: log?.sessionMinutes ?? undefined }),
  }));
}

/** What the plan's workouts log unless one says otherwise (a new version). The plan comes back. */
export async function putPlanLog(planId: string, log: "sets" | "session"): Promise<Plan> {
  return shownPlan(await request(`/api/plan/log${planQuery(planId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ log }),
  }));
}

/** Go lighter: the lighter week starts at this place in the sequence, the next workout's. The plan comes back. */
export async function putPlanLighter(planId: string, position: number): Promise<Plan> {
  return shownPlan(await request(`/api/plan/lighter${planQuery(planId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ position }),
  }));
}

/** Undo Go lighter, until a workout of that week is done or skipped (409 then). The plan comes back. */
export async function deletePlanLighter(planId: string): Promise<Plan> {
  return shownPlan(await request(`/api/plan/lighter${planQuery(planId)}`, { method: "DELETE" }));
}

/** Ends a plan; the others carry on. Workouts done from it stay. */
export async function deletePlan(planId: string): Promise<void> {
  const response = await request(`/api/plan${planQuery(planId)}`, { method: "DELETE" });
  if (response.status === 204) return;
  await jsonOrThrow(response);
}

/** Past plans: the ended ones, latest first (docs/training.md, Plan history). Kept for offline use. */
export async function getPastPlans(): Promise<PastPlan[]> {
  return cachedJson<PastPlan[]>("/api/plans/past");
}

/**
 * A plan with a workout done or skipped from it, active or ended, oldest first, and its blocks as Plan history has them
 * (a Cardio or Mobility plan's 6 weeks at a time): the charts' plan strip (docs/training.md → Plans on the charts).
 */
export interface PlanBlocks {
  id: string;
  name: string | null;
  kind: string;
  split: string;
  status: "active" | "ended" | string;
  main: boolean;
  startDate: string;
  endedOn: string | null;
  blocks: PlanBlock[];
}

/** Every plan's blocks, for the charts. Kept for offline use. */
export async function getPlanBlocks(): Promise<PlanBlocks[]> {
  return cachedJson<PlanBlocks[]>("/api/plans/blocks");
}

/** A plan as a record: its versions, events, blocks and the workouts done from it. Kept for offline use. */
export async function getPlanHistory(id: string): Promise<PlanHistory> {
  const history = await cachedJson<PlanHistory>(`/api/plans/${encodeURIComponent(id)}/history`);
  return { ...history, versions: history.versions.map((version) => (version.content ? { ...version, content: asShown(version.content) } : version)) };
}

/** A block's review (docs/training.md → Block review): did it work, against its plan, with body and food; a Cardio or Mobility plan's 6 weeks. */
export async function getBlockReview(planId: string, block: number): Promise<AnyReview> {
  return jsonOrThrow(await request(`/api/plans/${encodeURIComponent(planId)}/blocks/${block}/review`));
}

/** Marks a block's review opened, with How was this block?'s answer (1, 5, 10) when given; null keeps the one there. */
export async function putBlockReview(planId: string, block: number, answer: number | null): Promise<{ block: number; answer: number | null }> {
  return jsonOrThrow(await request(`/api/plans/${encodeURIComponent(planId)}/blocks/${block}/review`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answer }),
  }));
}

/**
 * Answers a block's accessory swaps for the next block (lib/swaps.ts): the ones listed are made, none keeps every
 * exercise; a second answer replaces the first. With `swap` null, undoes the answer. The plan as it is now comes back.
 */
export async function putBlockSwaps(planId: string, block: number, swap: SwapPick[] | null): Promise<{ swaps: ReviewSwaps | null; plan: Plan }> {
  const path = `/api/plans/${encodeURIComponent(planId)}/blocks/${block}/swaps`;
  const body = await jsonOrThrow<{ swaps: ReviewSwaps | null; plan: Plan }>(await request(path, swap
    ? { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ swap }) }
    : { method: "DELETE" }));
  return { swaps: body.swaps, plan: asShown(body.plan) };
}

/** Use again: a past plan's last version starts again from today, with its workout `first` when given, ending the plan running now. */
export async function postPlanAgain(id: string, first: string | null): Promise<Plan> {
  const query = first ? `?first=${encodeURIComponent(first)}` : "";
  return shownPlan(await request(`/api/plans/${encodeURIComponent(id)}/again${query}`, { method: "POST" }));
}

/** Deletes a past plan and its history. Workouts done from it stay. */
export async function deletePastPlan(id: string): Promise<void> {
  const response = await request(`/api/plans/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (response.status === 204) return;
  await jsonOrThrow(response);
}

// The plan library (docs/training.md → The plan library): written plans, fitted to Your training.

/** Every written plan, fitted to Your training as it's saved now. Kept for offline use. */
export async function getPlanLibrary(): Promise<LibraryPlan[]> {
  return (await cachedJson<{ plans: LibraryPlan[] }>("/api/plans/library")).plans;
}

/** Use this plan: a new plan of its kind from today, on these days, fitted to Your training; one of its kind ends. */
export async function postLibraryPlan(id: string, weekdays: number[]): Promise<Plan> {
  return shownPlan(await request(`/api/plans/library/${encodeURIComponent(id)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ weekdays }),
  }));
}

/** Undo Use this plan, from its toast: the plan goes and the one it replaced is back. 409 once it's changed or used. */
export async function postPlanUndo(id: string): Promise<void> {
  const response = await request(`/api/plans/${encodeURIComponent(id)}/undo`, { method: "POST" });
  if (response.status === 204) return;
  await jsonOrThrow(response);
}

// Sharing a plan (docs/training.md → Sharing a plan): one link per plan, opened fitted to whoever opens it.

/** Send a link: the plan's live link, made now if it has none. */
export async function postPlanShare(planId: string): Promise<PlanShare> {
  return jsonOrThrow<PlanShare>(await request(`/api/plans/${encodeURIComponent(planId)}/share`, { method: "POST" }));
}

/** Stop the link: it no longer opens. Plans started from it stay. */
export async function deletePlanShare(planId: string): Promise<void> {
  const response = await request(`/api/plans/${encodeURIComponent(planId)}/share`, { method: "DELETE" });
  if (response.status === 204) return;
  await jsonOrThrow(response);
}

/** Undo Stop the link, from its toast: the same link opens again (409 once a new one is made). */
export async function postPlanShareAgain(planId: string, token: string): Promise<PlanShare> {
  return jsonOrThrow<PlanShare>(await request(`/api/plans/${encodeURIComponent(planId)}/share/${encodeURIComponent(token)}`, { method: "POST" }));
}

/** A shared plan by its link's code, fitted to you; 404 once the link is stopped or the plan is gone. */
export async function getSharedPlan(token: string): Promise<SharedPlan> {
  return jsonOrThrow<SharedPlan>(await request(`/api/shared/${encodeURIComponent(token)}`));
}

/** Use this plan from a link: a new plan of its kind, fitted to you, on these days; `name` names a plan its split named. */
export async function postSharedPlan(token: string, weekdays: number[], name: string): Promise<Plan> {
  return shownPlan(await request(`/api/shared/${encodeURIComponent(token)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ weekdays, name }),
  }));
}

/** Save for later from a link: kept under Imported, as it is now (the same one when saved before; 409 when full). */
export async function postSharedSave(token: string, name: string): Promise<ImportedPlan> {
  return jsonOrThrow<ImportedPlan>(await request(`/api/shared/${encodeURIComponent(token)}/save`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  }));
}

// Importing a plan (docs/training.md → Importing a plan): read one, or make one from your workouts; keep it under Imported.

/** What a read sends: the kind, and the plan's words, up to 4 photos of it, or one PDF (base64). */
export interface PlanReadBody {
  kind: string;
  text: string;
  photos?: { mediaType: string; data: string }[];
  pdf?: { data: string } | null;
}

/** Read a plan: one of Describe's reads. 422 when there's no plan in it, 429 over the day's reads, 503 when Claude is away. */
export async function postPlanRead(body: PlanReadBody): Promise<PlanRead> {
  return jsonOrThrow<PlanRead>(await request("/api/plans/import/read", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

/** A plan of this kind from the workouts you repeat, when there's enough to go on. */
export async function getFromWorkouts(kind: string): Promise<FromWorkouts> {
  return jsonOrThrow<FromWorkouts>(await request(`/api/plans/import/workouts?kind=${encodeURIComponent(kind)}`));
}

/** The check page's plan fitted again after a change. */
export async function postImportFit(draft: ImportDraft, source: string): Promise<ImportFit> {
  return jsonOrThrow<ImportFit>(await request("/api/plans/import/fit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ draft, source }),
  }));
}

/** Every plan kept under Imported, newest first, and how many can be kept. */
export async function getImportedPlans(): Promise<{ plans: ImportedPlan[]; max: number }> {
  return jsonOrThrow<{ plans: ImportedPlan[]; max: number }>(await request("/api/plans/imported"));
}

/** Keep a plan read or made under Imported, as checked (409 when the most are kept). */
export async function postImportedPlan(draft: ImportDraft, source: string, photos: number | null): Promise<ImportedPlan> {
  return jsonOrThrow<ImportedPlan>(await request("/api/plans/imported", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ draft, source, photos }),
  }));
}

/** A kept plan changed on its page: its name, days and exercises. */
export async function putImportedPlan(id: string, draft: ImportDraft, source: string): Promise<ImportedPlan> {
  return jsonOrThrow<ImportedPlan>(await request(`/api/plans/imported/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ draft, source }),
  }));
}

/** Delete plan: it goes from Imported; a plan started from it carries on. */
export async function deleteImportedPlan(id: string): Promise<void> {
  const response = await request(`/api/plans/imported/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (response.status === 204) return;
  await jsonOrThrow(response);
}

/** Use it now: a new plan of its kind from today, on these days; one of its kind ends. */
export async function postImportedStart(id: string, weekdays: number[]): Promise<Plan> {
  return shownPlan(await request(`/api/plans/imported/${encodeURIComponent(id)}/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ weekdays }),
  }));
}

// A written Cardio plan's weeks (docs/training.md → The plan library → Weeks).

/** Repeat this week, or the one before, from the next workout. The plan comes back. */
export async function postWeekAgain(planId: string, week: number): Promise<Plan> {
  return shownPlan(await request(`/api/plans/${encodeURIComponent(planId)}/weeks/again`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ week }),
  }));
}

/** Undo Repeat week, until a workout is done or skipped (409 then). The plan comes back. */
export async function deleteWeekAgain(planId: string): Promise<Plan> {
  return shownPlan(await request(`/api/plans/${encodeURIComponent(planId)}/weeks/again`, { method: "DELETE" }));
}

/** Keep it up, after the last week: it goes on repeating, and What next is put away. The plan comes back. */
export async function postWeeksKept(planId: string): Promise<Plan> {
  return shownPlan(await request(`/api/plans/${encodeURIComponent(planId)}/weeks/keep`, { method: "POST" }));
}

// Life happens (docs/training.md → Life events): every call answers with every event, oldest first.

/** Your life events. Kept for offline use. */
export async function getLife(): Promise<LifeEntry[]> {
  return (await cachedJson<{ events: LifeEntry[] }>("/api/life")).events;
}

async function lifeList(response: Response): Promise<LifeEntry[]> {
  return (await jsonOrThrow<{ events: LifeEntry[] }>(response)).events;
}

/** A new event (`id` null) or a change to one; 409 when it shares a day with another of its kind. */
export async function putLife(id: string | null, body: LifeBody): Promise<LifeEntry[]> {
  return lifeList(await request(id ? `/api/life/${encodeURIComponent(id)}` : "/api/life", {
    method: id ? "PUT" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

/** I'm back, I'm better, End early, Cancel: it ends yesterday, or goes if it hadn't begun. */
export async function endLife(id: string): Promise<LifeEntry[]> {
  return lifeList(await request(`/api/life/${encodeURIComponent(id)}/end`, { method: "POST" }));
}

export async function deleteLife(id: string): Promise<LifeEntry[]> {
  return lifeList(await request(`/api/life/${encodeURIComponent(id)}`, { method: "DELETE" }));
}

/** Sore or hurt's question: yes, back in; a week more; or Go easy for good (its joints join Your training's Go easy on). */
export async function answerLife(id: string, answer: SoreAnswer): Promise<LifeEntry[]> {
  const events = await lifeList(await request(`/api/life/${encodeURIComponent(id)}/answer`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answer }),
  }));
  if (answer === "keep") {
    profileSaved((old) => (old?.profile?.training ? { ...old, profile: { ...old.profile, training: easyOn(old.profile.training, jointsOf(events, id)) } } : null));
  }
  return events;
}

/**
 * How a race went (docs/training.md → Race day): raced, with a time in seconds or none, or didn't race ("skipped");
 * null takes it back. Didn't race and taking it back delete its session, the workout saved with the race's id.
 */
export async function postRace(id: string, result: "raced" | "skipped" | null, seconds: number | null): Promise<LifeEntry[]> {
  return lifeList(await request(`/api/life/${encodeURIComponent(id)}/race`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ result, seconds }),
  }));
}

/** What an event would change in each running plan, before it's saved: the workouts it remakes. */
export async function previewLife(body: LifeBody): Promise<{ planId: string; workouts: LifeWorkout[] }[]> {
  const response = await request("/api/life/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await jsonOrThrow<{ plans: { planId: string; workouts: LifeWorkout[] }[] }>(response)).plans;
}
