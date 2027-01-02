using GymBro.Api.Data;
using GymBro.Api.Progress;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Ai;

public sealed record AiFoodAnswer(DateOnly From, DateOnly To, int DaysLogged, AiFoodAverages? Averages, IReadOnlyList<AiFoodDay> Days) : AiAnswer;

/// <summary>A day's average over <paramref name="OverDays"/> logged days, today left out: it isn't over.</summary>
public sealed record AiFoodAverages(int OverDays, AiNutrients Eaten, AiTarget? Target);

public sealed record AiFoodDay(DateOnly Date, AiNutrients? Eaten, AiTarget? Target, bool? Fasting, IReadOnlyList<AiFoodItem>? Foods);

/// <summary>The last three are null when none of the foods say how much they have.</summary>
public sealed record AiNutrients(decimal Kcal, decimal ProteinG, decimal CarbsG, decimal FatG, decimal? FibreG, decimal? SaturatedFatG, decimal? SodiumMg);

public sealed record AiTarget(int Kcal, int ProteinG, int CarbsG, int FatG);

/// <param name="Id">What prepare_meal takes for the same again. Only there for an AI that may prepare meals.</param>
public sealed record AiFoodItem(string? Id, string Time, string Name, decimal Amount, string Unit, decimal? Grams, decimal Kcal, decimal ProteinG, decimal CarbsG, decimal FatG);

/// <summary>What was eaten and the targets it was eaten under, for a connected AI (README → Connected AIs).</summary>
public static class AiFood
{
    public static async Task<AiFoodAnswer> ReadAsync(
        AppDbContext db, AiPerson person, AiDays days, bool withFoods, CancellationToken cancellationToken, bool withIds = false) =>
        (await ReadWithTargetsAsync(db, person, days, withFoods, cancellationToken, withIds)).Answer;

    /// <summary>The answer, and the target of any day, logged or not. A day after the last one asked about has that one's.</summary>
    public static async Task<(AiFoodAnswer Answer, Func<DateOnly, AiTarget?> TargetOn)> ReadWithTargetsAsync(
        AppDbContext db, AiPerson person, AiDays days, bool withFoods, CancellationToken cancellationToken, bool withIds = false)
    {
        var entries = db.LogEntries.AsNoTracking()
            .Where(row => row.UserId == person.UserId && row.DeletedAt == null && row.LocalDate >= days.From && row.LocalDate <= days.To);
        var eaten = await entries
            .GroupBy(row => row.LocalDate)
            .Select(group => new
            {
                Date = group.Key,
                Kcal = group.Sum(row => row.Kcal),
                Protein = group.Sum(row => row.Protein),
                Carbs = group.Sum(row => row.Carbs),
                Fat = group.Sum(row => row.Fat),
                // A food without one of these figures counts as 0, like the day totals on Home. The counts tell 0 from unknown.
                Fibre = group.Sum(row => row.Fiber ?? 0m),
                FibreKnown = group.Count(row => row.Fiber != null),
                SaturatedFat = group.Sum(row => row.SaturatedFat ?? 0m),
                SaturatedFatKnown = group.Count(row => row.SaturatedFat != null),
                Sodium = group.Sum(row => row.Sodium ?? (row.Salt ?? 0m) * ProgressMath.SodiumMgPerSaltGram),
                SodiumKnown = group.Count(row => row.Sodium != null || row.Salt != null),
            })
            .ToDictionaryAsync(
                row => row.Date,
                row => new AiNutrients(
                    row.Kcal, row.Protein, row.Carbs, row.Fat,
                    row.FibreKnown > 0 ? row.Fibre : null, row.SaturatedFatKnown > 0 ? row.SaturatedFat : null, row.SodiumKnown > 0 ? row.Sodium : null),
                cancellationToken);
        var fasting = await db.DayStatuses.AsNoTracking()
            .Where(row => row.UserId == person.UserId && row.Fasting && row.LocalDate >= days.From && row.LocalDate <= days.To)
            .Select(row => row.LocalDate)
            .ToHashSetAsync(cancellationToken);
        var targets = await TargetsAsync(db, person.UserId, days.To, cancellationToken);
        var foods = withFoods ? await FoodsAsync(entries, withIds, cancellationToken) : null;

        // Today is there with nothing logged too: what's left of it starts from its target.
        DateOnly[] today = person.Today >= days.From && person.Today <= days.To ? [person.Today] : [];
        var shown = eaten.Keys.Union(fasting).Union(today).Order()
            .Select(date => new AiFoodDay(
                date,
                eaten.TryGetValue(date, out var day) ? Rounded(day) : null,
                TargetOn(targets, date),
                fasting.Contains(date) ? true : null,
                foods?.GetValueOrDefault(date)))
            .ToList();
        return (person.Sign(new AiFoodAnswer(days.From, days.To, eaten.Count, Averages(eaten, targets, person.Today), shown)), date => TargetOn(targets, date));
    }

