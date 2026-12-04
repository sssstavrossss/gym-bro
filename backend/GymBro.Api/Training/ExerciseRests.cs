namespace GymBro.Api.Training;

/// <summary>
/// The rest each person set for an exercise by hand (README → Rest timer): in a workout it wins over the plan's and
/// ours. Kept on the profile as "exercise-id=seconds". A save merges: each exercise sent takes its rest, and null
/// forgets it, so two rests changed one after the other never undo each other.
/// </summary>
public static class ExerciseRests
{
    /// <summary>How many exercises can have a rest of their own; the library has under 1,000.</summary>
    public const int MaxCount = 500;

    public static readonly string Invalid = $"A rest is an exercise from the library and 0 to {PlanEdits.MaxRest} seconds.";

    /// <summary>The stored rests, by exercise. Anything unreadable is left out.</summary>
    public static Dictionary<string, int> Read(string[]? stored)
    {
        var rests = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var entry in stored ?? [])
        {
            var at = entry.LastIndexOf('=');
            if (at > 0 && int.TryParse(entry[(at + 1)..], out var seconds))
            {
                rests[entry[..at]] = seconds;
            }
        }

        return rests;
    }

    /// <summary>
    /// The stored rests with <paramref name="changes"/> applied, or <c>ok</c> false when one isn't a library exercise
    /// with 0 to <see cref="PlanEdits.MaxRest"/> seconds, or there would be too many. Null when none are left.
    /// </summary>
    public static (bool Ok, string[]? Stored) Merge(string[]? stored, IReadOnlyDictionary<string, int?> changes, ExerciseLibrary library)
    {
        var rests = Read(stored);
        foreach (var (id, seconds) in changes)
        {
            if (library.Find(id) is null || seconds is < 0 or > PlanEdits.MaxRest)
            {
                return (false, null);
            }

            if (seconds is { } kept)
            {
                rests[id] = kept;
            }
            else
            {
                rests.Remove(id);
            }
        }

        if (rests.Count > MaxCount)
        {
            return (false, null);
        }

        return (true, rests.Count == 0 ? null : [.. rests.OrderBy(pair => pair.Key, StringComparer.Ordinal).Select(pair => $"{pair.Key}={pair.Value}")]);
    }
}
