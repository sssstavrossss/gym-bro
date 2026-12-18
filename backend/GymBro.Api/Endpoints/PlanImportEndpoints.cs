using System.Security.Claims;
using System.Text.Json;
using GymBro.Api.Data;
using GymBro.Api.Describe;
using GymBro.Api.Training;
using GymBro.Api.Users;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace GymBro.Api.Endpoints;

/// <summary>Read a plan: the kind picked, and the plan's words, up to 4 photos of it, or one PDF.</summary>
public sealed record PlanReadRequest(string? Kind, string? Text, List<PhotoRequest>? Photos, PdfRequest? Pdf);

/// <summary>A PDF, base64.</summary>
public sealed record PdfRequest(string? Data);

/// <summary>A plan read or made, checked on the check page, and how it came.</summary>
public sealed record ImportDraftRequest(ImportDraft? Draft, string? Source, int? Photos = null);

/// <summary>A plan read: as a draft, fitted to you, and the reads left today.</summary>
public sealed record PlanReadView(ImportDraft Draft, ImportFit Fit, string Source, int? Photos, int Left);

/// <summary>A plan from your workouts, fitted (it isn't changed: it's what you do) when there's enough to go on.</summary>
public sealed record FromWorkoutsView(bool Enough, int Workouts, int Weeks, int Repeats, ImportDraft? Draft, ImportFit? Fit, LeftOut LeftOut);

/// <summary>The caller's plan started from an imported plan, while it's in use, and the day it began.</summary>
public sealed record ImportInUse(Guid PlanId, DateOnly Since);

/// <summary>
/// An imported plan, as Imported lists it and its page shows it: where it came from (<see cref="ImportSources"/>, and
/// how many photos), as checked, and fitted again to Your training. <paramref name="Library"/> is the library plan a
/// link shared as written, and <paramref name="Weeks"/> how many weeks it follows.
/// </summary>
public sealed record ImportedPlanView(
    Guid Id,
    string Kind,
    string Name,
    string Source,
    int? Photos,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    ImportDraft Draft,
    ImportFit Fit,
    bool CutToTime,
    string? Library,
    int? Weeks,
    ImportInUse? InUse);

public sealed record ImportedListView(IReadOnlyList<ImportedPlanView> Plans, int Max);

/// <summary>
/// Import a plan (docs/training.md → Importing a plan). Read one from text, photos or a PDF (one question to Claude,
/// counted toward Describe's daily limit; nothing sent is kept), or make one from your workouts; check it, then save
/// it under Imported and start it now or later. Every imported plan is listed with the caller's others in Pick a plan,
/// fitted again each time. The rules live in <see cref="PlanImports"/> and <see cref="PlanFromWorkouts"/>; every query
/// is scoped by the caller's oid.
/// </summary>
public static class PlanImportEndpoints
{
    public const string Off = "Reading plans isn't set up on this server.";
    public const string Missing = "Paste the plan, or add photos or a PDF of it.";
    public static string TooLong(ImportSettings settings) => $"That's a lot of words. Keep it under {settings.MaxText:N0} characters, or add photos of the plan.";
    public static string TooManyPhotos(ImportSettings settings) => $"Up to {settings.MaxPhotos} photos at a time.";
    public const string PhotosOrPdf = "Add photos or a PDF, not both.";
    public const string NothingFound = "No workouts in that. Paste the plan's days and exercises, like the example below.";
    public const string ModelDown = "Couldn't reach Claude just now. Try again in a minute.";
    public const string DailyLimitReached = "That's the limit for reading for now: it shares Describe's. Try again later.";
    public const string BadSource = "That's not where an imported plan comes from.";
    public const string NotSameKind = "An imported plan keeps its kind.";
    public static string Full(ImportSettings settings) => $"You have {settings.MaxSaved} imported plans saved. Delete one to save another.";

    /// <summary>The name a plan starts with when it has none.</summary>
    public const string DefaultName = "Imported plan";

    public const string FromWorkoutsName = "From your workouts";

    /// <summary>The most workouts read for a plan from your workouts: enough for the weeks read.</summary>
    public const int MaxSessions = 300;

