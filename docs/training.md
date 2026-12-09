# Training: design record

Gym Bro adds training next to nutrition. This file holds the decisions, the rules and the data model. It is updated as each part is agreed or ships. The README describes behaviour once it ships, and DESIGN.md holds the UI rules.

Status: **phases 1–6 shipped**.

Shipped so far:
- The exercise library API: `GET /api/exercises` and `/api/exercises/{id}`, with 884 exercises (free-exercise-db plus our 8 stations), each with a `measure`. See *Exercise library* in the README.
- Exercise photos: made in the Docker build from the pinned commit, served from `/exercise-photos/f00c92c/<id>/<n>.webp`. The API names the folder, which is where a native app would point at its own copies.

- The Train tab in Log's place, with the exercise library (search, area chips) and the how-to sheet (muscles, YouTube videos with photos as the fallback, steps in a fold, More on YouTube). See *Screens* in the README.
- The muscle map: our own front and back SVG (`lib/muscleMap.ts`, `MuscleMap.vue`), in the how-to sheet beside Main and Helping. This week and Progress reuse it later.

Phase 1 is done. Phase 2 (log a free workout), shipped so far:
- The workouts API: `PUT/GET/DELETE /api/workouts/{id}`, `GET /api/workouts?from=&to=` and `GET /api/workouts/previous`, with the session and set tables below. The app makes each workout's id, so an offline workout sends safely later. See *Workouts* in the README.

- Logging a workout in the app: Start or Resume on Train, the workout sheet with add exercise, the set table with last time and hints, the app keypad, the rest timer, Finish and the summary. A workout in progress and finished ones waiting to send live on the phone. See *Logging a workout* in the README.

- History on Train, editing and deleting past workouts (with Undo), logging a workout afterwards, and Start workout / Log workout as extra + fan buttons (off the fan until added). See *Logging a workout* in the README.

