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
        var names = await db.AiConnections.Where(row => row.UserId == userId).Select(row => row.Name).ToListAsync(cancellationToken);
        if (names.Count >= AiLimits.Connections)
        {
            return null;
        }

        var key = AiKeys.New();
        var row = new AiConnection
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            Name = FreeName(names),
            KeyHash = AiKeys.Hash(key),
            Rights = AiRights.AtStart(),
            CreatedAt = now,
            ExpiresAt = now.AddDays(AiLimits.KeyDays),
        };
        db.AiConnections.Add(row);
        await db.SaveChangesAsync(cancellationToken);
        return (row, key);
    }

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

        row.Rights = [.. AiRights.All.Select(right => right.Key).Where(rights.Contains)];
        await db.SaveChangesAsync(cancellationToken);
        return true;
    }

    /// <summary>Ends a connection: its key opens nothing from here, and what it did goes with it. False when it isn't theirs.</summary>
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
            .FirstOrDefaultAsync(row => row.KeyHash == hash && row.ExpiresAt > now, cancellationToken);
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

    private static string FreeName(IReadOnlyCollection<string> taken)
    {
        var name = DefaultName;
        for (var number = 2; taken.Contains(name); number++)
        {
            name = $"{DefaultName} {number}";
        }

        return name;
    }
}
