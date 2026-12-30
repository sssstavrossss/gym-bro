using System.Security.Claims;
using GymBro.Api.Data;
using GymBro.Api.Training;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Endpoints;

/// <summary>
/// Life happens (docs/training.md → Life events): the caller's life events, which every running plan follows. Every
/// call answers with the whole list, oldest first, so the app never has to merge. The rules are in
/// <see cref="LifeEvents"/>; the counting that reads them in <see cref="LifeCalendar"/>.
/// </summary>
public static class LifeEndpoints
{
    public static RouteGroupBuilder MapLife(this RouteGroupBuilder api)
    {
        api.MapGet("/life", Get);
        api.MapPost("/life", Post);
        api.MapPut("/life/{id:guid}", Put);
        api.MapPost("/life/{id:guid}/end", End);
        api.MapPost("/life/{id:guid}/answer", Answer);
        api.MapPost("/life/{id:guid}/race", Race);
        api.MapPost("/life/preview", Preview);
        api.MapDelete("/life/{id:guid}", Delete);
        return api;
    }

    private static async Task<IResult> Get(ClaimsPrincipal principal, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        return Results.Ok(await ListAsync(db, Caller.Id(principal), cancellationToken));
    }

    private static async Task<IResult> Post(ClaimsPrincipal principal, LifeRequest request, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken) =>
        await SaveAsync(principal, null, request, db, clock, cancellationToken);

    private static async Task<IResult> Put(ClaimsPrincipal principal, Guid id, LifeRequest request, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken) =>
        await SaveAsync(principal, id, request, db, clock, cancellationToken);

    /// <summary>A new event (<paramref name="id"/> null) or a change to one. One of each kind at a time.</summary>
    private static async Task<IResult> SaveAsync(ClaimsPrincipal principal, Guid? id, LifeRequest request, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        LifeEvent? row = null;
        if (id is { } existing)
        {
            row = await db.LifeEvents.FirstOrDefaultAsync(item => item.Id == existing && item.UserId == userId, cancellationToken);
            if (row is null)
            {
                return Results.NotFound();
            }
        }

        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        var plans = await db.TrainingPlans.AsNoTracking().Active()
            .Where(plan => plan.UserId == userId)
            .Select(plan => new { plan.Id, plan.Weekdays })
            .ToListAsync(cancellationToken);
        var (entry, error) = LifeEvents.Check(request, today, plans.ToDictionary(plan => plan.Id, plan => plan.Weekdays.Distinct().Count()), TrainingNumbers.Current.Life, id);
        if (entry is null)
        {
            return ApiResults.Error(error!);
        }

        var others = (await db.LifeEvents.AsNoTracking().Where(item => item.UserId == userId && item.Kind == entry.Kind).ToListAsync(cancellationToken))
            .Select(LifeEntry.Of);
        if (LifeEvents.Overlaps(entry, others))
        {
            return ApiResults.Error(LifeEvents.Overlap(entry.Kind), StatusCodes.Status409Conflict);
        }

        var now = clock.GetUtcNow();
        if (row is null)
        {
            row = new LifeEvent { Id = entry.Id, UserId = userId, CreatedAt = now };
            db.LifeEvents.Add(row);
        }
        else if (row.Kind != entry.Kind)
        {
            // A change keeps its kind: a new kind is a new event.
            return ApiResults.Error(LifeEvents.BadKind);
        }

        LifeEvents.Apply(entry, row);
        row.UpdatedAt = now;
        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(await ListAsync(db, userId, cancellationToken));
    }

    /// <summary>End, I'm back, I'm better, Cancel: it ends yesterday, or goes if it hadn't begun (<see cref="LifeEvents.EndedTo"/>).</summary>
    private static async Task<IResult> End(ClaimsPrincipal principal, Guid id, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var row = await db.LifeEvents.FirstOrDefaultAsync(item => item.Id == id && item.UserId == userId, cancellationToken);
        if (row is null)
        {
            return Results.NotFound();
        }

        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        if (LifeEvents.EndedTo(LifeEntry.Of(row), today) is { } to)
        {
            // Sore or hurt ended early (Better now) is better: it isn't asked, and what it swapped comes back lighter.
            if (row.Kind == LifeKinds.Sore && row.ToDate >= today)
            {
                row.Answer = LifeAnswers.Yes;
            }

            row.ToDate = to;
            row.UpdatedAt = clock.GetUtcNow();
        }
        else
        {
            db.LifeEvents.Remove(row);
        }

        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(await ListAsync(db, userId, cancellationToken));
    }

