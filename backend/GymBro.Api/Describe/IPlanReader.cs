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

/// <summary>
/// One session of a Cardio plan's week as a model read it: the workout it is (its place in the workouts), its name,
/// minutes and km when the plan says, runs and walks in turn (<paramref name="Reps"/> times), the plan's own words
/// when they say more, and whether it's the race the plan builds to.
/// </summary>
public sealed record ReadSession(int Workout, string Name, int? Minutes, decimal? Km, int? Reps, IReadOnlyList<RunPart> Parts, string Words, bool Race);

/// <summary>One week of a Cardio plan as a model read it: an easier week (cutback or taper) or not, and its sessions in order.</summary>
public sealed record ReadWeek(bool Easier, IReadOnlyList<ReadSession> Sessions);

/// <summary>
/// A plan as a model read it, before <see cref="PlanReader.Resolve"/> checks it against the library and the limits. A
/// Cardio plan whose weeks differ has them (<paramref name="Weeks"/>) and the brisk walk before every run
/// (<paramref name="WarmUp"/> minutes).
/// </summary>
public sealed record PlanReading(
    string Name,
    IReadOnlyList<int> Weekdays,
    IReadOnlyList<ReadWorkout> Workouts,
    IReadOnlyList<NotKept> NotKept,
    int? WarmUp = null,
    IReadOnlyList<ReadWeek>? Weeks = null);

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

        var notKept = reading.NotKept;
        IReadOnlyList<WrittenWeek>? weeks = null;
        int? warmUp = null;
        if (kind == PlanKinds.Cardio && reading.Weeks is { Count: > 1 } read)
        {
            List<NotKept> lines;
            (weeks, lines) = Weeks(read, workouts, settings);
            if (weeks.Count > 1)
            {
                // Its weeks are kept: the model's "weeks" line isn't so.
                notKept = [.. lines, .. notKept.Where(item => item.Kind != NotKeptKinds.Weeks)];
                warmUp = reading.WarmUp is > 0 ? Math.Min(reading.WarmUp.Value, PlanImports.MaxWarmUp) : null;
            }
            else
            {
                weeks = null;
            }
        }

        var draft = new ImportDraft(kind, reading.Name ?? "", days, workouts, notKept, weeks, warmUp);
        var (checkedDraft, _) = PlanImports.Check(draft, library, settings);
        return checkedDraft;
    }

    /// <summary>
    /// A Cardio plan's weeks as the plan's workouts hold them, up to <see cref="ImportSettings.MaxWeeks"/> (a line says
    /// which weeks aren't kept). Each session goes to its workout, else one of its name, else the next free one. A week
    /// with more sessions than workouts loses its shortest (a line says which); one with fewer gets an easy session of
    /// <see cref="ImportSettings.AddedMinutes"/> (or the week's shortest, if shorter), marked added. A week with no
    /// session that can be done isn't a week.
    /// </summary>
    public static (List<WrittenWeek> Weeks, List<NotKept> Lines) Weeks(IReadOnlyList<ReadWeek> read, IReadOnlyList<ImportedWorkout> workouts, ImportSettings settings)
    {
        var weeks = new List<WrittenWeek>();
        var lines = new List<NotKept>();
        var count = workouts.Count;
        foreach (var (week, at) in read.Select((item, index) => (item, index + 1)))
        {
            if (at > settings.MaxWeeks)
            {
                lines.Add(new NotKept(NotKeptKinds.Later, at == read.Count ? $"Week {at}" : $"Weeks {at} to {read.Count}"));
                break;
            }

            var sessions = (week.Sessions ?? [])
                .Select(item => (Read: item, Run: Run(item, workouts, settings)))
                .Where(item => item.Run is not null)
                .Select(item => (item.Read, Run: item.Run!))
                .ToList();
            if (sessions.Count == 0)
            {
                continue;
            }

            while (sessions.Count > count)
            {
                var shortest = sessions.Select((item, index) => (item, index)).OrderBy(item => RunWeeks.MainMinutes(item.item.Run)).ThenByDescending(item => item.index).First();
                sessions.RemoveAt(shortest.index);
                var name = Cut(shortest.item.Read.Name) is { Length: > 0 } named ? named : "a run";
                lines.Add(new NotKept(NotKeptKinds.Extra, $"Week {weeks.Count + 1}'s {name}, {RunWeeks.MainMinutes(shortest.item.Run)} min"));
            }

            var slots = new WrittenRun?[count];
            var left = new List<(ReadSession Read, WrittenRun Run)>();
            foreach (var item in sessions)
            {
                if (item.Read.Workout >= 0 && item.Read.Workout < count && slots[item.Read.Workout] is null)
                {
                    slots[item.Read.Workout] = item.Run;
                }
                else
                {
                    left.Add(item);
                }
            }

            foreach (var item in left.ToList())
            {
                var same = Enumerable.Range(0, count).FirstOrDefault(index => slots[index] is null && string.Equals(workouts[index].Name, item.Read.Name?.Trim(), StringComparison.OrdinalIgnoreCase), -1);
                if (same >= 0)
                {
                    slots[same] = item.Run;
                    left.Remove(item);
                }
            }

            foreach (var item in left)
            {
                slots[Array.IndexOf(slots, null)] = item.Run;
            }

            var added = Math.Min(settings.AddedMinutes, sessions.Min(item => RunWeeks.MainMinutes(item.Run)));
            var runs = slots.Select(slot => slot ?? new WrittenRun(added, Added: true)).ToList();
            weeks.Add(new WrittenWeek(runs, week.Easier));
        }

        return (weeks, lines.Take(PlanImports.MaxNotKept).ToList());
    }

    /// <summary>
    /// A session as a week's run: one piece of running and walking repeated is reps of the two; one piece with no walk
    /// is steady; more pieces are kept in turn; a distance takes <see cref="ImportSettings.KmMinutes"/> a km when no
    /// time is given; words are kept when the plan says more. Null when it says nothing that can be done.
    /// </summary>
    public static WrittenRun? Run(ReadSession session, IReadOnlyList<ImportedWorkout> workouts, ImportSettings settings)
    {
        var parts = (session.Parts ?? [])
            .Where(part => part is not null && part.Run > 0)
            .Take(PlanImports.MaxParts)
            .Select(part => new RunPart(Quarter(part.Run), part.Walk is > 0 ? Quarter(part.Walk.Value) : null))
            .ToList();
        var reps = session.Reps is > 1 ? Math.Min(session.Reps.Value, PlanImports.MaxRunReps) : (int?)null;
        decimal? km = session.Km is > 0 ? Math.Min(Math.Round(session.Km.Value, 1), PlanImports.MaxKm) : null;
        var words = Cut(session.Words) is { Length: > 0 } said ? said : null;
        int? minutes = session.Minutes is > 0 ? Math.Min(session.Minutes.Value, PlanImports.MaxMinutes) : null;
        WrittenRun run;
        if (parts is [{ Walk: { } walk } only] && reps is not null)
        {
            run = new WrittenRun(Reps: reps, On: only.Run, Off: walk);
        }
        else if (parts is [{ Walk: null } steady])
        {
            run = new WrittenRun(minutes ?? (int)Math.Round(steady.Run * (reps ?? 1)));
        }
        else if (parts.Count > 0)
        {
            run = new WrittenRun(Reps: reps, Parts: parts);
        }
        else
        {
            var workout = session.Workout >= 0 && session.Workout < workouts.Count ? workouts[session.Workout].Minutes : null;
            minutes ??= km is { } distance ? (int)Math.Round(distance * settings.KmMinutes, MidpointRounding.AwayFromZero) : words is not null ? workout ?? PlanImports.SessionMinutes : null;
            if (minutes is null)
            {
                return null;
            }

            run = new WrittenRun(minutes);
        }

        // Runs and walks say it all; a time or distance may say more in the plan's words.
        run = run with { Km = km, Words = run.Parts is null && run.Reps is null ? words : null, Race = session.Race && km is not null };
        return PlanImports.Run(run);
    }

    private static decimal Quarter(decimal minutes) => Math.Clamp(Math.Round(minutes * 4, MidpointRounding.AwayFromZero) / 4, 0.25m, PlanImports.MaxPiece);

    private static string Cut(string? text)
    {
        var words = string.Join(' ', (text ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return words.Length <= PlanImports.MaxWords ? words : words[..PlanImports.MaxWords].TrimEnd();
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
