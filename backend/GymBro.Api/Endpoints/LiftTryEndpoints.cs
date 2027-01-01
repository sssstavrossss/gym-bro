using System.Security.Claims;
using GymBro.Api.Data;
using GymBro.Api.Training;
using GymBro.Api.Users;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Endpoints;

/// <summary>
/// An answer about a stuck lift: a thing to try, leave, keep or back. <paramref name="Reading"/> is what the app read
/// (flat or slip) and <paramref name="From"/> the day a try's weeks count from, today when left out.
/// </summary>
public sealed record LiftTryRequest(string? Answer, string? Reading, DateOnly? From);

public sealed record TryReps(int RepMin, int RepMax);

/// <summary>
/// Where a lift's latest answer stands, as GET /plan lists it. <paramref name="PlanId"/> is the plan it's tried in, null
/// for a lift left be, and <paramref name="Sets"/> and <paramref name="Reps"/> what it went to, null when that differs
/// between its workouts.
/// </summary>
public sealed record LiftTryView(
    string ExerciseId,
    Guid? PlanId,
    string Kind,
    string State,
    DateOnly From,
    DateOnly Until,
    decimal? Kg,
    string? SwapTo,
    int? Sets,
    TryReps? Reps,
    DateOnly? QuietUntil);

/// <summary>The weight a try has the workout screen start an exercise at, and which try.</summary>
public sealed record TryStart(decimal Kg, string Kind);

/// <summary>
/// What you try for a stuck lift (docs/training.md → Stuck lifts): the options, Confirm, Undo, keep and go back.
/// Rules in <see cref="LiftTries"/>; every query is scoped by the caller's oid.
/// </summary>
public static class LiftTryEndpoints
{
    public const string BadAnswer = "Answer with sets, reps, swap, easier, lighter, leave, keep or back.";
    public const string BadReading = "The reading is flat or slip.";
    public const string BadFrom = "A try starts from today to 3 weeks ahead.";
    public const string NotOffered = "That isn't one of the things to try for this lift now.";
    public const string NothingToKeep = "There's no try to keep.";
    public const string NothingToEnd = "There's no try to go back from.";

    public static RouteGroupBuilder MapLiftTries(this RouteGroupBuilder api)
    {
        api.MapGet("/plan/tries/{exerciseId}", Get);
        api.MapPut("/plan/tries/{exerciseId}", Put).HoldsPlans();
        api.MapDelete("/plan/tries/{exerciseId}", Delete).HoldsPlans();
        return api;
    }

    /// <summary>What there is to try for the lift, and what each would do. No plan has it: nothing.</summary>
    private static async Task<IResult> Get(string exerciseId, string? reading, ClaimsPrincipal principal, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (ExerciseCatalog.Current.Find(exerciseId) is not { } exercise)
        {
            return ApiResults.Error(ExerciseEndpoints.UnknownExercise, StatusCodes.Status404NotFound);
        }

        if (reading is not (TryReadings.Flat or TryReadings.Slip))
        {
            return ApiResults.Error(BadReading);
        }

        var userId = Caller.Id(principal);
        await ReturnSwapsAsync(db, userId, clock, cancellationToken);
        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        var (plan, options) = await OfferedAsync(db, userId, exercise, reading, today, cancellationToken);
        // The lighter weeks as the options read the plan: a running try's that Confirm would take back isn't in them.
        return Results.Ok(new { exerciseId = exercise.Id, planId = plan?.Id, lighterPlaces = plan?.LighterPlaces ?? [], options });
    }

