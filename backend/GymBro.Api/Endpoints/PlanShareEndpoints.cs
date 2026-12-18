using System.Security.Claims;
using GymBro.Api.Data;
using GymBro.Api.Training;
using GymBro.Api.Users;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Endpoints;

/// <summary>Use this plan from a link: the days picked for it (0 = Monday), and the name the app shows when the plan has none.</summary>
public sealed record SharedStartRequest(List<int>? Weekdays, string? Name = null);

/// <summary>
/// Share links (docs/training.md → Sharing a plan). The sharer makes a plan's link (one live link per plan, the same
/// each time) and can stop it; whoever opens it, signed in, sees the plan fitted to them and can start it as their
/// own. Opening a link is the one place the app reads another person's data: by the link's random code, never the
/// plan's id, and it returns only the plan (<see cref="SharedPlanView"/>). The rules live in <see cref="PlanShares"/>.
/// </summary>
public static class PlanShareEndpoints
{
    public static RouteGroupBuilder MapPlanShares(this RouteGroupBuilder api)
    {
        api.MapPost("/plans/{id:guid}/share", Share);
        api.MapPost("/plans/{id:guid}/share/{token}", Reopen);
        api.MapDelete("/plans/{id:guid}/share", Stop);
        api.MapGet("/shared/{token}", Open);
        api.MapPost("/shared/{token}", Start);
        api.MapPost("/shared/{token}/save", Save);
        return api;
    }

    /// <summary>The plan's link: the live one, or a new one (201). Active or past plans; 404 if not theirs.</summary>
    private static async Task<IResult> Share(Guid id, ClaimsPrincipal principal, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        if (!await db.TrainingPlans.AnyAsync(row => row.Id == id && row.UserId == userId, cancellationToken))
        {
            return Results.NotFound();
        }

        if (await db.PlanShares.AsNoTracking().FirstOrDefaultAsync(row => row.PlanId == id && row.StoppedAt == null, cancellationToken) is { } live)
        {
            return Results.Ok(await ViewAsync(db, live, cancellationToken));
        }

        var made = new PlanShare { Id = Guid.NewGuid(), Token = PlanShares.NewToken(), UserId = userId, PlanId = id, CreatedAt = clock.GetUtcNow() };
        db.PlanShares.Add(made);
        try
        {
            await db.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException)
        {
            // Asked twice at once: the other one made it.
            db.ChangeTracker.Clear();
            live = await db.PlanShares.AsNoTracking().FirstAsync(row => row.PlanId == id && row.StoppedAt == null, cancellationToken);
            return Results.Ok(await ViewAsync(db, live, cancellationToken));
        }

        return Results.Json(await ViewAsync(db, made, cancellationToken), statusCode: StatusCodes.Status201Created);
    }

    /// <summary>
    /// Undo Stop the link: the link with this code opens again, while it's the one stopped last and none is live. 404 if
    /// the plan isn't theirs; 409 otherwise.
    /// </summary>
    private static async Task<IResult> Reopen(Guid id, string token, ClaimsPrincipal principal, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        if (!await db.TrainingPlans.AnyAsync(row => row.Id == id && row.UserId == userId, cancellationToken))
        {
            return Results.NotFound();
        }

        // The link stopped last, while no other was made since.
        var shares = await db.PlanShares.Where(row => row.PlanId == id).ToListAsync(cancellationToken);
        var latest = shares.OrderByDescending(row => row.StoppedAt ?? DateTimeOffset.MaxValue).ThenByDescending(row => row.CreatedAt).FirstOrDefault();
        if (latest is not { StoppedAt: not null } || latest.Token != token)
        {
            return Results.Json(new { error = PlanShares.NotUndoable }, statusCode: StatusCodes.Status409Conflict);
        }

        latest.StoppedAt = null;
        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(await ViewAsync(db, latest, cancellationToken));
    }

    /// <summary>Stop the link: it no longer opens. Plans already started from it stay theirs. 404 without a live link.</summary>
    private static async Task<IResult> Stop(Guid id, ClaimsPrincipal principal, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var live = await db.PlanShares.FirstOrDefaultAsync(row => row.PlanId == id && row.UserId == userId && row.StoppedAt == null, cancellationToken);
        if (live is null)
        {
            return Results.NotFound();
        }

        live.StoppedAt = clock.GetUtcNow();
        await db.SaveChangesAsync(cancellationToken);
        return Results.NoContent();
    }

