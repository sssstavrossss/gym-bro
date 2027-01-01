// Your training (README → Your training): the answers every new plan starts from, saved on the account.
// The goal and the days stay with each plan.
import { answersOf, defaultAnswers, EQUIPMENT, EXPERIENCES, JOINTS, scratchKind, type EquipmentPreset, type Experience, type Joint, type Plan, type PlanAnswers } from "./plan";
import { listed, picksOf, picksText, prioritiesSummary, samePriorities, valueOf } from "./priorities";

export interface TrainingSettings {
  minutes: number;
  experience: Experience;
  equipment: EquipmentPreset[];
  goEasy: Joint[];
  warmUp: boolean;
  coolDown: boolean;
  /** What plans grow first (lib/priorities.ts): "group:chest"; empty is Balanced. */
  priorities: string[];
  /** Growth follows your diet (docs/training.md → Life events): a cut holds the priority steps, a gain adds one. On unless off. */
  followDiet?: boolean;
}

/** A plan's answers, as they're kept for the next plan. */
export function trainingFrom(answers: Pick<PlanAnswers, Exclude<keyof TrainingSettings, "priorities" | "followDiet">> & { priorities?: readonly string[] | null; followDiet?: boolean | null }): TrainingSettings {
  return {
    followDiet: answers.followDiet ?? true,
    minutes: answers.minutes,
    experience: answers.experience,
    equipment: EQUIPMENT.map((item) => item.id).filter((id) => answers.equipment.includes(id)),
    goEasy: JOINTS.map((item) => item.id).filter((id) => answers.goEasy.includes(id)),
    warmUp: answers.warmUp ?? false,
    coolDown: answers.coolDown ?? false,
    priorities: picksOf(answers.priorities).map(valueOf),
  };
}

/** Your training once a plan is saved with these answers, as the server keeps it. A plan doesn't ask about your diet. */
export function trainingAfter(answers: PlanAnswers, saved: TrainingSettings | null | undefined): TrainingSettings {
  return trainingFrom({ ...answers, followDiet: saved?.followDiet });
}

/**
 * The account's, else the current plan's (made before Your training was saved), else the setup's defaults.
 * An account with no equipment saved takes the default, since a plan needs some.
 */
export function trainingOf(saved: TrainingSettings | null | undefined, plan: Plan | null | undefined): TrainingSettings {
  if (saved && saved.equipment.length) return trainingFrom(saved);
  if (plan) return trainingFrom(plan);
  return trainingFrom(defaultAnswers());
}

/** What of `next` differs from `now`. */
export function changed(next: TrainingSettings, now: TrainingSettings): Partial<TrainingSettings> {
  return Object.fromEntries(Object.entries(next).filter(([name, value]) => JSON.stringify(value) !== JSON.stringify(now[name as keyof TrainingSettings])));
}

export const sameTraining = (one: TrainingSettings, other: TrainingSettings): boolean => Object.keys(changed(one, other)).length === 0;

/** What a change makes of Your training, whatever it is by then. */
export type TrainingChanging = (training: TrainingSettings) => TrainingSettings;

/** What was changed from `was` to `next`. Go easy on goes joint by joint: Go easy for good adds to it too. */
export function changing(was: TrainingSettings, next: TrainingSettings): TrainingChanging {
  const on = next.goEasy.filter((joint) => !was.goEasy.includes(joint));
  const off = was.goEasy.filter((joint) => !next.goEasy.includes(joint));
  return (training) => easyOn({ ...training, ...changed(next, was), goEasy: training.goEasy.filter((joint) => !off.includes(joint)) }, on);
}

/** Go easy for good: these joints join Go easy on. */
export function easyOn(training: TrainingSettings, joints: readonly string[]): TrainingSettings {
  const all: readonly string[] = [...training.goEasy, ...joints];
  return { ...training, goEasy: JOINTS.map((item) => item.id).filter((id) => all.includes(id)) };
}

/** A new plan's answers: the goal and days given, the rest from Your training. */
export function withTraining(answers: PlanAnswers, training: TrainingSettings): PlanAnswers {
  return { ...answers, ...trainingFrom(training) };
}

const EXPERIENCE_TEXT: Record<Experience, string> = { new: "New to training", some: "Some experience", experienced: "Experienced" };

