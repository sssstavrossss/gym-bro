namespace GymBro.Api.Training;

/// <summary>A priority's kind: an area of the body, a group of muscles or one muscle.</summary>
public static class PriorityKinds
{
    public const string Area = "area";
    public const string Group = "group";
    public const string Muscle = "muscle";

    /// <summary>Biggest first: a bigger pick takes in a smaller one inside it.</summary>
    public static readonly IReadOnlyList<string> All = [Area, Group, Muscle];
}

/// <summary>One pick, stored as "group:chest".</summary>
public sealed record Priority(string Kind, string Id)
{
    public override string ToString() => $"{Kind}:{Id}";
}

/// <summary>
/// What a plan grows first (docs/training.md → Plans that grow): Balanced (none), or up to 1 area, 2 groups and 4
/// muscles from <c>shared/training-numbers.json</c> → <c>priorities</c>, which the app reads too.
/// </summary>
public static class Priorities
{
    public const string BadPick = "Pick priorities from the lists: an area, a group or a muscle.";
    public const string Everything = "Those priorities cover every muscle: that's Balanced.";

    /// <summary>"Priorities are up to 1 area, 2 groups and 4 muscles."</summary>
    public static string TooMany(PrioritySettings settings)
    {
        string Count(string kind, string one, string many) => settings.Limits.GetValueOrDefault(kind) is var n && n == 1 ? $"1 {one}" : $"{n} {many}";
        return $"Priorities are up to {Count(PriorityKinds.Area, "area", "areas")}, {Count(PriorityKinds.Group, "group", "groups")} and {Count(PriorityKinds.Muscle, "muscle", "muscles")}.";
    }

    private static IReadOnlyList<PriorityPick> ListOf(string kind, PrioritySettings settings) => kind switch
    {
        PriorityKinds.Area => settings.Areas,
        PriorityKinds.Group => settings.Groups,
        _ => settings.Muscles,
    };

    /// <summary>"group:chest" as a pick, or null when it isn't one of the lists'.</summary>
    public static Priority? Parse(string? value, PrioritySettings? settings = null)
    {
        settings ??= TrainingNumbers.Current.Priorities;
        var parts = (value ?? "").Trim().Split(':');
        if (parts.Length != 2 || !PriorityKinds.All.Contains(parts[0]) || ListOf(parts[0], settings).All(item => item.Id != parts[1]))
        {
            return null;
        }

        return new Priority(parts[0], parts[1]);
    }

    /// <summary>The pick's muscles, as the muscle list's ids ("back", "abs").</summary>
    public static IReadOnlyList<string> MusclesOf(Priority pick, PrioritySettings? settings = null)
    {
        settings ??= TrainingNumbers.Current.Priorities;
        return pick.Kind == PriorityKinds.Muscle ? [pick.Id] : ListOf(pick.Kind, settings).First(item => item.Id == pick.Id).Muscles;
    }

    /// <summary>A priority muscle's muscles in the exercise library ("back" is the lats and the middle back).</summary>
    public static IReadOnlyList<string> LibraryMuscles(string muscle, PrioritySettings? settings = null) =>
        (settings ?? TrainingNumbers.Current.Priorities).Muscles.FirstOrDefault(item => item.Id == muscle)?.Muscles ?? [];

    /// <summary>The priority muscle a library muscle counts for, or null for one no list has (the neck).</summary>
    public static string? MuscleOf(string libraryMuscle, PrioritySettings? settings = null) =>
        (settings ?? TrainingNumbers.Current.Priorities).Muscles.FirstOrDefault(item => item.Muscles.Contains(libraryMuscle))?.Id;

    /// <summary>
    /// The picks tidied, or the first thing wrong. A pick inside a bigger one (Chest with Upper body picked) is left
    /// out, as the app shows it. More than the limit of a kind, or picks that cover every muscle, are refused.
    /// </summary>
    public static (List<string>? Picks, string? Error) Check(IEnumerable<string>? values, PrioritySettings? settings = null)
    {
        settings ??= TrainingNumbers.Current.Priorities;
        var picks = new List<Priority>();
        foreach (var value in values ?? [])
        {
            var pick = Parse(value, settings);
            if (pick is null)
            {
                return (null, BadPick);
            }

            if (!picks.Contains(pick))
            {
                picks.Add(pick);
            }
        }

        int Rank(Priority pick) => PriorityKinds.All.ToList().IndexOf(pick.Kind);
        var kept = picks
            .Where(pick => !picks.Any(other => Rank(other) < Rank(pick) && MusclesOf(pick, settings).All(MusclesOf(other, settings).Contains)))
            .ToList();
        if (PriorityKinds.All.Any(kind => kept.Count(pick => pick.Kind == kind) > settings.Limits.GetValueOrDefault(kind)))
        {
            return (null, TooMany(settings));
        }

        var covered = kept.SelectMany(pick => MusclesOf(pick, settings)).ToHashSet(StringComparer.Ordinal);
        if (kept.Count > 0 && settings.Muscles.All(item => covered.Contains(item.Id)))
        {
            return (null, Everything);
        }

        return ([.. kept.Select(pick => pick.ToString())], null);
    }
}

/// <summary>
/// The diet as a block goes (<see cref="Growth.DietOf"/>): the phase on its first day (<see cref="DietPhases"/>, null
/// without targets), and the week the steps hold at when a cut began in the block.
/// </summary>
public sealed record BlockDiet(string? AtStart, int? HeldAt);

/// <summary>
/// Plans that grow (docs/training.md → Plans that grow), with fixed rules. An area leans the plan toward it: its
/// muscles get at least the top of the range of sets a week and the others give up sets down to the bottom, so
/// nothing is added. A group or muscle starts at the top of the range too, comes earlier in its workouts, and gains
/// sets at the block's steps (<see cref="StepWeeks"/>). Others give up sets so a workout at its peak still fits the
/// time. Everything it changes is in an exercise's <see cref="PlanExercise.Lean"/>, <see cref="PlanExercise.Grow"/>
/// and <see cref="PlanExercise.Added"/>, so Balanced undoes it. The sets are worked out again from nothing each time,
/// what's brought in only when the answers change: an edit keeps the exercises the person left (<see cref="Apply"/>).
/// </summary>
public static class Growth
{
    private const string Abs = "abs";

    /// <summary>A Gym plan grows; a Hyrox plan's strength days wait for mixing plans (step E).</summary>
    public static bool Applies(string split) => split != Splits.Hyrox;