    /// <summary>The plan that has the lift, and what there is to try in it for <paramref name="reading"/>; no plan has it: nothing.</summary>
    internal static async Task<(TrainingPlan? Plan, IReadOnlyList<TryOption> Options)> OfferedAsync(
        AppDbContext db, string userId, Exercise exercise, string reading, DateOnly today, CancellationToken cancellationToken)
    {
        var active = await db.TrainingPlans.AsNoTracking().Active().Where(row => row.UserId == userId).ToListAsync(cancellationToken);
        // Read as Confirm will find it: the lift's running try taken out of its plan first, in memory only.
        var open = await db.LiftTries.AsNoTracking()
            .FirstOrDefaultAsync(row => row.UserId == userId && row.ExerciseId == exercise.Id && row.State == TryStates.Open, cancellationToken);
        if (open is not null && active.FirstOrDefault(row => row.Id == open.PlanId) is { } tried)
        {
            var changes = TryChanges.Parse(open.Changes);
            if (open.Kind != TryKinds.Lighter)
            {
                tried.Workouts = PlanWorkouts.Serialize(
                    LiftTries.TakeOut(PlanWorkouts.Parse(tried.Workouts), changes, PlanRules.AnswersOf(tried), ExerciseCatalog.Current).Workouts);
            }
            else if (tried.LastLighter == changes.LighterFrom && (await PlanRecord.LastPositionAsync(db, tried, cancellationToken) ?? -1) < changes.LighterFrom)
            {
                tried.LighterPlaces = tried.LighterPlaces[..^1];
            }
        }

        var found = await ReadAsync(db, userId, exercise, active, today, cancellationToken);
        return found is null ? (null, []) : (found.Value.Plan.Plan, Options(reading, exercise, found.Value).Select(item => item.Option).ToList());
    }

    private static async Task<IResult> Put(
        string exerciseId,
        ClaimsPrincipal principal,
        LiftTryRequest body,
        AppDbContext db,
        UserDirectory users,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (ExerciseCatalog.Current.Find(exerciseId) is not { } exercise)
        {
            return ApiResults.Error(ExerciseEndpoints.UnknownExercise, StatusCodes.Status404NotFound);
        }

        if (body.Answer is not { } answer || !TryKinds.IsAnswer(answer))
        {
            return ApiResults.Error(BadAnswer);
        }

        var reading = body.Reading ?? (answer is TryKinds.Easier or TryKinds.Lighter ? TryReadings.Slip : TryReadings.Flat);
        if (reading is not (TryReadings.Flat or TryReadings.Slip))
        {
            return ApiResults.Error(BadReading);
        }

        await users.UpsertAsync(principal, cancellationToken);
        var userId = Caller.Id(principal);
        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        // A day either way: the phone can be in another time zone than the account.
        if (body.From is { } day && (day < today.AddDays(-1) || day > today.AddDays(TrainingNumbers.Current.Plateau.Tries.AheadDays + 1)))
        {
            return ApiResults.Error(BadFrom);
        }

        // A swap that has run its course is back before anything is answered over it.
        await ReturnSwapsAsync(db, userId, clock, cancellationToken);

        var latest = await LatestAsync(db, userId, exercise.Id, cancellationToken);
        var now = clock.GetUtcNow();
        var error = answer switch
        {
            TryKinds.Keep => Keep(latest, today, now),
            TryKinds.Back => await BackAsync(db, latest, today, now, cancellationToken),
            _ => await ConfirmAsync(db, userId, exercise, latest, answer, reading, body.From > today ? body.From.Value : today, today, now, cancellationToken),
        };
        if (error is not null)
        {
            return error;
        }

        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(await PlanEndpoints.AllAsync(db, userId, clock, cancellationToken));
    }

    /// <summary>
    /// Undoes the lift's last answer. Naming it makes a second tap do nothing: by then the last answer is another.
    /// </summary>
    private static async Task<IResult> Delete(
        string exerciseId,
        string? answer,
        ClaimsPrincipal principal,
        AppDbContext db,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (ExerciseCatalog.Current.Find(exerciseId) is not { } exercise)
        {
            return ApiResults.Error(ExerciseEndpoints.UnknownExercise, StatusCodes.Status404NotFound);
        }

        if (!TryKinds.IsAnswer(answer))
        {
            return ApiResults.Error(BadAnswer);
        }

        var userId = Caller.Id(principal);
        var latest = await LatestAsync(db, userId, exercise.Id, cancellationToken);
        var given = latest?.State switch
        {
            TryStates.Open => latest.Kind,
            TryStates.Kept => TryKinds.Keep,
            TryStates.Back => TryKinds.Back,
            _ => null,
        };
        if (given == answer)
        {
            var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
            var now = clock.GetUtcNow();
            var error = answer is TryKinds.Keep or TryKinds.Back
                ? await ReopenAsync(db, latest!, today, now, cancellationToken)
                : await RemoveAsync(db, latest!, today, now, cancellationToken);
            if (error is not null)
            {
                return error;
            }

            await db.SaveChangesAsync(cancellationToken);
        }

        return Results.Ok(await PlanEndpoints.AllAsync(db, userId, clock, cancellationToken));
    }

