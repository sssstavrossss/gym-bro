using GymBro.Api.Data;
using GymBro.Api.Training;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Ai;

public sealed record AiLogAnswer(
    AiLogged? Food,
    AiLogged? Weight,
    AiBurn? Burn,
    AiLogged? Workouts,
    AiPlanCount? Plans,
    AiLifeCount? LifeEvents,
    IReadOnlyList<string> NotInGymBro) : AiAnswer;

/// <summary>
/// How well one thing is logged: the days that have it, out of the days since the first one. Today only counts once
/// it has something, because it isn't over. <paramref name="Workouts"/> is how many there were, as a day can have two.
/// </summary>
public sealed record AiLogged(DateOnly First, DateOnly Last, int DaysLogged, int OfDays, int Last28Days, AiGap? LongestGap, int? Workouts = null);

/// <summary>Days in a row with nothing, both ends included.</summary>
public sealed record AiGap(DateOnly From, DateOnly To, int Days);

public sealed record AiPlanCount(int Running, int Past);

/// <summary>Life events told so far, the ones still ahead too. <paramref name="First"/> is null when there are none.</summary>
public sealed record AiLifeCount(DateOnly? First, int Count);

/// <summary>What there is in the log and where it has gaps, for a connected AI (README → Connected AIs).</summary>
public static class AiLog
{
    /// <summary>What people ask about that the app never keeps.</summary>
    public static readonly IReadOnlyList<string> NotInGymBro = ["sleep", "steps", "heart rate"];

    public static async Task<AiLogAnswer> ReadAsync(AppDbContext db, AiPerson person, AiCaller caller, CancellationToken cancellationToken)
    {
        var user = person.UserId;
        var answer = new AiLogAnswer(null, null, null, null, null, null, NotInGymBro);
        List<string> leftOut = [];
        if (caller.MaySee(AiRights.Food))
        {
            var eaten = db.LogEntries.Where(row => row.UserId == user && row.DeletedAt == null).Select(row => row.LocalDate);
            var fasted = db.DayStatuses.Where(row => row.UserId == user && row.Fasting).Select(row => row.LocalDate);
            var weighed = db.WeighIns.Where(row => row.UserId == user).Select(row => row.LocalDate);
            answer = answer with
            {
                Food = Logged(await eaten.Union(fasted).ToListAsync(cancellationToken), person.Today),
                Weight = Logged(await weighed.ToListAsync(cancellationToken), person.Today),
                Burn = await AiWeight.BurnAsync(db, person, person.Today, cancellationToken),
            };
        }
        else
        {
            leftOut.AddRange(["food", "weight"]);
        }

        if (caller.MaySee(AiRights.Training))
        {
            var done = await db.WorkoutSessions
                .Where(row => row.UserId == user && row.Status == WorkoutStatuses.Done)
                .Select(row => row.LocalDate)
                .ToListAsync(cancellationToken);
            var plans = db.TrainingPlans.Where(row => row.UserId == user);
            var running = await plans.Active().CountAsync(cancellationToken);
            answer = answer with
            {
                Workouts = Logged(done, person.Today) is { } workouts ? workouts with { Workouts = done.Count(day => day <= person.Today) } : null,
                Plans = new AiPlanCount(running, await plans.CountAsync(cancellationToken) - running),
            };
        }
        else
        {
            leftOut.Add("training");
        }

        if (caller.MaySee(AiRights.Notes))
        {
            var starts = await db.LifeEvents.Where(row => row.UserId == user).Select(row => row.FromDate).ToListAsync(cancellationToken);
            answer = answer with { LifeEvents = new AiLifeCount(starts.Count == 0 ? null : starts.Min(), starts.Count) };
        }
        else
        {
            leftOut.Add("life events");
        }

        return person.Sign(answer with { LeftOut = leftOut.Count == 0 ? null : leftOut });
    }

    /// <summary>How the days with something lie between the first of them and today. Null when there are none.</summary>
    public static AiLogged? Logged(IEnumerable<DateOnly> dates, DateOnly today)
    {
        var days = dates.Where(day => day <= today).Distinct().Order().ToList();
        if (days.Count == 0)
        {
            return null;
        }

        var end = days[^1] == today ? today : today.AddDays(-1);
        AiGap? longest = null;
        // The day after the end closes a gap that's still running.
        foreach (var (before, after) in days.Zip(days.Skip(1).Append(end.AddDays(1))))
        {
            var empty = after.DayNumber - before.DayNumber - 1;
            if (empty > (longest?.Days ?? 0))
            {
                longest = new AiGap(before.AddDays(1), after.AddDays(-1), empty);
            }
        }

        return new AiLogged(
            days[0],
            days[^1],
            days.Count,
            end.DayNumber - days[0].DayNumber + 1,
            days.Count(day => day > end.AddDays(-AiLimits.LatestDays)),
            longest);
    }
}
