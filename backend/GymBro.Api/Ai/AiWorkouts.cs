using GymBro.Api.Data;
using GymBro.Api.Endpoints;
using GymBro.Api.Training;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Ai;

public sealed record AiWorkoutsAnswer(DateOnly From, DateOnly To, int Done, IReadOnlyList<AiWorkout> Workouts) : AiAnswer;

/// <summary>One workout. <paramref name="Sets"/> counts as the app does: no warm-ups, and a drop set is half.</summary>
public sealed record AiWorkout(
    DateOnly Date,
    string? Name,
    string Kind,
    bool? Skipped,
    int? Minutes,
    string? Effort,
    decimal? Sets,
    decimal? VolumeKg,
    decimal? DistanceM,
    AiPlanPlace? Plan,
    string? Notes,
    IReadOnlyList<AiExerciseDone>? Exercises,
    IReadOnlyList<AiCircuit>? Circuits);

/// <summary>The plan a workout came from and where in it.</summary>
public sealed record AiPlanPlace(string Name, int? Block, int? Week);

public sealed record AiExerciseDone(string Name, decimal? Sets, AiSet? TopSet, IReadOnlyList<AiSet>? EachSet);

/// <summary>A set. <paramref name="Type"/> is only there for a warm-up or a drop set.</summary>
public sealed record AiSet(string? Type, decimal? Kg, int? Reps, int? RepsInReserve, decimal? Metres, int? Seconds, int? Calories);

/// <summary>A block done on the clock and its score.</summary>
public sealed record AiCircuit(string Format, int? Minutes, int? EveryMinutes, int? Rounds, int? Reps, int? Seconds);

/// <summary>Workouts done and skipped, for a connected AI (README → Connected AIs).</summary>
public static class AiWorkouts
{
    public static async Task<AiWorkoutsAnswer> ReadAsync(
        AppDbContext db, AiPerson person, AiDays days, bool withSets, bool withNotes, CancellationToken cancellationToken)
    {
        var sessions = await db.WorkoutSessions.AsNoTracking()
            .Where(row => row.UserId == person.UserId && row.LocalDate >= days.From && row.LocalDate <= days.To)
            .Include(row => row.Sets)
            .OrderBy(row => row.LocalDate).ThenBy(row => row.StartedAt ?? row.CreatedAt).ThenBy(row => row.Id)
            .ToListAsync(cancellationToken);
        var plans = await db.TrainingPlans.AsNoTracking()
            .Where(row => row.UserId == person.UserId)
            .Select(row => new { row.Id, row.Name, row.Kind, row.Split })
            .ToDictionaryAsync(row => row.Id, row => AiPlans.NameOf(row.Name, row.Kind, row.Split), cancellationToken);
        return person.Sign(new AiWorkoutsAnswer(
            days.From,
            days.To,
            sessions.Count(row => row.Status == WorkoutStatuses.Done),
            [.. sessions.Select(row => Of(row, plans, withSets, withNotes))])
        {
            LeftOut = withNotes ? null : ["notes"],
        });
    }

    private static AiWorkout Of(WorkoutSession session, IReadOnlyDictionary<Guid, string> plans, bool withSets, bool withNotes)
    {
        // What was done: a set never ticked is only a plan.
        var sets = session.Sets.Where(set => set.DoneAt is not null).OrderBy(set => set.Position).ToList();
        var circuits = TimedBlocks.Deserialize(session.Blocks)
            .Select(block => new AiCircuit(block.Format, block.Minutes, block.Every, block.Rounds, block.Reps, block.Seconds))
            .ToList();
        return new AiWorkout(
            session.LocalDate,
            session.Name,
            session.Kind,
            session.Status == WorkoutStatuses.Skipped ? true : null,
            session is { StartedAt: { } started, EndedAt: { } ended } ? (int)Math.Round((ended - started).TotalMinutes) : null,
            EffortOf(session.Effort),
            Some(WorkoutRules.SetCount(sets)),
            Some(WorkoutRules.Volume(sets)),
            Some(WorkoutRules.Distance(sets)),
            PlanStamp.Of(session) is { } stamp && plans.TryGetValue(stamp.Id, out var plan) ? new AiPlanPlace(plan, stamp.Block, stamp.Week) : null,
            withNotes ? session.Notes : null,
            sets.Count == 0 ? null : [.. sets.GroupBy(set => set.ExerciseId).Select(exercise => Of(exercise, withSets))],
            circuits.Count == 0 ? null : circuits);
    }

    private static AiExerciseDone Of(IGrouping<string, WorkoutSet> exercise, bool withSets)
    {
        var top = exercise.Where(WorkoutRules.Counts)
            .OrderByDescending(set => set.Kg).ThenByDescending(set => set.Reps).ThenByDescending(set => set.Metres)
            // The same distance is better done faster; a hold is better held longer.
            .ThenByDescending(set => set.Metres is null ? set.Seconds : -set.Seconds)
            .FirstOrDefault();
        return new AiExerciseDone(
            ExerciseName(exercise.Key),
            Some(WorkoutRules.SetCount(exercise)),
            withSets || top is null ? null : Of(top),
            withSets ? [.. exercise.Select(Of)] : null);
    }

    private static AiSet Of(WorkoutSet set) =>
        new(set.Type == SetTypes.Working ? null : set.Type, set.Kg, set.Reps, set.Rir, set.Metres, set.Seconds, set.Calories);

    public static AiSet Of(WorkoutSetView set) =>
        new(set.Type == SetTypes.Working ? null : set.Type, set.Kg, set.Reps, set.Rir, set.Metres, set.Seconds, set.Calories);

    public static string ExerciseName(string id) => ExerciseCatalog.Current.Find(id)?.Name ?? id;

    private static string? EffortOf(short? effort) => effort switch
    {
        WorkoutEfforts.Easy => "easy",
        WorkoutEfforts.Steady => "steady",
        WorkoutEfforts.Hard => "hard",
        _ => null,
    };

    private static decimal? Some(decimal total) => total == 0 ? null : total;
}
