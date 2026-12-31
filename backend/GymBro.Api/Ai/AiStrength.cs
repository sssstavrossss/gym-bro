using GymBro.Api.Data;
using GymBro.Api.Endpoints;
using GymBro.Api.Training;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol;

namespace GymBro.Api.Ai;

public sealed record AiStrengthAnswer(IReadOnlyList<AiLift>? Lifts, AiWeeklySets SetsAWeek) : AiAnswer;

/// <summary><paramref name="LastDone"/> is there for one that's too early to say or not done lately.</summary>
public sealed record AiLift(string Name, string Read, string? Says, DateOnly? LastDone);

public sealed record AiWeeklySets(int Weeks, string Aim, IReadOnlyList<AiMuscleSets>? Muscles, string? Says);

public sealed record AiMuscleSets(string Name, decimal Sets, bool? LeftBehind, bool? GrowingFirst);

/// <summary>
/// One lift over time. <paramref name="IncludesBodyWeight"/>: its kg are the part of the body weight it moves plus what
/// was added, as for a pull-up.
/// </summary>
public sealed record AiLiftAnswer(
    string Exercise,
    string Read,
    string? Says,
    DateOnly? Since,
    int? WorkoutsSince,
    bool? IncludesBodyWeight,
    AiEstimatedMax? EstimatedMax,
    IReadOnlyList<AiLift>? SameMuscle,
    string Trying,
    string? SwappedFor,
    IReadOnlyList<string>? CouldTry,
    IReadOnlyList<AiLiftWeek> ByWeek) : AiAnswer;

public sealed record AiEstimatedMax(decimal NowKg, decimal PlusMinusKg, DateOnly On, decimal BestKg, string BestSet, DateOnly BestOn);

/// <summary>A week's best day with the lift. <paramref name="Lighter"/>: it was meant to be a light one.</summary>
public sealed record AiLiftWeek(DateOnly On, string BestSet, decimal? EstimatedMaxKg, bool? Lighter);

/// <summary>
/// How strong the person is getting, for a connected AI (README → Connected AIs): what Progress and an exercise's page
/// say. The app's rules decide (<see cref="AppRules"/>).
/// </summary>
public static class AiStrength
{
    private const string HoldingUnsaid = "Not going up, and the app doesn't call it stuck. The reason is under food and weight, which is switched off.";

    public static async Task<AiAnswer> ReadAsync(AppDbContext db, AiPerson person, string? exercise, TimeProvider clock, bool withFood, CancellationToken cancellationToken)
    {
        // A swap whose weeks are over is put back while the plans are read. A tool only reads, so that's never
        // committed, and everything after it has to read what it left.
        await using var hold = await PlanHold.BeginAsync(db, person.UserId, cancellationToken);
        var facts = await FactsAsync(db, person, clock, cancellationToken);
        var strength = AppRules.Strength(facts);
        if (string.IsNullOrWhiteSpace(exercise))
        {
            return Signed(person, Of(strength, facts.Numbers, withFood), hidden: !withFood && strength.Lifts.Any(lift => lift.Kind == LiftReads.Holding));
        }

        var asked = Asked(exercise, facts.Numbers.Lifts);
        var read = strength.Lifts.First(lift => lift.Id == asked.ExerciseId);
        var offered = await OfferedAsync(db, person, read, cancellationToken);
        return Signed(person, Of(read, asked, offered, strength, facts, withFood), hidden: !withFood && (asked.BodyWeight || read.Kind == LiftReads.Holding));
    }

    private static T Signed<T>(AiPerson person, T answer, bool hidden) where T : AiAnswer =>
        person.Sign(answer with { LeftOut = hidden ? ["food", "weight"] : null });

    private static async Task<StrengthFacts> FactsAsync(AppDbContext db, AiPerson person, TimeProvider clock, CancellationToken cancellationToken)
    {
        var running = await PlanEndpoints.AllAsync(db, person.UserId, clock, cancellationToken);
        return new StrengthFacts(
            await CardNumbers.ReadAsync(db, person.UserId, person.Today, "all", cancellationToken),
            running.Plans,
            running.Tries,
            (await LifeEndpoints.ListAsync(db, person.UserId, cancellationToken)).Events,
            await db.Profiles.AsNoTracking().Where(row => row.UserId == person.UserId).Select(row => row.TrainingPriorities).FirstOrDefaultAsync(cancellationToken) ?? []);
    }

    /// <summary>The kinds of change the lift's plan has room for; null when no plan has it, and it's all by hand.</summary>
    private static async Task<IReadOnlyList<string>?> OfferedAsync(AppDbContext db, AiPerson person, LiftStrength read, CancellationToken cancellationToken)
    {
        if (read.CouldTry.Count == 0 || ExerciseCatalog.Current.Find(read.Id) is not { } exercise)
        {
            return null;
        }

        var (plan, options) = await LiftTryEndpoints.OfferedAsync(db, person.UserId, exercise, read.Kind, person.Today, cancellationToken);
        return plan is null ? null : [.. options.Select(option => option.Kind)];
    }

    /// <summary>
    /// The lift a name means: the library's name, or Strong's or Hevy's, and else the one lift done with all its words
    /// ("incline press"). Several, or none, is refused with what to ask for instead.
    /// </summary>
    private static CardLift Asked(string name, IReadOnlyList<CardLift> lifts)
    {
        var known = ExerciseMatcher.Match(name);
        if (lifts.FirstOrDefault(lift => lift.ExerciseId == known) is { } same)
        {
            return same;
        }

        var words = Words(name);
        var close = known is null ? lifts.Where(lift => words.IsSubsetOf(Words(AiWorkouts.ExerciseName(lift.ExerciseId)))).ToList() : [];
        return close switch
        {
            [var one] => one,
            [] => throw new McpException(
                $"There's no estimated max for \"{name.Trim()}\": it hasn't been done, or it isn't done with a weight and reps. Call this without `exercise` for the lifts that have one, and get_workouts for the sets of any other."),
            _ => throw new McpException($"Which one is \"{name.Trim()}\"? {string.Join(", ", close.Select(lift => AiWorkouts.ExerciseName(lift.ExerciseId)))}."),
        };
    }

