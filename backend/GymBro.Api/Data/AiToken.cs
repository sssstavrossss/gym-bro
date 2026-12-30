namespace GymBro.Api.Data;

/// <summary>
/// One secret that belongs to a connection, kept as its hash: a key made by hand, or what an app got by signing in.
/// Its prefix says what it is for (<see cref="Ai.AiKeys"/>), so one kind never passes for another.
/// </summary>
public sealed class AiToken
{
    /// <summary>SHA-256 of the secret, in hex. The secret itself is handed over once and never kept.</summary>
    public string Hash { get; set; } = "";

    public Guid ConnectionId { get; set; }

    public DateTimeOffset ExpiresAt { get; set; }

    /// <summary>When a refresh token was swapped for a new one. Kept, so using it again later is noticed.</summary>
    public DateTimeOffset? ReplacedAt { get; set; }

    /// <summary>With the token itself, makes the one it was swapped for (<see cref="Ai.AiKeys.Next"/>), so asking again gives the same one. Gone once asking again is too late.</summary>
    public byte[]? NextSalt { get; set; }
}
