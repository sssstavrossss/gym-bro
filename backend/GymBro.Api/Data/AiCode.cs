namespace GymBro.Api.Data;

/// <summary>
/// What a person allowed on the Allow page, waiting for the app to pick it up with a code. It works once and for a
/// minute; the connection is made when it's picked up, so one that never is leaves nothing in the list.
/// </summary>
public sealed class AiCode
{
    /// <summary>SHA-256 of the code, in hex.</summary>
    public string Hash { get; set; } = "";

    public string UserId { get; set; } = "";

    public string ClientId { get; set; } = "";

    /// <summary>What the connection will be called.</summary>
    public string Name { get; set; } = "";

    public string RedirectUri { get; set; } = "";

    /// <summary>The app's PKCE challenge (S256): only whoever holds its secret half can use the code.</summary>
    public string Challenge { get; set; } = "";

    public string[] Rights { get; set; } = [];

    public DateTimeOffset ExpiresAt { get; set; }

    /// <summary>The connection it opened, once used. Using it again ends that connection.</summary>
    public Guid? UsedFor { get; set; }
}
