using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Training;

/// <summary>
/// The setup's answers and the workouts they make, to save as a plan. <paramref name="Active"/> is the plan they
/// change, null for a new one; <paramref name="Actives"/> is every plan running now.
/// </summary>
public sealed record PlanSave(
    PlanAnswers Answers,
    string Kind,
    IReadOnlyList<PlanWorkout> Workouts,
    IReadOnlyList<TrainingPlan> Actives,
    TrainingPlan? Active = null,
    bool StartOver = false,
    bool? LighterWeek = null);

/// <summary>
/// Saving a plan made from the setup's answers, and taking a new one back (docs/training.md, Plan history). The app
/// and a connected AI's draft both come here, so a plan is the same whoever asked for it. The caller holds the
/// person's plans.
/// </summary>
public static class PlanSaves
{
    public static async Task<TrainingPlan> SaveAsync(
        AppDbContext db, string userId, PlanSave save, DateOnly today, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var (answers, kind, workouts, actives, active, startOver, lighterWeek) = save;
        // Make a new plan after a break starts over: the plan so far ends, kept under Past plans, and a new one
        // starts from today with new workout ids.
        var ended = new List<TrainingPlan>();
        if (startOver)
        {
            PlanRecord.End(db, active!, PlanEndReasons.Replaced, today, now);
            ended.Add(active!);
        }

        // One active plan per kind: another of the kind these answers make ends, replaced, kept under Past plans.
        foreach (var other in actives.Where(row => row != active && row.Kind == kind))
        {
            PlanRecord.End(db, other, PlanEndReasons.Replaced, today, now);
            ended.Add(other);
        }

        await db.SaveChangesAsync(cancellationToken);

        var plan = startOver ? null : active;
        if (plan is null)
        {
            plan = new TrainingPlan
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                StartDate = today,
                CreatedAt = now,
                Source = PlanSources.Of(answers.Split),
                SourcePlanId = active?.Id,
                Name = active?.Name,
                Log = active?.Log ?? PlanLogs.Sets,
                LighterWeek = active?.LighterWeek ?? true,
                Main = SideBySide.TakesMain(actives, ended),
            };
            db.TrainingPlans.Add(plan);
        }

        var had = PlanWorkouts.Parse(plan.Workouts);
        var daysWere = plan.Weekdays.Length;
        plan.Kind = kind;
        plan.Goal = answers.Goal;
        plan.Weekdays = [.. answers.Weekdays];
        plan.Minutes = answers.Minutes;
        plan.Experience = answers.Experience;
        plan.Equipment = [.. answers.Equipment];
        plan.GoEasy = [.. answers.GoEasy];
        plan.EaseIn = answers.EaseIn;
        plan.Split = answers.Split;
        plan.WarmUp = answers.WarmUp;
        plan.CoolDown = answers.CoolDown;
        plan.Priorities = [.. answers.Priorities ?? []];
        plan.BlockWeeks = PlanRules.BlockWeeks;
        plan.LighterWeek = lighterWeek ?? plan.LighterWeek;
        plan.Workouts = PlanWorkouts.Serialize(startOver ? PlanReturns.Renewed(workouts) : workouts);
        plan.UpdatedAt = now;
        var next = await PlanRecord.CarryOnAsync(db, plan, had, daysWere, cancellationToken, PlanGenerator.Listed(answers.Split, had, workouts));
        await PlanRecord.SnapshotAsync(db, plan, PlanVersionReasons.Answers, today, next, now, cancellationToken);
        // The next plan starts from these answers (Your training).
        if (await db.Profiles.FirstOrDefaultAsync(row => row.UserId == userId, cancellationToken) is { } profile)
        {
            TrainingSettings.From(answers).SaveTo(profile);
        }

        await db.SaveChangesAsync(cancellationToken);
        return plan;
    }

    /// <summary>Whether a plan can still be taken back: it's running, nothing in it changed, and no workout was done or skipped from it.</summary>
    public static async Task<bool> CanUndoAsync(AppDbContext db, TrainingPlan plan, CancellationToken cancellationToken) =>
        plan.Status == PlanStatuses.Active
        && await db.TrainingPlanVersions.CountAsync(row => row.PlanId == plan.Id && row.UserId == plan.UserId, cancellationToken) <= 1
        && !await db.WorkoutSessions.AnyAsync(row => row.UserId == plan.UserId && row.PlanId == plan.Id, cancellationToken);

    /// <summary>The plan or plans a new one took over from. They ended at the moment it was made.</summary>
    public static IQueryable<TrainingPlan> TookOverFrom(AppDbContext db, TrainingPlan plan) => db.TrainingPlans.Where(row =>
        row.UserId == plan.UserId && row.Kind == plan.Kind && row.Status == PlanStatuses.Ended
        && row.EndReason == PlanEndReasons.Replaced && row.UpdatedAt == plan.CreatedAt);

    /// <summary>Takes back a plan that <see cref="CanUndoAsync"/>: it goes, and what it took over from runs again as it was.</summary>
    public static async Task UndoAsync(AppDbContext db, TrainingPlan plan, CancellationToken cancellationToken)
    {
        foreach (var other in await TookOverFrom(db, plan).ToListAsync(cancellationToken))
        {
            other.Status = PlanStatuses.Active;
            other.EndedOn = null;
            other.EndReason = null;
            var ended = await db.TrainingPlanEvents
                .Where(row => row.UserId == plan.UserId && row.PlanId == other.Id && row.Kind == PlanEventKinds.Ended && row.CreatedAt == plan.CreatedAt)
                .ToListAsync(cancellationToken);
            db.TrainingPlanEvents.RemoveRange(ended);
        }

        db.TrainingPlans.Remove(plan);
        await db.SaveChangesAsync(cancellationToken);
    }
}
