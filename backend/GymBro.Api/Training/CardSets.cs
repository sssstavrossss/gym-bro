using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Training;

/// <summary>The sets the training numbers are worked out from.</summary>
public static class CardSets
{
    /// <summary>Every set of the caller's done workouts through a day, oldest first (by day, start, then place).</summary>
    public static async Task<IReadOnlyList<CardSet>> LoadAsync(AppDbContext db, string userId, DateOnly through, CancellationToken cancellationToken)
    {
        var rows = await db.WorkoutSets.AsNoTracking()
            .Where(set => set.UserId == userId)
            .Join(
                db.WorkoutSessions.Where(row => row.UserId == userId && row.Status == WorkoutStatuses.Done && row.LocalDate <= through),
                set => set.SessionId,
                row => row.Id,
                (set, row) => new
                {
                    row.Id,
                    row.LocalDate,
                    Started = row.StartedAt ?? row.CreatedAt,
                    set.ExerciseId,
                    set.Position,
                    set.Type,
                    Done = set.DoneAt != null,
                    set.Kg,
                    set.Reps,
                    set.Rir,
                    set.Seconds,
                    set.Metres,
                })
            .OrderBy(row => row.LocalDate).ThenBy(row => row.Started).ThenBy(row => row.Position)
            .ToListAsync(cancellationToken);
        return rows
            .Select(row => new CardSet(row.ExerciseId, new RecordSet(row.Id, row.LocalDate, row.Type, row.Done, row.Kg, row.Reps, row.Rir, row.Seconds, row.Metres)))
            .ToList();
    }

    /// <summary>What an exercise records, for its records; load and reps for one the library doesn't know.</summary>
    public static string MeasureOf(string exerciseId) => ExerciseCatalog.Current.Find(exerciseId)?.Measure ?? ExerciseMeasure.WeightReps;
}
