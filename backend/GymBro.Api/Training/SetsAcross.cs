namespace GymBro.Api.Training;

/// <summary>Why a muscle is still over the top of its aim after its plan gave way (the app words it).</summary>
public static class AcrossReasons
{
    /// <summary>
    /// A priority in the plan: it keeps its sets. With ids, what's left is the exercises of another muscle that's a
    /// priority.
    /// </summary>
    public const string Priority = "priority";

    /// <summary>
    /// The plan keeps <see cref="PrioritySettings.KeepSets"/> a week, the least a plan keeps for a muscle: it's there,
    /// or a set less would take it under.
    /// </summary>
    public const string Keep = "keep";

    /// <summary>What's left is workouts' first lifts, which keep their sets.</summary>
    public const string First = "first";

    /// <summary>What's left is stations and circuits, runs and carries: the race, never given up.</summary>
    public const string Stations = "stations";

    /// <summary>What's left is half sets where the muscle only helps.</summary>
    public const string Helps = "helps";

    /// <summary>What's left keeps another muscle at its least.</summary>
    public const string Others = "others";
}

/// <summary>A plan as sets across plans read it: its days, its workouts, its experience (the aim) and its priorities.</summary>
public sealed record AcrossPlan(Guid Id, int Days, IReadOnlyList<PlanWorkout> Workouts, string? Experience, IReadOnlyList<string>? Priorities);

/// <summary>
/// A muscle that was over the top of its aim with the other plans: its sets a week in this plan before and after
/// giving way, and the other plans' (all a set in full for a main muscle, half helping). <see cref="Reason"/> says why
/// it's still over (<see cref="AcrossReasons"/>), null when it isn't; <see cref="Ids"/> names the exercises the
/// reason is about (the first lifts, or where it only helps).
/// </summary>
public sealed record AcrossMuscle(string Muscle, decimal Before, decimal Here, decimal There, string? Reason = null, IReadOnlyList<string>? Ids = null);

/// <summary>
/// Sets an exercise gives up each time its workout comes round while the other plans run: <see cref="Sets"/> off its
/// usual sets (all of them when it's left out), for <see cref="Muscle"/>, the muscle it gave them up for first.
/// </summary>
public sealed record AcrossOff(Guid Workout, string ExerciseId, int Sets, string Muscle);

/// <summary>
/// A plan's sets counted across plans (docs/training.md → Plans side by side → Sets counted across plans): the plans
/// it's counted with (the main plan, then any that give way before it), the aim, the muscles that were over the top,
/// and what it gives up. Nothing is stored: it's read again with the plans, so ending the other plan, or making this
/// one main, brings the sets back.
/// </summary>
public sealed record PlanAcross(IReadOnlyList<Guid> With, VolumeTarget Aim, IReadOnlyList<AcrossMuscle> Muscles, IReadOnlyList<AcrossOff> Off);

/// <summary>
/// Sets counted across plans. Each muscle's working sets a week are added up across the running plans, as This week
/// counts them (<see cref="MuscleVolume"/>): every set of lifting and stations, in full for a main muscle and half for
/// a helping one; runs, the row, the SkiErg and stretches don't count. A muscle whose total, rounded, is over the top
/// of the aim makes the plan that gives way give sets up, the plan's usual sets (before the block's steps): the main
/// plan never does, and with more plans each gives way to the ones before it.
/// </summary>
public static class SetsAcross
{
    private const int Guard = 1000;

    /// <summary>A plan's own sets a week for each of the app's muscles, in the list's order: all a set in full for a main muscle, half helping.</summary>
    public static IReadOnlyList<(string Muscle, decimal Sets)> AWeek(IReadOnlyList<PlanWorkout> workouts, int days, ExerciseLibrary library, TrainingNumbers? numbers = null)
    {
        var counted = new Counting(new AcrossPlan(Guid.Empty, days, workouts, null, null), library, numbers ?? TrainingNumbers.Current);
        return [.. counted.Muscles.Select(muscle => (muscle, counted.Volume(muscle, [])))];
    }

