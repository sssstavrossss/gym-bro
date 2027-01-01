// The plan card a chat shows (README → Connected AIs → Cards): what draft_plan answers, put into the card's words.
// aiSaving.ts has what the card says and offers while the draft is saved, taken back or outdated.
import { worthOf, type Savable, type SavingNow, type SavingWords } from "./aiSaving";
import { distanceText } from "./cardio";
import { weekdayShort } from "./dates";

/**
 * The part of draft_plan's answer (server `AiDraftAnswer`) the card uses. A chat opened again gives the newest card the
 * answer it got back then, so a field added later must be optional.
 */
export interface ShownDraft {
  draft: string;
  name: string;
  /** "Monday", in the week's order. */
  days: string[];
  weeksInBlock: number;
  said: string[];
  fromGymBro: string[];
  swapped?: ShownSwap[];
  growFirst: string[];
  workouts: { name: string; firstOn?: string; minutes: number; sets: number; exercises: ShownExercise[] }[];
  setsAWeek: ShownMuscle[];
  onceMade: string[];
  worthKnowing?: string[];
  leftOut?: string[];
  openAt?: string;
}

/** `in` is missing when it's swapped wherever the plan had it. */
interface ShownSwap { from: string; to: string; in?: string[] }

export interface ShownExercise {
  name: string;
  insteadOf?: string;
  sets: number;
  reps?: string;
  seconds?: number;
  metres?: number;
  minutes?: number;
  format?: string;
  supersetWithPrevious?: boolean;
}

/** `now` is the plan it takes over from, missing without one. */
interface ShownMuscle { name: string; now?: number; draft: number; first?: boolean }

/** For the eye, "10 → 14", and for a screen reader, "from 10 to 14". */
interface Change { text: string; said: string }

export interface PlanCardView extends Savable {
  said: string;
  had: string;
  swapped: Change[];
  workouts: { name: string; firstOn: string | null; sum: string; exercises: { name: string; insteadOf?: string; what: string; joined: boolean }[] }[];
  /** Each workout has a day of its own, so its name can carry it. */
  oneADay: boolean;
  sets: { top: { name: string; change: Change } | null; muscles: { name: string; change: Change }[]; caption: string };
}

export function planCardView(draft: ShownDraft): PlanCardView {
  const swapped = (draft.swapped ?? []).map(swap);
  return {
    key: { draft: draft.draft },
    name: draft.name,
    sub: `${draft.days.length === 7 ? "Every day" : draft.days.map((day) => day.slice(0, 3)).join(", ")} · ${draft.weeksInBlock}-week blocks`,
    said: draft.said.join(" · "),
    had: capital(draft.fromGymBro.join(" · ")),
    swapped,
    workouts: draft.workouts.map((workout) => ({
      name: workout.name,
      firstOn: workout.firstOn ?? null,
      sum: `${workout.sets} ${workout.sets === 1 ? "set" : "sets"} · ${workout.minutes} min`,
      exercises: workout.exercises.map((exercise) => ({ name: exercise.name, insteadOf: exercise.insteadOf, what: asked(exercise), joined: !!exercise.supersetWithPrevious })),
    })),
    oneADay: draft.workouts.length === draft.days.length,
    sets: {
      top: top(draft.setsAWeek),
      muscles: draft.setsAWeek.map((muscle) => ({ name: capital(muscle.name), change: change(muscle) })),
      caption: caption(draft),
    },
    worth: worthOf(draft),
    onceSaved: draft.onceMade,
    again: `Draft that plan again with the same answers: ${[listed(draft.days), ...draft.said.filter((one) => !/^\d days? a week$/.test(one)), ...swapped.map((one) => one.said)].join("; ")}.`,
    openAt: draft.openAt,
  };
}

/** "Barbell Squat → Hack Squat", and "Hack Squat instead of Barbell Squat". */
function swap({ from, to, in: places }: ShownSwap): Change {
  const where = places ? `, in ${listed(places)}` : "";
  return { text: `${from} → ${to}${where}`, said: `${to} instead of ${from}${where}` };
}

