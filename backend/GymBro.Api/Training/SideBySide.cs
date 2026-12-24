using System.Text.RegularExpressions;
using GymBro.Api.Data;

namespace GymBro.Api.Training;

/// <summary>What a workout is next to other plans (docs/training.md → Plans side by side).</summary>
public static class WorkoutLoads
{
    /// <summary>Heavy legs: enough working sets of squats, hinges and lunges to leave the legs tired for a day or two.</summary>
    public const string Legs = "legs";

    /// <summary>A key run: long, fast or hard, the run a plan is built around.</summary>
    public const string Key = "key";

    /// <summary>An easy run, ride or swim.</summary>
    public const string Easy = "easy";

    /// <summary>Not heavy on the legs, and not a run: upper days, mobility.</summary>
    public const string None = "none";

    public static readonly IReadOnlySet<string> All = new HashSet<string>([Legs, Key, Easy, None], StringComparer.Ordinal);
}

/// <summary>
/// How a workout reads next to other plans: <see cref="Load"/> is what counts (set by hand, else read), and
/// <see cref="Read"/> what the rules read from it, with the facts behind it for the app to word: the working
/// <see cref="Sets"/> of squats, hinges and lunges, the <see cref="Word"/> in its name, a distance of
/// <see cref="Metres"/> done <see cref="Repeats"/> times, or being the plan's <see cref="Longest"/>. <see cref="Legs"/> is
/// which of its exercises are the squats, hinges and lunges, for Fix's lighter legs; null with none.
/// </summary>
public sealed record WorkoutLoad(
    string Load,
    string Read,
    int Sets = 0,
    string? Word = null,
    int? Repeats = null,
    int? Metres = null,
    bool Longest = false,
    IReadOnlyList<string>? Legs = null);

/// <summary>The changes Fix makes to one week of a plan (docs/training.md → Plans side by side).</summary>
public static class WeekChangeKinds
{
    /// <summary>A workout goes from one of the plan's days to a free day.</summary>
    public const string Move = "move";

    /// <summary>Two of the plan's workouts swap days; the order carries on after.</summary>
    public const string Swap = "swap";

    /// <summary>Lighter legs: a third fewer sets of squats, hinges and lunges and 2 more reps in reserve, weights kept.</summary>
    public const string Lighter = "lighter";

    /// <summary>Keep both: the clash stays, and its line goes for the week.</summary>
    public const string Keep = "keep";

    public static readonly IReadOnlySet<string> All = new HashSet<string>([Move, Swap, Lighter, Keep], StringComparer.Ordinal);
}

/// <summary>Fix on a clash, for one week: which plan, what change, and the places and days it's about.</summary>
public sealed record PlanWeekChangeRequest(
    Guid? PlanId,
    string? Kind,
    int? Position,
    int? Other = null,
    Guid? OtherPlanId = null,
    DateOnly? From = null,
    DateOnly? To = null);

/// <summary>A change to this week of a plan, as the app gets it.</summary>
public sealed record PlanWeekChangeView(
    Guid Id,
    Guid PlanId,
    DateOnly Week,
    string Kind,
    int Position,
    int? Other,
    Guid? OtherPlanId,
    DateOnly? From,
    DateOnly? To)
{
    public static PlanWeekChangeView Of(PlanWeekChange row) =>
        new(row.Id, row.PlanId, row.Week, row.Kind, row.Position, row.Other, row.OtherPlanId, row.FromDate, row.ToDate);
}

/// <summary>
/// Plans side by side (docs/training.md → Plans side by side): each workout read as heavy legs, a key run, easy or
/// neither, the main plan, and the changes Fix makes to a week. The clash rules and Fix's options are the app's
/// (<c>lib/sideBySide.ts</c>), from the days it already places; the server reads the workouts, which needs the
/// exercise library, and keeps the changes. Every number is in <c>shared/training-numbers.json</c> → <c>sideBySide</c>.
/// </summary>
public static partial class SideBySide
{
    /// <summary>How far ahead of the next workout a change can reach: two weeks of daily training.</summary>
    public const int Ahead = 14;

    public const string UnknownLoad = "That isn't a way a workout can be next to other plans.";
    public const string UnknownChange = "That isn't a change Fix makes.";
    public const string PlaceDone = "That workout is done or skipped already.";
    public const string PlaceFar = "That workout isn't this week.";
    public const string BadMove = "Move a workout from one day this week to another, from today on.";
    public const string DayTaken = "The plan trains that day already.";
    public const string BadSwap = "Swap two of the plan's workouts this week.";
    public const string BadKeep = "Keep both needs the other plan's workout.";
    public const string TooMany = "That's a lot of changes for one week. Undo some first.";

