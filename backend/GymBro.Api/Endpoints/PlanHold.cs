using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace GymBro.Api.Endpoints;

/// <summary>
/// One change to a person's plans at a time. A plan's workouts are read, changed and saved whole, so two requests at
/// once would each save over the other. The second waits here, then reads what the first left.
/// </summary>
public static class PlanHold
{
    /// <summary>
    /// Runs the endpoint in one transaction that holds the caller's plans, saved unless it answers with an error. The
    /// endpoint must not begin its own.
    /// </summary>
    public static RouteHandlerBuilder HoldsPlans(this RouteHandlerBuilder route) => route.AddEndpointFilter(async (context, next) =>
    {
        var http = context.HttpContext;
        if (Caller.MissingOid(http.User) is { } denied)
        {
            return denied;
        }

        var db = http.RequestServices.GetRequiredService<AppDbContext>();
        await using var hold = await BeginAsync(db, Caller.Id(http.User), http.RequestAborted);
        var result = await next(context);
        if (result is not IStatusCodeHttpResult { StatusCode: >= StatusCodes.Status400BadRequest })
        {
            await hold.CommitAsync(http.RequestAborted);
        }

        return result;
    });

    /// <summary>
    /// Begins a transaction that holds the person's plans. Read plans and answers after it: what was read before is
    /// dropped.
    /// </summary>
    public static async Task<IDbContextTransaction> BeginAsync(AppDbContext db, string userId, CancellationToken cancellationToken)
    {
        var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        db.ChangeTracker.Clear();
        // On the person, not on their plans' rows: they may have none yet.
        await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock(hashtextextended({userId}, 0))", cancellationToken);
        return transaction;
    }
}
