using System.Security.Claims;
using GymBro.Api.Data;
using GymBro.Api.Training;
using GymBro.Api.Users;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Endpoints;

/// <summary>The plan library: every written plan, fitted to the caller's Your training.</summary>
public sealed record PlanLibraryView(IReadOnlyList<LibraryPlanView> Plans);

/// <summary>Use this plan: the days picked for it, 0 = Monday.</summary>
public sealed record LibraryStartRequest(List<int>? Weekdays);

/// <summary>Repeat this week of a plan that follows its weeks.</summary>
public sealed record RunWeekRequest(int Week);

/// <summary>
/// The plan library (docs/training.md → The plan library). GET lists the written plans fitted to Your training; POST
/// starts one as a new plan of its kind, fitted the same way, and an active plan of the kind ends, replaced. Undo, right
/// after, puts back what it replaced. A Cardio plan from it follows its weeks: a week can be repeated (and the repeat
/// undone before a workout is done), and Keep it up puts What next away once they're all done. The rules live in
/// <see cref="PlanLibrary"/> and <see cref="RunWeeks"/>; every query is scoped by the caller's oid.
/// </summary>
public static class PlanLibraryEndpoints
{
    public const string NotUndoable = "This plan can't be undone now: it has changed or has workouts. End it from its sheet instead.";
    public const string NotFinished = "Keep it up comes once all the weeks are done.";

    public static RouteGroupBuilder MapPlanLibrary(this RouteGroupBuilder api)
    {
        api.MapGet("/plans/library", List);
        api.MapPost("/plans/library/{id}", Start);
        api.MapPost("/plans/{id:guid}/undo", Undo);
        api.MapPost("/plans/{id:guid}/weeks/again", Again);
        api.MapDelete("/plans/{id:guid}/weeks/again", UndoAgain);
        api.MapPost("/plans/{id:guid}/weeks/keep", Keep);
        return api;
    }

    private static async Task<IResult> List(ClaimsPrincipal principal, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var you = await TrainingAsync(db, Caller.Id(principal), cancellationToken);
        var library = ExerciseCatalog.Current;
        var settings = TrainingNumbers.Current.Life;
        return Results.Ok(new PlanLibraryView([.. PlanLibrary.Plans.Select(plan => PlanLibrary.View(plan, you, library, settings))]));
    }

    /// <summary>
    /// Use this plan: a new plan of the library plan's kind from today, on the days picked, fitted to Your training. It
    /// keeps the library plan's name and priorities (else Your training's); Your training isn't changed. 404 for no
    /// such library plan.
    /// </summary>
    private static async Task<IResult> Start(string id, ClaimsPrincipal principal, LibraryStartRequest body, AppDbContext db, UserDirectory users, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (PlanLibrary.Find(id) is not { } written)
        {
            return Results.NotFound();
        }

        var days = (body.Weekdays ?? []).Distinct().Order().ToList();
        if (days.Count == 0)
        {
            return ApiResults.Error(PlanRules.NeedsDays);
        }

        if (days.Any(day => day is < 0 or > 6))
        {
            return ApiResults.Error(PlanRules.BadDay);
        }

        await users.UpsertAsync(principal, cancellationToken);
        var plan = await StartAsync(db, Caller.Id(principal), written, PlanLibrary.Written(written, ExerciseCatalog.Current), days, PlanSources.Library, null, clock, cancellationToken);
        return Results.Json(await PlanEndpoints.ViewAsync(db, plan, clock, cancellationToken), statusCode: StatusCodes.Status201Created);
    }

    /// <summary>
    /// Undo Use this plan, from its toast: the plan goes, and the plan of its kind it replaced is active again as it was.
    /// Only a plan from the library or a share link that hasn't changed and has no workouts done or skipped from it. 404
    /// if not theirs; 409 otherwise.
    /// </summary>
    private static async Task<IResult> Undo(Guid id, ClaimsPrincipal principal, AppDbContext db, CancellationToken cancellationToken)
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

        var changed = await db.TrainingPlanVersions.CountAsync(row => row.PlanId == plan.Id && row.UserId == userId, cancellationToken) > 1;
        var used = await db.WorkoutSessions.AnyAsync(row => row.UserId == userId && row.PlanId == plan.Id, cancellationToken);
        if (!PlanSources.Taken(plan.Source) || plan.Status != PlanStatuses.Active || changed || used)
        {
            return Results.Json(new { error = NotUndoable }, statusCode: StatusCodes.Status409Conflict);
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        // What it replaced ended at the same moment it was made.
        var replaced = await db.TrainingPlans
            .Where(row => row.UserId == userId && row.Kind == plan.Kind && row.Status == PlanStatuses.Ended
                && row.EndReason == PlanEndReasons.Replaced && row.UpdatedAt == plan.CreatedAt)
            .ToListAsync(cancellationToken);
        foreach (var other in replaced)
        {
            other.Status = PlanStatuses.Active;
            other.EndedOn = null;
            other.EndReason = null;
            var ended = await db.TrainingPlanEvents
                .Where(row => row.UserId == userId && row.PlanId == other.Id && row.Kind == PlanEventKinds.Ended && row.CreatedAt == plan.CreatedAt)
                .ToListAsync(cancellationToken);
            db.TrainingPlanEvents.RemoveRange(ended);
        }

        db.TrainingPlans.Remove(plan);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Results.NoContent();
    }