Phase 2 is done. Phase 3 (plan generator, sequence and calendar, Home card), shipped so far:
- The plans API and the generator: `GET/PUT/DELETE /api/plan` and `POST /api/plan/preview`, the core exercise table (`Training/CoreExercises.cs`: about 70 well-known lifts, each with the kit it needs and the areas it loads hardest), and workouts that carry their plan workout and place in the sequence. See *Training plans* in the README.
- The New plan / Edit plan sheet (questions, Before you start, a live preview, Change split, End plan) and the Plan card on Train. See *The plan on Train* in the README.
- Up next on the Plan card: Start (the workout prefilled with this week's sets, targets and rest), Skip with Undo, the block's week and reps in reserve. See *Where the plan is* in the README.
- The calendar: Up next's day and the rest of the week's plan workouts on your training days, projected from today. See *The calendar* in the README.
- The training card on Today: Start today's plan workout, done or skipped with what's next, a rest day with Train anyway, or Resume while one runs; a Training switch in Home sections. See *Today's training card* in the README.

Phase 3 is done. Phase 4 (suggestions and PRs; Progress rebuilt), shipped so far:
- Load suggestions in the workout sheet: up a step, hold, or ease off about 10% after two misses, from the last two workouts; half steps on a bar or stack when easing in or when a step is over 10%; "pick a weight that leaves about 3 reps" the first time. See *Load suggestions* in the README.

- New bests: estimated max (Epley with RIR) per exercise, the best so far from the API, "New best" on the card once a ticked set beats it, and in the summary. See *New bests* in the README.

- Strength on Progress: a Body / Strength switch; workouts, sets and lifts up in the range, and each lift's estimated max with its change and a small line. See *Strength on Progress* in the README.
- Sets per muscle this week on Progress → Strength: the body map by target, each muscle's sets (main in full, helping as half) against the plan's weekly volume, and the big muscles not worked yet. See *This week* in the README.

Phase 4 is done. Phase 5 (swaps, warm-ups, plate maths, build or edit your own plan), shipped:
- Swap an exercise in a workout: the same movement first (the generator's alternatives), then the same main muscle, then the library; within the plan's equipment and go-easy areas. Unticked sets move, ticked ones stay. See *Swap* in the README.
- Warm-ups: + Warm-up on a weight exercise adds a ramp filled in towards the working weight (40/60/80% for a compound, the empty bar first on a barbell; 50% for isolation). See *Warm-ups* in the README.
- Plate maths: a barbell lift shows the plates a side for the set you're on (25 to 1.25 kg on a 20 kg bar). Hidden since 2026-11-28 (`SHOW_PLATES`): it offered no insight. See *Plates* in the README.

- Edit a plan workout by hand: swap for good, add, remove and reorder exercises, and change sets, reps or hold, and rest. Saving keeps the workout's place; remaking the plan from its answers drops the edits, and Edit plan says so. Stored in the plan's workouts JSON with `edited`, no migration. See *Edit a plan workout* in the README.

- Build your own plan: a Your own split with one empty workout a day, filled and renamed in the plan workout editor; Add exercises instead of Start while one is empty; changing days keeps what you built and says what it drops. See *Build your own* in the README.

Phase 5 is done. Next: phase 6, other kinds of training.

Phase 6 (circuits, EMOM, AMRAP, for time, Hyrox and kettlebell plans, cardio, "describe a workout"), shipped so far:
- Supersets and circuits in a workout: join an exercise to the one before; they open together and rest comes after each round. Saved as a shared `block`, no migration. See *Supersets and circuits* in the README.
- EMOM, AMRAP and for time: a superset or circuit can be done on the clock, with Start, Round done and Stop, and keeps its score (AMRAP rounds + reps, EMOM rounds of the planned, for time the time). Saved as `workout_sessions.blocks` (migration `20261205090000_AddTimedBlocks`). See *EMOM, AMRAP and for time* in the README.
- Cardio: runs, walks, rides, rows and swims log distance and time with a pace in each sport's unit, start with one set, and add up to a distance in the summary and history. A workout's kind comes from its exercises (cardio, hybrid, mobility, strength). Swim and Walk joined the library. No migration. See *Cardio* in the README.
- Hyrox plans: a `hyrox` goal and split. Strength days come between station circuits done for time (Stations A and B, a 1 km run and four stations at shorter distances) and run intervals (1 km or 500 m repeats). Stand-ins cover missing kit and areas to go easy on, and rounds fit the minutes and experience. Plan exercises gained `metres`, `superset` and `format`, and the plan editor keeps them. No migration. See *Hyrox* in the README.
- Kettlebell plans: with kettlebells and body weight only, from 30 minutes, each workout ends with a finisher on the clock. A workouts get a swing and push-up EMOM, B workouts a clean, push press and goblet squat AMRAP. Its minutes come out of the workout's time and depend on experience. Plan exercises gained `minutes`, and the format can be an EMOM or AMRAP. No migration. See *Kettlebell plans* in the README.
- Describe a workout: type what you did in the workout sheet and Claude names library exercises and the sets the words give; they're added with those sets ticked off. A weight comes only from the words, never from Claude. It shares Describe's daily limit and usage rows (kind `workout`); tests use a rule-based model, so CI never calls Claude. No migration. See *Describe a workout* in the README.

Phase 6 is done, and with it the roadmap below.

After the roadmap:
- Warm-up and cool-down (asked for 2026-11-26): two plan settings, both off by default. A mobility warm-up of dynamic moves takes the plain warm-up's 5 minutes, and a cool-down of 2–4 held stretches for the muscles worked most takes its own few minutes from the workout. Both are picked from hand-made lists of the library's stretches (no foam rolling, no equipment), skip areas to go easy on, and are made again from a workout's exercises when it's edited. Stored as `warmUp`/`coolDown` lists on each plan workout and two booleans on the plan (migration `20261206090000_AddPlanMobility`). See *Warm-up and cool-down* in the README.
- Changed 2026-11-27: each is 3 minutes on top of the workout's time (4 moves; 3 or 4 stretches), so switching them never changes the exercises, and the plan follows the switches in Your training at once. Your training got its own card on Train, and its other answers reach the plan only through **Update plan**, which shows each answer's Now and New and what each workout gains, loses and takes before it saves.

## Decisions (agreed 2026-11-25)

1. **Tabs.** Today · **Train** · + · **Progress** · Profile. Train replaces Log: it holds the sequence, the calendar, the plan, the exercise library and history. Progress gets rebuilt around strength and body, and keeps nutrition's charts as pages. Home gains a training card, and more training data where it helps.
2. **Schedule is a pure sequence.** A plan is an order of workouts (A → B → C → D → A…). Next is always the first one not done or skipped. Training on any day takes it. A missed day changes nothing. Skip marks a session skipped and moves on.
   - The weekdays you pick only **project** dates, for the calendar and later for reminders. They never lock a session to a day, and the projection moves when you train off-pattern.
3. **Plan setup asks for:**
   - goal: muscle, strength, general fitness, and later hybrid or Hyrox;
   - weekdays: the count is days per week;
   - minutes per workout: 10–120, in steps of 5;
   - experience: new, some, or experienced;
   - equipment.

   The split follows from the days and can be changed. Muscle priorities come later. Equipment presets can be combined (e.g. Dumbbells + Kettlebells). Hybrid/Hyrox isn't offered until phase 6 (not shown greyed out either). There are no starting-strength questions; the first session of an exercise asks for a weight that leaves about 3 reps, and the app learns from there.
4. **RIR** (reps in reserve) is logged per set. It's pre-filled with the target and can be switched off, but is never required.
5. **Exercise library.** All of free-exercise-db (public domain, 876 exercises, with photos), plus our own Hyrox and conditioning stations.
   - A `core` flag marks the well-known lifts. The generator picks from those.
   - Every exercise with steps has 3 or 4 key points on its card, written once from its steps and reviewed (README *Key points*). The steps keep their original text, folded under the videos.
   - Videos come from YouTube, found by the exercise's name, kept for everyone up to 30 days and played in the no-cookie player (README *How-to videos*). None is hosted. "More on YouTube" opens a search.
   - Before going public, check where free-exercise-db's photos came from.
6. **Nutrition is unchanged.** Workouts don't change the calorie target. The weekly recalculation already learns real burn from intake and weight change.
7. **The + fan** gains "Start workout" and "Log a workout". New actions start in "Not in the fan".
8. **Health and easing in.** Plan setup has a short "Before you start" section in our own words (not PAR-Q+ text):
   - A heart question ("has a doctor told you about a heart condition, or do you get chest pain, faintness or dizziness when active?"). A yes shows a calm note to check with a doctor before starting. The answer is **not stored**.
   - "Go easy on": shoulders, elbows, wrists, lower back, hips, knees, ankles. This is stored, because the generator uses it. It avoids or limits the exercises that load those areas hardest, using a joint-stress tag on core exercises, and turns on Ease in.
   - **Ease in**: the first 2 weeks start further from failure (RIR 4, then 3) with half-size load steps. It's on by default for New and for anyone who picks a go-easy area, and can be turned on by anyone.
   - One line: "Training suggestions, not medical advice."
9. **Small PRs.** Each step ships on its own, with a merge and deploy in between.
10. **Muscle map.** Our own front/back SVG, reused in the how-to sheet, This week and Progress.
11. **Docs.** This file is the record. The README covers behaviour as it ships, and CODEMAP is updated as we go.
12. **The workout as a timeline, numbers on the arc** (agreed 2026-11-28). The workout screen becomes one timeline drawn like a git graph: a rail down the left with a node per set, supersets as lanes that branch off and merge back, rests on the rail between sets, and a finished exercise folded to one line. The set to do is a small scoreboard (kg · reps · RIR, big, with its ✓); done and planned sets are one quiet line. A plan workout lays the timeline out ahead; a quick one starts empty and grows. Every number is picked on the number wheel ("the arc", README *Picking a number*), one component driven by a table of presets, so the keypad footer goes. Shipped in two steps: the arc first (with an exercise's rest), then the timeline in place of the set table and the exercise screen. Later the arc replaced the keypad for food amounts, recipes, Quick Add, weigh-ins and the forms too (#194–#197). Settled as it shipped: a number picked carries on to the later sets still showing the old one (up to one changed by hand; warm-ups and working sets apart), so the plan follows the next set; a finished exercise folds, and one more set is a tap on its heading; the running rest's length is a button ("of 2:00") that changes it and the exercise's rest with it; a past workout is the same timeline, every exercise open and no set to do. `lib/timeline.ts` lays out the rows and the rail's stretches as pure data; `WorkoutTimeline.vue` measures where the nodes landed and draws the rail as SVG, so it follows any text size.
13. **Quick start** (2026-11-28). Train's Quick add card is renamed Quick start, and its + starts the workout at once on the timeline, empty, with + Exercise, instead of opening Add exercise and waiting for the first exercise. An empty quick workout still goes when the sheet closes. ✨ Describe still starts nothing until it finds exercises.
14. **Events on the timeline** (2026-11-28). The rows carry only numbers; what can be done lives on the rail. Every node is a button: an exercise's photo (⋯ on its corner) opens a small menu with what to know (target, load suggestion, last time, a new best) and what to do (how-to, swap, rest, superset, remove); a set's node ticks it; a rest still to come changes its length; the one + at the end opens what can come next, for the current exercise (a set, warm-ups, a drop set) and then a new exercise or Describe. A held set opens its own menu (warm-up, drop set, duplicate, delete). Rests sit on the rail between sets as timer nodes (how long it was, or the planned length), and the running one is a ring with a ✓ to end it. The set to do is the same one line as the others, a touch bigger with a small ✓, instead of a scoreboard. The info lines and the button row under each open exercise go. Menus come from one `PopMenu`, with 40px rows (DESIGN.md). Rests and notes as events of their own were mocked and left out: there is nothing to save them in yet.
15. **Moving things on the timeline** (2026-11-28; rules in `lib/timelineMove.ts`, tried in a local mock first). Hold a set or an exercise and it lifts; let go without moving and its menu opens as before; move it and it drags.
   - **The past is fixed; the plan ahead can be rearranged.** Done sets keep the order they were done in, since the rests, the set to do and next time's weights are all read from that order. An undone set can't go above done ones, and a started exercise can't move or be joined.
   - **Blocks move whole.** A working set carries its drop sets; drop sets reorder only inside their chain. Warm-ups lead their exercise: dragging a set across the warm-up line changes what it is. A superset moves by its heading; one exercise can be pulled out of it. A block on a clock moves only whole.
   - **What changes meaning asks first**, with the result already shown behind the question and "Put it back": a set into another exercise (a done one counts for it from then on, its bests and next time's weight, and goes in by its time), a warm-up made a working set or back, an exercise out of a superset, into another part (warm-up, workout, cool-down), or dropped on the middle of another exercise to superset them ("Just move it here" is the other choice). Simple moves happen at once, with Undo.
   - **Blocked places open no gap** and say why while the finger is there.
   - **Never a superset of an exercise with itself:** saved as one block, the two would come back as one exercise. One left that way (a circuit A, B, A with B taken out) is split off when saved.
   - Ships as 4 PRs: the rules, dragging sets, dragging exercises, and dropping onto an exercise to superset.
16. **The timeline as branches** (2026-11-28, tried in a local mock first). The rail's first lane is the main line, from the start to the + at the end. Each exercise is a branch off it that merges back when it's over, with its own **+ Set** at the end of the branch while it's going. A superset of two is two branches that join each other at a knot, then merge into the main line; a circuit stays on one branch. The rows keep their hairlines and sit 8px further right than before (84px; 112px past a superset's second branch). While something is dragged, the branches' + and merge dots fold away, so an exercise is one row again and the drag rules are unchanged.
17. **Tools dragged onto the timeline** (2026-11-28, tried in a local mock first; README *Tools*). A floating strip of seven tools over the footer (Exercise, Set, Warm-up, Drop, Failure, Superset, Rest), each dragged to where it should go. A tool that adds shows a dashed shadow row where it would land and the rows below slide aside; one that changes a row lights that row with a dashed badge. While a tool is up the footer is where it goes back. A tap never applies a tool, it only says what it does: a tool landing somewhere it wasn't aimed would be worse than one more drag. The where-it-fits rules are pure (`lib/workoutTools.ts`), so the same rules can later drive a keyboard or a menu. The hint shows for the first three workouts only. A folded exercise opens when a tool waits on its heading for 450 ms and could go inside it, and folds back if the tool lands elsewhere, so no exercise has to be opened by hand first.
18. **Times on one line, + straight to Add exercise, ← one step back** (2026-11-29, mocked first). The workout's times are one line under the header instead of a card: the start's day and time as chips (the same `PickChip` as Add food's time), an arrow, then Still going or the end with ×. On an empty workout the + opens Add exercise at once; Describe left the + menu, as it is on Add exercise's header. The empty-workout note went, since the timeline already says "Add the first exercise". The sheet keeps the screens ← goes back through, so Describe opened from Add exercise goes back to Add exercise, and Describe opened from Train goes back to Train.
19. **More on the timeline without clutter** (2026-11-29, mocked first). History shows the rests a workout took when it was ticked as it went. Done rests are filled like the sets beside them. A warm-up, a drop set and one to failure keep their icon on the node once done, and say so in words after the numbers ("· Warm-up", "· Drop", "Failure" for RIR 0), not at the row's far end. Numbers have a dotted underline, so it's plain they can be tapped. The main line's events get icons: ▶ the start, a node per part (flame, dumbbell, stretch) in place of the heading over its exercises, a ✓ where a done exercise comes back, and a flag at a past workout's end. In a live workout a branch comes back only once it's done; one still going keeps its own line. Mocked and left out: grey done rests (done is always filled), a dotted line back for a branch still going (it read as joined), and a pencil or a faint face behind each number.
20. **Start on its own, a badge per exercise, the timeline in the accent** (2026-11-29, mocked first). An exercise used to branch straight out of the start or out of the ✓ before it, so the start read as part of the first exercise. Now the start stands alone and each exercise leaves the main line at its own badge: its type's icon and its place in the workout, an outline in the accent while to come and filled once under way, the way the app marks on and off elsewhere. A superset's heading wears its badge. Everything done on the timeline follows the accent, not only the badges. Mocked and left out: a branch peeling off the line with no node, a plain dot, ▶, a git-branch glyph, an arrow, the number or the type alone, a pill with both side by side, and only the main line in the accent.
21. **Sets on a dock, not the wheel** (2026-12-08, #283, mocked over seven rounds first; README *The set dock*). In a live workout a tap on a set's row docks its numbers at the bottom of the sheet, under the thumb: the pad (kg up, reps across, the set a dot on curves of equal est. max, RIR on a strip beside it) or three strips, one setting on the account and the pad until switched. Fast buttons a step up and down in fixed columns, "≈ heavier × reps" at the same effort and last time's set. The dock follows the workout until hidden, closes after the last set, and keeps its set in the middle. Mocked and left out: a triangle picker, the dock opening as an exercise is added, End in the header, and one row of fast buttons. Past workouts keep the wheel. Changed after a day of use (2026-12-09): the exercise held at the top of the timeline covered the rows under it and the sheet's header, so the exercise's name went into the dock's head; and the dock no longer shrinks to one line when the timeline scrolls (a small drag shrank it mid-set), so only ⌄ or a tap on its set hides it.
22. **The clock starts with the first set; Copy a day** (2026-12-09, #302 and timeline round 2, mocked first). A workout used to start the moment it was opened, so putting one together, or setting one up ahead and coming back later, counted toward its minutes. Now it waits ("Starts with your first set", "Set start" on the time chip, "ready" and Open on Train and Home) and the first ticked set starts it, with a toast saying so. A separate Ready state with a Start button was tried and dropped: it was one more thing to understand. **Copy a day** brings a day's exercises into a workout: a card on an empty one (your last days, or your plan's days from Up next), and **Copy a day…** in the + menu after that. It is Repeat's copy, appended, skipping exercises already in, with Undo. A plan day into an empty workout becomes that plan workout. Next: Log past gets times, the dock, Copy a day and an easier way in.
23. **Log a workout, as easy to find and read as a live one** (2026-12-09, #302 case 2, mocked first). Logging one done already was a History button that opened Add exercise, with a Day field and the number wheel. Now there are two kinds of workout, and each says what it is at the top and what its big button does at the bottom. **Live**: "Starts with your first set", then End; before the first tick End's place reads "Tick a set to start" (since 2026-12-09 it's **Start**, which starts the clock now). **Done before**: "Done before · 2 of 3 sets ticked", then "Save 2 sets to History" under a line saying what's left out. Ways in: a **Done already** row under Quick start, in its shape (Quick start's caption now says it's the live kind), History's Log past, the + fan, and "Done this one already?" in a live workout not started yet, which keeps what's in it. A logged workout gets a "Done [day] [from → to]" line (times optional), Copy a day and the set dock in place of the wheel; it has no clock, rests or tray. Mocked and left out: a "Done already?" button on the first tick's toast (noise, with the other ways in), and a fourth button in Quick start's pill.

## Rules (proposed)

- **Suggestions are fixed rules, not AI.** Claude may later parse "describe a workout" and explain a suggestion. It never sets loads.
- **Double progression with RIR.** Each exercise has a rep range (compounds about 6–10, isolation about 10–15) and an RIR target.
  - When every working set reaches the top of the range at or under the target effort, the next session adds the smallest load step (two when every set left 2 more in reserve than the target, within 10%).
  - Below the top, the next session asks for a rep more per set at the same weight (adding reps works about as well as adding load for size: Plotkin et al. 2022). A set done all-out keeps its reps.
  - Missing the bottom of the range holds the load, or eases it about 10% after a second miss. A miss is more than half the sets under the range, and it never eases when the best set's estimated max went up since last time (agreed 2026-11-29): one tired last set, or a session that got stronger but still fell short, isn't failing.
  - Reps at a new weight come from each set's estimated max, not the bottom of the range.
  - The weight judged is the one of the best set by estimated max, not simply the heaviest.
  - A free workout learns its range from the reps done (3–6, 6–10, 10–15, 15–20, 20–30), or takes the plan's range for the same exercise. It has no RIR target; logged RIR still counts lightly (all-out holds the reps, a lot in reserve steps further). RIR guesses run about 2 reps out near failure and more further away (Zourdos et al.), so it never decides alone.
  - Steps are capped, so a jump is never more than two plate steps, or about 10%.
  - Moves with no load to step progress by reps: a rep more a set up to the top of the range (8–15 compound, 10–20 isolation, or the plan's), then add weight or a harder version. Strength holds add 5 s a set up to 90 s. Distance work isn't pushed: an easy run shouldn't get faster every time.
- **First time on an exercise:** "pick a weight that leaves about 3 reps". The logged set becomes the baseline.
- **Ease in** (when on): weeks 1–2 use RIR 4 then 3, and half load steps.
- **Block:** about 5 weeks with RIR stepping from 3 to 1, then a lighter week (half the sets, RIR 4). Then it repeats, optionally rotating some exercises. The lighter week is a switch in Edit plan, on by default; off, the block works all six weeks (3, 3, 3, 2, 2, 1).
- **A lighter week early** (agreed 2026-11-29). A lift is dropping when its estimated max (each day's best working set) fell two sessions running, by at least 1% each time. Up next offers Go lighter only when at least 2 lifts, and at least a third of the plan's tracked lifts, are dropping. Not in weeks 1–2 of a block, in a lighter week, or the week before the planned one when the switch is on. It's only an offer, written as what happened ("Squat and Bench press dropped two sessions running"), never "failed". Go lighter takes the whole lighter week now, and the block restarts after it. Undo works until a workout of that week is done or skipped.
- **Volume:** working sets per muscle per week, about 8–10 for new, 10–14 for some experience, and 14–18 for experienced, spread over at least 2 days a week where the split allows.
- **Session time:** sets × (work + rest) + changeovers.
  - Under about 20 minutes, the generator uses supersets or a circuit of 2–3 exercises.
  - Over about 90 minutes, it adds exercises rather than sets.
- **Sequence and weeks.** The next workout is the one after the latest done or skipped plan workout (by `sequencePosition`). A block's week counts passes through the sequence, not calendar weeks: one week is as many plan workouts as days a week, so a missed day doesn't move the block on.
- **Short sessions** take fewer exercises and at most 2 sets each for now. Supersets and circuits come with phase 6.
- **Estimated max:** Epley with RIR, kg × (1 + (reps + RIR) / 30).

## Data model (proposed)

Designed so other kinds of training need no migration later.

- **Exercise:**
  - id, name, aliases, muscles (primary, secondary), equipment, level, mechanic and force, `core`, photos, cues, source and licence;
  - `measure`: weight × reps, reps, time, distance + time, weight × distance (carries, sleds) or calories (ergs);
  - optional per-user custom exercises.
- **Plan:** goal, weekdays, minutes, experience, equipment, split, block length, start date. It holds **plan workouts** (A, B, …) in sequence order. Each one has **blocks** of exercises with sets, rep range, RIR target and rest.
- **Block format:**
  - straight sets;
  - superset or circuit (rounds);
  - EMOM (minutes);
  - AMRAP (time cap; score is rounds + reps);
  - for time (score is time).

  v1 logs straight sets and supersets. A session keeps its timed blocks' format and score (`blocks`), by block number.
- **Session** (a workout done, or one being done):
  - `kind` (strength, cardio, hybrid, mobility, sport);
  - date, start, end;
  - the plan workout it came from, if any;
  - its sequence position;
  - status (done, skipped);
  - notes.
- **Set:** session, exercise, block, order, type (warm-up, working, drop). The measured fields are nullable: reps, kg, RIR, seconds, metres, calories. Plus done-at.
- Everything is scoped by the caller's `oid`. Sessions are logged offline-first and synced like the rest of the app.

## Workout numbers (agreed 2026-12-03)

The numbers behind #257 (strength, 1RM, totals), #260 (a richer Workout done) and a new Home card. They are built in steps, each on the last: (1) the numbers, (2) an exercise page, (3) Workout done, (4) the Home card. Step 1 has no screens of its own.

- **One place for every threshold.** `shared/training-numbers.json` holds them; the API embeds it (`Training/TrainingNumbers.cs`) and the app imports it (`lib/trainingNumbers.ts`), so the two can't disagree. The rules are plain functions that take it, so a value can change, or later become a person's setting, without a change to them. `shared/training-numbers.cases.json` holds worked examples that both test suites check (`WorkoutNumbersTests`, `tests/workoutNumbers.test.ts`).
- **Estimated max** stays Epley with RIR, kg × (1 + (reps + RIR) / 30), for working sets of 1–20 reps (`maxReps`). It now comes with a **range**: ±3% up to 5 reps to failure (reps + RIR), ±5% to 10, ±8% to 15, ±12% beyond (`spreads`), and it's **rough** past 10 (`roughAbove`). The equations hold up to about 5–10 reps to failure and drift past that (LeSuer et al. 1997; Reynolds et al. 2008), and sets of 11–15 are common. Days and bests are still compared on the middle value: in the same rep range the error is about the same each time, so the trend is fair. The widths are a reading of that research, not measured; they're settings.
- **Records** by what an exercise measures (`records`):
  - weight × reps: est. max, heaviest, rep records, best set (kg × reps), best workout (kg × reps);
  - reps (body weight): most reps in a set and in a workout. Body-weight moves count reps only; `bodyWeightShares` (a share of trend weight per exercise, about 64% for a push-up and 100% for a pull-up or dip) is used by the Training numbers card, not by records;
  - time: longest set, most time in a workout;
  - distance and time: longest distance, longest time, best pace (seconds per km, sets of 1 km or more, `paceMinMetres`);
  - weight × distance: heaviest, longest distance.

  A set's record needs a ticked working set: no warm-ups and no drop sets. A workout's record adds up every set that counts, drop sets included. The first time is the baseline, a kind never held before isn't a record, and a tie keeps the first.
- **Rep records** are exact, with no formula: for each N up to 15 (`repRecordsUpTo`), the most weight on a set of N reps or more, so a set of 65 × 12 also stands for 65 × 10 and the table never goes down. A workout's rep record is the set's own rep count, when it lifts more than the best for it.
- **One record announced.** A workout can set several at once on one exercise; only the first in `announce` is announced (est. max, heaviest, rep record, best set, best workout, then the others), and the rest are listed where the exercise's numbers are shown. Hevy keeps its rep-count "set records" apart from the records it announces in the same way. May be revised.
- **Compared with last time** (`lib/compareLast.ts`, on the phone so it works offline from `previous`): the changes in the heaviest weight, reps, sets, time, distance, pace and the best set's estimated max, and a verdict. Lifts go by estimated max, so more weight for fewer reps can be "about the same"; then the weight, then reps. Body-weight moves go by reps, holds by time, runs by distance and, at about the same distance, by pace; carries by weight, then distance. A change within 1% (`sameWithin`, as a dropping lift) is the same.
- **Volume** leads with working sets, per muscle as This week counts them: sets close to failure track growth better than kg moved (Baz-Valle et al. 2022; Schoenfeld et al. 2017). kg × reps is shown per exercise or as a week's total, never compared across exercises.
- **Weeks** start on Monday (`weekStartsOn`). Each has its workouts done (a skip isn't one), the plan's days in it, the workouts it needs, and its sets, reps, kg × reps, distance and time trained (start to end).
- **Weeks on plan** is how many weeks in a row reached the plan's days: all of them (`planShare` 1), with any workout done counting toward them, a lighter week counting as any other, and extras not carrying over. It counts back to the plan's first week, whose days before the start don't count. A missed week ends it (`pauseWeeks` 0 carries none). This week only ever adds once it has its days, and never ends the run. With no plan it's **active weeks**: weeks with at least 2 workouts (`freeWorkouts`), so rest days never break it. Weekly targets that treat a rest day as part of the plan, rather than daily streaks, are the gentler design (most of that evidence is from design writing, not studies).
- **Where it's worked out.** The API: records so far on `GET /api/workouts/previous` (`records`), an exercise's numbers on `GET /api/workouts/exercises/{id}`, weeks and the run on `GET /api/workouts/weeks`. The phone: new records and the comparison with last time for a workout just done.
- **Step 2, the exercise page** (agreed 2026-12-03, mocked first). It lives in the how-to sheet as **Numbers | How to**, switched at the bottom, opening on Numbers once the exercise has been done. Its chart is the Home Progress card made shared (`ChartCard.vue`, #268), with a page per record the exercise keeps, so the two cards look and move alike and a Home card can reuse it. Every page has an ⓘ, so the title line never changes height. The API walks the exercise's whole history once and gives each workout its value per record kind, the records it set against all the workouts before it (`new`), and its sets (`done`), so the phone repeats no record rules and a 90-day view still knows a record from a year ago. Greyed estimates for rep counts not yet done are left out for now.
- **Step 3, Workout done** (agreed 2026-12-03, variant A of a local mock; #260). The tiles against the last time of the same plan day, with no change lines at all when there's nothing to compare; the one record announced across the workout, with the others under it; each exercise against its own last time (free workouts too) with a tag, its trophy and next time's aim; This week (the workouts, the run, the plan's next day and the main muscles against the weekly target); today's protein with Log food; Edit and Done. History opens a saved workout on the same view, with Repeat in Done's place (2026-12-04: starts it again, the workout's shape copied empty, the numbers from each lift's latest time), its exercises against the workout before it from the exercise's days (`beforeFromDays` in `lib/workoutDone.ts`), and Edit goes on to the editor. The screen's own settings (muscles and records listed) are `DONE` in `lib/workoutDone.ts`.
- **Greyed rep estimates** (2026-12-03). Best weight for reps ends with greyed rows for the rep counts no set has reached yet, at the counts in `repEstimatesAt` up to `repRecordsUpTo`: the est. max record turned back into a weight for that many reps to failure, rounded down and never above the record for fewer reps, "rough" past 10. The rep records already cover every count up to the most reps done (a set of 6 holds 1–6), so the gaps are only above it.
- **Step 4, the Training numbers card** (agreed 2026-12-04, variant A of a local mock). Below.

## Training numbers card (agreed 2026-12-04)

A Home card of its own, built on `ChartCard` like Progress, with pages you pick and order from its cog (as Progress). Its settings are `card` in `shared/training-numbers.json`.

- **Long breaks** (2026-12-04). A line page's line, range and strip break where two values are more than 28 days apart, the weight trend's fresh-start gap (`LINE_GAP_DAYS`), rather than joining across months away; the exercise page's chart does the same. Loads ease back in after a break (2026-12-04, below). The plan asks how to go on (2026-12-04, below). Empty stretches fold (2026-12-05, *Folded gaps* below).
- **Back to your plan** (`Training/PlanReturns.cs`, `PUT`/`DELETE /api/plan/return`, `returnChoices` in `lib/plan.ts`). Up next asks once when the last done workout is `easeBack.awayDays` (21) or more days ago and on or after the plan's start, so a plan made during the break asks nothing. Start the block again gives the plan's workouts new ids: the place in the sequence is the highest position done from the current ids, so new ones start at block 1, week 1, keeping hand edits, and it turns Ease in on (weeks 1–2 further from failure). The old ids and Ease in are kept in `ReturnUndo` so Change puts them back. Pick up changes nothing. Make a new plan opens the usual New plan page with the plan's answers and Ease in on, and saves with `startOver`, new ids and today's start even with the same answers. End the plan is the usual end, confirmed first. An answer counts while it's newer than the last workout; the first workout back makes the break end. Loads ease in either way (*Easing back in*). Decided with the user: the plan asks rather than deciding, start the block again suggested, and a new plan starts from the page every new plan starts from.
- **Easing back in** (`Training/EaseBack.cs`, `lib/progression.ts` `easeBack`, `easeBack` in `shared/training-numbers.json`). The gap is per muscle group, not per exercise: a lift eases only when none of its primary muscles got a set (not a warm-up; cardio and stretching don't count) from any exercise for `awayDays` (21) or more, so dropping one quad exercise while another goes on eases nothing, and a full break eases everything. A lift the catalog doesn't know goes by its own days. The break is the latest such gap in those days, counting today as the end of one still going; today's done workouts don't count, as today's is the one being planned. It lasts until `rampSessions` (6) days of those muscles have been trained since. `tiers` give the first session's share of the usual weight by days away (90% from 21, 80% from 56, 70% from 183), the usual weight being the lift's best sets by estimated max the last time before the break. After that a good session (one that would step up) closes `closeShare` (half) of the gap left, or steps up as usual when that's further; short of the top it holds. **Use my usual weights** stores today as `EaseOffOn` on the profile: a break whose last day trained is before it eases nothing, so it covers every lift eased by this return (usually training that wasn't logged) and a later break eases again. Decided with the user: muscle groups over exercises, automatic with a subtle cue (the sprout) and a way out rather than a question, and no Home card, as Home can't tell a workout from logging one.
- **Folded gaps** (2026-12-05, `lib/folds.ts`, README → *Gaps fold on Home's charts*). 14 or more days with no lift and no run fold to a band (20/28/36px by length) with the length inside it and the dates above, in the chart and the strip, on this card and on Progress (no log and no weigh-in there). The ranges count workouts (7 workouts · 30 · 90 · All) and keep the old keys; All fits the plot. Lines run edge to edge through the nearest values outside the window and dashed across a band. Week bars sit in their week's middle and only a week a band cuts moves; weeks inside a gap don't count in the average. Decided with the user over five rounds of a local mock: fold the chart and the strip but not the 4-week calendar, one unit for lengths, the nearest ("6mo"), a line and "2026" for a new year, tags that never touch with the newest gap placed first and a shared tag between two close gaps ("7–31 May").
- **Why a number is blank or wide** (2026-12-05, `REASONS` and `breakReasons` in `lib/trainingCard.ts`). While the window ends today, Strength for your weight and VO2 max say why under their number when blank ("waiting on deadlift", "last run 23 May") or wide ("wide for now", "from 23 May's run"), and a big-three lift with none in the window says when it was last done; the chart's empty note gives the longer reason.

- **Pages** (on by default unless marked):
  - **Workouts**: a week's workouts against the plan's days (or 2 with no plan).
  - **Strength Index**: each lift's est. max as % of its own first in the window, averaged by how often it was done (only lifts done at least `indexMinWorkouts` times). One line, no range: it's a relative trend.
  - **Big three**: squat, bench and deadlift est. max in kg, three lines; swap any of them. Its numbers are the key, a dot in each line's colour; tapping one shows that line's range and dims the others.
  - **Strength for your weight** (off): the big three's total over trend weight. The line is the % change in DOTS, which allows for heavier people lifting more per kg than lighter ones (a cut that keeps the total reads +2.6% in DOTS where ×body weight says +4.9%); "4.07× body weight" is its stat. Each lift's latest est. max counts for `staleAfterDays`.
  - **Your lifts**: up to three lifts outside the big three, in % from each line's start; most done by default, swap in the cog. A body-weight move's load is its share of trend weight (`bodyWeightShares`) plus any weight added.
  - **Estimated VO2 max**: Daniels' VDOT from the best run of the last 28 days of 1.5 km or more, with its 5 km time. Easy runs read low, which is why the best counts; the range grows each week the run is old.
  - **Cardio a week** (off): minutes against 150 (`cardioMinutesAWeek`), the WHO's weekly moderate activity.
  - **Records** (off): new records a week.
  - **Sets**, **Volume**, **Time** a week (off).

  A page with nothing to draw is hidden.
- **Lines.** At most three on a chart (`lines`): only three hues (blue, orange, aqua) stay apart from each other for every kind of colour vision on the dark card.
- **Ranges** only where the number is an absolute estimate: est. max, the big three when one is tapped, Strength for your weight and VO2 max. Two shades, as on the weight chart: likely (darker, `likelyShare` of the estimate's spread) and possible (the whole spread). Strength for your weight's range adds the lifts' and the trend weight's, as shares. Index and % lines have none.
- **Worked out on each request**, nothing stored: `GET /api/workouts/numbers?range=` reads the caller's done workouts and weigh-ins once and returns the weeks (with cardio time and records), each lift's best est. max a day, the picks, the big three's total for your weight, and VO2 max. The phone slices its windows from an all-time load (to fold gaps and count workouts) and works out the % lines. Measuring it at scale is #273.
- **Picks** are account settings: `bigThree` (three different lifts) and `cardLifts` (up to three, outside the big three); an empty list goes back to the defaults. They are picked under the groups in the card's pages sheet (Swap, Add a lift, ×, Reset), and a line keeps its pick's colour. The card's page list is `trainingNumbersHidden` and `trainingNumbersOrder`, as Progress's.

## Phases

1. Tabs, data model, exercise library (browse, search, how-to).
2. Log a free workout: rest timer, summary, history, edit past.
3. Plan generator, sequence and calendar, Home card.
4. Suggestions and PRs; Progress rebuilt with estimated max per lift and sets per muscle.
5. Swaps, warm-ups, plate maths, build or edit your own plan.
6. Other kinds of training: circuits, EMOM, AMRAP, for time, Hyrox and kettlebell plans, cardio; "describe a workout".

## Research notes

- **MacroFactor Workouts.**
  - Rule-based progression from rep range, RIR target and results, with no generative AI.
  - Days are an ordered sequence; rest days are days with no exercises.
  - Rest defaults (revised 2026-12-04): heavy barbell compounds 3:00, other compounds 2:30, isolation 1:45, core 1:30, 0:15 after a warm-up. A rest set by hand is kept per exercise on the account and wins over the plan's and these.
  - Logging is a set table with previous, kg, reps and ✓; RIR runs 0–6+, optional but encouraged.
  - Swaps, warm-ups and notes sit behind one action bar.
  - About 600 demo videos.
  - Cardio arrived later as running, cycling, swimming and air bike entries.
  - A reviewer found some week-2 load jumps of about 20% too large, which is why steps are capped here.
- **Peers.** Strong records only. Hevy logs and adds a social layer. Fitbod generates every session from recovery: the most automated, and the least predictable.
- **Libraries.**
  - free-exercise-db: Unlicense.
  - wger: data is CC-BY-SA, with attribution per entry, and share-alike.
  - ExerciseDB: AGPL code, and no licence stated for its data or media.
