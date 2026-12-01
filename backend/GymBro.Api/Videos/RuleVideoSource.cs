namespace GymBro.Api.Videos;

/// <summary>
/// Testing and E2e: the same three videos for every exercise, and none for a name with "nothing" in it. Never calls
/// YouTube. <see cref="Calls"/> counts the searches, and <see cref="Failing"/> makes the next ones fail.
/// </summary>
public sealed class RuleVideoSource : IVideoSource
{
    private int _calls;

    public int Calls => _calls;

    public bool Failing { get; set; }

    public bool IsConfigured => true;

    public Task<IReadOnlyList<HowToVideo>> FindAsync(string exerciseName, CancellationToken cancellationToken)
    {
        Interlocked.Increment(ref _calls);
        if (Failing)
        {
            throw new VideoSourceException("The test source is failing.");
        }

        if (exerciseName.Contains("nothing", StringComparison.OrdinalIgnoreCase))
        {
            return Task.FromResult<IReadOnlyList<HowToVideo>>([]);
        }

        var published = new DateTimeOffset(2024, 3, 1, 0, 0, 0, TimeSpan.Zero);
        return Task.FromResult<IReadOnlyList<HowToVideo>>(
        [
            new("testvideo01", $"How to {exerciseName}", "Form Channel", 245, 1_200_000, 31_000, published),
            new("testvideo02", $"{exerciseName}: 3 mistakes", "Coach Two", 58, 85_000, 4_100, published.AddMonths(14)),
            new("testvideo03", $"{exerciseName} in depth", "Long Form", 912, 3_400_000, null, published.AddYears(-3)),
        ]);
    }
}
