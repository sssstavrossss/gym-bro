using System.Text.Json;

namespace GymBro.Api.Training;

/// <summary>How wide an estimated max's range is, up to this many reps to failure (reps + RIR).</summary>
public sealed record EstimateSpread(int ToFailure, decimal Spread);

/// <summary>Estimated max: which sets count, and how rough the estimate is (docs/training.md → Workout numbers).</summary>
public sealed record EstimateSettings(int MaxReps, int RoughAbove, IReadOnlyList<EstimateSpread> Spreads);

/// <summary>
/// Weeks on plan: a plan week counts when this share of its days are done, a week with no plan when it has
/// <see cref="FreeWorkouts"/>. A run carries up to <see cref="PauseWeeks"/> missed weeks.
/// </summary>
public sealed record WeeksOnSettings(decimal PlanShare, int PauseWeeks, int FreeWorkouts);

/// <summary>
/// Every threshold the workout numbers use, from <c>shared/training-numbers.json</c>, which the app reads too, so the
/// phone and the API can't disagree and a value changes without a change to the rules. Pass another instance in tests.
/// </summary>
public sealed record TrainingNumbers(
    EstimateSettings EstimatedMax,
    decimal SameWithin,
    IReadOnlyDictionary<string, IReadOnlyList<string>> Records,
    IReadOnlyList<string> Announce,
    int RepRecordsUpTo,
    decimal PaceMinMetres,
    int WeekStartsOn,
    WeeksOnSettings WeeksOn,
    IReadOnlyDictionary<string, decimal> BodyWeightShares)
{
    public const string File = "training-numbers.json";

    public static TrainingNumbers Current { get; } = Parse(ReadResource());

    /// <summary>The records an exercise keeps, by what it measures, in the order they're listed.</summary>
    public IReadOnlyList<string> RecordsFor(string measure) => Records.TryGetValue(measure, out var kinds) ? kinds : [];

    /// <summary>The first day of <paramref name="day"/>'s week (0 = Monday, as plan weekdays are).</summary>
    public DateOnly WeekStart(DateOnly day) => day.AddDays(-((((int)day.DayOfWeek + 6) % 7 - WeekStartsOn + 7) % 7));

    public static TrainingNumbers Parse(string json) =>
        JsonSerializer.Deserialize<TrainingNumbers>(json, new JsonSerializerOptions(JsonSerializerDefaults.Web))
        ?? throw new InvalidOperationException($"{File} was empty.");

    private static string ReadResource()
    {
        var assembly = typeof(TrainingNumbers).Assembly;
        var name = assembly.GetManifestResourceNames().Single(resource => resource.EndsWith(File, StringComparison.Ordinal));
        using var stream = assembly.GetManifestResourceStream(name) ?? throw new InvalidOperationException($"{File} is missing.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}

/// <summary>The kinds of record an exercise can keep (<see cref="TrainingNumbers.Records"/> picks them per measure).</summary>
public static class RecordKinds
{
    /// <summary>The best set's estimated max.</summary>
    public const string EstimatedMax = "estimatedMax";

    /// <summary>The most weight on a set.</summary>
    public const string Heaviest = "heaviest";

    /// <summary>The best weight for at least N reps, per N (<see cref="ExerciseRecords.RepRecords"/>).</summary>
    public const string RepRecord = "repRecord";

    /// <summary>The most kg × reps in one set.</summary>
    public const string BestSet = "bestSet";

    /// <summary>The most kg × reps in one workout.</summary>
    public const string BestSession = "bestSession";

    public const string MostReps = "mostReps";
    public const string MostRepsSession = "mostRepsSession";

    /// <summary>The longest set in seconds: a hold, or a run.</summary>
    public const string LongestTime = "longestTime";

    public const string MostTimeSession = "mostTimeSession";
    public const string LongestDistance = "longestDistance";

    /// <summary>Seconds per km on a set of at least <see cref="TrainingNumbers.PaceMinMetres"/>. Lower is better.</summary>
    public const string BestPace = "bestPace";
}
