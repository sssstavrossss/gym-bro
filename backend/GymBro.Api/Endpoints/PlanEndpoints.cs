using System.Security.Claims;
using GymBro.Api.Data;
using GymBro.Api.Logging;
using GymBro.Api.Training;
using GymBro.Api.Users;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Endpoints;

public sealed record PlanView(
    Guid Id,
    string Goal,
    IReadOnlyList<int> Weekdays,
    int Minutes,
    string Experience,
    IReadOnlyList<string> Equipment,
    IReadOnlyList<string> GoEasy,
    bool EaseIn,
    string Split,
    bool WarmUp,
    bool CoolDown,
    int BlockWeeks,
    DateOnly StartDate,
    DateTimeOffset UpdatedAt,
    IReadOnlyList<PlanWorkout> Workouts,
    int? LastPosition,
    IReadOnlyDictionary<Guid, string> Kinds,
    bool LighterWeek,
    int? LighterFrom,
    LiftTrend Lifts,
    PlanBack? Back = null);

/// <summary>
/// Back after a break (<see cref="PlanReturns"/>): the days since the last workout, its day, and the answer given for
/// this break, null while Up next asks.
/// </summary>
public sealed record PlanBack(int Days, DateOnly LastWorkout, string? Choice);

/// <summary>How to go on after a break: <see cref="PlanReturns.Again"/> or <see cref="PlanReturns.PickUp"/>.</summary>
public sealed record PlanReturnRequest(string? Choice);

/// <summary>Go lighter: the lighter week starts at this place in the sequence, the next workout's.</summary>
public sealed record LighterRequest(int Position);

/// <summary>What a set of answers would make, before it's saved.</summary>
public sealed record PlanPreview(string Split, bool EaseIn, bool WarmUp, bool CoolDown, int BlockWeeks, IReadOnlyList<PlanWorkout> Workouts);

/// <summary>
/// The training plan (docs/training.md, phase 3). One per person: PUT makes it from the setup's answers or
/// remakes it after a change, and the generator's rules live in <see cref="PlanGenerator"/>. Every query is
/// scoped by the caller's oid.
/// </summary>
public static class PlanEndpoints
{
    public static RouteGroupBuilder MapPlans(this RouteGroupBuilder api)
    {
        api.MapGet("/plan", Get);
        api.MapPost("/plan/preview", Preview);
        api.MapPut("/plan", Put);
        api.MapPut("/plan/workouts/{id:guid}", PutWorkout);
        api.MapPut("/plan/lighter", PutLighter);
        api.MapDelete("/plan/lighter", DeleteLighter);
        api.MapPut("/plan/return", PutReturn);
        api.MapDelete("/plan/return", DeleteReturn);
        api.MapDelete("/plan", Delete);
        return api;
    }

    private static async Task<IResult> Get(ClaimsPrincipal principal, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var plan = await db.TrainingPlans.AsNoTracking().FirstOrDefaultAsync(row => row.UserId == userId, cancellationToken);
        return Results.Ok(new { plan = plan is null ? null : await ViewAsync(db, plan, clock, cancellationToken) });
    }

    /// <summary>The plan the answers would make, not saved, so the setup can show it before Create.</summary>
    private static IResult Preview(ClaimsPrincipal principal, PlanRequest body)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var (answers, error) = PlanRules.Check(body);
        if (answers is null)
        {
            return ApiResults.Error(error!);
        }

