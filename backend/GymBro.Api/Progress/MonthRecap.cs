using System.Globalization;
using GymBro.Api.Data;
using GymBro.Api.Nutrition;
using GymBro.Api.Training;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Progress;

/// <summary>
/// A finished month (README → Month recap) as facts the app puts into words: its days, the months up to it
/// for the table, and how the weight moved. Everything is read as it stood on the month's last day, so a recap stays
/// the same however long after it is opened. The app works out strength itself, from the lifts it already has.
/// </summary>
/// <param name="TrendBefore">The trend on the day before the month, where the weight line starts; null when it isn't known.</param>
/// <param name="Months">The last <see cref="RecapSettings.Months"/> months, this one last.</param>
/// <param name="Phases">The diet phases in the month, cut to its days.</param>
/// <param name="Available">Every finished month with something logged, newest first.</param>
public sealed record MonthRecap(
    string Month,
    DateOnly From,
    DateOnly To,
    IReadOnlyList<RecapDay> Days,
    decimal? TrendBefore,
    IReadOnlyList<RecapMonth> Months,
    RecapWeightChange? WeightChange,
    IReadOnlyList<DietPhase> Phases,
    IReadOnlyList<string> Available)
{
    /// <summary>A month as the API writes it. Years before 2000 are typos.</summary>
    public static bool TryMonth(string? text, out DateOnly first) =>
        DateOnly.TryParseExact(text, Format, CultureInfo.InvariantCulture, DateTimeStyles.None, out first) && first.Year >= 2000;

    /// <summary>The first day of the last month that is over.</summary>
    public static DateOnly LastFinished(DateOnly today) => First(today).AddMonths(-1);

    /// <summary>The recap of the month that starts on <paramref name="first"/>, from the caller's own rows.</summary>
    public static async Task<MonthRecap> ReadAsync(AppDbContext db, string userId, DateOnly first, DateOnly today, TrainingNumbers numbers, CancellationToken cancellationToken)
    {
        var to = End(first);
        var over = End(LastFinished(today));
        var start = first.AddMonths(1 - numbers.Recap.Months);

        var weighIns = await db.WeighIns.AsNoTracking()
            .Where(row => row.UserId == userId && row.LocalDate <= over)
            .OrderBy(row => row.LocalDate)
            .Select(row => new { row.LocalDate, row.Kg })
            .ToListAsync(cancellationToken);
        var eaten = db.LogEntries.AsNoTracking().Where(row => row.UserId == userId && row.DeletedAt == null && row.LocalDate <= over);
        var food = await eaten
            .Where(row => row.LocalDate >= start && row.LocalDate <= to)
            .GroupBy(row => row.LocalDate)
            .Select(group => new { Date = group.Key, Kcal = group.Sum(row => row.Kcal), Protein = group.Sum(row => row.Protein) })
            .ToListAsync(cancellationToken);
        var foodMonths = await eaten
            .Select(row => new { row.LocalDate.Year, row.LocalDate.Month })
            .Distinct()
            .ToListAsync(cancellationToken);
        var targets = await db.TargetHistories.AsNoTracking()
            .Where(row => row.UserId == userId && row.EffectiveDate <= to)
            .OrderBy(row => row.EffectiveDate).ThenBy(row => row.CreatedAt).ThenBy(row => row.Id)
            .Select(row => new { row.EffectiveDate, row.Kcal, row.ProteinGrams, row.Tdee })
            .ToListAsync(cancellationToken);
        var workouts = await db.WorkoutSessions.AsNoTracking()
            .Where(row => row.UserId == userId && row.Status == WorkoutStatuses.Done && row.LocalDate <= over)
            .OrderBy(row => row.LocalDate)
            .Select(row => row.LocalDate)
            .ToListAsync(cancellationToken);
        var sets = await CardSets.LoadAsync(db, userId, to, cancellationToken);

        var facts = new RecapFacts(
            weighIns.Where(row => row.LocalDate <= to).Select(row => (row.LocalDate, row.Kg)).ToList(),
            food.Select(day => (day.Date, day.Kcal, day.Protein)).ToList(),
            targets.Select(row => (row.EffectiveDate, row.Kcal, row.ProteinGrams, row.Tdee)).ToList(),
            workouts.Where(day => day <= to).ToList(),
            sets.Where(row => row.Set.Counts).Select(row => (row.Set.Date, WorkoutRules.Worth(row.Set.Type))).ToList(),
            TrainingCard.RecordsByDay(sets, CardSets.MeasureOf, numbers));
        var available = weighIns.Select(row => First(row.LocalDate))
            .Concat(foodMonths.Select(row => new DateOnly(row.Year, row.Month, 1)))
            .Concat(workouts.Select(First))
            .Distinct()
            .OrderDescending();
        return Of(first, facts, numbers) with { Available = available.Select(Name).ToList() };
    }

    /// <summary>The recap from what was logged up to the month's end, with no months <see cref="Available"/>.</summary>
    public static MonthRecap Of(DateOnly first, RecapFacts facts, TrainingNumbers numbers)
    {
        var settings = numbers.Recap;
        var to = End(first);
        var trend = TrendWeight.Compute(facts.WeighIns, to).Days.ToDictionary(day => day.Date);
        var weighed = facts.WeighIns.Select(row => row.Date).ToList();
        var months = Enumerable.Range(1 - settings.Months, settings.Months)
            .Select(back => first.AddMonths(back))
            .Select(month => MonthOf(month, facts, weighed, trend, numbers))
            .ToList();

        var weight = months[^1].Weight;
        decimal? TrendOn(DateOnly day) => day <= weight?.On && trend.TryGetValue(day, out var at) && !at.Gap ? at.TrendKg : null;
        var food = facts.Food.ToDictionary(day => day.Date);
        var workouts = facts.Workouts.ToLookup(day => day);
        var days = new List<RecapDay>();
        for (var date = first; date <= to; date = date.AddDays(1))
        {
            var ate = food.TryGetValue(date, out var row);
            var target = ProgressMath.TargetAt(facts.DayTargets, date);
            days.Add(new RecapDay(
                date,
                TrendOn(date),
                TrendOn(date) is not null && trend[date].Measured,
                ate ? Round(row.Kcal) : null,
                ate ? Round(row.Protein) : null,
                target?.Kcal,
                target?.Protein,
                workouts[date].Count()));
        }

        return new MonthRecap(
            Name(first),
            first,
            to,
            days,
            TrendOn(first.AddDays(-1)),
            months,
            ChangeOf(first, months, facts, weighed, trend, settings.Weight),
            TrainingCard.Phases(facts.Targets.Select(row => (row.Date, row.Kcal, row.Tdee)).ToList(), to, numbers.Card.Phases)
                .Where(phase => phase.To >= first)
                .Select(phase => phase.From < first ? phase with { From = first } : phase)
                .ToList(),
            []);
    }

    private static RecapMonth MonthOf(DateOnly first, RecapFacts facts, IReadOnlyList<DateOnly> weighed, IReadOnlyDictionary<DateOnly, TrendDay> trend, TrainingNumbers numbers)
    {
        var to = End(first);
        bool In(DateOnly day) => day >= first && day <= to;
        var food = facts.Food.Where(day => In(day.Date)).ToList();
        var enough = food.Count >= numbers.Recap.FoodDays;
        var targets = food.Select(day => ProgressMath.TargetAt(facts.DayTargets, day.Date)).OfType<(int Kcal, int Protein)>().ToList();
        return new RecapMonth(
            Name(first),
            food.Count,
            enough ? Round(food.Average(day => day.Kcal)) : null,
            enough ? Round(food.Average(day => day.Protein)) : null,
            targets.Count > 0 ? Round(targets.Average(target => (decimal)target.Kcal)) : null,
            targets.Count > 0 ? Round(targets.Average(target => (decimal)target.Protein)) : null,
            weighed.Count(In),
            WeightOf(first, weighed, trend, numbers.Recap.Weight),
            facts.Workouts.Count(In),
            facts.Sets.Where(set => In(set.Date)).Sum(set => set.Worth),
            facts.Records.Where(day => In(day.Key)).Sum(day => day.Value),
            BreakOf(first, facts.Workouts, numbers.Card.Strength.Fit.BreakDays, numbers.Recap.BreakInMonth));
    }

    /// <summary>
    /// A month's weight: the trend at its end when a weigh-in is near enough to know it, else on its last weigh-in.
    /// Null for a month without one, and never from across a fresh start.
    /// </summary>
    private static RecapWeight? WeightOf(DateOnly first, IReadOnlyList<DateOnly> weighed, IReadOnlyDictionary<DateOnly, TrendDay> trend, RecapWeightSettings settings)
    {
        var to = End(first);
        if (!weighed.Any(day => day >= first && day <= to))
        {
            return null;
        }

        var last = weighed.Last(day => day <= to);
        var near = weighed.Any(day => Math.Abs(day.DayNumber - to.DayNumber) <= settings.NearDays);
        var on = near && !trend[to].Gap ? to : last;
        return new RecapWeight(trend[on].TrendKg, on);
    }

    /// <summary>
    /// How far the weight moved: this month's reading minus the one before's, so it is always the difference of the two
    /// shown. From the month's first weigh-in when the month before has none, or a fresh start lies between them. Null
    /// with too few weigh-ins or days, or over a fresh start.
    /// </summary>
    private static RecapWeightChange? ChangeOf(
        DateOnly first,
        IReadOnlyList<RecapMonth> months,
        RecapFacts facts,
        IReadOnlyList<DateOnly> weighed,
        IReadOnlyDictionary<DateOnly, TrendDay> trend,
        RecapWeightSettings settings)
    {
        if (months[^1] is not { Weight: { } now } month || month.WeighIns < settings.WeighIns)
        {
            return null;
        }

        bool Joined(DateOnly from) => !trend.Values.Any(day => day.Gap && day.Date > from && day.Date < now.On);
        var start = weighed.First(day => day >= first);
        var from = months.Count > 1 && months[^2].Weight is { } before && Joined(before.On) ? before : new RecapWeight(trend[start].TrendKg, start);
        var days = now.On.DayNumber - from.On.DayNumber;
        if (days < settings.SpanDays || !Joined(from.On))
        {
            return null;
        }

        var kg = now.Kg - from.Kg;
        return new RecapWeightChange(kg, from.On, now.On, TrendWeight.Publish(kg * 7 / days), AimOf(from.On, now.On, facts.Targets));
    }

    /// <summary>What the targets between two days were meant to do to the weight, in kg a week; null before the first one.</summary>
    private static decimal? AimOf(DateOnly from, DateOnly to, IReadOnlyList<(DateOnly Date, int Kcal, int Protein, int Tdee)> targets)
    {
        var perDay = Enumerable.Range(from.DayNumber + 1, to.DayNumber - from.DayNumber)
            .Select(day => targets.Where(row => row.Date.DayNumber <= day).Select(row => (decimal?)(row.Kcal - row.Tdee)).LastOrDefault())
            .OfType<decimal>()
            .ToList();
        return perDay.Count == 0 ? null : TrendWeight.Publish(perDay.Average() * 7 / NutritionMath.KcalPerKg);
    }

    /// <summary>
    /// The break with the most days in the month: <paramref name="breakDays"/> or more in a row without a workout after
    /// one. It may start in the month before and still run at the month's end, but it belongs to this month only with
    /// <paramref name="inMonth"/> of its days in it.
    /// </summary>
    private static RecapBreak? BreakOf(DateOnly first, IReadOnlyList<DateOnly> workouts, int breakDays, int inMonth)
    {
        var to = End(first);
        var done = workouts.Where(day => day <= to).ToList();
        int InMonth((DateOnly From, DateOnly To) off) => Length(off.From < first ? first : off.From, off.To);
        return done
            .Select((day, i) => (From: day.AddDays(1), To: i + 1 < done.Count ? done[i + 1].AddDays(-1) : to))
            .Where(off => Length(off.From, off.To) >= breakDays && InMonth(off) >= inMonth)
            .OrderByDescending(InMonth)
            .Select(off => new RecapBreak(
                off.From,
                off.To,
                Length(off.From, off.To),
                done.Count(day => day >= first && day < off.From),
                done.Count(day => day > off.To)))
            .FirstOrDefault();
    }

    private const string Format = "yyyy-MM";

    private static string Name(DateOnly first) => first.ToString(Format, CultureInfo.InvariantCulture);

    private static DateOnly First(DateOnly day) => new(day.Year, day.Month, 1);

    private static DateOnly End(DateOnly first) => first.AddMonths(1).AddDays(-1);

    private static int Length(DateOnly from, DateOnly to) => to.DayNumber - from.DayNumber + 1;

    private static int Round(decimal value) => (int)Math.Round(value, MidpointRounding.AwayFromZero);
}

