using GymBro.Api.Data;
using GymBro.Api.Nutrition;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Profiles;

/// <summary>A weigh-in far enough from the trend before it that it's asked about first.</summary>
/// <param name="TrendKg">The trend on the day before it, or the setup weigh-in for a day before that one.</param>
public sealed record WeighInDoubt(decimal Kg, DateOnly Date, decimal TrendKg, decimal LimitKg)
{
    public decimal OffKg => Kg - TrendKg;
}

/// <summary>What a weigh-in has to keep to (README → Targets and trend weight), from the app and from a connected AI alike.</summary>
public static class WeighInRules
{
    public const decimal LowestKg = 30;

    public const decimal HighestKg = 300;

    public const string RangeMessage = "Weight should be between 30 and 300 kg, with at most two decimals.";

    public const string FutureMessage = "That date is in the future.";

    public const string DateWindowMessage = "A new weigh-in has to be from 7 days ago through today.";

    public const string OnlyWeighInMessage = "This is your only weigh-in, so it can't be deleted. Edit it instead.";

    public static bool Allowed(decimal kg) => NutritionMath.AtMostTwoDecimals(kg) && kg is >= LowestKg and <= HighestKg;

    /// <summary>A weigh-in that's there already can be changed however old it is.</summary>
    public static string? RejectDay(DateOnly date, DateOnly today, bool there) =>
        date > today ? FutureMessage
        : !there && date < today.AddDays(-TrendWeight.WeighInWindowDays) ? DateWindowMessage
        : null;

    /// <summary>All of a person's weigh-ins, oldest first.</summary>
    public static async Task<List<(DateOnly Date, decimal Kg)>> ReadAsync(AppDbContext db, string userId, CancellationToken cancellationToken) =>
        (await db.WeighIns.AsNoTracking()
            .Where(row => row.UserId == userId)
            .OrderBy(row => row.LocalDate)
            .Select(row => new { row.LocalDate, row.Kg })
            .ToListAsync(cancellationToken))
        .ConvertAll(row => (row.LocalDate, row.Kg));

    /// <summary>
    /// Compares with the trend on the day before <paramref name="date"/>.
    /// The threshold grows by 1 kg per full week since the previous real weigh-in.
    /// A new date before the setup weigh-in has no earlier trend, so it is compared with that weigh-in.
    /// </summary>
    /// <param name="weighIns">The person's weigh-ins, oldest first. One on <paramref name="date"/> itself makes no difference.</param>
    public static WeighInDoubt? Doubt(IReadOnlyList<(DateOnly Date, decimal Kg)> weighIns, DateOnly date, decimal kg, bool there)
    {
        var earlier = weighIns.Where(row => row.Date < date).ToList();
        decimal reference;
        int daysSince;
        if (TrendWeight.Compute(earlier, date.AddDays(-1)).TrendKg is decimal trend)
        {
            (reference, daysSince) = (trend, date.DayNumber - earlier[^1].Date.DayNumber);
        }
        else if (!there && weighIns.Count > 0 && weighIns[0].Date > date)
        {
            (reference, daysSince) = (TrendWeight.Publish(weighIns[0].Kg), weighIns[0].Date.DayNumber - date.DayNumber);
        }
        else
        {
            return null;
        }

        var doubt = new WeighInDoubt(kg, date, reference, TrendWeight.TypoThresholdKg(daysSince));
        return Math.Abs(doubt.OffKg) > doubt.LimitKg ? doubt : null;
    }
}
