namespace GymBro.Api.Training;

/// <summary>A workout done, as <see cref="PlanFromWorkouts"/> reads it: its day, name, kind, minutes and sets.</summary>
public sealed record DoneWorkout(DateOnly On, string? Name, string Kind, int? Minutes, IReadOnlyList<DoneSet> Sets);

/// <summary>One set of a workout done, in the order it was logged.</summary>
public sealed record DoneSet(string ExerciseId, int Block, int Position, string Type, int? Reps, int? Seconds, decimal? Metres);

/// <summary>A workout done once in the weeks read, so it isn't in the plan: its name (null when it has none) and day.</summary>
public sealed record LeftOutOnce(string? Name, DateOnly On);

/// <summary>An exercise done in only <paramref name="Done"/> of a workout's <paramref name="Of"/> times, so it isn't in the plan.</summary>
public sealed record LeftOutRare(string ExerciseId, int Done, int Of, string Workout);

/// <summary>Workouts of another kind, left out of this plan: the plan kind they'd make and how many.</summary>
public sealed record LeftOutOther(string Kind, int Count);

public sealed record LeftOut(IReadOnlyList<LeftOutOnce> Once, IReadOnlyList<LeftOutRare> Rare, LeftOutOther? Other);

/// <summary>
/// A plan from your workouts: whether there's enough to go on, how many workouts and weeks were read and how many
/// workouts repeat, the plan when there's enough, and what was left out.
/// </summary>
public sealed record FromWorkouts(bool Enough, int Workouts, int Weeks, int Repeats, ImportDraft? Draft, LeftOut LeftOut);

/// <summary>
/// Make a plan from your workouts (docs/training.md → Importing a plan): the workouts you repeat, from your latest
/// weeks of training, as a plan of the kind picked. Workouts with the same name are one; unnamed ones are one when
/// they share most of their exercises. A workout done at least <see cref="ImportSettings.MinRepeats"/> times is in
/// the plan, with the exercises done in most of its times, in their usual order, at their usual sets and reps. The
/// numbers are in <see cref="ImportSettings"/>.
/// </summary>
public static class PlanFromWorkouts
{
    public static FromWorkouts Make(string kind, IReadOnlyList<DoneWorkout> done, IReadOnlyDictionary<string, int> rests, ExerciseLibrary library, ImportSettings settings)
    {
        var kinds = settings.Kinds.GetValueOrDefault(kind) ?? [];
        var window = Window(done, settings.Weeks);
        var mine = window.Where(item => kinds.Contains(item.Kind) && item.Sets.Count > 0).OrderBy(item => item.On).ToList();
        var weeks = mine.Select(item => Monday(item.On)).Distinct().Count();
        var other = Other(kind, window, settings);

        var groups = Group(mine, settings);
        var repeats = groups.Where(group => group.Sessions.Count >= settings.MinRepeats).ToList();
        var once = groups.Where(group => group.Sessions.Count < settings.MinRepeats)
            .SelectMany(group => group.Sessions.Select(item => new LeftOutOnce(group.Named ? group.Name : null, item.Workout.On)))
            .OrderByDescending(item => item.On)
            .ToList();
        var enough = repeats.Count > 0 && mine.Count >= settings.MinWorkouts;
        if (!enough)
        {
            return new FromWorkouts(false, mine.Count, weeks, repeats.Count, null, new LeftOut(once, [], other));
        }

        // The most done, up to the most a plan has, in the order of the week.
        var kept = repeats
            .OrderByDescending(group => group.Sessions.Count)
            .Take(settings.MaxWorkouts)
            .OrderBy(group => Usual(group.Sessions.Select(item => Weekday(item.Workout.On))))
            .ThenBy(group => group.Sessions[0].Workout.On)
            .ToList();
        var letter = 0;
        var rare = new List<LeftOutRare>();
        var workouts = new List<ImportedWorkout>();
        foreach (var group in kept)
        {
            var name = group.Named ? group.Name : Unnamed(group, kind, library, ref letter);
            var (exercises, left) = Exercises(group, rests, library, settings);
            rare.AddRange(left.Select(item => item with { Workout = name }));
            var minutes = Median(group.Sessions.Select(item => item.Workout.Minutes).OfType<int>().ToList());
            workouts.Add(new ImportedWorkout(name, exercises, minutes is { } median ? Math.Clamp((int)Math.Round(median / 5.0) * 5, 5, PlanImports.MaxMinutes) : null));
        }

        var draft = new ImportDraft(kind, PlanName(workouts), Days(kept, settings), workouts, []);
        return new FromWorkouts(true, mine.Count, weeks, repeats.Count, draft, new LeftOut(once, rare, other));
    }