/// <summary>
/// A day of the month. <see cref="TrendKg"/> ends with the last day the weight is known and is null in a fresh-start
/// gap; <see cref="Measured"/> is as on Progress, solid or dashed. Food is null with nothing logged, the targets are the
/// ones in force that day.
/// </summary>
public sealed record RecapDay(DateOnly Date, decimal? TrendKg, bool Measured, int? Kcal, int? Protein, int? TargetKcal, int? TargetProtein, int Workouts);

/// <summary>
/// A month in the table. <see cref="Kcal"/> and <see cref="Protein"/> are averages over the logged days, null with fewer
/// than <see cref="RecapSettings.FoodDays"/>; the targets are averaged over the same days. <see cref="Sets"/> counts as
/// everywhere (a drop is half a set) and <see cref="Records"/> are new bests against all the workouts before.
/// </summary>
public sealed record RecapMonth(
    string Month,
    int FoodDays,
    int? Kcal,
    int? Protein,
    int? TargetKcal,
    int? TargetProtein,
    int WeighIns,
    RecapWeight? Weight,
    int Workouts,
    decimal Sets,
    int Records,
    RecapBreak? Break);

/// <summary>A month's weight and the day it's from: the month's last, or its last weigh-in when that's too far from it.</summary>
public sealed record RecapWeight(decimal Kg, DateOnly On);

