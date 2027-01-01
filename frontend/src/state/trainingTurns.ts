import { shallowRef } from "vue";
import { trainingOf, type TrainingSettings } from "../lib/training";
import { plan } from "./plan";
import { loadProfile, profile } from "./profile";

/** The longest a change waits for the one before it: a connection that hangs mustn't hold it back for good. */
const WAIT_MS = 10_000;

/** What a change makes of Your training, and whether it shows before the server has it. */
interface Turn {
  change: (training: TrainingSettings) => TrainingSettings;
  shown: boolean;
}

/** The changes the server hasn't answered, in the order they were made. */
const turns = shallowRef<Turn[]>([]);
let last: Promise<unknown> = Promise.resolve();
let sent = 0;

/** The account's Your training, else the plan's answers, else the defaults. */
export const accountTraining = () => trainingOf(profile.saved?.training, plan.plans[0] ?? null);

const after = (made: Turn[]) => made.reduce((training, turn) => turn.change(training), accountTraining());

/** The account's with the changes on their way that show at once. */
export const shownTraining = () => after(turns.value.filter((turn) => turn.shown));

/**
 * Whatever changes Your training on the server (its own saves, a plan's answers, Go easy for good) is sent one at a
 * time: two on their way could reach it the other way round. `save` gets Your training as it is after `change`, on top
 * of the ones before it that aren't answered either.
 */
export function inTurn<T>(turn: Turn, save: (training: TrainingSettings) => Promise<T>): Promise<T> {
  turns.value = [...turns.value, turn];
  const mine = last.then(() => send(turn, save));
  last = Promise.race([mine, last.then(() => new Promise((done) => setTimeout(done, WAIT_MS)))]).catch(() => undefined);
  return mine;
}

async function send<T>(turn: Turn, save: (training: TrainingSettings) => Promise<T>): Promise<T> {
  const at = ++sent;
  const upToIt = () => turns.value.slice(0, turns.value.indexOf(turn) + 1);
  let taken: Turn[] = [];
  try {
    const answer = await save(after(upToIt()));
    taken = upToIt();
    return answer;
  } finally {
    if (taken.length && profile.saved) profile.saved = { ...profile.saved, training: after(taken) };
    turns.value = turns.value.filter((each) => each !== turn && !taken.includes(each));
    // Another was sent before this one's answer: which of them the server took last can't be told.
    if (at !== sent) void loadProfile();
  }
}