    /// <summary>
    /// The weeks of a block that add a step: as set, three after a block answered Too easy (1), none after Too much
    /// (10), when the priorities hold at the top of the range.
    /// </summary>
    public static IReadOnlyList<int> StepWeeks(int? lastAnswer, PrioritySettings? settings = null)
    {
        settings ??= TrainingNumbers.Current.Priorities;
        return lastAnswer switch
        {
            1 => settings.EasyStepWeeks,
            10 => settings.HardStepWeeks,
            _ => settings.StepWeeks,
        };
    }

    /// <summary>
    /// Growth follows your diet (docs/training.md → Life events). A block that begins on a cut holds its steps; a cut
    /// that begins in the block holds them where they are (the steps up to the week of the last workout before it); a
    /// block that begins on a gain takes a step more (the first of <see cref="PrioritySettings.GainStepWeeks"/> it
    /// doesn't have), but never after Too much (no steps). <see cref="BlockDiet.Effect"/> says what changed.
    /// </summary>
    public static (IReadOnlyList<int> Steps, string? Effect) DietSteps(IReadOnlyList<int> steps, BlockDiet? diet, PrioritySettings? settings = null)
    {
        settings ??= TrainingNumbers.Current.Priorities;
        if (diet is null || steps.Count == 0)
        {
            return (steps, null);
        }

        if (diet.AtStart == DietPhases.Cut)
        {
            return ([], DietPhases.Cut);
        }

        if (diet.HeldAt is { } week)
        {
            var held = steps.Where(step => step <= week).ToList();
            return (held, held.Count < steps.Count ? DietPhases.Cut : null);
        }

        if (diet.AtStart == DietPhases.Bulk && settings.GainStepWeeks.Where(step => !steps.Contains(step)).Select(step => (int?)step).FirstOrDefault() is { } extra)
        {
            return ([.. steps.Append(extra).Order()], DietPhases.Bulk);
        }

        return (steps, null);
    }

    /// <summary>
    /// The diet as a block goes: the phase on its first workout's day (today before it has one), and with a cut that
    /// began after that, the week of the block's last workout before the cut.
    /// </summary>
    public static BlockDiet DietOf(IReadOnlyList<DietPhase> phases, IReadOnlyList<(DateOnly Date, int Week)> block, DateOnly today)
    {
        var start = block.Count > 0 ? block.Min(row => row.Date) : today;
        var atStart = phases.FirstOrDefault(phase => phase.From <= start && start <= phase.To)?.Kind;
        if (atStart == DietPhases.Cut)
        {
            return new BlockDiet(atStart, null);
        }

        var cut = phases.Where(phase => phase.Kind == DietPhases.Cut && phase.From > start && phase.From <= today).Select(phase => (DateOnly?)phase.From).Min();
        return cut is { } from
            ? new BlockDiet(atStart, block.Where(row => row.Date < from).Select(row => (int?)row.Week).Max() ?? 1)
            : new BlockDiet(atStart, null);
    }

    /// <summary>
    /// An exercise's working sets in a week of the block: half in a lighter week, else its base and a step for each
    /// step week reached, never past the peak (or its base, if that's higher).
    /// </summary>
    public static int SetsFor(PlanExercise exercise, int week, IReadOnlyList<int> stepWeeks, bool lighter, PrioritySettings? settings = null)
    {
        settings ??= TrainingNumbers.Current.Priorities;
        if (lighter)
        {
            return Math.Max(1, (int)Math.Ceiling(exercise.Base / 2.0));
        }

        var steps = stepWeeks.Count(step => week >= step);
        return exercise.Grow > 0 ? Math.Min(Math.Max(exercise.Base, settings.PeakMax), exercise.Base + exercise.Grow * steps) : exercise.Base;
    }

    /// <summary>
    /// A workout's working sets in a week of the block, exercise by exercise, as the app's `workoutSets` counts them
    /// (lib/plan.ts; both follow shared/plan-sets.cases.json). An EMOM has a round each minute, so its exercises get a
    /// set for each, whatever the plan's count or the week.
    /// </summary>
    public static IReadOnlyList<int> WorkoutSets(IReadOnlyList<PlanExercise> exercises, int week, IReadOnlyList<int> stepWeeks, bool lighter, PrioritySettings? settings = null)
    {
        PlanExercise? lead = null;
        var sets = new List<int>(exercises.Count);
        foreach (var exercise in exercises)
        {
            lead = exercise.Superset ? lead : exercise;
            sets.Add(lead?.Format == BlockFormats.Emom ? Math.Max(1, lead.Minutes ?? BlockFormats.EmomMinutes) : SetsFor(exercise, week, stepWeeks, lighter, settings));
        }

        return sets;
    }

    /// <summary>The priority muscles a plan's picks grow, step by step (groups and muscles), and the area's.</summary>
    public static (HashSet<string> Steps, HashSet<string> Area) MusclesOf(IReadOnlyList<string>? picks, PrioritySettings? settings = null)
    {
        settings ??= TrainingNumbers.Current.Priorities;
        var steps = new HashSet<string>(StringComparer.Ordinal);
        var area = new HashSet<string>(StringComparer.Ordinal);
        foreach (var pick in (picks ?? []).Select(value => Priorities.Parse(value, settings)).OfType<Priority>())
        {
            (pick.Kind == PriorityKinds.Area ? area : steps).UnionWith(Priorities.MusclesOf(pick, settings));
        }

        area.ExceptWith(steps);
        return (steps, area);
    }

    /// <summary>The plan's workouts with nothing from priorities, their time estimated again: what Balanced is.</summary>
    public static IReadOnlyList<PlanWorkout> Strip(IReadOnlyList<PlanWorkout> workouts, int planMinutes) =>
        [.. workouts.Select(workout =>
        {
            if (!workout.Exercises.Any(item => item.Lean != 0 || item.Grow != 0 || item.Added || item.RestCut != 0))
            {
                return workout;
            }

            List<PlanExercise> exercises = [.. workout.Exercises.Where(item => !item.Added).Select(Made)];
            return workout with { Exercises = exercises, Minutes = PlanGenerator.Minutes(exercises, planMinutes) };
        })];

    /// <summary>An exercise as made: without what the priorities did to its sets and rest.</summary>
    public static PlanExercise Made(PlanExercise item) => item with { Lean = 0, Grow = 0, RestSeconds = item.RestSeconds + item.RestCut, RestCut = 0 };

