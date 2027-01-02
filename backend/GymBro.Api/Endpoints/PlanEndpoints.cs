using System.Security.Claims;
using GymBro.Api.Data;
using GymBro.Api.Logging;
using GymBro.Api.Training;
using GymBro.Api.Users;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Endpoints;

/// <summary>
/// Whose turn it is in a plan, <see cref="PlanTurns"/>: its workouts in order with the ones it dropped, whose turn was
/// taken last, and the workouts to come in another's turn.
/// </summary>
public sealed record PlanTurnsView(IReadOnlyList<Guid> Order, Guid? Last, IReadOnlyDictionary<Guid, Guid> Instead);

/// <summary>What GET /plan says. <paramref name="Plan"/> is the first, for an app from before several plans.</summary>
public sealed record RunningPlans(PlanView? Plan, IReadOnlyList<PlanView> Plans, IReadOnlyList<PlanWeekChangeView> Week, IReadOnlyList<LiftTryView> Tries);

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
    IReadOnlyList<int> LighterPlaces,
    int BlocksBefore,
    IReadOnlyList<PastDays> PastDays,
    PlanTurnsView Turns,
    LiftTrend Lifts,
    string Kind,
    string Log,
    string Source,
    string? Name,
    int Version,
    PlanBack? Back = null,
    PlanReviewDue? Review = null,
    IReadOnlyList<string>? Priorities = null,
    IReadOnlyList<int>? StepWeeks = null,
    IReadOnlyList<string>? Unmet = null,
    string? Diet = null,
    IReadOnlyList<LifeSpan>? Life = null,
    IReadOnlyList<LifeEase>? LifeEase = null,
    string? Library = null,
    RunWeeksView? Weeks = null,
    PlanShareView? Share = null,
    bool Main = false,
    IReadOnlyDictionary<Guid, WorkoutLoad>? Loads = null,
    PlanAcross? Across = null);

/// <summary>
/// An ended plan under Past plans: what it was, how long it ran, how much was done and skipped from it, and for one
/// replaced, the plan that took its place (its name and split), null once that one is deleted. Its live share link, if
/// it has one (docs/training.md → Sharing a plan).
/// </summary>
public sealed record PastPlanView(
    Guid Id,
    string? Name,
    string Kind,
    string Split,
    string Goal,
    IReadOnlyList<int> Weekdays,
    int Minutes,
    DateOnly StartDate,
    DateOnly? EndedOn,
    string? EndReason,
    int Done,
    int Versions,
    int Skipped = 0,
    PlanName? ReplacedBy = null,
    PlanShareView? Share = null);

/// <summary>What a plan is called: its own name, or its split's.</summary>
public sealed record PlanName(string? Name, string Split);

/// <summary>One version of a plan in its history, with what it held.</summary>
public sealed record PlanVersionView(int Number, DateOnly FromDate, int FromPosition, string Reason, Guid? WorkoutId, PlanContent? Content);

/// <summary>Something that happened to a plan. A lighter week has the block and week it started in.</summary>
public sealed record PlanEventView(string Kind, DateOnly On, int? Position, string? Detail, int? Block, int? Week);

/// <summary>A workout done or skipped from a plan, with its stamp.</summary>
public sealed record PlanSessionView(Guid Id, DateOnly Date, string? Name, string Status, Guid? PlanWorkoutId, int? Position, int? Version, int? Block, int? Week);

/// <summary>
/// A block of a plan as it went: its first and last day, and how many were done and skipped. Once it's over, its
/// review's verdict (<see cref="BlockReview"/>) and whether the review was opened.
/// </summary>
public sealed record PlanBlockView(int Block, DateOnly From, DateOnly To, int Done, int Skipped, string? Verdict = null, bool Seen = false);

/// <summary>
/// A plan's blocks for the plan row under the charts (docs/training.md → Plans on the charts): every plan with a workout
/// done or skipped from it, active or ended, oldest first, with its blocks as they went.
/// </summary>
public sealed record PlanBlocksView(Guid Id, string? Name, string Kind, string Split, string Status, bool Main, DateOnly StartDate, DateOnly? EndedOn, IReadOnlyList<PlanBlockView> Blocks);

/// <summary>"How was this block?": 1 too easy, 5 about right, 10 too much; none just marks the review opened.</summary>
public sealed record BlockReviewRequest(int? Answer);

/// <summary>
/// A plan as a record over time (docs/training.md, Plan history), with a written Cardio plan's weeks as they went and
/// the weekday the last version's first workout was put on (<see cref="TrainingPlan.FirstDay"/>).
/// </summary>
public sealed record PlanHistoryView(
    Guid Id,
    string? Name,
    string Kind,
    string Split,
    string Source,
    string Status,
    DateOnly StartDate,
    DateOnly? EndedOn,
    string? EndReason,
    IReadOnlyList<PlanVersionView> Versions,
    IReadOnlyList<PlanEventView> Events,
    IReadOnlyList<PlanBlockView> Blocks,
    IReadOnlyList<PlanSessionView> Sessions,
    IReadOnlyList<RunWeekDone>? Weeks = null,
    int? FirstDay = null);

/// <summary>
/// Back after a break (<see cref="PlanReturns"/>): the days since the last workout, its day, and the answer given for
/// this break, null while Up next asks. <see cref="Told"/>: life events (Away, Not 100%) explain the break, so Up next
/// doesn't ask; the plan picks up where it was and lifts ease back in.
/// </summary>
public sealed record PlanBack(int Days, DateOnly LastWorkout, string? Choice, bool Told = false);

/// <summary>How to go on after a break: <see cref="PlanReturns.Again"/> or <see cref="PlanReturns.PickUp"/>.</summary>
public sealed record PlanReturnRequest(string? Choice);

/// <summary>Go lighter: the lighter week starts at this place in the sequence, the next workout's.</summary>
public sealed record LighterRequest(int Position);

/// <summary>What a set of answers would make, before it's saved.</summary>
/// <summary>
/// What answers would make. <paramref name="Loads"/> is each workout next to other plans (heavy legs, a key run, easy
/// or neither), in order, so Edit plan's day picker can say what new days would clash with. <paramref name="Turns"/> is
/// whose turn it would be once the plan they're for is saved so, null for a new one and for Cardio and Mobility.
/// </summary>
public sealed record PlanPreview(string Split, bool EaseIn, bool WarmUp, bool CoolDown, int BlockWeeks, IReadOnlyList<PlanWorkout> Workouts, IReadOnlyList<string>? Loads = null, PlanTurnsView? Turns = null);