        return Results.Ok(new PlanPreview(answers.Split, answers.EaseIn, answers.WarmUp, answers.CoolDown, PlanRules.BlockWeeks, PlanGenerator.Generate(answers, ExerciseCatalog.Current)));
    }

    private static async Task<IResult> Put(
        ClaimsPrincipal principal,
        PlanRequest body,
        AppDbContext db,
        UserDirectory users,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (LogEntryRules.RejectZone(body.TimeZone, clock, out _, out var clientToday, out _) is { } zoneError)
        {
            return ApiResults.Error(zoneError);
        }

        var (answers, error) = PlanRules.Check(body);
        if (answers is null)
        {
            return ApiResults.Error(error!);
        }

        await users.UpsertAsync(principal, cancellationToken);
        var userId = Caller.Id(principal);
        var now = clock.GetUtcNow();
        var plan = await db.TrainingPlans.FirstOrDefaultAsync(row => row.UserId == userId, cancellationToken);
        var created = plan is null;
        if (plan is null)
        {
            plan = new TrainingPlan { Id = Guid.NewGuid(), UserId = userId, StartDate = clientToday, CreatedAt = now };
            db.TrainingPlans.Add(plan);
        }

        // The same split keeps its workout ids, so the sequence and the block carry on after a change.
        // Your own plan keeps the workouts you made; a generated one is made again from the answers.
        // Make a new plan after a break starts over: new ids, from today.
        var startOver = !created && body.StartOver == true;
        var current = PlanWorkouts.Parse(plan.Workouts);
        var keep = plan.Split == answers.Split && !startOver ? current.Select(item => item.Id).ToList() : null;
        // Turning the lighter week on or off is a setting: the workouts stay as they are.
        var lighterOnly = !created && body.LighterWeek is { } lighter && lighter != plan.LighterWeek && PlanRules.Unchanged(PlanRules.AnswersOf(plan), answers);
        // Kept workouts get their warm-up and cool-down made again, as the answers now ask. Switching only those
        // keeps the workouts as they are, edits and all.
        IReadOnlyList<PlanWorkout> workouts = lighterOnly ? current : answers.Split == Splits.Custom && plan.Split == Splits.Custom
            ? [.. PlanGenerator.KeepCustom(current, answers.Weekdays.Count).Select(item => Mobility.Attach(item, answers, ExerciseCatalog.Current))]
            : !created && PlanRules.OnlyMobilityChanged(PlanRules.AnswersOf(plan), answers)
                ? [.. current.Select(item => Mobility.Attach(item, answers, ExerciseCatalog.Current))]
                : PlanGenerator.Generate(answers, ExerciseCatalog.Current, keep);
        plan.Goal = answers.Goal;
        plan.Weekdays = [.. answers.Weekdays];
        plan.Minutes = answers.Minutes;
        plan.Experience = answers.Experience;
        plan.Equipment = [.. answers.Equipment];
        plan.GoEasy = [.. answers.GoEasy];
        plan.EaseIn = answers.EaseIn;
        plan.Split = answers.Split;
        plan.WarmUp = answers.WarmUp;
        plan.CoolDown = answers.CoolDown;
        plan.BlockWeeks = PlanRules.BlockWeeks;
        plan.LighterWeek = body.LighterWeek ?? plan.LighterWeek;
        // A new split's workouts start the sequence again, and an early lighter week with it.
        if (keep is null)
        {
            plan.LighterFrom = null;
        }

        if (startOver)
        {
            workouts = PlanReturns.Renewed(workouts);
            plan.StartDate = clientToday;
            plan.ReturnOn = null;
            plan.ReturnChoice = null;
            plan.ReturnUndo = null;
        }

        plan.Workouts = PlanWorkouts.Serialize(workouts);
        plan.UpdatedAt = now;
        // The next plan starts from these answers (Your training).
        if (await db.Profiles.FirstOrDefaultAsync(row => row.UserId == userId, cancellationToken) is { } profile)
        {
            TrainingSettings.From(answers).SaveTo(profile);
        }

        await db.SaveChangesAsync(cancellationToken);
        return Results.Json(await ViewAsync(db, plan, clock, cancellationToken), statusCode: created ? StatusCodes.Status201Created : StatusCodes.Status200OK);
    }

    /// <summary>
    /// Changes one of the plan's workouts by hand (docs/training.md, phase 5): its exercises in order, with sets,
    /// reps or hold, and rest. The workout keeps its id and place, so the sequence carries on; its minutes are
    /// worked out again. 404 with no plan or no such workout in it.
    /// </summary>
    private static async Task<IResult> PutWorkout(
        Guid id,
        ClaimsPrincipal principal,
        PlanWorkoutRequest body,
        AppDbContext db,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var plan = await db.TrainingPlans.FirstOrDefaultAsync(row => row.UserId == userId, cancellationToken);
        var workouts = plan is null ? [] : PlanWorkouts.Parse(plan.Workouts).ToList();
        var index = workouts.FindIndex(item => item.Id == id);
        if (plan is null || index < 0)
        {
            return Results.NotFound();
        }

        var (exercises, error) = PlanEdits.Check(body, ExerciseCatalog.Current);
        if (exercises is null)
        {
            return ApiResults.Error(error!);
        }

        var (name, nameError) = PlanEdits.CheckName(body.Name, workouts[index].Name);
        if (name is null)
        {
            return ApiResults.Error(nameError!);
        }

        // Its warm-up and cool-down follow the new exercises.
        workouts[index] = Mobility.Attach(workouts[index] with { Name = name, Exercises = exercises, Minutes = PlanGenerator.Minutes(exercises, plan.Minutes), Edited = true }, PlanRules.AnswersOf(plan), ExerciseCatalog.Current);
        plan.Workouts = PlanWorkouts.Serialize(workouts);
        plan.UpdatedAt = clock.GetUtcNow();
        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(await ViewAsync(db, plan, clock, cancellationToken));
    }

    /// <summary>
    /// Go lighter (docs/training.md, Rules → A lighter week early): the lighter week starts now, at the next
    /// workout's place, and a new block starts after it. 404 with no plan; 400 for a place already done.
    /// </summary>
    private static async Task<IResult> PutLighter(
        ClaimsPrincipal principal,
        LighterRequest body,
        AppDbContext db,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var plan = await db.TrainingPlans.FirstOrDefaultAsync(row => row.UserId == userId, cancellationToken);
        if (plan is null)
        {
            return Results.NotFound();
        }

        if (body.Position <= (await LastPositionAsync(db, plan, cancellationToken) ?? -1))
        {
            return ApiResults.Error(LighterDone);
        }

        plan.LighterFrom = body.Position;
        plan.UpdatedAt = clock.GetUtcNow();
        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(await ViewAsync(db, plan, clock, cancellationToken));
    }

    /// <summary>Undo Go lighter, before a workout of the lighter week is done or skipped. 409 once one is.</summary>
    private static async Task<IResult> DeleteLighter(ClaimsPrincipal principal, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var plan = await db.TrainingPlans.FirstOrDefaultAsync(row => row.UserId == userId, cancellationToken);
        if (plan is null)
        {
            return Results.NotFound();
        }

        if (plan.LighterFrom is { } from && (await LastPositionAsync(db, plan, cancellationToken) ?? -1) >= from)
        {
            return Results.Json(new { error = LighterBegun }, statusCode: StatusCodes.Status409Conflict);
        }

        plan.LighterFrom = null;
        plan.UpdatedAt = clock.GetUtcNow();
        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(await ViewAsync(db, plan, clock, cancellationToken));
    }

    /// <summary>
    /// Back after a break, how to go on (<see cref="PlanReturns"/>). Start the block again gives the workouts new ids,
    /// so the sequence starts at the first one in week 1, and turns Ease in on; Pick up where you left changes nothing.
    /// Either way the question isn't asked again for this break. Answered again before the first workout back, the
    /// first answer is undone. 409 with no break to come back from.
    /// </summary>
    private static async Task<IResult> PutReturn(ClaimsPrincipal principal, PlanReturnRequest body, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (body.Choice is not { } choice || !PlanReturns.All.Contains(choice))
        {
            return ApiResults.Error(PlanReturns.Invalid);
        }

        var userId = Caller.Id(principal);
        var plan = await db.TrainingPlans.FirstOrDefaultAsync(row => row.UserId == userId, cancellationToken);
        if (plan is null)
        {
            return Results.NotFound();
        }

        var (back, today) = await BackAsync(db, plan, clock, cancellationToken);
        if (back is null)
        {
            return Results.Json(new { error = PlanReturns.NotAway }, statusCode: StatusCodes.Status409Conflict);
        }

        UndoReturn(plan, back);
        if (choice == PlanReturns.Again)
        {
            var workouts = PlanWorkouts.Parse(plan.Workouts);
            plan.ReturnUndo = new PlanReturns.Undo([.. workouts.Select(item => item.Id)], plan.EaseIn).Serialize();
            plan.Workouts = PlanWorkouts.Serialize(PlanReturns.Renewed(workouts));
            plan.EaseIn = true;
            plan.LighterFrom = null;
        }

        plan.ReturnOn = today;
        plan.ReturnChoice = choice;
        plan.UpdatedAt = clock.GetUtcNow();
        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(await ViewAsync(db, plan, clock, cancellationToken));
    }

    /// <summary>Change, before the first workout back: the answer is undone and Up next asks again.</summary>
    private static async Task<IResult> DeleteReturn(ClaimsPrincipal principal, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var plan = await db.TrainingPlans.FirstOrDefaultAsync(row => row.UserId == userId, cancellationToken);
        if (plan is null)
        {
            return Results.NotFound();
        }

        var (back, _) = await BackAsync(db, plan, clock, cancellationToken);
        if (back is null)
        {
            return Results.Json(new { error = PlanReturns.NotAway }, statusCode: StatusCodes.Status409Conflict);
        }

        UndoReturn(plan, back);
        plan.ReturnOn = null;
        plan.ReturnChoice = null;
        plan.UpdatedAt = clock.GetUtcNow();
        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(await ViewAsync(db, plan, clock, cancellationToken));
    }

    /// <summary>Puts back what Start the block again replaced, when that was this break's answer.</summary>
    private static void UndoReturn(TrainingPlan plan, PlanBack back)
    {
        if (back.Choice == PlanReturns.Again && PlanReturns.Undo.Parse(plan.ReturnUndo) is { } undo)
        {
            plan.Workouts = PlanWorkouts.Serialize(PlanReturns.Restored(PlanWorkouts.Parse(plan.Workouts), undo));
            plan.EaseIn = undo.EaseIn;
        }

        plan.ReturnUndo = null;
    }

    /// <summary>The break the plan asks about, if any (<see cref="PlanReturns.AwayDays"/>), and the person's today.</summary>
    private static async Task<(PlanBack? Back, DateOnly Today)> BackAsync(AppDbContext db, TrainingPlan plan, TimeProvider clock, CancellationToken cancellationToken)
    {
        var today = await ProgressEndpoints.TodayAsync(plan.UserId, db, clock, cancellationToken);
        var last = await db.WorkoutSessions.AsNoTracking()
            .Where(row => row.UserId == plan.UserId && row.Status == WorkoutStatuses.Done && row.LocalDate <= today)
            .MaxAsync(row => (DateOnly?)row.LocalDate, cancellationToken);
        if (PlanReturns.AwayDays(last, plan.StartDate, today, TrainingNumbers.Current.EaseBack) is not { } days)
        {
            return (null, today);
        }

        return (new PlanBack(days, last!.Value, PlanReturns.ChoiceFor(plan.ReturnOn, plan.ReturnChoice, last.Value)), today);
    }

    public const string LighterDone = "That workout is already done or skipped.";
    public const string LighterBegun = "The lighter week has begun: a workout from it is done or skipped.";

    /// <summary>Ends the plan. Workouts done from it stay in the history.</summary>
    private static async Task<IResult> Delete(ClaimsPrincipal principal, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        await db.TrainingPlans.Where(row => row.UserId == userId).ExecuteDeleteAsync(cancellationToken);
        return Results.NoContent();
    }

    /// <summary>
    /// The plan with how far its sequence has got: the highest place done or skipped from one of its workouts.
    /// A new split has new workout ids, so it starts again at the first workout.
    /// </summary>
    private static async Task<PlanView> ViewAsync(AppDbContext db, TrainingPlan plan, TimeProvider clock, CancellationToken cancellationToken)
    {
        var workouts = PlanWorkouts.Parse(plan.Workouts);
        var last = await LastPositionAsync(db, plan, cancellationToken);
        var (back, _) = await BackAsync(db, plan, clock, cancellationToken);
        return ToView(plan, workouts, last, await TrendAsync(db, plan, workouts, clock, cancellationToken)) with { Back = back };
    }

    private static async Task<int?> LastPositionAsync(AppDbContext db, TrainingPlan plan, CancellationToken cancellationToken)
    {
        var ids = PlanWorkouts.Parse(plan.Workouts).Select(item => (Guid?)item.Id).ToList();
        return await db.WorkoutSessions
            .Where(row => row.UserId == plan.UserId && row.PlanWorkoutId != null && ids.Contains(row.PlanWorkoutId))
            .MaxAsync(row => row.SequencePosition, cancellationToken);
    }

    /// <summary>The plan's lifts over the last weeks of done workouts, from any workout (<see cref="LiftTrends"/>).</summary>
    private static async Task<LiftTrend> TrendAsync(AppDbContext db, TrainingPlan plan, IReadOnlyList<PlanWorkout> workouts, TimeProvider clock, CancellationToken cancellationToken)
    {
        var lifts = workouts.SelectMany(item => item.Exercises).Select(item => item.ExerciseId).ToHashSet(StringComparer.Ordinal);
        var today = await ProgressEndpoints.TodayAsync(plan.UserId, db, clock, cancellationToken);
        var from = today.AddDays(-LiftTrends.Days);
        var done = db.WorkoutSessions.AsNoTracking()
            .Where(row => row.UserId == plan.UserId && row.Status == WorkoutStatuses.Done && row.LocalDate >= from && row.LocalDate <= today);
        var ids = lifts.ToList();
        var sets = await db.WorkoutSets.AsNoTracking()
            .Where(set => set.UserId == plan.UserId && set.Type == SetTypes.Working && ids.Contains(set.ExerciseId))
            .Join(done, set => set.SessionId, row => row.Id,
                (set, row) => new ScoredSet(row.LocalDate, set.ExerciseId, set.Type, set.Kg, set.Reps, set.Rir))
            .ToListAsync(cancellationToken);
        return LiftTrends.Of(sets, lifts);
    }

    private static PlanView ToView(TrainingPlan plan, IReadOnlyList<PlanWorkout> workouts, int? lastPosition, LiftTrend lifts) => new(
        plan.Id,
        plan.Goal,
        plan.Weekdays,
        plan.Minutes,
        plan.Experience,
        plan.Equipment,
        plan.GoEasy,
        plan.EaseIn,
        plan.Split,
        plan.WarmUp,
        plan.CoolDown,
        plan.BlockWeeks,
        plan.StartDate,
        plan.UpdatedAt,
        workouts,
        lastPosition,
        PlanWorkouts.Kinds(workouts, ExerciseCatalog.Current),
        plan.LighterWeek,
        plan.LighterFrom,
        lifts);
}
