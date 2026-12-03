namespace GymBro.Api.Training;

/// <summary>A set as the workout numbers read it. Callers pass them oldest first, so a tie keeps the first one.</summary>
public sealed record RecordSet(Guid WorkoutId, DateOnly Date, string Type, bool Done, decimal? Kg, int? Reps, int? Rir, int? Seconds, decimal? Metres)
{
    /// <summary>Counts toward totals: ticked off and not a warm-up (<see cref="WorkoutRules.Counts"/>).</summary>
    public bool Counts => Done && Type != SetTypes.Warmup;

    /// <summary>Can hold a record: ticked off and a working set (no warm-ups, no drop sets).</summary>
    public bool Scores => Done && Type == SetTypes.Working;
}

/// <summary>
/// One record: its <see cref="Value"/> (kg, reps, seconds, metres, or seconds per km for <see cref="RecordKinds.BestPace"/>),
/// the workout and day it was set, and the set itself when it's a set's record (null fields for a whole workout's).
/// </summary>
public sealed record ExerciseRecord(string Kind, decimal Value, Guid WorkoutId, DateOnly Date, decimal? Kg, int? Reps, int? Rir, int? Seconds, decimal? Metres);

/// <summary>The best weight for at least <see cref="Reps"/> reps, from a set of <see cref="SetReps"/>.</summary>
public sealed record RepRecord(int Reps, decimal Kg, int SetReps, Guid WorkoutId, DateOnly Date);

/// <summary>An exercise's records so far, in the order <see cref="TrainingNumbers.Records"/> lists them, and its rep records by reps.</summary>
public sealed record ExerciseRecords(IReadOnlyList<ExerciseRecord> Records, IReadOnlyList<RepRecord> RepRecords)
{
    public static readonly ExerciseRecords None = new([], []);
}

/// <summary>
/// Personal records per exercise (docs/training.md → Workout numbers). Which records an exercise keeps comes from what
/// it measures (<see cref="TrainingNumbers.Records"/>). Only ticked working sets hold a set's record; a workout's
/// records add up every set that counts. A tie isn't a record: the first one stays. The same rules as lib/records.ts.
/// </summary>
public static class Records
{
    public static ExerciseRecords Of(IEnumerable<RecordSet> sets, string measure, TrainingNumbers numbers)
    {
        var all = sets.ToList();
        var kinds = numbers.RecordsFor(measure);
        var records = new List<ExerciseRecord>();
        foreach (var kind in kinds)
        {
            if (kind == RecordKinds.RepRecord)
            {
                continue;
            }

            var found = IsSession(kind) ? BestSession(all, kind) : BestSet(all, kind, numbers);
            if (found is not null)
            {
                records.Add(found);
            }
        }

        var repRecords = kinds.Contains(RecordKinds.RepRecord) ? RepRecordsOf(all, numbers.RepRecordsUpTo) : [];
        return new ExerciseRecords(records, repRecords);
    }

    /// <summary>A set's value for a kind of set record, or null when the set can't hold it.</summary>
    public static decimal? SetValue(string kind, RecordSet set, TrainingNumbers numbers) => kind switch
    {
        RecordKinds.EstimatedMax => EstimatedMax.Of(set.Type, set.Kg, set.Reps, set.Rir, numbers),
        RecordKinds.Heaviest => set.Kg > 0 && set.Reps is null or >= 1 ? set.Kg : null,
        RecordKinds.BestSet => set.Kg > 0 && set.Reps >= 1 ? set.Kg * set.Reps : null,
        RecordKinds.MostReps => set.Reps >= 1 ? set.Reps : null,
        RecordKinds.LongestTime => set.Seconds > 0 ? set.Seconds : null,
        RecordKinds.LongestDistance => set.Metres > 0 ? set.Metres : null,
        RecordKinds.BestPace => Pace(set, numbers),
        _ => null,
    };

    /// <summary>Seconds per km, on a set of at least <see cref="TrainingNumbers.PaceMinMetres"/> with a time.</summary>
    public static decimal? Pace(RecordSet set, TrainingNumbers numbers) =>
        set.Metres is decimal metres && metres >= numbers.PaceMinMetres && metres > 0 && set.Seconds > 0
            ? Math.Round(set.Seconds.Value * 1000m / metres, 2, MidpointRounding.AwayFromZero)
            : null;

    /// <summary>Lower is better for pace; higher for everything else.</summary>
    public static bool Beats(string kind, decimal value, decimal than) => kind == RecordKinds.BestPace ? value < than : value > than;

    public static bool IsSession(string kind) => kind is RecordKinds.BestSession or RecordKinds.MostRepsSession or RecordKinds.MostTimeSession;

    /// <summary>A workout's total for a kind of workout record, over the sets that count.</summary>
    public static decimal SessionValue(string kind, IEnumerable<RecordSet> sets) => kind switch
    {
        RecordKinds.BestSession => sets.Where(set => set.Counts).Sum(set => set.Kg > 0 && set.Reps > 0 ? set.Kg!.Value * set.Reps!.Value : 0),
        RecordKinds.MostRepsSession => sets.Where(set => set.Counts).Sum(set => set.Reps ?? 0),
        RecordKinds.MostTimeSession => sets.Where(set => set.Counts).Sum(set => set.Seconds ?? 0),
        _ => 0,
    };

    private static ExerciseRecord? BestSet(IEnumerable<RecordSet> sets, string kind, TrainingNumbers numbers)
    {
        RecordSet? best = null;
        decimal bestValue = 0;
        foreach (var set in sets.Where(set => set.Scores))
        {
            if (SetValue(kind, set, numbers) is decimal value && (best is null || Beats(kind, value, bestValue)))
            {
                (best, bestValue) = (set, value);
            }
        }

        return best is null ? null : new ExerciseRecord(kind, bestValue, best.WorkoutId, best.Date, best.Kg, best.Reps, best.Rir, best.Seconds, best.Metres);
    }

    private static ExerciseRecord? BestSession(IEnumerable<RecordSet> sets, string kind)
    {
        ExerciseRecord? best = null;
        foreach (var workout in sets.GroupBy(set => set.WorkoutId))
        {
            var value = SessionValue(kind, workout);
            if (value > 0 && (best is null || value > best.Value))
            {
                best = new ExerciseRecord(kind, value, workout.Key, workout.First().Date, null, null, null, null, null);
            }
        }

        return best;
    }

    /// <summary>For each N from 1 to <paramref name="upTo"/>, the most weight on a set of N reps or more.</summary>
    private static IReadOnlyList<RepRecord> RepRecordsOf(IEnumerable<RecordSet> sets, int upTo)
    {
        var best = new RepRecord?[upTo + 1];
        foreach (var set in sets.Where(set => set.Scores && set.Kg > 0 && set.Reps >= 1))
        {
            for (var reps = 1; reps <= Math.Min(set.Reps!.Value, upTo); reps++)
            {
                if (best[reps] is not { } held || set.Kg!.Value > held.Kg)
                {
                    best[reps] = new RepRecord(reps, set.Kg!.Value, set.Reps.Value, set.WorkoutId, set.Date);
                }
            }
        }

        return best.OfType<RepRecord>().ToList();
    }
}
