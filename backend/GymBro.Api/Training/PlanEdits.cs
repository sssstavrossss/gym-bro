namespace GymBro.Api.Training;

/// <summary>A plan workout's exercises as the editor sends them (docs/training.md, phase 5).</summary>
/// <param name="Name">A new name, or null to keep it.</param>
/// <summary>A plan workout edited by hand. <see cref="Log"/> and <see cref="SessionMinutes"/> left out keep what it has.</summary>
public sealed record PlanWorkoutRequest(IReadOnlyList<PlanExerciseRequest>? Exercises, string? Name = null, string? Log = null, int? SessionMinutes = null);

/// <summary>What a whole plan logs (<see cref="PlanLogs"/>).</summary>
public sealed record PlanLogRequest(string? Log);

public sealed record PlanExerciseRequest(
    string? ExerciseId,
    int Sets,
    int? RepMin,
    int? RepMax,
    int? Seconds,
    int RestSeconds,
    int? Metres = null,
    bool Superset = false,
    string? Format = null,
    int? Minutes = null,
    bool Added = false);

/// <summary>
/// Editing one workout of a plan by hand: its exercises, in order, with their sets, reps or hold, and rest. The rules
/// keep it something the workout screen can log: known exercises, each once, reps for lifts and seconds for holds.
/// </summary>
public static class PlanEdits
{
    public const int MaxExercises = 15;
    public const int MaxSets = 10;
    public const int MaxReps = 50;
    public const int MinSeconds = 5;
    public const int MaxSeconds = 600;
    public const int MaxRest = 600;

    public const int MaxName = 30;

    public static readonly string BadName = $"A workout's name is 1 to {MaxName} characters.";

    public const string NoExercises = "A workout needs at least one exercise.";
    public static readonly string TooMany = $"A workout takes up to {MaxExercises} exercises.";
    public const string Unknown = "That exercise isn't in the library.";
    public const string Twice = "Each exercise can be in a workout once.";
    public static readonly string BadSets = $"Sets are 1 to {MaxSets}.";
    public static readonly string BadReps = $"Reps are 1 to {MaxReps}, the low end no more than the high end.";
    public static readonly string BadSeconds = $"A hold is {MinSeconds} to {MaxSeconds} seconds.";
    public static readonly string BadRest = $"Rest is 0 to {MaxRest} seconds.";
    public const int MaxMetres = 42_195;
    public static readonly string BadMetres = $"A distance is 1 to {MaxMetres:N0} metres, for a run, a row or a carry.";
    public const string BadCircuit = "A circuit joins an exercise to the one before it, and only its first can be on the clock.";
    public static readonly string BadClock = $"An EMOM or AMRAP runs for 1 to {TimedBlocks.MaxMinutes} minutes; for time has no minutes.";

    /// <summary>The name to store: the new one trimmed, or the current one when none is sent.</summary>
    public const int MinSessionMinutes = 5;
    public const int MaxSessionMinutes = 600;
    public const string UnknownLog = "A plan logs every set (\"sets\") or just the session (\"session\").";
    public const string BadSessionMinutes = "The usual time is 5 to 600 minutes.";

    public static bool IsLog(string? log) => log is PlanLogs.Sets or PlanLogs.Session;

    /// <summary>
    /// A workout's own way to log: left out keeps <paramref name="current"/>; the plan's own way is stored as null, so
    /// the workout follows the plan if that changes.
    /// </summary>
    public static (string? Log, string? Error) CheckLog(string? requested, string? current, string planLog)
    {
        if (requested is null)
        {
            return (current == planLog ? null : current, null);
        }

        if (!IsLog(requested))
        {
            return (null, UnknownLog);
        }

        return (requested == planLog ? null : requested, null);
    }

