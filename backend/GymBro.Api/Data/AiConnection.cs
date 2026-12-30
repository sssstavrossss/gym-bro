namespace GymBro.Api.Data;

/// <summary>
/// One AI a person let in (README → Connected AIs), by a key or by signing in, and what it may see. Disconnecting
/// deletes the row, and its secrets (<see cref="AiToken"/>) and calls go with it.
/// </summary>
public sealed class AiConnection
{
    public Guid Id { get; set; }

    public string UserId { get; set; } = "";

    /// <summary>What the person calls it, "Claude Code".</summary>
    public string Name { get; set; } = "";

    /// <summary>The app that signed in, by the address it goes by. Null for a key made by hand.</summary>
    public string? ClientId { get; set; }

    /// <summary>The <see cref="Ai.AiRights"/> switched on. One that isn't here is off, so a new right starts off for everyone.</summary>
    public string[] Rights { get; set; } = [];

    public DateTimeOffset CreatedAt { get; set; }

    /// <summary>When it ends by itself. A key's day is fixed; one that signed in moves on each time it renews.</summary>
    public DateTimeOffset ExpiresAt { get; set; }

    public DateTimeOffset? LastUsedAt { get; set; }
}