    /// <summary>The target of one day, or null when there was none yet.</summary>
    public static async Task<AiTarget?> TargetAsync(AppDbContext db, string userId, DateOnly date, CancellationToken cancellationToken) =>
        TargetOn(await TargetsAsync(db, userId, date, cancellationToken), date);

    private static async Task<List<(DateOnly, int, int, int, int)>> TargetsAsync(AppDbContext db, string userId, DateOnly until, CancellationToken cancellationToken) =>
        (await db.TargetHistories.AsNoTracking()
            .Where(row => row.UserId == userId && row.EffectiveDate <= until)
            .OrderBy(row => row.EffectiveDate).ThenBy(row => row.CreatedAt).ThenBy(row => row.Id)
            .Select(row => new { row.EffectiveDate, row.Kcal, row.ProteinGrams, row.FatGrams, row.CarbGrams })
            .ToListAsync(cancellationToken))
        .Select(row => (row.EffectiveDate, row.Kcal, row.ProteinGrams, row.FatGrams, row.CarbGrams))
        .ToList();

    private static AiFoodAverages? Averages(
        IReadOnlyDictionary<DateOnly, AiNutrients> eaten,
        IReadOnlyList<(DateOnly, int, int, int, int)> targets,
        DateOnly today)
    {
        var over = eaten.Where(day => day.Key != today).ToList();
        if (over.Count == 0)
        {
            return null;
        }

        decimal Of(Func<AiNutrients, decimal> read) => over.Average(day => read(day.Value));
        decimal? Known(Func<AiNutrients, decimal?> read) => over.Any(day => read(day.Value) is not null) ? over.Average(day => read(day.Value) ?? 0m) : null;
        var aimed = over.Select(day => TargetOn(targets, day.Key)).OfType<AiTarget>().ToList();
        int Aim(Func<AiTarget, int> read) => (int)Math.Round(aimed.Average(read), MidpointRounding.AwayFromZero);
        return new AiFoodAverages(
            over.Count,
            Rounded(new AiNutrients(
                Of(day => day.Kcal), Of(day => day.ProteinG), Of(day => day.CarbsG), Of(day => day.FatG),
                Known(day => day.FibreG), Known(day => day.SaturatedFatG), Known(day => day.SodiumMg))),
            aimed.Count == 0 ? null : new AiTarget(Aim(day => day.Kcal), Aim(day => day.ProteinG), Aim(day => day.CarbsG), Aim(day => day.FatG)));
    }

    private static AiTarget? TargetOn(IReadOnlyList<(DateOnly, int, int, int, int)> targets, DateOnly date) =>
        ProgressMath.TargetMacrosAt(targets, date) is { } target ? new AiTarget(target.Kcal, target.Protein, target.Carbs, target.Fat) : null;

    private static async Task<Dictionary<DateOnly, IReadOnlyList<AiFoodItem>>> FoodsAsync(IQueryable<LogEntry> entries, bool withIds, CancellationToken cancellationToken) =>
        (await entries.OrderBy(row => row.LoggedAt).ThenBy(row => row.Id).ToListAsync(cancellationToken))
            .GroupBy(row => row.LocalDate)
            .ToDictionary(day => day.Key, IReadOnlyList<AiFoodItem> (day) =>
            [
                .. day.Select(row => new AiFoodItem(
                    withIds ? new AiFoodId(AiFoodId.Entry, row.Id).ToString() : null,
                    row.LoggedAt.ToString("HH:mm"), row.Name, row.Amount, row.Unit, row.Grams,
                    Round(row.Kcal, 0), Round(row.Protein, 1), Round(row.Carbs, 1), Round(row.Fat, 1))),
            ]);

    private static AiNutrients Rounded(AiNutrients day) => new(
        Round(day.Kcal, 0), Round(day.ProteinG, 1), Round(day.CarbsG, 1), Round(day.FatG, 1),
        Round(day.FibreG, 1), Round(day.SaturatedFatG, 1), Round(day.SodiumMg, 0));

    private static decimal? Round(decimal? value, int digits) => value is { } known ? Round(known, digits) : null;

    /// <summary>An amount as people write it: 60, not 60.00.</summary>
    internal static decimal Bare(decimal amount) => amount / 1.0000000000000000000000000000m;

    internal static decimal Round(decimal value, int digits) => decimal.Round(value, digits, MidpointRounding.AwayFromZero);
}
