using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using GymBro.Api.Data;
using GymBro.Api.Endpoints;
using GymBro.Api.Training;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol;

namespace GymBro.Api.Ai;

/// <summary>
/// Swaps prepared for the plan that runs now. <paramref name="State"/> is one of <see cref="AiDraftStates"/>, and
/// <paramref name="Workouts"/> has only those that change, in the plan's order.
/// </summary>
public sealed record AiChangeAnswer(
    Guid Change,
    string State,
    string Plan,
    IReadOnlyList<AiChangedWorkout> Workouts,
    string OnceSaved,
    IReadOnlyList<string>? WorthKnowing,
    string ToUseIt,
    string? OpenAt) : AiAnswer;

/// <summary>A workout with what's swapped in it, and the next day it comes up.</summary>
public sealed record AiChangedWorkout(string Name, DateOnly? FirstOn, IReadOnlyList<AiPlanExercise> Swapped);

/// <summary>
/// Swapping exercises in the plan that runs now, by talking (README → Connected AIs): prepare, save, and take back.
/// A change is kept as what was said, with a mark of the plan it was made for, and is only saved while the plan is
/// still that one. Every step can be asked for twice: the second time changes nothing.
/// </summary>
public static class AiPlanSwaps
{
    private const string SaveOnCard = "Nothing is saved yet. The person saves it with Save change on the card. You can't save it, so don't say you did. If they see no card, they swap it in Gym Bro: in Train, open the workout from the plan and tap Swap on the exercise.";

    private const string SaveWhenAsked = "Nothing is saved yet, so say so. Ask whether to save it, and call save_swap with this `change` only after they say yes.";

    private const string SaveInApp = "Nothing is saved yet, so say so. Tell them what changes, then call ask_to_save_swap with this `change`: their app asks them whether to save it, so don't ask that yourself. It's saved only once they agree there.";

    /// <summary>The swaps worked out on a plan's workouts.</summary>
    private sealed record Made(Guid PlanId, IReadOnlyList<PlanWorkout> Before, AiSwaps.Swapping Swaps)
    {
        public string Mark => MarkOf(PlanId, Before, Swaps.Workouts);

        /// <summary>The workouts that change, in the plan's order.</summary>
        public IReadOnlyList<Changed> Workouts { get; } =
        [
            .. from workout in Swaps.Workouts
               let before = Rows(Before.First(item => item.Id == workout.Id))
               let swapped = (List<Swapped>)
               [
                   .. from row in Rows(workout)
                      let was = Swaps.InsteadOf.GetValueOrDefault((workout.Id, row.Key))
                      where was is not null
                      select new Swapped(before.GetValueOrDefault(was), row.Value with { Shown = row.Value.Shown with { InsteadOf = AiWorkouts.ExerciseName(was) } }),
               ]
               where swapped.Count > 0
               select new Changed(workout, swapped),
        ];
    }

    private sealed record Changed(PlanWorkout Workout, IReadOnlyList<Swapped> Swapped);

    /// <summary>An exercise as the plan has it in an ordinary week, and the sets it gains over a block, which aren't shown.</summary>
    private sealed record Row(AiPlanExercise Shown, int Grow);

    /// <summary>
    /// An exercise swapped in, and the one it stands in for. <paramref name="Was"/> is null for one that only came in
    /// with an earlier swap of the same change.
    /// </summary>
    private sealed record Swapped(Row? Was, Row Is)
    {
        public bool SameSets => Was?.Shown.Sets == Is.Shown.Sets && Was.Grow == Is.Grow;

        public bool SameTarget => Was is not null && TargetOf(Was.Shown) == TargetOf(Is.Shown);

        public bool SameRest => Was is not null && Was.Shown.RestSeconds == Is.Shown.RestSeconds;

        /// <summary>What its target is in, or null for one that goes as far as it goes.</summary>
        public string? TargetWord => Is.Shown switch
        {
            { Reps: not null } => "reps",
            { Metres: not null } => "distance",
            { Seconds: not null } or { Minutes: not null } => "time",
            _ => null,
        };

        private static (string?, int?, int?, int?) TargetOf(AiPlanExercise exercise) => (exercise.Reps, exercise.Seconds, exercise.Metres, exercise.Minutes);
    }

