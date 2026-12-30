using System.Text.Json;
using Acornima.Ast;
using GymBro.Api.Endpoints;
using Jint;

namespace GymBro.Api.Training;

/// <summary>
/// What the app works a plan's next workout out from (frontend/src/rules/nextWorkout.ts).
/// <paramref name="Previous"/> and <paramref name="Items"/> are by exercise id, for the weights and reps to try.
/// </summary>
public sealed record NextWorkoutFacts(
    DateOnly Today,
    IReadOnlyList<PlanView> Plans,
    IReadOnlyList<PlanWeekChangeView> Week,
    IReadOnlyList<LifeEntry> Events,
    IReadOnlyList<PastWorkout> Done,
    IReadOnlyDictionary<string, int> Rests,
    IReadOnlyDictionary<string, PreviousSets>? Previous = null,
    IReadOnlyDictionary<string, ExerciseKind>? Items = null);

public sealed record PastWorkout(DateOnly Date, string Status, Guid? PlanWorkoutId, int? SequencePosition);

public sealed record ExerciseKind(string Measure, string? Mechanic, string Equipment, string Category);

/// <summary>
/// A running plan's next workout, as Train shows it. The planned numbers are null when today's are the same.
/// <paramref name="Already"/>: what happened to the plan's workout today, done or skipped, when this is the one after it.
/// </summary>
public sealed record NextWorkout(
    string Plan,
    string Kind,
    bool Main,
    string Workout,
    DateOnly? On,
    string? Already,
    int? Block,
    int Week,
    int? Weeks,
    bool LighterWeek,
    string? Session,
    int? Minutes,
    int? PlannedMinutes,
    int? Sets,
    int? PlannedSets,
    IReadOnlyList<WhyChanged> Why,
    IReadOnlyList<NextExercise> Exercises,
    IReadOnlyList<string> NotToday,
    IReadOnlyList<ComingDay> ComingDays);

/// <summary>Why it differs from the plan. <paramref name="Life"/>: it says something about a life event.</summary>
public sealed record WhyChanged(string Text, bool Life);

public sealed record NextExercise(
    string Id,
    int Sets,
    int? PlannedSets,
    string? Reps,
    int? Seconds,
    int? Metres,
    int? Minutes,
    int? InReserve,
    int? RestSeconds,
    string? Format,
    bool Joined,
    bool Lighter,
    decimal? TryKg,
    IReadOnlyList<int>? TryReps,
    IReadOnlyList<int>? TrySeconds,
    string? TryWhy);

public sealed record ComingDay(DateOnly On, string Workout);

/// <summary>
/// The app's own training rules, run here for what the server has to answer the way Train does (docs/training.md →
/// The app's rules on the server). They are the app's code, not a copy: `npm run rules` puts them in one file.
/// </summary>
public static class AppRules
{
    private const long MemoryLimit = 64_000_000;

    private static readonly TimeSpan TimeLimit = TimeSpan.FromSeconds(2);

    private static readonly Prepared<Script> Rules = Engine.PrepareScript(Read());

    /// <summary>Every running plan's next workout, the soonest first.</summary>
    public static IReadOnlyList<NextWorkout> NextWorkouts(NextWorkoutFacts facts) => Run<IReadOnlyList<NextWorkout>>("nextWorkouts", facts);

    /// <summary>One rule: its facts go in and its answer comes out as the JSON the app would have.</summary>
    private static T Run<T>(string rule, object facts)
    {
        using var engine = new Engine(options => options.LimitMemory(MemoryLimit).TimeoutInterval(TimeLimit));
        engine.Execute(Rules);
        engine.SetValue("facts", JsonSerializer.Serialize(facts, JsonSerializerOptions.Web));
        var answer = engine.Evaluate($"JSON.stringify(Rules.{rule}(JSON.parse(facts)))").AsString();
        return JsonSerializer.Deserialize<T>(answer, JsonSerializerOptions.Web)!;
    }

    private static string Read()
    {
        const string File = "GymBro.Api.Training.app-rules.js";
        using var stream = typeof(AppRules).Assembly.GetManifestResourceStream(File) ?? throw new InvalidOperationException($"{File} is missing.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}