    /// <summary>The workouts of the latest <paramref name="weeks"/> weeks with any training in them, so a break doesn't empty it.</summary>
    public static IReadOnlyList<DoneWorkout> Window(IReadOnlyList<DoneWorkout> done, int weeks)
    {
        var latest = done.Select(item => Monday(item.On)).Distinct().OrderDescending().Take(weeks).ToHashSet();
        return [.. done.Where(item => latest.Contains(Monday(item.On)))];
    }

    private sealed record Session(DoneWorkout Workout, IReadOnlyList<SessionExercise> Exercises)
    {
        public HashSet<string> Ids { get; } = [.. Exercises.Select(item => item.ExerciseId)];
    }

    /// <summary>One exercise of a session: its place, whether it shares a block with the one before, and its working sets.</summary>
    private sealed record SessionExercise(string ExerciseId, int Index, string? After, int Sets, int? RepMin, int? RepMax, int? Seconds, int? Metres);

    private sealed record WorkoutGroup(string Name, bool Named, List<Session> Sessions);

    private static List<WorkoutGroup> Group(IReadOnlyList<DoneWorkout> workouts, ImportSettings settings)
    {
        var groups = new List<WorkoutGroup>();
        var unnamed = new List<Session>();
        foreach (var workout in workouts)
        {
            var session = new Session(workout, Read(workout));
            var key = string.IsNullOrWhiteSpace(workout.Name) ? "" : ExerciseMatcher.Words(workout.Name);
            if (key.Length == 0)
            {
                unnamed.Add(session);
                continue;
            }

            var group = groups.FirstOrDefault(item => item.Named && ExerciseMatcher.Words(item.Name) == key);
            if (group is null)
            {
                groups.Add(new WorkoutGroup(Collapse(workout.Name!), true, [session]));
            }
            else
            {
                group.Sessions.Add(session);
            }
        }

        // An unnamed workout joins the group whose first time it's most like, when it shares enough.
        foreach (var session in unnamed)
        {
            var best = groups
                .Select(group => (group, share: Jaccard(session.Ids, group.Sessions[0].Ids)))
                .Where(item => item.share >= (double)settings.SameShare)
                .OrderByDescending(item => item.share)
                .Select(item => item.group)
                .FirstOrDefault();
            if (best is null)
            {
                groups.Add(new WorkoutGroup("", false, [session]));
            }
            else
            {
                best.Sessions.Add(session);
            }
        }

        return groups;
    }