    /// <summary>
    /// An exercise a priority brought in as the person's own, once they changed it, with <paramref name="lean"/> sets more
    /// or fewer than made.
    /// </summary>
    private static PlanExercise Own(PlanExercise item, int lean) => item with { Added = false, GoesWith = null, Sets = Math.Max(1, item.Sets + lean), Lean = 0 };

    /// <summary>One that came in with fewer sets than made keeps the sets it shows. What was added on top is worked out again.</summary>
    public static PlanExercise Own(PlanExercise item) => Own(item, Math.Min(0, item.Lean));

    /// <summary>An exercise a priority brought in before, as made, and its place in the workout.</summary>
    private sealed record BroughtIn(int At, PlanExercise Exercise);

    /// <summary>
    /// The workouts after an edit, as the person left them: an exercise a priority brought in that isn't as it was in
    /// <paramref name="before"/> is their own now. <c>Had</c> is what the priorities may bring in, workout by workout: only
    /// what they had there and the person left as it was, or anything (null) in a new or until now empty one, and
    /// everywhere without <paramref name="before"/>.
    /// </summary>
    private static (IReadOnlyList<PlanWorkout> Workouts, IReadOnlyList<IReadOnlyList<BroughtIn>?> Had) Settle(
        IReadOnlyList<PlanWorkout> workouts, IReadOnlyList<PlanWorkout>? before, int planMinutes)
    {
        if (before is null)
        {
            return (workouts, new IReadOnlyList<BroughtIn>?[workouts.Count]);
        }

        var settled = new List<PlanWorkout>();
        var had = new List<IReadOnlyList<BroughtIn>?>();
        foreach (var workout in workouts)
        {
            var was = before.FirstOrDefault(item => item.Id == workout.Id)?.Exercises ?? [];
            var left = new List<BroughtIn>();
            var exercises = new List<PlanExercise>();
            foreach (var (item, next) in workout.Exercises.Zip(workout.Exercises.Skip(1).Append(null)))
            {
                if (!item.Added)
                {
                    exercises.Add(item);
                    continue;
                }

                // The person's own one of the same exercise takes its place.
                if (workout.Exercises.Any(other => !other.Added && other.ExerciseId == item.ExerciseId))
                {
                    continue;
                }

                var old = was.FirstOrDefault(other => other.Added && other.ExerciseId == item.ExerciseId);
                var grouped = item.Superset || next is { Superset: true };
                if (old is not null && !grouped && Made(old) == Made(item) with { GoesWith = old.GoesWith })
                {
                    left.Add(new BroughtIn(exercises.Count, Made(old)));
                    exercises.Add(item);
                }
                else
                {
                    // The priorities don't change the sets in a superset, so it goes in with all it shows.
                    var lean = old?.Lean ?? 0;
                    exercises.Add(Own(item, grouped ? lean : Math.Min(0, lean)));
                }
            }

            settled.Add(exercises.SequenceEqual(workout.Exercises) ? workout : workout with { Exercises = exercises, Minutes = PlanGenerator.Minutes(exercises, planMinutes) });
            had.Add(was.Count == 0 ? null : left);
        }

        return (settled, had);
    }

    /// <summary>
    /// The workouts after a change that can be undone: what a priority brought in that wasn't there
    /// <paramref name="before"/> it goes with <paramref name="change"/> (<see cref="PlanExercise.GoesWith"/>).
    /// </summary>
    public static IReadOnlyList<PlanWorkout> Tied(IReadOnlyList<PlanWorkout> workouts, IReadOnlyList<PlanWorkout> before, string change) =>
        [.. workouts.Select(workout =>
        {
            var was = before.FirstOrDefault(item => item.Id == workout.Id)?.Exercises.Where(item => item.Added).Select(item => item.ExerciseId).ToList() ?? [];
            return workout with { Exercises = [.. workout.Exercises.Select(item => item.Added && !was.Contains(item.ExerciseId) ? item with { GoesWith = change } : item)] };
        })];

    /// <summary>The workouts without what only came in because of <paramref name="change"/>, now that it's undone.</summary>
    public static IReadOnlyList<PlanWorkout> Without(IReadOnlyList<PlanWorkout> workouts, string change, PlanAnswers answers, ExerciseLibrary library) =>
        [.. workouts.Select(workout =>
        {
            List<PlanExercise> exercises = [.. workout.Exercises.Where(item => !item.Added || item.GoesWith != change)];
            return exercises.Count == workout.Exercises.Count
                ? workout
                : Mobility.Attach(workout with { Exercises = exercises, Minutes = PlanGenerator.Minutes(exercises, answers.Minutes) }, answers, library);
        })];

    /// <summary>The workouts with what came in because of <paramref name="change"/> the plan's own, now that it can't be undone.</summary>
    public static IReadOnlyList<PlanWorkout> Untied(IReadOnlyList<PlanWorkout> workouts, string change) =>
        [.. workouts.Select(workout => workout with { Exercises = [.. workout.Exercises.Select(item => item.GoesWith == change ? item with { GoesWith = null } : item)] })];

    /// <summary>
    /// The growing muscles an edit left with nothing that trains them as a main muscle, each with the change what trained
    /// it goes with (<see cref="PlanExercise.GoesWith"/>), or null. None without <paramref name="before"/>.
    /// </summary>
    private static Dictionary<string, string?> Lost(
        IReadOnlyList<PlanWorkout> workouts, IReadOnlyList<PlanWorkout>? before, IReadOnlyList<string>? picks, ExerciseLibrary library, PrioritySettings settings)
    {
        if (before is null)
        {
            return [];
        }

        var tied = before.SelectMany(item => item.Exercises).Where(item => item.GoesWith is not null).ToList();
        return Unmet(workouts, picks, library, settings).Except(Unmet(before, picks, library, settings)).ToDictionary(
            muscle => muscle,
            muscle => tied.FirstOrDefault(item => library.Find(item.ExerciseId)?.PrimaryMuscles.Intersect(Priorities.LibraryMuscles(muscle, settings)).Any() == true)?.GoesWith);
    }

    /// <summary>
    /// A group's or muscle's muscles with nothing in the plan that trains them as a main muscle, even after trying to
    /// bring an exercise in: the kit or a go-easy area leaves none (traps with only your body weight), or no workout
    /// has the time. An area only leans, so its muscles aren't listed.
    /// </summary>
    public static IReadOnlyList<string> Unmet(IReadOnlyList<PlanWorkout> workouts, IReadOnlyList<string>? picks, ExerciseLibrary library, PrioritySettings? settings = null)
    {
        settings ??= TrainingNumbers.Current.Priorities;
        var (steps, _) = MusclesOf(picks, settings);
        var trained = workouts.SelectMany(item => item.Exercises)
            .SelectMany(item => library.Find(item.ExerciseId)?.PrimaryMuscles ?? [])
            .Select(muscle => Priorities.MuscleOf(muscle, settings))
            .OfType<string>()
            .ToHashSet(StringComparer.Ordinal);
        return [.. settings.Muscles.Select(item => item.Id).Where(muscle => steps.Contains(muscle) && !trained.Contains(muscle))];
    }

