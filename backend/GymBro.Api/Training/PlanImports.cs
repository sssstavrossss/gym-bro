namespace GymBro.Api.Training;

/// <summary>
/// One exercise of an imported plan: how the plan writes it (<paramref name="Written"/>, "Incline DB press"), the
/// library exercise it is, or null when none is, and what the plan asks of it: sets, reps (low and high), a hold's
/// seconds or a distance's metres, and the rest when the plan says one. <paramref name="Out"/> is left out by you.
/// A plan saved from a share link keeps a block done on the clock: its <paramref name="Format"/>
/// (<see cref="BlockFormats"/>) and <paramref name="Minutes"/>; a plan that's read has none.
/// </summary>
public sealed record ImportedExercise(
    string Written,
    string? ExerciseId,
    int Sets,
    int? RepMin = null,
    int? RepMax = null,
    int? Seconds = null,
    int? Metres = null,
    int? Rest = null,
    bool Superset = false,
    bool Out = false,
    string? Format = null,
    int? Minutes = null);

/// <summary>An imported plan's workout: its name, its exercises (none for a Cardio session) and its minutes when the plan says.</summary>
public sealed record ImportedWorkout(string Name, IReadOnlyList<ImportedExercise> Exercises, int? Minutes = null);

/// <summary>
/// Something the plan says that Gym Bro doesn't keep, in the plan's words (<paramref name="Words"/>, "RPE 8 and 75%"),
/// and what it is (<see cref="NotKeptKinds"/>), which the app words.
/// </summary>
public sealed record NotKept(string Kind, string Words);

/// <summary>What isn't kept from an imported plan.</summary>
public static class NotKeptKinds
{
    /// <summary>Weights, %, RPE or RIR: your weights come from your log.</summary>
    public const string Load = "load";

    /// <summary>Its own way to add weight or reps: Gym Bro's rules grow it.</summary>
    public const string Progression = "progression";

    /// <summary>Its own lighter weeks: Gym Bro's blocks have theirs.</summary>
    public const string Deload = "deload";

    /// <summary>Tempo.</summary>
    public const string Tempo = "tempo";

    /// <summary>Weeks that change, in a Gym, Hybrid or Mobility plan: one week is kept (a Cardio plan keeps its weeks).</summary>
    public const string Weeks = "weeks";

    /// <summary>Notes, cues and anything else.</summary>
    public const string Notes = "notes";

    /// <summary>A Cardio plan's weeks past <see cref="ImportSettings.MaxWeeks"/> ("Weeks 27 to 30"): the app's line, not the model's.</summary>
    public const string Later = "later";

    /// <summary>A session more in a week than the plan has workouts ("Week 5's Easy run, 20 min"): its shortest goes. The app's line.</summary>
    public const string Extra = "extra";

    public static readonly IReadOnlySet<string> All = new HashSet<string>([Load, Progression, Deload, Tempo, Weeks, Notes, Later, Extra]);
}

/// <summary>
/// An imported plan as the check page shows it and as it's saved: its kind and name, the days it names (none when it
/// names none), its workouts as you checked them, and what isn't kept. A Cardio plan whose weeks differ keeps them
/// (<paramref name="Weeks"/>, a run for each workout each week, as the library writes them) and the brisk walk before
/// every run (<paramref name="WarmUp"/> minutes); it follows them as the library's do (<see cref="RunWeeks"/>).
/// </summary>
public sealed record ImportDraft(
    string Kind,
    string Name,
    IReadOnlyList<int> Weekdays,
    IReadOnlyList<ImportedWorkout> Workouts,
    IReadOnlyList<NotKept>? NotKept = null,
    IReadOnlyList<WrittenWeek>? Weeks = null,
    int? WarmUp = null);

/// <summary>
/// An imported plan fitted to you: its goal (from its reps), its longest workout's minutes, the days it starts on (its
/// own, else <see cref="ImportSettings.DaysFor"/>), and its workouts as you'd do them with what changed.
/// </summary>
public sealed record ImportFit(string Goal, int Minutes, IReadOnlyList<int> Days, LibraryFit Fit);

/// <summary>Where an imported plan came from.</summary>
public static class ImportSources
{
    public const string Text = "text";
    public const string Photos = "photos";
    public const string Pdf = "pdf";

