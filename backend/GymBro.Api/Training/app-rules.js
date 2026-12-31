// Made from frontend/src/rules by `npm run rules`. Change the rules there, not here.
var Rules = (function(exports) {
  "use strict";
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  MONTHS.map((m) => m.slice(0, 3));
  const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  function parse(isoDate) {
    const [y, m, d] = isoDate.split("-").map(Number);
    return new Date(y, m - 1, d, 12);
  }
  function iso(d) {
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  function addDays(isoDate, n) {
    const d = parse(isoDate);
    d.setDate(d.getDate() + n);
    return iso(d);
  }
  function diffDays(a, b) {
    return Math.round((parse(a).getTime() - parse(b).getTime()) / 864e5);
  }
  function weekStart$1(isoDate) {
    const d = parse(isoDate);
    const dow = (d.getDay() + 6) % 7;
    return addDays(isoDate, -dow);
  }
  const weekdayShort = (isoDate) => DAYS[parse(isoDate).getDay()].slice(0, 3);
  const estimatedMax$1 = { "maxReps": 20, "roughAbove": 10, "spreads": [{ "toFailure": 5, "spread": 0.03 }, { "toFailure": 10, "spread": 0.05 }, { "toFailure": 15, "spread": 0.08 }, { "toFailure": 30, "spread": 0.12 }] };
  const sameWithin = 0.01;
  const records = { "weight_reps": ["estimatedMax", "heaviest", "repRecord", "bestSet", "bestSession"], "reps": ["mostReps", "mostRepsSession"], "time": ["longestTime", "mostTimeSession"], "distance_time": ["longestDistance", "longestTime", "bestPace"], "weight_distance": ["heaviest", "longestDistance"] };
  const announce = ["estimatedMax", "heaviest", "repRecord", "bestSet", "bestSession", "mostReps", "mostRepsSession", "bestPace", "longestDistance", "longestTime", "mostTimeSession"];
  const repRecordsUpTo = 15;
  const repEstimatesAt = [2, 3, 5, 8, 10, 12, 15];
  const paceMinMetres = 1e3;
  const weekStartsOn = 0;
  const weeksOn = { "planShare": 1, "pauseWeeks": 0, "freeWorkouts": 2 };
  const easeBack$1 = { "awayDays": 21, "tiers": [{ "fromDays": 21, "share": 0.9 }, { "fromDays": 56, "share": 0.8 }, { "fromDays": 183, "share": 0.7 }], "closeShare": 0.5, "rampSessions": 6 };
  const bodyWeightShares = { "pullups": 1, "chin-up": 1, "v-bar-pullup": 1, "wide-grip-rear-pull-up": 1, "dips-triceps-version": 1, "pushups": 0.64, "push-up-wide": 0.64, "push-ups-close-triceps-position": 0.64 };
  const priorities = { "limits": { "area": 1, "group": 2, "muscle": 4 }, "muscles": [{ "id": "chest", "muscles": ["chest"] }, { "id": "back", "muscles": ["lats", "middle-back"] }, { "id": "traps", "muscles": ["traps"] }, { "id": "shoulders", "muscles": ["shoulders"] }, { "id": "biceps", "muscles": ["biceps"] }, { "id": "triceps", "muscles": ["triceps"] }, { "id": "forearms", "muscles": ["forearms"] }, { "id": "abs", "muscles": ["abdominals"] }, { "id": "quads", "muscles": ["quadriceps"] }, { "id": "hamstrings", "muscles": ["hamstrings"] }, { "id": "glutes", "muscles": ["glutes"] }, { "id": "calves", "muscles": ["calves"] }, { "id": "lower-back", "muscles": ["lower-back"] }], "groups": [{ "id": "chest", "muscles": ["chest"] }, { "id": "back", "muscles": ["back", "traps", "lower-back"] }, { "id": "shoulders", "muscles": ["shoulders"] }, { "id": "arms", "muscles": ["biceps", "triceps", "forearms"] }, { "id": "legs", "muscles": ["quads", "hamstrings", "glutes", "calves"] }, { "id": "core", "muscles": ["abs", "lower-back"] }], "areas": [{ "id": "upper", "muscles": ["chest", "back", "traps", "shoulders", "biceps", "triceps", "forearms"] }, { "id": "lower", "muscles": ["quads", "hamstrings", "glutes", "calves"] }, { "id": "front", "muscles": ["chest", "shoulders", "biceps", "abs", "quads"] }, { "id": "rear", "muscles": ["back", "traps", "triceps", "lower-back", "hamstrings", "glutes", "calves"] }], "areaBrings": ["chest", "back", "shoulders", "biceps", "triceps", "quads", "hamstrings", "glutes", "calves"], "stepWeeks": [3, 5], "easyStepWeeks": [3, 4, 5], "hardStepWeeks": [], "gainStepWeeks": [4, 2], "stepPerWeek": 2, "baseMax": 4, "peakMax": 6, "minSets": 2, "keepSets": 6, "overTime": 0.1, "restCut": 15, "restFloor": 60 };
  const life = { "maxDays": { "away": 365, "sick": 7, "sore": 28, "busy": 7, "race": 1 }, "pastDays": 60, "aheadDays": 365, "noteMax": 280, "minMinutes": 10, "maxMinutes": 120, "lighterSets": 0.67, "lighterRir": 2, "mainLifts": 2, "sickDays": [1, 3, 7], "busyMinutes": 40, "minuteStep": 5, "restBackDays": 14, "awayKit": ["bodyweight"], "askDays": 14, "easeDays": 7, "moreDays": 7, "seeDays": 28, "standIns": { "squat": ["glutes", "hinge"], "lunge": ["glutes", "hinge"] }, "bikeFor": ["knees", "hips", "ankles"], "runs": ["run", "running-treadmill", "jogging-treadmill", "trail-running-walking"], "runWords": ["run", "runs", "running", "jog"], "bike": "bicycling-stationary", "barWords": ["pullup", "pull-up", "chin-up", "chinup", "muscle-up", "hanging"] };
  const review = { "up": 0.025, "down": 0.025, "minDone": 0.5, "upShare": 0.5, "maxDown": 1, "windowWeeks": 2, "mainLifts": 5, "rirGap": 1, "proteinHit": 0.9, "proteinShare": 0.6, "underBy": 2, "offerDays": 14, "tips": ["fewerDays", "furtherFromFailure", "closerToFailure", "dropMissed", "underAim", "protein"], "hybridLifts": 3, "periodWeeks": 6, "keptUp": 0.8, "further": 0.1, "easierBy": 3, "rareShare": 0.34, "shorterShare": 0.67, "moreShare": 0.1, "periodTips": ["fewerDays", "shorter", "hardSlowed", "rareArea", "moreTime", "logDistance"] };
  const card = { "bigThree": ["barbell-squat", "barbell-bench-press-medium-grip", "barbell-deadlift"], "lines": 3, "likelyShare": 0.5, "staleAfterDays": 56, "indexMinWorkouts": 2, "cardioMinutesAWeek": 150, "dots": { "male": { "coefficients": [-1093e-9, 7391293e-10, -0.1918759221, 24.0900756, -307.75076], "minKg": 40, "maxKg": 210 }, "female": { "coefficients": [-10706e-10, 5158568e-10, -0.1126655495, 13.6175032, -57.96288], "minKg": 40, "maxKg": 150 } }, "vo2": { "exercises": ["run", "running-treadmill", "jogging-treadmill"], "minMetres": 1500, "minSeconds": 210, "maxSeconds": 14400, "lookBackDays": 28, "likely": 0.03, "likelyPerWeekOld": 0.01, "fiveKMetres": 5e3 }, "phases": { "cutBelow": 0.95, "bulkAbove": 1.03 }, "protein": { "enoughKcal": 0.5, "minDays": 4 }, "cut": { "steepShare": 0.25, "days": 21, "minDays": 12, "weeks": 3, "workouts": 2, "near": 0.9 }, "strength": { "helping": 0.5, "isolation": 0.5, "fit": { "fromTime": 4, "paceChange": 4e-3, "perWeek": 0.03, "dayNoise": 0.04, "farOff": 1.5, "rounds": 6, "breakDays": 14, "breakPace": 5 }, "lightWeek": { "of": 4, "earlier": 3, "drop": 0.04, "share": 0.7, "lifts": 3, "days": 2 }, "steady": { "share": 0.02, "few": 0.03, "fewLifts": 3 }, "withoutDays": 28, "minSpan": 10, "tones": [90, 94, 97], "atBest": 99.5, "groups": { "push": ["chest", "shoulders", "triceps"], "pull": ["lats", "middle-back", "biceps"], "legs": ["quadriceps", "hamstrings", "glutes"] } }, "week": { "usualWithin": 0.05, "usual": { "weeks": 8, "minWeeks": 3, "freshStartWeeks": 8, "lookBackWeeks": 26 }, "gridWeeks": 8, "heat": [4, 7, 10], "trainedDays": 2, "gridRows": [["chest"], ["lats", "middle-back"], ["traps"], ["shoulders"], ["biceps"], ["triceps"], ["forearms"], ["abdominals"], ["quadriceps"], ["hamstrings"], ["glutes"], ["calves"], ["lower-back"]] } };
  const runWeeks = { "_about": "A Cardio plan's weeks (docs/training.md → The plan library → Weeks): a session logged at hardEffort or more felt Hard, so its week is offered again; What next shows for finishedDays after the last week is done.", "hardEffort": 10, "finishedDays": 14 };
  const imports = { "_about": "Import a plan (docs/training.md → Importing a plan). A read takes text up to maxText characters, or up to maxPhotos photos, or one PDF of up to maxPdfBytes and maxPdfPages pages; a plan it reads keeps up to maxWorkouts workouts of up to maxExercises exercises. One person keeps up to maxSaved imported plans. A plan made from your workouts looks at the latest weeks weeks you trained: it needs minWorkouts workouts of the plan's kinds (kinds) and one done minRepeats times or more; a workout without a name joins another when sameShare of their exercises are the same; an exercise is kept when it's in keepShare of a workout's times. A Gym plan is for strength when strengthShare of its exercises top out at strengthReps reps or fewer, else for muscle. A plan that names no days starts on defaultDays for its number of workouts. An exercise read without sets gets sets, or pieceSets in a Cardio or Mobility plan and for a run, ride or row; a lift without reps (AMRAP) gets reps, and a hold without seconds holdSeconds. A Cardio plan whose weeks differ keeps up to maxWeeks of them; a week with fewer sessions than the plan has workouts gets an easy one of addedMinutes (or that week's shortest, if shorter), and a run given only as a distance takes kmMinutes a km.", "maxText": 8e3, "maxPhotos": 4, "maxPdfBytes": 5e6, "maxPdfPages": 20, "maxSaved": 30, "maxWorkouts": 7, "maxExercises": 15, "weeks": 8, "maxWeeks": 26, "addedMinutes": 15, "kmMinutes": 6.5, "minWorkouts": 6, "minRepeats": 2, "sameShare": 0.6, "keepShare": 0.5, "strengthReps": 6, "strengthShare": 0.5, "sets": 3, "pieceSets": 1, "reps": [8, 12], "holdSeconds": 30, "kinds": { "gym": ["strength"], "hybrid": ["hybrid", "strength"], "cardio": ["cardio"], "mobility": ["mobility"] }, "defaultDays": [[0], [0, 3], [0, 2, 4], [0, 1, 3, 4], [0, 1, 2, 3, 4], [0, 1, 2, 3, 4, 5], [0, 1, 2, 3, 4, 5, 6]] };
  const sideBySide = { "_about": "Plans side by side (docs/training.md → Plans side by side). A workout is heavy legs with legsSets or more working sets of squats, hinges and lunges: an exercise the plans fill one of legsSlots with, or a compound one whose main muscle is one of legsMuscles, never one of notLegs' types. A cardio workout (any in a Cardio plan, or one with a cardio exercise in a Hybrid plan) is a key run when its name has one of keyWords, else easy with one of easyWords, else key when it does a distance repeatsFrom times or more, or when it's the plan's longest at longestShare of its shortest or more; else easy. The app finds clashes between plans in the order of rules; a day with heavy legs and an easy run gets the tip to lift first, or leave apartHours between. Fix offers sideOptions changes from the plan that gives way and mainOptions from the main plan; Up next lists clashLines clashes. A person keeps up to maxChanges changes in a week.", "legsSets": 6, "legsSlots": ["squat", "hinge", "lunge", "glutes"], "legsMuscles": ["quadriceps", "hamstrings", "glutes"], "notLegs": ["cardio", "stretching"], "keyWords": ["long", "interval", "intervals", "tempo", "threshold", "hill", "hills", "hard", "repeat", "repeats", "fartlek", "speed", "sprint", "sprints", "race"], "easyWords": ["easy", "recovery", "shakeout"], "repeatsFrom": 3, "longestShare": 1.4, "rules": ["before", "same", "legs2", "key2", "legsSame"], "apartHours": 6, "sideOptions": 2, "mainOptions": 1, "clashLines": 2, "maxChanges": 30 };
  const volume = { "_about": "Working sets per muscle a week to aim for, by experience (docs/training.md → Rules → Volume); with no plan, some. A set counts in full for a main muscle and half for a helping one. Plans side by side count each muscle's sets across plans the same way (docs/training.md → Plans side by side → Sets counted across plans): a muscle over the top makes the plan that gives way give sets up, never below priorities.keepSets a week for a muscle, and an exercise under priorities.minSets goes out.", "aims": { "new": { "low": 8, "high": 10 }, "some": { "low": 10, "high": 14 }, "experienced": { "low": 14, "high": 18 } } };
  const behind = { "_about": "Muscles left behind (docs/training.md → Muscles left behind): Progress → Strength's Last 8 weeks card, Priorities' Left behind lately and the rings on Home's grid. The weeks are your usual's (card.week.usual): whole weeks before this one, stepping over breaks and days away; it shows with minWeeks of them. Each priorities.muscles row's sets a week is the most of its muscles' (as Home's grid), averaged over those weeks. A row is left behind when it isn't one of never, isn't grown first by a plan, was under its aim (volume.aims) in mostWeeks of the weeks or more, and its average is under the aim and under share of the middle row's (the median of those that aren't never). A row with sets but no day as a main muscle is only from other lifts. A pair drifts when its smaller side's average is under pairWithin of the bigger's. The suggestion is the row furthest behind (the least share of the middle), else the smaller side of the pair furthest apart, when that side isn't grown first.", "minWeeks": 4, "mostWeeks": 0.75, "share": 0.6, "never": ["traps", "forearms", "lower-back"], "pairs": [["chest", "back"], ["quads", "hamstrings"]], "pairWithin": 0.7 };
  const plateau = { "_about": "Stuck lifts (docs/training.md → Stuck lifts): a lift or muscle is flat when its Strength line rose less than rise over weeks weeks of training (light weeks come on top) in reads reads in a row, a week apart, with workouts workouts or more in those weeks. A break is card.strength.fit.breakDays. A lift going down with no light week for lightWeeks or more is told so in What your log says.", "weeks": 6, "rise": 0.01, "reads": 2, "workouts": 5, "lightWeeks": 8, "tries": { "_about": "Stuck lifts, what you try (docs/training.md). A try lasts weeks, a lighter week lighterWeeks, and starts up to aheadDays from today. Leave it be and Keep it are quiet for quietWeeks. Another set stops at maxSets a workout. Another range: from a low end of from reps or more, heavy, else light; going heavier rests restUp seconds longer, up to restMax. Easier sets take easier off the last weight.", "weeks": 4, "lighterWeeks": 1, "quietWeeks": 8, "aheadDays": 21, "maxSets": 5, "compound": { "from": 8, "heavy": [5, 7], "light": [8, 10] }, "isolation": { "from": 10, "heavy": [7, 9], "light": [12, 15] }, "restUp": 30, "restMax": 180, "easier": 0.1 } };
  const race = { "_about": "Race day (docs/training.md → Plans side by side → Race day), a life event every running plan follows. By type (5k, 10k, half, marathon, hyrox, other): its distance in km (null for none), the taper's days before the race, the days before it with no heavy legs, and the easy days after it. A Cardio plan's runs in the taper step down from taperFrom of their length at its first day to taperTo two days out, by the day; intervals keep their pace and lose repeats; the day before, a run is dayBeforeMinutes easy; in the easy days, every run is easy at easyShare. Gym and Hybrid plans lift at half the sets (weights kept) in race week, the weekDays to the race; it's the block's lighter week, a new block after, when that's due within earlyWithin weeks. Heavy-legs workouts are left out from the race's legs days to the easy days' end, and after a type in backLighter the first one back within backDays of them is lighter (life.lighterSets and life.lighterRir). Every plan waits on the race day and the day after (Mobility only on the race day); Gym and Hybrid wait the day before. A race inside another race's taper or easy days has no taper, race week or legs days of its own. The time is minSeconds to maxSeconds; a name up to nameMax characters. Runs round to roundMinutes, at least minMinutes.", "types": { "5k": { "km": 5, "taper": 7, "legs": 3, "easy": 2 }, "10k": { "km": 10, "taper": 10, "legs": 4, "easy": 3 }, "half": { "km": 21.0975, "taper": 14, "legs": 5, "easy": 5 }, "marathon": { "km": 42.195, "taper": 21, "legs": 7, "easy": 10 }, "hyrox": { "km": null, "taper": 10, "legs": 4, "easy": 4 }, "other": { "km": null, "taper": 7, "legs": 3, "easy": 3 } }, "taperFrom": 0.8, "taperTo": 0.5, "dayBeforeMinutes": 15, "easyShare": 0.5, "weekDays": 7, "earlyWithin": 2, "backLighter": ["half", "marathon", "hyrox"], "backDays": 14, "nameMax": 60, "minSeconds": 60, "maxSeconds": 36e3, "roundMinutes": 5, "minMinutes": 10 };
  const recap = { "_about": "Month recap (README → Month recap): a finished month beside the months before it, months in all. Calories and protein need foodDays logged days. A break is card.strength.fit.breakDays days without a workout or more, and leads the month with breakInMonth of its days in it, the one with most of them when there are two. weight: a month's weight is the trend at its end with a weigh-in at most nearDays from it, else at its last weigh-in; a change needs spanDays between the two and weighIns weigh-ins in the month. The rest is the app's: Home offers it for homeDays from the 1st; strength needs workouts; a weight change under steadyKg is steady; near is the share off a target that still reads as on it; lifts are listed at most; look is the one thing worth a look: under weighIns on a cut or a bulk, weekends weekendKcal over weekdays on a cut, or protein restProtein g lower on rest days, both over sideDays or more logged days a side.", "months": 6, "foodDays": 10, "breakInMonth": 7, "weight": { "nearDays": 7, "spanDays": 14, "weighIns": 2 }, "homeDays": 7, "workouts": 4, "steadyKg": 0.3, "near": 0.1, "lifts": 3, "look": { "weighIns": 4, "weekendKcal": 200, "restProtein": 20, "sideDays": 4 } };
  const json = {
    estimatedMax: estimatedMax$1,
    sameWithin,
    records,
    announce,
    repRecordsUpTo,
    repEstimatesAt,
    paceMinMetres,
    weekStartsOn,
    weeksOn,
    easeBack: easeBack$1,
    bodyWeightShares,
    priorities,
    life,
    review,
    card,
    runWeeks,
    imports,
    sideBySide,
    volume,
    behind,
    plateau,
    race,
    recap
  };
  const NUMBERS = json;
  function weekStart(day, numbers = NUMBERS) {
    const date = /* @__PURE__ */ new Date(`${day}T00:00:00Z`);
    const index = (date.getUTCDay() + 6) % 7;
    date.setUTCDate(date.getUTCDate() - (index - numbers.weekStartsOn + 7) % 7);
    return date.toISOString().slice(0, 10);
  }
  const STEPS = {
    barbell: 2.5,
    "ez-bar": 2.5,
    cable: 2.5,
    machine: 2.5,
    other: 2.5,
    dumbbell: 2,
    kettlebell: 4
  };
  const HALVES = /* @__PURE__ */ new Set(["barbell", "ez-bar", "cable", "machine", "other"]);
  function loadStep(equipment) {
    return STEPS[equipment ?? ""] ?? null;
  }
  function defaultRange(mechanic) {
    return mechanic === "compound" ? { repMin: 6, repMax: 10 } : { repMin: 10, repMax: 15 };
  }
  const RANGES = [
    { repMin: 3, repMax: 6 },
    { repMin: 6, repMax: 10 },
    { repMin: 10, repMax: 15 },
    { repMin: 15, repMax: 20 },
    { repMin: 20, repMax: 30 }
  ];
  function rangeFor(reps, usual) {
    if (reps >= usual.repMin && reps <= usual.repMax) return usual;
    return RANGES.find((range2) => reps <= range2.repMax) ?? RANGES[RANGES.length - 1];
  }
  function loadTargetOf(target, measure, mechanic, last, planned) {
    if (measure !== "weight_reps" || target?.seconds != null) return null;
    if (target?.repMin != null && target.repMax != null) {
      return { repMin: target.repMin, repMax: target.repMax, rir: target.rir, easing: !!target.easing, ...target.lighter ? { lighter: true, usualRir: target.usualRir } : {} };
    }
    const free = { rir: null, easing: false };
    const usual = defaultRange(mechanic);
    const judged = last ? judgedSets(last) : null;
    if (!judged) return { ...usual, ...free };
    const reps = judged.sets.map((set) => set.reps).sort((a, b) => a - b);
    return { ...rangeFor(reps[Math.floor((reps.length - 1) / 2)], usual), ...free };
  }
  function working(sets) {
    return sets.flatMap((set) => set.type === "working" && set.kg != null && set.kg > 0 && set.reps != null && set.reps > 0 ? [{ kg: set.kg, reps: set.reps, rir: set.rir }] : []);
  }
  const SCORE_REPS = 20;
  function estimatedMax(row, assumed) {
    return row.kg * (1 + (Math.min(row.reps, SCORE_REPS) + Math.max(0, row.rir ?? assumed)) / 30);
  }
  function judgedSets(sets) {
    const rows = working(sets);
    if (!rows.length) return null;
    let best = rows[0];
    for (const row of rows) {
      const score = estimatedMax(row, 0);
      const bestScore = estimatedMax(best, 0);
      if (score > bestScore + 1e-9 || Math.abs(score - bestScore) <= 1e-9 && row.kg > best.kg) best = row;
    }
    return { kg: best.kg, sets: rows.filter((row) => row.kg === best.kg) };
  }
  function repsAt(row, assumed, kg, rir) {
    return Math.floor(30 * (estimatedMax(row, assumed) / kg - 1) - rir + 1e-6);
  }
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const quarter = (kg) => Math.round(kg * 4) / 4;
  const SPARE = 2;
  function suggestLoad(last, earlier, target, equipment, back, numbers = NUMBERS, start) {
    const normal = progress(last, earlier, target, equipment);
    if (!normal || target.lighter && !back?.first) return normal;
    if (back) return easeBack(normal, last, back, target, equipment, numbers) ?? normal;
    return start ? tryStart(normal, last, start, target) : normal;
  }
  function tryStart(normal, last, start, target) {
    const top = judgedSets(last);
    const assumed = target.rir ?? 2;
    const reps = top.sets.map((row) => clamp(repsAt(row, assumed, start.kg, target.rir ?? row.rir ?? assumed), target.repMin, target.repMax));
    return { kind: "start", kg: start.kg, change: quarter(start.kg - normal.lastKg), reps, more: false, lastKg: normal.lastKg, start: start.kind };
  }
  function easeBack(normal, last, back, target, equipment, numbers) {
    const step = loadStep(equipment);
    const usual = judgedSets(back.usual);
    if (step == null || !usual) return null;
    const info = { usualKg: usual.kg, days: back.days, first: back.first };
    const toStep = (kg) => quarter(Math.round(kg / step) * step);
    if (back.first) {
      let to2 = toStep(usual.kg * back.share);
      if (to2 >= usual.kg) to2 = quarter(usual.kg - step);
      if (to2 <= 0) return null;
      const reps2 = usual.sets.map((row) => clamp(row.reps, target.repMin, target.repMax));
      return { kind: "back", kg: to2, change: quarter(to2 - normal.lastKg), reps: reps2, more: false, lastKg: normal.lastKg, back: info };
    }
    if (normal.kind !== "up" || normal.kg >= usual.kg) return null;
    const to = Math.min(usual.kg, toStep(normal.lastKg + (usual.kg - normal.lastKg) * numbers.easeBack.closeShare));
    if (to <= normal.kg) return { ...normal, back: info };
    const top = judgedSets(last);
    if (!top) return null;
    const assumed = target.rir ?? 2;
    const reps = top.sets.map((row) => clamp(repsAt(row, assumed, to, target.rir ?? row.rir ?? assumed), target.repMin, target.repMax));
    return { kind: "back", kg: to, change: quarter(to - normal.lastKg), reps, more: false, lastKg: normal.lastKg, back: info };
  }
  function progress(last, earlier, target, equipment) {
    const step = loadStep(equipment);
    const top = judgedSets(last);
    if (step == null || !top) return null;
    const kg = top.kg;
    const assumed = target.lighter ? target.usualRir ?? 1 : target.rir ?? 2;
    const aim = (row) => target.rir ?? row.rir ?? assumed;
    const at = (to, low) => top.sets.map((row) => clamp(repsAt(row, assumed, to, aim(row)), low, target.repMax));
    if (target.lighter) {
      return { kind: "lighter", kg, change: 0, reps: top.sets.map((row) => clamp(repsAt(row, assumed, kg, target.rir ?? 4), 1, Math.min(row.reps, target.repMax))), more: false, lastKg: kg };
    }
    const halves = HALVES.has(equipment ?? "");
    const one = halves && (target.easing || step > kg * 0.1) ? step / 2 : step;
    const reachedTop = top.sets.every((row) => row.reps >= target.repMax && (target.rir == null || row.rir == null || row.rir >= target.rir));
    if (reachedTop) {
      const spare = !target.easing && top.sets.every((row) => row.rir != null && row.rir >= (target.rir ?? SPARE) + SPARE);
      const up = spare && one * 2 <= kg * 0.1 ? one * 2 : one;
      const to = quarter(kg + up);
      return { kind: "up", kg: to, change: up, reps: at(to, target.repMin), more: false, lastKg: kg };
    }
    const before = earlier ? judgedSets(earlier) : null;
    const missed = (sets) => sets.filter((row) => row.reps < target.repMin).length * 2 > sets.length;
    const best = (sets) => Math.max(...sets.map((row) => estimatedMax(row, assumed)));
    if (missed(top.sets) && before && before.kg >= kg && missed(before.sets) && best(top.sets) <= best(before.sets)) {
      const down = Math.max(step, Math.round(kg * 0.1 / step) * step);
      const to = quarter(kg - down);
      const reps2 = top.sets.map((row) => clamp(repsAt(row, 0, to, target.rir ?? row.rir ?? 0), target.repMin, target.repMax));
      if (to > 0) return { kind: "ease", kg: to, change: -down, reps: reps2, more: false, lastKg: kg };
    }
    const reps = top.sets.map((row) => {
      if (row.reps >= target.repMax || row.rir === 0) return row.reps;
      return Math.min(target.repMax, Math.max(row.reps + 1, repsAt(row, assumed, kg, aim(row))));
    });
    return { kind: "hold", kg, change: 0, reps, more: reps.some((value, index) => value > top.sets[index].reps), lastKg: kg };
  }
  function perSet(values, index) {
    return values?.length ? values[Math.min(index, values.length - 1)] : null;
  }
  function awayText(days) {
    if (days < 60) return `${Math.floor(days / 7)} weeks`;
    if (days < 365) return `${Math.floor(days / 30)} months`;
    const years = Math.floor(days / 365);
    return years === 1 ? "a year" : `${years} years`;
  }
  function bodyRange(mechanic) {
    return mechanic === "compound" ? { repMin: 8, repMax: 15 } : { repMin: 10, repMax: 20 };
  }
  const HOLD_STEP = 5;
  const HOLD_TOP = 90;
  function suggestMore(last, target, measure, mechanic, planned) {
    if (target?.circuit) return null;
    const sets = last.filter((set) => set.type === "working");
    if (measure === "time") {
      const held = sets.flatMap((set) => set.seconds != null && set.seconds > 0 ? [set.seconds] : []);
      if (!held.length || target?.lighter) return null;
      const top2 = Math.max(HOLD_TOP, target?.seconds ?? 0);
      if (held.every((value) => value >= top2)) return { kind: "top", seconds: held, last: held, top: top2 };
      return { kind: "more", seconds: held.map((value) => value >= top2 ? value : Math.min(top2, value + HOLD_STEP)), last: held, top: top2 };
    }
    if (measure !== "reps" && measure !== "weight_reps") return null;
    const rows = sets.flatMap((set) => set.reps != null && set.reps > 0 ? [{ reps: set.reps, rir: set.rir }] : []);
    if (!rows.length) return null;
    if (target?.repMin != null && target.repMin === target.repMax) return null;
    const range2 = target?.repMin != null && target.repMax != null ? { repMin: target.repMin, repMax: target.repMax } : planned?.repMin != null && planned.repMax != null && planned.repMin < planned.repMax ? { repMin: planned.repMin, repMax: planned.repMax } : rangeFor([...rows].map((row) => row.reps).sort((a, b) => a - b)[Math.floor((rows.length - 1) / 2)], bodyRange(mechanic));
    const top = range2.repMax;
    const did = rows.map((row) => row.reps);
    if (target?.lighter) return { kind: "lighter", reps: did.map((value) => Math.max(1, value - 3)), last: did, top };
    if (did.every((value) => value >= top)) return { kind: "top", reps: did, last: did, top };
    const reps = rows.map((row) => row.reps >= top || row.rir === 0 ? row.reps : row.reps + 1);
    return { kind: reps.some((value, index) => value > did[index]) ? "more" : "hold", reps, last: did, top };
  }
  function workSeconds(item) {
    if (item.seconds != null) return item.seconds;
    const metres = item.metres;
    if (metres != null) return metres >= 300 ? Math.floor(metres * 3 / 10) : 45 + Math.floor(metres / 2);
    return 40;
  }
  function estimateMinutes(exercises, planMinutes) {
    let seconds = planMinutes <= 20 ? 120 : 300;
    for (let index = 0; index < exercises.length; index++) {
      const item = exercises[index];
      if ((item.format === "emom" || item.format === "amrap") && item.minutes != null) {
        seconds += item.minutes * 60 + 60;
        while (exercises[index + 1]?.superset) index++;
        continue;
      }
      seconds += item.sets * (workSeconds(item) + item.restSeconds) + 60;
    }
    return Math.max(5, Math.round(seconds / 300) * 5);
  }
  function listed$2(items) {
    return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  }
  const ownIds = (plan) => /* @__PURE__ */ new Set([...plan.workouts.map((item) => item.id), ...plan.turns?.order ?? []]);
  function mergeOrder(has, before) {
    const order = [...has];
    const count = before.length;
    const shared = before.findIndex((id) => order.includes(id));
    for (let step = 1; shared >= 0 && step < count; step++) {
      const at = (shared - step + count) % count;
      if (!order.includes(before[at])) order.splice(order.indexOf(before[(at + 1) % count]), 0, before[at]);
    }
    return order;
  }
  function after(order, turn) {
    const at = turn === null ? 0 : order.indexOf(turn) + 1;
    return [...order.slice(at), ...order.slice(0, at)];
  }
  function takeTurns(turns, taken) {
    const { order } = turns;
    const from = (turns.lastPosition ?? -1) + 1;
    const places = new Map(taken.filter((item) => item.position >= from && order.includes(item.workoutId)).map((item) => [item.position, item]));
    if (!places.size) return turns;
    const instead = { ...turns.instead };
    let { last, lastPosition } = turns;
    for (const item of [...places.values()].sort((a, b) => a.position - b.position)) {
      const takes = item.turnId && order.includes(item.turnId) ? item.turnId : item.workoutId;
      const lap = after(order, last);
      const passed = lap.slice(0, lap.indexOf(takes));
      const late = passed.some((turn) => (instead[turn] ?? turn) === item.workoutId);
      for (const turn of passed) delete instead[turn];
      const offered = instead[takes] ?? takes;
      delete instead[takes];
      if (item.workoutId !== offered && !late) {
        const due = Object.keys(instead).find((turn) => instead[turn] === item.workoutId) ?? item.workoutId;
        delete instead[due];
        if (due !== offered) instead[due] = offered;
      }
      last = takes;
      lastPosition = item.position;
    }
    return { order, lastPosition, last, instead };
  }
  function comingTurns(turns, has) {
    const lap = after(turns.order, turns.last);
    const first = lap.map((turnId) => ({ turnId, workoutId: turns.instead[turnId] ?? turnId })).filter((item) => has.has(item.workoutId));
    const round = lap.filter((id) => has.has(id)).map((id) => ({ turnId: id, workoutId: id }));
    const from = (turns.lastPosition ?? -1) + 1;
    return (position) => {
      const at = Math.max(0, position - from);
      return at < first.length ? first[at] : round[(at - first.length) % round.length];
    };
  }
  function frac(value) {
    const whole = Math.floor(value);
    if (value - whole === 0.5) return `${whole || ""}½`;
    return String(value);
  }
  const wholeOrHalf = (minutes) => Number.isInteger(minutes * 2);
  const repeatLength = (minutes) => wholeOrHalf(minutes) ? `${frac(minutes)} min` : `${Math.round(minutes * 60)} s`;
  function isBike(name, life2) {
    return !!life2?.bike || /bike/i.test(name);
  }
  function isRunName(name) {
    const words = name.toLowerCase().split(/[\s\-/,·]+/).filter(Boolean);
    return words.some((word) => NUMBERS.life.runWords.includes(word)) && !words.includes("bike");
  }
  const mainMinutes = (target) => target.minutes - (target.warmUp ?? 0);
  function timeWords(minutes) {
    if (minutes < 90) return `${minutes} min`;
    return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
  }
  function partsWords(parts, reps, bike) {
    const [on, off] = bike ? ["hard", "easy"] : ["run", "walk"];
    const inMinutes = parts.every((part) => wholeOrHalf(part.run) && wholeOrHalf(part.walk ?? 0));
    const length = inMinutes ? frac : repeatLength;
    const list = parts.flatMap((part) => [`${on} ${length(part.run)}`, ...part.walk ? [`${off} ${length(part.walk)}`] : []]).join(" · ");
    const words = inMinutes ? `${list} min` : list;
    return reps > 1 ? `${reps} × (${words})` : words;
  }
  function runWords(target, bike = false) {
    if (target.words) return target.words;
    if (target.parts?.length) return partsWords(target.parts, target.reps ?? 1, bike);
    if (target.reps && target.on != null && target.off != null) {
      return bike ? `${target.reps} × (${repeatLength(target.on)} hard, ${repeatLength(target.off)} easy)` : `${target.reps} × (${repeatLength(target.on)} run, ${repeatLength(target.off)} walk)`;
    }
    if (target.km && !bike) return `${target.km} km${target.race ? " race" : ""}`;
    return `${mainMinutes(target)} min ${bike ? "steady" : "run"}`;
  }
  function targetOf$1(workout, weeks) {
    const all = workout.weeks;
    if (!all?.length || !weeks) return null;
    return all[Math.min(Math.max(weeks.week, 1), all.length) - 1];
  }
  function targetLine(target, name, bike = false) {
    if (target.added) return `~${target.minutes} min · easy pace, you can talk · added this week`;
    if (target.words) return `${target.words} · ~${timeWords(target.minutes)}`;
    if (target.km && !bike) return `${runWords(target)} · about ${timeWords(target.minutes)} at your pace`;
    if (target.reps || target.warmUp || target.parts?.length) return `${runWords(target, bike)} · ~${target.minutes} min`;
    return `~${target.minutes} min${/^easy\b/i.test(name) ? " · easy pace, you can talk" : ""}`;
  }
  function withPending(weeks, done) {
    if (done <= 0) return weeks;
    let { week, done: count, again, finished } = weeks;
    const per = Math.max(1, weeks.per);
    for (let index = 0; index < done; index++) {
      count++;
      if (count < per) continue;
      count = 0;
      if (week < weeks.of) {
        week++;
        again = false;
      } else {
        again = true;
        finished ??= "";
      }
    }
    return { ...weeks, week, done: count, again, finished: finished || weeks.finished, hard: null };
  }
  function weeksNow(plan, pending) {
    if (!plan.weeks) return null;
    const ids = ownIds(plan);
    const counted = new Set(plan.weeks.counted);
    return withPending(plan.weeks, pending.filter((draft) => draft.plan && ids.has(draft.plan.workoutId) && !draft.skipped && !counted.has(draft.id)).length);
  }
  function endsWithRace(workouts) {
    for (const [at, item] of workouts.entries()) {
      const weeks = item.weeks ?? [];
      const index = weeks.findIndex((target) => target.race);
      if (index >= 0) return { week: index + 1, km: weeks[index].km ?? null, workout: at };
    }
    return null;
  }
  function returnLine(back, next, blockWeeks) {
    const away = awayText(back.days);
    return `${away[0].toUpperCase()}${away.slice(1)} since your last workout · you were at week ${next.week} of ${blockWeeks}`;
  }
  const EQUIPMENT = [
    { id: "gym", label: "Full gym" },
    { id: "home", label: "Home gym" },
    { id: "dumbbells", label: "Dumbbells" },
    { id: "kettlebells", label: "Kettlebells" },
    { id: "bodyweight", label: "Body weight" }
  ];
  const JOINTS = [
    { id: "shoulders", label: "Shoulders" },
    { id: "elbows", label: "Elbows" },
    { id: "wrists", label: "Wrists" },
    { id: "lower-back", label: "Lower back" },
    { id: "hips", label: "Hips" },
    { id: "knees", label: "Knees" },
    { id: "ankles", label: "Ankles" }
  ];
  const SPLITS = [
    { id: "full_body", label: "Full body" },
    { id: "upper_lower", label: "Upper / Lower" },
    { id: "push_pull_legs", label: "Push / Pull / Legs" },
    { id: "ppl_upper_lower", label: "Push / Pull / Legs + Upper / Lower" },
    { id: "custom", label: "Your own" },
    { id: "hyrox", label: "Hyrox" }
  ];
  const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  function splitLabel(split) {
    return SPLITS.find((item) => item.id === split)?.label ?? split;
  }
  function planName(plan) {
    return plan.name?.trim() || (scratchKind(plan.kind) ? KIND_NAMES[plan.kind] : splitLabel(plan.split));
  }
  const oneCircuit = ({ exercises }) => !!exercises[0]?.format && exercises.every((item, index) => index === 0 || !!item.superset);
  function weekRir(week, blockWeeks, easing, lighterWeek = true) {
    if (lighterWeek && week >= blockWeeks) return 4;
    if (easing && week <= 2) return week === 1 ? 4 : 3;
    const working2 = Math.max(1, lighterWeek ? blockWeeks - 1 : blockWeeks);
    return 3 - Math.floor((week - 1) * 2 / Math.max(1, working2 - 1));
  }
  function blockAt(position, plan) {
    const blockWeeks = Math.max(1, plan.blockWeeks);
    const past = plan.pastDays ?? [];
    const daysAfter = (changes) => Math.max(1, past[changes]?.days ?? plan.weekdays.length);
    const marks = [
      ...past.map((change, at) => ({ place: change.until, days: daysAfter(at + 1) })),
      ...(plan.lighterPlaces ?? []).map((place) => ({ place, days: null }))
    ].sort((a, b) => a.place - b.place);
    let days = daysAfter(0);
    let start = 0;
    let end = days;
    let weeks = 0;
    let blocks = plan.blocksBefore ?? 0;
    let early = false;
    const moveTo = (place) => {
      if (place < end) return;
      if (early) {
        blocks += Math.floor(weeks / blockWeeks) + 1;
        weeks = 0;
        early = false;
      } else {
        weeks += 1;
      }
      const whole = Math.floor((place - end) / days);
      weeks += whole;
      start = end + whole * days;
      end = start + days;
    };
    for (const mark of marks) {
      if (mark.place > position) break;
      moveTo(mark.place);
      if (mark.days !== null) {
        days = mark.days;
        end = Math.max(start + days, mark.place + 1);
      } else if (!early) {
        start = mark.place;
        end = start + days;
        early = true;
      }
    }
    moveTo(position);
    return { block: blocks + Math.floor(weeks / blockWeeks) + 1, week: weeks % blockWeeks + 1, early };
  }
  const easesIn = (plan, block) => !!plan.easeIn && block === (plan.blocksBefore ?? 0) + 1;
  function turnsOf(plan, waiting = []) {
    const ids = plan.workouts.map((item) => item.id);
    const order = mergeOrder(ids, plan.turns?.order ?? ids);
    const { last, instead } = plan.turns ?? { last: plan.lastPosition === null ? null : ids[plan.lastPosition % ids.length], instead: {} };
    const now = last !== null && order.includes(last) ? { order, lastPosition: plan.lastPosition, last, instead } : { order, lastPosition: null, last: null, instead: {} };
    return takeTurns(now, waiting);
  }
  function workoutsFrom(workouts, turns = { order: workouts.map((item) => item.id), lastPosition: null, last: null, instead: {} }, swaps = {}) {
    const byId = new Map(workouts.map((item) => [item.id, item]));
    const coming = comingTurns(turns, new Set(byId.keys()));
    return (position) => {
      const { workoutId, turnId } = coming(position);
      const partner = swaps[position];
      const swapped = partner !== void 0 && partner > (turns.lastPosition ?? -1);
      return { workout: byId.get(swapped ? coming(partner).workoutId : workoutId), turnId };
    };
  }
  function upNext(plan, waiting = [], place) {
    if (!plan.workouts.length) return null;
    const turns = turnsOf(plan, waiting);
    const position = place ?? (turns.lastPosition ?? -1) + 1;
    const { block, week, early } = blockAt(position, plan);
    return {
      ...workoutsFrom(plan.workouts, turns)(position),
      position,
      turns,
      block,
      week,
      early,
      ...effortAt(plan, position),
      after: effortAt(plan, position + plan.workouts.length),
      ...plan.stepWeeks ? { stepWeeks: [...plan.stepWeeks] } : {}
    };
  }
  function effortAt(plan, position) {
    const blockWeeks = Math.max(1, plan.blockWeeks);
    const lighterWeek = plan.lighterWeek ?? true;
    const { block, week, early } = blockAt(position, plan);
    const lighter = early || lighterWeek && week === blockWeeks;
    const easing = easesIn(plan, block);
    return {
      rir: lighter ? 4 : weekRir(week, blockWeeks, easing, lighterWeek),
      usualRir: weekRir(lighterWeek && week === blockWeeks ? Math.max(1, week - 1) : week, blockWeeks, easing, lighterWeek),
      lighter,
      easing: !lighter && easing && week <= 2 && week < blockWeeks
    };
  }
  function weekSets(exercise, lighter, week = 1, stepWeeks = [], numbers = NUMBERS) {
    if (lighter) return Math.max(1, Math.ceil(exercise.sets / 2));
    const grow = exercise.grow ?? 0;
    if (grow <= 0) return exercise.sets;
    const steps = stepWeeks.filter((step) => week >= step).length;
    return Math.min(Math.max(exercise.sets, numbers.priorities.peakMax), exercise.sets + grow * steps);
  }
  const EMOM_MINUTES = 10;
  function workoutSets(exercises, { lighter, week, stepWeeks = [] }) {
    let lead;
    return exercises.map((item) => {
      if (!item.superset) lead = item;
      return lead?.format === "emom" ? Math.max(1, lead.minutes ?? EMOM_MINUTES) : weekSets(item, lighter, week, stepWeeks);
    });
  }
  function conditioning(workout) {
    return workout.exercises.length > 0 && (workout.exercises.some((item) => item.format === "for_time") || workout.exercises.every((item) => item.metres != null));
  }
  function clockLabel(exercise) {
    if (exercise.format === "emom") return `EMOM ${exercise.minutes ?? EMOM_MINUTES} min`;
    if (exercise.format === "amrap") return `AMRAP ${exercise.minutes ?? 12} min`;
    return exercise.format === "for_time" ? "For time" : "";
  }
  function finisherOf(workout) {
    const at = workout.exercises.findIndex((item) => item.format === "emom" || item.format === "amrap");
    return at > 0 ? { at, label: clockLabel(workout.exercises[at]) } : null;
  }
  const madeLighter = (next) => !!next.lighter || !!next.life?.lighter || next.race?.role === "back";
  function targetOf(exercise, next) {
    const eased = !!next.life?.eased?.includes(exercise.exerciseId) || !!next.life?.legs?.includes(exercise.exerciseId);
    return {
      repMin: exercise.repMin,
      repMax: exercise.repMax,
      seconds: exercise.seconds,
      metres: exercise.metres ?? null,
      // Back in after a Sore or hurt, the exercises it swapped are lighter, as Not 100% is.
      rir: next.rir + (eased ? NUMBERS.life.lighterRir : 0),
      restSeconds: exercise.restSeconds,
      easing: next.easing ?? false,
      ...madeLighter(next) || eased ? { lighter: true, usualRir: next.usualRir, ...next.after ? { after: next.after } : {} } : {},
      ...exercise.superset || exercise.format ? { circuit: true } : {}
    };
  }
  function dayExercises(next) {
    const { warmUp, coolDown, exercises } = next.workout;
    const mobility = (list, part) => (list ?? []).map((exercise) => ({ exercise, sets: exercise.sets, target: targetOf(exercise, next), part, joined: false }));
    const sets = workoutSets(exercises, next);
    const main = exercises.map((exercise, index) => ({
      exercise,
      sets: sets[index],
      target: targetOf(exercise, next),
      joined: index > 0 && !!exercise.superset
    }));
    return [...mobility(warmUp, "warmup"), ...main, ...mobility(coolDown, "cooldown")];
  }
  function weekdayOf(date) {
    return (parse(date).getDay() + 6) % 7;
  }
  function projectDays(plan, next, today, doneToday, count, skip = () => false, week = { moves: [], swaps: {} }, keepOut = false) {
    if (!plan.workouts.length || !plan.weekdays.length) return [];
    const days = [];
    const taken = [];
    let date = doneToday ? addDays(today, 1) : today;
    const movedTo = (day) => week.moves.find((move) => move.to === day) ?? null;
    const trains = (day) => !!movedTo(day) || plan.weekdays.includes(weekdayOf(day)) && !week.moves.some((move) => move.from === day);
    const at = workoutsFrom(plan.workouts, next.turns, week.swaps);
    let position = next.head ?? next.position;
    for (let guard = 0; taken.length < count && guard < 7 * (count + 1) + 400; guard++, date = addDays(date, 1)) {
      if (!trains(date)) continue;
      const { workout, turnId } = at(position);
      const skipped = skip(date, taken, workout);
      if (skipped === true) continue;
      const from = movedTo(date)?.from;
      const day = { date, workout, position, ...turnId === workout.id ? {} : { turnId }, ...from ? { from } : {} };
      position++;
      if (skipped === "out" || skipped === "race") {
        if (keepOut) days.push({ ...day, out: skipped === "out" ? "legs" : "race" });
        continue;
      }
      days.push(day);
      taken.push(day);
    }
    return days;
  }
  const PLAN_KIND_ORDER = ["gym", "hybrid", "cardio", "mobility"];
  const KIND_NAMES = { gym: "Gym", hybrid: "Hybrid", cardio: "Cardio", mobility: "Mobility" };
  function planKindOf(split, asked) {
    if (split === "hyrox") return "hybrid";
    return split === "custom" && (asked === "gym" || asked === "hybrid") ? asked : "gym";
  }
  function kindOfPlan(plan) {
    return PLAN_KIND_ORDER.includes(plan.kind ?? "") ? plan.kind : planKindOf(plan.split);
  }
  function scratchKind(kind) {
    return kind === "cardio" || kind === "mobility";
  }
  function hasBlocks(plan) {
    return !scratchKind(plan.kind);
  }
  function planWeek(startDate, today) {
    return Math.floor(Math.max(0, diffDays(today, weekStart$1(startDate))) / 7) + 1;
  }
  function doneThisWeek(ids, done, today) {
    const monday = addDays(today, -weekdayOf(today));
    return done.filter((row) => row.planWorkoutId != null && ids.has(row.planWorkoutId) && row.status !== "skipped" && row.date >= monday && row.date <= today).length;
  }
  function emptyScratch(kind, workout) {
    return scratchKind(kind) && !workout.exercises.length;
  }
  function offsOf(across, workoutId) {
    const offs = /* @__PURE__ */ new Map();
    for (const item of across?.off ?? []) if (item.workout === workoutId) offs.set(item.exerciseId, (offs.get(item.exerciseId) ?? 0) + item.sets);
    return offs;
  }
  function trim(exercises, offs, setsOf) {
    const kept = [];
    const dropped = [];
    let sets = 0;
    let lostHead = false;
    for (const item of exercises) {
      const cut = offs.get(item.exerciseId) ?? 0;
      if (cut && item.sets - cut <= 0) {
        sets += item.sets;
        dropped.push(item.exerciseId);
        lostHead = !item.superset || lostHead;
        continue;
      }
      const joined = item.superset && lostHead ? { ...item, superset: false } : item;
      lostHead = false;
      sets += cut;
      kept.push(cut ? { ...joined, sets: Math.max(1, setsOf(item) - cut), grow: 0 } : joined);
    }
    return { exercises: kept, sets, dropped };
  }
  function acrossNext(next, across, planMinutes, withName, numbers = NUMBERS) {
    if (!next || !across || next.lighter) return next;
    const offs = offsOf(across, next.workout.id);
    if (!offs.size) return next;
    const steps = next.stepWeeks ?? [];
    const { exercises, sets, dropped } = trim(next.workout.exercises, offs, (item) => weekSets(item, false, next.week, steps, numbers));
    if (!sets || !exercises.length) return next;
    return {
      ...next,
      workout: { ...next.workout, exercises, minutes: estimateMinutes(exercises, planMinutes) },
      across: { sets, dropped, with: withName }
    };
  }
  function fewerLine(next) {
    const across = next.across;
    return across?.sets ? `${across.sets} ${across.sets === 1 ? "set" : "sets"} fewer with ${across.with}` : "";
  }
  function asShown(plan) {
    return { ...plan, workouts: plan.workouts.map(shownWorkout) };
  }
  function shownWorkout(workout) {
    if (!workout.exercises.some((item) => item.lean)) return workout;
    return { ...workout, exercises: workout.exercises.map((item) => item.lean ? { ...item, sets: Math.max(1, item.sets + item.lean) } : item) };
  }
  const RACE_TYPES = [
    { id: "5k", label: "5K" },
    { id: "10k", label: "10K" },
    { id: "half", label: "Half" },
    { id: "marathon", label: "Marathon" },
    { id: "hyrox", label: "Hyrox" },
    { id: "other", label: "Other" }
  ];
  const raceType = (mode) => RACE_TYPES.find((item) => item.id === mode)?.id ?? "other";
  const raceLabel = (mode) => RACE_TYPES.find((item) => item.id === raceType(mode)).label;
  const raceTitle = (event) => event.name?.trim() || raceLabel(event.mode);
  const raceDays = (mode, numbers = NUMBERS) => numbers.race.types[raceType(mode)] ?? numbers.race.types.other;
  const DAY_FORMAT = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });
  const raceDate = (date) => DAY_FORMAT.format(/* @__PURE__ */ new Date(`${date}T12:00:00`));
  const dayShort = (date) => WEEKDAYS[weekdayOf(date)].slice(0, 3);
  const listed$1 = (items) => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
  function ownWindow(event, numbers) {
    const days = raceDays(event.mode, numbers);
    const day = event.from;
    const skipped = event.answer === "skipped";
    const legsFrom = addDays(day, -days.legs);
    return {
      id: event.id,
      day,
      type: raceType(event.mode),
      title: raceTitle(event),
      km: days.km,
      nested: false,
      skipped,
      raced: event.answer === "raced",
      seconds: event.seconds ?? null,
      taperFrom: addDays(day, -days.taper),
      weekFrom: addDays(day, -(numbers.race.weekDays - 1)),
      legsFrom,
      easyTo: skipped ? day : addDays(day, days.easy),
      before: addDays(day, -1),
      after: skipped ? null : addDays(day, 1),
      noLegsFrom: legsFrom
    };
  }
  const nests = (other, window) => other.day < window.day && window.day <= other.easyTo || window.day < other.day && other.taperFrom <= window.day && window.easyTo < other.day;
  function raceWindows(events, numbers = NUMBERS) {
    const own = events.filter((event) => event.kind === "race").sort((a, b) => a.from < b.from ? -1 : a.from > b.from ? 1 : 0).map((event) => ownWindow(event, numbers));
    return own.map((window) => own.some((other) => other.id !== window.id && nests(other, window)) ? { ...window, nested: true, taperFrom: null, weekFrom: null, legsFrom: null, noLegsFrom: window.before } : window);
  }
  const lifting = (kind) => kind === "gym" || kind === "hybrid";
  function runsFor(kind, workout) {
    return kind === "cardio" || kind === "hybrid" && (conditioning(workout) || isRunName(workout.name));
  }
  function raceWaits(windows, day, kind) {
    return windows.some((race2) => day === race2.day || kind !== "mobility" && day === race2.after || lifting(kind) && day === race2.before);
  }
  const legsOut = (windows, day) => windows.find((race2) => race2.noLegsFrom <= day && day <= race2.easyTo) ?? null;
  function raceSkip(windows, kind, loadOf2, today) {
    return (date, workout) => {
      const race2 = windows.find((item) => item.day === date);
      if (race2 && kind === "cardio" && race2.km != null && !race2.raced && !race2.skipped && date >= today) return "race";
      if (raceWaits(windows, date, kind)) return "wait";
      if (lifting(kind) && !runsFor(kind, workout) && loadOf2(workout.id) === "legs" && legsOut(windows, date)) return "out";
      return false;
    };
  }
  function passedOut(plan, position, from, today, windows, loadOf2, waits2 = () => false, turns) {
    if (!windows.length || !lifting(plan.kind) || !plan.workouts.length) return position;
    const first = windows.reduce((min, race2) => race2.noLegsFrom < min ? race2.noLegsFrom : min, today);
    const comes = workoutsFrom(plan.workouts, turns);
    let at = position;
    let day = from > first ? from : first;
    for (let guard = 0; day < today && guard < 400; guard++, day = addDays(day, 1)) {
      if (!plan.weekdays.includes(weekdayOf(day)) || waits2(day) || raceWaits(windows, day, plan.kind)) continue;
      const { workout } = comes(at);
      if (!runsFor(plan.kind, workout) && loadOf2(workout.id) === "legs" && legsOut(windows, day)) at++;
    }
    return at;
  }
  const weekTarget = (workout, week) => week != null && workout.weeks?.length ? workout.weeks[Math.min(Math.max(week, 1), workout.weeks.length) - 1] : null;
  function ownTaper(workouts, week, dayBefore = false) {
    if (!workouts || week == null) return false;
    const race2 = endsWithRace(workouts);
    if (!race2) return false;
    if (dayBefore) return week === race2.week;
    const any = workouts.find((item) => item.weeks?.length);
    return !!(any && weekTarget(any, week)?.easier);
  }
  function comingWeek(weeks, k) {
    if (!weeks) return null;
    return Math.min(weeks.of, weeks.week + Math.floor((weeks.done + k) / Math.max(1, weeks.per)));
  }
  function taperShare(daysToRace, taper, numbers = NUMBERS) {
    const { taperFrom, taperTo } = numbers.race;
    return taper <= 2 ? taperTo : taperTo + (taperFrom - taperTo) * Math.min(1, Math.max(0, daysToRace - 2) / (taper - 2));
  }
  function raceMinutes(minutes, numbers = NUMBERS) {
    const step = numbers.race.roundMinutes;
    return Math.max(numbers.race.minMinutes, Math.round(minutes / step) * step);
  }
  const repeats = (exercise) => exercise.sets > 1 && (exercise.seconds != null || exercise.metres != null);
  const roundTo = (value, step) => Math.max(step, Math.round(value / step) * step);
  function sizeOf(workout, week) {
    const target = weekTarget(workout, week);
    if (target) return { reps: target.reps ?? null, on: target.on ?? null, km: target.km ?? null, minutes: target.minutes };
    const interval = workout.exercises.find(repeats);
    const minutes = workout.sessionMinutes ?? workout.minutes;
    if (interval) return { reps: interval.sets, on: interval.seconds != null ? interval.seconds / 60 : null, km: null, minutes };
    return { reps: null, on: null, km: null, minutes };
  }
  function taperTarget(target, share, numbers) {
    if (target.reps && target.on != null && target.off != null) {
      const reps = Math.max(2, Math.round(target.reps * share));
      return { ...target, reps, minutes: Math.round((target.warmUp ?? 0) + reps * (target.on + target.off)) };
    }
    const minutes = Math.max(raceMinutes(target.minutes * share, numbers), (target.warmUp ?? 0) + numbers.race.roundMinutes);
    if (target.km) return { ...target, km: Math.max(1, Math.round(target.km * share * 2) / 2), minutes };
    return { ...target, minutes };
  }
  function taperRun(workout, share, numbers) {
    return {
      ...workout,
      minutes: raceMinutes(workout.minutes * share, numbers),
      ...workout.sessionMinutes != null ? { sessionMinutes: raceMinutes(workout.sessionMinutes * share, numbers) } : {},
      ...workout.weeks ? { weeks: workout.weeks.map((target) => taperTarget(target, share, numbers)) } : {},
      exercises: workout.exercises.map((item) => {
        if (repeats(item)) return { ...item, sets: Math.max(2, Math.round(item.sets * share)) };
        if (item.seconds != null) return { ...item, seconds: roundTo(item.seconds * share, 60) };
        if (item.metres != null) return { ...item, metres: roundTo(item.metres * share, 100) };
        return item;
      })
    };
  }
  function easyRun(workout, was, minutes) {
    const ratio = was > 0 ? minutes / was : 1;
    return {
      ...workout,
      minutes,
      ...workout.sessionMinutes != null ? { sessionMinutes: minutes } : {},
      ...workout.weeks ? { weeks: workout.weeks.map((target) => ({ minutes, ...target.easier ? { easier: true } : {} })) } : {},
      exercises: workout.exercises.map((item) => {
        if (repeats(item)) return { ...item, sets: Math.max(1, Math.round(item.sets * ratio)) };
        if (item.seconds != null) return { ...item, seconds: roundTo(item.seconds * ratio, 60) };
        if (item.metres != null) return { ...item, metres: roundTo(item.metres * ratio, 100) };
        return item;
      })
    };
  }
  function taperLine(was, now) {
    if (was.reps && now.reps) {
      const each = now.on != null ? `${now.reps} × ${repeatLength(now.on)}` : `${now.reps} repeats`;
      return `${each}, was ${was.reps} · taper, same pace`;
    }
    if (was.km && now.km) return `${now.km} km, was ${was.km} · taper`;
    return `${now.minutes} min, was ${was.minutes} · taper`;
  }
  function raceLighter(plan, position, date, windows, numbers = NUMBERS) {
    if (!(plan.lighterWeek ?? true) || plan.blockWeeks < 2) return false;
    if (!windows.some((race2) => !race2.nested && !race2.skipped && race2.weekFrom != null && race2.weekFrom <= date && date < race2.day)) return false;
    const at = blockAt(position, plan);
    return !at.early && at.week >= plan.blockWeeks - numbers.race.earlyWithin && at.week <= plan.blockWeeks - 1;
  }
  function raceNext(next, plan, on, windows, load, lastLegs, week = null, numbers = NUMBERS) {
    if (!on || !windows.length) return next;
    const workout = next.workout;
    if (runsFor(plan.kind, workout)) {
      const was = sizeOf(workout, week);
      const before = windows.find((race2) => race2.before === on);
      if (before && ownTaper(plan.workouts, week, true)) return next;
      if (before) {
        const minutes = numbers.race.dayBeforeMinutes;
        return { ...next, workout: easyRun(workout, was.minutes, minutes), race: { role: "before", title: before.title, line: `${minutes} min easy · the day before`, minutes: { now: minutes, was: was.minutes } } };
      }
      const taper = windows.find((race2) => race2.taperFrom != null && race2.taperFrom <= on && on < race2.before);
      if (taper && ownTaper(plan.workouts, week)) return next;
      if (taper) {
        const share = taperShare(diffDays(taper.day, on), raceDays(taper.type, numbers).taper, numbers);
        const shaped = taperRun(workout, share, numbers);
        const now = sizeOf(shaped, week);
        return { ...next, workout: shaped, race: { role: "taper", title: taper.title, line: taperLine(was, now), minutes: { now: now.minutes, was: was.minutes } } };
      }
      const easy = windows.find((race2) => race2.after != null && race2.after < on && on <= race2.easyTo);
      if (easy) {
        const minutes = raceMinutes(was.minutes * numbers.race.easyShare, numbers);
        return { ...next, workout: easyRun(workout, was.minutes, minutes), race: { role: "easy", title: easy.title, line: `${minutes} min, was ${was.minutes} · easy after the race`, minutes: { now: minutes, was: was.minutes } } };
      }
      return next;
    }
    if (!lifting(plan.kind)) return next;
    const raceWeek = windows.find((race2) => !race2.nested && !race2.skipped && race2.weekFrom != null && race2.weekFrom <= on && on < race2.day);
    if (raceWeek) {
      const race2 = { role: "week", title: raceWeek.title };
      if (next.lighter) return { ...next, race: race2 };
      const lighterRir = weekRir(plan.blockWeeks, plan.blockWeeks, false);
      if (raceLighter(plan, next.position, on, windows, numbers)) {
        const taken = { ...plan, lighterPlaces: [...plan.lighterPlaces ?? [], next.position] };
        return { ...next, early: true, lighter: true, rir: lighterRir, easing: false, after: effortAt(taken, (next.ownPosition ?? next.position) + plan.workouts.length), race: race2 };
      }
      return { ...next, lighter: true, rir: lighterRir, easing: false, race: race2 };
    }
    const back = load === "legs" ? windows.find((race2) => !race2.skipped && numbers.race.backLighter.includes(race2.type) && race2.easyTo < on && diffDays(on, race2.easyTo) <= numbers.race.backDays && (lastLegs == null || lastLegs <= race2.day)) : null;
    if (!back || next.lighter) return next;
    const steps = next.stepWeeks ?? [];
    const exercises = workout.exercises.map((item) => ({ ...item, sets: Math.max(1, Math.round(weekSets(item, false, next.week, steps, numbers) * numbers.life.lighterSets)), grow: 0 }));
    return {
      ...next,
      workout: { ...workout, exercises, minutes: exercises.length ? estimateMinutes(exercises, plan.minutes) : workout.minutes },
      rir: next.rir + numbers.life.lighterRir,
      race: { role: "back", title: back.title }
    };
  }
  function raceNote(kind, coming, windows, today, keeps = () => false, numbers = NUMBERS) {
    const near = windows.filter((race2) => race2.easyTo >= today && (race2.taperFrom ?? race2.before) <= addDays(today, 7));
    if (!near.length) return "";
    const parts = [];
    if (kind !== "mobility" && near.some((race2) => race2.day === today && !race2.skipped)) parts.push("Tomorrow every plan rests.");
    if (lifting(kind)) {
      const outs = coming.filter((day) => day.out === "legs");
      const held = near.find((race2) => race2.noLegsFrom <= today && today <= race2.easyTo);
      if (outs.length) parts.push(`${listed$1(outs.map((day) => `${day.workout.name} on ${dayShort(day.date)}`))} ${outs.length > 1 ? "are" : "is"} left out; upper days carry on.`);
      else if (held) parts.push(`No heavy legs until ${raceDate(held.easyTo)}.`);
    }
    if (kind === "cardio" || kind === "hybrid") {
      const first = coming.find((day) => !day.out);
      for (const race2 of near) {
        const before = coming.find((day) => day.date === race2.before && !day.out && runsFor(kind, day.workout));
        if (before && before.date > today && before !== first && !keeps(before)) parts.push(`${dayShort(before.date)}: ${numbers.race.dayBeforeMinutes} minutes easy, the day before.`);
        const instead = coming.find((day) => day.date === race2.day && day.out === "race");
        if (instead) parts.push(`${race2.day === today ? "Today" : dayShort(race2.day)}: the race, as ${WEEKDAYS[weekdayOf(race2.day)]}'s ${instead.workout.name.toLowerCase()}.`);
        if (race2.day < today && today <= race2.easyTo && race2.after) parts.push(`Back to plan from ${raceDate(addDays(race2.easyTo, 1))}.`);
      }
    }
    return parts.join(" ");
  }
  const listed = (items) => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
  function jointWords(joints) {
    return listed(JOINTS.filter((item) => joints.includes(item.id)).map((item) => item.label.toLowerCase()));
  }
  function kitWords(equipment) {
    return listed(EQUIPMENT.filter((item) => equipment.includes(item.id)).map((item) => item.label.toLowerCase()));
  }
  NUMBERS.life.bikeFor;
  const isLive = (event, today) => event.from <= today && today <= event.to;
  const waits = (event) => event.kind === "away" && event.mode === "none" || event.kind === "sick" && event.mode === "rest";
  function waitsOn(events, day) {
    return events.find((event) => waits(event) && isLive(event, day)) ?? null;
  }
  function backOn(events, today) {
    let day = today;
    for (let guard = 0; guard < 800 && waitsOn(events, day); guard++) day = addDays(day, 1);
    return day === today ? null : day;
  }
  function liveOf(events, today, kind, mode) {
    return events.find((event) => event.kind === kind && (mode == null || event.mode === mode) && isLive(event, today)) ?? null;
  }
  function restedBack(events, today, lastDone, numbers = NUMBERS) {
    const rest = events.filter((event) => event.kind === "sick" && event.mode === "rest" && event.to < today).sort((a, b) => a.to < b.to ? 1 : -1)[0];
    if (!rest || diffDays(today, rest.to) > numbers.life.restBackDays) return false;
    return lastDone == null || lastDone < rest.from;
  }
  function lifeToday(events, today, lastDone, numbers = NUMBERS) {
    return {
      lighter: !!liveOf(events, today, "sick", "lighter"),
      rested: restedBack(events, today, lastDone, numbers),
      busyMinutes: liveOf(events, today, "busy", "short")?.minutes ?? null,
      date: today
    };
  }
  function trimmed(exercises, minutes, planMinutes, setsOf = (exercise) => exercise.sets, numbers = NUMBERS) {
    const time = (list2) => estimateMinutes(list2.map((item) => ({ ...item, sets: setsOf(item) })), planMinutes);
    let list = [...exercises];
    while (list.length > numbers.life.mainLifts && time(list) > minutes) list = list.slice(0, -1);
    return list;
  }
  function lifeNext(next, plan, today, numbers = NUMBERS) {
    const on = today.date;
    const span = on ? plan.life?.find((item) => item.from <= on && on <= item.to) ?? null : null;
    const remade = span?.workouts.find((item) => item.id === next.workout.id) ?? null;
    const scratch = scratchKind(plan.kind);
    const already = madeLighter(next);
    const ease = !already && (today.lighter || today.rested);
    const busy = today.busyMinutes != null && !scratch;
    const kit = !!span?.equipment.length && !scratch;
    const fits = [busy ? today.busyMinutes : null, kit ? span.minutes : null].filter((value) => value != null);
    const base = remade && !remade.bike ? remade.exercises : next.workout.exercises;
    const backIn = on && !ease && !already ? (plan.lifeEase ?? []).filter((item) => item.from <= on && on <= item.to).flatMap((item) => item.exercises) : [];
    const eased = [...new Set(backIn)].filter((id) => base.some((item) => item.exerciseId === id));
    if (!ease && !fits.length && !remade && !kit && !eased.length) return next;
    const steps = (next.stepWeeks ?? []).filter((week) => !busy || week !== next.week);
    let exercises = next.lighter ? base : base.map((item) => ({ ...item, sets: weekSets(item, false, next.week, steps, numbers), grow: 0 }));
    const shorter = !!next.race && base === next.workout.exercises;
    const fewer = (item) => shorter && repeats(item) ? item : { ...item, sets: Math.max(1, Math.round(item.sets * numbers.life.lighterSets)) };
    if (ease || already && !next.lighter && base !== next.workout.exercises) exercises = exercises.map(fewer);
    else if (eased.length) exercises = exercises.map((item) => eased.includes(item.exerciseId) ? fewer(item) : item);
    const setsOf = (item) => next.lighter ? weekSets(item, true) : item.sets;
    const minutes = fits.length ? Math.min(...fits) : null;
    const kept = minutes != null ? trimmed(exercises, minutes, plan.minutes, setsOf, numbers) : exercises;
    const dropped = exercises.slice(kept.length).map((item) => item.exerciseId);
    const retime = (minutes != null || ease || eased.length > 0 || remade != null && !remade.bike) && kept.length > 0;
    return {
      ...next,
      workout: { ...next.workout, exercises: kept, minutes: retime ? estimateMinutes(kept.map((item) => ({ ...item, sets: setsOf(item) })), plan.minutes) : next.workout.minutes },
      rir: ease ? next.rir + numbers.life.lighterRir : next.rir,
      life: {
        lighter: ease ? today.lighter ? "sick" : "rested" : null,
        busy,
        dropped,
        kit,
        joints: remade ? span.joints : [],
        bike: !!remade?.bike,
        eased
      }
    };
  }
  function busyDays(events, planId, date) {
    const week = weekStart$1(date);
    const end = addDays(week, 6);
    const busy = events.find((event) => event.kind === "busy" && event.mode === "fewer" && event.from <= end && week <= event.to && event.planDays[planId] != null);
    return busy ? busy.planDays[planId] : null;
  }
  function skipDay(events, planId, today, doneThisWeek2) {
    if (!events.length) return () => false;
    const thisWeek = weekStart$1(today);
    return (date, taken) => {
      if (waitsOn(events, date)) return true;
      const keep = busyDays(events, planId, date);
      if (keep == null) return false;
      const week = weekStart$1(date);
      const already = taken.filter((day) => weekStart$1(day.date) === week).length + (week === thisWeek ? doneThisWeek2 : 0);
      return already >= keep;
    };
  }
  function easeFrom(last, evenOff = false) {
    const back = last?.back;
    if (!last || !back || back.off && !evenOff) return null;
    return { usual: back.sets, share: back.share, days: back.days, first: last.date < back.back };
  }
  function loadNext(last, item, target, evenOff = false) {
    return suggestLoad(last.sets, last.earlier?.sets ?? null, target, item.equipment, easeFrom(last, evenOff), NUMBERS, last.start);
  }
  function moreNext(sets, item, target, planned = null) {
    if (item.category !== "strength" || item.measure === "weight_reps" && loadStep(item.equipment) != null) return null;
    return suggestMore(sets, target, item.measure, item.mechanic, target ? null : planned);
  }
  const inWeek = (change, week) => (change.week ?? week) === week;
  function weekShape(changes, planId, today, numbers = NUMBERS) {
    const week = weekStart(today, numbers);
    const mine = changes.filter((change) => change.planId === planId && inWeek(change, week));
    const moves = mine.flatMap((change) => change.kind === "move" && change.from && change.to ? [{ from: change.from, to: change.to }] : []);
    const swaps = {};
    for (const change of mine) {
      if (change.kind !== "swap" || change.other == null) continue;
      swaps[change.position] = change.other;
      swaps[change.other] = change.position;
    }
    return { moves, swaps };
  }
  function swapNext(next, plan, shape) {
    const partner = shape.swaps[next.position];
    if (partner == null) return next;
    return { ...next, ...workoutsFrom(plan.workouts, next.turns, shape.swaps)(next.position), ownPosition: partner, after: effortAt(plan, partner + plan.workouts.length) };
  }
  function legsNext(next, plan, changes, today, numbers = NUMBERS) {
    const week = weekStart(today, numbers);
    const asked = changes.some((change) => change.planId === plan.id && change.kind === "lighter" && change.position === next.position && inWeek(change, week));
    if (!asked || madeLighter(next)) return next;
    const eased = new Set(next.life?.eased ?? []);
    const legs = (plan.loads?.[next.workout.id]?.legs ?? []).filter((id) => !eased.has(id) && next.workout.exercises.some((item) => item.exerciseId === id));
    if (!legs.length) return next;
    const steps = next.stepWeeks ?? [];
    const exercises = next.workout.exercises.map((item) => {
      const sets = weekSets(item, false, next.week, steps, numbers);
      return { ...item, sets: legs.includes(item.exerciseId) ? Math.max(1, Math.round(sets * numbers.life.lighterSets)) : sets, grow: 0 };
    });
    return {
      ...next,
      workout: { ...next.workout, exercises, minutes: estimateMinutes(exercises, plan.minutes) },
      life: { lighter: null, busy: false, dropped: [], ...next.life, legs }
    };
  }
  const waitingPlaces = (waiting) => waiting.flatMap((item) => item.plan ? [item.plan] : []);
  const loadOf = (current) => (id) => current.loads?.[id]?.load ?? "none";
  const weekOf = (current, facts) => weekShape(facts.week, current.id, facts.today);
  function planRows(current, facts) {
    const ids = ownIds(current);
    return facts.done.flatMap((row) => row.planWorkoutId != null && ids.has(row.planWorkoutId) ? [{ date: row.date, workoutId: row.planWorkoutId, position: row.sequencePosition, done: row.status === "done" }] : []);
  }
  function acrossWith(current, plans) {
    return listed$2((current.across?.with ?? []).flatMap((id) => {
      const other = plans.find((item) => item.id === id);
      return other ? [planName(other)] : [];
    })) || "another plan";
  }
  function planSkip(current, facts) {
    const { today } = facts;
    const lifeSkip = skipDay(facts.events, current.id, today, doneThisWeek(ownIds(current), facts.done, today));
    const raceDay = raceSkip(facts.races, kindOfPlan(current), loadOf(current), today);
    return (date, taken, workout) => {
      if (lifeSkip(date, taken)) return true;
      const said = raceDay(date, workout);
      return said === "wait" ? true : said;
    };
  }
  function racePlace(current, first, waiting, facts) {
    const { today } = facts;
    const rows = planRows(current, facts);
    const last = rows.map((row) => row.date).sort().at(-1) ?? null;
    const from = last ? addDays(last, 1) : current.startDate;
    const near = facts.races.filter((race2) => addDays(race2.easyTo, NUMBERS.race.backDays) >= (from < today ? from : today));
    if (!near.length) return { next: first, on: null };
    const head = passedOut({ ...current, kind: kindOfPlan(current) }, first.position, from, today, near, loadOf(current), (day2) => !!waitsOn(facts.events, day2), first.turns);
    const doneToday = rows.some((row) => row.date === today);
    const day = projectDays(current, { ...first, position: head }, today, doneToday, 1, planSkip(current, facts), weekOf(current, facts))[0] ?? null;
    const position = day?.position ?? head;
    const next = position === first.position ? first : upNext(current, waiting, position) ?? first;
    return { next: { ...next, head }, on: day?.date ?? null };
  }
  function raceShaped(next, current, on, facts) {
    if (!on) return next;
    const legs = loadOf(current);
    const lastLegs = planRows(current, facts).filter((row) => row.done && legs(row.workoutId) === "legs").map((row) => row.date).sort().at(-1) ?? null;
    return raceNext(next, { ...current, kind: kindOfPlan(current) }, on, facts.races, legs(next.workout.id), lastLegs, weeksNow(current, facts.waiting)?.week ?? null);
  }
  function planNext(current, facts, waiting = waitingPlaces(facts.waiting)) {
    const first = upNext(current, waiting);
    if (!first) return null;
    const { next: placed, on } = racePlace(current, first, waiting, facts);
    const next = swapNext(placed, current, weekOf(current, facts));
    const across = acrossNext(next, current.across, current.minutes, acrossWith(current, facts.plans));
    return across ? raceShaped(across, current, on, facts) : null;
  }
  function planDays(facts) {
    const { today } = facts;
    const lastDone = facts.done.filter((row) => row.status === "done").map((row) => row.date).sort().at(-1) ?? null;
    const life2 = lifeToday(facts.events, today, lastDone);
    return facts.plans.flatMap((plan) => {
      const planned = planNext(plan, facts);
      if (!planned) return [];
      const next = legsNext(lifeNext(planned, plan, life2), plan, facts.week, today);
      const doneToday = planRows(plan, facts).some((row) => row.date === today);
      const days = projectDays(plan, next, today, doneToday, plan.weekdays.length, planSkip(plan, facts), weekOf(plan, facts), true);
      return [{ plan, next, days, doneToday }];
    });
  }
  const EFFORTS = [
    { value: 1, label: "Easy" },
    { value: 5, label: "Steady" },
    { value: 10, label: "Hard" }
  ];
  EFFORTS.map((item) => ({ value: String(item.value), label: item.label }));
  const asLog = (value) => value === "session" ? "session" : "sets";
  function planLog(plan) {
    return asLog(plan.log);
  }
  function logOf(plan, workout) {
    return workout.log ? asLog(workout.log) : planLog(plan);
  }
  function sessionMinutes(workout) {
    return workout.sessionMinutes ?? workout.minutes;
  }
  function logsSession(plan, next) {
    return logOf(plan, next.workout) === "session";
  }
  const asSession = (plan, workout) => logsSession(plan, { workout }) || emptyScratch(plan.kind, workout);
  const runOf = (plan, workout, weeks) => asSession(plan, workout) ? targetOf$1(workout, weeks) : null;
  function workoutMinutes(plan, workout, weeks, lighter) {
    if (asSession(plan, workout)) return runOf(plan, workout, weeks)?.minutes ?? sessionMinutes(workout);
    return lighter || !workout.exercises.length ? null : workout.minutes;
  }
  const upNextMinutes = (plan, next, weeks) => next.race?.minutes?.now ?? workoutMinutes(plan, next.workout, weeks, next.lighter);
  const range = (min, max) => (min != null && max != null && min !== max ? `${min}–${max}` : min ?? max)?.toString() ?? null;
  const unless = (planned, today) => planned === today ? null : planned;
  function totalSets(exercises, sets) {
    if (!exercises.length || oneCircuit({ exercises: [...exercises] })) return null;
    return sets.slice(0, finisherOf({ exercises: [...exercises] })?.at).reduce((sum, count) => sum + count, 0);
  }
  function toTry({ exercise, sets, target }, facts) {
    const none = { tryKg: null, tryReps: null, trySeconds: null, tryWhy: null };
    const last = facts.previous?.[exercise.exerciseId];
    const item = facts.items?.[exercise.exerciseId];
    if (!last || !item) return none;
    const eachSet = (values) => values?.length ? Array.from({ length: sets }, (_, index) => perSet(values, index)) : null;
    const load = loadTargetOf(target, item.measure, item.mechanic, last.sets);
    const weight = load && loadNext(last, item, load);
    if (weight) {
      return {
        ...none,
        tryKg: weight.kg,
        tryReps: eachSet(weight.reps),
        tryWhy: weight.back ? `Easing back in after ${awayText(weight.back.days)} without it; the usual weight is ${weight.back.usualKg} kg` : weight.start ? "The first weight of something being tried because this lift was stuck" : null
      };
    }
    const more = moreNext(last.sets, item, target);
    return more ? { ...none, tryReps: eachSet(more.reps), trySeconds: eachSet(more.seconds) } : none;
  }
  function whyOf({ plan, next, days }, facts) {
    const { today, events } = facts;
    const { life: life2, race: race2 } = next;
    const why = [];
    const say = (text, aboutLife = false) => {
      if (text) why.push({ text, life: aboutLife });
    };
    const back = backOn(events, today);
    say(back && `Every plan waits until ${raceDate(back)}`, true);
    const asks = plan.back && plan.back.choice == null && !plan.back.told;
    say(asks && `${returnLine(plan.back, next, plan.blockWeeks)}. Train asks first whether to start the block again, pick up there, make a new plan or end it`);
    const from = days.find((day) => !day.out)?.from;
    say(!back && from && `Moved from ${weekdayShort(from)}, just this week`);
    const swapped = weekShape(facts.week, plan.id, today).swaps[next.position] != null && next.turnId !== next.workout.id;
    say(swapped && `In ${plan.workouts.find((item) => item.id === next.turnId)?.name ?? "another workout"}'s place, just this week`);
    say(next.early && "A lighter week taken early");
    say(fewerLine(next));
    if (life2?.lighter === "sick") {
      const until = liveOf(events, today, "sick", "lighter")?.to;
      say(`Not 100%${until ? ` until ${raceDate(until)}` : ""}: fewer sets, and more reps left in reserve`, true);
    }
    say(life2?.lighter === "rested" && "First workout back after resting: fewer sets, and more reps left in reserve", true);
    say(!!life2?.eased?.length && "Back in after being sore or hurt: some exercises are lighter for now", true);
    const span = plan.life?.find((item) => item.from <= today && today <= item.to);
    say(life2?.kit && `Away: made for ${kitWords(span?.equipment ?? []) || "the kit there"}`, true);
    say(!!life2?.joints?.length && `Sore or hurt: easy on the ${jointWords(life2.joints)}`, true);
    say(life2?.bike && "On the bike instead of a run", true);
    const busyMinutes = lifeToday(events, today, null).busyMinutes;
    say(life2?.busy && `Busy: fitted to ${busyMinutes} minutes`, true);
    const keeps = busyDays(events, plan.id, today);
    say(keeps != null && `A busy week: ${keeps} ${keeps === 1 ? "day" : "days"} of this plan`, true);
    say(!!life2?.legs?.length && "Lighter legs, so it doesn't clash with another plan");
    if (race2?.role === "week") say(`Race week (${race2.title}): a lighter week`, true);
    else if (race2?.role === "back") say(`First legs workout back after a race (${race2.title}): fewer sets, and more reps left in reserve`, true);
    else if (race2) say(`${race2.title}: ${race2.line}`, true);
    if (back) return why;
    const coming = days.filter((day) => !day.out);
    const weeks = weeksNow(plan, facts.waiting);
    say(raceNote(kindOfPlan(plan), days, facts.races, today, (day) => ownTaper(plan.workouts, comingWeek(weeks, coming.indexOf(day)), true)), true);
    return why;
  }
  function nextOf(day, facts) {
    const { plan, next, days } = day;
    const own = upNext(plan, [], next.position);
    const made = plan.workouts.find((item) => item.id === next.workout.id) ?? own.workout;
    const weeks = weeksNow(plan, facts.waiting);
    const blocks = hasBlocks(plan);
    const madeSets = workoutSets(made.exercises, own);
    const main = dayExercises(next).filter((item) => !item.part);
    const alone = /* @__PURE__ */ new Set([...next.life?.eased ?? [], ...next.life?.legs ?? []]);
    const sets = totalSets(next.workout.exercises, main.map((item) => item.sets));
    const minutes = upNextMinutes(plan, next, weeks);
    const run = runOf(plan, next.workout, weeks);
    const today = planRows(plan, facts).filter((row) => row.date === facts.today);
    const [first, ...later] = days.filter((item) => !item.out);
    return {
      plan: planName(plan),
      kind: kindOfPlan(plan),
      main: !!plan.main,
      workout: next.workout.name,
      on: first?.date ?? null,
      already: today.some((row) => row.done) ? "done" : today.length ? "skipped" : null,
      block: blocks ? next.block : null,
      week: weeks?.week ?? (blocks ? next.week : planWeek(plan.startDate, facts.today)),
      weeks: weeks?.of ?? (blocks ? plan.blockWeeks : null),
      lighterWeek: next.lighter,
      session: run && targetLine(run, next.workout.name, isBike(next.workout.name, next.life)),
      minutes,
      plannedMinutes: unless(next.race?.minutes?.was ?? workoutMinutes(plan, made, weeks, own.lighter), minutes),
      sets,
      plannedSets: unless(totalSets(made.exercises, madeSets), sets),
      why: whyOf(day, facts),
      exercises: main.map((item) => {
        const { exercise, target } = item;
        const at = made.exercises.findIndex((one) => one.exerciseId === exercise.exerciseId);
        return {
          id: exercise.exerciseId,
          sets: item.sets,
          plannedSets: unless(madeSets[at] ?? null, item.sets),
          reps: range(target.repMin, target.repMax),
          seconds: target.seconds,
          metres: target.metres ?? null,
          minutes: exercise.minutes ?? null,
          inReserve: target.repMin != null && !target.circuit ? target.rir : null,
          restSeconds: (facts.rests?.[exercise.exerciseId] ?? exercise.restSeconds) || null,
          format: exercise.format ?? null,
          joined: item.joined,
          lighter: alone.has(exercise.exerciseId),
          ...toTry(item, facts)
        };
      }),
      notToday: made.exercises.map((item) => item.exerciseId).filter((id) => !main.some((item) => item.exercise.exerciseId === id)),
      comingDays: later.map((item) => ({ on: item.date, workout: item.workout.name }))
    };
  }
  function nextWorkouts({ rests, previous, items, ...given }) {
    const facts = { ...given, plans: given.plans.map(asShown), races: raceWindows(given.events), waiting: [], rests, previous, items };
    const soonest = (workout) => workout.on ?? "9999";
    return planDays(facts).map((day) => nextOf(day, facts)).sort((a, b) => soonest(a) < soonest(b) ? -1 : soonest(a) > soonest(b) ? 1 : 0);
  }
  exports.nextWorkouts = nextWorkouts;
  Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
  return exports;
})({});