    /// <summary>The slot an exercise comes from when a priority muscle has none in the plan.</summary>
    private static Slot? SlotFor(string muscle) => muscle switch
    {
        "chest" => Slot.ChestIsolation,
        "back" => Slot.VerticalPull,
        "traps" => Slot.Traps,
        "shoulders" => Slot.SideDelts,
        "biceps" => Slot.Biceps,
        "triceps" => Slot.Triceps,
        "forearms" => Slot.Forearms,
        Abs => Slot.Core,
        "quads" => Slot.QuadIsolation,
        "hamstrings" => Slot.HamstringIsolation,
        "glutes" => Slot.Glutes,
        "calves" => Slot.Calves,
        "lower-back" => Slot.LowerBack,
        _ => null,
    };

    /// <summary>
    /// The workouts as the priorities make them. <paramref name="answers"/> gives the picks, the days (how often each
    /// workout comes round in a week), the time, the experience (the range of sets a week) and the kit and go-easy
    /// areas, for an exercise brought in. A workout keeps to the plan's time at its peak week: others give up sets
    /// first, and a priority takes only what fits.
    /// </summary>
    /// <param name="before">
    /// The plan an edit was made to: the exercises stay the ones the edit left, and a new one comes in only for a muscle
    /// it took the last one from. Null when the answers changed: every exercise a priority brings in is chosen again.
    /// </param>
    public static IReadOnlyList<PlanWorkout> Apply(
        IReadOnlyList<PlanWorkout> workouts, PlanAnswers answers, ExerciseLibrary library, IReadOnlyList<PlanWorkout>? before, PrioritySettings? settings = null)
    {
        settings ??= TrainingNumbers.Current.Priorities;
        var (settled, had) = Settle(workouts, before, answers.Minutes);
        var stripped = Strip(settled, answers.Minutes);
        var (steps, area) = MusclesOf(answers.Priorities, settings);
        if (!Applies(answers.Split) || (steps.Count == 0 && area.Count == 0) || settled.All(item => item.Exercises.Count == 0))
        {
            return stripped;
        }

        var aim = MuscleVolume.TargetFor(answers.Experience);
        var plan = new Shaping(stripped, had, Lost(settled, before, answers.Priorities, library, settings), answers, library, settings, steps, area, aim.Low);
        // An area leans: the others give up sets toward the bottom of the range, which also makes time.
        if (area.Count > 0)
        {
            plan.Lower();
        }

        var ungrown = plan.Now();

        // Growing comes first: a group or muscle with no exercise brings one in, then gets its steps.
        var priority = settings.Muscles.Select(item => item.Id).Where(id => steps.Contains(id) || area.Contains(id)).ToList();
        foreach (var muscle in priority.Where(steps.Contains))
        {
            plan.Ensure(muscle);
        }

        plan.Steps();
        // Then every priority muscle tops up toward the top of the range, as the time allows, and what that brought
        // in gets its steps too.
        plan.Raise(priority, aim.High);
        plan.PutBack();
        plan.Steps();

        plan.Place();
        plan.Fit();
        plan.GiveBack(ungrown);
        plan.Reorder();
        plan.Refill();
        return plan.Result();
    }

    /// <summary>The workouts being shaped, with what each exercise trains.</summary>
    private sealed class Shaping
    {
        private readonly List<PlanWorkout> workouts;
        private readonly List<List<PlanExercise>> exercises;
        private readonly IReadOnlyList<IReadOnlyList<BroughtIn>?> had;
        private readonly IReadOnlyDictionary<string, string?> lost;
        private readonly HashSet<int> changed = [];
        private readonly PlanAnswers answers;
        private readonly ExerciseLibrary library;
        private readonly PrioritySettings settings;
        private readonly HashSet<string> steps;
        private readonly HashSet<string> area;
        private readonly HashSet<string> upper;
        private readonly decimal perWeek;
        private readonly int budget;
        private readonly int stretch;
        private readonly int stepCount;
        private readonly int floor;
        private readonly Dictionary<string, decimal> start;

        /// <summary>A full body plan as the answers make it, when one of its workouts is changed by hand.</summary>
        private readonly IReadOnlyDictionary<Guid, PlanWorkout> made;

        public Shaping(
            IReadOnlyList<PlanWorkout> workouts,
            IReadOnlyList<IReadOnlyList<BroughtIn>?> had,
            IReadOnlyDictionary<string, string?> lost,
            PlanAnswers answers,
            ExerciseLibrary library,
            PrioritySettings settings,
            HashSet<string> steps,
            HashSet<string> area,
            int floor)
        {
            this.workouts = [.. workouts];
            exercises = [.. workouts.Select(item => item.Exercises.ToList())];
            this.had = had;
            this.lost = lost;
            this.answers = answers;
            this.library = library;
            this.settings = settings;
            this.steps = steps;
            this.area = area;
            upper = [.. settings.Areas.FirstOrDefault(item => item.Id == "upper")?.Muscles ?? []];
            // How often each workout comes round in a week: four days of Upper A, Lower A, Upper B, Lower B is once.
            perWeek = workouts.Count == 0 ? 0 : (decimal)answers.Weekdays.Count / workouts.Count;
            budget = answers.Minutes * 60;
            // A priority may take a workout a little over its time (60 minutes to 66) once the others gave up what they
            // can; past that it doesn't grow.
            stretch = (int)Math.Round(budget * (1 + settings.OverTime));
            stepCount = settings.StepWeeks.Count;
            this.floor = floor;
            start = settings.Muscles.ToDictionary(item => item.Id, item => Volume(item.Id));
            made = answers.Split == Splits.FullBody && workouts.Any(item => item.Edited)
                ? PlanGenerator.Generate(answers with { Priorities = null }, library, [.. workouts.Select(item => item.Id)]).ToDictionary(item => item.Id)
                : new Dictionary<Guid, PlanWorkout>();
        }

        /// <summary>Every workout's exercises at this moment.</summary>
        public IReadOnlyList<IReadOnlyList<PlanExercise>> Now() => [.. exercises.Select(list => list.ToList())];

