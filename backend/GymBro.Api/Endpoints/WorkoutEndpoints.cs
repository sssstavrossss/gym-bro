using System.Security.Claims;
using GymBro.Api.Data;
using GymBro.Api.Logging;
using GymBro.Api.Nutrition;
using GymBro.Api.Progress;
using GymBro.Api.Training;
using GymBro.Api.Users;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Endpoints;

public sealed record WorkoutSetView(
    string ExerciseId,
    int Block,
    string Type,
    int? Reps,
    decimal? Kg,
    int? Rir,
    int? Seconds,
    decimal? Metres,
    int? Calories,
    DateTimeOffset? DoneAt);

public sealed record WorkoutView(
    Guid Id,
    string Kind,
    DateOnly Date,
    string? Name,
    string Status,
    DateTimeOffset? StartedAt,
    DateTimeOffset? EndedAt,
    string? Notes,
    Guid? PlanWorkoutId,
    int? SequencePosition,
    DateTimeOffset UpdatedAt,
    IReadOnlyList<WorkoutSetView> Sets,
    IReadOnlyList<TimedBlock> Blocks,
    PlanStamp? Plan = null,
    int? Effort = null,
    string? PlanLink = null,
    Guid? PlanTurnId = null);

/// <summary>Where a workout sat in its plan when it was saved (docs/training.md, Plan history).</summary>
public sealed record PlanStamp(Guid Id, int? Version, int? Block, int? Week)
{
    public static PlanStamp? Of(WorkoutSession session) =>
        session.PlanId is { } id ? new PlanStamp(id, session.PlanVersion, session.PlanBlock, session.PlanWeek) : null;
}

/// <summary>One row of the history: what was trained, and how much.</summary>
public sealed record WorkoutSummary(
    Guid Id,
    string Kind,
    DateOnly Date,
    string? Name,
    string Status,
    DateTimeOffset? StartedAt,
    DateTimeOffset? EndedAt,
    Guid? PlanWorkoutId,
    int? SequencePosition,
    DateTimeOffset UpdatedAt,
    IReadOnlyList<string> Exercises,
    decimal Sets,
    decimal VolumeKg,
    decimal Metres,
    PlanStamp? Plan = null,
    int? Effort = null,
    string? PlanLink = null);

/// <summary>The last workout that had an exercise, and that exercise's sets in it.</summary>
/// <summary>An exercise's sets in one earlier workout.</summary>
public sealed record WorkoutSetsOn(Guid WorkoutId, DateOnly Date, IReadOnlyList<WorkoutSetView> Sets);

/// <summary>An exercise's best set so far by estimated max (<see cref="EstimatedMax"/>).</summary>
public sealed record BestSet(Guid WorkoutId, DateOnly Date, decimal Kg, int Reps, int? Rir, decimal EstimatedMax);

/// <summary>
/// The latest done workout with an exercise, the one before it (load suggestions need two), the best set
/// in any done workout by estimated max, and every record so far (<see cref="Training.Records"/>).
/// <see cref="Back"/> is set while a lift eases back in after a break (docs/training.md → Long breaks), and
/// <see cref="Start"/> while a try for a stuck lift has a weight to start at (docs/training.md → Stuck lifts).
/// </summary>
public sealed record PreviousSets(Guid WorkoutId, DateOnly Date, IReadOnlyList<WorkoutSetView> Sets, WorkoutSetsOn? Earlier, BestSet? Best, ExerciseRecords Records, EaseBackInfo? Back = null, TryStart? Start = null);

/// <summary>
/// Workouts (docs/training.md, phase 2). The app makes each workout's id and sends the whole workout with
/// PUT, so a retry after a lost connection replaces it instead of adding a second copy. Every query is
/// scoped by the caller's oid.
/// </summary>
public static class WorkoutEndpoints
{
    public const string UnknownWorkout = "That workout is not known.";
    public const string UnknownPlan = "That plan is not known.";
    public const string RangeMessage = "Ask for a range of up to 366 days, from on or before to.";
    public const int MaxRangeDays = 366;
    public const int MaxPreviousExercises = 30;

    public static RouteGroupBuilder MapWorkouts(this RouteGroupBuilder api)
    {
        api.MapGet("/workouts", List);
        api.MapGet("/workouts/previous", Previous);
        api.MapGet("/workouts/strength", Strength);
        api.MapGet("/workouts/muscles", Muscles);
        api.MapGet("/workouts/weeks", Weeks);
        api.MapGet("/workouts/numbers", Numbers);
        api.MapGet("/workouts/exercises/{exerciseId}", ExerciseNumbers);
        api.MapGet("/workouts/{id:guid}", Get);
        api.MapPut("/workouts/{id:guid}", Put);
        api.MapPost("/workouts/import", Import);
        api.MapDelete("/workouts/{id:guid}", Delete);
        return api;
    }

