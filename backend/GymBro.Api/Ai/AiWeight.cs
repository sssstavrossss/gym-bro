using GymBro.Api.Data;
using GymBro.Api.Nutrition;
using GymBro.Api.Progress;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Ai;

public sealed record AiWeightAnswer(
    DateOnly From,
    DateOnly To,
    AiTrend? TrendAtStart,
    AiTrend? TrendAtEnd,
    decimal? TrendChangeKg,
    decimal? TrendKgPerWeek,
    AiGoal? Goal,
    AiBurn? Burn,
    IReadOnlyList<AiReading> WeighIns) : AiAnswer;

/// <summary>The smoothed weight on a day, and how sure it is.</summary>
public sealed record AiTrend(DateOnly Date, decimal Kg, decimal PlusMinusKg);

/// <summary>A reading and the trend it left. No trend while there are too few readings.</summary>
public sealed record AiReading(DateOnly Date, decimal Kg, decimal? TrendKg = null);

public sealed record AiGoal(string Direction, decimal? GoalWeightKg, decimal? KgPerWeek);

/// <summary>The energy a day uses. <paramref name="Measured"/> is read from food and weight; otherwise it's a formula's guess.</summary>
public sealed record AiBurn(int Kcal, int PlusMinusKcal, bool Measured, DateOnly SetOn);

/// <summary>Weigh-ins, the trend through them, the goal and the burn, for a connected AI (README → Connected AIs).</summary>
public static class AiWeight
{
    public static async Task<AiWeightAnswer> ReadAsync(AppDbContext db, AiPerson person, AiDays days, CancellationToken cancellationToken) =>
        (await ReadWithLineAsync(db, person, days, cancellationToken)).Answer;

    /// <summary>The answer, and the trend on each of its days. A day the trend can't tell is left out.</summary>
    public static async Task<(AiWeightAnswer Answer, IReadOnlyDictionary<DateOnly, AiTrend> Line)> ReadWithLineAsync(
        AppDbContext db, AiPerson person, AiDays days, CancellationToken cancellationToken)
    {
        // As it stood on the last day asked about: weigh-ins after it would move the line they ask about.
        var weighIns = (await db.WeighIns.AsNoTracking()
                .Where(row => row.UserId == person.UserId && row.LocalDate <= days.To)
                .OrderBy(row => row.LocalDate)
                .Select(row => new { row.LocalDate, row.Kg })
                .ToListAsync(cancellationToken))
            .Select(row => (row.LocalDate, row.Kg))
            .ToList();
        var trend = TrendWeight.Compute(weighIns, days.To);
        var line = trend.Days
            .Where(day => day.Date >= days.From && day.Date <= days.To && !day.Gap)
            .ToDictionary(day => day.Date, day => new AiTrend(day.Date, day.TrendKg, day.BandKg));
        var ends = line.Values.OrderBy(day => day.Date).ToList();
        var profile = await db.Profiles.AsNoTracking().FirstOrDefaultAsync(row => row.UserId == person.UserId, cancellationToken);
        var answer = person.Sign(new AiWeightAnswer(
            days.From,
            days.To,
            ends.FirstOrDefault(),
            ends.LastOrDefault(),
            ProgressMath.TrendChange([.. ends.Select(day => (decimal?)day.Kg)]),
            trend.RateKgPerWeek,
            profile is null ? null : GoalOf(profile),
            await BurnAsync(db, person, days.To, cancellationToken),
            [
                .. weighIns.Where(row => row.LocalDate >= days.From)
                    .Select(row => new AiReading(row.LocalDate, row.Kg, line.GetValueOrDefault(row.LocalDate)?.Kg)),
            ]));
        return (answer, line);
    }

    /// <summary>The burn in force on <paramref name="day"/>, or null before there was one.</summary>
    public static async Task<AiBurn?> BurnAsync(AppDbContext db, AiPerson person, DateOnly day, CancellationToken cancellationToken)
    {
        var burns = (await db.TargetHistories.AsNoTracking()
                .Where(row => row.UserId == person.UserId && row.EffectiveDate <= day)
                .OrderBy(row => row.EffectiveDate).ThenBy(row => row.CreatedAt).ThenBy(row => row.Id)
                .Select(row => new { row.EffectiveDate, row.Bmr, row.Tdee, row.FormulaTdee, row.BurnSdKcal, row.Reasons })
                .ToListAsync(cancellationToken))
            .Select(row => new BurnRow(row.EffectiveDate, row.Bmr, row.Tdee, row.FormulaTdee, row.BurnSdKcal, row.Reasons))
            .ToList();
        return BurnSeries.At(burns, day) is { } burn ? new AiBurn(burn.Kcal, burn.SdKcal, burn.Measured, burn.SetOn) : null;
    }

    /// <summary>Holding a weight has no rate and nothing to reach.</summary>
    private static AiGoal GoalOf(Profile profile) =>
        profile.Goal == Goals.Maintain ? new(profile.Goal, null, null) : new(profile.Goal, profile.GoalWeightKg, profile.RateKgPerWeek);
}
