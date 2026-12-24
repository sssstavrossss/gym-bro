using GymBro.Api.Progress;

namespace GymBro.Api.Training;

/// <summary>
/// A week's protein beside its training (docs/training.md → Training card pages): the average a day over the days that
/// count (<see cref="Grams"/>, null when too few do), the same over their trend weight (<see cref="PerKg"/>, null
/// without a weigh-in), the protein target in force on the week's last day, how many days counted, and its seven days,
/// first day first.
/// </summary>
public sealed record WeekProtein(int? Grams, decimal? PerKg, int Target, int Counted, IReadOnlyList<ProteinDay> Days);

/// <summary>A day's protein as logged (null with nothing logged or a day to come) and how it counts (<see cref="ProteinStates"/>).</summary>
public sealed record ProteinDay(int? Grams, string State);

/// <summary>The states of a <see cref="ProteinDay"/>. Only reached and short days count toward a week's average.</summary>
public static class ProteinStates
{
    public const string Hit = "hit";
    public const string Short = "short";
    public const string None = "none";
    public const string Today = "today";
    public const string Coming = "coming";
}

/// <summary>How each week's protein went, from the food log against the caller's own targets.</summary>
public static class ProteinWeeks
{
    /// <summary>
    /// Each week's protein, by its first day. A day is reached at <see cref="ReviewSettings.ProteinHit"/> of its own
    /// target, as in a block's review. It counts only once it's over and its calories are at least
    /// <see cref="CardProteinSettings.EnoughKcal"/> of its calorie target, as a day hardly logged says nothing about
    /// protein. A past week needs <see cref="CardProteinSettings.MinDays"/> counted days for an average; this week has
    /// one from its first. A week that ends before the first target is left out, and every week when
    /// <paramref name="food"/> is empty.
    /// </summary>
    /// <param name="food">The days with something logged, their calories and protein added up.</param>
    /// <param name="targets">The targets' history, oldest first.</param>
    public static IReadOnlyDictionary<DateOnly, WeekProtein> Of(
        IReadOnlyList<(DateOnly Date, decimal Kcal, decimal Protein)> food,
        IReadOnlyList<(DateOnly Date, int Kcal, int Protein)> targets,
        Func<DateOnly, BodyWeight?> weightOn,
        IEnumerable<DateOnly> weekStarts,
        DateOnly today,
        TrainingNumbers numbers)
    {
        var weeks = new Dictionary<DateOnly, WeekProtein>();
        if (food.Count == 0)
        {
            return weeks;
        }

        var settings = numbers.Card.Protein;
        var logged = food.ToDictionary(day => day.Date, day => ((decimal Kcal, decimal Protein)?)(day.Kcal, day.Protein));
        foreach (var start in weekStarts)
        {
            var last = start.AddDays(6);
            if (ProgressMath.TargetAt(targets, last < today ? last : today) is not { } weekTarget)
            {
                continue;
            }

            var days = new List<ProteinDay>(7);
            var counted = new List<(DateOnly Date, decimal Protein)>(7);
            for (var date = start; date <= last; date = date.AddDays(1))
            {
                if (date > today)
                {
                    days.Add(new ProteinDay(null, ProteinStates.Coming));
                    continue;
                }

                var eaten = logged.GetValueOrDefault(date);
                var state = ProteinStates.None;
                if (date == today)
                {
                    state = ProteinStates.Today;
                }
                else if (eaten is { } day && ProgressMath.TargetAt(targets, date) is { } target && day.Kcal >= target.Kcal * settings.EnoughKcal)
                {
                    counted.Add((date, day.Protein));
                    state = day.Protein >= target.Protein * numbers.Review.ProteinHit ? ProteinStates.Hit : ProteinStates.Short;
                }

                days.Add(new ProteinDay(eaten is { } logs ? Round(logs.Protein) : null, state));
            }

            var needed = start == numbers.WeekStart(today) ? 1 : settings.MinDays;
            decimal? average = counted.Count >= needed ? counted.Average(day => day.Protein) : null;
            var weights = counted.Select(day => weightOn(day.Date)).OfType<BodyWeight>().Select(weight => weight.Kg).ToList();
            weeks[start] = new WeekProtein(
                average is { } grams ? Round(grams) : null,
                average is { } perDay && weights.Count > 0 ? Math.Round(perDay / weights.Average(), 2, MidpointRounding.AwayFromZero) : null,
                weekTarget.Protein,
                counted.Count,
                days);
        }

        return weeks;
    }

    private static int Round(decimal grams) => (int)Math.Round(grams, MidpointRounding.AwayFromZero);
}
