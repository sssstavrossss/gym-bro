using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Ai;

/// <summary>A person's connected AIs: making one, what it may see, and ending it (README → Connected AIs).</summary>
public static class AiConnections
{
    /// <summary>What a connection is called when the person doesn't say. The key is made for Claude Code first.</summary>
    public const string DefaultName = "Claude Code";

    public static readonly string TooMany = $"You have {AiLimits.Connections} connected AIs. Disconnect one first.";

    public const string UnknownRight = "Unknown right.";

    public static Task<List<AiConnection>> ListAsync(AppDbContext db, string userId, CancellationToken cancellationToken) =>
        db.AiConnections.AsNoTracking()
            .Where(row => row.UserId == userId)
            .OrderBy(row => row.CreatedAt).ThenBy(row => row.Id)
            .ToListAsync(cancellationToken);

    /// <summary>A new connection and its key, or null when the person has as many as they can. The key can't be read again.</summary>
    public static async Task<(AiConnection Row, string Key)?> CreateAsync(
        AppDbContext db,
        string userId,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        var row = new AiConnection
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            Name = DefaultName,
            Rights = AiRights.AtStart(),
            CreatedAt = now,
            ExpiresAt = now.AddDays(AiLimits.KeyDays),
        };
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        if (!await AddAsync(db, row, now, cancellationToken))
        {
            return null;
        }

        var key = AiKeys.New();
        db.AiTokens.Add(new AiToken { Hash = AiKeys.Hash(key), ConnectionId = row.Id, ExpiresAt = row.ExpiresAt });
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return (row, key);
    }

    /// <summary>
    /// Adds <paramref name="row"/> under a name the person doesn't have yet, for the caller to save in the transaction
    /// it began. False when they have as many as they can. The same app signing in again takes the place of its ended
    /// connections.
    /// </summary>
    public static async Task<bool> AddAsync(AppDbContext db, AiConnection row, DateTimeOffset now, CancellationToken cancellationToken)
    {
        // One at a time, or two at once would both take the last place. The 1 keeps it apart from PlanHold.
        await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock(hashtextextended({row.UserId}, 1))", cancellationToken);
        if (!await HasRoomAsync(db, row.UserId, row.ClientId, now, cancellationToken))
        {
            return false;
        }

        await db.AiConnections.Where(item => item.UserId == row.UserId && item.ClientId == row.ClientId && item.ClientId != null && item.ExpiresAt <= now)
            .ExecuteDeleteAsync(cancellationToken);
        var names = await db.AiConnections.Where(item => item.UserId == row.UserId).Select(item => item.Name).ToListAsync(cancellationToken);
        row.Name = FreeName(row.Name, names);
        db.AiConnections.Add(row);
        return true;
    }

    /// <summary>Whether one more fits. An app's own ended connections don't count, since it takes their place.</summary>
    public static async Task<bool> HasRoomAsync(AppDbContext db, string userId, string? clientId, DateTimeOffset now, CancellationToken cancellationToken) =>
        await db.AiConnections
            .CountAsync(row => row.UserId == userId && !(clientId != null && row.ClientId == clientId && row.ExpiresAt <= now), cancellationToken)
        < AiLimits.Connections;

    /// <summary>
    /// Changes what a connection may see. False when it isn't theirs. The list replaces the one before, and is kept
    /// in <see cref="AiRights.All"/>'s order.
    /// </summary>
    public static async Task<bool> SetRightsAsync(AppDbContext db, string userId, Guid id, IReadOnlyCollection<string> rights, CancellationToken cancellationToken)
    {
        var row = await db.AiConnections.FirstOrDefaultAsync(item => item.Id == id && item.UserId == userId, cancellationToken);
        if (row is null)
        {
            return false;
        }

        row.Rights = AiRights.InOrder(rights);
        await db.SaveChangesAsync(cancellationToken);
        return true;
    }

    /// <summary>Ends a connection: its secrets open nothing from here, and what it did goes with it. False when it isn't theirs.</summary>
    public static async Task<bool> EndAsync(AppDbContext db, string userId, Guid id, CancellationToken cancellationToken) =>
        await db.AiConnections.Where(row => row.Id == id && row.UserId == userId).ExecuteDeleteAsync(cancellationToken) > 0;

    /// <summary>What a connection looked at, newest first. Null when it isn't theirs.</summary>
    public static async Task<List<AiCall>?> CallsAsync(AppDbContext db, string userId, Guid id, CancellationToken cancellationToken)
    {
        if (!await db.AiConnections.AnyAsync(row => row.Id == id && row.UserId == userId, cancellationToken))
        {
            return null;
        }

        return await db.AiCalls.AsNoTracking()
            .Where(row => row.ConnectionId == id)
            .OrderByDescending(row => row.At).ThenByDescending(row => row.Id)
            .ToListAsync(cancellationToken);
    }

    /// <summary>The connection a key opens, or null when there is none or it has ended.</summary>
    public static Task<AiConnection?> OpenAsync(AppDbContext db, string key, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var hash = AiKeys.Hash(key);
        return db.AiConnections.AsNoTracking()
            .Where(row => row.ExpiresAt > now && db.AiTokens.Any(token => token.Hash == hash && token.ConnectionId == row.Id && token.ExpiresAt > now))
            .FirstOrDefaultAsync(cancellationToken);
    }

    /// <summary>Remembers one call and drops the oldest past <see cref="AiLimits.CallsKept"/>.</summary>
    public static async Task RecordAsync(AppDbContext db, AiCall call, CancellationToken cancellationToken)
    {
        db.AiCalls.Add(call);
        await db.SaveChangesAsync(cancellationToken);
        await db.AiConnections.Where(row => row.Id == call.ConnectionId)
            .ExecuteUpdateAsync(set => set.SetProperty(row => row.LastUsedAt, call.At), cancellationToken);
        await db.AiCalls.Where(row => row.ConnectionId == call.ConnectionId)
            .OrderByDescending(row => row.At).ThenByDescending(row => row.Id)
            .Skip(AiLimits.CallsKept)
            .ExecuteDeleteAsync(cancellationToken);
    }

    private static string FreeName(string wanted, IReadOnlyCollection<string> taken)
    {
        var name = wanted;
        for (var number = 2; taken.Contains(name); number++)
        {
            name = $"{wanted} {number}";
        }

        return name;
    }
}