/** "Full gym · 60 min · Some experience", and "Grow chest and biceps" with priorities: what a plan will use, in a line. */
export function usingLine(training: TrainingSettings): string {
  const kit = EQUIPMENT.filter((item) => training.equipment.includes(item.id)).map((item) => item.label).join(", ");
  const grow = picksText(training.priorities);
  return [kit, `${training.minutes} min`, EXPERIENCE_TEXT[training.experience], grow ? `Grow ${grow}` : ""].filter(Boolean).join(" · ");
}

/** One answer that differs between the plan and Your training, as Update plan shows it. */
export interface TrainingChange {
  label: string;
  now: string;
  next: string;
}

const listText = <T extends string>(items: readonly { id: T; label: string }[], picked: readonly T[], none: string) =>
  items.filter((item) => picked.includes(item.id)).map((item) => item.label).join(", ") || none;

/**
 * What Your training has that the plan doesn't yet: time, experience, equipment, areas to go easy on and priorities
 * (not for a plan that doesn't grow, `grows` false: Hyrox). The warm-up and cool-down aren't here; the plan follows
 * those at once.
 */
export function trainingChanges(plan: TrainingSettings, training: TrainingSettings, grows = true): TrainingChange[] {
  const a = trainingFrom(plan);
  const b = trainingFrom(training);
  const changes: TrainingChange[] = [];
  if (a.minutes !== b.minutes) changes.push({ label: "Time", now: `${a.minutes} min`, next: `${b.minutes} min` });
  if (a.experience !== b.experience) {
    const label = (value: Experience) => EXPERIENCES.find((item) => item.value === value)?.label ?? value;
    changes.push({ label: "Experience", now: label(a.experience), next: label(b.experience) });
  }
  if (a.equipment.join() !== b.equipment.join()) changes.push({ label: "Equipment", now: listText(EQUIPMENT, a.equipment, "None"), next: listText(EQUIPMENT, b.equipment, "None") });
  if (a.goEasy.join() !== b.goEasy.join()) changes.push({ label: "Go easy on", now: listText(JOINTS, a.goEasy, "Nothing"), next: listText(JOINTS, b.goEasy, "Nothing") });
  if (grows && !samePriorities(a.priorities, b.priorities)) changes.push({ label: "Priorities", now: prioritiesSummary(a.priorities), next: prioritiesSummary(b.priorities) });
  return changes;
}

/**
 * "Your plan was made with 40 min and Some experience.": the answers it hasn't taken yet, as they were. Only the
 * priorities: "Upper / Lower doesn't grow chest and biceps yet.", or "… still grows chest." going back to Balanced.
 */
export function planBehindLine(changes: readonly TrainingChange[], name: string | null = null): string {
  if (changes.length === 1 && changes[0].label === "Priorities") {
    const { now, next } = changes[0];
    const words = (text: string) => listed(text.toLowerCase().split(", "));
    return next === "Balanced" ? `${name ?? "Your plan"} still grows ${words(now)}.` : `${name ?? "Your plan"} doesn't grow ${words(next)} yet.`;
  }
  const parts = changes.map((item) => {
    if (item.label === "Priorities") return item.now === "Balanced" ? "no priorities" : `${item.now.toLowerCase()} first`;
    if (item.label === "Experience") return EXPERIENCE_TEXT[EXPERIENCES.find((option) => option.label === item.now)?.value ?? "some"];
    if (item.label === "Go easy on") return item.now === "Nothing" ? "nothing to go easy on" : `${item.now} to go easy on`;
    return item.now;
  });
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] ?? "";
  return `${name ?? "Your plan"} was made with ${list}.`;
}

/** The plans made from older answers than Your training's now, in their order, each with what changed. */
export function plansBehind<T extends Plan>(plans: readonly T[], now: TrainingSettings): { plan: T; changes: TrainingChange[] }[] {
  return plans.flatMap((plan) => {
    // A Cardio or Mobility plan isn't made from Your training.
    if (scratchKind(plan.kind)) return [];
    const changes = trainingChanges(trainingFrom(answersOf(plan)), now, plan.split !== "hyrox");
    return changes.length ? [{ plan, changes }] : [];
  });
}

/** "Upper / Lower and Hyrox were made from older answers", for Train's Your training card. */
export function behindNames(names: readonly string[]): string {
  if (!names.length) return "";
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  return `${list} ${names.length > 1 ? "were" : "was"} made from older answers`;
}