    /// <summary>A change that can be saved or taken back, with its plan.</summary>
    private sealed record Kept(AiPlanSwap Row, TrainingPlan Plan, Made Made);

    public static async Task<AiChangeAnswer> PrepareAsync(
        AppDbContext db, AiPerson person, AiCaller caller, IReadOnlyList<AiSwapAsk> asks, IReadOnlyList<string> goEasyOn, TimeProvider clock, string? openAt, CancellationToken cancellationToken)
    {
        AiSwaps.Check(asks);
        if (asks.Count == 0)
        {
            throw new McpException("Say what to swap for what in `swaps`. When they don't know what they want instead, get_swaps has what fits.");
        }

        var said = AiPlanDrafts.Easy("goEasyOn", goEasyOn);
        IReadOnlyList<AiSwaps.InPlan> plans;
        IReadOnlyDictionary<Guid, DateOnly> days;
        // Never committed: preparing changes no plan, and what Train would put back first is put back when it's saved.
        await using (await PlanHold.BeginAsync(db, person.UserId, cancellationToken))
        {
            days = await DaysAsync(db, person, clock, cancellationToken);
            plans = await AiSwaps.RunningAsync(db, person, cancellationToken);
        }

        db.ChangeTracker.Clear();
        var plan = PlanFor(asks, plans);
        var made = new Made(plan.Id!.Value, plan.Workouts, AiSwaps.Apply(plan.Workouts, asks, plan.Answers));
        if (made.Workouts.Count == 0)
        {
            var why = made.Swaps.Says is { Count: > 0 } says ? string.Join(" ", says) : "Those swaps cancel each other out, so the plan stays as it is.";
            throw new McpException($"{why} {plan.Name} has {AiPlanDrafts.And([.. plan.Workouts.SelectMany(workout => workout.Exercises).Select(item => AiWorkouts.ExerciseName(item.ExerciseId)).Distinct()])}.");
        }

        var withNotes = caller.MaySee(AiRights.Notes);
        return person.Sign(new AiChangeAnswer(
            await KeepAsync(db, caller, made, asks, cancellationToken),
            AiDraftStates.Draft,
            plan.Name,
            [.. made.Workouts.Select(item => new AiChangedWorkout(item.Workout.Name, On(days, item.Workout), [.. item.Swapped.Select(swap => swap.Is.Shown)]))],
            OnceSaved(made),
            WorthKnowing(made, plan, plans, [.. (withNotes ? plan.Answers.GoEasy : []).Union(said)]) is { Count: > 0 } lines ? lines : null,
            caller.ByYes(SaveWhenAsked, SaveOnCard, SaveInApp),
            openAt)
        {
            LeftOut = withNotes ? null : [AiPlanDrafts.EasyLeftOut],
        });
    }

    public static async Task<AiDraftNow> LookAsync(
        AppDbContext db, AiPerson person, AiCaller caller, string change, TimeProvider clock, CancellationToken cancellationToken)
    {
        caller.ChangedNothing();
        await using var hold = await PlanHold.BeginAsync(db, person.UserId, cancellationToken);
        return person.Sign((await FindAsync(db, person, caller, change, clock, cancellationToken)).Now);
    }

    /// <summary>How a change stands, and what the person agrees to before it goes in their plan, or out of it again. That's null when it can't be done now.</summary>
    public static async Task<(AiDraftNow Now, string? Question)> QuestionAsync(
        AppDbContext db, AiPerson person, AiCaller caller, string change, bool undo, TimeProvider clock, CancellationToken cancellationToken)
    {
        caller.ChangedNothing();
        await using var hold = await PlanHold.BeginAsync(db, person.UserId, cancellationToken);
        var (now, kept) = await FindAsync(db, person, caller, change, clock, cancellationToken);
        return (person.Sign(now), kept is null || (undo ? !now.CanUndo : now.State != AiDraftStates.Draft) ? null : undo ? UndoQuestion(kept) : SaveQuestion(kept));
    }

