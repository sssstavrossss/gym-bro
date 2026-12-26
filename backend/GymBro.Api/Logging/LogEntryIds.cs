namespace GymBro.Api.Logging;

/// <summary>
/// Ids for log entries, in the order the entries were made. An entry's clock time has no seconds, so lists break a tie
/// within a minute by id, and that must mean "logged later".
/// </summary>
public static class LogEntryIds
{
    private static long lastMs;

    /// <summary>
    /// A version 7 id, which sorts by its millisecond. Each one gets a later millisecond than the one before it, so entries
    /// made together (a copied day, a saved group) keep their order too, also when the clock is set back.
    /// </summary>
    public static Guid Next()
    {
        long before, ms;
        do
        {
            before = Interlocked.Read(ref lastMs);
            ms = Math.Max(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), before + 1);
        }
        while (Interlocked.CompareExchange(ref lastMs, ms, before) != before);

        return Guid.CreateVersion7(DateTimeOffset.FromUnixTimeMilliseconds(ms));
    }
}
