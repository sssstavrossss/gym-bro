namespace GymBro.Api.Training;

/// <summary>A workout's best working set on an exercise, by estimated max, with the estimate's range.</summary>
public sealed record TopSet(decimal Kg, int Reps, int? Rir, Estimate Estimate);

/// <summary>
/// One workout of an exercise: its totals over the sets that count, its best set by estimated max, its heaviest
/// weight and its best pace (null where the exercise doesn't measure them).
/// </summary>
public sealed record HistoryDay(
    Guid WorkoutId,
    DateOnly Date,
    int Sets,
    int Reps,
    decimal VolumeKg,
    int Seconds,
    decimal Metres,
    TopSet? Best,
    decimal? Heaviest,
    decimal? BestPace);

/// <summary>An exercise's totals over a range.</summary>
public sealed record HistoryTotals(int Workouts, int Sets, int Reps, decimal VolumeKg, int Seconds, decimal Metres);

/// <summary>An exercise over a range (docs/training.md → Workout numbers): a row per workout, oldest first, and the totals.</summary>
public static class ExerciseHistory
{
    public static (IReadOnlyList<HistoryDay> Days, HistoryTotals Totals) Of(IEnumerable<RecordSet> sets, TrainingNumbers numbers)
    {
        var days = sets
            .GroupBy(set => set.WorkoutId)
            .Select(workout => Day(workout.Key, workout.ToList(), numbers))
            .Where(day => day.Sets > 0)
            .OrderBy(day => day.Date)
            .ToList();
        var totals = new HistoryTotals(
            days.Count,
            days.Sum(day => day.Sets),
            days.Sum(day => day.Reps),
            days.Sum(day => day.VolumeKg),
            days.Sum(day => day.Seconds),
            days.Sum(day => day.Metres));
        return (days, totals);
    }

    private static HistoryDay Day(Guid workoutId, IReadOnlyList<RecordSet> sets, TrainingNumbers numbers)
    {
        var counted = sets.Where(set => set.Counts).ToList();
        TopSet? best = null;
        foreach (var set in sets.Where(set => set.Scores))
        {
            if (EstimatedMax.With(set.Type, set.Kg, set.Reps, set.Rir, numbers) is { } estimate && (best is null || estimate.Value > best.Estimate.Value))
            {
                best = new TopSet(set.Kg!.Value, set.Reps!.Value, set.Rir, estimate);
            }
        }

        var heaviest = sets.Where(set => set.Scores).Select(set => Records.SetValue(RecordKinds.Heaviest, set, numbers)).Max();
        var pace = sets.Where(set => set.Scores).Select(set => Records.Pace(set, numbers)).Where(value => value is not null).Min();
        return new HistoryDay(
            workoutId,
            sets[0].Date,
            counted.Count,
            counted.Sum(set => set.Reps ?? 0),
            counted.Sum(set => (set.Kg ?? 0) * (set.Reps ?? 0)),
            counted.Sum(set => set.Seconds ?? 0),
            counted.Where(set => set.Kg is null).Sum(set => set.Metres ?? 0),
            best,
            heaviest,
            pace);
    }
}