    /// <summary>
    /// Open a link: the plan as it is now, fitted to the caller's Your training. 404 for a stopped link, a deleted plan
    /// or no such code; the page says the link was stopped.
    /// </summary>
    private static async Task<IResult> Open(string token, ClaimsPrincipal principal, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (await FindAsync(db, token, cancellationToken) is not ({ } share, { } plan))
        {
            return Results.NotFound();
        }

        var userId = Caller.Id(principal);
        var library = ExerciseCatalog.Current;
        var you = await PlanLibraryEndpoints.TrainingAsync(db, userId, cancellationToken);
        var (written, workouts) = PlanShares.Content(plan, await PlanShares.EditedAsync(db, plan, cancellationToken), library);
        var fit = PlanLibrary.Fit(written, workouts, you, library, TrainingNumbers.Current.Life);
        var started = await db.TrainingPlans.AsNoTracking()
            .Where(row => row.UserId == userId && row.ShareId == share.Id)
            .OrderByDescending(row => row.CreatedAt)
            .Select(row => new SharedStart(row.Id, row.StartDate))
            .FirstOrDefaultAsync(cancellationToken);
        var fromLibrary = written.Id.Length == 0 ? null : written.Id;
        var saved = await db.ImportedPlans.AsNoTracking()
            .Where(row => row.UserId == userId && row.ShareId == share.Id)
            .Select(row => (Guid?)row.Id)
            .FirstOrDefaultAsync(cancellationToken);
        return Results.Ok(new SharedPlanView(
            share.Token,
            plan.Kind,
            fromLibrary is null ? plan.Name : written.Name,
            plan.Split,
            written.Goal,
            PlanLibrary.LogOf(written),
            plan.Weekdays,
            written.Minutes,
            plan.BlockWeeks,
            plan.LighterWeek,
            written.Priorities ?? [],
            fromLibrary,
            written.Weeks?.Count,
            fit,
            plan.UserId == userId ? plan.Id : null,
            started,
            saved));
    }

