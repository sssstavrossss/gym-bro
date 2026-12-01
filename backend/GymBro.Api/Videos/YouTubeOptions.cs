namespace GymBro.Api.Videos;

/// <summary>
/// How-to videos from YouTube. Without an API key the card shows only its search link. Testing and E2e use
/// <see cref="RuleVideoSource"/> and never call YouTube.
/// </summary>
public sealed class YouTubeOptions
{
    public const string SectionName = "YouTube";

    public string ApiKey { get; set; } = "";

    public bool IsConfigured => !string.IsNullOrWhiteSpace(ApiKey);
}
