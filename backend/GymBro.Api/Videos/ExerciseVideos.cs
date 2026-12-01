using System.Collections.Concurrent;
using System.Text.Json;
using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Videos;

/// <summary>What the how-to card gets: whether videos can be shown at all, and the list.</summary>
public sealed record VideoAnswer(bool Available, IReadOnlyList<HowToVideo> Videos);

/// <summary>
/// The how-to videos for an exercise, kept for everyone in <see cref="ExerciseVideoList"/>. A list is fetched the first
/// time someone opens the exercise, used for <see cref="RefreshAfter"/>, then fetched again. Kept data never outlives
/// <see cref="KeepFor"/> (YouTube's terms): when a refresh can't be done by then, the list is deleted and the card
/// shows its search link until YouTube answers again.
/// </summary>
public sealed class ExerciseVideos(AppDbContext db, IVideoSource source, VideoGate gate, TimeProvider clock, ILogger<ExerciseVideos> logger)
{
    public const int Kept = 6;

    public static readonly TimeSpan RefreshAfter = TimeSpan.FromDays(28);

    public static readonly TimeSpan KeepFor = TimeSpan.FromDays(30);

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public async Task<VideoAnswer> ForAsync(string exerciseId, string exerciseName, string userId, CancellationToken cancellationToken)
    {
        var now = clock.GetUtcNow();
        var kept = await Read(exerciseId, cancellationToken);
        if (kept is not null && now - kept.FetchedAt < RefreshAfter)
        {
            return new VideoAnswer(true, Parse(kept));
        }

        if (!source.IsConfigured || !gate.MayAsk(userId, now))
        {
            return await Fallback(kept, now, cancellationToken);
        }

        await gate.Lock.WaitAsync(cancellationToken);
        try
        {
            // Someone else may have fetched it while this one waited.
            kept = await Read(exerciseId, cancellationToken);
            if (kept is not null && now - kept.FetchedAt < RefreshAfter)
            {
                return new VideoAnswer(true, Parse(kept));
            }

            IReadOnlyList<HowToVideo> found;
            try
            {
                gate.Count(userId, now);
                found = await source.FindAsync(exerciseName, cancellationToken);
            }
            catch (VideoSourceException ex)
            {
                gate.Rest(now, ex.OutOfQuota);
                logger.LogWarning("No how-to videos for {Exercise}: {Message}", exerciseId, ex.Message);
                return await Fallback(kept, now, cancellationToken);
            }

            var text = JsonSerializer.Serialize(found, Json);
            var affected = await db.ExerciseVideoLists.Where(list => list.ExerciseId == exerciseId)
                .ExecuteUpdateAsync(set => set.SetProperty(list => list.FetchedAt, now).SetProperty(list => list.Videos, text), cancellationToken);
            if (affected == 0)
            {
                db.ExerciseVideoLists.Add(new ExerciseVideoList { ExerciseId = exerciseId, FetchedAt = now, Videos = text });
                await db.SaveChangesAsync(cancellationToken);
            }

            return new VideoAnswer(true, found);
        }
        finally
        {
            gate.Lock.Release();
        }
    }

    /// <summary>YouTube can't be asked: the list kept from before while it may still be kept, else nothing.</summary>
    private async Task<VideoAnswer> Fallback(ExerciseVideoList? kept, DateTimeOffset now, CancellationToken cancellationToken)
    {
        if (kept is null)
        {
            return new VideoAnswer(false, []);
        }

        if (now - kept.FetchedAt < KeepFor)
        {
            return new VideoAnswer(true, Parse(kept));
        }

        await db.ExerciseVideoLists.Where(list => list.ExerciseId == kept.ExerciseId && list.FetchedAt == kept.FetchedAt)
            .ExecuteDeleteAsync(cancellationToken);
        return new VideoAnswer(false, []);
    }

    /// <summary>Lists past <see cref="KeepFor"/>, deleted. Run once a day, so nothing kept outlives the terms.</summary>
    public Task<int> DeleteExpiredAsync(CancellationToken cancellationToken)
    {
        var cutoff = clock.GetUtcNow() - KeepFor;
        return db.ExerciseVideoLists.Where(list => list.FetchedAt <= cutoff).ExecuteDeleteAsync(cancellationToken);
    }

    private Task<ExerciseVideoList?> Read(string exerciseId, CancellationToken cancellationToken) =>
        db.ExerciseVideoLists.AsNoTracking().FirstOrDefaultAsync(list => list.ExerciseId == exerciseId, cancellationToken);

    private static IReadOnlyList<HowToVideo> Parse(ExerciseVideoList list)
    {
        try
        {
            return JsonSerializer.Deserialize<List<HowToVideo>>(list.Videos, Json) ?? [];
        }
        catch (JsonException)
        {
            return [];
        }
    }
}

/// <summary>
/// Keeps the YouTube quota (10,000 units a day, a search costs 100) for everyone: one search at a time, at most
/// <see cref="PerPersonDaily"/> new searches per person a day, and a rest after YouTube says no.
/// </summary>
public sealed class VideoGate
{
    public const int PerPersonDaily = 30;

    private readonly ConcurrentDictionary<(string User, DateOnly Day), int> _asked = new();
    private DateTimeOffset _restUntil = DateTimeOffset.MinValue;

    public SemaphoreSlim Lock { get; } = new(1, 1);

    public bool MayAsk(string userId, DateTimeOffset now) =>
        now >= _restUntil && _asked.GetValueOrDefault((userId, DateOnly.FromDateTime(now.UtcDateTime))) < PerPersonDaily;

    public void Count(string userId, DateTimeOffset now)
    {
        var day = DateOnly.FromDateTime(now.UtcDateTime);
        foreach (var old in _asked.Keys.Where(key => key.Day != day))
        {
            _asked.TryRemove(old, out _);
        }

        _asked.AddOrUpdate((userId, day), 1, (_, count) => count + 1);
    }

    /// <summary>Out of quota: an hour. Anything else (no network, an error): a minute.</summary>
    public void Rest(DateTimeOffset now, bool outOfQuota) => _restUntil = now + (outOfQuota ? TimeSpan.FromHours(1) : TimeSpan.FromMinutes(1));

    /// <summary>For tests: forget the counts and any rest.</summary>
    public void Reset()
    {
        _asked.Clear();
        _restUntil = DateTimeOffset.MinValue;
    }
}