    /// <summary>A session's exercises in the order first done, each with its working sets (drop sets and warm-ups aren't counted).</summary>
    private static IReadOnlyList<SessionExercise> Read(DoneWorkout workout)
    {
        var sets = workout.Sets.OrderBy(item => item.Position).ToList();
        var order = sets.Select(item => item.ExerciseId).Distinct().ToList();
        var exercises = new List<SessionExercise>(order.Count);
        foreach (var (id, index) in order.Select((id, index) => (id, index)))
        {
            var mine = sets.Where(item => item.ExerciseId == id).ToList();
            var working = mine.Where(item => item.Type == SetTypes.Working).ToList();
            var counted = working.Count > 0 ? working : mine;
            var reps = counted.Select(item => item.Reps).OfType<int>().Where(rep => rep > 0).ToList();
            var previous = index > 0 ? order[index - 1] : null;
            var after = previous is not null && sets.First(item => item.ExerciseId == previous).Block == mine[0].Block ? previous : null;
            exercises.Add(new SessionExercise(
                id,
                index,
                after,
                Math.Max(1, working.Count),
                reps.Count > 0 ? reps.Min() : null,
                reps.Count > 0 ? reps.Max() : null,
                Median(counted.Select(item => item.Seconds).OfType<int>().Where(value => value > 0).ToList()) is { } seconds ? (int)Math.Round(seconds) : null,
                Median(counted.Select(item => item.Metres).OfType<decimal>().Where(value => value > 0).Select(value => (int)Math.Round(value)).ToList()) is { } metres ? (int)Math.Round(metres) : null));
        }

        return exercises;
    }

    /// <summary>
    /// The exercises done in at least <see cref="ImportSettings.KeepShare"/> of a workout's times, in their usual order,
    /// with the usual sets, reps, time and distance, and your rest for each when you've set one; and the ones left out.
    /// </summary>
    private static (IReadOnlyList<ImportedExercise> Kept, IReadOnlyList<LeftOutRare> Rare) Exercises(WorkoutGroup group, IReadOnlyDictionary<string, int> rests, ExerciseLibrary library, ImportSettings settings)
    {
        var times = group.Sessions.Count;
        var all = group.Sessions.SelectMany(item => item.Exercises).GroupBy(item => item.ExerciseId).ToList();
        var kept = all.Where(item => item.Count() >= times * (double)settings.KeepShare)
            .OrderBy(item => Median(item.Select(one => one.Index).ToList()))
            .ThenBy(item => item.Key, StringComparer.Ordinal)
            .Take(settings.MaxExercises)
            .ToList();
        var rare = all.Except(kept)
            .OrderByDescending(item => item.Count())
            .Select(item => new LeftOutRare(item.Key, item.Count(), times, group.Name))
            .ToList();
        var exercises = new List<ImportedExercise>(kept.Count);
        string? before = null;
        foreach (var item in kept)
        {
            var exercise = library.Find(item.Key);
            var done = item.ToList();
            // In a superset with the one before most times it was done.
            var superset = before is not null && done.Count(one => one.After == before) * 2 > done.Count;
            exercises.Add(new ImportedExercise(
                exercise?.Name ?? item.Key,
                exercise is null ? null : item.Key,
                Math.Clamp((int)Math.Round(Median(done.Select(one => one.Sets).ToList()) ?? 1), 1, PlanEdits.MaxSets),
                Whole(Median(done.Select(one => one.RepMin).OfType<int>().ToList()), PlanEdits.MaxReps),
                Whole(Median(done.Select(one => one.RepMax).OfType<int>().ToList()), PlanEdits.MaxReps),
                Whole(Median(done.Select(one => one.Seconds).OfType<int>().ToList()), PlanEdits.MaxSeconds),
                Whole(Median(done.Select(one => one.Metres).OfType<int>().ToList()), PlanEdits.MaxMetres),
                rests.TryGetValue(item.Key, out var rest) ? Math.Clamp(rest, 0, PlanEdits.MaxRest) : null,
                superset));
            before = item.Key;
        }

        // Reps kept in order: a low above the high (medians of different times) meets it.
        return ([.. exercises.Select(item => item is { RepMin: { } low, RepMax: { } high } && low > high ? item with { RepMin = high, RepMax = high } : item)], rare);
    }

