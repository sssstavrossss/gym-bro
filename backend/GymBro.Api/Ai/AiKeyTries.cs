using System.Threading.RateLimiting;
using Microsoft.Extensions.Caching.Memory;

namespace GymBro.Api.Ai;

/// <summary>
/// How many keys one address may try (README → Connected AIs, Limits). A key that has just worked isn't a try: many
/// people's AIs call from the same few addresses, and one of them with a wrong key must not shut out the rest.
/// </summary>
public sealed class AiKeyTries : IDisposable
{
    private readonly PartitionedRateLimiter<HttpContext> tries = PartitionedRateLimiter.Create(AiDoor.PerCaller(AiLimits.KeysPerMinute));

    private readonly MemoryCache worked = new(new MemoryCacheOptions());

    /// <summary>Whether this key may be looked up now. It counts as one of the address's tries unless it has just worked.</summary>
    public bool May(HttpContext http, string key)
    {
        if (worked.TryGetValue(AiKeys.Hash(key), out _))
        {
            return true;
        }

        using var lease = tries.AttemptAcquire(http);
        return lease.IsAcquired;
    }

    /// <summary>
    /// What the look-up said, or that the key was made just now. A key that has ended counts as a try again from its
    /// next use.
    /// </summary>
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