        private IReadOnlyList<string> Primary(PlanExercise exercise) => Counts(exercise) ? library.Find(exercise.ExerciseId)?.PrimaryMuscles ?? [] : [];

        private IReadOnlyList<string> Secondary(PlanExercise exercise) => Counts(exercise) ? library.Find(exercise.ExerciseId)?.SecondaryMuscles ?? [] : [];

        /// <summary>Strength work counts toward a muscle's sets; runs, stretches and circuits on the clock don't.</summary>
        private bool Counts(PlanExercise exercise) =>
            exercise.Format is null && exercise.Metres is null && library.Find(exercise.ExerciseId) is { Category: not ("cardio" or "stretching") };

        /// <summary>An exercise the rules may change: strength work, not part of a superset or a circuit.</summary>
        private bool Shapeable(int workout, int index)
        {
            var list = exercises[workout];
            return Counts(list[index]) && !list[index].Superset && !(index + 1 < list.Count && list[index + 1].Superset);
        }

        private bool Trains(PlanExercise exercise, string muscle) => Primary(exercise).Intersect(Priorities.LibraryMuscles(muscle, settings)).Any();

        private IEnumerable<string> Mains(PlanExercise exercise) => Primary(exercise).Select(muscle => Priorities.MuscleOf(muscle, settings)).OfType<string>();

        /// <summary>An exercise for a priority: one of its main muscles is a group's, a muscle's or the area's.</summary>
        private bool ForPriority(PlanExercise exercise) => Mains(exercise).Any(muscle => steps.Contains(muscle) || area.Contains(muscle));

        private bool Isolation(PlanExercise exercise) => library.Find(exercise.ExerciseId)?.Mechanic == "isolation";

        /// <summary>
        /// A priority muscle's sets a week: a set counts in full where it's a main muscle and half where it helps, as
        /// This week counts them; "back" is the most of the lats and the middle back, as the grid shows it.
        /// </summary>
        public decimal Volume(string muscle) => Volume(muscle, exercise => exercise.Base);

        private decimal Volume(string muscle, Func<PlanExercise, int> sets) => Priorities.LibraryMuscles(muscle, settings)
            .Select(name => exercises.Sum(list => list.Sum(exercise =>
                Primary(exercise).Contains(name) ? sets(exercise)
                : Secondary(exercise).Contains(name) ? sets(exercise) / 2m : 0m)) * perWeek)
            .DefaultIfEmpty(0m)
            .Max();

        /// <summary>How much one set less of an exercise takes off a muscle a week: in full as a main muscle, half helping.</summary>
        private decimal Share(PlanExercise exercise, string muscle)
        {
            var names = Priorities.LibraryMuscles(muscle, settings);
            return Primary(exercise).Intersect(names).Any() ? perWeek : Secondary(exercise).Intersect(names).Any() ? perWeek / 2 : 0;
        }

        /// <summary>
        /// One set less of an exercise leaves every other muscle it trains at <paramref name="least"/> sets a week or
        /// more (or where it started, if under): a muscle that isn't a priority gives up sets, but not below that.
        /// </summary>
        private bool Keeps(PlanExercise exercise, int least) => settings.Muscles.All(item =>
            steps.Contains(item.Id) || area.Contains(item.Id)
            || Share(exercise, item.Id) is var share && (share == 0 || Volume(item.Id) - share >= Math.Min(least, start[item.Id])));

        private void Set(int workout, int index, PlanExercise exercise)
        {
            exercises[workout][index] = exercise;
            changed.Add(workout);
        }

        /// <summary>An exercise's sets at the block's last step.</summary>
        private int PeakSets(PlanExercise exercise) =>
            exercise.Grow > 0 ? Math.Min(Math.Max(exercise.Base, settings.PeakMax), exercise.Base + exercise.Grow * stepCount) : exercise.Base;

        /// <summary>A workout's time at its peak week, its warm-up included.</summary>
        private int Peak(int workout) => PlanGenerator.WarmUpFor(answers.Minutes)
            + PlanGenerator.Seconds([.. exercises[workout].Select(item => item with { Lean = item.Lean + PeakSets(item) - item.Base })]);

        private static int SetSeconds(PlanExercise exercise) => PlanGenerator.Work(exercise) + exercise.RestSeconds;

        /// <summary>
        /// The exercises in a workout that give up sets for time: not for a priority, not brought in by one, not the
        /// workout's first (its main lift), above the fewest sets. Isolation and later ones first.
        /// </summary>
        private List<int> Givers(int workout) =>
        [
            .. Enumerable.Range(1, Math.Max(0, exercises[workout].Count - 1))
                .Where(index => Shapeable(workout, index) && !exercises[workout][index].Added && !ForPriority(exercises[workout][index])
                    && exercises[workout][index].Base > settings.MinSets && Keeps(exercises[workout][index], settings.KeepSets))
                .OrderByDescending(index => Isolation(exercises[workout][index]))
                .ThenByDescending(index => exercises[workout][index].Base)
                .ThenByDescending(index => index),
        ];

        /// <summary>
        /// Makes <paramref name="seconds"/> more fit in a workout at its peak: free, or by others giving up sets, then
        /// by every rest in it going <see cref="PrioritySettings.RestCut"/> shorter, and what's still short up to
        /// <see cref="PrioritySettings.OverTime"/> over the time. False, with nothing given up, when even that isn't
        /// enough.
        /// </summary>
        private bool Room(int workout, int seconds)
        {
            if (Peak(workout) + seconds <= budget)
            {
                return true;
            }

            var spare = Givers(workout).Sum(index => (exercises[workout][index].Base - settings.MinSets) * SetSeconds(exercises[workout][index]));
            if (Peak(workout) + seconds - spare - RestSaving(workout) > stretch)
            {
                return false;
            }

            while (Peak(workout) + seconds > budget && Givers(workout) is [var index, ..])
            {
                var giver = exercises[workout][index];
                Set(workout, index, giver with { Lean = giver.Lean - 1 });
            }

            if (Peak(workout) + seconds > budget)
            {
                CutRests(workout);
            }

            return true;
        }

        /// <summary>The rests a workout can go shorter: strength work resting past the floor, not cut yet.</summary>
        private IEnumerable<int> Cuttable(int workout) => Enumerable.Range(0, exercises[workout].Count)
            .Where(index => Counts(exercises[workout][index]) && exercises[workout][index].RestCut == 0
                && exercises[workout][index].RestSeconds - settings.RestCut >= settings.RestFloor);