    public static async Task<AiDraftNow> SaveAsync(
        AppDbContext db, AiPerson person, AiCaller caller, string change, TimeProvider clock, CancellationToken cancellationToken)
    {
        await using var hold = await PlanHold.BeginAsync(db, person.UserId, cancellationToken);
        var (now, kept) = await FindAsync(db, person, caller, change, clock, cancellationToken);
        if (kept is null || now.State != AiDraftStates.Draft)
        {
            caller.ChangedNothing();
            return person.Sign(now);
        }

        var at = clock.GetUtcNow();
        kept.Row.Before = PlanWorkouts.Serialize(kept.Made.Before);
        kept.Row.SavedAt = at;
        await WriteAsync(db, person, kept, kept.Made.Swaps.Workouts, PlanVersionReasons.Workout, at, cancellationToken);
        (now, _) = await FindAsync(db, person, caller, change, clock, cancellationToken);
        await hold.CommitAsync(cancellationToken);
        return person.Sign(now);
    }

    public static async Task<AiDraftNow> UndoAsync(
        AppDbContext db, AiPerson person, AiCaller caller, string change, TimeProvider clock, CancellationToken cancellationToken)
    {
        await using var hold = await PlanHold.BeginAsync(db, person.UserId, cancellationToken);
        var (now, kept) = await FindAsync(db, person, caller, change, clock, cancellationToken);
        if (kept is null || !now.CanUndo)
        {
            caller.ChangedNothing();
            return person.Sign(now);
        }

        kept.Row.Before = null;
        kept.Row.SavedAt = null;
        await WriteAsync(db, person, kept, kept.Made.Before, PlanVersionReasons.Undo, clock.GetUtcNow(), cancellationToken);
        (now, _) = await FindAsync(db, person, caller, change, clock, cancellationToken);
        await hold.CommitAsync(cancellationToken);
        return person.Sign(AiPlanSaves.TakenBack(now));
    }

    private static async Task WriteAsync(
        AppDbContext db, AiPerson person, Kept kept, IReadOnlyList<PlanWorkout> workouts, string reason, DateTimeOffset at, CancellationToken cancellationToken)
    {
        var plan = kept.Plan;
        plan.Workouts = PlanWorkouts.Serialize(workouts);
        plan.UpdatedAt = at;
        // The plan's history names the workout when only one changed.
        Guid? only = kept.Made.Workouts is [var one] ? one.Workout.Id : null;
        await PlanRecord.SnapshotAsync(db, plan, reason, person.Today, await PlanRecord.NextPositionAsync(db, plan, cancellationToken), at, cancellationToken, only);
        await db.SaveChangesAsync(cancellationToken);
    }

    /// <summary>The plan the swaps are for: the first that has every exercise any of them names.</summary>
    private static AiSwaps.InPlan PlanFor(IReadOnlyList<AiSwapAsk> asks, IReadOnlyList<AiSwaps.InPlan> plans)
    {
        if (plans.Count == 0)
        {
            throw new McpException(AiSwaps.NoPlan);
        }

        // What an earlier swap brings in is in that one's plan. One that no plan has isn't there at all, which is said later.
        var found = asks.Where((ask, at) => !asks.Take(at).Any(earlier => Same(earlier.To, ask.From)) && plans.Any(plan => AiSwaps.HasIt(plan, ask))).ToList();
        if (found.Count == 0)
        {
            return plans.FirstOrDefault(plan => asks.Any(ask => ask.Workout is not null && AiSwaps.Called(ask.Workout, plan.Workouts).Count > 0)) ?? plans[0];
        }

        return plans.FirstOrDefault(plan => found.All(ask => AiSwaps.HasIt(plan, ask)))
            ?? throw new McpException($"These swaps are in more than one plan: {AiPlanDrafts.And([.. plans.Where(plan => found.Any(ask => AiSwaps.HasIt(plan, ask))).Select(plan => plan.Name)])}. Prepare the swaps of one plan, and those of the next once these are saved.");

        static bool Same(string one, string other) => string.Equals(one.Trim(), other.Trim(), StringComparison.OrdinalIgnoreCase);
    }

