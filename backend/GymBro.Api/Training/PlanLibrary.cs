using System.Text.Json;

namespace GymBro.Api.Training;

/// <summary>
/// One exercise as a library plan writes it: sets, and reps (low, high), a hold's seconds or a distance's metres.
/// <paramref name="Rest"/> is the generator's for its group unless written; <paramref name="Superset"/> joins it to the
/// one before, and <paramref name="Format"/> puts a circuit on the clock (<see cref="BlockFormats"/>).
/// </summary>
public sealed record WrittenExercise(string Id, int Sets, int[]? Reps = null, int? Seconds = null, int? Metres = null, int? Rest = null, bool Superset = false, string? Format = null);

/// <summary>A library plan's workout: its name, its exercises (none for a Cardio session) and its usual time when written.</summary>
public sealed record WrittenWorkout(string Name, IReadOnlyList<WrittenExercise> Exercises, int? Minutes = null);

/// <summary>
/// A plan written by us (<c>shared/plan-library.json</c>): its kind, name and goal, the experience it's written for
/// (<see cref="Experience"/>), the days it's made for and a week of them, the minutes it's written for, who it's for and
/// how it works, its workouts, and the priorities it comes with. A Cardio or Mobility plan logs the session or every
/// set (<see cref="PlanLogs"/>). A Cardio plan follows its <paramref name="Weeks"/> (<see cref="RunWeeks"/>), each
/// session after <paramref name="WarmUp"/> minutes of brisk walking, and leads on to the library plan
/// <paramref name="Next"/> once they're done.
/// </summary>
public sealed record WrittenPlan(
    string Id,
    string Kind,
    string Name,
    string Goal,
    string Level,
    int Days,
    IReadOnlyList<int> Sample,
    int Minutes,
    string For,
    string How,
    IReadOnlyList<WrittenWorkout> Workouts,
    IReadOnlyList<string>? Priorities = null,
    string? Log = null,
    IReadOnlyList<WrittenWeek>? Weeks = null,
    int? WarmUp = null,
    string? Next = null);

/// <summary>Why a library plan changed for you (<see cref="LibraryChange.Why"/>).</summary>
public static class LibraryChanges
{
    /// <summary>The kit isn't there for it (<see cref="LibraryChange.Need"/>).</summary>
    public const string Kit = "kit";

    /// <summary>It loads a joint you go easy on (<see cref="LibraryChange.Joint"/>).</summary>
    public const string Easy = "easy";

    /// <summary>Left out to fit your time.</summary>
    public const string Time = "time";

    /// <summary>A circuit done for fewer rounds to fit your time (<see cref="LibraryChange.Rounds"/>).</summary>
    public const string Rounds = "rounds";

    /// <summary>A Cardio plan's runs on the bike, for the same minutes (<see cref="LibraryChange.Joint"/>).</summary>
    public const string Bike = "bike";
}

/// <summary>
/// One thing fitting a library plan to you changed in <paramref name="Workout"/>: <paramref name="From"/> the written
/// exercise, <paramref name="To"/> what takes its place or null when it's left out, and why (<see cref="LibraryChanges"/>).
/// </summary>
public sealed record LibraryChange(string Workout, string? From, string? To, string Why, IReadOnlyList<string>? Need = null, string? Joint = null, int? Rounds = null);

/// <summary>
/// A library plan fitted to you: its workouts as you'd do them, what changed, its longest workout's minutes, and the
/// workouts that lost most of what's written (<paramref name="Poor"/>: not a good fit).
/// </summary>
public sealed record LibraryFit(IReadOnlyList<PlanWorkout> Workouts, IReadOnlyList<LibraryChange> Changes, int Minutes, IReadOnlyList<string> Poor);

/// <summary>
/// A library plan as the app shows it: as written, then fitted to the caller's Your training. A Cardio plan's
/// <paramref name="Weeks"/> is how many it has (each workout's are on <see cref="PlanWorkout.Weeks"/>), and
/// <paramref name="Next"/> the plan to go on to.
/// </summary>
public sealed record LibraryPlanView(
    string Id,
    string Kind,
    string Name,
    string Goal,
    string Level,
    int Days,
    IReadOnlyList<int> Sample,
    int Minutes,
    string For,
    string How,
    IReadOnlyList<string> Priorities,
    string Log,
    int? Weeks,
    string? Next,
    LibraryFit Fit);

