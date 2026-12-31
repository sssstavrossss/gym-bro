using GymBro.Api.Data;

namespace GymBro.Api.Training;

/// <summary>
/// Which done workouts the app made lighter for a lift. A workout says so itself
/// (<see cref="WorkoutSession.LighterLifts"/>); one saved by an app that didn't say goes by the day: its plan's lighter
/// week, or life (<see cref="LifeCalendar.Lighter"/>).
/// </summary>
internal sealed class LighterWorkouts
{
    private readonly IReadOnlySet<DateOnly> planDays;
    private readonly LifeCalendar? life;

    private LighterWorkouts(IReadOnlySet<DateOnly> planDays, LifeCalendar? life) => (this.planDays, this.life) = (planDays, life);

    /// <summary><paramref name="unsaid"/>: the days of the workouts to ask about that don't say.</summary>
    public static async Task<LighterWorkouts> ReadAsync(
        AppDbContext db, string userId, IReadOnlyCollection<DateOnly> unsaid, DateOnly today, CancellationToken cancellationToken) =>
        unsaid.Count == 0
            ? new(new HashSet<DateOnly>(), null)
            : new(
                PlanWeeks.LighterDays(await PlanWeeks.LoadAsync(db, userId, unsaid.Min(), today, TrainingNumbers.Current, cancellationToken)),
                await LifeCalendar.ReadAsync(db, userId, cancellationToken));

    public bool For(string lift, string[]? lighterLifts, DateOnly day) =>
        lighterLifts?.Contains(lift) ?? (planDays.Contains(day) || life?.Lighter(day) == true);
}