    /// <summary>A thing to try, or leave: it goes in over the lift's running try, which Undo can bring back.</summary>
    private static async Task<IResult?> ConfirmAsync(
        AppDbContext db,
        string userId,
        Exercise exercise,
        LiftTry? latest,
        string answer,
        string reading,
        DateOnly from,
        DateOnly today,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        var tries = TrainingNumbers.Current.Plateau.Tries;
        var open = latest is { State: TryStates.Open } ? latest : null;
        var active = await db.TrainingPlans.Active().Where(row => row.UserId == userId).ToListAsync(cancellationToken);
        // Confirmed already, and still running.
        if (open is not null && open.Kind == answer && today < open.Until
            && (answer == TryKinds.Leave || Present(open, TryChanges.Parse(open.Changes), active)))
        {
            return null;
        }

        if (open is not null)
        {
            // Saved before the new answer goes in: a lift has one open at a time.
            Move(open, TryStates.Replaced, now);
            await db.SaveChangesAsync(cancellationToken);
        }

        var reverted = open is null ? null : active.FirstOrDefault(row => row.Id == open.PlanId);
        var before = reverted?.Workouts;
        // A lighter week that has begun can't be taken back: it stays.
        if (reverted is not null && await TakeOutAsync(db, reverted, open!, now, cancellationToken) is { } taken)
        {
            open!.Changes = taken.Serialize();
        }

        TryPlanned? planned = null;
        TrainingPlan? target = null;
        if (answer != TryKinds.Leave)
        {
            var found = await ReadAsync(db, userId, exercise, active, today, cancellationToken);
            planned = found is null ? null : Options(reading, exercise, found.Value).FirstOrDefault(item => item.Option.Kind == answer);
            if (planned is null)
            {
                return ApiResults.Error(NotOffered);
            }

            target = found!.Value.Plan.Plan;
            if (planned.Option.Position is { } position)
            {
                var last = await PlanRecord.LastPositionAsync(db, target, cancellationToken);
                await PlanRecord.StartLighterAsync(db, target, position, last, today, now, cancellationToken);
            }
            else if (planned.Changes.Workouts.Count > 0)
            {
                target.Workouts = PlanWorkouts.Serialize(planned.Workouts);
                target.UpdatedAt = now;
                await SnapshotAsync(db, target, PlanVersionReasons.Try, today, now, cancellationToken);
            }
        }

        if (reverted is not null && reverted.Workouts != before && (target != reverted || planned!.Changes.Workouts.Count == 0))
        {
            await SnapshotAsync(db, reverted, PlanVersionReasons.TryBack, today, now, cancellationToken);
        }

        var weeks = answer switch { TryKinds.Leave => tries.QuietWeeks, TryKinds.Lighter => tries.LighterWeeks, _ => tries.Weeks };
        var start = answer == TryKinds.Leave ? today : from;
        db.LiftTries.Add(new LiftTry
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            ExerciseId = exercise.Id,
            PlanId = target?.Id,
            Kind = answer,
            From = start,
            Until = start.AddDays(weeks * 7),
            Kg = planned?.StartKg,
            SwapTo = planned?.Option.SwapTo,
            Changes = (planned?.Changes ?? TryChanges.None).Serialize(),
            // Easier sets and a lighter week change nothing to keep, so their lift just rests a while after.
            QuietUntil = answer is TryKinds.Leave or TryKinds.Easier or TryKinds.Lighter ? start.AddDays(tries.QuietWeeks * 7) : null,
            ReplacedId = open?.Id,
            CreatedAt = now,
            UpdatedAt = now,
        });
        return null;
    }

    /// <summary>Keep the change: the lift isn't brought up again for a while.</summary>
    private static IResult? Keep(LiftTry? latest, DateOnly today, DateTimeOffset now)
    {
        if (latest is { State: TryStates.Kept })
        {
            return null;
        }

        if (latest is not { State: TryStates.Open } || !TryKinds.ChangesExercises(latest.Kind))
        {
            return ApiResults.Error(NothingToKeep);
        }

        Move(latest, TryStates.Kept, now);
        latest.QuietUntil = today.AddDays(TrainingNumbers.Current.Plateau.Tries.QuietWeeks * 7);
        return null;
    }

    /// <summary>Stop trying, or go back once it's over: the change comes out of the plan.</summary>
    private static async Task<IResult?> BackAsync(AppDbContext db, LiftTry? latest, DateOnly today, DateTimeOffset now, CancellationToken cancellationToken)
    {
        if (latest is { State: TryStates.Back })
        {
            return null;
        }

        if (latest is not { State: TryStates.Open } || latest.Kind == TryKinds.Leave)
        {
            return ApiResults.Error(NothingToEnd);
        }

        Move(latest, TryStates.Back, now);
        if (await PlanOfAsync(db, latest, cancellationToken) is not { } plan)
        {
            return null;
        }

        var before = plan.Workouts;
        if (await TakeOutAsync(db, plan, latest, now, cancellationToken) is not { } taken)
        {
            return ApiResults.Error(PlanEndpoints.LighterBegun, StatusCodes.Status409Conflict);
        }

        latest.Changes = taken.Serialize();
        if (plan.Workouts != before)
        {
            await SnapshotAsync(db, plan, PlanVersionReasons.TryBack, today, now, cancellationToken);
        }

        return null;
    }

    /// <summary>Keep or go back undone: the try is open again, and after going back its change goes in again.</summary>
    private static async Task<IResult?> ReopenAsync(AppDbContext db, LiftTry row, DateOnly today, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var wentBack = row.State == TryStates.Back;
        Move(row, TryStates.Open, now);
        row.QuietUntil = row.Kind is TryKinds.Easier or TryKinds.Lighter
            ? row.From.AddDays(TrainingNumbers.Current.Plateau.Tries.QuietWeeks * 7)
            : null;
        if (wentBack && await PlanOfAsync(db, row, cancellationToken) is { } plan)
        {
            var before = plan.Workouts;
            await PutInAsync(db, plan, row, today, now, cancellationToken);
            if (plan.Workouts != before)
            {
                await SnapshotAsync(db, plan, PlanVersionReasons.Try, today, now, cancellationToken);
            }
        }

        return null;
    }

    /// <summary>Confirm or leave undone: its change comes out, the answer goes, and what it replaced is back.</summary>
    private static async Task<IResult?> RemoveAsync(AppDbContext db, LiftTry row, DateOnly today, DateTimeOffset now, CancellationToken cancellationToken)
    {
        // Saved before what it replaced is open again: a lift has one open at a time.
        db.LiftTries.Remove(row);
        await db.SaveChangesAsync(cancellationToken);
        var plan = await PlanOfAsync(db, row, cancellationToken);
        var before = plan?.Workouts;
        if (plan is not null && await TakeOutAsync(db, plan, row, now, cancellationToken) is null)
        {
            return ApiResults.Error(PlanEndpoints.LighterBegun, StatusCodes.Status409Conflict);
        }

        var prior = await db.LiftTries.FirstOrDefaultAsync(item => item.Id == row.ReplacedId && item.UserId == row.UserId, cancellationToken);
        var priorPlan = prior is null ? null : await PlanOfAsync(db, prior, cancellationToken);
        // The same instance as `plan` when both are one plan's, so this is it with the change taken out.
        var priorBefore = priorPlan?.Workouts;
        if (prior is not null)
        {
            Move(prior, TryStates.Open, now);
            if (priorPlan is not null)
            {
                await PutInAsync(db, priorPlan, prior, today, now, cancellationToken);
            }
        }

        var putIn = priorPlan is not null && priorPlan.Workouts != priorBefore;
        if (putIn)
        {
            await SnapshotAsync(db, priorPlan!, PlanVersionReasons.Try, today, now, cancellationToken);
        }

        if (plan is not null && plan.Workouts != before && !(putIn && priorPlan == plan))
        {
            await SnapshotAsync(db, plan, PlanVersionReasons.TryBack, today, now, cancellationToken);
        }

        return null;
    }

    /// <summary>
    /// Puts back the swaps that have reached their end, before a plan is read. An ended plan is left as it was. A swap
    /// that another change to the plan got in the way of waits for the next read. In a request that holds the plans
    /// (<see cref="PlanHold"/>) it's part of it.
    /// </summary>
    internal static async Task ReturnSwapsAsync(AppDbContext db, string userId, TimeProvider clock, CancellationToken cancellationToken)
    {
        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        var due = db.LiftTries.Where(row => row.UserId == userId && row.State == TryStates.Open && row.Kind == TryKinds.Swap && row.Until <= today
            && db.TrainingPlans.Active().Any(plan => plan.Id == row.PlanId));
        if (!await due.AnyAsync(cancellationToken))
        {
            return;
        }

        try
        {
            await using var hold = db.Database.CurrentTransaction is null ? await PlanHold.BeginAsync(db, userId, cancellationToken) : null;
            foreach (var row in await due.ToListAsync(cancellationToken))
            {
                await BackAsync(db, row, today, clock.GetUtcNow(), cancellationToken);
            }

            await db.SaveChangesAsync(cancellationToken);
            if (hold is not null)
            {
                await hold.CommitAsync(cancellationToken);
            }
        }
        catch (DbUpdateException)
        {
            db.ChangeTracker.Clear();
        }
    }

    /// <summary>
    /// The plan's workouts were given new ids, or their old ones back (<see cref="PlanReturns"/>): its tries follow, in
    /// order. With <paramref name="startsAgain"/> a lighter week stays with the old sequence: Change brings back a running
    /// one, and undoing one that had ended puts nothing in the new sequence. Saved by the caller.
    /// </summary>
    internal static Task FollowAsync(
        AppDbContext db, TrainingPlan plan, IReadOnlyList<PlanWorkout> before, IReadOnlyList<PlanWorkout> after, bool startsAgain, CancellationToken cancellationToken)
    {
        var ids = before.Zip(after).ToDictionary(pair => pair.First.Id, pair => pair.Second.Id);
        return RewriteAsync(
            db,
            plan,
            (row, changes) => startsAgain && row.State != TryStates.Open ? changes.Renamed(ids) with { LighterFrom = null } : changes.Renamed(ids),
            cancellationToken);
    }

    /// <summary>A workout of the plan was saved by hand: it stays marked as edited when a try in it goes back. Saved by the caller.</summary>
    internal static Task EditedByHandAsync(AppDbContext db, TrainingPlan plan, Guid workoutId, CancellationToken cancellationToken) =>
        RewriteAsync(db, plan, (_, changes) => changes.EditedByHand(workoutId), cancellationToken);

    /// <summary>
    /// The plan's workouts were made again, so every try of it is over for good, one that had ended too: undoing its end
    /// or what replaced it puts nothing in, and a swap made later to the same exercise isn't its to take back (#634).
    /// A lighter week stays with its sequence, so a <paramref name="newSplit"/> ends that too. Saved by the caller.
    /// </summary>
    internal static Task OverAsync(AppDbContext db, TrainingPlan plan, bool newSplit, CancellationToken cancellationToken) =>
        RewriteAsync(db, plan, (_, changes) => new TryChanges([], newSplit ? null : changes.LighterFrom), cancellationToken);

    private static async Task RewriteAsync(AppDbContext db, TrainingPlan plan, Func<LiftTry, TryChanges, TryChanges> rewrite, CancellationToken cancellationToken)
    {
        foreach (var row in await db.LiftTries.Where(row => row.PlanId == plan.Id && row.UserId == plan.UserId).ToListAsync(cancellationToken))
        {
            row.Changes = rewrite(row, TryChanges.Parse(row.Changes)).Serialize();
        }
    }

    /// <summary>The plan's lighter week was undone from the plan itself: a try that asked for it is over. Saved by the caller.</summary>
    internal static async Task LighterUndoneAsync(AppDbContext db, TrainingPlan plan, int from, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var rows = await db.LiftTries
            .Where(row => row.PlanId == plan.Id && row.UserId == plan.UserId && row.State == TryStates.Open && row.Kind == TryKinds.Lighter)
            .ToListAsync(cancellationToken);
        foreach (var row in rows.Where(row => TryChanges.Parse(row.Changes).LighterFrom == from))
        {
            Move(row, TryStates.Back, now);
        }
    }

    /// <summary>Each lift's latest answer that still says something.</summary>
    internal static async Task<IReadOnlyList<LiftTryView>> ListAsync(
        AppDbContext db, string userId, IReadOnlyList<TrainingPlan> active, DateOnly today, CancellationToken cancellationToken)
    {
        var rows = await db.LiftTries.AsNoTracking()
            .Where(row => row.UserId == userId && row.State != TryStates.Replaced)
            .ToListAsync(cancellationToken);
        var views = new List<LiftTryView>();
        foreach (var row in rows.GroupBy(row => row.ExerciseId).Select(group => Latest(group).First()).OrderBy(row => row.ExerciseId, StringComparer.Ordinal))
        {
            var changes = TryChanges.Parse(row.Changes);
            if (LiftTries.Shown(row, today, Present(row, changes, active)) is not { } state)
            {
                continue;
            }

            var after = changes.Workouts.Select(change => change.After).ToList();
            views.Add(new LiftTryView(
                row.ExerciseId,
                row.PlanId,
                row.Kind,
                state,
                row.From,
                row.Until,
                row.Kg,
                row.SwapTo,
                row.Kind == TryKinds.Sets ? Shared(after.Select(item => (int?)item.Base)) : null,
                row.Kind == TryKinds.Reps ? Shared(after.Select(item => new TryReps(item.RepMin!.Value, item.RepMax!.Value))) : null,
                row.QuietUntil));
        }

        return views;
    }

    /// <summary>The value when they're all the same, else null.</summary>
    private static T? Shared<T>(IEnumerable<T> values) => values.Distinct().ToList() is [var only] ? only : default;

    /// <summary>
    /// The weight a running try has each asked-about exercise start at (for a swap, the one swapped to), until it has
    /// been done since. A lighter workout keeps the weights it had, so the app doesn't show the start in one and it
    /// doesn't count as done. The app says which exercises it asked for lighter; without that, the day decides.
    /// </summary>
    internal static async Task<IReadOnlyDictionary<string, TryStart>> StartsAsync(
        AppDbContext db, string userId, IReadOnlyList<string> exerciseIds, Guid? except, TimeProvider clock, CancellationToken cancellationToken)
    {
        var starts = new Dictionary<string, TryStart>(StringComparer.Ordinal);
        var rows = await db.LiftTries.AsNoTracking()
            .Where(row => row.UserId == userId && row.State == TryStates.Open && row.Kg != null && exerciseIds.Contains(row.SwapTo ?? row.ExerciseId))
            .ToListAsync(cancellationToken);
        if (rows.Count == 0)
        {
            return starts;
        }

        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        var active = await db.TrainingPlans.AsNoTracking().Active().Where(row => row.UserId == userId).ToListAsync(cancellationToken);
        foreach (var row in rows)
        {
            if (today >= row.Until || !Present(row, TryChanges.Parse(row.Changes), active))
            {
                continue;
            }

            var lift = row.SwapTo ?? row.ExerciseId;
            var done = await db.WorkoutSessions
                .Where(session => session.UserId == userId && session.Status == WorkoutStatuses.Done && session.Id != except
                    && (session.StartedAt ?? session.CreatedAt) >= row.CreatedAt
                    && db.WorkoutSets.Any(set => set.SessionId == session.Id && set.ExerciseId == lift))
                .Select(session => new { session.LocalDate, session.LighterLifts })
                .ToListAsync(cancellationToken);
            var unsaid = done.Where(session => session.LighterLifts is null).Select(session => session.LocalDate).ToList();
            var lighter = await LighterWorkouts.ReadAsync(db, userId, unsaid, today, cancellationToken);
            if (done.All(session => lighter.For(lift, session.LighterLifts, session.LocalDate)))
            {
                starts[lift] = new TryStart(row.Kg!.Value, row.Kind);
            }
        }

        return starts;
    }

    private static bool Present(LiftTry row, TryChanges changes, IReadOnlyList<TrainingPlan> active) =>
        active.FirstOrDefault(plan => plan.Id == row.PlanId) is { } plan
        && LiftTries.Present(row.Kind, row.ExerciseId, changes, plan, PlanWorkouts.Parse(plan.Workouts));

    /// <summary>The open answer first: one confirmed later would have replaced it. Else the newest.</summary>
    private static IOrderedEnumerable<LiftTry> Latest(IEnumerable<LiftTry> rows) =>
        rows.OrderByDescending(row => row.State == TryStates.Open).ThenByDescending(row => row.CreatedAt).ThenByDescending(row => row.UpdatedAt);

    private static async Task<LiftTry?> LatestAsync(AppDbContext db, string userId, string exerciseId, CancellationToken cancellationToken) =>
        Latest(await db.LiftTries.Where(row => row.UserId == userId && row.ExerciseId == exerciseId && row.State != TryStates.Replaced).ToListAsync(cancellationToken))
            .FirstOrDefault();

    private static void Move(LiftTry row, string state, DateTimeOffset now)
    {
        row.State = state;
        row.UpdatedAt = now;
    }

    private static async Task<TrainingPlan?> PlanOfAsync(AppDbContext db, LiftTry row, CancellationToken cancellationToken) =>
        row.PlanId is { } planId
            ? await db.TrainingPlans.Active().FirstOrDefaultAsync(plan => plan.Id == planId && plan.UserId == row.UserId, cancellationToken)
            : null;

    /// <summary>The plan's open answers, the first one first.</summary>
    internal static async Task<IReadOnlyList<LiftTry>> RunningAsync(AppDbContext db, TrainingPlan plan, CancellationToken cancellationToken)
    {
        var rows = await db.LiftTries
            .Where(row => row.UserId == plan.UserId && row.PlanId == plan.Id && row.State == TryStates.Open)
            .OrderBy(row => row.CreatedAt)
            .ToListAsync(cancellationToken);
        // One may have gone back without being saved yet: several that are over go back together.
        return [.. rows.Where(row => row.State == TryStates.Open)];
    }

    /// <summary>
    /// The plan's workouts with an answer's change taken out, or put in again (<paramref name="goesIn"/>). The plan has
    /// its tries in the order they were made, so a later one that swaps in the same workout comes out first and goes in
    /// again after (<see cref="LiftTries.SwapTogether"/>). Saved by the caller.
    /// </summary>
    private static async Task<(IReadOnlyList<PlanWorkout> Workouts, TryChanges Changes)> InOrderAsync(
        AppDbContext db,
        TrainingPlan plan,
        LiftTry row,
        TryChanges changes,
        bool goesIn,
        CancellationToken cancellationToken)
    {
        var others = (await RunningAsync(db, plan, cancellationToken)).Where(other => other.Id != row.Id).Select(other => (Row: other, Changes: TryChanges.Parse(other.Changes))).ToList();
        var later = others.Where(other => other.Row.CreatedAt > row.CreatedAt && LiftTries.SwapTogether(changes, other.Changes)).ToList();
        List<TryChange> staying = [.. others.Except(later).SelectMany(other => other.Changes.Workouts)];
        var (answers, library, done) = (PlanRules.AnswersOf(plan), ExerciseCatalog.Current, changes);
        var (workouts, running) = LiftTries.WithoutTries(
            PlanWorkouts.Parse(plan.Workouts),
            [.. later.Select(other => other.Changes)],
            answers,
            answers,
            library,
            from =>
            {
                if (!goesIn)
                {
                    (from, done) = LiftTries.TakeOut(from, changes, answers, library);
                    return from;
                }

                (from, done) = LiftTries.PutIn(from, changes, staying, answers, library);
                // In the plan now, so the later ones know it from what's there without any try.
                staying.AddRange(done.Workouts);
                return from;
            },
            staying);
        foreach (var (other, now) in later.Zip(running))
        {
            other.Row.Changes = now.Serialize();
        }

        return (workouts, done);
    }

    /// <summary>An answer's change taken out of its plan: what was undone, or null when its lighter week has begun.</summary>
    private static async Task<TryChanges?> TakeOutAsync(AppDbContext db, TrainingPlan plan, LiftTry row, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var changes = TryChanges.Parse(row.Changes);
        if (row.Kind == TryKinds.Lighter)
        {
            if (changes.LighterFrom is not { } from || !plan.LighterPlaces.Contains(from))
            {
                // Its sequence started again without it: that place is another workout's now.
                return changes with { LighterFrom = null };
            }

            if ((await PlanRecord.LastPositionAsync(db, plan, cancellationToken) ?? -1) >= from)
            {
                return null;
            }

            await PlanRecord.DropLighterAsync(db, plan, now, cancellationToken);
            return changes;
        }

        var (workouts, taken) = await InOrderAsync(db, plan, row, changes, goesIn: false, cancellationToken);
        if (taken.Workouts.Count > 0)
        {
            plan.Workouts = PlanWorkouts.Serialize(workouts);
            plan.UpdatedAt = now;
        }

        return taken;
    }

    /// <summary>
    /// What <see cref="TakeOutAsync"/> took out made again. A lighter week whose place has passed stays off, as does one
    /// with another asked for since.
    /// </summary>
    private static async Task PutInAsync(AppDbContext db, TrainingPlan plan, LiftTry row, DateOnly today, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var changes = TryChanges.Parse(row.Changes);
        if (row.Kind == TryKinds.Lighter)
        {
            var last = await PlanRecord.LastPositionAsync(db, plan, cancellationToken);
            if (changes.LighterFrom is { } from && from > (last ?? -1) && !(plan.LastLighter > (last ?? -1)))
            {
                await PlanRecord.StartLighterAsync(db, plan, from, last, today, now, cancellationToken);
            }

            return;
        }

        var (workouts, again) = await InOrderAsync(db, plan, row, changes, goesIn: true, cancellationToken);
        // The same ones back when nothing went in.
        if (!ReferenceEquals(changes, again))
        {
            row.Changes = again.Serialize();
            plan.Workouts = PlanWorkouts.Serialize(workouts);
            plan.UpdatedAt = now;
        }
    }

    private static async Task SnapshotAsync(AppDbContext db, TrainingPlan plan, string reason, DateOnly today, DateTimeOffset now, CancellationToken cancellationToken) =>
        await PlanRecord.SnapshotAsync(db, plan, reason, today, await PlanRecord.NextPositionAsync(db, plan, cancellationToken), now, cancellationToken);

    /// <summary>The first active plan with the lift, read for the options, with the lift's numbers.</summary>
    private static async Task<(TryPlan Plan, LiftFacts Facts)?> ReadAsync(
        AppDbContext db, string userId, Exercise exercise, IReadOnlyList<TrainingPlan> active, DateOnly today, CancellationToken cancellationToken)
    {
        var plan = PlanKinds.Ordered(active).FirstOrDefault(row => LiftTries.Has(row, PlanWorkouts.Parse(row.Workouts), exercise));
        if (plan is null)
        {
            return null;
        }

        var others = await db.LiftTries.AsNoTracking()
            .Where(row => row.UserId == userId && row.PlanId == plan.Id && row.State == TryStates.Open && row.ExerciseId != exercise.Id)
            .Select(row => row.Changes)
            .ToListAsync(cancellationToken);
        var read = new TryPlan(
            plan,
            PlanWorkouts.Parse(plan.Workouts),
            await PlanRecord.NextPositionAsync(db, plan, cancellationToken),
            [.. others.SelectMany(changes => TryChanges.Parse(changes).Workouts)]);
        var swap = LiftTries.SwapFor(exercise, read, ExerciseCatalog.Current);
        var (lastDay, sets) = await LastDayAsync(db, userId, exercise.Id, cancellationToken);
        var swapKg = swap is null ? null : LiftTries.TopKg((await LastDayAsync(db, userId, swap.Id, cancellationToken)).Sets);
        int? plannedRir = lastDay is { } day
            && PlanWeeks.RirByDay(await PlanWeeks.LoadAsync(db, userId, day, today, TrainingNumbers.Current, cancellationToken)).TryGetValue(day, out var rir)
                ? rir : null;
        return (read, new LiftFacts(sets, swapKg, plannedRir));
    }

    private static IReadOnlyList<TryPlanned> Options(string reading, Exercise exercise, (TryPlan Plan, LiftFacts Facts) found) =>
        LiftTries.Options(reading, exercise, found.Plan, found.Facts, ExerciseCatalog.Current, TrainingNumbers.Current);

    /// <summary>The last day the exercise was done, and its working sets that day.</summary>
    private static async Task<(DateOnly? Day, IReadOnlyList<LiftSet> Sets)> LastDayAsync(AppDbContext db, string userId, string exerciseId, CancellationToken cancellationToken)
    {
        var sets = db.WorkoutSets.AsNoTracking()
            .Where(set => set.UserId == userId && set.ExerciseId == exerciseId && set.Type == SetTypes.Working)
            .Join(db.WorkoutSessions.Where(row => row.UserId == userId && row.Status == WorkoutStatuses.Done),
                set => set.SessionId, row => row.Id, (set, row) => new { row.LocalDate, set.Kg, set.Reps, set.Rir });
        var day = await sets.MaxAsync(set => (DateOnly?)set.LocalDate, cancellationToken);
        return day is null
            ? (null, [])
            : (day, await sets.Where(set => set.LocalDate == day).Select(set => new LiftSet(set.Kg, set.Reps, set.Rir)).ToListAsync(cancellationToken));
    }
}