/// <summary>
/// The plan library (docs/training.md → The plan library): plans written by us, always fitted to Your training. Your
/// kit and Go easy on swap exercises the way Away with what's there and Sore or hurt do (<see cref="LifeWorkouts"/>),
/// and a workout over your time loses exercises from the end (a pair goes whole; a circuit loses rounds). A started
/// plan is your own plan from the library: it grows, is reviewed and keeps versions as any plan.
/// </summary>
public static class PlanLibrary
{
    public const string File = "plan-library.json";

    /// <summary>A workout keeps at least this many exercises when it's cut to fit the time.</summary>
    public const int MinKept = 2;

    private sealed record Catalog(IReadOnlyList<WrittenPlan> Plans);

    public static IReadOnlyList<WrittenPlan> Plans { get; } = Parse(ReadResource());

    public static WrittenPlan? Find(string id) => Plans.FirstOrDefault(plan => plan.Id == id);

    /// <summary>Your training when there's none saved yet: a full gym, an hour, some experience.</summary>
    public static TrainingSettings Default { get; } = new(60, Experience.Some, [EquipmentPresets.Gym], [], false, false);

    public static IReadOnlyList<WrittenPlan> Parse(string json) =>
        (JsonSerializer.Deserialize<Catalog>(json, new JsonSerializerOptions(JsonSerializerDefaults.Web))
            ?? throw new InvalidOperationException($"{File} was empty.")).Plans;

    public static LibraryPlanView View(WrittenPlan plan, TrainingSettings you, ExerciseLibrary library, LifeSettings settings) => new(
        plan.Id, plan.Kind, plan.Name, plan.Goal, plan.Level, plan.Days, plan.Sample, plan.Minutes, plan.For, plan.How,
        plan.Priorities ?? [], LogOf(plan), plan.Weeks?.Count, plan.Next, Fit(plan, you, library, settings));

    /// <summary>What the plan's workouts log: Cardio's the session unless written, the others every set.</summary>
    public static string LogOf(WrittenPlan plan) => plan.Log ?? (plan.Kind == PlanKinds.Cardio ? PlanLogs.Session : PlanLogs.Sets);

    /// <summary>The minutes a Gym or Hybrid plan is fitted to: the written time, or yours when it's shorter.</summary>
    public static int Limit(WrittenPlan plan, TrainingSettings you) => Math.Min(plan.Minutes, you.Minutes);

    /// <summary>
    /// <paramref name="plan"/> fitted to <paramref name="you"/>. Mobility holds need nothing; a Cardio plan's runs go on
    /// the bike for knees, hips and ankles; a Gym or Hybrid plan's exercises swap for your kit and Go easy on, then a
    /// workout over your time loses exercises from the end.
    /// </summary>
    public static LibraryFit Fit(WrittenPlan plan, TrainingSettings you, ExerciseLibrary library, LifeSettings settings) =>
        Fit(plan, Written(plan, library), you, library, settings);

