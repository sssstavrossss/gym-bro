using System.Text.RegularExpressions;
using GymBro.Api.Training;

namespace GymBro.Api.Describe;

/// <summary>
/// A stand-in for Claude in Testing and E2e, so tests are free and repeatable. Line by line: "name: …" names the
/// plan, "days: Mon Wed Fri" its days, a line with "3x8" or "4 x 6-8" is an exercise ("rest 90" or "rest 2 min" its
/// rest, a leading "+" a superset with the one before), and any other line starts a workout. A Cardio or Mobility
/// line with "40 min" is a session. "RPE" or "%" is kept as load not kept, "deload" as a deload, "tempo" as tempo.
/// Photos or a PDF read as <see cref="Sample"/>. "decline" makes it decline, "fail" makes it fail.
/// </summary>
public sealed partial class RulePlanReader : IPlanReader
{
    public string Name => "rule";

    // Short names a plan uses that aren't the library's or another app's.
    private static readonly Dictionary<string, string> Known = new(StringComparer.Ordinal)
    {
        ["bench"] = "barbell-bench-press-medium-grip",
        ["bench press"] = "barbell-bench-press-medium-grip",
        ["squat"] = "barbell-squat",
        ["pull ups"] = "pullups",
        ["lateral raise"] = "side-lateral-raise",
        ["rdl"] = "romanian-deadlift",
        ["ohp"] = "standing-military-press",
    };

    /// <summary>What photos or a PDF read as: an upper/lower plan on Monday and Thursday.</summary>
    public static readonly PlanReading Sample = new(
        "Upper / Lower",
        [0, 3],
        [
            new ReadWorkout("Upper", 60, [
                new ReadExercise("Bench press", "barbell-bench-press-medium-grip", false, 4, 6, 8, null, null, 150),
                new ReadExercise("Pull-ups", "pullups", false, 3, 6, 10, null, null, 120),
                new ReadExercise("Lateral raise", "side-lateral-raise", false, 3, 12, 15, null, null, 60),
            ]),
            new ReadWorkout("Lower", 60, [
                new ReadExercise("Squat", "barbell-squat", false, 4, 5, 6, null, null, 180),
                new ReadExercise("RDL", "romanian-deadlift", false, 3, 8, 10, null, null, 120),
            ]),
        ],
        [new NotKept(NotKeptKinds.Load, "RPE 8 on the last set")]);

    public Task<PlanReading> ReadAsync(PlanSource source, ExerciseLibrary library, MealUsage usage, CancellationToken cancellationToken)
    {
        usage.Add(0, 0);
        if (source.Text.Contains("decline", StringComparison.OrdinalIgnoreCase))
        {
            throw new MealModelException("Claude declined.", refused: true);
        }

        if (source.Text.Contains("fail", StringComparison.OrdinalIgnoreCase))
        {
            throw new MealModelException("Claude didn't answer.");
        }

        return Task.FromResult(source.Pdf is not null || source.Photos.Count > 0 ? Sample : Read(source.Kind, source.Text, library));
    }

    private static PlanReading Read(string kind, string text, ExerciseLibrary library)
    {
        var byName = library.All
            .GroupBy(item => ExerciseMatcher.Words(item.Name), StringComparer.Ordinal)
            .ToDictionary(group => group.Key, group => group.First().Id, StringComparer.Ordinal);
        var name = "";
        List<int> days = [];
        var workouts = new List<(string Name, int? Minutes, List<ReadExercise> Exercises)>();
        var notKept = new List<NotKept>();
        foreach (var raw in text.Split('\n'))
        {
            var line = raw.Trim();
            if (line.Length == 0)
            {
                continue;
            }

            var sets = SetsReps().Match(line);
            var noted = line.Contains("RPE", StringComparison.OrdinalIgnoreCase) || line.Contains('%') ? NotKeptKinds.Load
                : line.Contains("deload", StringComparison.OrdinalIgnoreCase) ? NotKeptKinds.Deload
                : line.Contains("tempo", StringComparison.OrdinalIgnoreCase) ? NotKeptKinds.Tempo
                : null;
            if (noted is not null)
            {
                notKept.Add(new NotKept(noted, line));
                if (!sets.Success)
                {
                    continue;
                }
            }

            if (line.StartsWith("name:", StringComparison.OrdinalIgnoreCase))
            {
                name = line[5..].Trim();
                continue;
            }

            if (line.StartsWith("days:", StringComparison.OrdinalIgnoreCase))
            {
                days = [.. Day().Matches(line).Select(match => DayNames.IndexOf(match.Value[..3].ToLowerInvariant()))];
                continue;
            }

            if (sets.Success && !PlanKinds.Scratch(kind))
            {
                if (workouts.Count == 0)
                {
                    workouts.Add(("", null, []));
                }

                var superset = line.StartsWith('+');
                var words = Bullet().Replace(line[..sets.Index].TrimStart('+'), "").Trim().TrimEnd(':', '-', '–').Trim();
                var low = int.Parse(sets.Groups[2].Value);
                var high = sets.Groups[3].Success ? int.Parse(sets.Groups[3].Value) : low;
                var rest = Rest().Match(line);
                int? restSeconds = rest.Success ? int.Parse(rest.Groups[1].Value) * (rest.Groups[2].Value.StartsWith("min", StringComparison.OrdinalIgnoreCase) ? 60 : 1) : null;
                var id = Known.GetValueOrDefault(ExerciseMatcher.Words(words))
                    ?? (ExerciseMatcher.Match(words) is { } matched && library.Find(matched) is not null ? matched : null)
                    ?? byName.GetValueOrDefault(ExerciseMatcher.Words(words));
                workouts[^1].Exercises.Add(new ReadExercise(words, id ?? "", superset, int.Parse(sets.Groups[1].Value), low, high, null, null, restSeconds));
                continue;
            }

            var minutes = Minutes().Match(line);
            var heading = (minutes.Success ? line[..minutes.Index] + line[(minutes.Index + minutes.Length)..] : line).Trim().TrimEnd(':').Trim();
            workouts.Add((heading, minutes.Success ? int.Parse(minutes.Groups[1].Value) : null, []));
        }

        return new PlanReading(name, days, [.. workouts.Select(item => new ReadWorkout(item.Name, item.Minutes, item.Exercises))], notKept);
    }

    private static readonly List<string> DayNames = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

    [GeneratedRegex(@"(\d+)\s*[x×]\s*(\d+)(?:\s*[-–]\s*(\d+))?", RegexOptions.IgnoreCase)]
    private static partial Regex SetsReps();

    [GeneratedRegex(@"rest\s*(\d+)\s*(min|s)?", RegexOptions.IgnoreCase)]
    private static partial Regex Rest();

    [GeneratedRegex(@"(\d+)\s*min", RegexOptions.IgnoreCase)]
    private static partial Regex Minutes();

    [GeneratedRegex(@"\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*", RegexOptions.IgnoreCase)]
    private static partial Regex Day();

    [GeneratedRegex(@"^([-*•]|[A-Z]\d\)|\d+[.)])\s*")]
    private static partial Regex Bullet();
}
