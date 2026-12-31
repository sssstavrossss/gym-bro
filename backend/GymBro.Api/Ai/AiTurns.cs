using System.Threading.RateLimiting;

namespace GymBro.Api.Ai;

/// <summary>
/// How many of one person's calls are answered at once, over all their AIs (README → Connected AIs, Limits). The rest
/// wait their turn before they read anything, so a burst from one person can't slow the app down for everyone.
/// </summary>
public sealed class AiTurns : IDisposable
{
    public const string TooMany = "That's too many questions at once. Ask a few at a time.";

    private readonly PartitionedRateLimiter<string> people = PartitionedRateLimiter.Create<string, string>(person =>
        RateLimitPartition.GetConcurrencyLimiter(person, _ => new ConcurrencyLimiterOptions
        {
            PermitLimit = AiLimits.CallsAtOnce,
            QueueLimit = AiLimits.CallsWaiting,
            QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
        }));

    /// <summary>A turn, kept until it's disposed. It isn't acquired when too many of the person's calls wait already.</summary>
    public ValueTask<RateLimitLease> TakeAsync(string person, CancellationToken cancellationToken) =>
        people.AcquireAsync(person, 1, cancellationToken);

    public void Dispose() => people.Dispose();
}