    /// <summary>
    /// <paramref name="written"/>, the workouts of <paramref name="plan"/> as written, fitted to <paramref name="you"/>:
    /// a library plan's from the file, a shared plan's from the plan as it is (<see cref="PlanShares"/>), an imported
    /// one's as you checked it (<see cref="PlanImports"/>). An imported plan isn't cut to your time
    /// (<paramref name="cutToTime"/> false): you chose it, so it keeps its length.
    /// </summary>
    public static LibraryFit Fit(WrittenPlan plan, IReadOnlyList<PlanWorkout> written, TrainingSettings you, ExerciseLibrary library, LifeSettings settings, bool cutToTime = true)
    {
        if (plan.Kind == PlanKinds.Mobility)
        {
            return new(written, [], written.Max(item => item.Minutes), []);
        }

        if (plan.Kind == PlanKinds.Cardio)
        {
            var joint = you.GoEasy.FirstOrDefault(settings.BikeFor.Contains);
            if (joint is null)
            {
                return new(written, [], plan.Minutes, []);
            }

            var runs = written.Where(item => item.Exercises.Count == 0 && LifeWorkouts.IsRunName(item.Name, settings)).ToList();
            return new(
                [.. written.Select(item => runs.Contains(item) ? item with { Name = OnTheBike(item.Name) } : item)],
                [.. runs.Select(item => new LibraryChange(item.Name, null, null, LibraryChanges.Bike, Joint: joint))],
                plan.Minutes,
                []);
        }

        var limit = cutToTime ? Limit(plan, you) : plan.Minutes;
        var answers = Answers(plan, you, plan.Sample, limit);
        var kit = EquipmentPresets.KitOf(you.Equipment);
        var workouts = new List<PlanWorkout>(written.Count);
        var changes = new List<LibraryChange>();
        var poor = new List<string>();
        foreach (var workout in written)
        {
            // Written for a full gym: your kit and Go easy on swap what they must, as Away with what's there does.
            var remade = LifeWorkouts.Remake(workout, plan.Kind, answers with { Equipment = [EquipmentPresets.Gym] }, kit, you.GoEasy, library, settings);
            var (kept, dropped, rounds) = cutToTime ? Trim(remade?.Exercises ?? workout.Exercises, limit) : ([.. remade?.Exercises ?? workout.Exercises], [], null);
            foreach (var swap in remade?.Swaps ?? [])
            {
                // One swapped in, then left out for time, is the written one left out for time.
                if (swap.To is { } to && dropped.Remove(to))
                {
                    changes.Add(new LibraryChange(workout.Name, swap.From, null, LibraryChanges.Time));
                    continue;
                }

                var joint = LifeWorkouts.Loads(swap.From).FirstOrDefault(you.GoEasy.Contains)
                    ?? (settings.Runs.Contains(swap.From) ? you.GoEasy.FirstOrDefault(settings.BikeFor.Contains) : null);
                changes.Add(joint is null
                    ? new LibraryChange(workout.Name, swap.From, swap.To, LibraryChanges.Kit, Need: NeedOf(swap.From, kit, library, settings))
                    : new LibraryChange(workout.Name, swap.From, swap.To, LibraryChanges.Easy, Joint: joint));
            }

            changes.AddRange(dropped.Select(id => new LibraryChange(workout.Name, id, null, LibraryChanges.Time)));
            if (rounds is { } fewer)
            {
                changes.Add(new LibraryChange(workout.Name, kept.FirstOrDefault(item => item.Format is not null)?.ExerciseId, null, LibraryChanges.Rounds, Rounds: fewer));
            }

            if (kept.Count * 2 < workout.Exercises.Count)
            {
                poor.Add(workout.Name);
            }

            workouts.Add(workout with { Exercises = kept, Minutes = cutToTime || remade is not null ? PlanGenerator.Minutes(kept, limit) : workout.Minutes });
        }

        return new(workouts, changes, workouts.Max(item => item.Minutes), poor);
    }

    /// <summary>
    /// The workouts a started plan gets, with new ids: a Gym or Hybrid plan's fitted ones, their warm-ups and growth
    /// as <paramref name="answers"/> ask; a Cardio or Mobility plan's one a day, in turn from the first, or spread
    /// over the written ones when there are fewer days.
    /// </summary>
    public static IReadOnlyList<PlanWorkout> Workouts(WrittenPlan plan, LibraryFit fit, PlanAnswers answers, ExerciseLibrary library, Func<Guid>? newId = null)
    {
        newId ??= Guid.NewGuid;
        if (PlanKinds.Scratch(plan.Kind))
        {
            var days = answers.Weekdays.Count;
            var picks = days >= fit.Workouts.Count
                ? Enumerable.Range(0, days).Select(index => index % fit.Workouts.Count)
                : Spread(Enumerable.Range(0, fit.Workouts.Count).ToList(), days);
            return [.. picks.Select(index => fit.Workouts[index] with { Id = newId(), SessionMinutes = fit.Workouts[index].Minutes })];
        }

        var made = fit.Workouts.Select(item => Mobility.Attach(item with { Id = newId() }, answers, library)).ToList();
        return PlanGenerator.Grown(made, answers, library, before: null);
    }

    /// <summary>The answers a Gym or Hybrid plan from the library is made with: its goal and priorities, your days, kit and time.</summary>
    public static PlanAnswers Answers(WrittenPlan plan, TrainingSettings you, IReadOnlyList<int> weekdays, int limit) => new(
        plan.Goal,
        weekdays,
        limit,
        you.Experience,
        you.Equipment,
        you.GoEasy,
        you.Experience == Experience.New || you.GoEasy.Count > 0,
        Splits.Custom,
        you.WarmUp,
        you.CoolDown,
        plan.Priorities is { Count: > 0 } written ? written : you.Priorities ?? []);

    /// <summary><paramref name="count"/> of <paramref name="items"/>, as far apart as they go (the first and the last kept).</summary>
    public static IReadOnlyList<T> Spread<T>(IReadOnlyList<T> items, int count)
    {
        if (count >= items.Count)
        {
            return items;
        }

        return [.. Enumerable.Range(0, count).Select(index => items[(int)Math.Round(index * (items.Count - 1) / (double)Math.Max(1, count - 1))])];
    }

    /// <summary>"Easy run on the bike".</summary>
    public static string OnTheBike(string name) => $"{name} on the bike";