    /// <summary>
    /// The days the plan starts on: each workout's usual day when they're all different, else the days trained most;
    /// none when that's fewer days than workouts (the usual days for that many come instead).
    /// </summary>
    private static IReadOnlyList<int> Days(IReadOnlyList<WorkoutGroup> groups, ImportSettings settings)
    {
        var usual = groups.Select(group => Usual(group.Sessions.Select(item => Weekday(item.Workout.On)))).ToList();
        if (usual.Distinct().Count() == usual.Count)
        {
            return [.. usual.Order()];
        }

        var most = groups.SelectMany(group => group.Sessions.Select(item => Weekday(item.Workout.On)))
            .GroupBy(day => day)
            .OrderByDescending(day => day.Count())
            .ThenBy(day => day.Key)
            .Select(day => day.Key)
            .Take(groups.Count)
            .Order()
            .ToList();
        return most.Count == groups.Count ? most : [];
    }

    /// <summary>
    /// Workouts of another kind in the weeks read: the plan kind with the most (only Gym and Cardio count, as
    /// Hybrid's are Gym's too), so a Gym plan can offer Make a Cardio plan from them.
    /// </summary>
    private static LeftOutOther? Other(string kind, IReadOnlyList<DoneWorkout> window, ImportSettings settings)
    {
        var mine = settings.Kinds.GetValueOrDefault(kind) ?? [];
        return new[] { PlanKinds.Gym, PlanKinds.Cardio, PlanKinds.Mobility }
            .Where(other => other != kind)
            .Select(other => new LeftOutOther(other, window.Count(item => !mine.Contains(item.Kind) && (settings.Kinds.GetValueOrDefault(other) ?? []).Contains(item.Kind))))
            .Where(item => item.Count > 0)
            .OrderByDescending(item => item.Count)
            .FirstOrDefault();
    }

    /// <summary>An unnamed workout's name: a Cardio or Mobility one's main exercise ("Run"), else "Workout A", "Workout B"…</summary>
    private static string Unnamed(WorkoutGroup group, string kind, ExerciseLibrary library, ref int letter)
    {
        if (PlanKinds.Scratch(kind)
            && group.Sessions.SelectMany(item => item.Exercises).GroupBy(item => item.ExerciseId).OrderByDescending(item => item.Count()).FirstOrDefault() is { } main
            && library.Find(main.Key) is { } exercise)
        {
            return Collapse(exercise.Name) is { Length: <= PlanEdits.MaxName } name ? name : $"Workout {(char)('A' + letter++)}";
        }

        return $"Workout {(char)('A' + letter++)}";
    }

    /// <summary>"Push / Pull / Legs" when the names fit, else none (the app's).</summary>
    private static string PlanName(IReadOnlyList<ImportedWorkout> workouts)
    {
        var names = workouts.Select(item => item.Name).ToList();
        if (names.Any(name => name.StartsWith("Workout ", StringComparison.Ordinal)))
        {
            return "";
        }

        var joined = string.Join(" / ", names.Distinct());
        return joined.Length <= PlanEdits.MaxName ? joined : "";
    }

    /// <summary>The day it's done most (0 = Monday), the earliest of a tie.</summary>
    private static int Usual(IEnumerable<int> days) =>
        days.GroupBy(day => day).OrderByDescending(day => day.Count()).ThenBy(day => day.Key).First().Key;

    public static int Weekday(DateOnly day) => ((int)day.DayOfWeek + 6) % 7;

    private static DateOnly Monday(DateOnly day) => day.AddDays(-Weekday(day));

    private static double Jaccard(HashSet<string> a, HashSet<string> b) =>
        a.Count + b.Count == 0 ? 0 : a.Intersect(b).Count() / (double)a.Union(b).Count();

    private static double? Median(IReadOnlyList<int> values)
    {
        if (values.Count == 0)
        {
            return null;
        }

        var sorted = values.Order().ToList();
        var middle = sorted.Count / 2;
        return sorted.Count % 2 == 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2.0;
    }

    private static int? Whole(double? value, int max) => value is { } given && given >= 1 ? Math.Min(max, (int)Math.Round(given, MidpointRounding.AwayFromZero)) : null;

    private static string Collapse(string text) => string.Join(' ', text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
}