/// <summary>
/// The training plans (docs/training.md, phase 3). Several run at once, one active plan per kind (Gym, Hybrid …).
/// PUT makes a plan from the setup's answers or remakes one after a change, and the generator's rules live in
/// <see cref="PlanGenerator"/>. Plans are kept as a record (Plan
/// history, <see cref="PlanRecord"/>): every change adds a version, and an ended plan stays under Past plans. Every
/// query is scoped by the caller's oid.
/// </summary>
public static class PlanEndpoints
{
    public static RouteGroupBuilder MapPlans(this RouteGroupBuilder api)
    {
        api.MapGet("/plan", Get);
        api.MapPost("/plan/preview", Preview);
        api.MapPut("/plan", Put).HoldsPlans();
        api.MapPut("/plan/workouts/{id:guid}", PutWorkout).HoldsPlans();
        api.MapPut("/plan/log", PutLog).HoldsPlans();
        api.MapPut("/plan/lighter", PutLighter).HoldsPlans();
        api.MapDelete("/plan/lighter", DeleteLighter).HoldsPlans();
        api.MapPut("/plan/return", PutReturn).HoldsPlans();
        api.MapDelete("/plan/return", DeleteReturn).HoldsPlans();
        api.MapDelete("/plan", Delete);
        api.MapGet("/plans/past", Past);
        api.MapGet("/plans/blocks", Blocks);
        api.MapGet("/plans/{id:guid}/history", History);
        api.MapGet("/plans/{id:guid}/blocks/{block:int}/review", Review);
        api.MapPut("/plans/{id:guid}/blocks/{block:int}/review", PutReview);
        api.MapPut("/plans/{id:guid}/blocks/{block:int}/swaps", PutSwaps).HoldsPlans();
        api.MapDelete("/plans/{id:guid}/blocks/{block:int}/swaps", DeleteSwaps).HoldsPlans();
        api.MapPost("/plans/{id:guid}/again", Again);
        api.MapDelete("/plans/{id:guid}", DeletePast);
        return api;
    }

    private static async Task<IResult> Get(ClaimsPrincipal principal, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        return Results.Ok(await AllAsync(db, Caller.Id(principal), clock, cancellationToken));
    }

    /// <summary>
    /// What GET /plan says: the active plans, this week's moves and the answers about stuck lifts. A swap that has
    /// reached its end is put back first.
    /// </summary>
    internal static async Task<RunningPlans> AllAsync(AppDbContext db, string userId, TimeProvider clock, CancellationToken cancellationToken)
    {
        await LiftTryEndpoints.ReturnSwapsAsync(db, userId, clock, cancellationToken);
        var active = await db.TrainingPlans.AsNoTracking().Active().Where(row => row.UserId == userId).ToListAsync(cancellationToken);
        var plans = new List<PlanView>();
        foreach (var plan in PlanKinds.Ordered(active))
        {
            plans.Add(await ViewAsync(db, plan, clock, cancellationToken));
        }

        // This week's changes from Fix (Plans side by side), for the app to place the plans' days with.
        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        var week = await PlanSideEndpoints.WeekAsync(db, userId, [.. active.Select(row => row.Id)], TrainingNumbers.Current.WeekStart(today), cancellationToken);
        var tries = await LiftTryEndpoints.ListAsync(db, userId, active, today, cancellationToken);
        return new RunningPlans(plans.FirstOrDefault(), plans, week, tries);
    }

    /// <summary>
    /// The active plan a request is about: the one with <paramref name="planId"/>, or with none the first (as before
    /// several plans). Null when it isn't theirs or isn't active.
    /// </summary>
    private static async Task<TrainingPlan?> ActiveAsync(AppDbContext db, string userId, Guid? planId, CancellationToken cancellationToken)
    {
        var active = await db.TrainingPlans.Active().Where(row => row.UserId == userId && (planId == null || row.Id == planId)).ToListAsync(cancellationToken);
        return PlanKinds.Ordered(active).FirstOrDefault();
    }

    /// <summary>The plan the answers would make, not saved, so the setup can show it before Create.</summary>
    /// <summary>
    /// What the answers would make. With a plan's id (Edit plan, Update plan), what saving them would give that plan:
    /// a change of priorities, warm-up or cool-down keeps its workouts and their edits, so the preview does too.
    /// </summary>
    private static async Task<IResult> Preview(ClaimsPrincipal principal, PlanRequest body, AppDbContext db, CancellationToken cancellationToken)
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

