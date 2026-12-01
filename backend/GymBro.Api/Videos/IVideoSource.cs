namespace GymBro.Api.Videos;

/// <summary>One video as the card shows it. Likes are null when the channel hides them.</summary>
public sealed record HowToVideo(string Id, string Title, string Channel, int Seconds, long Views, long? Likes, DateTimeOffset Published);

/// <summary>Where the videos come from: YouTube, or a fixed list in tests.</summary>
public interface IVideoSource
{
    /// <summary>Whether it can be asked at all (YouTube needs a key).</summary>
    bool IsConfigured { get; }

    /// <summary>
    /// Embeddable public videos for an exercise, best first. Throws <see cref="VideoSourceException"/> when the source
    /// can't answer (no network, out of quota), so a list kept from before isn't replaced by nothing.
    /// </summary>
    Task<IReadOnlyList<HowToVideo>> FindAsync(string exerciseName, CancellationToken cancellationToken);
}

public sealed class VideoSourceException(string message, bool outOfQuota = false, Exception? inner = null) : Exception(message, inner)
{
    public bool OutOfQuota { get; } = outOfQuota;
}