    /// <summary>Made from the workouts you repeat (<see cref="PlanFromWorkouts"/>).</summary>
    public const string Workouts = "workouts";

    /// <summary>Saved from someone's share link (<see cref="PlanShares"/>).</summary>
    public const string Link = "link";

    /// <summary>What the app can send when it saves a plan it read or made.</summary>
    public static readonly IReadOnlySet<string> Saved = new HashSet<string>([Text, Photos, Pdf, Workouts]);
}

/// <summary>
/// Import a plan (docs/training.md → Importing a plan): the rules for a plan read from text, photos or a PDF, or made
/// from your workouts. A draft from the app is checked (<see cref="Check"/>), turned into a plan as written
/// (<see cref="Written"/>) and fitted to Your training as a library plan is, but never cut to your time
/// (<see cref="Fit"/>); one made from your workouts isn't fitted at all, since it's what you already do.
/// </summary>
public static class PlanImports
{
    public const string BadKind = "A plan is Gym, Hybrid, Cardio or Mobility.";
    public static readonly string BadName = $"A plan's name is up to {PlanEdits.MaxName} characters.";
    public const string NoWorkouts = "A plan needs a workout.";
    public const string BadDay = "Days are Monday to Sunday.";
    public const string BadExercise = "That exercise isn't in the library.";
    public const string BadNumbers = "Sets, reps, times and rests are out of range.";
    public const string BadWeeks = "Each week needs a session for each workout, with its time, distance or runs and walks.";

    /// <summary>The longest an exercise's words, a workout's name or a not-kept line is kept.</summary>
    public const int MaxWords = 80;

    /// <summary>The most not-kept lines.</summary>
    public const int MaxNotKept = 8;

    /// <summary>The longest a workout of an imported plan can be.</summary>
    public const int MaxMinutes = 300;

    /// <summary>A Cardio or Mobility session's minutes, when the plan says none.</summary>
    public const int SessionMinutes = 30;

    /// <summary>The most repeats of a run's walk breaks, pieces of a mixed run, km of a run and minutes of one piece or of the walk first.</summary>
    public const int MaxRunReps = 40;
    public const int MaxParts = 12;
    public const decimal MaxKm = 100;
    public const decimal MaxPiece = 60;
    public const int MaxWarmUp = 15;