    private static async Task<IResult> Put(
        ClaimsPrincipal principal,
        Guid id,
        WorkoutRequest body,
        AppDbContext db,
        UserDirectory users,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (LogEntryRules.RejectZone(body.TimeZone, clock, out _, out var clientToday, out var serverToday) is { } zoneError)
        {
            return ApiResults.Error(zoneError);
        }

        var (draft, error) = WorkoutRules.Check(body, ExerciseCatalog.Current, clientToday, serverToday);
        if (draft is null)
        {
            return ApiResults.Error(error!);
        }

        await users.UpsertAsync(principal, cancellationToken);
        var userId = Caller.Id(principal);
        var existing = await db.WorkoutSessions.Include(row => row.Sets).FirstOrDefaultAsync(row => row.Id == id, cancellationToken);
        if (existing is not null && existing.UserId != userId)
        {
            // Ids are random, so this is someone else's workout: don't say so, and don't touch it.
            return ApiResults.Error(UnknownWorkout, StatusCodes.Status404NotFound);
        }

        var now = clock.GetUtcNow();
        var created = existing is null;
        var session = existing ?? new WorkoutSession { Id = id, UserId = userId, CreatedAt = now };
        if (created)
        {
            db.WorkoutSessions.Add(session);
        }
        else
        {
            db.WorkoutSets.RemoveRange(session.Sets);
            session.Sets.Clear();
        }

        // An extra counts for one of the caller's own plans.
        if (draft.PlanLink == PlanLinks.Extra
            && !await db.TrainingPlans.AnyAsync(row => row.Id == draft.LinkPlanId && row.UserId == userId, cancellationToken))
        {
            return ApiResults.Error(UnknownPlan);
        }

        var planChanged = created || session.PlanWorkoutId != draft.PlanWorkoutId || session.SequencePosition != draft.SequencePosition
            || session.PlanLink != draft.PlanLink || (draft.PlanLink == PlanLinks.Extra && session.PlanId != draft.LinkPlanId);
        Fill(session, draft, userId, now, db);
        if (planChanged)
        {
            // Race week can make the plan's lighter week come early (Race day): before the stamp reads it.
            await Races.LighterAsync(db, session, now, cancellationToken);
        }

        await PlanRecord.StampAsync(db, session, planChanged, cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
        return Results.Json(ToView(session), statusCode: created ? StatusCodes.Status201Created : StatusCodes.Status200OK);
    }

    /// <summary>Puts a checked workout's fields and sets on a session (its old sets already removed).</summary>
    private static void Fill(WorkoutSession session, WorkoutDraft draft, string userId, DateTimeOffset now, AppDbContext db)
    {
        session.Kind = draft.Kind;
        session.LocalDate = draft.Date;
        session.Name = draft.Name;
        session.Status = draft.Status;
        session.StartedAt = draft.StartedAt;
        session.EndedAt = draft.EndedAt;
        session.Notes = draft.Notes;
        session.Effort = draft.Effort;
        session.PlanLink = draft.PlanLink;
        if (draft.PlanLink == PlanLinks.Extra)
        {
            session.PlanId = draft.LinkPlanId;
        }
        // An app from before turns were sent leaves it out: the workout keeps the turn it took there.
        var moved = session.PlanWorkoutId != draft.PlanWorkoutId || session.SequencePosition != draft.SequencePosition;
        session.PlanTurnId = draft.PlanTurnId ?? (moved ? null : session.PlanTurnId);
        session.PlanWorkoutId = draft.PlanWorkoutId;
        session.SequencePosition = draft.SequencePosition;
        session.Blocks = TimedBlocks.Serialize(draft.Blocks);
        session.UpdatedAt = now;
        for (var index = 0; index < draft.Sets.Count; index++)
        {
            var set = draft.Sets[index];
            var row = new WorkoutSet
            {
                Id = Guid.NewGuid(),
                SessionId = session.Id,
                UserId = userId,
                ExerciseId = set.ExerciseId,
                Block = set.Block,
                Position = index,
                Type = set.Type,
                Reps = set.Reps,
                Kg = set.Kg,
                Rir = set.Rir,
                Seconds = set.Seconds,
                Metres = set.Metres,
                Calories = set.Calories,
                DoneAt = set.DoneAt,
            };
            session.Sets.Add(row);
            db.WorkoutSets.Add(row);
        }
    }

    /// <summary>
    /// Workouts from Strong or Hevy, up to 100 at a time (see <see cref="WorkoutImport"/>). Each is checked as a logged
    /// one is; the first that fails stops the batch with what's wrong. One already imported is skipped.
    /// </summary>
    private static async Task<IResult> Import(
        ClaimsPrincipal principal,
        WorkoutImportRequest body,
        AppDbContext db,
        UserDirectory users,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (LogEntryRules.RejectZone(body.TimeZone, clock, out _, out var clientToday, out var serverToday) is { } zoneError)
        {
            return ApiResults.Error(zoneError);
        }

        if (WorkoutImport.CheckBatch(body) is { } batchError)
        {
            return ApiResults.Error(batchError);
        }

        var userId = Caller.Id(principal);
        var drafts = new Dictionary<Guid, WorkoutDraft>();
        foreach (var item in body.Workouts!)
        {
            var (draft, key, error) = WorkoutImport.Check(item, clientToday, serverToday);
            if (draft is null)
            {
                return ApiResults.Error(error!);
            }

            drafts.TryAdd(WorkoutImport.IdFor(userId, body.Source!, key!), draft);
        }

        await users.UpsertAsync(principal, cancellationToken);
        var ids = drafts.Keys.ToList();
        // The ids carry the account, so one already there is this person's, imported before.
        var there = await db.WorkoutSessions.Where(row => ids.Contains(row.Id)).Select(row => row.Id).ToListAsync(cancellationToken);
        var now = clock.GetUtcNow();
        var added = 0;
        foreach (var (id, draft) in drafts)
        {
            if (there.Contains(id))
            {
                continue;
            }

            var session = new WorkoutSession { Id = id, UserId = userId, CreatedAt = now };
            db.WorkoutSessions.Add(session);
            Fill(session, draft, userId, now, db);
            added++;
        }

        await db.SaveChangesAsync(cancellationToken);
        return Results.Ok(new { added, skipped = body.Workouts!.Count - added });
    }

    private static async Task<IResult> Get(ClaimsPrincipal principal, Guid id, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var session = await db.WorkoutSessions.AsNoTracking().Include(row => row.Sets)
            .FirstOrDefaultAsync(row => row.Id == id && row.UserId == userId, cancellationToken);
        return session is null ? ApiResults.Error(UnknownWorkout, StatusCodes.Status404NotFound) : Results.Ok(ToView(session));
    }

    /// <summary>Workouts from one date through another, newest first.</summary>
    private static async Task<IResult> List(
        ClaimsPrincipal principal,
        DateOnly from,
        DateOnly to,
        AppDbContext db,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (to < from || to.DayNumber - from.DayNumber >= MaxRangeDays)
        {
            return ApiResults.Error(RangeMessage);
        }

        var userId = Caller.Id(principal);
        var sessions = await db.WorkoutSessions.AsNoTracking().Include(row => row.Sets)
            .Where(row => row.UserId == userId && row.LocalDate >= from && row.LocalDate <= to)
            .OrderByDescending(row => row.LocalDate).ThenByDescending(row => row.StartedAt ?? row.CreatedAt)
            .ToListAsync(cancellationToken);
        return Results.Ok(new { workouts = sessions.Select(ToSummary) });
    }

    /// <summary>
    /// Progress → Strength over a range (7d, 30d, 90d, 6m or all, as Progress): done workouts, their working sets,
    /// and each lift's estimated max per day.
    /// </summary>
    private static async Task<IResult> Strength(
        ClaimsPrincipal principal,
        string? range,
        AppDbContext db,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (!ProgressMath.TryRange(range, out var normalized))
        {
            return ApiResults.Error(ProgressMath.BadRange);
        }

        var userId = Caller.Id(principal);
        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        var done = db.WorkoutSessions.AsNoTracking().Where(row => row.UserId == userId && row.Status == WorkoutStatuses.Done && row.LocalDate <= today);
        var first = await done.OrderBy(row => row.LocalDate).Select(row => (DateOnly?)row.LocalDate).FirstOrDefaultAsync(cancellationToken);
        var from = ProgressMath.WindowStart(today, normalized, first);

        var inRange = done.Where(row => row.LocalDate >= from);
        var workouts = await inRange.CountAsync(cancellationToken);
        var sets = await db.WorkoutSets.AsNoTracking()
            .Where(set => set.UserId == userId && set.Type != SetTypes.Warmup)
            .Join(inRange, set => set.SessionId, row => row.Id,
                (set, row) => new ScoredSet(row.LocalDate, set.ExerciseId, set.Type, set.Kg, set.Reps, set.Rir))
            .ToListAsync(cancellationToken);

        return Results.Ok(new
        {
            range = normalized,
            from,
            to = today,
            workouts,
            sets = sets.Count,
            lifts = StrengthProgress.Lifts(sets),
        });
    }

    /// <summary>
    /// Progress → Strength's This week: sets per muscle from Monday to today (the caller's day), against the
    /// weekly target for the plan's experience (some experience with no plan).
    /// </summary>
    private static async Task<IResult> Muscles(
        ClaimsPrincipal principal,
        AppDbContext db,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        var monday = TrainingNumbers.Current.WeekStart(today);
        var inWeek = db.WorkoutSessions.AsNoTracking()
            .Where(row => row.UserId == userId && row.Status == WorkoutStatuses.Done && row.LocalDate >= monday && row.LocalDate <= today);
        var workouts = await inWeek.CountAsync(cancellationToken);
        var sets = await db.WorkoutSets.AsNoTracking()
            .Where(set => set.UserId == userId && set.Type != SetTypes.Warmup)
            .Join(inWeek, set => set.SessionId, row => row.Id, (set, row) => new { row.LocalDate, set.ExerciseId, set.Type })
            .ToListAsync(cancellationToken);
        var experience = await db.TrainingPlans.AsNoTracking().Active()
            .Where(row => row.UserId == userId)
            .Select(row => (string?)row.Experience)
            .FirstOrDefaultAsync(cancellationToken);

        return Results.Ok(new
        {
            from = monday,
            to = today,
            workouts,
            experience,
            target = MuscleVolume.TargetFor(experience),
            muscles = MuscleVolume.Count(sets.Select(set => (set.LocalDate, set.ExerciseId, WorkoutRules.Worth(set.Type))), ExerciseCatalog.Current),
        });
    }

    /// <summary>
    /// For each exercise asked about, its sets in the latest done workout that had it, so the set table can show
    /// "last time". <paramref name="except"/> leaves out the workout being edited.
    /// </summary>
    private static async Task<IResult> Previous(
        ClaimsPrincipal principal,
        string[]? exercise,
        Guid? except,
        AppDbContext db,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var ids = (exercise ?? []).Where(id => !string.IsNullOrWhiteSpace(id)).Distinct().ToList();
        if (ids.Count > MaxPreviousExercises)
        {
            return ApiResults.Error($"Ask about up to {MaxPreviousExercises} exercises at a time.");
        }

        var userId = Caller.Id(principal);
        var found = new Dictionary<string, PreviousSets>();
        var breaks = new EaseBackContext(db, userId, except, clock);
        var starts = await LiftTryEndpoints.StartsAsync(db, userId, ids, except, clock, cancellationToken);
        foreach (var id in ids)
        {
            var latest = await db.WorkoutSets.AsNoTracking()
                .Where(set => set.UserId == userId && set.ExerciseId == id && set.SessionId != except)
                .Join(db.WorkoutSessions.Where(row => row.UserId == userId && row.Status == WorkoutStatuses.Done),
                    set => set.SessionId, row => row.Id, (set, row) => row)
                .Select(row => new { row.Id, row.LocalDate, Started = row.StartedAt ?? row.CreatedAt })
                .Distinct()
                .OrderByDescending(row => row.LocalDate).ThenByDescending(row => row.Started)
                .Take(2)
                .ToListAsync(cancellationToken);
            if (latest.Count == 0)
            {
                continue;
            }

            var sessionIds = latest.Select(row => row.Id).ToList();
            var sets = await db.WorkoutSets.AsNoTracking()
                .Where(set => set.UserId == userId && sessionIds.Contains(set.SessionId) && set.ExerciseId == id)
                .OrderBy(set => set.Position)
                .ToListAsync(cancellationToken);
            List<WorkoutSetView> On(Guid session) => sets.Where(set => set.SessionId == session).Select(ToView).ToList();
            var earlier = latest.Count > 1 ? new WorkoutSetsOn(latest[1].Id, latest[1].LocalDate, On(latest[1].Id)) : null;

            // Ordered by kg × (30 + reps + RIR), which ranks like the estimate; the earliest wins a tie.
            var best = await db.WorkoutSets.AsNoTracking()
                .Where(set => set.UserId == userId && set.ExerciseId == id && set.SessionId != except && set.Type == SetTypes.Working
                    && set.Kg > 0 && set.Reps >= 1 && set.Reps <= EstimatedMax.MaxReps)
                .Join(db.WorkoutSessions.Where(row => row.UserId == userId && row.Status == WorkoutStatuses.Done),
                    set => set.SessionId, row => row.Id,
                    (set, row) => new { row.Id, row.LocalDate, Kg = set.Kg!.Value, Reps = set.Reps!.Value, set.Rir })
                .OrderByDescending(row => row.Kg * (30 + row.Reps + (row.Rir > 0 ? row.Rir!.Value : 0)))
                .ThenBy(row => row.LocalDate)
                .FirstOrDefaultAsync(cancellationToken);
            var bestSet = best is null
                ? null
                : new BestSet(best.Id, best.LocalDate, best.Kg, best.Reps, best.Rir, EstimatedMax.Of(SetTypes.Working, best.Kg, best.Reps, best.Rir)!.Value);
            var records = Training.Records.Of(
                await RecordSetsAsync(db, userId, id, except, cancellationToken), MeasureOf(id), TrainingNumbers.Current);
            var back = MeasureOf(id) == ExerciseMeasure.WeightReps ? await breaks.ForAsync(id, cancellationToken) : null;
            // A break wins over a try's weight.
            var start = back is null ? starts.GetValueOrDefault(id) : null;
            found[id] = new PreviousSets(latest[0].Id, latest[0].LocalDate, On(latest[0].Id), earlier, bestSet, records, back, start);
        }

        return Results.Ok(new { exercises = found });
    }

    /// <summary>
    /// The breaks lifts ease back from, for one request to <see cref="Previous"/>: the trained days and today are read
    /// once, on first use, then each lift finds its own (<see cref="EaseBack"/>).
    /// </summary>
    private sealed class EaseBackContext(AppDbContext db, string userId, Guid? except, TimeProvider clock)
    {
        private List<(DateOnly Date, string ExerciseId)>? sets;
        private DateOnly today;
        private DateOnly? offOn;

        public async Task<EaseBackInfo?> ForAsync(string exerciseId, CancellationToken cancellationToken)
        {
            if (sets is null)
            {
                today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
                offOn = await db.Profiles.AsNoTracking().Where(row => row.UserId == userId).Select(row => row.EaseOffOn).FirstOrDefaultAsync(cancellationToken);
                var rows = await db.WorkoutSets.AsNoTracking()
                    .Where(set => set.UserId == userId && set.Type != SetTypes.Warmup && set.SessionId != except)
                    .Join(db.WorkoutSessions.Where(row => row.UserId == userId && row.Status == WorkoutStatuses.Done),
                        set => set.SessionId, row => row.Id, (set, row) => new { row.LocalDate, set.ExerciseId })
                    .Distinct()
                    .ToListAsync(cancellationToken);
                sets = rows.Select(row => (row.LocalDate, row.ExerciseId)).ToList();
            }

            var settings = TrainingNumbers.Current.EaseBack;
            var muscles = EaseBack.MusclesOf(exerciseId, ExerciseCatalog.Current);
            if (EaseBack.Gap(EaseBack.TrainedDays(sets, exerciseId, muscles, ExerciseCatalog.Current), today, settings) is not { } gap)
            {
                return null;
            }

            // The lift's usual weight: its sets the last time before the break.
            var usual = await db.WorkoutSets.AsNoTracking()
                .Where(set => set.UserId == userId && set.ExerciseId == exerciseId && set.SessionId != except)
                .Join(db.WorkoutSessions.Where(row => row.UserId == userId && row.Status == WorkoutStatuses.Done && row.LocalDate <= gap.LastBefore),
                    set => set.SessionId, row => row.Id, (set, row) => new { row.Id, row.LocalDate, Started = row.StartedAt ?? row.CreatedAt })
                .Distinct()
                .OrderByDescending(row => row.LocalDate).ThenByDescending(row => row.Started)
                .FirstOrDefaultAsync(cancellationToken);
            if (usual is null)
            {
                return null;
            }

            var usualSets = await db.WorkoutSets.AsNoTracking()
                .Where(set => set.UserId == userId && set.SessionId == usual.Id && set.ExerciseId == exerciseId)
                .OrderBy(set => set.Position)
                .ToListAsync(cancellationToken);
            return new EaseBackInfo(gap.LastBefore, gap.Back, gap.Days, gap.Share, usual.Id, usual.LocalDate,
                usualSets.Select(ToView).ToList(), offOn > gap.LastBefore);
        }
    }

    /// <summary>
    /// One exercise's numbers (docs/training.md → Workout numbers): its records so far and rep records, and over the
    /// range (as Progress) a row per workout with its best set's estimated max and range, and the totals.
    /// </summary>
    private static async Task<IResult> ExerciseNumbers(
        ClaimsPrincipal principal,
        string exerciseId,
        string? range,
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

        if (!ProgressMath.TryRange(range, out var normalized))
        {
            return ApiResults.Error(ProgressMath.BadRange);
        }

        var userId = Caller.Id(principal);
        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        var numbers = TrainingNumbers.Current;
        var sets = (await RecordSetsAsync(db, userId, exerciseId, null, cancellationToken)).Where(set => set.Date <= today).ToList();
        var from = ProgressMath.WindowStart(today, normalized, sets.Count > 0 ? sets[0].Date : null);
        var (days, totals) = ExerciseHistory.Of(sets, exercise.Measure, numbers, from);
        var records = Training.Records.Of(sets, exercise.Measure, numbers);
        // The plan each workout was done from, for the plan row under the chart.
        var ids = days.Select(day => day.WorkoutId).ToList();
        var planOf = await db.WorkoutSessions.AsNoTracking()
            .Where(row => row.UserId == userId && row.PlanId != null && ids.Contains(row.Id))
            .Select(row => new { row.Id, row.PlanId })
            .ToDictionaryAsync(row => row.Id, row => row.PlanId, cancellationToken);
        days = [.. days.Select(day => day with { PlanId = planOf.GetValueOrDefault(day.WorkoutId) })];

        return Results.Ok(new
        {
            exerciseId,
            measure = exercise.Measure,
            range = normalized,
            from,
            to = today,
            records = records.Records,
            repRecords = records.RepRecords,
            days,
            totals,
        });
    }

    /// <summary>
    /// Training by the week over a range (as Progress), each week from its first day (docs/training.md → Workout
    /// numbers): workouts against the plan's days, totals, and the run of weeks on plan (or active weeks with none).
    /// </summary>
    private static async Task<IResult> Weeks(
        ClaimsPrincipal principal,
        string? range,
        AppDbContext db,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (!ProgressMath.TryRange(range, out var normalized))
        {
            return ApiResults.Error(ProgressMath.BadRange);
        }

        var userId = Caller.Id(principal);
        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        var numbers = TrainingNumbers.Current;
        var done = db.WorkoutSessions.AsNoTracking().Where(row => row.UserId == userId && row.Status == WorkoutStatuses.Done && row.LocalDate <= today);
        var sessions = await done.Select(row => new { row.Id, row.LocalDate, row.StartedAt, row.EndedAt }).ToListAsync(cancellationToken);
        var first = sessions.Count > 0 ? sessions.Min(row => row.LocalDate) : (DateOnly?)null;
        var from = numbers.WeekStart(ProgressMath.WindowStart(today, normalized, first));
        var counted = await db.WorkoutSets.AsNoTracking()
            .Where(set => set.UserId == userId && set.DoneAt != null && set.Type != SetTypes.Warmup)
            .Join(done.Where(row => row.LocalDate >= from), set => set.SessionId, row => row.Id,
                (set, row) => new { set.SessionId, set.Kg, set.Reps, set.Metres })
            .ToListAsync(cancellationToken);
        var bySession = counted.ToLookup(set => set.SessionId);
        var workouts = sessions
            .Where(row => row.LocalDate >= from)
            .Select(row =>
            {
                var sets = bySession[row.Id].ToList();
                int? seconds = row.StartedAt is { } start && row.EndedAt is { } end ? (int)(end - start).TotalSeconds : null;
                return new WeekWorkout(
                    row.LocalDate,
                    seconds,
                    sets.Count,
                    sets.Sum(set => set.Reps ?? 0),
                    sets.Sum(set => (set.Kg ?? 0) * (set.Reps ?? 0)),
                    sets.Where(set => set.Kg is null).Sum(set => set.Metres ?? 0));
            });
        // Every active plan's days (one plan per kind, all at once).
        var plans = await db.TrainingPlans.AsNoTracking().Active()
            .Where(row => row.UserId == userId)
            .Select(row => new PlanDays(row.Weekdays, row.StartDate, row.Id, row.Kind))
            .ToListAsync(cancellationToken);
        var life = await LifeCalendar.ReadAsync(db, userId, cancellationToken);
        var history = await PlanWeeks.LoadAsync(db, userId, from, today, numbers, cancellationToken);
        var lines = await PlanWeeks.ReadAsync(db, userId, history, from, today, numbers, life, cancellationToken);

        return Results.Ok(new
        {
            range = normalized,
            from,
            to = today,
            plan = plans.Count == 0 ? null : new { days = plans.Sum(item => item.Weekdays.Distinct().Count()), startDate = plans.Min(item => item.StartDate) },
            weeks = TrainingWeeks.Of(workouts, from, today, plans, numbers, life).Select(week => week with { Plans = lines.GetValueOrDefault(week.Start) }).ToList(),
            run = TrainingWeeks.Run(sessions.Select(row => row.LocalDate), today, plans, numbers, life),
        });
    }

    /// <summary>
    /// Home's Training numbers card over a range (as Progress; the app asks for 1y or all and slices its windows out),
    /// in one read of the caller's done workouts, weigh-ins, food days and targets (docs/training.md → Training numbers
    /// card): the weeks with cardio time and records, each lift's est. max per day (light days marked), the big three's
    /// total for your weight, estimated VO2 max from runs, the picks, each week's effort, sets per muscle and protein, each
    /// lift's muscles, the diet phases from the targets' history, and how steep a cut going now is. Worked out on each
    /// request; nothing estimated is stored.
    /// </summary>
    private static async Task<IResult> Numbers(
        ClaimsPrincipal principal,
        string? range,
        AppDbContext db,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        if (!ProgressMath.TryRange(range, out var normalized))
        {
            return ApiResults.Error(ProgressMath.BadRange);
        }

        var userId = Caller.Id(principal);
        var today = await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken);
        var numbers = TrainingNumbers.Current;
        var library = ExerciseCatalog.Current;
        var done = db.WorkoutSessions.AsNoTracking().Where(row => row.UserId == userId && row.Status == WorkoutStatuses.Done && row.LocalDate <= today);
        var sessions = await done.Select(row => new { row.Id, row.LocalDate, row.StartedAt, row.EndedAt }).ToListAsync(cancellationToken);
        var earliest = sessions.Count > 0 ? sessions.Min(row => row.LocalDate) : (DateOnly?)null;
        var from = ProgressMath.WindowStart(today, normalized, earliest);
        var weekFrom = numbers.WeekStart(from);

        // Every set of every done workout: records are measured against all the workouts before, and a total carries
        // each lift's last est. max forward.
        var rows = await db.WorkoutSets.AsNoTracking()
            .Where(set => set.UserId == userId)
            .Join(done, set => set.SessionId, row => row.Id, (set, row) => new
            {
                row.Id,
                row.LocalDate,
                Started = row.StartedAt ?? row.CreatedAt,
                set.ExerciseId,
                set.Position,
                set.Type,
                Done = set.DoneAt != null,
                set.Kg,
                set.Reps,
                set.Rir,
                set.Seconds,
                set.Metres,
            })
            .OrderBy(row => row.LocalDate).ThenBy(row => row.Started).ThenBy(row => row.Position)
            .ToListAsync(cancellationToken);
        var sets = rows
            .Select(row => new CardSet(row.ExerciseId, new RecordSet(row.Id, row.LocalDate, row.Type, row.Done, row.Kg, row.Reps, row.Rir, row.Seconds, row.Metres)))
            .ToList();

        var weighIns = await db.WeighIns.AsNoTracking()
            .Where(row => row.UserId == userId && row.LocalDate <= today)
            .OrderBy(row => row.LocalDate)
            .Select(row => new { row.LocalDate, row.Kg })
            .ToListAsync(cancellationToken);
        var trend = TrendWeight.Compute(weighIns.Select(row => (row.LocalDate, row.Kg)).ToList(), today)
            .Days.Where(day => !day.Gap).ToDictionary(day => day.Date, day => new BodyWeight(day.TrendKg, day.BandKg));
        BodyWeight? WeightOn(DateOnly day) => trend.GetValueOrDefault(day);

        var profile = await db.Profiles.AsNoTracking()
            .Where(row => row.UserId == userId)
            .Select(row => new { row.Sex, row.BigThree, row.CardLifts })
            .FirstOrDefaultAsync(cancellationToken);
        // Every active plan's days (one plan per kind, all at once).
        var plans = await db.TrainingPlans.AsNoTracking().Active()
            .Where(row => row.UserId == userId)
            .Select(row => new PlanDays(row.Weekdays, row.StartDate, row.Id, row.Kind))
            .ToListAsync(cancellationToken);
        var life = await LifeCalendar.ReadAsync(db, userId, cancellationToken);

        var lifts = TrainingCard.Lifts(sets, MeasureOf, WeightOn, numbers);
        var (bigThree, picked) = TrainingCard.Picks(profile?.BigThree, profile?.CardLifts, lifts, numbers);
        var bigLifts = bigThree.Select(id => lifts.FirstOrDefault(lift => lift.ExerciseId == id)).ToList();
        var relative = bigLifts.All(lift => lift is not null)
            ? TrainingCard.Relative(bigLifts!, WeightOn, profile?.Sex, numbers)
            : [];

        var bySession = sets.Where(row => row.Set.Counts).ToLookup(row => row.Set.WorkoutId);
        var workouts = sessions
            .Where(row => row.LocalDate >= weekFrom)
            .Select(row =>
            {
                var counted = bySession[row.Id].Select(item => item.Set).ToList();
                int? seconds = row.StartedAt is { } start && row.EndedAt is { } end ? (int)(end - start).TotalSeconds : null;
                return new WeekWorkout(
                    row.LocalDate,
                    seconds,
                    counted.Sum(set => WorkoutRules.Worth(set.Type)),
                    counted.Sum(set => set.Reps ?? 0),
                    counted.Sum(set => (set.Kg ?? 0) * (set.Reps ?? 0)),
                    counted.Where(set => set.Kg is null).Sum(set => set.Metres ?? 0));
            })
            .ToList();
        var cardioByDay = TrainingCard.CardioByDay(sets, id => library.Find(id)?.Category == "cardio");
        var history = await PlanWeeks.LoadAsync(db, userId, weekFrom, today, numbers, cancellationToken, everyPlan: true);
        var lines = await PlanWeeks.ReadAsync(db, userId, history, weekFrom, today, numbers, life, cancellationToken);
        var trainingWeeks = TrainingWeeks.Of(workouts, weekFrom, today, plans, numbers, life)
            .Select(week => week with { Plans = lines.GetValueOrDefault(week.Start) })
            .ToList();

        // The targets' history, for each week's protein and the diet phases under the Strength chart.
        var targets = await db.TargetHistories.AsNoTracking()
            .Where(row => row.UserId == userId && row.EffectiveDate <= today)
            .OrderBy(row => row.EffectiveDate).ThenBy(row => row.CreatedAt).ThenBy(row => row.Id)
            .Select(row => new { row.EffectiveDate, row.Kcal, row.ProteinGrams, row.Tdee })
            .ToListAsync(cancellationToken);
        var food = await db.LogEntries.AsNoTracking()
            .Where(row => row.UserId == userId && row.DeletedAt == null && row.LocalDate >= weekFrom && row.LocalDate <= today)
            .GroupBy(row => row.LocalDate)
            .Select(group => new { Date = group.Key, Kcal = group.Sum(row => row.Kcal), Protein = group.Sum(row => row.Protein) })
            .ToListAsync(cancellationToken);

        var weeks = TrainingCard.Weeks(
            trainingWeeks,
            cardioByDay,
            TrainingCard.RecordsByDay(sets, MeasureOf, numbers),
            numbers,
            TrainingCard.Efforts(sets.Where(row => row.Set.Date >= weekFrom), library, numbers),
            TrainingCard.SoFar(workouts, cardioByDay, today, numbers),
            ProteinWeeks.Of(
                food.Select(day => (day.Date, day.Kcal, day.Protein)).ToList(),
                targets.Select(row => (row.EffectiveDate, row.Kcal, row.ProteinGrams)).ToList(),
                WeightOn,
                trainingWeeks.Select(week => week.Start),
                today,
                numbers));
        var phases = TrainingCard.Phases(targets.Select(row => (row.EffectiveDate, row.Kcal, row.Tdee)).ToList(), today, numbers.Card.Phases);

        var shown = bigThree.Concat(picked).ToHashSet();
        var planRir = PlanWeeks.RirByDay(history);
        return Results.Ok(new
        {
            range = normalized,
            from,
            to = today,
            earliest,
            plan = plans.Count == 0 ? null : new { days = plans.Sum(item => item.Weekdays.Distinct().Count()), startDate = plans.Min(item => item.StartDate) },
            weeks,
            run = TrainingWeeks.Run(sessions.Select(row => row.LocalDate), today, plans, numbers, life),
            lifts = LightWeeks.Mark(lifts, LightWeeks.Days(lifts, history, life, today, numbers))
                .Select(lift => lift with
                {
                    Points = lift.Points.Where(point => point.Date >= from)
                        .Select(point => planRir.TryGetValue(point.Date, out var rir) ? point with { PlanRir = rir } : point)
                        .ToList(),
                })
                .Where(lift => lift.Points.Count > 0 || shown.Contains(lift.ExerciseId))
                .ToList(),
            names = lifts.Select(lift => lift.ExerciseId).Concat(shown).Distinct()
                .ToDictionary(id => id, id => library.Find(id)?.Name ?? id),
            bigThree,
            picks = picked,
            sex = profile?.Sex is Sexes.Male or Sexes.Female ? profile.Sex : null,
            relative = relative.Where(point => point.Date >= from).ToList(),
            vo2 = TrainingCard.Vo2(sets, numbers).Where(point => point.Date >= from).ToList(),
            muscles = TrainingCard.MusclesOf(lifts.Select(lift => lift.ExerciseId), library),
            phases = phases.Where(phase => phase.To >= from).ToList(),
            diet = await SteepCut.ReadAsync(db, userId, today, phases.LastOrDefault(), sessions.Select(row => row.LocalDate).ToList(), life, numbers, cancellationToken),
        });
    }

