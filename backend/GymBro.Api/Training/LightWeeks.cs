namespace GymBro.Api.Training;

/// <summary>
/// The days that were light on purpose (docs/training.md → How the Strength line is worked out → Light weeks): the app
/// made them lighter, or the log shows a light week. Home's Strength line leaves them out, as a deload says nothing about
/// how strong someone is.
/// </summary>
public static class LightWeeks
{
    /// <summary>Every light day of the lifts' whole history. <paramref name="lifts"/> as <see cref="TrainingCard.Lifts"/> gives them, before any range.</summary>
    public static IReadOnlySet<DateOnly> Days(IReadOnlyList<CardLift> lifts, PlanWeekHistory plans, LifeCalendar life, DateOnly today, TrainingNumbers numbers)
    {
        var made = Made(lifts, plans, life);
        return Seen(lifts, made, today, numbers).Concat(made).ToHashSet();
    }

    /// <summary>
    /// The days the app made lighter: a workout done in its plan's lighter week (<see cref="PlanWeeks.InLighterWeek"/>),
    /// or a day life made lighter (<see cref="LifeCalendar.Lighter"/>). One done hard anyway is light too: leaving a day
    /// out doesn't move the line.
    /// </summary>
    public static IReadOnlySet<DateOnly> Made(IReadOnlyList<CardLift> lifts, PlanWeekHistory history, LifeCalendar life)
    {
        var plans = history.Plans.ToDictionary(plan => plan.Id);
        return history.Sessions
            .Where(row => row.Status == WorkoutStatuses.Done && plans.TryGetValue(row.PlanId, out var plan) && PlanWeeks.InLighterWeek(plan, row))
            .Select(row => row.Date)
            .Concat(lifts.SelectMany(lift => lift.Points).Select(point => point.Date).Distinct().Where(life.Lighter))
            .ToHashSet();
    }

    /// <summary>
    /// The days of the weeks the log shows were light (<see cref="LightWeekSettings"/>): most lifts well under their own
    /// normal weeks at once. A second low week running was a real drop, so neither is light and every lift starts again
    /// from there. A lift not done for a break starts again too, whatever else was, so what a drop, a break or a spell
    /// without a lift cost isn't called light. The week <paramref name="today"/> is in can still turn, so it takes nothing
    /// back from the one before. Days in <paramref name="made"/> are known already and say nothing about a normal week, so
    /// they're left out, but a lift done on them wasn't on a break.
    /// </summary>
    public static IReadOnlySet<DateOnly> Seen(IReadOnlyList<CardLift> lifts, IReadOnlySet<DateOnly> made, DateOnly today, TrainingNumbers numbers)
    {
        var rule = numbers.Card.Strength.LightWeek;
        var normal = new Dictionary<string, List<decimal>>();
        var lastDone = new Dictionary<string, DateOnly>();
        var light = new HashSet<DateOnly>();
        // The last week, when it was low: light unless the next one is low too.
        (IReadOnlyList<DateOnly> Days, IReadOnlyDictionary<string, decimal> Best)? held = null;

        void Join(IReadOnlyDictionary<string, decimal> week)
        {
            foreach (var (id, value) in week)
            {
                if (!normal.TryGetValue(id, out var values))
                {
                    normal[id] = values = [];
                }

                values.Add(value);
            }
        }

        var trained = lifts
            .SelectMany(lift => lift.Points.Select(point => (lift.ExerciseId, point.Date, point.Value)))
            .GroupBy(point => point.Date)
            .OrderBy(day => day.Key);
        foreach (var week in trained.GroupBy(day => numbers.WeekStart(day.Key)))
        {
            foreach (var (id, date, _) in week.SelectMany(day => day))
            {
                if (lastDone.TryGetValue(id, out var before) && date.DayNumber - before.DayNumber > numbers.Card.Strength.Fit.BreakDays)
                {
                    normal.Remove(id);
                }

                lastDone[id] = date;
            }

            var days = week.Where(day => !made.Contains(day.Key)).ToList();
            if (days.Count == 0)
            {
                continue;
            }

            var best = days.SelectMany(day => day).GroupBy(point => point.ExerciseId).ToDictionary(lift => lift.Key, lift => lift.Max(point => point.Value));
            var judged = best.Where(lift => normal.TryGetValue(lift.Key, out var values) && values.Count >= rule.Earlier).ToList();
            var low = judged.Count(lift => lift.Value < Median(normal[lift.Key].TakeLast(rule.Of)) * (1 - rule.Drop));
            var isLow = judged.Count >= rule.Lifts && days.Count >= rule.Days && low >= rule.Share * judged.Count;
            if (isLow && (held is null || week.Key == numbers.WeekStart(today)))
            {
                held = ([.. days.Select(day => day.Key)], best);
                light.UnionWith(held.Value.Days);
                continue;
            }

            if (isLow && held is { } first)
            {
                light.ExceptWith(first.Days);
                normal.Clear();
                Join(first.Best);
            }

            held = null;
            Join(best);
        }

        return light;
    }

    /// <summary>The lifts with their points on light days marked.</summary>
    public static IReadOnlyList<CardLift> Mark(IReadOnlyList<CardLift> lifts, IReadOnlySet<DateOnly> days) =>
        [.. lifts.Select(lift => lift with { Points = [.. lift.Points.Select(point => days.Contains(point.Date) ? point with { Light = true } : point)] })];

    private static decimal Median(IEnumerable<decimal> values)
    {
        var sorted = values.Order().ToList();
        return (sorted[(sorted.Count - 1) / 2] + sorted[sorted.Count / 2]) / 2;
    }
}
