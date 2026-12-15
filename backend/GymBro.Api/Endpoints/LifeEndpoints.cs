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

    private static async Task<IResult> Delete(ClaimsPrincipal principal, Guid id, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var gone = await db.LifeEvents.Where(item => item.Id == id && item.UserId == userId).ExecuteDeleteAsync(cancellationToken);
        return gone == 0 ? Results.NotFound() : Results.Ok(await ListAsync(db, userId, cancellationToken));
    }

    private static async Task<LifeList> ListAsync(AppDbContext db, string userId, CancellationToken cancellationToken) =>
        new([.. (await LifeCalendar.ReadAsync(db, userId, cancellationToken)).Events.OrderBy(entry => entry.From).ThenBy(entry => entry.Kind, StringComparer.Ordinal)]);
}

/// <summary>Every life event, oldest first.</summary>
public sealed record LifeList(IReadOnlyList<LifeEntry> Events);