    /// <summary>What an exercise records, for its records; load and reps for one the library doesn't know.</summary>
    private static string MeasureOf(string exerciseId) => ExerciseCatalog.Current.Find(exerciseId)?.Measure ?? ExerciseMeasure.WeightReps;

    /// <summary>An exercise's sets in done workouts, oldest first (by day, start, then place), leaving out <paramref name="except"/>.</summary>
    private static async Task<List<RecordSet>> RecordSetsAsync(AppDbContext db, string userId, string exerciseId, Guid? except, CancellationToken cancellationToken)
    {
        var rows = await db.WorkoutSets.AsNoTracking()
            .Where(set => set.UserId == userId && set.ExerciseId == exerciseId && set.SessionId != except)
            .Join(db.WorkoutSessions.Where(row => row.UserId == userId && row.Status == WorkoutStatuses.Done),
                set => set.SessionId, row => row.Id,
                (set, row) => new
                {
                    row.Id,
                    row.LocalDate,
                    Started = row.StartedAt ?? row.CreatedAt,
                    set.Position,
                    set.Type,
                    Done = set.DoneAt != null,
                    set.Kg,
                    set.Reps,
                    set.Rir,
                    set.Seconds,
                    set.Metres,
                })
            .OrderBy(row => row.LocalDate).ThenBy(row => row.Started).ThenBy(row => row.Position)
            .ToListAsync(cancellationToken);
        return rows.Select(row => new RecordSet(row.Id, row.LocalDate, row.Type, row.Done, row.Kg, row.Reps, row.Rir, row.Seconds, row.Metres)).ToList();
    }

