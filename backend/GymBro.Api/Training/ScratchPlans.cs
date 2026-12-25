using GymBro.Api.Data;

namespace GymBro.Api.Training;

/// <summary>
/// A Cardio or Mobility plan's workout, as the app sends it: its id when it's kept, its name and usual time. One taken
/// off is just its id and <paramref name="Gone"/>, where it stood in the list, so it keeps that turn.
/// </summary>
public sealed record ScratchWorkoutRequest(Guid? Id, string? Name, int? Minutes, bool Gone = false);

/// <summary>
/// Checked: the kind, its own name or null, the days, what it logs, and a workout a day in order.
/// <paramref name="Listed"/> has the ones taken off too, where they stood: each by its id, null for a workout of the plan.
/// <paramref name="FirstDay"/> is the weekday the first workout is on, when the app says.
/// </summary>
public sealed record ScratchAnswers(
    string Kind,
    string? Name,
    IReadOnlyList<int> Weekdays,
    string Log,
    IReadOnlyList<ScratchWorkoutRequest> Workouts,
    IReadOnlyList<Guid?> Listed,
    int? FirstDay);

/// <summary>
/// Cardio and Mobility plans, made from scratch (docs/training.md, Cardio and Mobility plans): a name, the days, one
/// workout a day with a name and a usual time, and what to log. No blocks, lighter weeks or easing in. A Mobility plan
/// on Every set starts each empty workout with whole-body holds fitted to its time (<see cref="Mobility.Session"/>).
/// </summary>
public static class ScratchPlans
{
    public static readonly string BadName = $"A plan's name is up to {PlanEdits.MaxName} characters.";
    public const string NeedsWorkouts = "Give each day a workout: a name and a usual time.";
    public const string BadFirstDay = "The first workout is on one of the plan's days.";
    public const string BadFirst = "The plan opens with one of its own workouts.";