    /// <summary>
    /// Every plan's sets across plans, <paramref name="plans"/> in order: the main plan first (it gives nothing), then
    /// the others as they give way. A plan with no counted sets, or with none from the plans before it, has none.
    /// </summary>
    public static IReadOnlyDictionary<Guid, PlanAcross> All(IReadOnlyList<AcrossPlan> plans, ExerciseLibrary library, TrainingNumbers? numbers = null)
    {
        numbers ??= TrainingNumbers.Current;
        var result = new Dictionary<Guid, PlanAcross>();
        var offs = new Dictionary<Guid, IReadOnlyList<AcrossOff>>();
        for (var index = 0; index < plans.Count; index++)
        {
            var plan = plans[index];
            var before = plans.Take(index).ToList();
            var there = new Dictionary<string, decimal>(StringComparer.Ordinal);
            foreach (var other in before)
            {
                var counted = new Counting(other, library, numbers);
                foreach (var muscle in counted.Muscles)
                {
                    there[muscle] = there.GetValueOrDefault(muscle) + counted.Volume(muscle, offs.GetValueOrDefault(other.Id) ?? []);
                }
            }

            if (index == 0 || there.Values.All(value => value <= 0))
            {
                continue;
            }

            var across = GiveWay(plan, before.Select(item => item.Id).ToList(), there, library, numbers);
            if (across is not null)
            {
                result[plan.Id] = across;
                offs[plan.Id] = across.Off;
            }
        }

        return result;
    }

    /// <summary>
    /// One plan giving way to <paramref name="there"/>, the other plans' sets a week per muscle. The muscle most over
    /// first: an exercise working it as a main muscle gives up a set, accessories first (isolation, then the most
    /// sets, then the latest in its workout), never a workout's first exercise, a station or circuit, or a priority's
    /// exercise. Under <see cref="PrioritySettings.MinSets"/> it goes out whole, so one set is never left. Every
    /// muscle the exercise works keeps <see cref="PrioritySettings.KeepSets"/> a week here, or what it had, if less.
    /// Null when the plan counts no sets.
    /// </summary>
    public static PlanAcross? GiveWay(AcrossPlan plan, IReadOnlyList<Guid> with, IReadOnlyDictionary<string, decimal> there, ExerciseLibrary library, TrainingNumbers? numbers = null)
    {
        numbers ??= TrainingNumbers.Current;
        var settings = numbers.Priorities;
        var counting = new Counting(plan, library, numbers);
        if (counting.Muscles.All(muscle => counting.Volume(muscle, []) <= 0))
        {
            return null;
        }

        var aim = MuscleVolume.TargetFor(plan.Experience, numbers.Volume);
        var (steps, area) = Growth.MusclesOf(plan.Priorities, settings);
        var priority = steps.Union(area).ToHashSet(StringComparer.Ordinal);
        var start = counting.Muscles.ToDictionary(muscle => muscle, muscle => counting.Volume(muscle, []), StringComparer.Ordinal);
        decimal There(string muscle) => there.GetValueOrDefault(muscle);
        bool Over(string muscle, decimal here) => here > 0 && Round(here + There(muscle)) > aim.High;

        // Sets off each exercise, by workout and exercise, and the muscle it first gave them up for.
        var off = new Dictionary<(Guid, string), int>();
        var why = new Dictionary<(Guid, string), string>();
        var stuck = new HashSet<string>(StringComparer.Ordinal);
        IReadOnlyList<AcrossOff> Offs() => [.. off.Select(pair => new AcrossOff(pair.Key.Item1, pair.Key.Item2, pair.Value, why[pair.Key]))];
        for (var guard = 0; guard < Guard; guard++)
        {
            var now = Offs();
            var muscle = counting.Muscles
                .Where(item => !stuck.Contains(item) && !priority.Contains(item) && Over(item, counting.Volume(item, now)))
                .OrderByDescending(item => counting.Volume(item, now) + There(item))
                .FirstOrDefault();
            if (muscle is null)
            {
                break;
            }

            var options = new List<(Guid Workout, int Order, int Index, PlanExercise Exercise, int Left, int Step)>();
            foreach (var (workout, order) in plan.Workouts.Select((item, at) => (item, at)))
            {
                for (var index = 1; index < workout.Exercises.Count; index++)
                {
                    var exercise = workout.Exercises[index];
                    if (!counting.CanGive(workout, index) || !counting.Trains(exercise, muscle) || counting.Mains(exercise).Any(priority.Contains))
                    {
                        continue;
                    }

                    var key = (workout.Id, exercise.ExerciseId);
                    var left = exercise.Base - off.GetValueOrDefault(key);
                    if (left <= 0)
                    {
                        continue;
                    }

                    var step = left > settings.MinSets ? 1 : left;
                    var after = now.Where(item => item.Workout != workout.Id || item.ExerciseId != exercise.ExerciseId)
                        .Append(new AcrossOff(workout.Id, exercise.ExerciseId, off.GetValueOrDefault(key) + step, muscle))
                        .ToList();
                    if (counting.Touches(exercise).All(item => counting.Volume(item, after) >= Math.Min(settings.KeepSets, start[item])))
                    {
                        options.Add((workout.Id, order, index, exercise, left, step));
                    }
                }
            }

            if (options.Count == 0)
            {
                stuck.Add(muscle);
                continue;
            }

            var pick = options
                .OrderByDescending(item => counting.Isolation(item.Exercise))
                .ThenByDescending(item => item.Left)
                .ThenByDescending(item => item.Index)
                .ThenByDescending(item => item.Order)
                .First();
            var picked = (pick.Workout, pick.Exercise.ExerciseId);
            off[picked] = off.GetValueOrDefault(picked) + pick.Step;
            why.TryAdd(picked, muscle);
        }

        var given = Offs();
        var muscles = counting.Muscles
            .Where(muscle => start[muscle] > 0 && Round(start[muscle] + There(muscle)) > aim.High)
            .OrderByDescending(muscle => start[muscle] + There(muscle))
            .ThenBy(muscle => counting.Muscles.IndexOf(muscle))
            .Select(muscle =>
            {
                var here = counting.Volume(muscle, given);
                var (reason, ids) = Over(muscle, here) ? Reason(muscle, here, start[muscle], counting, given, priority, settings) : (null, null);
                return new AcrossMuscle(muscle, Round1(start[muscle]), Round1(here), Round1(There(muscle)), reason, ids);
            })
            .ToList();
        return new PlanAcross(with, aim, muscles, given);
    }