        var userId = Caller.Id(principal);
        var before = body.PlanId is { } planId
            ? await db.TrainingPlans.AsNoTracking().Active().FirstOrDefaultAsync(row => row.Id == planId && row.UserId == userId, cancellationToken)
            : null;
        var workouts = before is not null && !PlanKinds.Scratch(before.Kind)
            ? WorkoutsFor(before, await LiftTryEndpoints.RunningAsync(db, before, cancellationToken), answers, body.LighterWeek, startOver: false).Workouts
            : PlanGenerator.Generate(answers, ExerciseCatalog.Current);
        var loads = SideBySide.Loads(PlanKinds.Of(answers.Split, body.Kind?.Trim(), before?.Kind), workouts, ExerciseCatalog.Current, TrainingNumbers.Current.SideBySide);
        return Results.Ok(new PlanPreview(
            answers.Split, answers.EaseIn, answers.WarmUp, answers.CoolDown, PlanRules.BlockWeeks, workouts,
            [.. workouts.Select(item => loads.TryGetValue(item.Id, out var load) ? load.Load : WorkoutLoads.None)],
            before is not null && !PlanKinds.Scratch(before.Kind) ? await TurnsWithAsync(db, before, answers.Split, workouts, cancellationToken) : null));
    }

    /// <summary>Whose turn it would be once <paramref name="plan"/>, read only to be shown, is saved with these workouts.</summary>
    private static async Task<PlanTurnsView> TurnsWithAsync(
        AppDbContext db, TrainingPlan plan, string split, IReadOnlyList<PlanWorkout> workouts, CancellationToken cancellationToken)
    {
        var had = PlanWorkouts.Parse(plan.Workouts);
        plan.TurnOrder = PlanRecord.OrderWith(plan, had, [.. workouts.Select(item => item.Id)], PlanGenerator.Listed(split, had, workouts));
        plan.Workouts = PlanWorkouts.Serialize(workouts);
        plan.Split = split;
        return View(await PlanTurns.ReadAsync(db, plan, cancellationToken));
    }

    private static PlanTurnsView View(PlanTurns turns) => new(turns.Order, turns.Last, turns.Instead);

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

        // Cardio and Mobility are made from scratch: a name, the days and a workout a day, no other answers.
        if (PlanKinds.Scratch(body.Kind?.Trim()))
        {
            return await PutScratchAsync(principal, body, db, users, clock, clientToday, cancellationToken);
        }

        var (answers, error) = PlanRules.Check(body);
        if (answers is null)
        {
            return ApiResults.Error(error!);
        }

        await users.UpsertAsync(principal, cancellationToken);
        var userId = Caller.Id(principal);
        var now = clock.GetUtcNow();
        var actives = await db.TrainingPlans.Active().Where(row => row.UserId == userId).ToListAsync(cancellationToken);
        // The plan the answers change: the one asked for, none for Add, or the first (an app from before several plans).
        var active = body.PlanId is { } planId ? actives.FirstOrDefault(row => row.Id == planId)
            : body.Add == true ? null : PlanKinds.Ordered(actives).FirstOrDefault();
        if (body.PlanId is not null && active is null)
        {
            return Results.NotFound();
        }

        // A Cardio or Mobility plan changes only from its own setup.
        if (active is not null && PlanKinds.Scratch(active.Kind))
        {
            return ApiResults.Error(NotScratch);
        }

        var startOver = active is not null && body.StartOver == true;
        IReadOnlyList<LiftTry> tries = active is null ? [] : await LiftTryEndpoints.RunningAsync(db, active, cancellationToken);
        var (workouts, running) = WorkoutsFor(active, tries, answers, body.LighterWeek, startOver);
        if (running is null)
        {
            await LiftTryEndpoints.OverAsync(db, active!, newSplit: active!.Split != answers.Split, cancellationToken);
        }
        else
        {
            foreach (var (row, changes) in tries.Zip(running))
            {
                row.Changes = changes.Serialize();
            }
        }

        var plan = await PlanSaves.SaveAsync(
            db,
            userId,
            new PlanSave(
                answers,
                PlanKinds.Of(answers.Split, body.Kind?.Trim(), active?.Kind),
                workouts,
                actives,
                active,
                startOver,
                body.LighterWeek),
            clientToday,
            now,
            cancellationToken);
        return Results.Json(await ViewAsync(db, plan, clock, cancellationToken), statusCode: plan == active ? StatusCodes.Status200OK : StatusCodes.Status201Created);
    }

    /// <summary>
    /// The workouts a save of these answers gives the plan: <paramref name="before"/>'s, kept through a change that
    /// keeps them, or made again (new ones with none, or starting over). The preview of a change shows these too, so
    /// Update plan shows what saving does. <paramref name="tries"/> are the plan's open ones, and <c>Running</c> what each
    /// did to these workouts: null when they were made again, where nothing is tried.
    /// </summary>
    private static (IReadOnlyList<PlanWorkout> Workouts, IReadOnlyList<TryChanges>? Running) WorkoutsFor(
        TrainingPlan? before, IReadOnlyList<LiftTry> tries, PlanAnswers answers, bool? lighterWeek, bool startOver)
    {
        // The same split keeps its workout ids, so the sequence and the block carry on after a change.
        // Your own plan keeps the workouts you made; a generated one is made again from the answers.
        var current = PlanWorkouts.Parse(before?.Workouts);
        var keep = before is not null && before.Split == answers.Split && !startOver ? current.Select(item => item.Id).ToList() : null;
        // Turning the lighter week on or off is a setting: the workouts stay as they are.
        var lighterOnly = before is not null && lighterWeek is { } lighter && lighter != before.LighterWeek && PlanRules.Unchanged(PlanRules.AnswersOf(before), answers);
        var library = ExerciseCatalog.Current;
        var yours = answers.Split == Splits.Custom && before?.Split == Splits.Custom;
        var kept = before is not null && PlanRules.OnlyKeptChanged(PlanRules.AnswersOf(before), answers);
        var same = before is not null && PlanRules.SameExercises(PlanRules.AnswersOf(before), answers);
        // Kept workouts get their warm-up and cool-down made again, as the answers now ask. Switching only those
        // keeps the workouts as they are, edits and all.
        // Priorities change only the sets and order (Update plan): a workout never edited is made again from the
        // answers, so Balanced gives it back as it was, and an edited one keeps its edits.
        IReadOnlyList<PlanWorkout> Made(IReadOnlyList<PlanWorkout> from)
        {
            // A plan from the library or a share link keeps all its workouts whatever the days: they take turns, as written.
            var made = yours
                ? PlanGenerator.Grown([.. (PlanSources.Taken(before!.Source) ? from : PlanGenerator.KeepCustom(from, answers.Weekdays.Count)).Select(item => Mobility.Attach(item, answers, library))], answers, library, before: same ? from : null)
                : kept
                    ? PlanGenerator.Grown(Kept(from, answers, keep, !PlanRules.SamePriorities(PlanRules.AnswersOf(before!), answers)), answers, library, before: same ? from : null)
                    : PlanGenerator.Generate(answers, library, keep);
            // Workouts made again keep the accessories swapped between blocks, while they still fit the answers.
            made = keep is not null && answers.Split is not (Splits.Custom or Splits.Hyrox) ? AccessorySwaps.Carry(from, made, answers, library) : made;
            // A kept workout keeps its own way to log, its usual time and what it was set to be next to other plans.
            var logs = from.ToDictionary(item => item.Id);
            return [.. made.Select(item => logs.TryGetValue(item.Id, out var was) ? item with { Log = was.Log, SessionMinutes = was.SessionMinutes, Load = was.Load } : item)];
        }

        IReadOnlyList<TryChanges> changes = [.. tries.Select(row => TryChanges.Parse(row.Changes))];
        if (before is null || lighterOnly)
        {
            return (before is null ? Made(current) : current, changes);
        }

        var were = PlanRules.AnswersOf(before);
        if (yours || kept)
        {
            return same ? (Made(current), changes)
                : LiftTries.WithoutTries(current, changes, were, answers, library, from => AccessorySwaps.WithoutSwaps(from, were, answers, library, Made));
        }

        // Starting over leaves the tries with the plan that ends.
        return (Made(LiftTries.AllOut(current, changes, were, library).Workouts), startOver ? changes : null);
    }

    /// <summary>
    /// The workouts kept through a change of warm-up, cool-down or priorities, their warm-ups made again. When the
    /// priorities changed, one never edited comes from the answers again, in its first order.
    /// </summary>
    private static IReadOnlyList<PlanWorkout> Kept(IReadOnlyList<PlanWorkout> current, PlanAnswers answers, IReadOnlyList<Guid>? keep, bool remake)
    {
        var library = ExerciseCatalog.Current;
        var made = remake ? PlanGenerator.Generate(answers, library, keep).ToDictionary(item => item.Id) : [];
        return [.. current.Select(item => !item.Edited && made.TryGetValue(item.Id, out var fresh) ? fresh with { Name = item.Name } : Mobility.Attach(item, answers, library))];
    }

    public const string NotScratch = "A Cardio or Mobility plan changes from its own setup: its name, days and workouts.";

    /// <summary>
    /// A Cardio or Mobility plan, new (Add a plan → Start from scratch) or changed (Edit plan) (docs/training.md,
    /// Cardio and Mobility plans): its name, days, a workout a day with a name and usual time, and what it logs. No
    /// blocks: the lighter week and Ease in are off. An active plan of its kind ends, replaced, as any new plan's.
    /// </summary>
    private static async Task<IResult> PutScratchAsync(
        ClaimsPrincipal principal,
        PlanRequest body,
        AppDbContext db,
        UserDirectory users,
        TimeProvider clock,
        DateOnly clientToday,
        CancellationToken cancellationToken)
    {
        var (answers, error) = ScratchPlans.Check(body);
        if (answers is null)
        {
            return ApiResults.Error(error!);
        }

        await users.UpsertAsync(principal, cancellationToken);
        var userId = Caller.Id(principal);
        var now = clock.GetUtcNow();
        var actives = await db.TrainingPlans.Active().Where(row => row.UserId == userId).ToListAsync(cancellationToken);
        var active = body.PlanId is { } planId ? actives.FirstOrDefault(row => row.Id == planId) : null;
        if (body.PlanId is not null && active is null)
        {
            return Results.NotFound();
        }

        // Edit plan keeps the kind: a Cardio plan stays one.
        if (active is not null && active.Kind != answers.Kind)
        {
            return ApiResults.Error(NotScratch);
        }

        var ended = actives.Where(row => row != active && row.Kind == answers.Kind).ToList();
        foreach (var other in ended)
        {
            PlanRecord.End(db, other, PlanEndReasons.Replaced, clientToday, now);
        }

        await db.SaveChangesAsync(cancellationToken);

        // The kit it holds a Mobility plan's stretches to: Your training's, or the setup's defaults before there is one.
        var profile = await db.Profiles.AsNoTracking().FirstOrDefaultAsync(row => row.UserId == userId, cancellationToken);
        var training = profile is null ? null : TrainingSettings.Of(profile);
        var plan = active;
        var created = plan is null;
        if (plan is null)
        {
            plan = new TrainingPlan
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                StartDate = clientToday,
                CreatedAt = now,
                Kind = answers.Kind,
                Source = PlanSources.Own,
                Goal = PlanGoals.Fitness,
                Split = Splits.Custom,
                Experience = training?.Experience ?? Experience.Some,
                Equipment = [.. training?.Equipment ?? [EquipmentPresets.Bodyweight]],
                GoEasy = [.. training?.GoEasy ?? []],
                Main = SideBySide.TakesMain(actives, ended),
            };
            db.TrainingPlans.Add(plan);
        }

        // A written Cardio plan's workouts keep their weeks unless given their own time.
        var before = PlanWorkouts.Parse(plan.Workouts);
        var workouts = RunWeeks.Kept(before, ScratchPlans.Workouts(answers, before, plan.Experience, plan.GoEasy, ExerciseCatalog.Current));
        plan.Name = answers.Name;
        plan.FirstDay = ScratchPlans.FirstDay(answers, plan, workouts);
        var daysWere = plan.Weekdays.Length;
        plan.Weekdays = [.. answers.Weekdays];
        plan.Minutes = ScratchPlans.Minutes(answers);
        plan.EaseIn = false;
        plan.WarmUp = false;
        plan.CoolDown = false;
        plan.BlockWeeks = PlanRules.BlockWeeks;
        plan.LighterWeek = false;
        // A workout whose own way is now the plan's follows the plan again.
        plan.Log = answers.Log;
        plan.Workouts = PlanWorkouts.Serialize([.. workouts.Select(item => item.Log == answers.Log ? item with { Log = null } : item)]);
        plan.UpdatedAt = now;
        var next = await PlanRecord.CarryOnAsync(db, plan, before, daysWere, cancellationToken, ScratchPlans.Listed(answers, workouts));
        await PlanRecord.SnapshotAsync(db, plan, PlanVersionReasons.Answers, clientToday, next, now, cancellationToken);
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
        // The active plan holding the workout: workout ids are unique across plans.
        var plan = (await db.TrainingPlans.Active().Where(row => row.UserId == userId).ToListAsync(cancellationToken))
            .FirstOrDefault(row => PlanWorkouts.Parse(row.Workouts).Any(item => item.Id == id));
        var workouts = plan is null ? [] : PlanWorkouts.Parse(plan.Workouts).ToList();
        var index = workouts.FindIndex(item => item.Id == id);
        if (plan is null || index < 0)
        {
            return Results.NotFound();
        }

        var scratch = PlanKinds.Scratch(plan.Kind);
        var (exercises, error) = PlanEdits.Check(body, ExerciseCatalog.Current, scratch);
        if (exercises is null)
        {
            return ApiResults.Error(error!);
        }

        var (name, nameError) = PlanEdits.CheckName(body.Name, workouts[index].Name);
        if (name is null)
        {
            return ApiResults.Error(nameError!);
        }

        var (log, logError) = PlanEdits.CheckLog(body.Log, workouts[index].Log, plan.Log);
        if (logError is not null)
        {
            return ApiResults.Error(logError);
        }

        if (body.SessionMinutes is < PlanEdits.MinSessionMinutes or > PlanEdits.MaxSessionMinutes)
        {
            return ApiResults.Error(PlanEdits.BadSessionMinutes);
        }

        // Its warm-up and cool-down follow the new exercises; its own time stops a written Cardio plan's weeks.
        var answers = PlanRules.AnswersOf(plan);
        var was = workouts[index];
        workouts[index] = Mobility.Attach(
            workouts[index] with
            {
                Name = name,
                Exercises = AccessorySwaps.Kept(exercises, was.Exercises),
                // A Cardio or Mobility workout with no exercises takes its usual time.
                Minutes = scratch && exercises.Count == 0 ? body.SessionMinutes ?? workouts[index].SessionMinutes ?? workouts[index].Minutes : PlanGenerator.Minutes(exercises, plan.Minutes),
                Edited = true,
                Log = log,
                SessionMinutes = body.SessionMinutes ?? workouts[index].SessionMinutes,
            },
            answers,
            ExerciseCatalog.Current);
        workouts[index] = RunWeeks.Kept([was], [workouts[index]])[0];
        // The priorities' sets are worked out again with the edit, over the whole plan. The exercises stay as saved.
        plan.Workouts = PlanWorkouts.Serialize(scratch ? workouts : PlanGenerator.Grown(workouts, answers, ExerciseCatalog.Current, before: PlanWorkouts.Parse(plan.Workouts)));
        plan.UpdatedAt = clock.GetUtcNow();
        await LiftTryEndpoints.EditedByHandAsync(db, plan, id, cancellationToken);
        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        await PlanRecord.SnapshotAsync(db, plan, PlanVersionReasons.Workout, today, await NextPositionAsync(db, plan, cancellationToken), plan.UpdatedAt, cancellationToken, id);
        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(await ViewAsync(db, plan, clock, cancellationToken));
    }

    /// <summary>
    /// What the plan logs by default, every set or just the session (docs/training.md, Logging and links). A workout
    /// whose own way is now the plan's follows the plan again. A new version, as any change to the plan.
    /// </summary>
    private static async Task<IResult> PutLog(
        ClaimsPrincipal principal,
        PlanLogRequest body,
        Guid? planId,
        AppDbContext db,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (!PlanEdits.IsLog(body.Log))
        {
            return ApiResults.Error(PlanEdits.UnknownLog);
        }

        var userId = Caller.Id(principal);
        var plan = await ActiveAsync(db, userId, planId, cancellationToken);
        if (plan is null)
        {
            return Results.NotFound();
        }

        if (plan.Log == body.Log)
        {
            return Results.Ok(await ViewAsync(db, plan, clock, cancellationToken));
        }

        plan.Log = body.Log!;
        plan.Workouts = PlanWorkouts.Serialize(PlanWorkouts.Parse(plan.Workouts).Select(item => item.Log == plan.Log ? item with { Log = null } : item).ToList());
        plan.UpdatedAt = clock.GetUtcNow();
        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        await PlanRecord.SnapshotAsync(db, plan, PlanVersionReasons.Answers, today, await NextPositionAsync(db, plan, cancellationToken), plan.UpdatedAt, cancellationToken);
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
        Guid? planId,
        AppDbContext db,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var plan = await ActiveAsync(db, userId, planId, cancellationToken);
        if (plan is null)
        {
            return Results.NotFound();
        }

        var last = await LastPositionAsync(db, plan, cancellationToken);
        if (body.Position <= (last ?? -1))
        {
            return ApiResults.Error(LighterDone);
        }

        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        await PlanRecord.StartLighterAsync(db, plan, body.Position, last, today, clock.GetUtcNow(), cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(await ViewAsync(db, plan, clock, cancellationToken));
    }

    /// <summary>Undo Go lighter, before a workout of the lighter week is done or skipped. 409 once one is.</summary>
    private static async Task<IResult> DeleteLighter(ClaimsPrincipal principal, Guid? planId, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var plan = await ActiveAsync(db, userId, planId, cancellationToken);
        if (plan is null)
        {
            return Results.NotFound();
        }

        if (plan.LastLighter <= await LastPositionAsync(db, plan, cancellationToken))
        {
            return Results.Json(new { error = LighterBegun }, statusCode: StatusCodes.Status409Conflict);
        }

        await UndoLighterAsync(db, plan, clock.GetUtcNow(), cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(await ViewAsync(db, plan, clock, cancellationToken));
    }

    /// <summary>The plan's last lighter week, not begun, undone from the plan itself, with a try that asked for it. Saved by the caller.</summary>
    private static async Task UndoLighterAsync(AppDbContext db, TrainingPlan plan, DateTimeOffset now, CancellationToken cancellationToken)
    {
        if (plan.LastLighter is { } undone)
        {
            await LiftTryEndpoints.LighterUndoneAsync(db, plan, undone, now, cancellationToken);
            await PlanRecord.DropLighterAsync(db, plan, now, cancellationToken);
        }
    }

    /// <summary>
    /// Back after a break, how to go on (<see cref="PlanReturns"/>). Start the block again gives the workouts new ids,
    /// so the sequence starts at the first one in week 1, and turns Ease in on; Pick up where you left changes nothing.
    /// Either way the question isn't asked again for this break. Answered again before the first workout back, the
    /// first answer is undone. 409 with no break to come back from.
    /// </summary>
    private static async Task<IResult> PutReturn(ClaimsPrincipal principal, PlanReturnRequest body, Guid? planId, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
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
        var plan = await ActiveAsync(db, userId, planId, cancellationToken);
        if (plan is null)
        {
            return Results.NotFound();
        }

        var (back, today) = await BackAsync(db, plan, clock, cancellationToken);
        if (back is null)
        {
            return Results.Json(new { error = PlanReturns.NotAway }, statusCode: StatusCodes.Status409Conflict);
        }

        await UndoReturnAsync(db, plan, back, today, clock.GetUtcNow(), cancellationToken);
        if (choice == PlanReturns.Again)
        {
            var workouts = PlanWorkouts.Parse(plan.Workouts);
            var renewed = PlanReturns.Renewed(workouts);
            await LiftTryEndpoints.FollowAsync(db, plan, workouts, renewed, startsAgain: true, cancellationToken);
            plan.ReturnUndo = PlanReturns.Undo.Of(plan, workouts, renewed).Serialize();
            plan.Workouts = PlanWorkouts.Serialize(renewed);
            plan.EaseIn = true;
            await PlanRecord.RestartAsync(db, plan, cancellationToken);
        }

        plan.ReturnOn = today;
        plan.ReturnChoice = choice;
        plan.UpdatedAt = clock.GetUtcNow();
        db.TrainingPlanEvents.Add(PlanRecord.Event(plan, PlanEventKinds.Return, today, plan.UpdatedAt, detail: choice));
        await PlanRecord.SnapshotAsync(db, plan, choice == PlanReturns.Again ? PlanVersionReasons.Return : PlanVersionReasons.Undo, today, await NextPositionAsync(db, plan, cancellationToken), plan.UpdatedAt, cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(await ViewAsync(db, plan, clock, cancellationToken));
    }

    /// <summary>Change, before the first workout back: the answer is undone and Up next asks again.</summary>
    private static async Task<IResult> DeleteReturn(ClaimsPrincipal principal, Guid? planId, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var plan = await ActiveAsync(db, userId, planId, cancellationToken);
        if (plan is null)
        {
            return Results.NotFound();
        }

        var (back, today) = await BackAsync(db, plan, clock, cancellationToken);
        if (back is null)
        {
            return Results.Json(new { error = PlanReturns.NotAway }, statusCode: StatusCodes.Status409Conflict);
        }

        await UndoReturnAsync(db, plan, back, today, clock.GetUtcNow(), cancellationToken);
        plan.ReturnOn = null;
        plan.ReturnChoice = null;
        plan.UpdatedAt = clock.GetUtcNow();
        await PlanRecord.SnapshotAsync(db, plan, PlanVersionReasons.Undo, today, await NextPositionAsync(db, plan, cancellationToken), plan.UpdatedAt, cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(await ViewAsync(db, plan, clock, cancellationToken));
    }

    /// <summary>
    /// Puts back what Start the block again replaced, when that was this break's answer. The answer it undoes leaves
    /// the history's events; the versions stay, with one more for what's back.
    /// </summary>
    private static async Task UndoReturnAsync(AppDbContext db, TrainingPlan plan, PlanBack back, DateOnly today, DateTimeOffset now, CancellationToken cancellationToken)
    {
        if (back.Choice == PlanReturns.Again && PlanReturns.Undo.Parse(plan.ReturnUndo) is { } undo)
        {
            plan.EaseIn = undo.EaseIn;
            var workouts = PlanWorkouts.Parse(plan.Workouts);
            if (PlanReturns.Restored(workouts, PlanTurns.OrderOf(plan), undo) is { } restored)
            {
                // Every lighter week asked for since belongs to the sequence that goes.
                while (plan.LastLighter is not null)
                {
                    await UndoLighterAsync(db, plan, now, cancellationToken);
                }

                // So does a workout skipped since: like an extra, it's in no block.
                var going = PlanTurns.OrderOf(plan).Select(id => (Guid?)id).ToList();
                await db.WorkoutSessions
                    .Where(row => row.UserId == plan.UserId && row.PlanId == plan.Id && going.Contains(row.PlanWorkoutId))
                    .ExecuteUpdateAsync(set => set.SetProperty(row => row.PlanBlock, (int?)null).SetProperty(row => row.PlanWeek, (int?)null), cancellationToken);
                await LiftTryEndpoints.FollowAsync(db, plan, workouts, restored.Workouts, startsAgain: false, cancellationToken);
                plan.Workouts = PlanWorkouts.Serialize(restored.Workouts);
                plan.LighterPlaces = undo.LighterPlaces ?? [];
                plan.BlocksBefore = undo.BlocksBefore;
                plan.TurnOrder = restored.TurnOrder;
                plan.PastDays = PlanRecord.Changed(
                    undo.PastDays ?? [], await NextPositionAsync(db, plan, cancellationToken), undo.Days ?? plan.Weekdays.Length, plan.Weekdays.Length);
                await PlanRecord.StampAgainAsync(db, plan, cancellationToken);
                await BlockReviews.ForgetRunningAsync(db, plan, today, cancellationToken);
            }
        }

        if (back.Choice is not null && plan.ReturnOn is { } answered)
        {
            await db.TrainingPlanEvents.Where(row => row.PlanId == plan.Id && row.Kind == PlanEventKinds.Return && row.On == answered).ExecuteDeleteAsync(cancellationToken);
        }

        plan.ReturnUndo = null;
    }

    /// <summary>The break the plan asks about, if any (<see cref="PlanReturns.AwayDays"/>), and the person's today.</summary>
    private static async Task<(PlanBack? Back, DateOnly Today)> BackAsync(AppDbContext db, TrainingPlan plan, TimeProvider clock, CancellationToken cancellationToken)
    {
        var today = await ProgressEndpoints.TodayAsync(plan.UserId, db, clock, cancellationToken);
        // A Cardio or Mobility plan has no block to start again: it carries on from its next workout.
        if (PlanKinds.Scratch(plan.Kind))
        {
            return (null, today);
        }

        var last = await db.WorkoutSessions.AsNoTracking()
            .Where(row => row.UserId == plan.UserId && row.Status == WorkoutStatuses.Done && row.LocalDate <= today)
            .MaxAsync(row => (DateOnly?)row.LocalDate, cancellationToken);
        if (PlanReturns.AwayDays(last, plan.StartDate, today, TrainingNumbers.Current.EaseBack) is not { } days)
        {
            return (null, today);
        }

        var life = await LifeCalendar.ReadAsync(db, plan.UserId, cancellationToken);
        var told = PlanReturns.Told(days, life.Told(last!.Value.AddDays(1), today.AddDays(-1)), TrainingNumbers.Current.EaseBack);
        return (new PlanBack(days, last.Value, PlanReturns.ChoiceFor(plan.ReturnOn, plan.ReturnChoice, last.Value), told), today);
    }

    public const string LighterDone = "That workout is already done or skipped.";
    public const string LighterBegun = "The lighter week has begun: a workout from it is done or skipped.";

    public const string StillActive = "End the plan first: only a past plan can be deleted.";

    /// <summary>
    /// Ends a plan (?planId=, else the first). It stays under Past plans with its history, and workouts done from it
    /// stay too. The other plans carry on.
    /// </summary>
    private static async Task<IResult> Delete(ClaimsPrincipal principal, Guid? planId, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        if (await ActiveAsync(db, userId, planId, cancellationToken) is { } plan)
        {
            var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
            PlanRecord.End(db, plan, PlanEndReasons.Stopped, today, clock.GetUtcNow());
            await db.SaveChangesAsync(cancellationToken);
        }

        return Results.NoContent();
    }

    /// <summary>Past plans: the ended ones, latest first, with how much was done and skipped from each and what replaced it.</summary>
    private static async Task<IResult> Past(ClaimsPrincipal principal, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var plans = await db.TrainingPlans.AsNoTracking()
            .Where(row => row.UserId == userId && row.Status == PlanStatuses.Ended)
            .OrderByDescending(row => row.EndedOn).ThenByDescending(row => row.UpdatedAt)
            .Select(row => new
            {
                Plan = row,
                Done = db.WorkoutSessions.Count(session => session.UserId == userId && session.PlanId == row.Id && session.Status == WorkoutStatuses.Done),
                Skipped = db.WorkoutSessions.Count(session => session.UserId == userId && session.PlanId == row.Id && session.Status == WorkoutStatuses.Skipped),
                Versions = db.TrainingPlanVersions.Count(version => version.PlanId == row.Id),
            })
            .ToListAsync(cancellationToken);
        // The plan that replaced one is the first of its kind made once it ended (both are saved with the same moment).
        var made = await db.TrainingPlans.AsNoTracking()
            .Where(row => row.UserId == userId)
            .OrderBy(row => row.CreatedAt)
            .Select(row => new { row.Id, row.Name, row.Split, row.Kind, row.CreatedAt })
            .ToListAsync(cancellationToken);
        PlanName? ReplacedBy(TrainingPlan plan) => plan.EndReason != PlanEndReasons.Replaced
            ? null
            : made.FirstOrDefault(row => row.Id != plan.Id && row.Kind == plan.Kind && row.CreatedAt >= plan.UpdatedAt) is { } next ? new PlanName(next.Name, next.Split) : null;
        var shares = await PlanShares.LiveAsync(db, [.. plans.Select(row => row.Plan.Id)], cancellationToken);
        return Results.Ok(plans.Select(row => new PastPlanView(
            row.Plan.Id, row.Plan.Name, row.Plan.Kind, row.Plan.Split, row.Plan.Goal, row.Plan.Weekdays, row.Plan.Minutes, row.Plan.StartDate,
            row.Plan.EndedOn, row.Plan.EndReason, row.Done, row.Versions, row.Skipped, ReplacedBy(row.Plan), shares.GetValueOrDefault(row.Plan.Id))).ToList());
    }

    /// <summary>
    /// Every plan's blocks for the plan row under the charts (docs/training.md → Plans on the charts): the plans with a
    /// workout done or skipped from them, oldest first, each block with its dates, its counts and once it's over its
    /// verdict. A plan saved and never used has no blocks, so it isn't listed.
    /// </summary>
    private static async Task<IResult> Blocks(ClaimsPrincipal principal, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var used = await db.WorkoutSessions.AsNoTracking()
            .Where(row => row.UserId == userId && row.PlanId != null)
            .Select(row => row.PlanId!.Value)
            .Distinct()
            .ToListAsync(cancellationToken);
        var plans = await db.TrainingPlans.AsNoTracking()
            .Where(row => row.UserId == userId && used.Contains(row.Id))
            .OrderBy(row => row.StartDate).ThenBy(row => row.CreatedAt)
            .ToListAsync(cancellationToken);
        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        var views = new List<PlanBlocksView>();
        foreach (var plan in plans)
        {
            var blocks = await BlockReviews.ViewsAsync(db, plan, await BlockReviews.ReadAsync(db, plan, cancellationToken), today, cancellationToken);
            if (blocks.Count > 0)
            {
                views.Add(new PlanBlocksView(plan.Id, plan.Name, plan.Kind, plan.Split, plan.Status, plan.Main, plan.StartDate, plan.EndedOn, blocks));
            }
        }

        return Results.Ok(views);
    }

    /// <summary>
    /// A plan as a record (docs/training.md, Plan history): its versions with what each held, its events, its blocks
    /// as they went, and the workouts done or skipped from it with their stamps. Active or ended. 404 if not theirs.
    /// </summary>
    private static async Task<IResult> History(Guid id, ClaimsPrincipal principal, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var plan = await db.TrainingPlans.AsNoTracking().FirstOrDefaultAsync(row => row.Id == id && row.UserId == userId, cancellationToken);
        if (plan is null)
        {
            return Results.NotFound();
        }

        var versions = await db.TrainingPlanVersions.AsNoTracking()
            .Where(row => row.PlanId == id && row.UserId == userId)
            .OrderBy(row => row.Number)
            .ToListAsync(cancellationToken);
        var events = await db.TrainingPlanEvents.AsNoTracking()
            .Where(row => row.PlanId == id && row.UserId == userId)
            .OrderBy(row => row.On).ThenBy(row => row.CreatedAt)
            .ToListAsync(cancellationToken);
        var sessions = await db.WorkoutSessions.AsNoTracking()
            .Where(row => row.UserId == userId && row.PlanId == id)
            .OrderBy(row => row.LocalDate).ThenBy(row => row.SequencePosition)
            .Select(row => new PlanSessionView(row.Id, row.LocalDate, row.Name, row.Status, row.PlanWorkoutId, row.SequencePosition, row.PlanVersion, row.PlanBlock, row.PlanWeek))
            .ToListAsync(cancellationToken);
        // A block that's over carries its review's verdict; a Cardio or Mobility plan's are its six weeks at a time.
        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        var data = await BlockReviews.ReadAsync(db, plan, cancellationToken);
        var blocks = await BlockReviews.ViewsAsync(db, plan, data, today, cancellationToken);

        PlanEventView EventView(TrainingPlanEvent row)
        {
            var start = data.Lighter.TryGetValue(row.Id, out var lighter) ? data.StartOf(lighter) : null;
            return new(row.Kind, row.On, row.Position, row.Detail, start?.Block, start?.Week);
        }

        return Results.Ok(new PlanHistoryView(
            plan.Id,
            plan.Name,
            plan.Kind,
            plan.Split,
            plan.Source,
            plan.Status,
            plan.StartDate,
            plan.EndedOn,
            plan.EndReason,
            [.. versions.Select(row => new PlanVersionView(row.Number, row.FromDate, row.FromPosition, row.Reason, row.WorkoutId, PlanRecord.Parse(row.Content)))],
            // A lighter week that never began isn't in the data, and leaves the history.
            [.. events.Where(row => row.Kind != PlanEventKinds.Lighter || data.Lighter.ContainsKey(row.Id)).Select(EventView)],
            blocks,
            sessions,
            (await RunWeeks.ReadAsync(db, plan, PlanWorkouts.Parse(plan.Workouts), cancellationToken))?.Log,
            plan.FirstDay));
    }

    /// <summary>
    /// A block's review (docs/training.md → Block review): did it work, against its plan, with body and food. For a
    /// Cardio or Mobility plan the block is its six weeks (<see cref="PeriodReviewView"/>). 404 if the plan isn't
    /// theirs or the block has no workouts done; 409 for a block not over yet. Reading it changes nothing; PUT marks it
    /// opened.
    /// </summary>
    private static async Task<IResult> Review(Guid id, int block, ClaimsPrincipal principal, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var plan = await db.TrainingPlans.AsNoTracking().FirstOrDefaultAsync(row => row.Id == id && row.UserId == userId, cancellationToken);
        if (plan is null)
        {
            return Results.NotFound();
        }

        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        var data = await BlockReviews.ReadAsync(db, plan, cancellationToken);
        if (PlanKinds.Scratch(plan.Kind))
        {
            var periods = await BlockReviews.ReadPeriodsAsync(db, plan, data, today, cancellationToken);
            var period = periods.Facts.FirstOrDefault(item => item.Period == block);
            if (period is null || period.Done == 0)
            {
                return Results.NotFound();
            }

            if (!period.Over)
            {
                return Results.Json(new { error = BlockReviews.NotOver }, statusCode: StatusCodes.Status409Conflict);
            }

            return Results.Ok((await BlockReviews.PeriodReviewsAsync(db, plan, periods, data.Answers, [period], today, cancellationToken))[0]);
        }

        if (BlockReviews.FactsOf(plan, data, block, today) is not { } facts)
        {
            return Results.NotFound();
        }

        if (!facts.Over)
        {
            return Results.Json(new { error = BlockReviews.NotOver }, statusCode: StatusCodes.Status409Conflict);
        }

        var review = (await BlockReviews.ReviewsAsync(db, plan, data, [facts], today, cancellationToken))[0];
        return Results.Ok(review with { Swaps = await BlockReviews.SwapsAsync(db, plan, data, block, today, cancellationToken) });
    }

    /// <summary>
    /// Answers a block's accessory swaps for the next block (docs/training.md → Plans that grow, Swaps): the ones
    /// listed are made, none keeps every exercise, and a second answer replaces the first. A new plan version when the
    /// workouts change. 404 if the plan isn't theirs, active and a Gym plan from a split, or the block has no workouts
    /// done; 409 for a block not over, or once the next block has begun; 400 for a swap not offered.
    /// </summary>
    private static Task<IResult> PutSwaps(Guid id, int block, SwapsRequest body, ClaimsPrincipal principal, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken) =>
        AnswerSwapsAsync(id, block, body.Swap ?? [], principal, db, clock, cancellationToken);

    /// <summary>Undo: the block's swaps undone and its answer gone, so the review asks again. Same errors as PUT.</summary>
    private static Task<IResult> DeleteSwaps(Guid id, int block, ClaimsPrincipal principal, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken) =>
        AnswerSwapsAsync(id, block, null, principal, db, clock, cancellationToken);

    private static async Task<IResult> AnswerSwapsAsync(Guid id, int block, IReadOnlyList<SwapPick>? picks, ClaimsPrincipal principal, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var plan = await db.TrainingPlans.Active().FirstOrDefaultAsync(row => row.Id == id && row.UserId == userId, cancellationToken);
        if (plan is null || !AccessorySwaps.Applies(plan))
        {
            return Results.NotFound();
        }

        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        var data = await BlockReviews.ReadAsync(db, plan, cancellationToken);
        if (BlockReviews.FactsOf(plan, data, block, today) is not { } facts)
        {
            return Results.NotFound();
        }

        if (!facts.Over)
        {
            return Results.Json(new { error = BlockReviews.NotOver }, statusCode: StatusCodes.Status409Conflict);
        }

        if (!BlockReviews.SwapsOpen(data, block))
        {
            return Results.Json(new { error = AccessorySwaps.Started(block + 1) }, statusCode: StatusCodes.Status409Conflict);
        }

        var now = clock.GetUtcNow();
        var error = await BlockReviews.AnswerSwapsAsync(db, plan, block, picks, today, now, await NextPositionAsync(db, plan, cancellationToken), cancellationToken);
        if (error is not null)
        {
            return ApiResults.Error(error);
        }

        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(new
        {
            swaps = await BlockReviews.SwapsAsync(db, plan, data, block, today, cancellationToken),
            plan = await ViewAsync(db, plan, clock, cancellationToken),
        });
    }

    /// <summary>
    /// Marks a block's review opened, so Up next stops offering it, with "How was this block?"'s answer when given
    /// (1, 5 or 10; kept for later steps to read). Same 404 and 409 as reading it; 400 for another answer.
    /// </summary>
    private static async Task<IResult> PutReview(Guid id, int block, BlockReviewRequest body, ClaimsPrincipal principal, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (!ReviewAnswers.Valid(body.Answer))
        {
            return ApiResults.Error(BlockReviews.BadAnswer);
        }

        var userId = Caller.Id(principal);
        var plan = await db.TrainingPlans.AsNoTracking().FirstOrDefaultAsync(row => row.Id == id && row.UserId == userId, cancellationToken);
        if (plan is null)
        {
            return Results.NotFound();
        }

        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        var data = await BlockReviews.ReadAsync(db, plan, cancellationToken);
        var (exists, over) = (false, false);
        if (PlanKinds.Scratch(plan.Kind))
        {
            var period = (await BlockReviews.ReadPeriodsAsync(db, plan, data, today, cancellationToken)).Facts.FirstOrDefault(item => item.Period == block);
            (exists, over) = (period is { Done: > 0 }, period?.Over == true);
        }
        else if (BlockReviews.FactsOf(plan, data, block, today) is { } facts)
        {
            (exists, over) = (true, facts.Over);
        }

        if (!exists)
        {
            return Results.NotFound();
        }

        if (!over)
        {
            return Results.Json(new { error = BlockReviews.NotOver }, statusCode: StatusCodes.Status409Conflict);
        }

        await BlockReviews.MarkAsync(db, plan, block, body.Answer, today, clock.GetUtcNow(), cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(new { block, answer = body.Answer ?? data.Answers.GetValueOrDefault(block) });
    }

    public const string NotPast = "Only a past plan can be used again.";

    /// <summary>
    /// Use again: a past plan's last version becomes a new active plan from today, its workouts with new ids so the
    /// sequence starts at the first one, or at <paramref name="first"/> when their days are the person's own
    /// (<see cref="ScratchPlans.From"/>). An active plan of its kind ends, replaced. 404 if not theirs; 409 if it's
    /// the active plan.
    /// </summary>
    private static async Task<IResult> Again(Guid id, Guid? first, ClaimsPrincipal principal, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var past = await db.TrainingPlans.AsNoTracking().FirstOrDefaultAsync(row => row.Id == id && row.UserId == userId, cancellationToken);
        if (past is null)
        {
            return Results.NotFound();
        }

        if (past.Status != PlanStatuses.Ended)
        {
            return Results.Json(new { error = NotPast }, statusCode: StatusCodes.Status409Conflict);
        }

        if (ScratchPlans.From(past, first) is not var (workouts, firstDay))
        {
            return ApiResults.Error(ScratchPlans.BadFirst);
        }

        var now = clock.GetUtcNow();
        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        // One active plan per kind: the one of its kind makes way; the others carry on.
        var actives = await db.TrainingPlans.Active().Where(row => row.UserId == userId).ToListAsync(cancellationToken);
        var ended = actives.Where(row => row.Kind == past.Kind).ToList();
        foreach (var active in ended)
        {
            PlanRecord.End(db, active, PlanEndReasons.Replaced, today, now);
        }

        await db.SaveChangesAsync(cancellationToken);
        var plan = new TrainingPlan
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            Name = past.Name,
            Kind = past.Kind,
            Log = past.Log,
            Source = PlanSources.Again,
            SourcePlanId = past.Id,
            Goal = past.Goal,
            Weekdays = past.Weekdays,
            Minutes = past.Minutes,
            Experience = past.Experience,
            Equipment = past.Equipment,
            GoEasy = past.GoEasy,
            EaseIn = past.EaseIn,
            WarmUp = past.WarmUp,
            CoolDown = past.CoolDown,
            Priorities = past.Priorities,
            Split = past.Split,
            BlockWeeks = past.BlockWeeks,
            LighterWeek = past.LighterWeek,
            StartDate = today,
            Workouts = PlanWorkouts.Serialize(PlanReturns.Renewed(workouts)),
            FirstDay = firstDay,
            CreatedAt = now,
            UpdatedAt = now,
            Main = SideBySide.TakesMain(actives, ended),
        };
        db.TrainingPlans.Add(plan);
        await PlanRecord.SnapshotAsync(db, plan, PlanVersionReasons.Started, today, 0, now, cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Results.Json(await ViewAsync(db, plan, clock, cancellationToken), statusCode: StatusCodes.Status201Created);
    }

    /// <summary>
    /// Deletes a past plan and its history. Workouts done from it stay, without the plan. 404 if not theirs; 409 for
    /// the active plan, which is ended first.
    /// </summary>
    private static async Task<IResult> DeletePast(Guid id, ClaimsPrincipal principal, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var plan = await db.TrainingPlans.FirstOrDefaultAsync(row => row.Id == id && row.UserId == userId, cancellationToken);
        if (plan is null)
        {
            return Results.NotFound();
        }

        if (plan.Status != PlanStatuses.Ended)
        {
            return Results.Json(new { error = StillActive }, statusCode: StatusCodes.Status409Conflict);
        }

        db.TrainingPlans.Remove(plan);
        await db.SaveChangesAsync(cancellationToken);
        return Results.NoContent();
    }

    /// <summary>
    /// The plan with how far its sequence has got and whose turn it is (<see cref="PlanTurns"/>).
    /// </summary>
    internal static async Task<PlanView> ViewAsync(AppDbContext db, TrainingPlan plan, TimeProvider clock, CancellationToken cancellationToken)
    {
        var workouts = PlanWorkouts.Parse(plan.Workouts);
        var turns = await PlanTurns.ReadAsync(db, plan, cancellationToken);
        var last = turns.LastPosition;
        var (back, _) = await BackAsync(db, plan, clock, cancellationToken);
        var version = await db.TrainingPlanVersions.Where(row => row.PlanId == plan.Id).MaxAsync(row => (int?)row.Number, cancellationToken) ?? 0;
        var today = await ProgressEndpoints.TodayAsync(plan.UserId, db, clock, cancellationToken);
        var review = await BlockReviews.DueAsync(db, plan, today, cancellationToken);
        // The steps of the block the next workout is in follow how the block before was answered (Plans that grow).
        // The first after the sequence started again follows none.
        var block = PlanRecord.BlockAt(plan, (last ?? -1) + 1).Block;
        var answered = block == plan.BlocksBefore + 1 ? null : await db.TrainingPlanEvents.AsNoTracking()
            .Where(row => row.UserId == plan.UserId && row.PlanId == plan.Id && row.Kind == ReviewEvents.Review && row.Position == block - 1)
            .Select(row => row.Detail)
            .FirstOrDefaultAsync(cancellationToken);
        // …and the diet: steps hold on a cut and take one more on a gain (Life events), when Growth follows your diet.
        var diet = plan.Priorities.Length == 0 ? null : await BlockReviews.DietAsync(db, plan, block, today, cancellationToken);
        var (stepWeeks, dietEffect) = Growth.DietSteps(Growth.StepWeeks(int.TryParse(answered, out var answer) ? answer : null), diet);
        // Away with what's there and Sore or hurt remake the workouts for a while (Life events); the plan stays as it is.
        var events = (await LifeCalendar.ReadAsync(db, plan.UserId, cancellationToken)).Events;
        var answers = PlanRules.AnswersOf(plan);
        var life = LifeWorkouts.Spans(plan.Kind, answers, workouts, events, today, ExerciseCatalog.Current, TrainingNumbers.Current.Life);
        var eases = LifeWorkouts.Eases(plan.Kind, answers, workouts, events, today, ExerciseCatalog.Current, TrainingNumbers.Current.Life);
        // Plans side by side: the main plan gives way last, and each workout reads as heavy legs, a key run or easy.
        // Each muscle's sets are counted across the plans, and a plan gives sets up to the ones before it.
        var running = SideBySide.InOrder(await db.TrainingPlans.AsNoTracking().Active().Where(row => row.UserId == plan.UserId).ToListAsync(cancellationToken));
        var main = running.FirstOrDefault();
        var across = running.Count < 2 || running.All(row => row.Id != plan.Id) ? null
            : SetsAcross.All(
                [.. running.Select(row => new AcrossPlan(row.Id, row.Weekdays.Length, row.Id == plan.Id ? workouts : PlanWorkouts.Parse(row.Workouts), row.Experience, row.Priorities))],
                ExerciseCatalog.Current).GetValueOrDefault(plan.Id);
        return ToView(plan, workouts, turns, await TrendAsync(db, plan, workouts, clock, cancellationToken), version) with
        {
            Back = back,
            Review = review,
            Priorities = plan.Priorities,
            StepWeeks = stepWeeks,
            Diet = dietEffect,
            Unmet = Growth.Unmet(workouts, plan.Priorities, ExerciseCatalog.Current),
            Life = life,
            LifeEase = eases,
            Library = plan.LibraryId,
            Weeks = (await RunWeeks.ReadAsync(db, plan, workouts, cancellationToken))?.State,
            Share = await PlanShares.LiveAsync(db, plan.Id, cancellationToken),
            Main = main?.Id == plan.Id,
            Loads = SideBySide.Loads(plan.Kind, workouts, ExerciseCatalog.Current, TrainingNumbers.Current.SideBySide),
            Across = across,
        };
    }

    private static Task<int> NextPositionAsync(AppDbContext db, TrainingPlan plan, CancellationToken cancellationToken) =>
        PlanRecord.NextPositionAsync(db, plan, cancellationToken);

    private static Task<int?> LastPositionAsync(AppDbContext db, TrainingPlan plan, CancellationToken cancellationToken) =>
        PlanRecord.LastPositionAsync(db, plan, cancellationToken);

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

    private static PlanView ToView(TrainingPlan plan, IReadOnlyList<PlanWorkout> workouts, PlanTurns turns, LiftTrend lifts, int version) => new(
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
        turns.LastPosition,
        PlanWorkouts.Kinds(workouts, ExerciseCatalog.Current),
        plan.LighterWeek,
        plan.LighterPlaces,
        plan.BlocksBefore,
        plan.PastDays,
        View(turns),
        lifts,
        plan.Kind,
        plan.Log,
        plan.Source,
        plan.Name,
        version);
}
