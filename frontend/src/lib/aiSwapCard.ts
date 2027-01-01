// The swap card a chat shows (README → Connected AIs → Cards): exercises to swap in the plan that runs now, as
// prepare_swap answers them. aiSaving.ts has what the card says and offers once it's saved, taken back or outdated.
import { asked, listed, type ShownExercise } from "./aiPlanCard";
import { worthOf, type Savable, type SavingNow, type SavingWords } from "./aiSaving";
import { dayMonth, weekdayShort } from "./dates";

/** The part of prepare_swap's answer (server `AiChangeAnswer`) the card uses. A field added later must be optional: an old chat has the old answer. */
export interface ShownChange {
  change: string;
  plan: string;
  /** Only those that change, in the plan's order. */
  workouts: { name: string; firstOn?: string; swapped: (ShownExercise & { insteadOf: string })[] }[];
  onceSaved: string;
  worthKnowing?: string[];
  leftOut?: string[];
  openAt?: string;
}

export interface SwapCardView extends Savable {
  workouts: { name: string; firstOn: string | null; swapped: { name: string; insteadOf: string; what: string }[] }[];
}

export function swapCardView(change: ShownChange): SwapCardView {
  const swaps = distinct(change);
  return {
    key: { change: change.change },
    name: swaps.length === 1 ? "Swap in your plan" : "Swaps in your plan",
    sub: change.plan,
    workouts: change.workouts.map(({ name, firstOn, swapped }) => ({
      name,
      firstOn: firstOn ?? null,
      swapped: swapped.map((exercise) => ({ name: exercise.name, insteadOf: exercise.insteadOf, what: asked(exercise) })),
    })),
    worth: worthOf(change),
    onceSaved: [change.onceSaved],
    again: `Prepare ${swaps.length === 1 ? "that swap" : "those swaps"} again: ${swaps.map(({ what, places }) => `${what}, in ${listed(places)}`).join("; ")}.`,
    openAt: change.openAt,
  };
}

/** "Hack Squat instead of Barbell Squat" once, with the name of every workout it's in. */
function distinct({ workouts }: ShownChange): { what: string; places: string[] }[] {
  const found = new Map<string, Set<string>>();
  for (const workout of workouts) {
    for (const { name, insteadOf } of workout.swapped) {
      const what = `${name} instead of ${insteadOf}`;
      found.set(what, (found.get(what) ?? new Set()).add(workout.name));
    }
  }
  return [...found].map(([what, places]) => ({ what, places: [...places] }));
}

/** The workouts as they come up next, soonest first: "Lower B, from Fri 15 Jan". One with no day in sight comes last. */
export function comingUp({ workouts }: SwapCardView, now: SavingNow | null) {
  return workouts
    .map((workout, at) => ({ ...workout, on: now?.firstOn ? now.firstOn[at] : workout.firstOn }))
    .sort((a, b) => (a.on ?? "9").localeCompare(b.on ?? "9"))
    .map(({ name, on, swapped }) => ({ name, from: on ? `${name}, from ${weekdayShort(on)} ${dayMonth(on)}` : name, swapped }));
}

export const SWAP: SavingWords = {
  tools: { save: "save_swap", undo: "undo_swap", check: "check_swap" },
  to: "plan",
  tags: { draft: "Not saved", saved: "Saved", older: "Older", changed: "Out of date" },
  save: "Save change",
  saving: "Saving…",
  ask: ["Ask again"],
  byHand: "Swap it in Gym Bro: in Train, open the workout from the plan and tap Swap.",
  trouble: {
    save: {
      refused: "That didn't save, and nothing changed. Try again in a moment.",
      silent: "Gym Bro didn't answer, so it may not be saved. Try again in a moment. It never saves twice.",
    },
    undo: {
      refused: "That didn't work, and the change is still saved. Try again in a moment, or swap it back in Gym Bro.",
      silent: "Gym Bro didn't answer, so the change may still be saved. Try again in a moment.",
    },
  },
  asked: { sent: "Asked. Go on in the chat.", refused: "The chat didn't take that. Ask there for the swap again." },
  told: { saved: "The change is saved.", not: "The change isn't saved." },
};