    /// <summary>
    /// <paramref name="draft"/> tidied (names trimmed, days in order, numbers that can't be logged dropped), or why it
    /// can't be used. Exercise ids must be the library's; one without an id stays, not in the plan until one is picked.
    /// </summary>
    public static (ImportDraft? Draft, string? Error) Check(ImportDraft? draft, ExerciseLibrary library, ImportSettings settings)
    {
        if (draft is null || !PlanKinds.All.Contains(draft.Kind ?? ""))
        {
            return (null, BadKind);
        }

        var name = Collapse(draft.Name);
        if (name.Length > PlanEdits.MaxName)
        {
            return (null, BadName);
        }

        var days = (draft.Weekdays ?? []).Distinct().Order().ToList();
        if (days.Any(day => day is < 0 or > 6))
        {
            return (null, BadDay);
        }

        var workouts = new List<ImportedWorkout>();
        foreach (var workout in draft.Workouts ?? [])
        {
            var exercises = new List<ImportedExercise>();
            foreach (var item in workout.Exercises ?? [])
            {
                if (item.ExerciseId is { Length: > 0 } id && library.Find(id) is null)
                {
                    return (null, BadExercise);
                }

                if (item.Sets is < 1 or > PlanEdits.MaxSets
                    || !Within(item.RepMin, 1, PlanEdits.MaxReps) || !Within(item.RepMax, 1, PlanEdits.MaxReps)
                    || !Within(item.Seconds, 1, PlanEdits.MaxSeconds) || !Within(item.Metres, 1, PlanEdits.MaxMetres)
                    || !Within(item.Rest, 0, PlanEdits.MaxRest)
                    || (item.Format is not null && !BlockFormats.All.Contains(item.Format)) || !Within(item.Minutes, 1, TimedBlocks.MaxMinutes))
                {
                    return (null, BadNumbers);
                }

                var (low, high) = (item.RepMin ?? item.RepMax, item.RepMax ?? item.RepMin);
                exercises.Add(item with
                {
                    Written = Cut(Collapse(item.Written)),
                    ExerciseId = item.ExerciseId is { Length: > 0 } ? item.ExerciseId : null,
                    RepMin = low is { } a && high is { } b ? Math.Min(a, b) : null,
                    RepMax = low is { } c && high is { } d ? Math.Max(c, d) : null,
                });
            }

            if (exercises.Count > settings.MaxExercises)
            {
                return (null, BadNumbers);
            }

            var minutes = workout.Minutes is { } given ? Math.Clamp(given, 1, MaxMinutes) : (int?)null;
            workouts.Add(new ImportedWorkout(Cut(Collapse(workout.Name)) is { Length: > 0 } named ? Cut(named, PlanEdits.MaxName) : $"Workout {(char)('A' + workouts.Count)}", exercises, minutes));
        }

        if (workouts.Count == 0)
        {
            return (null, NoWorkouts);
        }

        if (workouts.Count > settings.MaxWorkouts)
        {
            return (null, BadNumbers);
        }

        var notKept = (draft.NotKept ?? [])
            .Where(item => NotKeptKinds.All.Contains(item.Kind ?? "") && !string.IsNullOrWhiteSpace(item.Words))
            .Select(item => new NotKept(item.Kind, Cut(Collapse(item.Words))))
            .Take(MaxNotKept)
            .ToList();

        // Weeks are a Cardio plan's: any other kind's are dropped.
        List<WrittenWeek>? weeks = null;
        if (draft.Kind == PlanKinds.Cardio && draft.Weeks is { Count: > 0 } read)
        {
            if (read.Count > settings.MaxWeeks)
            {
                return (null, BadWeeks);
            }

            weeks = [];
            foreach (var week in read)
            {
                if (week?.Runs is not { } runs || runs.Count != workouts.Count)
                {
                    return (null, BadWeeks);
                }

                var tidied = new List<WrittenRun>(runs.Count);
                foreach (var run in runs)
                {
                    if (Run(run) is not { } kept)
                    {
                        return (null, BadWeeks);
                    }

                    tidied.Add(kept);
                }

                weeks.Add(new WrittenWeek(tidied, week.Easier));
            }
        }

        if (weeks is not null && !Within(draft.WarmUp, 0, MaxWarmUp))
        {
            return (null, BadWeeks);
        }

        var warmUp = weeks is not null && draft.WarmUp is > 0 ? draft.WarmUp : null;
        return (new ImportDraft(draft.Kind!, name, days, workouts, notKept, weeks, warmUp), null);
    }

    /// <summary>
    /// A week's run tidied, or null when it can't be done: it has a time, a distance or runs and walks, each within what
    /// a session holds, and its words cut to <see cref="MaxWords"/>.
    /// </summary>
    public static WrittenRun? Run(WrittenRun? run)
    {
        if (run is null || !Within(run.Minutes, 1, MaxMinutes) || !Within(run.Reps, 1, MaxRunReps)
            || !Piece(run.On) || (run.Off is not null && !Piece(run.Off)) || run.Km is <= 0 or > MaxKm
            || run.Parts is { Count: > MaxParts } || run.Parts?.Any(part => part is null || !Piece(part.Run) || (part.Walk is not null && !Piece(part.Walk))) == true)
        {
            return null;
        }

        var parts = run.Parts is { Count: > 0 } given ? given : null;
        var words = Cut(Collapse(run.Words)) is { Length: > 0 } said ? said : null;
        var tidied = run with { Parts = parts, Words = words, Km = run.Km is { } km ? Math.Round(km, 1) : null };
        var main = RunWeeks.MainMinutes(tidied);
        return main is >= 1 and <= MaxMinutes ? tidied : null;
    }

    private static bool Piece(decimal? minutes) => minutes is null || (minutes > 0 && minutes <= MaxPiece);

    /// <summary>
    /// The goal a plan of <paramref name="kind"/> grows by: Hybrid's is Hyrox's, Cardio's and Mobility's fitness; a Gym
    /// plan is for strength when <see cref="ImportSettings.StrengthShare"/> of its exercises with reps top out at
    /// <see cref="ImportSettings.StrengthReps"/> or fewer, else for muscle.
    /// </summary>
    public static string GoalOf(string kind, IReadOnlyList<ImportedWorkout> workouts, ImportSettings settings)
    {
        if (kind == PlanKinds.Hybrid)
        {
            return PlanGoals.Hyrox;
        }

        if (PlanKinds.Scratch(kind))
        {
            return PlanGoals.Fitness;
        }

        var tops = workouts.SelectMany(item => item.Exercises).Where(Kept).Select(item => item.RepMax).OfType<int>().ToList();
        return tops.Count > 0 && tops.Count(top => top <= settings.StrengthReps) >= tops.Count * settings.StrengthShare ? PlanGoals.Strength : PlanGoals.Muscle;
    }