    public static RouteGroupBuilder MapPlanImports(this RouteGroupBuilder api)
    {
        api.MapPost("/plans/import/read", Read);
        api.MapGet("/plans/import/workouts", FromWorkouts);
        api.MapPost("/plans/import/fit", Fit);
        api.MapGet("/plans/imported", List);
        api.MapPost("/plans/imported", Save);
        api.MapPut("/plans/imported/{id:guid}", Update);
        api.MapDelete("/plans/imported/{id:guid}", Delete);
        api.MapPost("/plans/imported/{id:guid}/start", Start);
        return api;
    }

    /// <summary>
    /// Read a plan: Claude names its workouts and exercises from the library, and what it says that isn't kept. A usage
    /// row (<see cref="MealKinds.Plan"/>) says only what was sent. 404 when reading is off; 400 for nothing, too much or
    /// a file that can't be read; 429 over the daily limit; 422 for no workouts; 503 when Claude can't be reached.
    /// </summary>
    private static async Task<IResult> Read(
        ClaimsPrincipal principal,
        PlanReadRequest request,
        AppDbContext db,
        UserDirectory users,
        DescribeSwitch describe,
        IOptions<DescribeOptions> options,
        IPlanReader reader,
        TimeProvider clock,
        ILogger<ClaudePlanReader> logger,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (!describe.On)
        {
            return ApiResults.Error(Off, StatusCodes.Status404NotFound);
        }

        var settings = TrainingNumbers.Current.Imports;
        var kind = request.Kind ?? "";
        if (!PlanKinds.All.Contains(kind))
        {
            return ApiResults.Error(PlanImports.BadKind);
        }

        var text = request.Text?.Trim() ?? "";
        var sentPhotos = request.Photos ?? [];
        if (text.Length == 0 && sentPhotos.Count == 0 && request.Pdf is null)
        {
            return ApiResults.Error(Missing);
        }

        if (text.Length > settings.MaxText)
        {
            return ApiResults.Error(TooLong(settings));
        }

        if (sentPhotos.Count > 0 && request.Pdf is not null)
        {
            return ApiResults.Error(PhotosOrPdf);
        }

        if (sentPhotos.Count > settings.MaxPhotos)
        {
            return ApiResults.Error(TooManyPhotos(settings));
        }

        var photos = new List<MealPhoto>(sentPhotos.Count);
        foreach (var sent in sentPhotos)
        {
            var (photo, error) = MealPhoto.Read(sent?.MediaType, sent?.Data);
            if (photo is null)
            {
                return ApiResults.Error(error!);
            }

            photos.Add(photo);
        }

        byte[]? pdf = null;
        if (request.Pdf is { } sentPdf)
        {
            (pdf, var error) = ReadPdf(sentPdf.Data, settings);
            if (pdf is null)
            {
                return ApiResults.Error(error!);
            }
        }

        var userId = Caller.Id(principal);
        var now = clock.GetUtcNow();
        var quota = await DescribeQuota.ReadAsync(db, userId, options.Value.DailyLimit, now, cancellationToken);
        if (quota.Left == 0)
        {
            logger.LogInformation("Plan for {UserId}: over the limit ({Used} of {Limit})", userId, quota.Used, quota.Limit);
            return ApiResults.Error(DailyLimitReached, StatusCodes.Status429TooManyRequests);
        }

        await users.UpsertAsync(principal, cancellationToken);
        var library = ExerciseCatalog.Current;
        var usage = new MealUsage();
        var started = clock.GetTimestamp();
        ImportDraft? draft = null;
        string outcome;
        try
        {
            var reading = await reader.ReadAsync(new PlanSource(kind, text, photos, pdf), library, usage, cancellationToken);
            draft = PlanReader.Resolve(reading, kind, library, settings);
            outcome = draft is null ? MealOutcomes.Nothing : MealOutcomes.Found;
        }
        catch (MealModelException ex)
        {
            outcome = ex.Refused ? MealOutcomes.Declined : MealOutcomes.Failed;
        }

        var source = pdf is not null ? ImportSources.Pdf : photos.Count > 0 ? ImportSources.Photos : ImportSources.Text;
        var exercises = draft?.Workouts.Sum(item => item.Exercises.Count) ?? 0;
        var matched = draft?.Workouts.Sum(item => item.Exercises.Count(PlanImports.Kept)) ?? 0;
        var row = new MealDescription
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            Kind = MealKinds.Plan,
            // What was sent, never its words.
            Text = Sent(text, photos.Count, pdf),
            HasPhoto = photos.Count > 0 || pdf is not null,
            Items = JsonSerializer.Serialize(new { workouts = draft?.Workouts.Count ?? 0, exercises, matched }, JsonSerializerOptions.Web),
            CreatedAt = now,
            Outcome = outcome,
            FoodCount = draft?.Workouts.Count ?? 0,
            Model = reader.Name.Length <= 64 ? reader.Name : reader.Name[..64],
            Calls = usage.Calls,
            InputTokens = usage.InputTokens,
            OutputTokens = usage.OutputTokens,
            DurationMs = (int)Math.Min(int.MaxValue, clock.GetElapsedTime(started).TotalMilliseconds),
        };
        db.MealDescriptions.Add(row);
        await db.SaveChangesAsync(cancellationToken);
        var left = outcome == MealOutcomes.Failed ? quota.Left : quota.Left - 1;
        logger.LogInformation(
            "Plan for {UserId}: {Outcome} from {Source}, {Workouts} workouts, {Matched} of {Exercises} exercises matched, {InputTokens} input and {OutputTokens} output tokens, {DurationMs} ms, {Left} of {Limit} left",
            userId, outcome, source, row.FoodCount, matched, exercises, row.InputTokens, row.OutputTokens, row.DurationMs, left, quota.Limit);

