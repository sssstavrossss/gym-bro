import { shallowRef } from "vue";
import { sameTraining, trainingOf, type TrainingChanging, type TrainingSettings } from "../lib/training";
import { plan } from "./plan";
import { loadProfile, profile } from "./profile";

/** The longest a change waits for the one before it: a connection that hangs mustn't hold it back for good. */
const WAIT_MS = 10_000;

interface Turn {
  change: TrainingChanging;
  /** Shows before the server has it. */
  shown: boolean;
  /** Its save sends all of Your training, so the changes before it that the server doesn't have go along. */
  whole: boolean;
  /** The server has it, by its own save or a later one that took it along. */
  there: boolean;
}

/** The changes that aren't on the account's yet, in the order they were made. One that's there waits for those before it. */
const turns = shallowRef<Turn[]>([]);
/** The saves on their way, with the changes each takes to the server. */
const flights = new Set<{ takes: Turn[]; landed: Promise<unknown> }>();
let last: Promise<unknown> = Promise.resolve();
let sent = 0;

/** The account's Your training, else the plan's answers, else the defaults. */
const accountTraining = () => trainingOf(profile.saved?.training, plan.plans[0] ?? null);

const after = (made: Turn[], training = accountTraining()) => made.reduce((so, turn) => turn.change(so), training);

/** The account's with the changes that show. */
export const shownTraining = () => after(turns.value.filter((turn) => turn.shown || turn.there));

/**
 * Whatever changes Your training on the server (its own saves, a plan's answers, Go easy for good) is sent one at a
 * time: two on their way could reach it the other way round. This one is for what changes it along with something else.
 */
export const inTurn = <T>(change: TrainingChanging, shown: boolean, save: () => Promise<T>): Promise<T> =>
  queue({ change, shown, whole: false, there: false }, save);

/** Your training's own saves. `save` gets it as it is after `change`, on top of the ones before it that aren't there yet. */
export async function trainingInTurn(change: TrainingChanging, save: (training: TrainingSettings) => Promise<void>): Promise<void> {
  const turn = { change, shown: true, whole: true, there: false };
  try {
    await queue(turn, save);
  } catch (failure) {
    const has = after(turns.value.filter((each) => each.there));
    // A plan saved meanwhile may have brought the same.
    if (!turn.there && !sameTraining(change(has), has)) throw failure;
  }
}

function queue<T>(turn: Turn, save: (training: TrainingSettings) => Promise<T>): Promise<T> {
  turns.value = [...turns.value, turn];
  const mine = last.then(() => send(turn, save));
  last = Promise.race([mine, last.then(() => new Promise((done) => setTimeout(done, WAIT_MS)))]).catch(() => undefined);
  return mine;
}

async function send<T>(turn: Turn, save: (training: TrainingSettings) => Promise<T>): Promise<T> {
  const at = ++sent;
  const upToIt = turns.value.slice(0, turns.value.indexOf(turn) + 1);
  const training = after(upToIt);
  const flight = {
    takes: turn.whole ? upToIt : [turn],
    landed: save(training).then((answer) => { land(turn, training); return answer; }).finally(() => flights.delete(flight)),
  };
  flights.add(flight);
  const alone = flights.size === 1;
  try {
    return await flight.landed;
  } catch (failure) {
    // One sent after it may still take it there.
    if (turn.whole) for (let later = taking(turn); later; later = taking(turn)) await later.landed.catch(() => undefined);
    settle(turns.value.filter((each) => each !== turn));
    throw failure;
  } finally {
    // Another was on its way with it: which of them the server took last can't be told.
    if (!alone || at !== sent) void loadProfile();
  }
}

const taking = (turn: Turn) => [...flights].find((flight) => flight.takes.includes(turn));

/** The server answered it. A later one that took it along may have been answered before. */
function land(turn: Turn, training: TrainingSettings) {
  const index = turns.value.indexOf(turn);
  if (index < 0) return;
  turn.there = true;
  if (!turn.whole) return settle(turns.value);
  for (const along of turns.value.slice(0, index)) along.there = true;
  keep(training);
  settle(turns.value.slice(index + 1));
}

/** Puts those that are there on the account's, up to the first that isn't. */
function settle(left: Turn[]) {
  const waiting = left.findIndex((turn) => !turn.there);
  const done = waiting < 0 ? left : left.slice(0, waiting);
  if (done.length) keep(after(done));
  turns.value = left.slice(done.length);
}

function keep(training: TrainingSettings) {
  if (profile.saved) profile.saved = { ...profile.saved, training };
}
