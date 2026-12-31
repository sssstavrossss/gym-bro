using GymBro.Api.Data;
using GymBro.Api.Endpoints;
using GymBro.Api.Training;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Ai;

public sealed record AiNextWorkoutsAnswer(IReadOnlyList<AiNextWorkout> Workouts) : AiAnswer;

/// <summary>A running plan's next workout. What starts with Planned is the plan's own number, there when today's differs.</summary>
public sealed record AiNextWorkout(
    string Plan,
    string Kind,
    bool? Main,
    string Workout,
    DateOnly? On,
    string? AlreadyToday,
    int? Block,
    int Week,
    int? WeeksInBlock,
    bool? LighterWeek,
    string? Session,
    int? Minutes,
    int? PlannedMinutes,
    int? Sets,
    int? PlannedSets,
    IReadOnlyList<string>? Why,
    IReadOnlyList<AiNextExercise>? Exercises,
    IReadOnlyList<string>? NotToday,
    IReadOnlyList<ComingDay>? ComingDays);

public sealed record AiNextExercise(
    string Name,
    int Sets,
    int? PlannedSets,
    string? Reps,
    int? Seconds,
    int? Metres,
    int? Minutes,
    int? RepsInReserve,
    int? RestSeconds,
    string? Format,
    bool? SupersetWithPrevious,
    bool? Lighter,
    decimal? TryKg,
    IReadOnlyList<int>? TryReps,
    IReadOnlyList<int>? TrySeconds,
    string? TryWhy,
    AiLastTime? Last);

/// <summary>The latest workout that had an exercise, and its sets without warm-ups.</summary>
public sealed record AiLastTime(DateOnly On, IReadOnlyList<AiSet> Sets);

/// <summary>What to train next as Train shows it, for a connected AI (README → Connected AIs). The app's rules decide (<see cref="AppRules"/>).</summary>
public static class AiNextWorkouts
{
    private const string LifeOff = "This workout, or the days after it, isn't quite as planned. The reason is under notes and life events, which is switched off.";

    public static async Task<AiNextWorkoutsAnswer> ReadAsync(AppDbContext db, AiPerson person, TimeProvider clock, bool withLife, CancellationToken cancellationToken)
    {
        var (workouts, previous) = await WorkoutsAsync(db, person, clock, cancellationToken);
        return person.Sign(new AiNextWorkoutsAnswer([.. workouts.Select(workout => Of(workout, previous, withLife, only: workouts.Count == 1))])
        {
            LeftOut = withLife ? null : ["life events"],
        });
    }

    private static async Task<(IReadOnlyList<NextWorkout> Workouts, IReadOnlyDictionary<string, PreviousSets> Previous)> WorkoutsAsync(
        AppDbContext db, AiPerson person, TimeProvider clock, CancellationToken cancellationToken)
    {
        var facts = await FactsAsync(db, person, await PlansAsync(db, person, clock, cancellationToken), cancellationToken);

        // Which exercises come up is the rules' answer, so they run once for that and again with the last time of each.
        var ids = AppRules.NextWorkouts(facts).SelectMany(workout => workout.Exercises).Select(exercise => exercise.Id).Distinct().ToList();
        var previous = await WorkoutEndpoints.PreviousAsync(db, person.UserId, ids, null, clock, cancellationToken);
        var items = ids.Select(ExerciseCatalog.Current.Find).OfType<Exercise>()
            .ToDictionary(item => item.Id, item => new ExerciseKind(item.Measure, item.Mechanic, item.Equipment, item.Category));
        return (AppRules.NextWorkouts(facts with { Previous = previous, Items = items }), previous);
    }

    /// <summary>What Train works out what comes next from.</summary>
    internal static async Task<NextWorkoutFacts> FactsAsync(AppDbContext db, AiPerson person, RunningPlans running, CancellationToken cancellationToken)
    {
        var since = person.Today.AddDays(-AiLimits.PastWorkoutDays);
        return new NextWorkoutFacts(
            person.Today,
            running.Plans,
            running.Week,
            (await LifeEndpoints.ListAsync(db, person.UserId, cancellationToken)).Events,
            await db.WorkoutSessions.AsNoTracking()
                .Where(row => row.UserId == person.UserId && row.LocalDate >= since)
                .OrderByDescending(row => row.LocalDate)
                .Select(row => new PastWorkout(row.LocalDate, row.Status, row.PlanWorkoutId, row.SequencePosition))
                .ToListAsync(cancellationToken),
            ExerciseRests.Read(await db.Profiles.AsNoTracking().Where(row => row.UserId == person.UserId).Select(row => row.ExerciseRests).FirstOrDefaultAsync(cancellationToken)));
    }

    /// <summary>
    /// The plans as Train gets them. A swap whose weeks are over is put back while they're read, which Train saves. A
    /// tool only reads, so this is never committed: the app saves it when it's next opened.
    /// </summary>
    private static async Task<RunningPlans> PlansAsync(AppDbContext db, AiPerson person, TimeProvider clock, CancellationToken cancellationToken)
    {
        await using var hold = await PlanHold.BeginAsync(db, person.UserId, cancellationToken);
        return await PlanEndpoints.AllAsync(db, person.UserId, clock, cancellationToken);
    }

    private static AiNextWorkout Of(NextWorkout workout, IReadOnlyDictionary<string, PreviousSets> previous, bool withLife, bool only) => new(
        workout.Plan,
        workout.Kind,
        only ? null : workout.Main,
        workout.Workout,
        workout.On,
        workout.Already,
        workout.Block,
        workout.Week,
        workout.Weeks,
        True(workout.LighterWeek),
        workout.Session,
        workout.Minutes,
        workout.PlannedMinutes,
        workout.Sets,
        workout.PlannedSets,
        Some(WhyOf(workout.Why, withLife)),
        Some([.. workout.Exercises.Select(exercise => Of(exercise, previous.GetValueOrDefault(exercise.Id)))]),
        Some([.. workout.NotToday.Select(AiWorkouts.ExerciseName)]),
        Some(workout.ComingDays));

    /// <summary>The reasons. One about a life event is only told when the person lets this AI see those; that there is one shows anyway.</summary>
    private static IReadOnlyList<string> WhyOf(IReadOnlyList<WhyChanged> why, bool withLife) =>
        withLife || !why.Any(item => item.Life)
            ? [.. why.Select(item => item.Text)]
            : [.. why.Where(item => !item.Life).Select(item => item.Text), LifeOff];

    private static AiNextExercise Of(NextExercise exercise, PreviousSets? last) => new(
        AiWorkouts.ExerciseName(exercise.Id),
        exercise.Sets,
        exercise.PlannedSets,
        exercise.Reps,
        exercise.Seconds,
        exercise.Metres,
        exercise.Minutes,
        exercise.InReserve,
        exercise.RestSeconds,
        exercise.Format,
        True(exercise.Joined),
        True(exercise.Lighter),
        exercise.TryKg,
        exercise.TryReps,
        exercise.TrySeconds,
        exercise.TryWhy,
        last is null ? null : new AiLastTime(last.Date, [.. last.Sets.Where(set => set.DoneAt is not null && set.Type != SetTypes.Warmup).Select(AiWorkouts.Of)]));

    private static bool? True(bool value) => value ? true : null;

    private static IReadOnlyList<T>? Some<T>(IReadOnlyList<T> items) => items.Count == 0 ? null : items;
}