    /// <summary>
    /// The numbers an exercise takes in a plan, by what it's measured in, as plan edits keep them: reps for a lift (the
    /// usual <see cref="ImportSettings.Reps"/> when the plan says AMRAP), seconds for a hold, a distance or nothing for
    /// a run or a carry. A pick on the check page can change the exercise, so the numbers follow the pick.
    /// </summary>
    public static (int? Low, int? High, int? Seconds, int? Metres) Shape(ImportedExercise item, Exercise exercise, ImportSettings settings) =>
        exercise.Measure switch
        {
            ExerciseMeasure.Time => (null, null, Math.Clamp(item.Seconds ?? settings.HoldSeconds, PlanEdits.MinSeconds, PlanEdits.MaxSeconds), null),
            ExerciseMeasure.DistanceTime or ExerciseMeasure.WeightDistance => (null, null, null, item.Metres),
            _ => (item.RepMin ?? item.RepMax ?? settings.Reps[0], item.RepMax ?? item.RepMin ?? settings.Reps[^1], null, null),
        };

    /// <summary>The days a plan starts on: the days it names when there are as many as workouts or more, else the usual ones.</summary>
    public static IReadOnlyList<int> DaysOf(ImportDraft draft, ImportSettings settings) =>
        draft.Weekdays.Count > 0 ? draft.Weekdays : settings.DaysFor(draft.Workouts.Count);

    /// <summary>
    /// The draft as a written plan and its workouts, the shape the library starts and fits from. An exercise is in the
    /// plan once it has a library id and isn't left out; a superset joins only one that's in. A rest the plan doesn't
    /// give is the generator's. A Cardio plan logs the session, and one with weeks follows them: each workout gets its
    /// session each week (<see cref="RunWeeks.Targets"/>) and week 1's time. A plan saved from a share link keeps the
    /// sharer's <paramref name="goal"/> and <paramref name="priorities"/>; any other's goal comes from its reps.
    /// </summary>
    public static (WrittenPlan Plan, IReadOnlyList<PlanWorkout> Workouts) Written(ImportDraft draft, ExerciseLibrary library, ImportSettings settings, string? goal = null, IReadOnlyList<string>? priorities = null)
    {
        goal ??= GoalOf(draft.Kind, draft.Workouts, settings);
        var scratch = PlanKinds.Scratch(draft.Kind);
        var workouts = new List<PlanWorkout>(draft.Workouts.Count);
        foreach (var workout in draft.Workouts)
        {
            var exercises = new List<PlanExercise>();
            foreach (var item in workout.Exercises.Where(Kept))
            {
                var exercise = library.Find(item.ExerciseId!)!;
                var rest = item.Rest ?? PlanLibrary.RestOf(exercise, goal, exercises.Count == 0);
                var (low, high, seconds, metres) = Shape(item, exercise, settings);
                exercises.Add(new PlanExercise(exercise.Id, item.Sets, low, high, seconds, rest, metres, item.Superset && exercises.Count > 0, item.Format, item.Minutes));
            }

            // A Gym or Hybrid workout with nothing from the library isn't in the plan until one is picked.
            if (exercises.Count == 0 && !scratch)
            {
                continue;
            }

            var minutes = exercises.Count == 0 || scratch
                ? workout.Minutes ?? (exercises.Count == 0 ? SessionMinutes : PlanGenerator.Minutes(exercises, SessionMinutes))
                : workout.Minutes ?? PlanGenerator.Minutes(exercises, PlanLibrary.Default.Minutes);
            workouts.Add(new PlanWorkout(Guid.Empty, workout.Name, minutes, exercises));
        }

        var days = DaysOf(draft, settings);
        var weeks = draft.Kind == PlanKinds.Cardio && draft.Weeks is { Count: > 0 } given && given.All(week => week.Runs.Count == workouts.Count) ? given : null;
        var plan = new WrittenPlan(
            "",
            draft.Kind,
            draft.Name,
            goal,
            "",
            days.Count,
            days,
            workouts.Count == 0 ? SessionMinutes : workouts.Max(item => item.Minutes),
            "",
            "",
            [],
            priorities is { Count: > 0 } ? priorities : null,
            draft.Kind == PlanKinds.Cardio ? PlanLogs.Session : PlanLogs.Sets,
            weeks,
            weeks is null ? null : draft.WarmUp);
        if (weeks is not null)
        {
            workouts = [.. workouts.Select((item, at) => RunWeeks.Targets(plan, at) is { } targets
                ? item with { Minutes = targets[0].Minutes, Weeks = targets }
                : item)];
            plan = plan with { Minutes = workouts.Max(item => item.Minutes) };
        }

        return (plan, workouts);
    }

