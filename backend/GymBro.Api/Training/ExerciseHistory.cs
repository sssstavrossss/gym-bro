namespace GymBro.Api.Training;

/// <summary>A workout's best working set on an exercise, by estimated max, with the estimate's range.</summary>
public sealed record TopSet(decimal Kg, int Reps, int? Rir, Estimate Estimate);

/// <summary>A ticked-off set of a workout, as the exercise page lists it.</summary>
public sealed record HistorySet(string Type, decimal? Kg, int? Reps, int? Rir, int? Seconds, decimal? Metres);

/// <summary>
/// One workout of an exercise: its totals over the sets that count, its best set by estimated max, its heaviest
/// weight and its best pace (null where the exercise doesn't measure them); its value for each record the exercise
/// keeps (<see cref="Values"/>, the chart's points), the records it beat (<see cref="New"/>, in the announce order,
/// against every workout before it, not just those in the range), and its ticked-off sets in order. <see cref="PlanId"/>
/// is the plan the workout was done from, for the plan row under the exercise page's chart.
/// </summary>
public sealed record HistoryDay(
    Guid WorkoutId,
    DateOnly Date,
    decimal Sets,
    int Reps,
    decimal VolumeKg,
    int Seconds,
    decimal Metres,
    TopSet? Best,
    decimal? Heaviest,
    decimal? BestPace,
    IReadOnlyDictionary<string, decimal> Values,
    IReadOnlyList<string> New,
    IReadOnlyList<HistorySet> Done,
    Guid? PlanId = null);

/// <summary>An exercise's totals over a range.</summary>
public sealed record HistoryTotals(int Workouts, decimal Sets, int Reps, decimal VolumeKg, int Seconds, decimal Metres);

/// <summary>
/// An exercise over a range (docs/training.md → Workout numbers): a row per workout from <c>from</c>, oldest first, and
/// the totals. Pass every set, oldest first: the records a workout beat are measured against all of them.
/// </summary>
public static class ExerciseHistory
{
    public static (IReadOnlyList<HistoryDay> Days, HistoryTotals Totals) Of(IEnumerable<RecordSet> sets, string measure, TrainingNumbers numbers, DateOnly? from = null)
    {
        var kinds = numbers.RecordsFor(measure);
        var held = new Dictionary<string, decimal>();
        var repsHeld = new decimal[numbers.RepRecordsUpTo + 1];
        var days = new List<HistoryDay>();
        foreach (var workout in sets.GroupBy(set => set.WorkoutId))
        {
            var list = workout.ToList();
            var values = ValuesOf(list, kinds, numbers);
            var beat = Beaten(list, kinds, values, held, repsHeld, numbers);
            var day = Day(workout.Key, list, numbers) with { Values = values, New = beat };
            if (day.Sets > 0 && (from is null || day.Date >= from))
            {
                days.Add(day);
            }
        }

        days = days.OrderBy(day => day.Date).ToList();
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
            counted.Sum(set => WorkoutRules.Worth(set.Type)),
            counted.Sum(set => set.Reps ?? 0),
            counted.Sum(set => (set.Kg ?? 0) * (set.Reps ?? 0)),
            counted.Sum(set => set.Seconds ?? 0),
            counted.Where(set => set.Kg is null).Sum(set => set.Metres ?? 0),
            best,
            heaviest,
            pace,
            new Dictionary<string, decimal>(),
            [],
            sets.Where(set => set.Done).Select(set => new HistorySet(set.Type, set.Kg, set.Reps, set.Rir, set.Seconds, set.Metres)).ToList());
    }

    /// <summary>The workout's value for each record kind it can hold: its best set's, or its total for a workout's record.</summary>
    private static Dictionary<string, decimal> ValuesOf(IReadOnlyList<RecordSet> sets, IReadOnlyList<string> kinds, TrainingNumbers numbers)
    {
        var values = new Dictionary<string, decimal>();
        foreach (var kind in kinds.Where(kind => kind != RecordKinds.RepRecord))
        {
            if (Records.IsSession(kind))
            {
                var total = Records.SessionValue(kind, sets);
                if (total > 0)
                {
                    values[kind] = total;
                }

                continue;
            }

            foreach (var set in sets.Where(set => set.Scores))
            {
                if (Records.SetValue(kind, set, numbers) is decimal value && (!values.TryGetValue(kind, out var best) || Records.Beats(kind, value, best)))
                {
                    values[kind] = value;
                }
            }
        }

        return values;
    }

    /// <summary>
    /// The records this workout beat, in the announce order, and what is held after it. As lib/records.ts newRecords:
    /// a record held for the first time is a baseline, a tie isn't one, and a rep record is a set's own rep count.
    /// </summary>
    private static List<string> Beaten(
        IReadOnlyList<RecordSet> sets, IReadOnlyList<string> kinds, Dictionary<string, decimal> values, Dictionary<string, decimal> held, decimal[] repsHeld, TrainingNumbers numbers)
    {
        var beat = new List<string>();
        foreach (var (kind, value) in values)
        {
            if (held.TryGetValue(kind, out var was) && Records.Beats(kind, value, was))
            {
                beat.Add(kind);
            }

            if (!held.TryGetValue(kind, out was) || Records.Beats(kind, value, was))
            {
                held[kind] = value;
            }
        }

        if (kinds.Contains(RecordKinds.RepRecord))
        {
            var scoring = sets.Where(set => set.Scores && set.Kg > 0 && set.Reps >= 1).ToList();
            if (scoring.Any(set => repsHeld[Math.Min(set.Reps!.Value, numbers.RepRecordsUpTo)] is var before && before > 0 && set.Kg!.Value > before))
            {
                beat.Add(RecordKinds.RepRecord);
            }

            foreach (var set in scoring)
            {
                for (var reps = 1; reps <= Math.Min(set.Reps!.Value, numbers.RepRecordsUpTo); reps++)
                {
                    repsHeld[reps] = Math.Max(repsHeld[reps], set.Kg!.Value);
                }
            }
        }

        var order = numbers.Announce.ToList();
        return beat.OrderBy(kind => order.IndexOf(kind) is var at and >= 0 ? at : order.Count).ToList();
    }
}
