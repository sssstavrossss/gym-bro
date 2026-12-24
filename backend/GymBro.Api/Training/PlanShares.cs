using System.Security.Cryptography;
using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Training;

/// <summary>A plan's live share link, as its sheet shows it: the code, when it was made, and how many started a plan from it.</summary>
public sealed record PlanShareView(string Token, DateTimeOffset CreatedAt, int Started);

/// <summary>The caller's plan started from a link, and the day it began.</summary>
public sealed record SharedStart(Guid PlanId, DateOnly On);

/// <summary>
/// A shared plan as the person opening its link sees it (docs/training.md → Sharing a plan): what it is, its days and
/// rules, and its workouts fitted to them. Never the sharer's weights, history, notes, kit, joints or name.
/// <paramref name="Library"/> is the library plan it shares as written, if it does, and <paramref name="Weeks"/> how
/// many weeks that plan follows. <paramref name="Mine"/> is the caller's own plan when the link is theirs, and
/// <paramref name="Started"/> the plan they already started from it, and <paramref name="Saved"/> the imported plan
/// they saved it as (Save for later).
/// </summary>
public sealed record SharedPlanView(
    string Token,
    string Kind,
    string? Name,
    string Split,
    string Goal,
    string Log,
    IReadOnlyList<int> Weekdays,
    int Minutes,
    int BlockWeeks,
    bool LighterWeek,
    IReadOnlyList<string> Priorities,
    string? Library,
    int? Weeks,
    LibraryFit Fit,
    Guid? Mine = null,
    SharedStart? Started = null,
    Guid? Saved = null);

/// <summary>
/// Share links (docs/training.md → Sharing a plan). A link opens the plan as it is now, read only, fitted to whoever
/// opens it the way a library plan is (<see cref="PlanLibrary.Fit(WrittenPlan, IReadOnlyList{PlanWorkout}, TrainingSettings, ExerciseLibrary, LifeSettings)"/>);
/// Use this plan makes it theirs, and it never changes when the sharer's does. A library plan never changed by hand
/// shares as written, so it's fitted from the original and keeps its weeks.
/// </summary>
public static class PlanShares
{
    /// <summary>A link's code: this many letters and digits, picked at random.</summary>
    public const int TokenLength = 12;

    public const string NotYours = "This is your own plan: it's already yours.";
    public const string NotUndoable = "This link can't be opened again: make a new one.";

    // Letters and digits without the look-alikes (0 O, 1 I l), in case a code is read out or typed.
    private const string Alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

    /// <summary>Changes to its workouts that make a library plan the sharer's own, so it no longer shares as written.</summary>
    private static readonly string[] Edits = [PlanVersionReasons.Workout, PlanVersionReasons.Swaps, PlanVersionReasons.Try];

    public static string NewToken() => RandomNumberGenerator.GetString(Alphabet, TokenLength);

    /// <summary>Whether <paramref name="token"/> could be a link's code (anything else isn't looked up).</summary>
    public static bool IsToken(string? token) => token is { Length: TokenLength } && token.All(Alphabet.Contains);

    /// <summary>
    /// What a link shares of <paramref name="plan"/>: the plan as written and its workouts. A library plan never changed
    /// by hand is the library's, on the sharer's days; any other is its own workouts as shared (<see cref="Workouts"/>).
    /// </summary>
    public static (WrittenPlan Plan, IReadOnlyList<PlanWorkout> Workouts) Content(TrainingPlan plan, bool edited, ExerciseLibrary library)
    {
        if (!edited && plan.LibraryId is { } id && PlanLibrary.Find(id) is { } written)
        {
            written = written with { Days = plan.Weekdays.Length, Sample = plan.Weekdays };
            return (written, PlanLibrary.Written(written, library));
        }

        return (
            new WrittenPlan("", plan.Kind, plan.Name ?? "", plan.Goal, "", plan.Weekdays.Length, plan.Weekdays, plan.Minutes, "", "", [], plan.Priorities, plan.Log),
            Workouts(PlanWorkouts.Parse(plan.Workouts)));
    }

    /// <summary>
    /// The workouts as a link shares them: an ordinary week's sets as made, before the priorities grow them (the plan
    /// started from it grows again from the same priorities), the rest as made, and no warm-up or cool-down (the
    /// opener's own switches make those). Nothing of the sharer's use goes: no swaps between blocks kept apart.
    /// </summary>
    public static IReadOnlyList<PlanWorkout> Workouts(IReadOnlyList<PlanWorkout> workouts) =>
        [.. workouts.Select(workout => new PlanWorkout(Guid.Empty, workout.Name, workout.Minutes, Exercises(workout.Exercises), Log: workout.Log, SessionMinutes: workout.SessionMinutes, Weeks: workout.Weeks))];

    private static List<PlanExercise> Exercises(IReadOnlyList<PlanExercise> exercises)
    {
        var kept = new List<PlanExercise>(exercises.Count);
        PlanExercise? gone = null;
        foreach (var item in exercises)
        {
            if (item.Added)
            {
                // A priority brought it in: the same priorities bring it in again. A group's first gone, the next leads.
                if (!item.Superset)
                {
                    gone = item;
                }

                continue;
            }

            var shared = item with { RestSeconds = item.RestSeconds + item.RestCut, Lean = 0, Grow = 0, RestCut = 0, Origin = null, SwappedFrom = null };
            if (shared.Superset && (kept.Count == 0 || gone is not null))
            {
                shared = shared with { Superset = false, Format = gone?.Format ?? shared.Format, Minutes = gone?.Minutes ?? shared.Minutes };
            }

            gone = null;
            kept.Add(shared);
        }

        return kept;
    }

    /// <summary>Whether the sharer changed a library plan's workouts by hand, which makes it theirs to share.</summary>
    public static Task<bool> EditedAsync(AppDbContext db, TrainingPlan plan, CancellationToken cancellationToken) =>
        db.TrainingPlanVersions.AnyAsync(row => row.PlanId == plan.Id && Edits.Contains(row.Reason), cancellationToken);

    /// <summary>How many plans were started from the link (anyone's, a number only).</summary>
    public static Task<int> StartedAsync(AppDbContext db, Guid shareId, CancellationToken cancellationToken) =>
        db.TrainingPlans.CountAsync(row => row.ShareId == shareId, cancellationToken);

    /// <summary>The plan's live link, or null.</summary>
    public static async Task<PlanShareView?> LiveAsync(AppDbContext db, Guid planId, CancellationToken cancellationToken) =>
        (await LiveAsync(db, [planId], cancellationToken)).GetValueOrDefault(planId);

    /// <summary>The live links of <paramref name="planIds"/>, by plan.</summary>
    public static async Task<Dictionary<Guid, PlanShareView>> LiveAsync(AppDbContext db, IReadOnlyCollection<Guid> planIds, CancellationToken cancellationToken)
    {
        if (planIds.Count == 0)
        {
            return [];
        }

        var ids = planIds.ToList();
        var live = await db.PlanShares.AsNoTracking()
            .Where(row => ids.Contains(row.PlanId) && row.StoppedAt == null)
            .Select(row => new { row.PlanId, row.Token, row.CreatedAt, Started = db.TrainingPlans.Count(plan => plan.ShareId == row.Id) })
            .ToListAsync(cancellationToken);
        return live.ToDictionary(row => row.PlanId, row => new PlanShareView(row.Token, row.CreatedAt, row.Started));
    }
}