    /// <summary>
    /// Why a muscle is still over: a priority; at the least a plan keeps; else what most of what's left is (first
    /// lifts, stations, half sets where it helps, a priority's exercises, exercises whose next set off would take the
    /// muscle under the least a plan keeps, or exercises keeping another muscle at its least).
    /// </summary>
    private static (string Reason, IReadOnlyList<string>? Ids) Reason(string muscle, decimal here, decimal start, Counting counting, IReadOnlyList<AcrossOff> given, IReadOnlySet<string> priority, PrioritySettings settings)
    {
        if (priority.Contains(muscle))
        {
            return (AcrossReasons.Priority, null);
        }

        if (Round(here) <= settings.KeepSets)
        {
            return (AcrossReasons.Keep, null);
        }

        var parts = new Dictionary<string, (decimal Sets, List<string> Ids)>
        {
            [AcrossReasons.First] = (0, []),
            [AcrossReasons.Stations] = (0, []),
            [AcrossReasons.Helps] = (0, []),
            [AcrossReasons.Priority] = (0, []),
            [AcrossReasons.Keep] = (0, []),
            [AcrossReasons.Others] = (0, []),
        };

        // Whether the exercise's next set off would take the muscle under the least the plan keeps.
        bool Floor(PlanWorkout workout, PlanExercise exercise, int left)
        {
            var step = left > settings.MinSets ? 1 : left;
            var after = given.Where(item => item.Workout != workout.Id || item.ExerciseId != exercise.ExerciseId)
                .Append(new AcrossOff(workout.Id, exercise.ExerciseId, exercise.Base - left + step, muscle))
                .ToList();
            return counting.Volume(muscle, after) < Math.Min(settings.KeepSets, start);
        }

        foreach (var workout in counting.Plan.Workouts)
        {
            for (var index = 0; index < workout.Exercises.Count; index++)
            {
                var exercise = workout.Exercises[index];
                var left = exercise.Base - given.Where(item => item.Workout == workout.Id && item.ExerciseId == exercise.ExerciseId).Sum(item => item.Sets);
                var share = counting.Share(exercise, muscle);
                if (left <= 0 || share == 0)
                {
                    continue;
                }

                var kind = !counting.Trains(exercise, muscle) ? AcrossReasons.Helps
                    : !counting.CanGive(workout, index) ? (index == 0 && counting.Counts(exercise) && exercise.Metres is null && !InCircuit(workout, index) ? AcrossReasons.First : AcrossReasons.Stations)
                    : counting.Mains(exercise).Any(priority.Contains) ? AcrossReasons.Priority
                    : Floor(workout, exercise, left) ? AcrossReasons.Keep
                    : AcrossReasons.Others;
                var (sets, ids) = parts[kind];
                if (!ids.Contains(exercise.ExerciseId))
                {
                    ids.Add(exercise.ExerciseId);
                }

                parts[kind] = (sets + left * share, ids);
            }
        }

        var most = parts.OrderByDescending(pair => pair.Value.Sets).First();
        return most.Key == AcrossReasons.Keep ? (most.Key, null) : (most.Key, most.Value.Ids.Count > 0 ? most.Value.Ids : null);
    }