    /// <summary>The plan's workouts as written, with the generator's rest where none is written, and their weeks.</summary>
    public static IReadOnlyList<PlanWorkout> Written(WrittenPlan plan, ExerciseLibrary library)
    {
        var workouts = new List<PlanWorkout>(plan.Workouts.Count);
        foreach (var (workout, at) in plan.Workouts.Select((item, index) => (item, index)))
        {
            var exercises = workout.Exercises.Select((item, index) => Made(item, index == 0, plan.Goal, library)).ToList();
            var minutes = exercises.Count == 0 || PlanKinds.Scratch(plan.Kind) ? workout.Minutes ?? plan.Minutes : PlanGenerator.Minutes(exercises, plan.Minutes);
            workouts.Add(new PlanWorkout(Guid.Empty, workout.Name, minutes, exercises, Weeks: RunWeeks.Targets(plan, at)));
        }

        return workouts;
    }

    private static PlanExercise Made(WrittenExercise item, bool first, string goal, ExerciseLibrary library)
    {
        var exercise = library.Find(item.Id) ?? throw new InvalidOperationException($"{File}: {item.Id} isn't in the exercise library.");
        var rest = item.Rest ?? RestOf(exercise, goal, first);
        return new PlanExercise(item.Id, item.Sets, item.Reps?[0], item.Reps?[^1], item.Seconds, rest, item.Metres, item.Superset, item.Format);
    }

    /// <summary>The generator's rest for <paramref name="exercise"/> in a plan for <paramref name="goal"/>, when none is written.</summary>
    public static int RestOf(Exercise exercise, string goal, bool first)
    {
        var slots = CoreExercises.All.Where(core => core.Id == exercise.Id).Select(core => core.Slot).ToList();
        var compound = slots.Count > 0 ? slots.Any(PlanGenerator.Compound) : exercise.Mechanic == "compound";
        return PlanGenerator.Rest(exercise, compound, goal, first);
    }

    /// <summary>
    /// The exercises cut to fit <paramref name="limit"/> minutes: the last group goes (an exercise, or a pair or set
    /// whole), or a circuit on the clock loses a round, until it fits or <see cref="MinKept"/> are left.
    /// </summary>
    public static (List<PlanExercise> Kept, List<string> Dropped, int? Rounds) Trim(IReadOnlyList<PlanExercise> exercises, int limit)
    {
        var kept = exercises.ToList();
        var dropped = new List<string>();
        int? rounds = null;
        while (kept.Count > 0 && PlanGenerator.Minutes(kept, limit) > limit)
        {
            var start = kept.Count - 1;
            while (start > 0 && kept[start].Superset)
            {
                start--;
            }

            var group = kept.Count - start;
            if (group > 1 && kept[start].Format is not null)
            {
                if (kept[start].Sets <= 1)
                {
                    break;
                }

                for (var index = start; index < kept.Count; index++)
                {
                    kept[index] = kept[index] with { Sets = kept[index].Sets - 1 };
                }

                rounds = kept[start].Sets;
                continue;
            }

            if (kept.Count - group < MinKept)
            {
                break;
            }

            dropped.AddRange(kept.Skip(start).Select(item => item.ExerciseId));
            kept.RemoveRange(start, group);
        }

        return (kept, dropped, rounds);
    }

    /// <summary>The kit an exercise needs that isn't in <paramref name="kit"/> (any one of them would do).</summary>
    public static IReadOnlyList<string> NeedOf(string exerciseId, IReadOnlySet<string> kit, ExerciseLibrary library, LifeSettings settings)
    {
        var core = CoreExercises.All.Where(item => item.Id == exerciseId).SelectMany(item => item.Kit).Distinct(StringComparer.Ordinal).ToList();
        if (core.Count > 0)
        {
            return [.. core.Where(item => !kit.Contains(item))];
        }

        if (HyroxPlan.KitOf(exerciseId) is { Count: > 0 } station)
        {
            return [.. station.Where(item => !kit.Contains(item))];
        }

        if (library.Find(exerciseId) is not { } exercise)
        {
            return [];
        }

        if (!kit.Contains(Training.Kit.Bar) && settings.BarWords.Any(word => exercise.Name.Contains(word, StringComparison.OrdinalIgnoreCase)))
        {
            return [Training.Kit.Bar];
        }

        return Swaps.KitOf(exercise.Equipment) is { } need && !kit.Contains(need) ? [need] : [];
    }

    private static string ReadResource()
    {
        var assembly = typeof(PlanLibrary).Assembly;
        var name = assembly.GetManifestResourceNames().Single(resource => resource.EndsWith(File, StringComparison.Ordinal));
        using var stream = assembly.GetManifestResourceStream(name) ?? throw new InvalidOperationException($"{File} is missing.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}