    /// <summary>What each of a plan's workouts is next to other plans, by workout id.</summary>
    public static IReadOnlyDictionary<Guid, WorkoutLoad> Loads(string kind, IReadOnlyList<PlanWorkout> workouts, ExerciseLibrary library, SideBySideSettings settings)
    {
        var cardio = workouts.Where(item => Cardio(kind, item, library)).ToList();
        var longest = Longest(cardio, settings);
        return workouts.ToDictionary(item => item.Id, item =>
        {
            var read = Read(kind, item, cardio.Contains(item), longest.Contains(item.Id), library, settings);
            return item.Load is { } hand && WorkoutLoads.All.Contains(hand) ? read with { Load = hand } : read;
        });
    }

    /// <summary>
    /// What the rules read from a workout. Mobility is neither. Heavy legs first: <see cref="SideBySideSettings.LegsSets"/>
    /// or more working sets of squats, hinges and lunges. Then a cardio workout is a key run by a word in its name, easy
    /// by one, a key run when it repeats a distance or is the plan's longest, else easy. The rest is neither.
    /// </summary>
    public static WorkoutLoad Read(string kind, PlanWorkout workout, bool cardio, bool longest, ExerciseLibrary library, SideBySideSettings settings)
    {
        if (kind == PlanKinds.Mobility)
        {
            return new(WorkoutLoads.None, WorkoutLoads.None);
        }

        var legsWork = workout.Exercises.Where(item => LegsWork(item.ExerciseId, library, settings)).ToList();
        var sets = legsWork.Sum(item => item.Base);
        IReadOnlyList<string>? legs = legsWork.Count > 0 ? [.. legsWork.Select(item => item.ExerciseId).Distinct()] : null;
        if (sets >= settings.LegsSets)
        {
            return new(WorkoutLoads.Legs, WorkoutLoads.Legs, sets, Legs: legs);
        }

        if (!cardio)
        {
            return new(WorkoutLoads.None, WorkoutLoads.None, sets, Legs: legs);
        }

        var words = Words(workout.Name);
        if (settings.KeyWords.FirstOrDefault(words.Contains) is { } key)
        {
            return new(WorkoutLoads.Key, WorkoutLoads.Key, sets, key, Legs: legs);
        }

        if (settings.EasyWords.FirstOrDefault(words.Contains) is { } easy)
        {
            return new(WorkoutLoads.Easy, WorkoutLoads.Easy, sets, easy, Legs: legs);
        }

        // Intervals: a run (or row, or ride) over a distance, done again and again.
        var repeats = workout.Exercises
            .Where(item => item.Metres is > 0 && item.Sets >= settings.RepeatsFrom && library.Find(item.ExerciseId)?.Category == "cardio")
            .OrderByDescending(item => item.Sets)
            .FirstOrDefault();
        if (repeats is not null)
        {
            return new(WorkoutLoads.Key, WorkoutLoads.Key, sets, Repeats: repeats.Sets, Metres: repeats.Metres, Legs: legs);
        }

        return longest
            ? new(WorkoutLoads.Key, WorkoutLoads.Key, sets, Longest: true, Legs: legs)
            : new(WorkoutLoads.Easy, WorkoutLoads.Easy, sets, Legs: legs);
    }

    /// <summary>A cardio workout: any in a Cardio plan, or one in a Hybrid plan with a cardio exercise (a run, the SkiErg).</summary>
    public static bool Cardio(string kind, PlanWorkout workout, ExerciseLibrary library) =>
        kind == PlanKinds.Cardio
        || (kind == PlanKinds.Hybrid && workout.Exercises.Any(item => library.Find(item.ExerciseId)?.Category == "cardio"));

    /// <summary>
    /// The plan's longest cardio workouts, by their usual time: only with two or more, and only when the longest is
    /// <see cref="SideBySideSettings.LongestShare"/> of the shortest or more, so a plan of equal runs has no long one.
    /// </summary>
    public static IReadOnlySet<Guid> Longest(IReadOnlyList<PlanWorkout> cardio, SideBySideSettings settings)
    {
        if (cardio.Count < 2)
        {
            return new HashSet<Guid>();
        }

        static int MinutesOf(PlanWorkout item) => item.SessionMinutes ?? item.Minutes;
        var most = cardio.Max(MinutesOf);
        var least = cardio.Min(MinutesOf);
        return least > 0 && most >= least * settings.LongestShare
            ? cardio.Where(item => MinutesOf(item) == most).Select(item => item.Id).ToHashSet()
            : new HashSet<Guid>();
    }

    /// <summary>
    /// A squat, hinge or lunge: an exercise the plans fill one of <see cref="SideBySideSettings.LegsSlots"/> with, or a
    /// compound one with a main muscle in <see cref="SideBySideSettings.LegsMuscles"/> (a leg press, a sled push, wall
    /// balls); never a run or a stretch.
    /// </summary>
    public static bool LegsWork(string exerciseId, ExerciseLibrary library, SideBySideSettings settings)
    {
        var exercise = library.Find(exerciseId);
        if (exercise is null || settings.NotLegs.Contains(exercise.Category))
        {
            return false;
        }

        return CoreExercises.All.Any(item => item.Id == exerciseId && settings.LegsSlots.Contains(item.Slot.ToString(), StringComparer.OrdinalIgnoreCase))
            || (exercise.Mechanic == "compound" && exercise.PrimaryMuscles.Any(settings.LegsMuscles.Contains));
    }