    private static async Task<Guid> KeepAsync(AppDbContext db, AiCaller caller, Made made, IReadOnlyList<AiSwapAsk> asks, CancellationToken cancellationToken)
    {
        var row = new AiPlanSwap
        {
            Id = Guid.NewGuid(),
            ConnectionId = caller.ConnectionId,
            UserId = caller.UserId,
            PlanId = made.PlanId,
            Asks = JsonSerializer.Serialize(asks, AiServer.Json),
            Mark = made.Mark,
        };
        db.AiPlanSwaps.Add(row);
        await db.SaveChangesAsync(cancellationToken);
        await Of(db, caller).Where(item => item.SavedAt == null)
            .OrderByDescending(item => item.Number)
            .Skip(AiLimits.DraftsKept)
            .ExecuteDeleteAsync(cancellationToken);
        return row.Id;
    }

    /// <summary>A connection's own changes. One AI can't see or save what another prepared.</summary>
    private static IQueryable<AiPlanSwap> Of(AppDbContext db, AiCaller caller) =>
        db.AiPlanSwaps.Where(row => row.UserId == caller.UserId && row.ConnectionId == caller.ConnectionId);

    /// <summary>How a change stands, and what to save or take back while that can be done. It runs in a hold on the plans.</summary>
    private static async Task<(AiDraftNow Now, Kept? Kept)> FindAsync(
        AppDbContext db, AiPerson person, AiCaller caller, string change, TimeProvider clock, CancellationToken cancellationToken)
    {
        var row = Guid.TryParse(change, out var id) ? await Of(db, caller).FirstOrDefaultAsync(item => item.Id == id, cancellationToken) : null;
        var number = row?.Number ?? 0;
        var newer = await Of(db, caller).AnyAsync(item => item.Number > number, cancellationToken);
        if (row is null)
        {
            // It may have been saved, by a connection the person has replaced since.
            return (new AiDraftNow(newer ? AiDraftStates.Older : AiDraftStates.Changed, ["This change isn't kept any more. If you saved it, look for it in Gym Bro."]), null);
        }

        if (newer && row.SavedAt is null)
        {
            return (new AiDraftNow(AiDraftStates.Older, ["There's a newer change, so this one can't be saved."]), null);
        }

        var days = await DaysAsync(db, person, clock, cancellationToken);
        var plan = await db.TrainingPlans.FirstAsync(item => item.Id == row.PlanId && item.UserId == person.UserId, cancellationToken);
        var made = Again(row, plan);
        if (row.SavedAt is not null)
        {
            return await SavedAsync(db, row, plan, made, days, cancellationToken);
        }

        return plan.Status == PlanStatuses.Active && made is not null
            ? (new AiDraftNow(AiDraftStates.Draft, [OnceSaved(made)], FirstOn(made, days)), new Kept(row, plan, made))
            : (new AiDraftNow(AiDraftStates.Changed, ["Your plan changed in Gym Bro after this, so it can't be saved."]), null);
    }

    private static async Task<(AiDraftNow Now, Kept? Kept)> SavedAsync(
        AppDbContext db, AiPlanSwap row, TrainingPlan plan, Made? made, IReadOnlyDictionary<Guid, DateOnly> days, CancellationToken cancellationToken)
    {
        if (plan.Status != PlanStatuses.Active)
        {
            return (new AiDraftNow(AiDraftStates.Saved, ["It was saved, and that plan has ended since."]), null);
        }

        if (MarkOf(plan.Id, PlanWorkouts.Parse(row.Before!), PlanWorkouts.Parse(plan.Workouts)) != row.Mark)
        {
            return (new AiDraftNow(AiDraftStates.Saved, ["It was saved, and your plan changed again after it."]), null);
        }

        if (made is null)
        {
            return (new AiDraftNow(AiDraftStates.Saved, ["It's in your plan."]), null);
        }

        var workouts = made.Workouts.Select(item => item.Workout).ToList();
        var ids = workouts.Select(item => (Guid?)item.Id).ToList();
        // No name in this line: it can be long, and a card only keeps room for the one it has when it can be undone.
        if (await db.WorkoutSessions.AnyAsync(
            item => item.UserId == row.UserId && ids.Contains(item.PlanWorkoutId) && item.Status != WorkoutStatuses.Skipped && item.CreatedAt >= row.SavedAt,
            cancellationToken))
        {
            return (new AiDraftNow(AiDraftStates.Saved, [$"It's in your plan. You've done {(ids.Count == 1 ? "that workout" : "one of these workouts")} since, so Undo is gone."]), null);
        }

        // It stood in for a stuck lift, and those weeks ended while it was out: back in the plan, nothing would take it out again.
        var swappedOut = made.Swaps.InsteadOf.Values.ToList();
        if (await db.LiftTries.AnyAsync(
            item => item.UserId == row.UserId && item.PlanId == row.PlanId && item.SwapTo != null && swappedOut.Contains(item.SwapTo)
                && (item.State == TryStates.Back || item.State == TryStates.Replaced) && item.CreatedAt < row.SavedAt && item.UpdatedAt >= row.SavedAt,
            cancellationToken))
        {
            return (new AiDraftNow(AiDraftStates.Saved, ["It's in your plan. What it replaced was only in for a few weeks, so Undo is gone."]), null);
        }

        return (
            new AiDraftNow(
                AiDraftStates.Saved,
                [$"In your plan. You can undo it until you do {(AiSwaps.Names(workouts) is [var one] ? one : "one of these workouts")}."],
                FirstOn(made, days),
                CanUndo: true),
            new Kept(row, plan, made));
    }