    /// <summary>Part of a circuit: it carries the clock, or follows one that does, in a superset.</summary>
    internal static bool InCircuit(PlanWorkout workout, int index)
    {
        for (var at = index; at >= 0; at--)
        {
            if (workout.Exercises[at].Format is not null)
            {
                return true;
            }

            if (!workout.Exercises[at].Superset)
            {
                return false;
            }
        }

        return false;
    }

    private static int Round(decimal value) => (int)Math.Round(value, MidpointRounding.AwayFromZero);

    private static decimal Round1(decimal value) => Math.Round(value, 1, MidpointRounding.AwayFromZero);

    /// <summary>A plan's exercises as This week counts them, by the app's muscles ("back" is the lats and the middle back).</summary>
    private sealed class Counting(AcrossPlan plan, ExerciseLibrary library, TrainingNumbers numbers)
    {
        private readonly PrioritySettings settings = numbers.Priorities;

        public AcrossPlan Plan { get; } = plan;

        /// <summary>The app's muscles, in the list's order.</summary>
        public List<string> Muscles { get; } = [.. numbers.Priorities.Muscles.Select(item => item.Id)];

        /// <summary>How often each workout comes round in a week: four days of four workouts is once.</summary>
        private decimal PerWeek => Plan.Workouts.Count == 0 ? 0 : (decimal)Plan.Days / Plan.Workouts.Count;

        /// <summary>Lifting and stations count; runs, rows, the SkiErg, stretches and what the library doesn't know don't.</summary>
        public bool Counts(PlanExercise exercise) => library.Find(exercise.ExerciseId) is { Category: not ("cardio" or "stretching") };

        private IReadOnlyList<string> Primary(PlanExercise exercise) => Counts(exercise) ? library.Find(exercise.ExerciseId)!.PrimaryMuscles : [];

        private IReadOnlyList<string> Secondary(PlanExercise exercise) => Counts(exercise) ? library.Find(exercise.ExerciseId)!.SecondaryMuscles : [];

        /// <summary>Works the muscle as a main muscle.</summary>
        public bool Trains(PlanExercise exercise, string muscle) => Primary(exercise).Intersect(Priorities.LibraryMuscles(muscle, settings)).Any();

        /// <summary>The app's muscles it works as a main muscle.</summary>
        public IEnumerable<string> Mains(PlanExercise exercise) => Primary(exercise).Select(item => Priorities.MuscleOf(item, settings)).OfType<string>();

        /// <summary>The app's muscles it works at all.</summary>
        public IEnumerable<string> Touches(PlanExercise exercise) =>
            Primary(exercise).Concat(Secondary(exercise)).Select(item => Priorities.MuscleOf(item, settings)).OfType<string>().Distinct(StringComparer.Ordinal);

        public bool Isolation(PlanExercise exercise) => library.Find(exercise.ExerciseId)?.Mechanic == "isolation";

        /// <summary>
        /// Can give sets up: counted, not the workout's first (its main lift), not over a distance (a station, a
        /// carry), not in a circuit.
        /// </summary>
        public bool CanGive(PlanWorkout workout, int index) =>
            index > 0 && Counts(workout.Exercises[index]) && workout.Exercises[index].Metres is null && !InCircuit(workout, index);

        /// <summary>What one set of the exercise is to a muscle a week: in full as a main muscle, half helping.</summary>
        public decimal Share(PlanExercise exercise, string muscle)
        {
            var names = Priorities.LibraryMuscles(muscle, settings);
            return Primary(exercise).Intersect(names).Any() ? PerWeek : Secondary(exercise).Intersect(names).Any() ? PerWeek / 2 : 0;
        }

        /// <summary>
        /// A muscle's sets a week with <paramref name="off"/> given up: the most of its library muscles ("back" is the
        /// lats or the middle back, whichever has more), as the grid shows it.
        /// </summary>
        public decimal Volume(string muscle, IReadOnlyList<AcrossOff> off) => Priorities.LibraryMuscles(muscle, settings)
            .Select(name => Plan.Workouts.Sum(workout => workout.Exercises.Sum(exercise =>
            {
                var sets = Math.Max(0, exercise.Base - off.Where(item => item.Workout == workout.Id && item.ExerciseId == exercise.ExerciseId).Sum(item => item.Sets));
                return Primary(exercise).Contains(name) ? sets : Secondary(exercise).Contains(name) ? sets / 2m : 0m;
            })) * PerWeek)
            .DefaultIfEmpty(0m)
            .Max();
    }
}
