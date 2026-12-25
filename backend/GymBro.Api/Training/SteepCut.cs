using GymBro.Api.Data;
using GymBro.Api.Nutrition;
using GymBro.Api.Profiles;
using GymBro.Api.Progress;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Training;

/// <summary>
/// The diet beside the training (docs/training.md → Steep cuts): whether the person trains regularly, as a steep cut
/// is only worth saying then, their burn and how sure it is, and the cut going now, if there is one.
/// </summary>
public sealed record DietNow(bool Trains, DietBurn Burn, CutNow? Cut);

/// <summary>The burn in force, give or take <see cref="Sd"/> today, and when it was measured or last set.</summary>
public sealed record DietBurn(int Kcal, int Sd, bool Measured, DateOnly SetOn);

/// <summary>
/// The cut going now, <see cref="Since"/> its first day. <see cref="Target"/> is what's planned and <see cref="RateKg"/>
/// its rate (null when the profile has none). <see cref="Counted"/> of <see cref="Of"/> days have enough food logged;
/// with too few, <see cref="Eaten"/> and <see cref="Under"/> are null and <see cref="State"/> is planned.
/// <see cref="ChangedOn"/>: the rate changed on that day of the cut, and the days before it no longer count.
/// <see cref="Slower"/>: what each slower rate would be if it were saved today, quickest first.
/// <see cref="Kept"/>: the person said to keep it.
/// </summary>
public sealed record CutNow(
    DateOnly Since,
    DateOnly? ChangedOn,
    string State,
    decimal? RateKg,
    CutTarget Target,
    int Counted,
    int Of,
    CutEaten? Eaten,
    CutUnder? Under,
    IReadOnlyList<CutTarget> Slower,
    bool Kept);

/// <summary>A target at a rate: its calories and protein, and how far under the burn it is, in kcal and as a share.</summary>
public sealed record CutTarget(decimal? RateKg, int Kcal, int Protein, int Under, decimal Share);

/// <summary>The average day over the days that count.</summary>
public sealed record CutEaten(int Kcal, int Protein);

/// <summary>How far under the burn the average day was, and its range as the burn is unsure: in kcal and as a share.</summary>
public sealed record CutUnder(int Kcal, int Low, int High, decimal Share, decimal LowShare, decimal HighShare);

public static class CutStates
{
    /// <summary>Too few days to say what was eaten: only the plan is known.</summary>
    public const string Planned = "planned";
    public const string Fine = "fine";

    /// <summary>Past the line at the burn's middle, not at its low end.</summary>
    public const string Unsure = "unsure";

    /// <summary>Past the line even at the burn's low end.</summary>
    public const string Steep = "steep";
}

/// <summary>
/// How steep the cut going now is (docs/training.md → Steep cuts), from the food log against the burn. Worked out on
/// each request from the caller's own rows; only the answer "keep it" is stored, on the profile.
/// </summary>
public static class SteepCut
{
    /// <summary>The diet now; null without a target yet.</summary>
    /// <param name="phase">The diet phase going now (<see cref="TrainingCard.Phases"/>).</param>
    /// <param name="workouts">The day of every workout done.</param>
    public static async Task<DietNow?> ReadAsync(
        AppDbContext db,
        string userId,
        DateOnly today,
        DietPhase? phase,
        IReadOnlyList<DateOnly> workouts,
        LifeCalendar life,
        TrainingNumbers numbers,
        CancellationToken cancellationToken)
    {
        var profile = await db.Profiles.AsNoTracking().FirstOrDefaultAsync(row => row.UserId == userId, cancellationToken);
        var targets = await db.TargetHistories.AsNoTracking()
            .Where(row => row.UserId == userId && row.EffectiveDate <= today)
            .OrderBy(row => row.EffectiveDate).ThenBy(row => row.CreatedAt).ThenBy(row => row.Id)
            .ToListAsync(cancellationToken);
        var burn = BurnSeries.At(
            targets.Select(row => new BurnRow(row.EffectiveDate, row.Bmr, row.Tdee, row.FormulaTdee, row.BurnSdKcal, row.Reasons)).ToList(),
            today);
        if (profile is null || burn is null)
        {
            return null;
        }

        var trains = Trains(workouts, today, life, numbers);
        var shown = new DietBurn(burn.Kcal, burn.SdKcal, burn.Measured, burn.SetOn);
        if (phase is not { Kind: DietPhases.Cut } cut)
        {
            return new DietNow(trains, shown, null);
        }

        var settings = numbers.Card.Cut;
        var changed = RateChangedOn(targets.Where(row => row.EffectiveDate > cut.From).Select(row => (row.EffectiveDate, TargetDetails.Parse(row.Details))));
        var from = new[] { today.AddDays(-settings.Days), cut.From, changed ?? cut.From }.Max();
        var food = await db.LogEntries.AsNoTracking()
            .Where(row => row.UserId == userId && row.DeletedAt == null && row.LocalDate >= from && row.LocalDate < today)
            .GroupBy(row => row.LocalDate)
            .Select(group => new { Date = group.Key, Kcal = group.Sum(row => row.Kcal), Protein = group.Sum(row => row.Protein) })
            .ToListAsync(cancellationToken);
        var days = Counted(
            food.Select(day => (day.Date, day.Kcal, day.Protein)).ToList(),
            targets.Select(row => (row.EffectiveDate, row.Kcal, row.ProteinGrams)).ToList(),
            numbers.Card.Protein);

        var (state, eaten, under) = Read(days, burn.Kcal, burn.SdKcal, settings);
        var current = targets[^1];
        return new DietNow(trains, shown, new CutNow(
            cut.From,
            changed,
            state,
            profile.RateKgPerWeek,
            Target(profile.RateKgPerWeek, current.Kcal, current.ProteinGrams, current.Tdee),
            days.Count,
            today.DayNumber - from.DayNumber,
            eaten,
            under,
            await SlowerAsync(db, userId, profile, current, today, cancellationToken),
            profile.CutKeptOn >= cut.From && (profile.RateKgPerWeek ?? 0) <= profile.CutKeptRateKg));
    }

