import { markRaw, reactive } from "vue";
import { answerLife, ApiError, deleteLife, endLife, getLife, postRace, putLife } from "../api";
import { jointsOf, type LifeBody, type LifeEntry, type SoreAnswer } from "../lib/life";
import { easyOn } from "../lib/training";
import { loadPlan } from "./plan";
import { loadProfile } from "./profile";
import { inTurn } from "./trainingTurns";

/**
 * Life happens (docs/training.md → Life events): the person's events, which every running plan follows. Offline, the
 * last copy shows; adding, changing or ending one needs a connection.
 */
export const life = reactive({
  state: "idle" as "idle" | "loading" | "ready" | "failed",
  events: [] as LifeEntry[],
  saving: false,
});

export const LIFE_OFFLINE = "You're offline. Life happens needs a connection.";

export async function loadLife(): Promise<void> {
  if (life.state === "idle" || life.state === "failed") life.state = "loading";
  try {
    life.events = (await getLife()).map((item) => markRaw(item));
    life.state = "ready";
  } catch {
    if (life.state !== "ready") life.state = "failed";
  }
}

/**
 * Sends a change and keeps the list the server answers with. The plans are fetched again after it: an Away or a
 * Not 100% can explain a break (`back.told`). Returns null when saved, else what went wrong.
 */
async function send(call: () => Promise<LifeEntry[]>): Promise<string | null> {
  if (life.saving) return null;
  life.saving = true;
  try {
    life.events = (await call()).map((item) => markRaw(item));
    life.state = "ready";
    void loadPlan();
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.message : LIFE_OFFLINE;
  } finally {
    life.saving = false;
  }
}

/** A new event (`id` null) or a change to one. */
export const saveLife = (id: string | null, body: LifeBody) => send(() => putLife(id, body));

/** I'm back, I'm better, End early, Cancel. */
export const endLifeEvent = (id: string) => send(() => endLife(id));

export const deleteLifeEvent = (id: string) => send(() => deleteLife(id));

/** "Knees better?": Go easy for good changes Your training too, so it's fetched again. */
export async function answerLifeEvent(id: string, answer: SoreAnswer): Promise<string | null> {
  if (answer !== "keep") return send(() => answerLife(id, answer));
  const joints = jointsOf(life.events, id);
  const error = await send(() => inTurn({ change: (training) => easyOn(training, joints), shown: false }, () => answerLife(id, answer)));
  if (!error) void loadProfile();
  return error;
}

/**
 * How a race went (docs/training.md → Race day): raced (its session is saved first, lib/race.ts and state/workout.ts
 * `logRace`), didn't race, or null to take it back, which deletes the session on the server.
 */
export const raceResult = (id: string, result: "raced" | "skipped" | null, seconds: number | null = null) => send(() => postRace(id, result, seconds));
