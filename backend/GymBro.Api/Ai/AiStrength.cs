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
/// was added, as for a pull-up. <paramref name="Result"/>: the lift's change since what was tried began, once it's over.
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
    string? Result,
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
    private const string BodyWeightUnsaid = "How it's going counts body weight, so it isn't told. get_workouts has its reps and the weight added.";

    private static readonly SemaphoreSlim Turns = new(AiLimits.StrengthAtOnce);

    public static async Task<AiAnswer> ReadAsync(AppDbContext db, AiPerson person, string? exercise, TimeProvider clock, bool withFood, CancellationToken cancellationToken)
    {
        // Waits here, before it holds the plans or a database connection.
        await Turns.WaitAsync(cancellationToken);
        try
        {
            return person.Sign(await AnswerAsync(db, person, exercise, clock, withFood, cancellationToken) with { LeftOut = withFood ? null : ["food", "weight"] });
        }
        finally
        {
            Turns.Release();
        }
    }

    private static async Task<AiAnswer> AnswerAsync(AppDbContext db, AiPerson person, string? exercise, TimeProvider clock, bool withFood, CancellationToken cancellationToken)
    {
        // A swap whose weeks are over is put back while the plans are read. A tool only reads, so that's never
        // committed, and everything after it has to read what it left.
        await using var hold = await PlanHold.BeginAsync(db, person.UserId, cancellationToken);
        var facts = await FactsAsync(db, person, clock, withFood, cancellationToken);
        var strength = AppRules.Strength(facts);
        if (string.IsNullOrWhiteSpace(exercise))
        {
            return Of(strength, facts.Numbers, withFood);
        }

        var asked = Asked(exercise, facts.Numbers.Lifts);
        var read = strength.Lifts.First(lift => lift.Id == asked.ExerciseId);
        var offered = await OfferedAsync(db, person, read, cancellationToken);
        return Of(read, asked, offered, strength, facts, withFood);
    }

    /// <summary>
    /// Without food and weight the numbers are worked out without them too. Hiding only what's told would leave a cut's
    /// dates in when a read counts from, and body weight in which set was the best and which week was light.
    /// </summary>
    private static async Task<StrengthFacts> FactsAsync(AppDbContext db, AiPerson person, TimeProvider clock, bool withFood, CancellationToken cancellationToken)
    {
        var running = await PlanEndpoints.AllAsync(db, person.UserId, clock, cancellationToken);
        return new StrengthFacts(
            await CardNumbers.ReadAsync(db, person.UserId, person.Today, "all", cancellationToken, foodAndWeight: withFood),
            [.. running.Plans.Select(plan => new StrengthPlan(plan.Kind, plan.Split, plan.Experience, plan.Priorities))],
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

        // The library's own name means that exercise and no other, done or not.
        var exact = known is not null && string.Equals(AiWorkouts.ExerciseName(known), name.Trim(), StringComparison.OrdinalIgnoreCase);
        var words = Words(name);
        var close = !exact ? lifts.Where(lift => words.IsSubsetOf(Words(AiWorkouts.ExerciseName(lift.ExerciseId)))).ToList() : [];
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
        var done = numbers.Lifts.ToDictionary(lift => lift.ExerciseId);
        return new(
            Some([.. strength.Lifts.Select(lift => Of(lift, done[lift.Id], withFood))]),
            new AiWeeklySets(
                strength.Sets.Weeks,
                $"{strength.Sets.Aim.Low}–{strength.Sets.Aim.High}",
                Some([.. strength.Sets.Muscles.Select(muscle => new AiMuscleSets(muscle.Name, muscle.Sets, True(muscle.LeftBehind), True(muscle.GrowingFirst)))]),
                strength.Sets.Muscles.Count > 0 ? strength.Sets.Says : "Too early to say: there aren't enough weeks of training to look back on yet."));
    }

    private static AiLift Of(LiftStrength read, CardLift lift, bool withFood)
    {
        var (word, says) = Worded(read, lift, withFood);
        return new(AiWorkouts.ExerciseName(lift.ExerciseId), word, says, read.Kind is LiftReads.Few or LiftReads.Away ? lift.Points[^1].Date : null);
    }

    private static AiLiftAnswer Of(LiftStrength read, CardLift lift, IReadOnlyList<string>? offered, Strength strength, StrengthFacts facts, bool withFood)
    {
        // What a pull-up weighs is mostly the person. Without food and weight that part is made up, so only its reps are told.
        var told = withFood || !lift.BodyWeight;
        var (word, says) = Worded(read, lift, withFood);
        var main = facts.Numbers.Muscles[lift.ExerciseId].Main;
        var done = facts.Numbers.Lifts.ToDictionary(item => item.ExerciseId);
        var tried = facts.Tries.FirstOrDefault(item => item.ExerciseId == lift.ExerciseId && item.State != TryShown.Quiet);
        return new(
            AiWorkouts.ExerciseName(lift.ExerciseId),
            word,
            says,
            told ? read.Since : null,
            told ? read.Workouts : null,
            True(lift.BodyWeight),
            told ? MaxOf(lift) : null,
            Some([.. strength.Lifts
                .Where(other => other.Id != lift.ExerciseId && other.Kind != LiftReads.Away && facts.Numbers.Muscles[other.Id].Main.Intersect(main).Any())
                .Select(other => Of(other, done[other.Id], withFood))]),
            read.Trying ?? "nothing now",
            told ? read.Result : null,
            tried?.SwapTo is { } swap ? AiWorkouts.ExerciseName(swap) : null,
            told ? Some([.. read.CouldTry.Where(way => offered is null || offered.Contains(way.Kind)).Select(way => way.Text)]) : null,
            [.. lift.Points
                .GroupBy(point => TrainingNumbers.Current.WeekStart(point.Date))
                .TakeLast(AiLimits.LiftWeeks)
                .Select(week => week.MaxBy(point => told ? point.Value : point.Reps)!)
                .Select(point => new AiLiftWeek(point.Date, SetOf(point, told), told ? Tenth(point.Value) : null, True(point.Light)))]);
    }

    /// <summary>Now is the latest day that wasn't meant to be light, and with only light days there is none, as on the lift's page.</summary>
    private static AiEstimatedMax? MaxOf(CardLift lift)
    {
        if (lift.Points.LastOrDefault(point => !point.Light) is not { } now)
        {
            return null;
        }

        var best = lift.Points.MaxBy(point => point.Value)!;
        // The app's possible range, of which a day keeps the likely part.
        var possible = now.Likely / TrainingNumbers.Current.Card.LikelyShare;
        return new(Tenth(now.Value), Tenth(possible), now.Date, Tenth(best.Value), SetOf(best, withKg: true), best.Date);
    }

    private static string SetOf(LiftPoint point, bool withKg) => withKg
        ? FormattableString.Invariant($"{(point.BodyKg is null ? point.Kg : Tenth(point.Kg)):0.##} kg × {point.Reps}")
        : $"{point.Reps} reps";

    /// <summary>
    /// The read, and the app's words for it. Without food and weight a body-weight lift is worked out from a made-up
    /// weight, so only too early and not done lately are told of it.
    /// </summary>
    private static (string Read, string? Says) Worded(LiftStrength read, CardLift lift, bool withFood) =>
        !withFood && lift.BodyWeight && read.Kind is not (LiftReads.Few or LiftReads.Away)
            ? ("not told", BodyWeightUnsaid)
            : (ReadOf(read.Kind), read.Says);

    private static string ReadOf(string kind) => kind switch
    {
        LiftReads.Up => "going up",
        LiftReads.Flat => "flat",
        LiftReads.Slip => "going down",
        LiftReads.Holding => "holding on a cut",
        LiftReads.Back => "coming back",
        LiftReads.Away => "not done lately",
        LiftReads.Quiet => "left alone",
        _ => "too early to say",
    };

    private static decimal Tenth(decimal value) => Math.Round(value, 1, MidpointRounding.AwayFromZero);

    private static bool? True(bool value) => value ? true : null;

    private static IReadOnlyList<T>? Some<T>(IReadOnlyList<T> items) => items.Count == 0 ? null : items;
}