    /// <summary>A name's words, "presses" as "press" and "squats" as "squat".</summary>
    private static HashSet<string> Words(string name) => [.. ExerciseMatcher.Words(name).Split(' ').Select(One)];

    private static string One(string word) => word switch
    {
        _ when word.EndsWith("sses", StringComparison.Ordinal) || word.EndsWith("ches", StringComparison.Ordinal) => word[..^2],
        _ when word.EndsWith('s') && !word.EndsWith("ss", StringComparison.Ordinal) => word[..^1],
        _ => word,
    };

    private static AiStrengthAnswer Of(Strength strength, CardNumbers numbers, bool withFood)
    {
        var last = numbers.Lifts.ToDictionary(lift => lift.ExerciseId, lift => lift.Points[^1].Date);
        return new(
            Some([.. strength.Lifts.Select(lift => Of(lift, last, withFood))]),
            new AiWeeklySets(
                strength.Sets.Weeks,
                $"{strength.Sets.Aim.Low}–{strength.Sets.Aim.High}",
                Some([.. strength.Sets.Muscles.Select(muscle => new AiMuscleSets(muscle.Name, muscle.Sets, True(muscle.LeftBehind), True(muscle.GrowingFirst)))]),
                strength.Sets.Muscles.Count > 0 ? strength.Sets.Says : "Too early to say: there aren't enough weeks of training to look back on yet."));
    }

    private static AiLift Of(LiftStrength lift, IReadOnlyDictionary<string, DateOnly> last, bool withFood) => new(
        AiWorkouts.ExerciseName(lift.Id),
        ReadOf(lift.Kind, withFood),
        SaysOf(lift, withFood),
        lift.Kind is LiftReads.Few or LiftReads.Away ? last[lift.Id] : null);

    private static AiLiftAnswer Of(LiftStrength read, CardLift lift, IReadOnlyList<string>? offered, Strength strength, StrengthFacts facts, bool withFood)
    {
        // What a pull-up weighs is mostly the person.
        var withKg = withFood || !lift.BodyWeight;
        var main = facts.Numbers.Muscles[lift.ExerciseId].Main;
        var last = facts.Numbers.Lifts.ToDictionary(item => item.ExerciseId, item => item.Points[^1].Date);
        var tried = facts.Tries.FirstOrDefault(item => item.ExerciseId == lift.ExerciseId && item.State != TryShown.Quiet);
        return new(
            AiWorkouts.ExerciseName(lift.ExerciseId),
            ReadOf(read.Kind, withFood),
            SaysOf(read, withFood),
            read.Since,
            read.Workouts,
            True(lift.BodyWeight && withKg),
            withKg ? MaxOf(lift) : null,
            Some([.. strength.Lifts
                .Where(other => other.Id != lift.ExerciseId && other.Kind != LiftReads.Away && facts.Numbers.Muscles[other.Id].Main.Intersect(main).Any())
                .Select(other => Of(other, last, withFood))]),
            read.Trying ?? "nothing now",
            tried?.SwapTo is { } swap ? AiWorkouts.ExerciseName(swap) : null,
            Some([.. read.CouldTry.Where(way => offered is null || offered.Contains(way.Kind)).Select(way => way.Text)]),
            [.. lift.Points
                .GroupBy(point => TrainingNumbers.Current.WeekStart(point.Date))
                .TakeLast(AiLimits.LiftWeeks)
                .Select(week => week.MaxBy(point => point.Value)!)
                .Select(point => new AiLiftWeek(point.Date, SetOf(point, withKg), withKg ? Tenth(point.Value) : null, True(point.Light)))]);
    }

    /// <summary>Now is the latest day that wasn't meant to be light, as the app's own line reads it.</summary>
    private static AiEstimatedMax MaxOf(CardLift lift)
    {
        var now = lift.Points.LastOrDefault(point => !point.Light) ?? lift.Points[^1];
        var best = lift.Points.MaxBy(point => point.Value)!;
        // The app's possible range, which is twice the likely one.
        return new(Tenth(now.Value), Tenth(now.Likely * 2), now.Date, Tenth(best.Value), SetOf(best, withKg: true), best.Date);
    }

    private static string SetOf(LiftPoint point, bool withKg) => withKg
        ? FormattableString.Invariant($"{(point.BodyKg is null ? point.Kg : Tenth(point.Kg)):0.##} kg × {point.Reps}")
        : $"{point.Reps} reps";

    private static string ReadOf(string kind, bool withFood) => kind switch
    {
        LiftReads.Up => "going up",
        LiftReads.Flat => "flat",
        LiftReads.Slip => "going down",
        LiftReads.Holding => withFood ? "holding on a cut" : "holding",
        LiftReads.Back => "coming back",
        LiftReads.Away => "not done lately",
        LiftReads.Quiet => "left alone",
        _ => "too early to say",
    };

    private static string? SaysOf(LiftStrength lift, bool withFood) => lift.Kind == LiftReads.Holding && !withFood ? HoldingUnsaid : lift.Says;

    private static decimal Tenth(decimal value) => Math.Round(value, 1, MidpointRounding.AwayFromZero);

    private static bool? True(bool value) => value ? true : null;

    private static IReadOnlyList<T>? Some<T>(IReadOnlyList<T> items) => items.Count == 0 ? null : items;
}