    /// <summary>
    /// Repeat a week (docs/training.md → The plan library → Weeks): this one from its start, or the one just done (Up
    /// next offers it when a session of it felt Hard). It starts at the next workout; asked again before that, it
    /// changes. 404 if the plan isn't theirs and active; 400 for a plan without weeks or another week.
    /// </summary>
    private static async Task<IResult> Again(Guid id, RunWeekRequest body, ClaimsPrincipal principal, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        if (await ActiveAsync(db, userId, id, cancellationToken) is not { } plan)
        {
            return Results.NotFound();
        }

        // A repeat asked before at this place is what's being changed: the weeks are read as they were before it.
        var next = await PlanRecord.NextPositionAsync(db, plan, cancellationToken);
        if (await RunWeeks.ReadAsync(db, plan, PlanWorkouts.Parse(plan.Workouts), cancellationToken, without: next) is not { } weeks)
        {
            return ApiResults.Error(RunWeeks.NoWeeks);
        }

        if (!RunWeeks.CanRepeat(weeks.State, body.Week))
        {
            return ApiResults.Error(RunWeeks.BadWeek);
        }

        await db.TrainingPlanEvents
            .Where(row => row.UserId == userId && row.PlanId == plan.Id && row.Kind == RunWeekEvents.Again && row.Position == next)
            .ExecuteDeleteAsync(cancellationToken);
        var now = clock.GetUtcNow();
        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        db.TrainingPlanEvents.Add(PlanRecord.Event(plan, RunWeekEvents.Again, today, now, next, body.Week.ToString(System.Globalization.CultureInfo.InvariantCulture)));
        plan.UpdatedAt = now;
        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(await PlanEndpoints.ViewAsync(db, plan, clock, cancellationToken));
    }

    /// <summary>Undo Repeat week, before a workout is done or skipped from where it starts. 404 if not theirs; 409 after.</summary>
    private static async Task<IResult> UndoAgain(Guid id, ClaimsPrincipal principal, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        if (await ActiveAsync(db, userId, id, cancellationToken) is not { } plan)
        {
            return Results.NotFound();
        }

        var next = await PlanRecord.NextPositionAsync(db, plan, cancellationToken);
        var undone = await db.TrainingPlanEvents
            .Where(row => row.UserId == userId && row.PlanId == plan.Id && row.Kind == RunWeekEvents.Again && row.Position == next)
            .ToListAsync(cancellationToken);
        if (undone.Count == 0)
        {
            return Results.Json(new { error = RunWeeks.NothingToUndo }, statusCode: StatusCodes.Status409Conflict);
        }

        // Undone before it began: it didn't happen, so it leaves the history too.
        db.TrainingPlanEvents.RemoveRange(undone);
        plan.UpdatedAt = clock.GetUtcNow();
        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(await PlanEndpoints.ViewAsync(db, plan, clock, cancellationToken));
    }

    /// <summary>
    /// Keep it up, once all the weeks are done: the last week goes on repeating and What next is put away. 404 if the
    /// plan isn't theirs and active; 400 for a plan without weeks; 409 before the last week is done.
    /// </summary>
    private static async Task<IResult> Keep(Guid id, ClaimsPrincipal principal, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        if (await ActiveAsync(db, userId, id, cancellationToken) is not { } plan)
        {
            return Results.NotFound();
        }

        if (await RunWeeks.ReadAsync(db, plan, PlanWorkouts.Parse(plan.Workouts), cancellationToken) is not { } weeks)
        {
            return ApiResults.Error(RunWeeks.NoWeeks);
        }

        if (weeks.State.Finished is null)
        {
            return Results.Json(new { error = NotFinished }, statusCode: StatusCodes.Status409Conflict);
        }

        if (!weeks.State.Kept)
        {
            var now = clock.GetUtcNow();
            var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
            db.TrainingPlanEvents.Add(PlanRecord.Event(plan, RunWeekEvents.Kept, today, now));
            plan.UpdatedAt = now;
            await db.SaveChangesAsync(cancellationToken);
        }

        return Results.Ok(await PlanEndpoints.ViewAsync(db, plan, clock, cancellationToken));
    }

