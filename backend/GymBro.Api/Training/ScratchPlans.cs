namespace GymBro.Api.Training;

/// <summary>
/// A Cardio or Mobility plan's workout, as the app sends it: its id when it's kept, its name and usual time. One taken
/// off is just its id and <paramref name="Gone"/>, where it stood in the list, so it keeps that turn.
/// </summary>
public sealed record ScratchWorkoutRequest(Guid? Id, string? Name, int? Minutes, bool Gone = false);

/// <summary>
/// Checked: the kind, its own name or null, the days, what it logs, and a workout a day in order.
/// <paramref name="Listed"/> has the ones taken off too, where they stood: each by its id, null for a workout of the plan.
/// </summary>
public sealed record ScratchAnswers(
    string Kind,
    string? Name,
    IReadOnlyList<int> Weekdays,
    string Log,
    IReadOnlyList<ScratchWorkoutRequest> Workouts,
    IReadOnlyList<Guid?> Listed);

/// <summary>
/// Cardio and Mobility plans, made from scratch (docs/training.md, Cardio and Mobility plans): a name, the days, one
/// workout a day with a name and a usual time, and what to log. No blocks, lighter weeks or easing in. A Mobility plan
/// on Every set starts each empty workout with whole-body holds fitted to its time (<see cref="Mobility.Session"/>).
/// </summary>
public static class ScratchPlans
{
    public static readonly string BadName = $"A plan's name is up to {PlanEdits.MaxName} characters.";
    public const string NeedsWorkouts = "Give each day a workout: a name and a usual time.";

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

        return (new ScratchAnswers(kind!, name.Length == 0 ? null : name, days, log, workouts, [.. listed.Select(item => item.Gone ? item.Id : null)]), null);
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

    /// <summary>The plan's minutes: its workouts' usual time on average, to the nearest 5.</summary>
    public static int Minutes(ScratchAnswers answers) =>
        Math.Max(PlanEdits.MinSessionMinutes, (int)Math.Round(answers.Workouts.Average(item => item.Minutes!.Value) / 5.0) * 5);
}
