using System.Text.Json.Serialization;

namespace GymBro.Api.Training;

/// <summary>A done workout as the week totals read it. <see cref="Seconds"/> is start to end, null without both.</summary>
public sealed record WeekWorkout(DateOnly Date, int? Seconds, decimal Sets, int Reps, decimal VolumeKg, decimal Metres);

/// <summary>
/// A plan's training days (0 = Monday), the day it began, the plan (for a Busy week's fewer days), its kind (for the
/// days around a race it waits) and, for one that ended, the day it ended (no day from then is one of its days).
/// Several plans run at once, one per kind.
/// </summary>
public sealed record PlanDays(IReadOnlyList<int> Weekdays, DateOnly StartDate, Guid? Id = null, string? Kind = null, DateOnly? EndedOn = null);

/// <summary>
/// One week, from <see cref="Start"/>: workouts done, the plan's days in it (null before a plan or with none), the
/// workouts it needs to count, whether it has them (this week: so far), and its totals. <see cref="Plans"/> is each
/// plan's own week (<see cref="PlanWeeks"/>), null in a week no plan ran.
/// </summary>
public sealed record TrainingWeek(
    DateOnly Start, int Workouts, int? Planned, int Needed, bool Met, decimal Sets, int Reps, decimal VolumeKg, decimal Metres, int Seconds,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<PlanWeekLine>? Plans = null);

/// <summary>
/// Weeks on plan (<see cref="Kind"/> "plan"), or active weeks with no plan ("free"): how many weeks in a row counted,
/// and the missed weeks the run carried. This week only ever adds to it.
/// </summary>
public sealed record WeeksRun(string Kind, int Weeks, int Pauses, int ThisWeekDone, int ThisWeekNeeded);

/// <summary>
/// Training by the week (docs/training.md → Workout numbers). Weeks start on <see cref="TrainingNumbers.WeekStartsOn"/>.
/// A plan week counts when <see cref="WeeksOnSettings.PlanShare"/> of its days are done; any workout done counts
/// toward them, a skip doesn't. With no plan a week counts at <see cref="WeeksOnSettings.FreeWorkouts"/>. A day life
/// makes the plans wait (Away with no training, Not 100% resting) isn't one of the plan's days, and a Busy week with
/// fewer days needs only those (docs/training.md → Life events).
/// </summary>
public static class TrainingWeeks
{
    public const string PlanRun = "plan";
    public const string FreeRun = "free";

    /// <summary>Every week from <paramref name="from"/>'s to today's, oldest first, empty weeks included.</summary>
    public static IReadOnlyList<TrainingWeek> Of(IEnumerable<WeekWorkout> workouts, DateOnly from, DateOnly today, IReadOnlyList<PlanDays> plans, TrainingNumbers numbers, LifeCalendar? life = null)
    {
        var byWeek = workouts.GroupBy(workout => numbers.WeekStart(workout.Date)).ToDictionary(week => week.Key, week => week.ToList());
        var weeks = new List<TrainingWeek>();
        for (var start = numbers.WeekStart(from); start <= today; start = start.AddDays(7))
        {
            var done = byWeek.GetValueOrDefault(start) ?? [];
            var planned = Planned(start, plans, numbers, life);
            var needed = Needed(planned, numbers);
            weeks.Add(new TrainingWeek(
                start,
                done.Count,
                planned,
                needed,
                done.Count >= needed,
                done.Sum(workout => workout.Sets),
                done.Sum(workout => workout.Reps),
                done.Sum(workout => workout.VolumeKg),
                done.Sum(workout => workout.Metres),
                done.Sum(workout => workout.Seconds ?? 0)));
        }

        return weeks;
    }

    /// <summary>
    /// The run up to today. With plans it counts back to the first plan's first week; a week of the plan's start with
    /// none of its days left, or one life took every day of, neither counts nor ends it. A missed week ends the run
    /// unless it can carry another pause. This week adds once it counts, and never ends the run.
    /// </summary>
    public static WeeksRun Run(IEnumerable<DateOnly> done, DateOnly today, IReadOnlyList<PlanDays> plans, TrainingNumbers numbers, LifeCalendar? life = null)
    {
        var perWeek = done.Where(day => day <= today).GroupBy(numbers.WeekStart).ToDictionary(week => week.Key, week => week.Count());
        var thisWeek = numbers.WeekStart(today);
        var first = plans.Count > 0 ? numbers.WeekStart(plans.Min(plan => plan.StartDate)) : perWeek.Count > 0 ? perWeek.Keys.Min() : thisWeek;
        int Done(DateOnly start) => perWeek.GetValueOrDefault(start);

        var thisPlanned = Planned(thisWeek, plans, numbers, life);
        var thisNeeded = Needed(thisPlanned, numbers);
        var weeks = Done(thisWeek) >= thisNeeded && thisPlanned != 0 ? 1 : 0;
        var pauses = 0;
        var carried = 0;
        for (var start = thisWeek.AddDays(-7); start >= first; start = start.AddDays(-7))
        {
            var planned = Planned(start, plans, numbers, life);
            if (plans.Count > 0 && planned == 0)
            {
                continue;
            }

            if (Done(start) >= Needed(planned, numbers))
            {
                weeks++;
                carried = pauses;
            }
            else if (pauses < numbers.WeeksOn.PauseWeeks)
            {
                pauses++;
            }
            else
            {
                break;
            }
        }

        return new WeeksRun(plans.Count == 0 ? FreeRun : PlanRun, weeks, weeks > 0 ? carried : 0, Done(thisWeek), thisNeeded);
    }

    /// <summary>
    /// The plan's days in the week from <paramref name="start"/> on or after the plan began, leaving out the days life
    /// makes it wait, and no more than a Busy week keeps; null with no plan or before it.
    /// </summary>
    public static int? Planned(DateOnly start, PlanDays? plan, TrainingNumbers numbers, LifeCalendar? life = null) =>
        plan is null || start.AddDays(6) < plan.StartDate ? null : PlannedDays(start, plan, numbers, life).Count;

    /// <summary>
    /// The plan's days in the week from <paramref name="start"/>, in order: its weekdays on or after it began and
    /// before it ended, leaving out the days life makes it wait, and the first ones a Busy week keeps.
    /// </summary>
    public static IReadOnlyList<DateOnly> PlannedDays(DateOnly start, PlanDays plan, TrainingNumbers numbers, LifeCalendar? life = null)
    {
        var days = plan.Weekdays.Distinct()
            .Select(weekday => start.AddDays((weekday - numbers.WeekStartsOn + 7) % 7))
            .Where(day => day >= plan.StartDate && (plan.EndedOn is not { } ended || day < ended) && life?.Waits(day, plan.Kind) != true)
            .Order()
            .ToList();
        return life?.BusyDays(plan.Id, start) is { } busy && busy < days.Count ? days[..busy] : days;
    }

    /// <summary>Every active plan's days in the week, added up; null with no plan, or before any of them began.</summary>
    public static int? Planned(DateOnly start, IReadOnlyList<PlanDays> plans, TrainingNumbers numbers, LifeCalendar? life = null)
    {
        var each = plans.Select(plan => Planned(start, plan, numbers, life)).OfType<int>().ToList();
        return each.Count > 0 ? each.Sum() : null;
    }

    /// <summary>Workouts a week needs to count: a share of the plan's days (at least one), or the free number.</summary>
    public static int Needed(int? planned, TrainingNumbers numbers) =>
        planned is int days ? Math.Max(1, (int)Math.Ceiling(days * numbers.WeeksOn.PlanShare)) : numbers.WeeksOn.FreeWorkouts;
}