    /// <summary>
    /// Use this plan, from the library or a share link: <paramref name="written"/> (with its <paramref name="workouts"/>
    /// as written) becomes a new plan of its kind from today, on <paramref name="days"/>, fitted to Your training, and
    /// the active plan of its kind ends, replaced. It keeps the written name and priorities (else Your training's);
    /// Your training isn't changed. A written plan with an id is the library's (<see cref="TrainingPlan.LibraryId"/>).
    /// A plan imported from text, photos or a PDF isn't cut to your time (<paramref name="cutToTime"/> false), and one
    /// made from your workouts isn't fitted at all (<paramref name="fitted"/> false); <paramref name="importedId"/> is
    /// the imported plan it's from.
    /// </summary>
    internal static async Task<TrainingPlan> StartAsync(
        AppDbContext db,
        string userId,
        WrittenPlan written,
        IReadOnlyList<PlanWorkout> workouts,
        IReadOnlyList<int> days,
        string source,
        Guid? shareId,
        TimeProvider clock,
        CancellationToken cancellationToken,
        bool lighterWeek = true,
        Guid? importedId = null,
        bool fitted = true,
        bool cutToTime = true)
    {
        var you = await TrainingAsync(db, userId, cancellationToken);
        var library = ExerciseCatalog.Current;
        var cut = cutToTime;
        var fit = fitted
            ? PlanLibrary.Fit(written, workouts, you, library, TrainingNumbers.Current.Life, cutToTime: cut)
            : new LibraryFit(workouts, [], workouts.Max(item => item.Minutes), []);
        var scratch = PlanKinds.Scratch(written.Kind);
        var limit = scratch ? fit.Minutes : cut ? PlanLibrary.Limit(written, you) : Math.Max(written.Minutes, fit.Minutes);
        var answers = PlanLibrary.Answers(written, you, days, limit);
        var made = PlanLibrary.Workouts(written, fit, answers, library);

        var now = clock.GetUtcNow();
        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        // One active plan per kind: the one of its kind makes way, kept under Past plans; the others carry on.
        var actives = await db.TrainingPlans.Active().Where(row => row.UserId == userId).ToListAsync(cancellationToken);
        var ended = actives.Where(row => row.Kind == written.Kind).ToList();
        foreach (var active in ended)
        {
            PlanRecord.End(db, active, PlanEndReasons.Replaced, today, now);
        }

        await db.SaveChangesAsync(cancellationToken);
        var plan = new TrainingPlan
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            Name = string.IsNullOrWhiteSpace(written.Name) ? null : written.Name,
            Kind = written.Kind,
            Log = PlanLibrary.LogOf(written),
            Source = source,
            LibraryId = written.Id.Length == 0 ? null : written.Id,
            ShareId = shareId,
            ImportedId = importedId,
            Goal = scratch ? PlanGoals.Fitness : written.Goal,
            Weekdays = [.. days],
            Minutes = scratch ? (int)Math.Round(made.Average(item => item.SessionMinutes ?? item.Minutes) / 5.0) * 5 : limit,
            Experience = you.Experience,
            Equipment = [.. you.Equipment],
            GoEasy = [.. you.GoEasy],
            // Cardio and Mobility have no blocks: no easing in, no lighter week.
            EaseIn = !scratch && answers.EaseIn,
            WarmUp = !scratch && answers.WarmUp,
            CoolDown = !scratch && answers.CoolDown,
            Priorities = scratch ? [] : [.. answers.Priorities ?? []],
            Split = Splits.Custom,
            BlockWeeks = PlanRules.BlockWeeks,
            LighterWeek = !scratch && lighterWeek,
            StartDate = today,
            Workouts = PlanWorkouts.Serialize(made),
            CreatedAt = now,
            UpdatedAt = now,
            Main = SideBySide.TakesMain(actives, ended),
        };
        db.TrainingPlans.Add(plan);
        await PlanRecord.SnapshotAsync(db, plan, PlanVersionReasons.Started, today, 0, now, cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return plan;
    }

    private static Task<TrainingPlan?> ActiveAsync(AppDbContext db, string userId, Guid id, CancellationToken cancellationToken) =>
        db.TrainingPlans.Active().FirstOrDefaultAsync(row => row.UserId == userId && row.Id == id, cancellationToken);

    /// <summary>Your training, or the library's default before there is one.</summary>
    internal static async Task<TrainingSettings> TrainingAsync(AppDbContext db, string userId, CancellationToken cancellationToken)
    {
        var profile = await db.Profiles.AsNoTracking().FirstOrDefaultAsync(row => row.UserId == userId, cancellationToken);
        return (profile is null ? null : TrainingSettings.Of(profile)) ?? PlanLibrary.Default;
    }
}