    /// <summary>Checks a Cardio or Mobility plan, or returns the first thing wrong.</summary>
    public static (ScratchAnswers? Answers, string? Error) Check(PlanRequest request)
    {
        var kind = request.Kind?.Trim();
        if (!PlanKinds.Scratch(kind))
        {
            return (null, PlanRules.UnknownGoal);
        }

        var name = string.Join(' ', (request.Name ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        if (name.Length > PlanEdits.MaxName)
        {
            return (null, BadName);
        }

        var days = (request.Weekdays ?? []).Distinct().Order().ToList();
        if (days.Count == 0)
        {
            return (null, PlanRules.NeedsDays);
        }

        if (days.Any(day => day is < 0 or > 6))
        {
            return (null, PlanRules.BadDay);
        }

        if (request.FirstDay is { } first && !days.Contains(first))
        {
            return (null, BadFirstDay);
        }

        var log = request.Log?.Trim() ?? PlanLogs.Session;
        if (!PlanEdits.IsLog(log))
        {
            return (null, PlanEdits.UnknownLog);
        }

        var listed = (request.Workouts ?? []).Where(item => !item.Gone || item.Id is not null).ToList();
        var items = listed.Where(item => !item.Gone).ToList();
        if (items.Count != days.Count)
        {
            return (null, NeedsWorkouts);
        }

        var workouts = new List<ScratchWorkoutRequest>(items.Count);
        foreach (var item in items)
        {
            var (workoutName, nameError) = PlanEdits.CheckName(item.Name ?? "", "");
            if (workoutName is null)
            {
                return (null, nameError);
            }

            if (item.Minutes is not { } minutes || minutes < PlanEdits.MinSessionMinutes || minutes > PlanEdits.MaxSessionMinutes)
            {
                return (null, PlanEdits.BadSessionMinutes);
            }

            workouts.Add(new ScratchWorkoutRequest(item.Id, workoutName, minutes));
        }

        return (new ScratchAnswers(kind!, name.Length == 0 ? null : name, days, log, workouts, [.. listed.Select(item => item.Gone ? item.Id : null)], request.FirstDay), null);
    }

    /// <summary>
    /// The plan's workouts: each kept one (by id) takes its new name and usual time and keeps its exercises and own
    /// way to log; the others are new and empty. On Every set, an empty Mobility workout gets its holds.
    /// </summary>
    public static IReadOnlyList<PlanWorkout> Workouts(
        ScratchAnswers answers,
        IReadOnlyList<PlanWorkout> current,
        string experience,
        IReadOnlyList<string> goEasy,
        ExerciseLibrary library,
        Func<Guid>? newId = null)
    {
        newId ??= Guid.NewGuid;
        var kept = current.ToDictionary(item => item.Id);
        var used = new HashSet<Guid>();
        var workouts = new List<PlanWorkout>(answers.Workouts.Count);
        foreach (var item in answers.Workouts)
        {
            var minutes = item.Minutes!.Value;
            var workout = item.Id is { } id && kept.TryGetValue(id, out var was) && used.Add(id)
                ? was with { Name = item.Name!, SessionMinutes = minutes, Minutes = was.Exercises.Count > 0 ? was.Minutes : minutes }
                : new PlanWorkout(newId(), item.Name!, minutes, [], SessionMinutes: minutes);
            var logs = workout.Log ?? answers.Log;
            if (answers.Kind == PlanKinds.Mobility && logs == PlanLogs.Sets && workout.Exercises.Count == 0)
            {
                workout = workout with { Exercises = Mobility.Session(minutes, experience, goEasy, library), Minutes = minutes };
            }

            workouts.Add(workout);
        }

        return workouts;
    }

    /// <summary>The ids of the plan's <paramref name="workouts"/>, with the ones taken off where they stood.</summary>
    public static IReadOnlyList<Guid> Listed(ScratchAnswers answers, IReadOnlyList<PlanWorkout> workouts)
    {
        var has = new Queue<Guid>(workouts.Select(item => item.Id));
        return [.. answers.Listed.Select(gone => gone ?? has.Dequeue())];
    }

    /// <summary>
    /// The weekday the plan's first workout was put on (<see cref="TrainingPlan.FirstDay"/>), as this save leaves it: the
    /// one sent when the plan is new, or its days or which workout comes on which changed: one put on or taken off, or one
    /// given the name another had. Any other save keeps the one it had: the setup shows the workouts where missed days
    /// have moved them, which nobody chose.
    /// </summary>
    public static int? FirstDay(ScratchAnswers answers, TrainingPlan plan, IReadOnlyList<PlanWorkout> workouts)
    {
        var had = PlanWorkouts.Parse(plan.Workouts);
        var stands = plan.Weekdays.SequenceEqual(answers.Weekdays)
            && had.Select(item => item.Id).SequenceEqual(workouts.Select(item => item.Id))
            && !had.Zip(workouts).Any(pair => pair.Second.Name != pair.First.Name && had.Any(item => item.Name == pair.Second.Name));
        return stands ? plan.FirstDay : answers.FirstDay;
    }

    /// <summary>
    /// A past plan's workouts and first day when it's used again, opening with <paramref name="first"/>: the turns start
    /// from that one and each workout keeps its day. As the plan had them with none; null when it isn't one of a plan
    /// whose workouts have their days.
    /// </summary>
    public static (IReadOnlyList<PlanWorkout> Workouts, int? FirstDay)? From(TrainingPlan past, Guid? first)
    {
        var workouts = PlanWorkouts.Parse(past.Workouts);
        if (first is null)
        {
            return (workouts, past.FirstDay);
        }

        var at = workouts.ToList().FindIndex(item => item.Id == first);
        if (at < 0 || past.FirstDay is not { } day)
        {
            return null;
        }

        var days = past.Weekdays;
        return ([.. workouts.Skip(at), .. workouts.Take(at)], days[(Array.IndexOf(days, day) + at) % days.Length]);
    }

    /// <summary>The plan's minutes: its workouts' usual time on average, to the nearest 5.</summary>
    public static int Minutes(ScratchAnswers answers) =>
        Math.Max(PlanEdits.MinSessionMinutes, (int)Math.Round(answers.Workouts.Average(item => item.Minutes!.Value) / 5.0) * 5);
}