    public static (string? Name, string? Error) CheckName(string? name, string current)
    {
        if (name is null)
        {
            return (current, null);
        }

        var trimmed = string.Join(' ', name.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return trimmed.Length is 0 or > MaxName ? (null, BadName) : (trimmed, null);
    }

    /// <summary>The exercises to store, or what's wrong with them. <paramref name="mayBeEmpty"/>: none is fine.</summary>
    public static (IReadOnlyList<PlanExercise>? Exercises, string? Error) Check(PlanWorkoutRequest request, ExerciseLibrary library, bool mayBeEmpty = false)
    {
        var items = request.Exercises ?? [];
        // A Cardio or Mobility workout can be just its name and usual time.
        if (items.Count == 0 && mayBeEmpty)
        {
            return ([], null);
        }

        if (items.Count == 0)
        {
            return (null, NoExercises);
        }

        if (items.Count > MaxExercises)
        {
            return (null, TooMany);
        }

        var seen = new HashSet<string>(StringComparer.Ordinal);
        var exercises = new List<PlanExercise>(items.Count);
        foreach (var item in items)
        {
            var exercise = item.ExerciseId is null ? null : library.Find(item.ExerciseId);
            if (exercise is null)
            {
                return (null, Unknown);
            }

            if (!seen.Add(exercise.Id))
            {
                return (null, Twice);
            }

            if (item.Sets is < 1 or > MaxSets)
            {
                return (null, BadSets);
            }

            if (item.RestSeconds is < 0 or > MaxRest)
            {
                return (null, BadRest);
            }

            // Lifts take a rep range; holds take seconds; cardio and carries take neither.
            var reps = exercise.Measure is ExerciseMeasure.WeightReps or ExerciseMeasure.Reps;
            var hold = exercise.Measure == ExerciseMeasure.Time;
            if (reps ? item.RepMin is not { } low || item.RepMax is not { } high || low < 1 || high > MaxReps || low > high
                     : item.RepMin is not null || item.RepMax is not null)
            {
                return (null, BadReps);
            }

            if (hold ? item.Seconds is not (>= MinSeconds and <= MaxSeconds) : item.Seconds is not null)
            {
                return (null, BadSeconds);
            }

            var distance = exercise.Measure is ExerciseMeasure.DistanceTime or ExerciseMeasure.WeightDistance;
            if (item.Metres is { } metres && (!distance || metres is < 1 or > MaxMetres))
            {
                return (null, BadMetres);
            }

            // A circuit's first exercise isn't joined to anything, and carries its clock: for time, an EMOM or an AMRAP,
            // as plans make them.
            if ((item.Superset && exercises.Count == 0)
                || (item.Format is not null && (item.Superset || item.Format is not (BlockFormats.ForTime or BlockFormats.Emom or BlockFormats.Amrap))))
            {
                return (null, BadCircuit);
            }

            var clocked = item.Format is BlockFormats.Emom or BlockFormats.Amrap;
            if (clocked ? item.Minutes is not (>= 1 and <= TimedBlocks.MaxMinutes) : item.Minutes is not null)
            {
                return (null, BadClock);
            }

            exercises.Add(new PlanExercise(exercise.Id, item.Sets, item.RepMin, item.RepMax, item.Seconds, item.RestSeconds, item.Metres, item.Superset, item.Format, item.Minutes, Added: item.Added));
        }

        return (exercises, null);
    }

    /// <summary>
    /// One exercise of a workout changed as a hand edit would, and back after <paramref name="follows"/>
    /// (<see cref="PutBack"/>): its minutes, warm-up and cool-down follow. <see cref="PlanGenerator.Grown"/> is still to do.
    /// </summary>
    public static PlanWorkout Change(PlanWorkout workout, int at, PlanExercise to, PlanAnswers answers, ExerciseLibrary library, string? follows = null)
    {
        var exercises = workout.Exercises.ToList();
        exercises[at] = to;
        PutBack(exercises, at, follows);
        return Mobility.Attach(workout with { Exercises = exercises, Minutes = PlanGenerator.Minutes(exercises, answers.Minutes), Edited = true }, answers, library);
    }

    /// <summary>
    /// The exercise that was straight before the one at <paramref name="at"/>, when another one is before its stand-in at
    /// <paramref name="now"/>: the priorities moved that, and <see cref="PutBack"/> needs to know. Null when they didn't.
    /// </summary>
    public static string? Follows(IReadOnlyList<PlanExercise> before, int at, IReadOnlyList<PlanExercise> after, int now) =>
        at > 0 && now > 0 && before[at - 1].ExerciseId is var first && first != after[now - 1].ExerciseId ? first : null;

    /// <summary>
    /// The exercise at <paramref name="at"/> put after the one it followed, and after what's joined to that. It stays when
    /// that one is gone, or when it's in a superset by now.
    /// </summary>
    public static void PutBack(List<PlanExercise> exercises, int at, string? follows)
    {
        bool Joined(int index) => index < exercises.Count && exercises[index].Superset;
        if (Joined(at) || Joined(at + 1) || !exercises.Any(item => item.ExerciseId == follows))
        {
            return;
        }

        var back = exercises[at];
        exercises.RemoveAt(at);
        var to = exercises.FindIndex(item => item.ExerciseId == follows) + 1;
        while (Joined(to))
        {
            to++;
        }

        exercises.Insert(to, back);
    }
}