/// <summary>How far the weight moved between two days, the pace that makes, and the pace the targets were set for.</summary>
public sealed record RecapWeightChange(decimal Kg, DateOnly From, DateOnly To, decimal KgPerWeek, decimal? AimKgPerWeek);

/// <summary>Days off training, first to last, and the month's workouts <see cref="Before"/> and <see cref="After"/> them.</summary>
public sealed record RecapBreak(DateOnly From, DateOnly To, int Days, int Before, int After);

/// <summary>What a recap is worked out from: everything the caller logged up to the month's end, oldest first.</summary>
/// <param name="Food">The days with something logged, added up.</param>
/// <param name="Workouts">The day of every workout done; two on one day are two.</param>
/// <param name="Sets">Every set that counts, and what it counts for.</param>
/// <param name="Records">New bests by day.</param>
public sealed record RecapFacts(
    IReadOnlyList<(DateOnly Date, decimal Kg)> WeighIns,
    IReadOnlyList<(DateOnly Date, decimal Kcal, decimal Protein)> Food,
    IReadOnlyList<(DateOnly Date, int Kcal, int Protein, int Tdee)> Targets,
    IReadOnlyList<DateOnly> Workouts,
    IReadOnlyList<(DateOnly Date, decimal Worth)> Sets,
    IReadOnlyDictionary<DateOnly, int> Records)
{
    public IReadOnlyList<(DateOnly Date, int Kcal, int Protein)> DayTargets { get; } = Targets.Select(row => (row.Date, row.Kcal, row.Protein)).ToList();
}