        /// <summary>The time a workout's peak saves with its rests shorter.</summary>
        private int RestSaving(int workout)
        {
            var before = exercises[workout].ToList();
            var peak = Peak(workout);
            foreach (var index in Cuttable(workout).ToList())
            {
                var exercise = exercises[workout][index];
                exercises[workout][index] = exercise with { RestSeconds = exercise.RestSeconds - settings.RestCut, RestCut = settings.RestCut };
            }

            var saved = peak - Peak(workout);
            exercises[workout] = before;
            return saved;
        }

        private void CutRests(int workout)
        {
            foreach (var index in Cuttable(workout).ToList())
            {
                var exercise = exercises[workout][index];
                Set(workout, index, exercise with { RestSeconds = exercise.RestSeconds - settings.RestCut, RestCut = settings.RestCut });
            }
        }

        /// <summary>
        /// A group's or muscle's muscle that no exercise trains as a main one brings one in, if one fits. After an edit a
        /// new one may come into any workout, but only when the edit took the last one.
        /// </summary>
        public void Ensure(string muscle)
        {
            if (!Candidates(muscle).Any() && !Bring(muscle) && lost.ContainsKey(muscle))
            {
                Bring(muscle, anywhere: true);
            }
        }

        private bool Missing(int workout, string exerciseId) => exercises[workout].All(item => item.ExerciseId != exerciseId);

        private PlanExercise WithFewestSets(PlanExercise exercise) => exercise with { Lean = Math.Min(0, settings.MinSets - exercise.Sets) };

        /// <summary>What a workout had from a priority that isn't back in it yet.</summary>
        private IEnumerable<PlanExercise> Waiting(int workout) => (had[workout] ?? []).Select(item => item.Exercise).Where(item => Missing(workout, item.ExerciseId));

        /// <summary>
        /// What a workout had from a priority stays through an edit, also where the rules didn't bring it in again (no
        /// time, or enough sets elsewhere): with its sets where they fit, else with the fewest.
        /// </summary>
        public void PutBack()
        {
            for (var workout = 0; workout < exercises.Count; workout++)
            {
                foreach (var item in Waiting(workout))
                {
                    // Room first: it can put another list in the workout's place.
                    var fits = Room(workout, PlanGenerator.Duration(item));
                    exercises[workout].Add(fits ? item : WithFewestSets(item));
                    changed.Add(workout);
                }
            }
        }

        /// <summary>What a workout had from a priority goes back to its place in it.</summary>
        public void Place()
        {
            for (var workout = 0; workout < exercises.Count; workout++)
            {
                // From the front, so everything before each one's place is there already.
                foreach (var item in had[workout] ?? [])
                {
                    var from = exercises[workout].FindIndex(exercise => exercise.ExerciseId == item.Exercise.ExerciseId);
                    var exercise = exercises[workout][from];
                    exercises[workout].RemoveAt(from);
                    exercises[workout].Insert(item.At, exercise);
                }
            }
        }

        /// <summary>
        /// Tops the muscles up toward <paramref name="target"/> sets a week a set or a step at a time, the one with
        /// the fewest at the last step first, so two priorities share the time.
        /// </summary>
        public void Raise(IReadOnlyList<string> muscles, int target)
        {
            var open = muscles.ToList();
            while (open.Count > 0)
            {
                // By the sets at the last step, so a muscle's steps count as its share.
                var muscle = open.OrderBy(item => Volume(item, PeakSets)).ThenBy(Volume).First();
                if (Volume(muscle) >= target || !RaiseOnce(muscle))
                {
                    open.Remove(muscle);
                }
            }
        }

        /// <summary>
        /// One more set for the muscle: on its exercise with the fewest sets that has the time, leaving a growing
        /// exercise room for its steps; else an exercise brought in where the time allows. False when neither fits.
        /// </summary>
        private bool RaiseOnce(string muscle)
        {
            // A step first, where one fits: growing through the block is the point.
            if (steps.Contains(muscle) && Spots(muscle) is { Count: > 0 } spots)
            {
                var each = Each(spots);
                foreach (var (workout, index) in spots.Where(spot => exercises[spot.Workout][spot.Index].Grow < each))
                {
                    if (StepTo(workout, index, exercises[workout][index].Grow + 1, Math.Max(1, stepCount)))
                    {
                        return true;
                    }
                }
            }

            foreach (var (workout, index) in Candidates(muscle).OrderBy(spot => exercises[spot.Workout][spot.Index].Base).ToList())
            {
                var exercise = exercises[workout][index];
                if (exercise.Base < settings.BaseMax && exercise.Base + 1 + exercise.Grow * stepCount <= Math.Max(settings.PeakMax, exercise.Base + 1)
                    && Room(workout, SetSeconds(exercise)))
                {
                    Set(workout, index, exercise with { Lean = exercise.Lean + 1 });
                    return true;
                }
            }

            return (steps.Contains(muscle) || settings.AreaBrings.Contains(muscle)) && Bring(muscle);
        }

        private IEnumerable<(int Workout, int Index)> Candidates(string muscle) =>
            exercises.SelectMany((list, workout) => list.Select((exercise, index) => (workout, index, exercise)))
                .Where(item => Shapeable(item.workout, item.index) && Trains(item.exercise, muscle))
                .Select(item => (item.workout, item.index));

