namespace GymBro.Api.Training;

/// <summary>
/// How the plan's lifts are going: those with at least three days to judge (<see cref="Tracked"/>), and those whose
/// estimated max fell two sessions running (<see cref="Dropping"/>, most done first).
/// </summary>
public sealed record LiftTrend(IReadOnlyList<string> Dropping, int Tracked);

/// <summary>
/// Which of a plan's lifts are dropping, from their estimated max (<see cref="EstimatedMax"/>) on each day done
/// (docs/training.md, Rules → A lighter week early). A lift is dropping when its last three days each fell by at least
/// <see cref="Drop"/> from the one before: a heavier weight for fewer reps isn't a drop, and one tired set isn't either,
/// as only each day's best set counts. The app offers a lighter week early when enough of them are.
/// </summary>
public static class LiftTrends
{
    /// <summary>A fall smaller than this is noise: a rep's difference on a heavy set is about 3%.</summary>
    public const decimal Drop = 0.01m;

    /// <summary>Only the last weeks count: an old dip says nothing about now.</summary>
    public const int Days = 42;

    public static LiftTrend Of(IEnumerable<ScoredSet> sets, IReadOnlySet<string> lifts)
    {
        var tracked = StrengthProgress.Lifts(sets.Where(set => lifts.Contains(set.ExerciseId)))
            .Where(lift => lift.Points.Count >= 3)
            .ToList();
        var dropping = tracked
            .Where(lift => Fell(lift.Points[^3], lift.Points[^2]) && Fell(lift.Points[^2], lift.Points[^1]))
            .Select(lift => lift.ExerciseId)
            .ToList();
        return new LiftTrend(dropping, tracked.Count);
    }

    private static bool Fell(StrengthPoint before, StrengthPoint after) => after.EstimatedMax <= before.EstimatedMax * (1 - Drop);
}
