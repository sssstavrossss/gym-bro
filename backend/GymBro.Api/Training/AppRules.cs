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
/// What the app works a plan's first days out from while it isn't saved yet (frontend/src/rules/newPlan.ts). Each of
/// <paramref name="Workouts"/> says what it is next to a race in <see cref="PlanWorkout.Load"/>.
/// </summary>
public sealed record NewPlanFacts(DateOnly Today, string Kind, IReadOnlyList<int> Weekdays, IReadOnlyList<PlanWorkout> Workouts, IReadOnlyList<LifeEntry> Events);

/// <summary>
/// The days Train would give a plan's workouts if it started today. <paramref name="Firsts"/>: the first day of each, in
/// the order they come. <paramref name="Why"/>: the life events and races that make them other days than usual.
/// </summary>
public sealed record NewPlanStart(IReadOnlyList<PlanWorkoutDay> Firsts, IReadOnlyList<string> Why);

public sealed record PlanWorkoutDay(DateOnly On, Guid WorkoutId);

/// <summary>
/// What the app works out how each lift and muscle is doing from (frontend/src/rules/strength.ts).
/// <paramref name="Numbers"/> are over everything, and <paramref name="Priorities"/> are Your training's.
/// </summary>
public sealed record StrengthFacts(
    CardNumbers Numbers,
    IReadOnlyList<StrengthPlan> Plans,
    IReadOnlyList<LiftTryView> Tries,
    IReadOnlyList<LifeEntry> Events,
    IReadOnlyList<string> Priorities);

/// <summary>What the rules use of a running plan. The rest stays out: a plan says when its growth follows a cut.</summary>
public sealed record StrengthPlan(string Kind, string Split, string Experience, IReadOnlyList<string>? Priorities);

/// <summary>Every lift with an estimated max, the most done first, and the sets a week per muscle, as Progress shows them.</summary>
public sealed record Strength(IReadOnlyList<LiftStrength> Lifts, WeeklySets Sets);

/// <summary>
/// <paramref name="Kind"/> is the read (<see cref="LiftReads"/>) and <paramref name="Says"/> the app's words for it, null
/// when there's nothing to say yet. <paramref name="Trying"/> is what's being tried or waits for an answer,
/// <paramref name="Result"/> the lift's change since that began, once it waits, and <paramref name="CouldTry"/> what else
/// a stuck lift could try, whether or not its plan has room for it.
/// </summary>
public sealed record LiftStrength(
    string Id,
    string Kind,
    string? Says,
    DateOnly? Since,
    int? Workouts,
    string? Trying,
    string? Result,
    IReadOnlyList<WayToTry> CouldTry);

public sealed record WayToTry(string Kind, string Text);

/// <summary>The kinds of read a lift can have.</summary>
public static class LiftReads
{
    public const string Up = "up";
    public const string Flat = "flat";
    public const string Slip = "slip";
    /// <summary>Level, or down a little, while losing weight.</summary>
    public const string Holding = "holding";
    /// <summary>Catching up after a break.</summary>
    public const string Back = "back";
    /// <summary>Not done often enough yet.</summary>
    public const string Few = "few";
    /// <summary>Not done in so long that there's nothing to say about it.</summary>
    public const string Away = "away";
    /// <summary>The person asked to leave it be.</summary>
    public const string Quiet = "quiet";
}

/// <summary><paramref name="Weeks"/>: the weeks of training it's over. With too few there are no muscles yet.</summary>
public sealed record WeeklySets(int Weeks, SetsAim Aim, IReadOnlyList<WeeklyMuscle> Muscles, string? Says);

public sealed record SetsAim(int Low, int High);

public sealed record WeeklyMuscle(string Name, decimal Sets, bool LeftBehind, bool GrowingFirst);

/// <summary>
/// The app's own training rules, run here for what the server has to answer the way Train does (docs/training.md →
/// The app's rules on the server). They are the app's code, not a copy: `npm run rules` puts them in one file.
/// </summary>
public static class AppRules
{
    /// <summary>
    /// How far a rule may go. <paramref name="Memory"/> is everything it makes on its way to an answer, not what it
    /// holds at once.
    /// </summary>
    private sealed record Limits(long Memory, TimeSpan Time);

    private static readonly Limits ForPlans = new(64_000_000, TimeSpan.FromSeconds(2));

    /// <summary>Five years of 30 lifts a week take about a quarter of the memory, and a second.</summary>
    private static readonly Limits ForStrength = new(2_000_000_000, TimeSpan.FromSeconds(10));

    private static readonly Prepared<Script> Rules = Engine.PrepareScript(Read());

    /// <summary>Every running plan's next workout, the soonest first.</summary>
    public static IReadOnlyList<NextWorkout> NextWorkouts(NextWorkoutFacts facts) => Run<IReadOnlyList<NextWorkout>>("nextWorkouts", facts, ForPlans);

    /// <summary>The next day of each workout in the running plans, the soonest first. One with no day in sight isn't there.</summary>
    public static IReadOnlyList<PlanWorkoutDay> NextDays(NextWorkoutFacts facts) => Run<IReadOnlyList<PlanWorkoutDay>>("nextDays", facts, ForPlans);

    /// <summary>When a plan that isn't saved yet would start.</summary>
    public static NewPlanStart NewPlanStart(NewPlanFacts facts) => Run<NewPlanStart>("newPlanStart", facts, ForPlans);

    /// <summary>How each lift is doing, and the sets a week per muscle.</summary>
    public static Strength Strength(StrengthFacts facts) => Run<Strength>("strength", facts, ForStrength);

    /// <summary>One rule: its facts go in and its answer comes out as the JSON the app would have.</summary>
    private static T Run<T>(string rule, object facts, Limits limits)
    {
        using var engine = new Engine(options => options.LimitMemory(limits.Memory).TimeoutInterval(limits.Time));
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