    /// <summary>
    /// The draft fitted to <paramref name="you"/>: your kit and Go easy on swap what they must, as for a library plan,
    /// and nothing is cut for time. Not <paramref name="fitted"/> (made from your workouts): as it is.
    /// </summary>
    public static ImportFit Fit(ImportDraft draft, bool fitted, TrainingSettings you, ExerciseLibrary library, TrainingNumbers numbers, string? goal = null, IReadOnlyList<string>? priorities = null)
    {
        var (plan, workouts) = Written(draft, library, numbers.Imports, goal, priorities);
        var fit = workouts.Count == 0 ? new LibraryFit([], [], 0, [])
            : fitted ? PlanLibrary.Fit(plan, workouts, you, library, numbers.Life, cutToTime: false)
            : new LibraryFit(workouts, [], plan.Minutes, []);
        return new ImportFit(plan.Goal, fit.Minutes, plan.Sample, fit);
    }

    /// <summary>
    /// A shared plan (<see cref="PlanShares.Content"/>) as a draft to save under Imported: each exercise written as the
    /// library names it, with its sets, reps, rest and any block on the clock; a session's minutes kept; a Cardio
    /// plan's weeks and warm-up walk kept.
    /// </summary>
    public static ImportDraft DraftOf(WrittenPlan plan, IReadOnlyList<PlanWorkout> workouts, ExerciseLibrary library)
    {
        var weeks = plan.Kind == PlanKinds.Cardio ? RunWeeks.Written(workouts) : null;
        return Shared(plan, workouts, library) with { Weeks = weeks?.Weeks, WarmUp = weeks?.WarmUp };
    }

    private static ImportDraft Shared(WrittenPlan plan, IReadOnlyList<PlanWorkout> workouts, ExerciseLibrary library) => new(
        plan.Kind,
        Cut(Collapse(plan.Name), PlanEdits.MaxName),
        plan.Sample,
        [.. workouts.Select(workout => new ImportedWorkout(
            workout.Name,
            [.. workout.Exercises.Select(item => new ImportedExercise(
                library.Find(item.ExerciseId)?.Name ?? item.ExerciseId,
                item.ExerciseId,
                item.Sets,
                item.RepMin,
                item.RepMax,
                item.Seconds,
                item.Metres,
                item.RestSeconds,
                item.Superset,
                Format: item.Format,
                Minutes: item.Minutes))],
            workout.Exercises.Count == 0 || PlanKinds.Scratch(plan.Kind) ? workout.SessionMinutes ?? workout.Minutes : null))],
        []);

    /// <summary>Whether the draft has a workout to start: a Cardio or Mobility session, or a library exercise in one.</summary>
    public static bool Usable(ImportDraft draft) =>
        PlanKinds.Scratch(draft.Kind) ? draft.Workouts.Count > 0 : draft.Workouts.Any(workout => workout.Exercises.Any(Kept));

    public const string NothingKept = "None of its exercises are in the plan yet. Pick one from the library for a workout.";

    /// <summary>In the plan: a library exercise that isn't left out.</summary>
    public static bool Kept(ImportedExercise item) => item.ExerciseId is { Length: > 0 } && !item.Out;

    private static bool Within(int? value, int low, int high) => value is null || (value >= low && value <= high);

    private static string Collapse(string? text) => string.Join(' ', (text ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));

    private static string Cut(string text, int max = MaxWords) => text.Length <= max ? text : text[..max].TrimEnd();
}