    /// <summary>The swaps made again on the plan as it was before them, or null when they'd come out as something else now.</summary>
    private static Made? Again(AiPlanSwap row, TrainingPlan plan)
    {
        var before = PlanWorkouts.Parse(row.Before ?? plan.Workouts);
        try
        {
            var made = new Made(plan.Id, before, AiSwaps.Apply(before, JsonSerializer.Deserialize<AiSwapAsk[]>(row.Asks, AiServer.Json)!, PlanRules.AnswersOf(plan)));
            return made.Mark == row.Mark ? made : null;
        }
        // The plan had the exercise then, and doesn't now.
        catch (McpException)
        {
            return null;
        }
    }

    private static string MarkOf(Guid planId, IReadOnlyList<PlanWorkout> before, IReadOnlyList<PlanWorkout> after) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes($"{planId}\n{PlanWorkouts.Serialize(before)}\n{PlanWorkouts.Serialize(after)}")));

    /// <summary>The next day of each workout. A swap for a stuck lift whose weeks are over is put back first, as when Train opens.</summary>
    private static async Task<IReadOnlyDictionary<Guid, DateOnly>> DaysAsync(AppDbContext db, AiPerson person, TimeProvider clock, CancellationToken cancellationToken)
    {
        var running = await PlanEndpoints.AllAsync(db, person.UserId, clock, cancellationToken);
        return AppRules.NextDays(await AiNextWorkouts.FactsAsync(db, person, running, cancellationToken)).ToDictionary(day => day.WorkoutId, day => day.On);
    }

    private static DateOnly? On(IReadOnlyDictionary<Guid, DateOnly> days, PlanWorkout workout) => days.TryGetValue(workout.Id, out var on) ? on : null;

    private static IReadOnlyList<DateOnly?> FirstOn(Made made, IReadOnlyDictionary<Guid, DateOnly> days) => [.. made.Workouts.Select(item => On(days, item.Workout))];

    private static string SaveQuestion(Kept kept) =>
        $"Change {PlanOf(kept)}? {Each(kept.Made, (now, was) => $"{now} instead of {was}")}. {OnceSaved(kept.Made)}";

    private static string UndoQuestion(Kept kept) =>
        $"Undo the change to {PlanOf(kept)}? {Each(kept.Made, (now, was) => $"{was} comes back instead of {now}")}.";

    private static string PlanOf(Kept kept) => AiPlans.NameOf(kept.Plan.Name, kept.Plan.Kind, kept.Plan.Split);

    /// <summary>Each exercise that comes in with the one that goes, and the workouts it's for.</summary>
    private static string Each(Made made, Func<string, string, string> words) => string.Join("; ",
        from item in made.Workouts
        from swap in item.Swapped
        group item.Workout by (Now: swap.Is.Shown.Name, Was: swap.Is.Shown.InsteadOf!) into swap
        select $"{words(swap.Key.Now, swap.Key.Was)} in {AiPlanDrafts.And(AiSwaps.Names(swap))}");

    /// <summary>What saving it changes and keeps. A swap only changes sets, or rest and not the target, to make room for what should grow.</summary>
    private static string OnceSaved(Made made)
    {
        var swaps = made.Workouts.SelectMany(item => item.Swapped).ToList();
        var own = swaps.Where(swap => !swap.SameTarget).ToLookup(swap => swap.Is.Shown.Name);
        var same = Which(
            swaps.All(swap => swap.SameSets),
            own.Count == 0 ? swaps.Select(swap => swap.TargetWord).OfType<string>().Distinct() : [],
            swaps.All(swap => swap.SameRest));
        var again = Which(swaps.Any(swap => !swap.SameSets), [], swaps.Any(swap => swap.SameTarget && !swap.SameRest));
        List<string> lines = [];
        if (same.Count > 0)
        {
            lines.Add($"Same {AiPlanDrafts.And(same)}.");
        }

        lines.AddRange(
            from exercise in own
            group exercise.Key by (HasTarget: exercise.Any(swap => swap.TargetWord is not null), OwnRest: exercise.Any(swap => !swap.SameRest)) into kind
            orderby kind.Key descending
            select $"{AiPlanDrafts.And([.. kind])} {(kind.Key, kind.Count()) switch
            {
                ((true, true), 1) => "takes a target and rest of its own",
                ((true, true), _) => "take a target and rest of their own",
                ((true, false), 1) => "takes a target of its own",
                ((true, false), _) => "take a target of their own",
                ((false, true), 1) => "has no target, and takes a rest of its own",
                ((false, true), _) => "have no target, and take a rest of their own",
                ((false, false), 1) => "has no target",
                _ => "have no target",
            }}.");
        if (again.Count > 0)
        {
            lines.Add($"The {AiPlanDrafts.And(again)} {(again is ["rest"] ? "is" : "are")} worked out again for what should grow first.");
        }

        return string.Join(" ", [.. lines, "What you've logged stays."]);

        static IReadOnlyList<string> Which(bool sets, IEnumerable<string> targets, bool rest) =>
            [.. sets ? ["sets"] : Array.Empty<string>(), .. targets, .. rest ? ["rest"] : Array.Empty<string>()];
    }

    private static IReadOnlyList<string> WorthKnowing(Made made, AiSwaps.InPlan plan, IReadOnlyList<AiSwaps.InPlan> plans, IReadOnlyCollection<string> easyOn)
    {
        List<string> lines = [.. made.Swaps.Says, .. AiSwaps.Notes(made.Swaps, plan.Answers, easyOn), .. AiPlanDrafts.Lost(made.Before, made.Swaps.Workouts, plan.Answers)];
        if (Besides(made) is { Count: > 0 } besides)
        {
            lines.Add($"For what should grow first, Gym Bro also changes {AiPlanDrafts.And(besides)}.");
        }

        lines.AddRange(
            from was in made.Swaps.InsteadOf.Values.Distinct()
            from other in plans
            where other != plan && other.Workouts.Any(workout => PlanSwaps.Has(workout, was))
            select $"{other.Name} has {AiWorkouts.ExerciseName(was)} too, and this doesn't change it there.");
        return lines;
    }

    /// <summary>What else comes out different: the priorities are worked out again over the whole plan.</summary>
    private static IReadOnlyList<string> Besides(Made made) =>
    [
        .. made.Swaps.Workouts
            .SelectMany(workout =>
            {
                var (was, now) = (Rows(made.Before.First(item => item.Id == workout.Id)), Rows(workout));
                var swapped = made.Swaps.InsteadOf.Where(swap => swap.Key.Workout == workout.Id).SelectMany(swap => new[] { swap.Key.Exercise, swap.Value }).ToHashSet();
                return was.Keys.Union(now.Keys).Where(id => !swapped.Contains(id) && was.GetValueOrDefault(id) != now.GetValueOrDefault(id));
            })
            .Distinct()
            .Select(AiWorkouts.ExerciseName),
    ];

    /// <summary>A workout's exercises by their ids. One it has twice is there as it comes first.</summary>
    private static Dictionary<string, Row> Rows(PlanWorkout workout) =>
        workout.Exercises.Zip(AiPlans.ExercisesOf(workout.Exercises, week: 1, stepWeeks: [], lighter: false))
            .DistinctBy(item => item.First.ExerciseId)
            .ToDictionary(item => item.First.ExerciseId, item => new Row(item.Second, item.First.Grow));
}