    /// <summary>
    /// Sore or hurt's question on its last day (<see cref="LifeEvents.Answered"/>): yes, back in (it ends, and what it
    /// swapped comes back lighter), a week more, or Go easy for good (it ends, and the joints join Your training's Go
    /// easy on; the swaps stay until the plan goes easy on them itself).
    /// </summary>
    private static async Task<IResult> Answer(ClaimsPrincipal principal, Guid id, LifeAnswerRequest request, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var row = await db.LifeEvents.FirstOrDefaultAsync(item => item.Id == id && item.UserId == userId, cancellationToken);
        if (row is null)
        {
            return Results.NotFound();
        }

        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        var (answered, error) = LifeEvents.Answered(LifeEntry.Of(row), request.Answer, today, TrainingNumbers.Current.Life);
        if (answered is null)
        {
            return ApiResults.Error(error!);
        }

        row.ToDate = answered.To;
        row.Answer = answered.Answer;
        row.UpdatedAt = clock.GetUtcNow();
        if (answered.Answer == LifeAnswers.Keep && await db.Profiles.FirstOrDefaultAsync(item => item.UserId == userId, cancellationToken) is { } profile)
        {
            // Your training as it is, or the first running plan's answers until it's saved, with the joints added.
            var training = TrainingSettings.Of(profile);
            if (training is null && await db.TrainingPlans.AsNoTracking().Active().Where(plan => plan.UserId == userId && plan.Kind != PlanKinds.Cardio && plan.Kind != PlanKinds.Mobility)
                    .OrderBy(plan => plan.CreatedAt).FirstOrDefaultAsync(cancellationToken) is { } first)
            {
                training = TrainingSettings.From(PlanRules.AnswersOf(first));
            }

            if (training is not null)
            {
                var goEasy = Joints.All.Where(joint => training.GoEasy.Contains(joint) || answered.Joints.Contains(joint)).ToList();
                (training with { GoEasy = goEasy }).SaveTo(profile);
            }
        }

        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(await ListAsync(db, userId, cancellationToken));
    }

    /// <summary>
    /// How a race went (<see cref="LifeEvents.RaceResult"/>): raced, with a time or without, or didn't race; null takes
    /// it back. Its session is the workout with the race's id, which the app saves (History, This week, the Cardio
    /// review); didn't race and taking it back delete it, so nothing is logged.
    /// </summary>
    private static async Task<IResult> Race(ClaimsPrincipal principal, Guid id, RaceResultRequest request, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var row = await db.LifeEvents.FirstOrDefaultAsync(item => item.Id == id && item.UserId == userId, cancellationToken);
        if (row is null)
        {
            return Results.NotFound();
        }

        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        var (result, seconds, error) = LifeEvents.RaceResult(LifeEntry.Of(row), request, today, TrainingNumbers.Current.Race);
        if (error is not null)
        {
            return ApiResults.Error(error);
        }

        row.Answer = result;
        row.Seconds = seconds;
        row.UpdatedAt = clock.GetUtcNow();
        if (result != RaceResults.Raced)
        {
            await db.WorkoutSessions.Where(session => session.Id == id && session.UserId == userId).ExecuteDeleteAsync(cancellationToken);
        }

        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(await ListAsync(db, userId, cancellationToken));
    }

    /// <summary>
    /// What an Away with what's there or a Sore or hurt would do to each running plan before it's saved: the
    /// workouts that change, as <see cref="LifeWorkouts.Remake"/> makes them.
    /// </summary>
    private static async Task<IResult> Preview(ClaimsPrincipal principal, LifeRequest request, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        var plans = await db.TrainingPlans.AsNoTracking().Active().Where(plan => plan.UserId == userId).OrderBy(plan => plan.CreatedAt).ToListAsync(cancellationToken);
        var (entry, error) = LifeEvents.Check(request, today, plans.ToDictionary(plan => plan.Id, plan => plan.Weekdays.Distinct().Count()), TrainingNumbers.Current.Life);
        if (entry is null)
        {
            return ApiResults.Error(error!);
        }

        var kit = entry.Mode == LifeModes.Kit ? EquipmentPresets.KitOf(entry.Equipment) : null;
        var library = ExerciseCatalog.Current;
        var previews = plans.Select(plan =>
        {
            var answers = PlanRules.AnswersOf(plan);
            var joints = entry.Joints.Where(joint => !answers.GoEasy.Contains(joint)).ToList();
            var workouts = kit is null && joints.Count == 0
                ? []
                : PlanWorkouts.Parse(plan.Workouts).Select(workout => LifeWorkouts.Remake(workout, plan.Kind, answers, kit, joints, library, TrainingNumbers.Current.Life)).OfType<LifeWorkout>().ToList();
            return new LifePreview(plan.Id, workouts);
        }).ToList();
        return Results.Ok(new LifePreviews(previews));
    }

    private static async Task<IResult> Delete(ClaimsPrincipal principal, Guid id, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var row = await db.LifeEvents.AsNoTracking().FirstOrDefaultAsync(item => item.Id == id && item.UserId == userId, cancellationToken);
        if (row is null)
        {
            return Results.NotFound();
        }

        // A race takes its logged session with it (the workout with its id).
        if (row.Kind == LifeKinds.Race)
        {
            await db.WorkoutSessions.Where(session => session.Id == id && session.UserId == userId).ExecuteDeleteAsync(cancellationToken);
        }

        await db.LifeEvents.Where(item => item.Id == id && item.UserId == userId).ExecuteDeleteAsync(cancellationToken);
        return Results.Ok(await ListAsync(db, userId, cancellationToken));
    }

    internal static async Task<LifeList> ListAsync(AppDbContext db, string userId, CancellationToken cancellationToken) =>
        new([.. (await LifeCalendar.ReadAsync(db, userId, cancellationToken)).Events.OrderBy(entry => entry.From).ThenBy(entry => entry.Kind, StringComparer.Ordinal)]);
}

/// <summary>Every life event, oldest first.</summary>
public sealed record LifeList(IReadOnlyList<LifeEntry> Events);

/// <summary>Sore or hurt's answer: yes, more or keep.</summary>
public sealed record LifeAnswerRequest(string? Answer);

/// <summary>A running plan's workouts as an event would remake them: only the ones that change.</summary>
public sealed record LifePreview(Guid PlanId, IReadOnlyList<LifeWorkout> Workouts);

public sealed record LifePreviews(IReadOnlyList<LifePreview> Plans);