        if (outcome == MealOutcomes.Failed)
        {
            return ApiResults.Error(ModelDown, StatusCodes.Status503ServiceUnavailable);
        }

        if (draft is null)
        {
            return ApiResults.Error(NothingFound, StatusCodes.Status422UnprocessableEntity);
        }

        var you = await PlanLibraryEndpoints.TrainingAsync(db, userId, cancellationToken);
        var fit = PlanImports.Fit(draft, fitted: true, you, library, TrainingNumbers.Current);
        return Results.Ok(new PlanReadView(draft, fit, source, photos.Count > 0 ? photos.Count : null, left));
    }

    /// <summary>
    /// Make a plan from your workouts: the ones you repeat in your latest weeks of training, as a plan of the kind
    /// asked. Not enough to go on is still 200, with what there was. 400 for a bad kind.
    /// </summary>
    private static async Task<IResult> FromWorkouts(string? kind, ClaimsPrincipal principal, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (!PlanKinds.All.Contains(kind ?? ""))
        {
            return ApiResults.Error(PlanImports.BadKind);
        }

        var userId = Caller.Id(principal);
        var sessions = await db.WorkoutSessions.AsNoTracking()
            .Where(row => row.UserId == userId && row.Status == WorkoutStatuses.Done)
            .OrderByDescending(row => row.LocalDate)
            .Take(MaxSessions)
            .Select(row => new
            {
                row.LocalDate,
                row.Name,
                row.Kind,
                row.StartedAt,
                row.EndedAt,
                Sets = row.Sets.Select(set => new DoneSet(set.ExerciseId, set.Block, set.Position, set.Type, set.Reps, set.Seconds, set.Metres)).ToList(),
            })
            .ToListAsync(cancellationToken);
        var done = sessions.Select(row => new DoneWorkout(
            row.LocalDate,
            row.Name,
            row.Kind,
            row is { StartedAt: { } from, EndedAt: { } to } && to > from ? (int)Math.Round((to - from).TotalMinutes) : null,
            row.Sets)).ToList();
        var rests = ExerciseRests.Read(await db.Profiles.AsNoTracking().Where(row => row.UserId == userId).Select(row => row.ExerciseRests).FirstOrDefaultAsync(cancellationToken));
        var library = ExerciseCatalog.Current;
        var numbers = TrainingNumbers.Current;
        var made = PlanFromWorkouts.Make(kind!, done, rests, library, numbers.Imports);
        ImportFit? fit = null;
        if (made.Draft is { } draft)
        {
            var you = await PlanLibraryEndpoints.TrainingAsync(db, userId, cancellationToken);
            fit = PlanImports.Fit(draft, fitted: false, you, library, numbers);
        }

        return Results.Ok(new FromWorkoutsView(made.Enough, made.Workouts, made.Weeks, made.Repeats, made.Draft, fit, made.LeftOut));
    }

    /// <summary>The check page's plan fitted again after a change (a match picked, an exercise left out). 400 for a bad draft.</summary>
    private static async Task<IResult> Fit(ClaimsPrincipal principal, ImportDraftRequest request, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var library = ExerciseCatalog.Current;
        var numbers = TrainingNumbers.Current;
        var (draft, error) = PlanImports.Check(request.Draft, library, numbers.Imports);
        if (draft is null)
        {
            return ApiResults.Error(error!);
        }

        if (!ImportSources.Saved.Contains(request.Source ?? ""))
        {
            return ApiResults.Error(BadSource);
        }

        var you = await PlanLibraryEndpoints.TrainingAsync(db, Caller.Id(principal), cancellationToken);
        return Results.Ok(PlanImports.Fit(draft, fitted: request.Source != ImportSources.Workouts, you, library, numbers));
    }

    /// <summary>Every imported plan of the caller's, newest first, fitted to Your training, and whether it's in use.</summary>
    private static async Task<IResult> List(ClaimsPrincipal principal, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var rows = await db.ImportedPlans.AsNoTracking()
            .Where(row => row.UserId == userId)
            .OrderByDescending(row => row.CreatedAt)
            .ToListAsync(cancellationToken);
        var views = await ViewsAsync(db, userId, rows, cancellationToken);
        return Results.Ok(new ImportedListView(views, TrainingNumbers.Current.Imports.MaxSaved));
    }

    /// <summary>
    /// Save a plan read or made, as checked, under Imported (Save for later, and Use it now first). 400 for a bad draft
    /// or source, or one with nothing to start; 409 when the most are saved.
    /// </summary>
    private static async Task<IResult> Save(ClaimsPrincipal principal, ImportDraftRequest request, AppDbContext db, UserDirectory users, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var library = ExerciseCatalog.Current;
        var settings = TrainingNumbers.Current.Imports;
        var (draft, error) = PlanImports.Check(request.Draft, library, settings);
        if (draft is null)
        {
            return ApiResults.Error(error!);
        }

        var source = request.Source ?? "";
        if (!ImportSources.Saved.Contains(source))
        {
            return ApiResults.Error(BadSource);
        }

        if (!PlanImports.Usable(draft))
        {
            return ApiResults.Error(PlanImports.NothingKept);
        }

        var userId = Caller.Id(principal);
        if (await db.ImportedPlans.CountAsync(row => row.UserId == userId, cancellationToken) >= settings.MaxSaved)
        {
            return Results.Json(new { error = Full(settings) }, statusCode: StatusCodes.Status409Conflict);
        }

        await users.UpsertAsync(principal, cancellationToken);
        var now = clock.GetUtcNow();
        var row = new ImportedPlan
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            Kind = draft.Kind,
            Name = draft.Name,
            Source = source,
            Photos = source == ImportSources.Photos && request.Photos is > 0 ? Math.Min(request.Photos.Value, settings.MaxPhotos) : null,
            Weekdays = [.. draft.Weekdays],
            Workouts = JsonSerializer.Serialize(draft.Workouts, JsonSerializerOptions.Web),
            NotKept = JsonSerializer.Serialize(draft.NotKept ?? [], JsonSerializerOptions.Web),
            Weeks = WeeksJson(draft),
            WarmUp = draft.WarmUp,
            CreatedAt = now,
            UpdatedAt = now,
        };
        db.ImportedPlans.Add(row);
        await db.SaveChangesAsync(cancellationToken);
        return Results.Json((await ViewsAsync(db, userId, [row], cancellationToken))[0], statusCode: StatusCodes.Status201Created);
    }

    /// <summary>
    /// Change a saved plan from its page: its name, days and exercises, as checked; its kind stays. A link's library
    /// plan changed by hand is no longer the library's. 404 if not theirs; 400 for a bad draft.
    /// </summary>
    private static async Task<IResult> Update(Guid id, ClaimsPrincipal principal, ImportDraftRequest request, AppDbContext db, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var row = await db.ImportedPlans.FirstOrDefaultAsync(item => item.Id == id && item.UserId == userId, cancellationToken);
        if (row is null)
        {
            return Results.NotFound();
        }

        var library = ExerciseCatalog.Current;
        var (draft, error) = PlanImports.Check(request.Draft, library, TrainingNumbers.Current.Imports);
        if (draft is null)
        {
            return ApiResults.Error(error!);
        }

        if (draft.Kind != row.Kind)
        {
            return ApiResults.Error(NotSameKind);
        }

        if (!PlanImports.Usable(draft))
        {
            return ApiResults.Error(PlanImports.NothingKept);
        }

        // Compared as written again: Postgres gives jsonb back in its own spacing and key order.
        var before = DraftOf(row);
        var workouts = JsonSerializer.Serialize(draft.Workouts, JsonSerializerOptions.Web);
        var weeks = WeeksJson(draft);
        if (row.LibraryId is not null
            && (workouts != JsonSerializer.Serialize(before.Workouts, JsonSerializerOptions.Web) || !draft.Weekdays.SequenceEqual(row.Weekdays) || weeks != WeeksJson(before)))
        {
            row.LibraryId = null;
        }

        row.Name = draft.Name;
        row.Weekdays = [.. draft.Weekdays];
        row.Workouts = workouts;
        row.NotKept = JsonSerializer.Serialize(draft.NotKept ?? [], JsonSerializerOptions.Web);
        row.Weeks = weeks;
        row.WarmUp = draft.WarmUp;
        row.UpdatedAt = clock.GetUtcNow();
        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok((await ViewsAsync(db, userId, [row], cancellationToken))[0]);
    }

    /// <summary>Delete plan: it goes from Imported; a plan started from it carries on, in Past plans once ended. 404 if not theirs.</summary>
    private static async Task<IResult> Delete(Guid id, ClaimsPrincipal principal, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var row = await db.ImportedPlans.FirstOrDefaultAsync(item => item.Id == id && item.UserId == userId, cancellationToken);
        if (row is null)
        {
            return Results.NotFound();
        }

        db.ImportedPlans.Remove(row);
        await db.SaveChangesAsync(cancellationToken);
        return Results.NoContent();
    }

    /// <summary>
    /// Use it now: a new plan of its kind from today, on the days picked, as Use this plan from the library does
    /// (<see cref="PlanLibraryEndpoints.StartAsync"/>), and the active one of its kind ends, replaced. Read plans are
    /// fitted to your kit and Go easy on but keep their length; one from your workouts is as it is; one from a link
    /// is fitted as its link was. 404 if not theirs; 400 for bad days or nothing to start.
    /// </summary>
    private static async Task<IResult> Start(Guid id, ClaimsPrincipal principal, LibraryStartRequest body, AppDbContext db, UserDirectory users, TimeProvider clock, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var row = await db.ImportedPlans.AsNoTracking().FirstOrDefaultAsync(item => item.Id == id && item.UserId == userId, cancellationToken);
        if (row is null)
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

        var library = ExerciseCatalog.Current;
        var content = ContentOf(row, library);
        if (content.Workouts.Count == 0)
        {
            return ApiResults.Error(PlanImports.NothingKept);
        }

        var written = content.Plan;
        if (string.IsNullOrWhiteSpace(written.Name))
        {
            written = written with { Name = row.Source == ImportSources.Workouts ? FromWorkoutsName : DefaultName };
        }

        var source = row.Source switch
        {
            ImportSources.Workouts => PlanSources.Workouts,
            ImportSources.Link => PlanSources.Shared,
            _ => PlanSources.Imported,
        };
        await users.UpsertAsync(principal, cancellationToken);
        var plan = await PlanLibraryEndpoints.StartAsync(
            db, userId, written, content.Workouts, days, source, row.ShareId, clock, cancellationToken,
            lighterWeek: row.LighterWeek, importedId: row.Id, fitted: content.Fitted, cutToTime: content.Cut);
        return Results.Json(await PlanEndpoints.ViewAsync(db, plan, clock, cancellationToken), statusCode: StatusCodes.Status201Created);
    }

    /// <summary>
    /// What an imported plan starts and fits from: a link's library plan as written (on the link's days, with its
    /// weeks), else the plan as checked. Read plans are fitted but not cut to time; one from your workouts isn't
    /// fitted; one from a link is fitted as its link was.
    /// </summary>
    internal static (WrittenPlan Plan, IReadOnlyList<PlanWorkout> Workouts, bool Fitted, bool Cut, ImportDraft Draft) ContentOf(ImportedPlan row, ExerciseLibrary library)
    {
        var draft = DraftOf(row);
        if (row.LibraryId is { } id && PlanLibrary.Find(id) is { } written)
        {
            written = written with { Days = row.Weekdays.Length, Sample = row.Weekdays };
            return (written, PlanLibrary.Written(written, library), true, true, draft);
        }

        var (plan, workouts) = PlanImports.Written(draft, library, TrainingNumbers.Current.Imports, row.Goal, row.Priorities);
        return (plan, workouts, row.Source != ImportSources.Workouts, row.Source == ImportSources.Link, draft);
    }

    internal static ImportDraft DraftOf(ImportedPlan row) => new(
        row.Kind,
        row.Name,
        row.Weekdays,
        JsonSerializer.Deserialize<List<ImportedWorkout>>(row.Workouts, JsonSerializerOptions.Web) ?? [],
        JsonSerializer.Deserialize<List<NotKept>>(row.NotKept, JsonSerializerOptions.Web) ?? [],
        row.Weeks is { } weeks ? JsonSerializer.Deserialize<List<WrittenWeek>>(weeks, JsonSerializerOptions.Web) : null,
        row.WarmUp);

    /// <summary>A checked draft's weeks as kept on its row: null for a plan without weeks.</summary>
    internal static string? WeeksJson(ImportDraft draft) =>
        draft.Weeks is { Count: > 0 } weeks ? JsonSerializer.Serialize(weeks, JsonSerializerOptions.Web) : null;

    /// <summary>The plans as their views: fitted to the caller's Your training, with the plan in use from each.</summary>
    internal static async Task<IReadOnlyList<ImportedPlanView>> ViewsAsync(AppDbContext db, string userId, IReadOnlyList<ImportedPlan> rows, CancellationToken cancellationToken)
    {
        if (rows.Count == 0)
        {
            return [];
        }

        var ids = rows.Select(row => row.Id).ToList();
        var inUse = await db.TrainingPlans.AsNoTracking()
            .Where(row => row.UserId == userId && row.Status == PlanStatuses.Active && row.ImportedId != null && ids.Contains(row.ImportedId.Value))
            .Select(row => new { ImportedId = row.ImportedId!.Value, row.Id, row.StartDate })
            .ToListAsync(cancellationToken);
        var you = await PlanLibraryEndpoints.TrainingAsync(db, userId, cancellationToken);
        var library = ExerciseCatalog.Current;
        var numbers = TrainingNumbers.Current;
        return [.. rows.Select(row =>
        {
            var (plan, workouts, fitted, cut, draft) = ContentOf(row, library);
            var fit = workouts.Count == 0 ? new LibraryFit([], [], 0, [])
                : fitted ? PlanLibrary.Fit(plan, workouts, you, library, numbers.Life, cutToTime: cut)
                : new LibraryFit(workouts, [], workouts.Max(item => item.Minutes), []);
            var use = inUse.FirstOrDefault(item => item.ImportedId == row.Id);
            return new ImportedPlanView(
                row.Id,
                row.Kind,
                row.Name,
                row.Source,
                row.Photos,
                row.CreatedAt,
                row.UpdatedAt,
                draft,
                new ImportFit(plan.Goal, fit.Minutes, plan.Sample, fit),
                cut,
                row.LibraryId,
                plan.Weeks?.Count,
                use is null ? null : new ImportInUse(use.Id, use.StartDate));
        })];
    }

    /// <summary>What was sent, for the usage row: never its words.</summary>
    public static string Sent(string text, int photos, byte[]? pdf)
    {
        var parts = new List<string>();
        if (pdf is not null)
        {
            parts.Add($"a PDF of {Math.Max(1, pdf.Length / 1000):N0} KB");
        }

        if (photos > 0)
        {
            parts.Add(photos == 1 ? "1 photo" : $"{photos} photos");
        }

        if (text.Length > 0)
        {
            parts.Add($"text of {text.Length:N0} characters");
        }

        return string.Join(", ", parts);
    }

    /// <summary>The PDF from a request, or why it can't be read.</summary>
    public static (byte[]? Pdf, string? Error) ReadPdf(string? base64, ImportSettings settings)
    {
        if (string.IsNullOrEmpty(base64))
        {
            return (null, PlanReader.NotPdf);
        }

        // Base64 is 4 characters for every 3 bytes: refuse a large one before decoding it.
        if (base64.Length / 4L * 3 > settings.MaxPdfBytes + 3)
        {
            return (null, PlanReader.TooLargePdf(settings));
        }

        byte[] data;
        try
        {
            data = Convert.FromBase64String(base64);
        }
        catch (FormatException)
        {
            return (null, PlanReader.NotPdf);
        }

        return PlanReader.RejectPdf(data, settings) is { } error ? (null, error) : (data, null);
    }
}
