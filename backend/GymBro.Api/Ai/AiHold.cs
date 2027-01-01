using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace GymBro.Api.Ai;

/// <summary>One at a time for what a person's AIs put in their log, so two taps at once log it once.</summary>
public static class AiHold
{
    /// <summary>Begins the transaction to do it in. Read what it changes after this: what was read before is dropped.</summary>
    public static async Task<IDbContextTransaction> BeginAsync(AppDbContext db, string userId, CancellationToken cancellationToken)
    {
        var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        db.ChangeTracker.Clear();
        // Their plans are held with 0 (PlanHold), and don't have to wait for this.
        await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock(hashtextextended({userId}, 1))", cancellationToken);
        return transaction;
    }
}