    /// <summary>The words of a name, in lower case: "Long run" is long and run, "Run/walk" run and walk.</summary>
    public static IReadOnlySet<string> Words(string name) =>
        NonLetters().Split(name.ToLowerInvariant()).Where(word => word.Length > 0).ToHashSet(StringComparer.Ordinal);

    [GeneratedRegex(@"[^\p{L}]+")]
    private static partial Regex NonLetters();

    /// <summary>The main plan: the one made main by hand, else the one started first.</summary>
    public static TrainingPlan? MainOf(IEnumerable<TrainingPlan> active) => InOrder(active).FirstOrDefault();

    /// <summary>
    /// The running plans in the order they give way: the main plan first, then the others as they started. A plan
    /// gives way to the ones before it.
    /// </summary>
    public static IReadOnlyList<TrainingPlan> InOrder(IEnumerable<TrainingPlan> active) =>
        [.. active.OrderByDescending(plan => plan.Main).ThenBy(plan => plan.StartDate).ThenBy(plan => plan.CreatedAt)];

    /// <summary>
    /// A new plan that replaces the main one is main in its place, so a new Gym plan doesn't hand "main" to a running
    /// plan started after the old one. <paramref name="before"/> is every plan that was running.
    /// </summary>
    public static bool TakesMain(IEnumerable<TrainingPlan> before, IEnumerable<TrainingPlan> ended) =>
        MainOf(before) is { } main && ended.Any(plan => plan.Id == main.Id);

    /// <summary>
    /// A change Fix asks for, checked: a known kind, about a workout from the next one on and at most
    /// <see cref="Ahead"/> places ahead. A move goes from one day this week to another the plan doesn't train on, both
    /// from today on; a swap is with a place of the same week and the same round of the workouts; Keep both names the other plan's
    /// workout, done already or coming, within <see cref="Ahead"/> places of its next. <paramref name="next"/> is the plan's next place, <paramref name="otherNext"/> the other plan's.
    /// </summary>
    public static (PlanWeekChange? Change, string? Error) Check(
        PlanWeekChangeRequest body,
        TrainingPlan plan,
        int next,
        TrainingPlan? other,
        int? otherNext,
        DateOnly today,
        DateOnly week)
    {
        var kind = body.Kind?.Trim();
        if (kind is null || !WeekChangeKinds.All.Contains(kind))
        {
            return (null, UnknownChange);
        }

        if (body.Position is not { } position || position < next)
        {
            return (null, PlaceDone);
        }

        if (position >= next + Ahead)
        {
            return (null, PlaceFar);
        }

        var change = new PlanWeekChange { PlanId = plan.Id, UserId = plan.UserId, Week = week, Kind = kind, Position = position };
        var end = week.AddDays(6);
        switch (kind)
        {
            case WeekChangeKinds.Move:
                if (body.From is not { } from || body.To is not { } to || from == to || from < today || to < today || from > end || to > end)
                {
                    return (null, BadMove);
                }

                if (plan.Weekdays.Contains(Weekday(to)))
                {
                    return (null, DayTaken);
                }

                change.FromDate = from;
                change.ToDate = to;
                break;
            case WeekChangeKinds.Swap:
                if (body.Other is not { } swap || swap == position || swap < next || Math.Abs(swap - position) >= Math.Max(1, Math.Min(plan.Weekdays.Distinct().Count(), PlanWorkouts.Parse(plan.Workouts).Count)))
                {
                    return (null, BadSwap);
                }

                change.Other = swap;
                break;
            case WeekChangeKinds.Keep:
                // The other plan's workout may be done already (heavy legs yesterday, the key run today).
                if (other is null || other.Id == plan.Id || body.Other is not { } kept || kept < (otherNext ?? 0) - Ahead || kept >= (otherNext ?? 0) + Ahead)
                {
                    return (null, BadKeep);
                }

                change.Other = kept;
                change.OtherPlanId = other.Id;
                break;
        }

        return (change, null);
    }

    /// <summary>0 = Monday, as plan weekdays are.</summary>
    public static int Weekday(DateOnly day) => ((int)day.DayOfWeek + 6) % 7;

    /// <summary>
    /// The changes a new one replaces: the same move again (the same place, or another workout off the same day), a swap
    /// touching either place, or the same lighter or keep.
    /// </summary>
    public static bool Replaces(PlanWeekChange change, PlanWeekChange row) =>
        row.PlanId == change.PlanId && row.Week == change.Week && row.Kind == change.Kind && change.Kind switch
        {
            WeekChangeKinds.Move => row.Position == change.Position || row.FromDate == change.FromDate,
            WeekChangeKinds.Swap => row.Position == change.Position || row.Other == change.Position || row.Position == change.Other || row.Other == change.Other,
            WeekChangeKinds.Keep => row.Position == change.Position && row.OtherPlanId == change.OtherPlanId && row.Other == change.Other,
            _ => row.Position == change.Position,
        };
}
