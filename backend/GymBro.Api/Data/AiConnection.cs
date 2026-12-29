namespace GymBro.Api.Data;

/// <summary>
/// One AI a person let in (README → Connected AIs): its key, kept as a hash, and what it may see. Disconnecting
/// deletes the row, and its calls go with it.
/// </summary>
public sealed class AiConnection
{
    public Guid Id { get; set; }

    public string UserId { get; set; } = "";

    /// <summary>What the person calls it, "Claude Code".</summary>
    public string Name { get; set; } = "";

    /// <summary>SHA-256 of the key, in hex. The key itself is shown once and never kept.</summary>
    public string KeyHash { get; set; } = "";

    /// <summary>The <see cref="Ai.AiRights"/> switched on. One that isn't here is off, so a new right starts off for everyone.</summary>
    public string[] Rights { get; set; } = [];

    public DateTimeOffset CreatedAt { get; set; }

    public DateTimeOffset ExpiresAt { get; set; }

    public DateTimeOffset? LastUsedAt { get; set; }
}
