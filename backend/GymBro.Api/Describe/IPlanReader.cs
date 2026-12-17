using System.Text;
using System.Text.RegularExpressions;
using GymBro.Api.Training;

namespace GymBro.Api.Describe;

/// <summary>
/// What a plan is read from (Import a plan): the kind picked for it, the words pasted, and photos of its pages or one
/// PDF. Nothing of it is kept after the read.
/// </summary>
public sealed record PlanSource(string Kind, string Text, IReadOnlyList<MealPhoto> Photos, byte[]? Pdf);

/// <summary>One exercise as a model read it. Each value is null when the plan doesn't say it.</summary>
public sealed record ReadExercise(string Name, string? ExerciseId, bool Superset, int? Sets, int? RepsLow, int? RepsHigh, int? Seconds, int? Metres, int? RestSeconds);

/// <summary>One workout as a model read it.</summary>
public sealed record ReadWorkout(string Name, int? Minutes, IReadOnlyList<ReadExercise> Exercises);

/// <summary>A plan as a model read it, before <see cref="PlanReader.Resolve"/> checks it against the library and the limits.</summary>
public sealed record PlanReading(string Name, IReadOnlyList<int> Weekdays, IReadOnlyList<ReadWorkout> Workouts, IReadOnlyList<NotKept> NotKept);

/// <summary>
/// Import a plan's read (docs/training.md → Importing a plan): one question to a model, which workouts a plan has,
/// the library exercises they are, their sets, reps and rests, and what the plan says that isn't kept. The model
/// copies what the plan says and never adds a weight.
/// </summary>
public interface IPlanReader
{
    /// <summary>Kept on the usage row so cost can be read back per model.</summary>
    string Name { get; }

    /// <remarks>Adds what the call cost to <paramref name="usage"/>, even when it then fails.</remarks>
    Task<PlanReading> ReadAsync(PlanSource source, ExerciseLibrary library, MealUsage usage, CancellationToken cancellationToken);
}

/// <summary>Turns a model's reading into a draft the check page can show, within the import's limits.</summary>
public static partial class PlanReader
{
    /// <summary>
    /// The reading as a draft of <paramref name="kind"/>: an id that isn't the library's is none unless the name is
    /// plainly one (the check page asks for the rest), numbers outside what a plan can hold are dropped or brought in,
    /// and a Gym or Hybrid workout without exercises isn't a workout. In a Cardio or Mobility plan, a run's or a ride's
    /// time is the session's ("easy run, 30 min"), as plans hold it. Null when no workout is left.
    /// </summary>
    public static ImportDraft? Resolve(PlanReading reading, string kind, ExerciseLibrary library, ImportSettings settings)
    {
        var scratch = PlanKinds.Scratch(kind);
        var workouts = new List<ImportedWorkout>();
        foreach (var workout in reading.Workouts)
        {
            var exercises = workout.Exercises
                .Where(item => !string.IsNullOrWhiteSpace(item.Name) || item.ExerciseId is { Length: > 0 })
                .Take(settings.MaxExercises)
                .Select(item => Exercise(item, scratch, library, settings))
                .ToList();
            if (exercises.Count == 0 && !scratch)
            {
                continue;
            }

            var minutes = workout.Minutes is > 0 and <= PlanImports.MaxMinutes ? workout.Minutes : null;
            if (scratch)
            {
                var session = exercises.Where(item => item.Seconds is not null && Paced(item.ExerciseId, library)).Sum(item => item.Sets * item.Seconds!.Value);
                if (session > 0)
                {
                    minutes ??= Math.Clamp((int)Math.Round(session / 60.0), 1, PlanImports.MaxMinutes);
                    exercises = [.. exercises.Select(item => Paced(item.ExerciseId, library) ? item with { Seconds = null } : item)];
                }
            }

            workouts.Add(new ImportedWorkout(workout.Name ?? "", exercises, minutes));
            if (workouts.Count == settings.MaxWorkouts)
            {
                break;
            }
        }

        if (workouts.Count == 0)
        {
            return null;
        }

        var days = reading.Weekdays.Where(day => day is >= 0 and <= 6).Distinct().Order().ToList();
        // Days named for some workouts only aren't the plan's week.
        if (days.Count < workouts.Count)
        {
            days = [];
        }

        var draft = new ImportDraft(kind, reading.Name ?? "", days, workouts, reading.NotKept);
        var (checkedDraft, _) = PlanImports.Check(draft, library, settings);
        return checkedDraft;
    }

