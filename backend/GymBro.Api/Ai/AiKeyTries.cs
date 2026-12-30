using System.Threading.RateLimiting;
using Microsoft.Extensions.Caching.Memory;

namespace GymBro.Api.Ai;

/// <summary>
/// How many keys one address may try (README → Connected AIs, Limits). A key that has just worked isn't a try: many
/// people's AIs call from the same few addresses, and one of them with a wrong key must not shut out the rest.
/// </summary>
public sealed class AiKeyTries : IDisposable
{
    private readonly PartitionedRateLimiter<HttpContext> tries = PartitionedRateLimiter.Create(AiDoor.PerCaller(AiLimits.NewKeysPerMinute));

    private readonly MemoryCache worked = new(new MemoryCacheOptions());

    /// <summary>How long this address has to wait before it may try this key, or null when it can be looked up now.</summary>
    public TimeSpan? Wait(HttpContext http, string key)
    {
        if (worked.TryGetValue(AiKeys.Hash(key), out _))
        {
            return null;
        }

        using var lease = tries.AttemptAcquire(http);
        return lease.IsAcquired ? null
            : lease.TryGetMetadata(MetadataName.RetryAfter, out var left) ? left
            : TimeSpan.FromMinutes(1);
    }

    /// <summary>What the look-up said. A key that has ended counts as a try again from its next use.</summary>
    public void Tell(string key, bool works)
    {
        if (works)
        {
            worked.Set(AiKeys.Hash(key), true, TimeSpan.FromMinutes(AiLimits.AccessMinutes));
        }
        else
        {
            worked.Remove(AiKeys.Hash(key));
        }
    }

    public void Dispose()
    {
        tries.Dispose();
        worked.Dispose();
    }
}