        /// <summary>
        /// Brings in an exercise for a priority muscle: the first of its slot that fits the kit and the go-easy areas
        /// and isn't in the workout yet, into a workout for the same half of the body (the upper body, or the legs and
        /// trunk: at least a third of its exercises train it, or it's a full body plan's) that has the time. One that doesn't train the muscle yet
        /// comes first, then the most alike, then the shortest; a fly can follow the bench press, but one brought in
        /// for a muscle is enough in a workout. Never the other half's days: no chest work on a leg day. Where its sets
        /// don't fit, it can come in with the fewest. After an edit a workout only gets back what it had, unless
        /// <paramref name="anywhere"/>: then a new one comes in where there's time beside what the workout had, and goes
        /// with what the one before it went with.
        /// </summary>
        private bool Bring(string muscle, bool anywhere = false)
        {
            if (SlotFor(muscle) is not { } slot)
            {
                return false;
            }

            var names = Priorities.LibraryMuscles(muscle, settings);
            var kit = EquipmentPresets.KitOf(answers.Equipment);
            var fitting = CoreExercises.Fitting(slot, kit, answers.GoEasy, answers.Experience, answers.Goal)
                .Where(item => library.Find(item.Id) is { } found && found.PrimaryMuscles.Intersect(names).Any())
                .ToList();
            var half = upper.Contains(muscle);
            // A full body plan's workout changed by hand can be an upper day that ends with planks by now, so abs work doesn't
            // tell which half it's for. It does where the day was made with nothing else for that half.
            bool AbsTell(int workout) => muscle == Abs || !workouts[workout].Edited || !made.TryGetValue(workouts[workout].Id, out var plain)
                || !plain.Exercises.Any(item => Mains(item).Any(main => main != Abs && upper.Contains(main) == half));
            List<string> Telling(int workout, PlanExercise exercise) => [.. Mains(exercise).Where(main => main != Abs || AbsTell(workout))];
            int ForHalf(int workout, IReadOnlyList<PlanExercise> list) => list.Count(item => Telling(workout, item).Any(main => upper.Contains(main) == half));
            // By everything in it, so saving a workout as it is doesn't send what comes in elsewhere.
            int Alike(int workout) => exercises[workout].Count(item => Mains(item).Any(main => upper.Contains(main) == half));
            int Trained(int workout) => exercises[workout].Count(item => Telling(workout, item).Count > 0);
            // A full body plan's workouts are for both halves, also a long one with two leg exercises in seven (#613). One
            // changed by hand can be an upper or a lower day by now: where it was made with two or more for a half, a
            // single one doesn't tell (#618).
            int Enough(int workout) => made.TryGetValue(workouts[workout].Id, out var plain) && workouts[workout].Edited ? Math.Clamp(ForHalf(workout, plain.Exercises), 1, 2) : 1;
            bool Same(int workout) => ForHalf(workout, exercises[workout]) is > 0 and var alike
                && (alike * 3 >= Trained(workout) || (answers.Split == Splits.FullBody && alike >= Enough(workout)));
            foreach (var workout in Enumerable.Range(0, exercises.Count)
                .Where(index => exercises[index].Count > 0 && exercises[index].All(Counts) && Same(index)
                    && !exercises[index].Any(item => item.Added && Trains(item, muscle)))
                .OrderBy(index => exercises[index].Any(item => Trains(item, muscle)))
                .ThenByDescending(Alike)
                .ThenBy(Peak))
            {
                // The plan's other workouts' choice first, so a muscle brought in twice gets the same exercise.
                var choice = !anywhere && had[workout] is not null
                    ? Waiting(workout).FirstOrDefault(item => Trains(item, muscle))
                    : fitting.Where(item => Missing(workout, item.Id))
                        .Select(item => PlanGenerator.Prescribe(library.Find(item.Id)!, PlanGenerator.Compound(slot), false, answers) with { Added = true, GoesWith = lost.GetValueOrDefault(muscle) })
                        .FirstOrDefault();
                if (choice is null)
                {
                    continue;
                }

                var waiting = anywhere ? Waiting(workout).Sum(item => PlanGenerator.Duration(WithFewestSets(item))) : 0;
                foreach (var brought in new[] { choice, WithFewestSets(choice) }.Distinct())
                {
                    if (Room(workout, PlanGenerator.Duration(brought) + waiting))
                    {
                        exercises[workout].Add(brought);
                        changed.Add(workout);
                        return true;
                    }
                }
            }

            return false;
        }

        /// <summary>
        /// An area's lean: an exercise whose main muscles are all outside the priorities gives up a set at a time,
        /// isolation and later ones first, while every muscle it trains stays at the bottom of its range a week or
        /// more (or where it started, if under). A workout's first exercise, its main lift, keeps its sets.
        /// </summary>
        public void Lower()
        {
            bool Other(PlanExercise exercise)
            {
                var mains = Mains(exercise).ToList();
                return mains.Count > 0 && !ForPriority(exercise);
            }

            while (true)
            {
                var pick = exercises.SelectMany((list, workout) => list.Select((exercise, index) => (workout, index, exercise)))
                    .Where(item => item.index > 0 && Shapeable(item.workout, item.index) && Other(item.exercise) && item.exercise.Base > settings.MinSets && Keeps(item.exercise, floor))
                    .OrderByDescending(item => Isolation(item.exercise))
                    .ThenByDescending(item => item.exercise.Base)
                    .ThenByDescending(item => item.index)
                    .Select(item => ((int Workout, int Index)?)(item.workout, item.index))
                    .FirstOrDefault();
                if (pick is not { } spot)
                {
                    return;
                }

                var exercise = exercises[spot.Workout][spot.Index];
                Set(spot.Workout, spot.Index, exercise with { Lean = exercise.Lean - 1 });
            }
        }

        /// <summary>
        /// A group's or muscle's exercises come earlier: straight after the workout's first exercise, and what's joined
        /// to it, in their order. The rest keep their order, supersets and circuits included.
        /// </summary>
        public void Reorder()
        {
            if (steps.Count == 0)
            {
                return;
            }

            for (var workout = 0; workout < exercises.Count; workout++)
            {
                var list = exercises[workout];
                if (list.Count < 3)
                {
                    continue;
                }

                var first = 1 + list.Skip(1).TakeWhile(item => item.Superset).Count();
                var rest = Enumerable.Range(first, list.Count - first).ToList();
                var moving = rest.Where(index => Shapeable(workout, index) && steps.Any(muscle => Trains(list[index], muscle))).ToList();
                var ordered = list.Take(first).Concat(moving.Select(index => list[index])).Concat(rest.Except(moving).Select(index => list[index])).ToList();
                if (!ordered.SequenceEqual(list))
                {
                    exercises[workout] = ordered;
                    changed.Add(workout);
                }
            }
        }

        /// <summary>
        /// A group's or muscle's steps: its first exercise in each workout that trains it gains sets at each step, so
        /// the muscle gains about <see cref="PrioritySettings.StepPerWeek"/> a week, never past the peak. Where the
        /// peak leaves no room, the exercise starts a set lower so it can grow; where the time doesn't, others give up
        /// sets first. A set a step at a time, each muscle in turn, so two priorities share the time.
        /// </summary>
        public void Steps()
        {
            var count = Math.Max(1, stepCount);
            var plans = settings.Muscles.Select(item => item.Id).Where(steps.Contains)
                .Select(Spots)
                .Where(spots => spots.Count > 0)
                .Select(spots => (Spots: spots, Each: Each(spots)))
                .ToList();
            for (var level = 1; level <= plans.Select(item => item.Each).DefaultIfEmpty(0).Max(); level++)
            {
                foreach (var (spots, each) in plans.Where(item => item.Each >= level))
                {
                    foreach (var (workout, index) in spots)
                    {
                        StepTo(workout, index, level, count);
                    }
                }
            }
        }