    /// <summary>
    /// Save for later from a link: the plan as it is now, kept under the caller's Imported (<see cref="ImportedPlan"/>)
    /// with the link, so it stays if the link stops. A library plan shared as written stays the library's. Saved
    /// before, it's that one (200). 404 as Open; 409 for the caller's own plan or when the most are saved.
    /// </summary>
    private static async Task<IResult> Save(string token, SharedStartRequest body, ClaimsPrincipal principal, AppDbContext db, UserDirectory users, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (await FindAsync(db, token, cancellationToken) is not ({ } share, { } plan))
        {
            return Results.NotFound();
        }

        var userId = Caller.Id(principal);
        if (plan.UserId == userId)
        {
            return Results.Json(new { error = PlanShares.NotYours }, statusCode: StatusCodes.Status409Conflict);
        }

        if (await db.ImportedPlans.AsNoTracking().FirstOrDefaultAsync(row => row.UserId == userId && row.ShareId == share.Id, cancellationToken) is { } before)
        {
            return Results.Ok((await PlanImportEndpoints.ViewsAsync(db, userId, [before], cancellationToken))[0]);
        }

        var settings = TrainingNumbers.Current.Imports;
        if (await db.ImportedPlans.CountAsync(row => row.UserId == userId, cancellationToken) >= settings.MaxSaved)
        {
            return Results.Json(new { error = PlanImportEndpoints.Full(settings) }, statusCode: StatusCodes.Status409Conflict);
        }

        var name = string.Join(' ', (body.Name ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        if (name.Length > PlanEdits.MaxName)
        {
            return ApiResults.Error(ScratchPlans.BadName);
        }

        var library = ExerciseCatalog.Current;
        var (written, workouts) = PlanShares.Content(plan, await PlanShares.EditedAsync(db, plan, cancellationToken), library);
        if (written.Id.Length == 0 && plan.Name is null && name.Length > 0)
        {
            written = written with { Name = name };
        }

        var (draft, error) = PlanImports.Check(PlanImports.DraftOf(written, workouts, library), library, settings);
        if (draft is null)
        {
            return Results.Json(new { error = error ?? PlanImports.NothingKept }, statusCode: StatusCodes.Status409Conflict);
        }

        await users.UpsertAsync(principal, cancellationToken);
        var now = clock.GetUtcNow();
        var row = new ImportedPlan
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            Kind = draft.Kind,
            Name = draft.Name,
            Source = ImportSources.Link,
            Weekdays = [.. draft.Weekdays],
            Workouts = System.Text.Json.JsonSerializer.Serialize(draft.Workouts, System.Text.Json.JsonSerializerOptions.Web),
            NotKept = "[]",
            Weeks = PlanImportEndpoints.WeeksJson(draft),
            WarmUp = draft.WarmUp,
            ShareId = share.Id,
            LibraryId = written.Id.Length == 0 ? null : written.Id,
            Goal = written.Goal,
            Priorities = [.. written.Priorities ?? []],
            LighterWeek = plan.LighterWeek,
            CreatedAt = now,
            UpdatedAt = now,
        };
        db.ImportedPlans.Add(row);
        await db.SaveChangesAsync(cancellationToken);
        return Results.Json((await PlanImportEndpoints.ViewsAsync(db, userId, [row], cancellationToken))[0], statusCode: StatusCodes.Status201Created);
    }

    /// <summary>
    /// Use this plan from a link: a new plan of its kind, fitted to the caller, as Use this plan from the library does
    /// (<see cref="PlanLibraryEndpoints.StartAsync"/>), and it remembers the link; the lighter week goes on or off as
    /// the sharer's. 404 as Open; 400 for bad days or name; 409 for the caller's own plan.
    /// </summary>
    private static async Task<IResult> Start(string token, SharedStartRequest body, ClaimsPrincipal principal, AppDbContext db, UserDirectory users, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (await FindAsync(db, token, cancellationToken) is not ({ } share, { } plan))
        {
            return Results.NotFound();
        }

        var userId = Caller.Id(principal);
        if (plan.UserId == userId)
        {
            return Results.Json(new { error = PlanShares.NotYours }, statusCode: StatusCodes.Status409Conflict);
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

        var name = string.Join(' ', (body.Name ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        if (name.Length > PlanEdits.MaxName)
        {
            return ApiResults.Error(ScratchPlans.BadName);
        }

        await users.UpsertAsync(principal, cancellationToken);
        var library = ExerciseCatalog.Current;
        var (written, workouts) = PlanShares.Content(plan, await PlanShares.EditedAsync(db, plan, cancellationToken), library);
        if (written.Id.Length == 0 && plan.Name is null && name.Length > 0)
        {
            // A built plan is named by its split, which the app words: its copy, your own split, keeps that name.
            written = written with { Name = name };
        }

        var started = await PlanLibraryEndpoints.StartAsync(db, userId, written, workouts, days, PlanSources.Shared, share.Id, clock, cancellationToken, plan.LighterWeek);
        return Results.Json(await PlanEndpoints.ViewAsync(db, started, clock, cancellationToken), statusCode: StatusCodes.Status201Created);
    }

    private static async Task<PlanShareView> ViewAsync(AppDbContext db, PlanShare share, CancellationToken cancellationToken) =>
        new(share.Token, share.CreatedAt, await PlanShares.StartedAsync(db, share.Id, cancellationToken));

    /// <summary>The live link with this code and its plan, or null.</summary>
    private static async Task<(PlanShare Share, TrainingPlan Plan)?> FindAsync(AppDbContext db, string token, CancellationToken cancellationToken)
    {
        if (!PlanShares.IsToken(token))
        {
            return null;
        }

        var share = await db.PlanShares.AsNoTracking().FirstOrDefaultAsync(row => row.Token == token && row.StoppedAt == null, cancellationToken);
        if (share is null)
        {
            return null;
        }

        var plan = await db.TrainingPlans.AsNoTracking().FirstOrDefaultAsync(row => row.Id == share.PlanId, cancellationToken);
        return plan is null ? null : (share, plan);
    }
}
