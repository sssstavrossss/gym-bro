// The workout numbers' thresholds (docs/training.md → Workout numbers). They live in shared/training-numbers.json,
// which the API embeds too (Training/TrainingNumbers.cs), so the phone and the server can't disagree, and a value
// changes there without a change to the rules. Functions take them as a last argument, so tests can pass others.
import json from "../../../shared/training-numbers.json";
import type { ExerciseMeasure } from "./exercises";
import type { FitSettings } from "./strengthFit";

/** The kinds of record an exercise can keep. Which ones it keeps comes from what it measures (`records`). */
export type RecordKind =
  | "estimatedMax"
  | "heaviest"
  | "repRecord"
  | "bestSet"
  | "bestSession"
  | "mostReps"
  | "mostRepsSession"
  | "longestTime"
  | "mostTimeSession"
  | "longestDistance"
  | "bestPace";

export interface TrainingNumbers {
  estimatedMax: {
    /** Past this many reps a set doesn't get an estimate. */
    maxReps: number;
    /** Over this many reps to failure (reps + RIR) the estimate is rough. */
    roughAbove: number;
    /** How far off an estimate may be, by reps to failure: the first band that reaches it, else the last. */
    spreads: { toFailure: number; spread: number }[];
  };
  /** A change smaller than this share reads as "about the same". */
  sameWithin: number;
  /** The records each measure keeps, in the order they're listed. */
  records: Record<ExerciseMeasure, RecordKind[]>;
  /** Which new record is announced when a workout sets several: the first in this order. */
  announce: RecordKind[];
  /** Rep records go up to this many reps. */
  repRecordsUpTo: number;
  /** Rep counts that get a greyed estimate under Best weight for reps, when no set has reached them yet. */
  repEstimatesAt: number[];
  /** The shortest set that can hold a best pace. */
  paceMinMetres: number;
  /** The week's first day, 0 = Monday (as plan weekdays). */
  weekStartsOn: number;
  weeksOn: {
    /** A plan week counts when this share of its days are done. */
    planShare: number;
    /** Missed weeks a run can carry. */
    pauseWeeks: number;
    /** With no plan, a week counts at this many workouts. */
    freeWorkouts: number;
  };
  /** Easing back in after a break (docs/training.md → Long breaks). */
  easeBack: {
    /** A muscle group untrained for this many days or more is on a break. */
    awayDays: number;
    /** From each tier's days away, the first weight back is its share of the usual one. */
    tiers: { fromDays: number; share: number }[];
    /** Each good session back closes this share of the gap left to the usual weight. */
    closeShare: number;
    /** After this many sessions back, the break is over whatever the weight. */
    rampSessions: number;
  };
  /**
   * The share of trend weight a body-weight move lifts, by exercise: the Training numbers card counts it as load
   * (records still count reps).
   */
  bodyWeightShares: Record<string, number>;
  /** Home's Training numbers card (docs/training.md → Training numbers card). */
  card: {
    /** The big three by default: squat, bench, deadlift. */
    bigThree: string[];
    /** The most lines a chart draws (the colours that tell apart). */
    lines: number;
    /** The likely range is this share of an estimate's spread; the possible range is all of it. */
    likelyShare: number;
    /** A lift's est. max counts toward a total for this many days. */
    staleAfterDays: number;
    /** An exercise done fewer times than this in the window is left out. */
    indexMinWorkouts: number;
    /** The weekly cardio line. */
    cardioMinutesAWeek: number;
    /** DOTS polynomial by sex, highest power first, with the body weights it holds for. */
    dots: Record<string, { coefficients: number[]; minKg: number; maxKg: number }>;
    vo2: {
      /** Runs that count. */
      exercises: string[];
      minMetres: number;
      minSeconds: number;
      maxSeconds: number;
      /** The best run of this many days counts. */
      lookBackDays: number;
      /** The likely range as a share of the value, and how much it grows a week the run is old. */
      likely: number;
      likelyPerWeekOld: number;
      /** The race the time is given for. */
      fiveKMetres: number;
    };
    /** A target's calories over its burn: under `cutBelow` is a cut, over `bulkAbove` a bulk (the API works the phases out). */
    phases: { cutBelow: number; bulkAbove: number };
    /**
     * A week's protein (the API works it out): a day counts when its logged calories are at least `enoughKcal` of its
     * calorie target, and a past week has an average from `minDays` counted days.
     */
    protein: { enoughKcal: number; minDays: number };
    /**
     * A steep cut (docs/training.md → Steep cuts): `steepShare` under the burn, over the last `days` with `minDays` of
     * them logged, said to someone with `workouts` in each of the last `weeks`. `near`: this share of a target
     * reads as eaten.
     */
    cut: { steepShare: number; days: number; minDays: number; weeks: number; workouts: number; near: number };
    /** The Strength page (lib/trainingCard.ts → Strength). */
    strength: {
      /** A lift's weight in a muscle it helps (a main muscle's lift weighs 1). */
      helping: number;
      /** An isolation lift's weight in the line for all muscles (a compound one weighs 1). */
      isolation: number;
      /** How the line is read from the lifts (lib/strengthFit.ts). */
      fit: FitSettings;
      /**
       * A change smaller than this share is day-to-day wobble and reads "Steady"; a line read from `fewLifts` lifts or
       * fewer is noisier, so it takes `few`.
       */
      steady: { share: number; few: number; fewLifts: number };
      /** A main compound lift not done for more than this many days, while others go on, is named beside the map. */
      withoutDays: number;
      /** The least the chart's axis covers over 0%, so day-to-day wobble on a level line doesn't look like a swing. */
      minSpan: number;
      /** The body map's shades: % of best at or over each is a step darker. */
      tones: number[];
      /** At or over this % reads as at your best. */
      atBest: number;
      /** The muscles of the Push, Pull and Legs rows. */
      groups: { push: string[]; pull: string[]; legs: string[] };
    };
    /** The This week page (lib/trainingCard.ts → This week). */
    week: {
      /** A tile within this share of its usual reads as usual. */
      usualWithin: number;
      /** Your usual (lib/trainingPages.ts → usualWeeks; docs/training.md → Your usual). */
      usual: {
        /** The average of this many counted weeks before the shown one. */
        weeks: number;
        /** Fewer counted weeks than this: no usual yet, so no ups or downs. */
        minWeeks: number;
        /** A break this many weeks long or longer starts your usual afresh: no week before it counts. */
        freshStartWeeks: number;
        /** No week further back than this counts, however many breaks were skipped. */
        lookBackWeeks: number;
      };
      /** The heat grid's weeks. */
      gridWeeks: number;
      /** Sets a week where the grid's cells step darker. */
      heat: number[];
      /** A muscle trained on this many days a week or more reads plain in the grid's days; fewer, faint. */
      trainedDays: number;
      /** The grid's rows, each one muscle or more (the most of them counts). */
      gridRows: string[][];
    };
  };
  /** A block's review (lib/blockReview.ts; docs/training.md → Block review). The server judges with the same. */
  /** Plans that grow (docs/training.md → Plans that grow; lib/priorities.ts, lib/growth.ts). */
  priorities: {
    /** At most this many of each kind: area, group, muscle. */
    limits: Record<string, number>;
    /** The muscles you can pick, each with the library's muscles it stands for ("back" is the lats and the middle back). */
    muscles: { id: string; muscles: string[] }[];
    /** Groups and areas, each with its muscles (the ids above). */
    groups: { id: string; muscles: string[] }[];
    areas: { id: string; muscles: string[] }[];
    /** The muscles an area brings an exercise in for. */
    areaBrings: string[];
    /** The weeks of a block a group or muscle steps up: as set, after Too easy, after Too much. */
    stepWeeks: number[];
    easyStepWeeks: number[];
    hardStepWeeks: number[];
    /** A block that begins on a gain takes the first of these it doesn't have as a step more (Life events). */
    gainStepWeeks: number[];
    /** About this many sets a week more at each step. */
    stepPerWeek: number;
    /** An exercise's sets before the steps, and after them. */
    baseMax: number;
    peakMax: number;
    /** The fewest sets one gives up to, and the sets a week a muscle that isn't a priority keeps. */
    minSets: number;
    keepSets: number;
    /** How far over its time a workout may go for a priority: 0.1 is 60 min to 66. */
    overTime: number;
    /** Seconds every rest in a workout goes shorter to make room for a priority, before it runs over. */
    restCut: number;
    /** No rest goes under this for it. */
    restFloor: number;
  };
  /** Life events (lib/life.ts; docs/training.md → Life events). The server checks with the first six. */
  life: {
    /** The most days each kind runs. */
    maxDays: Record<string, number>;
    /** An event starts at most this many days back, or ahead. */
    pastDays: number;
    aheadDays: number;
    noteMax: number;
    /** Busy's shorter workouts, and Away's with what's there, run this many minutes, from and to. */
    minMinutes: number;
    maxMinutes: number;
    /** Not 100% lighter (and the first workout back after resting): this share of the sets, and this many more reps in reserve. */
    lighterSets: number;
    lighterRir: number;
    /** A workout's first this many exercises are its main lifts: a busy week keeps them and their sets. */
    mainLifts: number;
    /** Not 100%'s lengths: today, 3 days, a week. */
    sickDays: number[];
    /** Busy's shorter workouts start at this many minutes, a step at a time. */
    busyMinutes: number;
    minuteStep: number;
    /** The first workout back after resting is lighter, if it comes within this many days of the rest's end. */
    restBackDays: number;
    /** Away with what's there starts with this kit (Your training's presets). */
    awayKit: string[];
    /** Sore or hurt asks "Better?" from its last day for this many days, until answered. */
    askDays: number;
    /** After it, what it swapped is lighter for this many days. */
    easeDays: number;
    /** A week more adds this many days. */
    moreDays: number;
    /** From this many days of going easy, the question says to see a doctor or physio. */
    seeDays: number;
    /** Sore joints that put runs on the bike. */
    bikeFor: string[];
    /** The run exercises (the first is a run's own); words in a workout's name that make it a run; the bike they go on. */
    runs: string[];
    runWords: string[];
    bike: string;
  };
  review: {
    /** A lift up by this share or more, first weeks to last. */
    up: number;
    /** A lift down by this share or more. */
    down: number;
    /** Under this share of the block's workouts done is too little to tell. */
    minDone: number;
    /** It worked with this share of the main lifts up or more. */
    upShare: number;
    /** It worked with at most this many main lifts down. */
    maxDown: number;
    /** The first and last this many weeks are compared (half the working weeks at most). */
    windowWeeks: number;
    /** The main lifts: the heaviest this many. */
    mainLifts: number;
    /** Reps in reserve this far from the plan's reads as further from (or closer to) failure. */
    rirGap: number;
    /** Protein at this share of the target or more counts as hit. */
    proteinHit: number;
    /** Protein hit on under this share of the days logged gets the protein tip. */
    proteinShare: number;
    /** A muscle this many sets a week under its aim gets the under-aim tip. */
    underBy: number;
    /** Up next offers the review for this many days after the block. */
    offerDays: number;
    /** The tips, in the order tried; the first that applies is the one. */
    tips: string[];
    /** A Hybrid block's main lifts: the heaviest this many, judged with its circuits and runs. */
    hybridLifts: number;
    /** A Cardio or Mobility plan is reviewed every this many weeks. */
    periodWeeks: number;
    /** Without a pace to compare, this share of the workouts done or more is kept it up (minDone is on and off). */
    keptUp: number;
    /** A run this share further at about the same pace is up. */
    further: number;
    /** A run felt this much easier on the 1–10 effort scale at about the same pace is up. */
    easierBy: number;
    /** An area stretched in under this share of the sessions gets the rare-area tip. */
    rareShare: number;
    /** The shorter tip suggests this share of the usual time. */
    shorterShare: number;
    /** The more-time tip suggests this share more. */
    moreShare: number;
    /** A period's tips, in the order tried. */
    periodTips: string[];
  };
  /** Importing a plan (docs/training.md → Importing a plan): what a read takes, and how many are kept. */
  imports: {
    maxText: number;
    maxPhotos: number;
    maxPdfBytes: number;
    maxPdfPages: number;
    maxSaved: number;
    /** A plan from your workouts looks at this many of your latest weeks of training. */
    weeks: number;
    /** A Cardio plan read with its weeks keeps this many; later ones are listed as not kept. */
    maxWeeks: number;
    /** A week with fewer sessions than the plan's workouts gets an easy one of this many minutes (or its shortest). */
    addedMinutes: number;
    /** A run given only as a distance takes this many minutes a km. */
    kmMinutes: number;
  };
  /** A written Cardio plan's weeks (docs/training.md → The plan library → Weeks). */
  runWeeks: {
    /** A session logged at this effort or more felt Hard: its week is offered again. */
    hardEffort: number;
    /** What next shows this many days after the last week is done, until a pick. */
    finishedDays: number;
  };
  /** Plans side by side (lib/sideBySide.ts; docs/training.md → Plans side by side). The server reads with the first eight. */
  sideBySide: {
    legsSets: number;
    legsSlots: string[];
    legsMuscles: string[];
    notLegs: string[];
    keyWords: string[];
    easyWords: string[];
    repeatsFrom: number;
    longestShare: number;
    /** The clashes looked for, in order: before, same, legs2, key2, legsSame. */
    rules: string[];
    /** Heavy legs and a run on one day: the tip's hours between them. */
    apartHours: number;
    /** Fix offers this many changes from the plan that gives way, and this many from the main plan. */
    sideOptions: number;
    mainOptions: number;
    /** Up next lists this many clashes, then "and N more". */
    clashLines: number;
    maxChanges: number;
  };
  /**
   * Working sets per muscle a week to aim for, by experience (new, some, experienced; lib/priorities.ts `volumeAim`).
   * Sets counted across plans (lib/across.ts) and a block's review hold each muscle to the same.
   */
  volume: {
    aims: Record<string, { low: number; high: number }>;
  };
  /** Muscles left behind (lib/behind.ts; docs/training.md → Muscles left behind). */
  behind: {
    /** Shown once your usual has this many weeks. */
    minWeeks: number;
    /** Left behind needs under the aim in this share of the weeks or more. */
    mostWeeks: number;
    /** ...and an average under this share of the middle muscle's. */
    share: number;
    /** Muscles (priorities.muscles ids) never flagged. */
    never: string[];
    /** Pairs that should stay close, two priorities.muscles ids each. */
    pairs: string[][];
    /** A pair drifts when its smaller side is under this share of the bigger. */
    pairWithin: number;
  };
  /** Stuck lifts (lib/plateau.ts; docs/training.md → Stuck lifts). */
  plateau: {
    /** The weeks of training the line is held against; light weeks come on top. */
    weeks: number;
    /** A line that rose by less than this share over them hasn't risen. */
    rise: number;
    /** This many reads in a row, a week apart, must say so. */
    reads: number;
    /** With fewer workouts than this in those weeks it's too early to say. */
    workouts: number;
    /** A lift going down with no light week for this long is told so. */
    lightWeeks: number;
    /** What you try (docs/training.md), as far as the app reads it: the rest is the server's. */
    tries: {
      weeks: number;
      lighterWeeks: number;
      quietWeeks: number;
      /** A try starts at most this many days from today. */
      aheadDays: number;
    };
  };
  /** Race day (lib/race.ts; docs/training.md → Plans side by side → Race day). */
  race: {
    /** By type: its distance (null for none), the taper's days, the days before with no heavy legs, the easy days after. */
    types: Record<string, { km: number | null; taper: number; legs: number; easy: number }>;
    /** A run in the taper is this share of its length at the taper's start, down to `taperTo` two days out. */
    taperFrom: number;
    taperTo: number;
    /** The day before, a run is this many minutes easy. */
    dayBeforeMinutes: number;
    /** In the easy days after, a run is this share of its length. */
    easyShare: number;
    /** Race week: this many days up to the race. */
    weekDays: number;
    /** Race week is the block's lighter week when that's due within this many weeks. */
    earlyWithin: number;
    /** After these, the first legs workout back is lighter, within `backDays` of the easy days' end. */
    backLighter: string[];
    backDays: number;
    nameMax: number;
    /** Your time, in seconds. */
    minSeconds: number;
    maxSeconds: number;
    /** Runs round to this many minutes, at least `minMinutes`. */
    roundMinutes: number;
    minMinutes: number;
  };
  /** The month recap (lib/monthRecap.ts; README → Month recap). The server's own settings are in the file beside these. */
  recap: {
    /** The months in the table, this one last. */
    months: number;
    /** Calories and protein need this many logged days. */
    foodDays: number;
    /** A month's weight is known at its end with a weigh-in at most this many days from it. */
    weight: { nearDays: number };
    /** Home offers the recap this many days, from the 1st. */
    homeDays: number;
    /** Strength needs this many workouts in the month. */
    workouts: number;
    /** A weight change under this is steady. */
    steadyKg: number;
    /** This share off the target still reads as on it. */
    near: number;
    /** The most lifts listed as moved. */
    lifts: number;
    /** The one thing worth a look next month. */
    look: {
      /** Fewer than this on a cut or a bulk. */
      weighIns: number;
      /** On a cut, weekends this many kcal over weekdays. */
      weekendKcal: number;
      /** Protein this many grams lower on rest days. */
      restProtein: number;
      /** Both compare two kinds of day, with at least this many logged of each. */
      sideDays: number;
    };
  };
}

export const NUMBERS: TrainingNumbers = json as TrainingNumbers;

/** The first day of `day`'s week (YYYY-MM-DD in, YYYY-MM-DD out). */
export function weekStart(day: string, numbers: TrainingNumbers = NUMBERS): string {
  const date = new Date(`${day}T00:00:00Z`);
  const index = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - ((index - numbers.weekStartsOn + 7) % 7));
  return date.toISOString().slice(0, 10);
}