    private static async Task<IResult> Delete(ClaimsPrincipal principal, Guid id, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        // Gone already is fine: a delete sent twice (offline, then again) does the same as once.
        var userId = Caller.Id(principal);
        await db.WorkoutSessions.Where(row => row.Id == id && row.UserId == userId).ExecuteDeleteAsync(cancellationToken);
        return Results.NoContent();
    }

    private static WorkoutView ToView(WorkoutSession session) => new(
        session.Id,
        session.Kind,
        session.LocalDate,
        session.Name,
        session.Status,
        session.StartedAt,
        session.EndedAt,
        session.Notes,
        session.PlanWorkoutId,
        session.SequencePosition,
        session.UpdatedAt,
        session.Sets.OrderBy(set => set.Position).Select(ToView).ToList(),
        TimedBlocks.Deserialize(session.Blocks),
        PlanStamp.Of(session),
        session.Effort,
        session.PlanLink,
        session.PlanTurnId);

    private static WorkoutSetView ToView(WorkoutSet set) => new(
        set.ExerciseId, set.Block, set.Type, set.Reps, set.Kg, set.Rir, set.Seconds, set.Metres, set.Calories, set.DoneAt);

    private static WorkoutSummary ToSummary(WorkoutSession session)
    {
        var ordered = session.Sets.OrderBy(set => set.Position).ToList();
        return new WorkoutSummary(
            session.Id,
            session.Kind,
            session.LocalDate,
            session.Name,
            session.Status,
            session.StartedAt,
            session.EndedAt,
            session.PlanWorkoutId,
            session.SequencePosition,
            session.UpdatedAt,
            ordered.Select(set => set.ExerciseId).Distinct().ToList(),
            WorkoutRules.SetCount(ordered),
            WorkoutRules.Volume(ordered),
            WorkoutRules.Distance(ordered),
            PlanStamp.Of(session),
            session.Effort,
            session.PlanLink);
    }
}