    /// <summary>A run, a ride, a row or a swim: done for a distance or a time, not held.</summary>
    private static bool Paced(string? id, ExerciseLibrary library) =>
        id is not null && library.Find(id)?.Measure == ExerciseMeasure.DistanceTime;

    private static ImportedExercise Exercise(ReadExercise item, bool scratch, ExerciseLibrary library, ImportSettings settings)
    {
        // A model now and then answers with a word ("bench") for an id; a name the matcher knows for sure is used then.
        var id = item.ExerciseId is { Length: > 0 } given && library.Find(given) is not null
            ? given
            : ExerciseMatcher.Match(item.Name) is { } matched && library.Find(matched) is not null ? matched : null;
        var low = Within(item.RepsLow, PlanEdits.MaxReps) ?? Within(item.RepsHigh, PlanEdits.MaxReps);
        var high = Within(item.RepsHigh, PlanEdits.MaxReps) ?? low;
        var sets = item.Sets is > 0 ? item.Sets.Value : scratch || Paced(id, library) ? settings.PieceSets : settings.Sets;
        return new ImportedExercise(
            string.IsNullOrWhiteSpace(item.Name) ? library.Find(id ?? "")?.Name ?? "" : item.Name,
            id,
            Math.Clamp(sets, 1, PlanEdits.MaxSets),
            low is { } a && high is { } b ? Math.Min(a, b) : null,
            low is { } c && high is { } d ? Math.Max(c, d) : null,
            item.Seconds is > 0 ? Math.Min(item.Seconds.Value, scratch && Paced(id, library) ? PlanImports.MaxMinutes * 60 : PlanEdits.MaxSeconds) : null,
            item.Metres is > 0 && item.Metres <= PlanEdits.MaxMetres ? item.Metres : null,
            item.RestSeconds is >= 0 ? Math.Min(item.RestSeconds.Value, PlanEdits.MaxRest) : null,
            item.Superset);
    }

    private static int? Within(int? value, int max) => value is > 0 && value <= max ? value : null;

    /// <summary>Why a PDF can't be read, or null: it must be a PDF, of up to the import's size and pages.</summary>
    public static string? RejectPdf(byte[] data, ImportSettings settings)
    {
        if (data.Length > settings.MaxPdfBytes)
        {
            return TooLargePdf(settings);
        }

        if (data is not [(byte)'%', (byte)'P', (byte)'D', (byte)'F', (byte)'-', ..])
        {
            return NotPdf;
        }

        // Each page object says "/Type /Page"; a PDF that packs its objects hides them, and Claude's own limit applies.
        return Pages(data) > settings.MaxPdfPages ? TooManyPages(settings) : null;
    }

    public const string NotPdf = "That file isn't a PDF. Try another one, or paste the plan.";

    public static string TooLargePdf(ImportSettings settings) => $"That PDF is too large. Send one up to {settings.MaxPdfBytes / 1_000_000} MB, or photos of the pages with the plan.";

    public static string TooManyPages(ImportSettings settings) => $"That PDF has more than {settings.MaxPdfPages} pages. Send the pages with the plan, as photos.";

    /// <summary>The pages a PDF says it has, when it says it plainly; 0 when its objects are packed.</summary>
    public static int Pages(byte[] data) => PageObject().Count(Encoding.Latin1.GetString(data));

    [GeneratedRegex(@"/Type\s*/Page(?![a-zA-Z])")]
    private static partial Regex PageObject();
}
