namespace GymBro.Api.Training;

/// <summary>
/// A break in a muscle group's training that a lift is still easing back from: the last day trained before it, the
/// first day back (today when nothing has been done since), its length in days, the share of the usual weight it
/// starts at, and the days trained since.
/// </summary>
public sealed record MuscleBreak(DateOnly LastBefore, DateOnly Back, int Days, decimal Share, int SessionsSince);

/// <summary>
/// What a lift's load suggestion eases back from (docs/training.md → Long breaks): the break, the lift's sets the last
/// time before it (its usual weight), whether the user said to use their usual weights while easing back from it, and
/// whether today's workout is the last one it eases in for.
/// </summary>
public sealed record EaseBackInfo(DateOnly LastBefore, DateOnly Back, int Days, decimal Share, Guid WorkoutId, DateOnly Date, IReadOnlyList<Endpoints.WorkoutSetView> Sets, bool Off, bool Ends);

/// <summary>
/// Finds the break a lift eases back from. The gap is per muscle group: a lift eases only when none of its primary
/// muscles had a set from any exercise for <see cref="EaseBackSettings.AwayDays"/> or more, so stopping one quad
/// exercise while another goes on eases nothing. A full break eases everything.
/// </summary>
public static class EaseBack
{
    /// <summary>
    /// The latest break in <paramref name="trained"/> (the days the lift's muscles were trained), counting today as
    /// the end of a break still going, while fewer than <see cref="EaseBackSettings.RampSessions"/> days have been
    /// trained since. Days on or after today are left out: today's workout is the one being planned. Null with no
    /// break, or one long over.
    /// </summary>
    public static MuscleBreak? Gap(IEnumerable<DateOnly> trained, DateOnly today, EaseBackSettings settings)
    {
        var days = trained.Where(day => day < today).Distinct().Order().Append(today).ToList();
        for (var at = days.Count - 1; at >= 1; at--)
        {
            var since = days.Count - 1 - at;
            if (since >= settings.RampSessions)
            {
                return null;
            }

            var length = days[at].DayNumber - days[at - 1].DayNumber;
            if (length >= settings.AwayDays && settings.ShareFor(length) is { } share)
            {
                return new MuscleBreak(days[at - 1], days[at], length, share, since);
            }
        }

        return null;
    }

    /// <summary>The muscles a lift's break is judged by: its primary ones, else (unknown to the catalog) none.</summary>
    public static IReadOnlyList<string> MusclesOf(string exerciseId, ExerciseLibrary library) =>
        library.Find(exerciseId) is { } exercise ? exercise.PrimaryMuscles.Distinct(StringComparer.Ordinal).ToList() : [];

    /// <summary>
    /// The days any of <paramref name="muscles"/> got a set, from (date, exercise) pairs of sets that aren't warm-ups.
    /// Cardio and stretching don't count. With no muscles, the days the lift itself was done.
    /// </summary>
    public static IEnumerable<DateOnly> TrainedDays(
        IEnumerable<(DateOnly Date, string ExerciseId)> sets, string exerciseId, IReadOnlyList<string> muscles, ExerciseLibrary library)
    {
        foreach (var (date, other) in sets)
        {
            if (other == exerciseId)
            {
                yield return date;
                continue;
            }

            if (muscles.Count == 0 || library.Find(other) is not { } exercise || exercise.Category is "cardio" or "stretching")
            {
                continue;
            }

            if (exercise.PrimaryMuscles.Any(muscle => muscles.Contains(muscle, StringComparer.Ordinal)))
            {
                yield return date;
            }
        }
    }
}