        /// <summary>Where a muscle steps up: its first exercise in each workout that trains it.</summary>
        private List<(int Workout, int Index)> Spots(string muscle) =>
        [
            .. Enumerable.Range(0, exercises.Count)
                .Select(workout => (Workout: workout, Index: Enumerable.Range(0, exercises[workout].Count)
                    .Where(index => Shapeable(workout, index) && Trains(exercises[workout][index], muscle))
                    .Select(index => (int?)index).FirstOrDefault()))
                .Where(spot => spot.Index is not null)
                .Select(spot => (spot.Workout, spot.Index!.Value)),
        ];

        /// <summary>Sets a step each spot takes, so the muscle gains about <see cref="PrioritySettings.StepPerWeek"/> a week.</summary>
        private int Each(List<(int Workout, int Index)> spots) =>
            Math.Max(1, (int)Math.Round(settings.StepPerWeek / (spots.Count * perWeek), MidpointRounding.AwayFromZero));

        /// <summary>One exercise's step up to <paramref name="grow"/> sets, if the peak and the time leave room.</summary>
        private bool StepTo(int workout, int index, int grow, int count)
        {
            var exercise = exercises[workout][index];
            if (exercise.Grow >= grow)
            {
                return false;
            }

            while ((settings.PeakMax - exercise.Base) / count < grow && exercise.Lean > 0)
            {
                exercise = exercise with { Lean = exercise.Lean - 1 };
            }

            if ((settings.PeakMax - exercise.Base) / count < grow)
            {
                return false;
            }

            var before = exercises[workout][index];
            Set(workout, index, exercise);
            while (!Room(workout, (grow - exercise.Grow) * count * SetSeconds(exercise)))
            {
                // A set the top-up added at the start trades for a step: growing is the point.
                if (exercise.Lean > 0 && exercise.Grow == 0)
                {
                    exercise = exercise with { Lean = exercise.Lean - 1 };
                    Set(workout, index, exercise);
                    continue;
                }

                // No room for this step: the exercise stays as it was.
                Set(workout, index, before);
                return false;
            }

            Set(workout, index, exercise with { Grow = grow });
            return true;
        }

        /// <summary>
        /// Last, each changed workout back within the time at its peak: others give up sets, then, past the little
        /// over a priority may take, a priority's added sets go, the area's first, and then its steps. What's still over
        /// is the person's own.
        /// </summary>
        public void Fit()
        {
            foreach (var workout in changed.ToList())
            {
                while (Peak(workout) > budget)
                {
                    if (Givers(workout) is [var giver, ..])
                    {
                        Set(workout, giver, exercises[workout][giver] with { Lean = exercises[workout][giver].Lean - 1 });
                        continue;
                    }

                    if (Cuttable(workout).Any())
                    {
                        CutRests(workout);
                        continue;
                    }

                    if (Peak(workout) <= stretch)
                    {
                        break;
                    }

                    if (LastWith(workout, item => item.Lean > 0 || (item.Added && item.Base > settings.MinSets)) is { } raised)
                    {
                        Set(workout, raised, exercises[workout][raised] with { Lean = exercises[workout][raised].Lean - 1 });
                    }
                    else if (LastWith(workout, item => item.Grow > 0) is { } growing)
                    {
                        Set(workout, growing, exercises[workout][growing] with { Grow = exercises[workout][growing].Grow - 1 });
                    }
                    else
                    {
                        break;
                    }
                }
            }
        }

        /// <summary>
        /// A workout where nothing came in or grew after all goes back to what it was in <paramref name="ungrown"/>: what
        /// gave up sets or rest for it gave them up for nothing (#616).
        /// </summary>
        public void GiveBack(IReadOnlyList<IReadOnlyList<PlanExercise>> ungrown)
        {
            foreach (var workout in changed.Where(index => !exercises[index].Any(item => item.Added || item.Grow > 0 || item.Lean > 0)).ToList())
            {
                exercises[workout] = [.. ungrown[workout]];
                if (exercises[workout].SequenceEqual(workouts[workout].Exercises))
                {
                    changed.Remove(workout);
                }
            }
        }

        /// <summary>The workout's last exercise that <paramref name="gives"/>, one for a muscle that grows only when no other does.</summary>
        private int? LastWith(int workout, Func<PlanExercise, bool> gives) => Enumerable.Range(0, exercises[workout].Count)
            .Where(index => gives(exercises[workout][index]))
            .OrderBy(index => Mains(exercises[workout][index]).Any(steps.Contains))
            .ThenByDescending(index => index)
            .Select(index => (int?)index)
            .FirstOrDefault();

        /// <summary>
        /// Time a workout still has at its peak goes back: the rests first, when the whole workout then fits its time,
        /// then the sets to what gave them up, a set at a time, main lifts and earlier exercises first: nothing gives up
        /// sets that nothing used. An area's lean stays: it's meant.
        /// </summary>
        public void Refill()
        {
            foreach (var workout in changed.ToList())
            {
                var cut = exercises[workout].ToList();
                for (var index = 0; index < exercises[workout].Count; index++)
                {
                    var exercise = exercises[workout][index];
                    exercises[workout][index] = exercise with { RestSeconds = exercise.RestSeconds + exercise.RestCut, RestCut = 0 };
                }

                if (Peak(workout) > budget)
                {
                    exercises[workout] = cut;
                }
            }

            if (area.Count > 0)
            {
                return;
            }

            foreach (var workout in changed.ToList())
            {
                while (Enumerable.Range(0, exercises[workout].Count)
                    .Where(index => exercises[workout][index].Lean < 0 && Peak(workout) + SetSeconds(exercises[workout][index]) <= budget)
                    .OrderBy(index => Isolation(exercises[workout][index]))
                    .ThenBy(index => index)
                    .Select(index => (int?)index)
                    .FirstOrDefault() is { } index)
                {
                    Set(workout, index, exercises[workout][index] with { Lean = exercises[workout][index].Lean + 1 });
                }
            }
        }

        public IReadOnlyList<PlanWorkout> Result() =>
        [
            .. workouts.Select((workout, index) => changed.Contains(index)
                ? workout with { Exercises = exercises[index], Minutes = PlanGenerator.Minutes(exercises[index], answers.Minutes) }
                : workout),
        ];
    }
}
