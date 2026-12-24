using System.Security.Claims;
using GymBro.Api.Data;
using GymBro.Api.Training;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Endpoints;

/// <summary>Make a plan the main one.</summary>
public sealed record MainPlanRequest(Guid? PlanId);

/// <summary>What a workout is next to other plans, set by hand; null goes back to what it holds.</summary>
public sealed record WorkoutLoadRequest(string? Load);

/// <summary>
/// Plans side by side (docs/training.md → Plans side by side): the main plan, a workout's tag set by hand, and the
/// changes Fix makes to this week. Rules in <see cref="SideBySide"/>; every query is scoped by the caller's oid.
/// </summary>
public static class PlanSideEndpoints
{
    public static RouteGroupBuilder MapPlanSides(this RouteGroupBuilder api)
    {
        api.MapPut("/plan/main", PutMain);
        api.MapPut("/plan/workouts/{id:guid}/load", PutLoad).HoldsPlans();
        api.MapPost("/plan/week", PostChange);
        api.MapDelete("/plan/week/{id:guid}", DeleteChange);
        return api;
    }

    /// <summary>
    /// The main plan: on a clash the others give way first. It stays main until another is made main or it ends; then
    /// the one started first is. Answers with every running plan, as <c>GET /api/plan</c> does.
    /// </summary>
    private static async Task<IResult> PutMain(ClaimsPrincipal principal, MainPlanRequest body, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var active = await db.TrainingPlans.Active().Where(row => row.UserId == userId).ToListAsync(cancellationToken);
        if (active.FirstOrDefault(row => row.Id == body.PlanId) is not { } main)
        {
            return Results.NotFound();
        }

        foreach (var plan in active)
        {
            plan.Main = plan == main;
        }

        await db.SaveChangesAsync(cancellationToken);
        var plans = new List<PlanView>();
        foreach (var plan in PlanKinds.Ordered(active))
        {
            plans.Add(await PlanEndpoints.ViewAsync(db, plan, clock, cancellationToken));
        }

        return Results.Ok(new { plan = plans.FirstOrDefault(), plans });
    }

    /// <summary>
    /// A workout's tag by hand ("Next to other plans": Heavy legs or Not heavy, Key run or Easy), or null to go by what
    /// it holds again. A new version of the plan, as any change to a workout. 404 with no such workout.
    /// </summary>
    private static async Task<IResult> PutLoad(Guid id, ClaimsPrincipal principal, WorkoutLoadRequest body, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var load = body.Load?.Trim();
        if (load is not null && !WorkoutLoads.All.Contains(load))
        {
            return ApiResults.Error(SideBySide.UnknownLoad);
        }

        var userId = Caller.Id(principal);
        var plan = (await db.TrainingPlans.Active().Where(row => row.UserId == userId).ToListAsync(cancellationToken))
            .FirstOrDefault(row => PlanWorkouts.Parse(row.Workouts).Any(item => item.Id == id));
        if (plan is null)
        {
            return Results.NotFound();
        }

        var workouts = PlanWorkouts.Parse(plan.Workouts).ToList();
        var index = workouts.FindIndex(item => item.Id == id);
        // Set to what it reads as, it goes by what it holds: a later edit then reads it again.
        var read = SideBySide.Loads(plan.Kind, workouts, ExerciseCatalog.Current, TrainingNumbers.Current.SideBySide)[id].Read;
        var kept = load == read ? null : load;
        if (workouts[index].Load == kept)
        {
            return Results.Ok(await PlanEndpoints.ViewAsync(db, plan, clock, cancellationToken));
        }

        workouts[index] = workouts[index] with { Load = kept };
        plan.Workouts = PlanWorkouts.Serialize(workouts);
        plan.UpdatedAt = clock.GetUtcNow();
        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        await PlanRecord.SnapshotAsync(db, plan, PlanVersionReasons.Workout, today, await PlanRecord.NextPositionAsync(db, plan, cancellationToken), plan.UpdatedAt, cancellationToken, id);
        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(await PlanEndpoints.ViewAsync(db, plan, clock, cancellationToken));
    }

    /// <summary>
    /// Fix on a clash, just for this week (<see cref="SideBySide.Check"/>): a move, a swap, lighter legs or Keep both.
    /// It replaces the same change made before, and older weeks' changes go. 201 with the change; 400 with the reason;
    /// 404 for a plan that isn't yours or isn't running.
    /// </summary>
    private static async Task<IResult> PostChange(ClaimsPrincipal principal, PlanWeekChangeRequest body, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var active = await db.TrainingPlans.AsNoTracking().Active().Where(row => row.UserId == userId).ToListAsync(cancellationToken);
        if (active.FirstOrDefault(row => row.Id == body.PlanId) is not { } plan)
        {
            return Results.NotFound();
        }

        var other = body.OtherPlanId is { } otherId ? active.FirstOrDefault(row => row.Id == otherId) : null;
        var next = (await PlanRecord.LastPositionAsync(db, plan, cancellationToken) ?? -1) + 1;
        int? otherNext = other is null ? null : (await PlanRecord.LastPositionAsync(db, other, cancellationToken) ?? -1) + 1;
        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        var week = TrainingNumbers.Current.WeekStart(today);
        var (change, error) = SideBySide.Check(body, plan, next, other, otherNext, today, week);
        if (change is null)
        {
            return ApiResults.Error(error!);
        }

        // Just for the week: changes to the weeks before go.
        await db.PlanWeekChanges.Where(row => row.UserId == userId && row.Week < week).ExecuteDeleteAsync(cancellationToken);
        var these = await db.PlanWeekChanges.Where(row => row.UserId == userId && row.Week == week).ToListAsync(cancellationToken);
        db.PlanWeekChanges.RemoveRange(these.Where(row => SideBySide.Replaces(change, row)));
        if (these.Count(row => !SideBySide.Replaces(change, row)) >= TrainingNumbers.Current.SideBySide.MaxChanges)
        {
            return ApiResults.Error(SideBySide.TooMany);
        }

        change.Id = Guid.NewGuid();
        change.CreatedAt = clock.GetUtcNow();
        db.PlanWeekChanges.Add(change);
        await db.SaveChangesAsync(cancellationToken);
        return Results.Json(PlanWeekChangeView.Of(change), statusCode: StatusCodes.Status201Created);
    }

    /// <summary>Undo a change. 204, or 404 for one that isn't yours.</summary>
    private static async Task<IResult> DeleteChange(Guid id, ClaimsPrincipal principal, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var gone = await db.PlanWeekChanges.Where(row => row.Id == id && row.UserId == userId).ExecuteDeleteAsync(cancellationToken);
        return gone == 0 ? Results.NotFound() : Results.NoContent();
    }

    /// <summary>This week's changes to the running plans, for <c>GET /api/plan</c>.</summary>
    internal static async Task<IReadOnlyList<PlanWeekChangeView>> WeekAsync(AppDbContext db, string userId, IReadOnlyCollection<Guid> plans, DateOnly week, CancellationToken cancellationToken) =>
        (await db.PlanWeekChanges.AsNoTracking()
            .Where(row => row.UserId == userId && row.Week == week && plans.Contains(row.PlanId))
            .OrderBy(row => row.CreatedAt)
            .ToListAsync(cancellationToken))
        .Select(PlanWeekChangeView.Of)
        .ToList();
}