    /// <summary>
    /// Whether each of the last <see cref="CutSettings.Weeks"/> whole weeks had <see cref="CutSettings.Workouts"/>
    /// workouts. A week with fewer and an Away, a Not 100% or a race in it is left out, but not every one of them.
    /// </summary>
    public static bool Trains(IEnumerable<DateOnly> workouts, DateOnly today, LifeCalendar life, TrainingNumbers numbers)
    {
        var settings = numbers.Card.Cut;
        var perWeek = workouts.GroupBy(numbers.WeekStart).ToDictionary(week => week.Key, week => week.Count());
        var weeks = Enumerable.Range(1, settings.Weeks)
            .Select(back => numbers.WeekStart(today).AddDays(-7 * back))
            .Select(start => (Start: start, Enough: perWeek.GetValueOrDefault(start) >= settings.Workouts))
            .ToList();
        return weeks.Any(week => week.Enough) && weeks.All(week => week.Enough || life.Told(week.Start, week.Start.AddDays(6)) > 0);
    }

    /// <summary>
    /// The last day the rate changed. Saves on one day are read together, so a change undone the same day is none.
    /// </summary>
    /// <param name="targets">The cut's targets after its first day, oldest first.</param>
    public static DateOnly? RateChangedOn(IEnumerable<(DateOnly Date, TargetDetails? Details)> targets)
    {
        DateOnly? changed = null;
        foreach (var (date, details) in targets)
        {
            var rates = (details?.Changes ?? []).Where(change => change.Field == ProfileChange.Rate).ToList();
            if (rates.Count > 0 && rates[0].From != rates[^1].To)
            {
                changed = date;
            }
        }

        return changed;
    }

    /// <summary>
    /// The days that say how much was eaten: over, with at least <see cref="CardProteinSettings.EnoughKcal"/> of the
    /// day's own calorie target logged, as for a week's protein.
    /// </summary>
    public static IReadOnlyList<(decimal Kcal, decimal Protein)> Counted(
        IReadOnlyList<(DateOnly Date, decimal Kcal, decimal Protein)> food,
        IReadOnlyList<(DateOnly Date, int Kcal, int Protein)> targets,
        CardProteinSettings settings) =>
        food.Where(day => ProgressMath.TargetAt(targets, day.Date) is { } target && day.Kcal >= target.Kcal * settings.EnoughKcal)
            .Select(day => (day.Kcal, day.Protein))
            .ToList();

    /// <summary>What the days say against the burn: steep only when it is even at the burn's low end.</summary>
    public static (string State, CutEaten? Eaten, CutUnder? Under) Read(
        IReadOnlyList<(decimal Kcal, decimal Protein)> days, int burn, int sd, CutSettings settings)
    {
        if (days.Count < settings.MinDays)
        {
            return (CutStates.Planned, null, null);
        }

        var eaten = new CutEaten(NutritionMath.Round(days.Average(day => day.Kcal)), NutritionMath.Round(days.Average(day => day.Protein)));
        var (low, high) = (Math.Max(1, burn - sd), burn + sd);
        var state = Past(eaten.Kcal, low, settings) ? CutStates.Steep : Past(eaten.Kcal, burn, settings) ? CutStates.Unsure : CutStates.Fine;
        return (state, eaten, new CutUnder(
            burn - eaten.Kcal, low - eaten.Kcal, high - eaten.Kcal,
            Share(eaten.Kcal, burn), Share(eaten.Kcal, low), Share(eaten.Kcal, high)));
    }

    private static bool Past(int kcal, int burn, CutSettings settings) => kcal <= burn * (1 - settings.SteepShare);

    private static decimal Share(int kcal, int burn) => Math.Round((decimal)(burn - kcal) / burn, 3, MidpointRounding.AwayFromZero);

    private static CutTarget Target(decimal? rateKg, int kcal, int protein, int burn) => new(rateKg, kcal, protein, burn - kcal, Share(kcal, burn));

    /// <summary>The slower rates' targets as saving the profile would work them out: same weight, burn and floor.</summary>
    private static async Task<IReadOnlyList<CutTarget>> SlowerAsync(
        AppDbContext db, string userId, Profile profile, TargetHistory current, DateOnly today, CancellationToken cancellationToken)
    {
        if (profile.Goal != Goals.Lose || profile.RateKgPerWeek is not { } rate)
        {
            return [];
        }

        var weight = await WeightReader.ReadAsync(db, userId, today, cancellationToken);
        if (weight.UsedKg is not { } weightKg)
        {
            return [];
        }

        var input = ProfileRules.ToInput(profile, weightKg, today.Year);
        return ProfileRules.Rates.Where(item => item < rate).OrderDescending()
            .Select(item =>
            {
                var (result, _) = TargetBook.Retarget(input with { RateKgPerWeek = item }, current, null);
                return Target(item, result.Kcal, result.Protein, result.Tdee);
            })
            .ToList();
    }
}