export const PLAN: SavingWords = {
  tools: { save: "save_plan", undo: "undo_plan", check: "check_plan" },
  to: "plan",
  tags: { draft: "Draft", saved: "Saved", older: "Older draft", changed: "Out of date" },
  save: "Save plan",
  saving: "Saving…",
  ask: ["Ask", " for a new draft"],
  byHand: "Save it in Gym Bro: Train, Add a plan, with these answers.",
  trouble: {
    save: {
      refused: "That didn't save, and nothing changed. Try again in a moment. If it keeps happening, see that Prepare plans is on in Gym Bro: Settings, Connected AIs.",
      silent: "Gym Bro didn't answer, so it may not be saved. Try again in a moment. It never saves twice.",
    },
    undo: {
      refused: "That didn't work, and the plan is still saved. Try again in a moment, or end the plan in Gym Bro.",
      silent: "Gym Bro didn't answer, so the plan may still be saved. Try again in a moment.",
    },
  },
  asked: { sent: "Asked. Go on in the chat.", refused: "The chat didn't take that. Ask there for a new draft." },
  told: { saved: "The draft is saved as their plan.", not: "The draft isn't saved." },
};

/** "Mon" for each workout, when each has a day of its own. */
export const workoutDays = (view: PlanCardView, now: SavingNow | null) => view.workouts.map((workout, at) => {
  const on = now?.firstOn ? now.firstOn[at] : workout.firstOn;
  return view.oneADay && on ? weekdayShort(on) : "";
});

const capital = (words: string) => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

/** "back, arms and calves" */
export const listed = (items: readonly string[]) => new Intl.ListFormat("en-GB").format(items);

const FORMATS: Record<string, string> = { emom: "EMOM", amrap: "AMRAP", for_time: "for time" };

/** "3 × 6–10", "3 × 45 s", "4 × 1 km · EMOM 8 min", as the app writes it (lib/plan.ts, prescription). */
export function asked({ sets, reps, seconds, metres, minutes, format }: ShownExercise): string {
  const each = seconds != null ? `${seconds} s` : metres != null ? distanceText(metres) : reps;
  const clock = format ? ` · ${FORMATS[format] ?? format}${minutes ? ` ${minutes} min` : ""}` : "";
  return `${each ? `${sets} × ${each}` : `${sets} ${sets === 1 ? "set" : "sets"}`}${clock}`;
}

const change = ({ now, draft }: ShownMuscle): Change =>
  (now == null || now === draft ? { text: `${draft}`, said: `${draft}` } : { text: `${now} → ${draft}`, said: `from ${now} to ${draft}` });

/** The muscle a folded list names: one that grows first, else the one that changes most, else the biggest. Null when nothing changes. */
function top(muscles: readonly ShownMuscle[]): PlanCardView["sets"]["top"] {
  const grown = muscles.filter((muscle) => muscle.first);
  const from = grown.length ? grown : muscles;
  const moved = (muscle: ShownMuscle) => (muscle.now == null ? muscle.draft : Math.abs(muscle.draft - muscle.now));
  const most = from.reduce<ShownMuscle | null>((best, muscle) => (best && moved(best) >= moved(muscle) ? best : muscle), null);
  return most && (grown.length || moved(most) > 0) ? { name: capital(most.name), change: change(most) } : null;
}

/** The numbers are week 1's. What grows first gets more after it. */
function caption({ setsAWeek, growFirst }: ShownDraft): string {
  const from = setsAWeek.some((muscle) => muscle.now != null) ? "Now, and in week 1." : "In week 1.";
  const grown = growFirst.map((part) => (part.endsWith(" of body") ? `the ${part.replace("body", "your body")}` : `your ${part}`));
  return grown.length ? `${from} After that, more for ${listed(grown)} first.` : from;
}
