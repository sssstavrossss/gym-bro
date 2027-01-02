using System.Text.Json;
using System.Text.Json.Serialization;
using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Training;

/// <summary>What a plan is for (docs/training.md, Plan history). One active plan per kind.</summary>
public static class PlanKinds
{
    public const string Gym = "gym";
    public const string Hybrid = "hybrid";
    public const string Cardio = "cardio";
    public const string Mobility = "mobility";

    public static readonly IReadOnlySet<string> All = new HashSet<string>([Gym, Hybrid, Cardio, Mobility]);

    /// <summary>
    /// The kind a split's plan is: Hyrox's is hybrid, every other split's is gym. Your own is the kind asked for (Add a
    /// plan → Hybrid → Start from scratch), else the kind it already is, else gym.
    /// </summary>
    public static string Of(string split, string? asked = null, string? was = null) => split switch
    {
        Splits.Hyrox => Hybrid,
        Splits.Custom => asked is Gym or Hybrid ? asked : was is Gym or Hybrid ? was : Gym,
        _ => Gym,
    };

    /// <summary>
    /// Cardio and Mobility: made from scratch (<see cref="ScratchPlans"/>), a name and a usual time for each workout,
    /// with no blocks, lighter weeks or easing in. Up next counts the week instead.
    /// </summary>
    public static bool Scratch(string? kind) => kind is Cardio or Mobility;

    /// <summary>The order active plans are listed in: by kind, then the older first.</summary>
    private static readonly string[] Order = [Gym, Hybrid, Cardio, Mobility];

    public static IEnumerable<TrainingPlan> Ordered(IEnumerable<TrainingPlan> plans) =>
        plans.OrderBy(plan => Rank(plan.Kind)).ThenBy(plan => plan.CreatedAt);

    /// <summary>Where a kind sorts: Gym, Hybrid, Cardio, Mobility, then any other.</summary>
    public static int Rank(string? kind) => Array.IndexOf(Order, kind) is var index and >= 0 ? index : Order.Length;
}

/// <summary>What a plan's workouts log by default: every set, or just the session (time, effort, a note).</summary>
public static class PlanLogs
{
    public const string Sets = "sets";
    public const string Session = "session";
}

/// <summary>Where a plan came from.</summary>
public static class PlanSources
{
    /// <summary>Made by the generator from the setup's answers.</summary>
    public const string Built = "built";

    /// <summary>Your own split, filled in by hand.</summary>
    public const string Own = "own";

    /// <summary>A past plan used again (<see cref="TrainingPlan.SourcePlanId"/>).</summary>
    public const string Again = "again";

    /// <summary>Picked from the plan library and fitted to you (<see cref="TrainingPlan.LibraryId"/>, <see cref="PlanLibrary"/>).</summary>
    public const string Library = "library";

    /// <summary>Started from someone's share link and fitted to you (<see cref="TrainingPlan.ShareId"/>, <see cref="PlanShares"/>).</summary>
    public const string Shared = "shared";

    /// <summary>Started from a plan imported from text, photos or a PDF (<see cref="TrainingPlan.ImportedId"/>, <see cref="PlanImports"/>).</summary>
    public const string Imported = "imported";

    /// <summary>Started from a plan made from your workouts (<see cref="TrainingPlan.ImportedId"/>, <see cref="PlanFromWorkouts"/>).</summary>
    public const string Workouts = "workouts";

    public static string Of(string split) => split == Splits.Custom ? Own : Built;

    /// <summary>
    /// A plan taken as written, from the library, a share link or an import: all its workouts take turns whatever the
    /// days, and Use this plan can be undone right after.
    /// </summary>
    public static bool Taken(string source) => source is Library or Shared or Imported or Workouts;
}

public static class PlanStatuses
{
    public const string Active = "active";
    public const string Ended = "ended";
}

/// <summary>Why a plan ended.</summary>
public static class PlanEndReasons
{
    /// <summary>Ended by hand.</summary>
    public const string Stopped = "stopped";

    /// <summary>A new plan of its kind took its place (Make a new plan after a break, Use again).</summary>
    public const string Replaced = "replaced";
}

/// <summary>What made a version (<see cref="TrainingPlanVersion.Reason"/>).</summary>
public static class PlanVersionReasons
{
    /// <summary>The plan as it was made.</summary>
    public const string Started = "started";

    /// <summary>The setup's answers changed (days, minutes, split, kit …).</summary>
    public const string Answers = "answers";

    /// <summary>A workout changed by hand.</summary>
    public const string Workout = "workout";

    /// <summary>Start the block again after a break: the same workouts, new ids, Ease in on.</summary>
    public const string Return = "return";

    /// <summary>The answer after a break changed back before a workout: what it replaced is back.</summary>
    public const string Undo = "undo";

    /// <summary>Accessories swapped for the next block, or the swaps changed or undone (<see cref="AccessorySwaps"/>).</summary>
    public const string Swaps = "swaps";

    /// <summary>A thing to try for a stuck lift went into the plan (<see cref="LiftTries"/>).</summary>
    public const string Try = "try";

    /// <summary>A try was taken back out: stopped, undone, or a swap that reached its end.</summary>
    public const string TryBack = "tryBack";
}

/// <summary>Things that happen to a plan besides its versions (<see cref="TrainingPlanEvent.Kind"/>).</summary>
public static class PlanEventKinds
{
    /// <summary>Go lighter: the lighter week early, from <see cref="TrainingPlanEvent.Position"/>.</summary>
    public const string Lighter = "lighter";

    /// <summary>Back after a break, with the answer in <see cref="TrainingPlanEvent.Detail"/>.</summary>
    public const string Return = "return";

    /// <summary>The plan ended, why in <see cref="TrainingPlanEvent.Detail"/>.</summary>
    public const string Ended = "ended";
}

/// <summary>
/// A version's content: the answers and workouts as they were, with a format number so an older version still reads
/// after the shape grows. Written once and never changed.
/// </summary>
public sealed record PlanContent(
    int Format,
    string? Name,
    string Log,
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
    bool LighterWeek,
    IReadOnlyList<PlanWorkout> Workouts,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<string>? Priorities = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] int BlocksBefore = 0,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<PastDays>? PastDays = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<Guid>? TurnOrder = null)
{
    public const int CurrentFormat = 1;
}

/// <summary>Up to place <paramref name="Until"/> of the sequence, a week was <paramref name="Days"/> workouts.</summary>
public sealed record PastDays(int Until, int Days);

/// <summary>
/// What a plan's blocks are counted from: its days a week and the ones it had before, the weeks of a block, the lighter
/// weeks taken early, and the blocks before its sequence last started again.
/// </summary>
public sealed record BlockCount(int Days, int BlockWeeks, IReadOnlyList<int> LighterPlaces, int BlocksBefore, IReadOnlyList<PastDays> PastDays)
{
    public static BlockCount Of(TrainingPlan plan) =>
        new(plan.Weekdays.Length, plan.BlockWeeks, plan.LighterPlaces, plan.BlocksBefore, plan.PastDays);

    /// <summary>As a version of the plan counted them, with the lighter weeks of its sequence.</summary>
    public static BlockCount Of(PlanContent content, IReadOnlyList<int> lighterPlaces) =>
        new(content.Weekdays.Count, content.BlockWeeks, lighterPlaces, content.BlocksBefore, content.PastDays ?? []);
}

/// <summary>Where a place in the sequence falls: its block and week, and whether it's an early lighter week.</summary>
public sealed record BlockWeek(int Block, int Week, bool Early);

/// <summary>
/// The plan as a record over time (docs/training.md, Plan history): versions on every save that changes it, events,
/// and the stamp each workout done from it keeps. Endpoints call these; the rules live here.
/// </summary>
public static class PlanRecord
{
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);

    public static IQueryable<TrainingPlan> Active(this IQueryable<TrainingPlan> plans) => plans.Where(row => row.Status == PlanStatuses.Active);

    public static PlanContent ContentOf(TrainingPlan plan) => new(
        PlanContent.CurrentFormat,
        plan.Name,
        plan.Log,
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
        plan.LighterWeek,
        PlanWorkouts.Parse(plan.Workouts),
        // Balanced writes nothing, so a version from before priorities reads the same.
        plan.Priorities is { Length: > 0 } ? plan.Priorities : null,
        plan.BlocksBefore,
        plan.PastDays is { Count: > 0 } ? plan.PastDays : null,
        plan.TurnOrder is { Length: > 0 } ? plan.TurnOrder : null);

    public static string Serialize(PlanContent content) => JsonSerializer.Serialize(content, Options);

    public static PlanContent? Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return null;
        }

        try
        {
            return JsonSerializer.Deserialize<PlanContent>(json, Options);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    /// <summary>
    /// Mirrors the app's blockAt (lib/plan.ts): a week of the block is as many plan workouts as the plan had days a week
    /// then. Where the days changed, the week the plan was in goes on at its new length, and always has the next place.
    /// Go lighter makes a week from its place the lighter week, then a new block starts.
    /// </summary>
    public static BlockWeek BlockAt(int position, BlockCount count)
    {
        var blockWeeks = Math.Max(1, count.BlockWeeks);
        int DaysAfter(int changes) => Math.Max(1, changes < count.PastDays.Count ? count.PastDays[changes].Days : count.Days);
        // Days changed where a lighter week starts count for it, so the changes come first.
        var marks = count.PastDays.Select((change, at) => (Place: change.Until, Days: (int?)DaysAfter(at + 1)))
            .Concat(count.LighterPlaces.Select(place => (Place: place, Days: (int?)null)))
            .OrderBy(mark => mark.Place);

        // The week counted so far: its first place, the one after its last, and the weeks and blocks before it.
        var days = DaysAfter(0);
        var (start, end, weeks, blocks, early) = (0, days, 0, count.BlocksBefore, false);
        void MoveTo(int place)
        {
            if (place < end)
            {
                return;
            }

            (weeks, blocks, early) = early ? (0, blocks + weeks / blockWeeks + 1, false) : (weeks + 1, blocks, false);
            var whole = (place - end) / days;
            (weeks, start) = (weeks + whole, end + whole * days);
            end = start + days;
        }

        foreach (var mark in marks.TakeWhile(mark => mark.Place <= position))
        {
            MoveTo(mark.Place);
            if (mark.Days is { } now)
            {
                days = now;
                end = Math.Max(start + days, mark.Place + 1);
            }
            else if (!early)
            {
                (start, end, early) = (mark.Place, mark.Place + days, true);
            }
        }

        MoveTo(position);
        return new BlockWeek(blocks + weeks / blockWeeks + 1, weeks % blockWeeks + 1, early);
    }

    /// <summary>Where a place in the plan's sequence now falls.</summary>
    public static BlockWeek BlockAt(TrainingPlan plan, int position) => BlockAt(position, BlockCount.Of(plan));

    /// <summary>How many places the block with <paramref name="position"/> in it has.</summary>
    public static int PlacesInBlock(int position, BlockCount count)
    {
        var block = BlockAt(position, count).Block;
        var (first, after) = (position, position + 1);
        while (first > 0 && BlockAt(first - 1, count).Block == block)
        {
            first--;
        }

        while (BlockAt(after, count).Block == block)
        {
            after++;
        }

        return after - first;
    }

    /// <summary>
    /// The past days once the plan goes from <paramref name="was"/> to <paramref name="now"/> days a week, its next
    /// workout at <paramref name="next"/>: that workout keeps its block and week. Changing again before it's done
    /// replaces the change there.
    /// </summary>
    public static IReadOnlyList<PastDays> Changed(IReadOnlyList<PastDays> past, int next, int was, int now)
    {
        if (was == now)
        {
            return past;
        }

        if (next == 0)
        {
            return [];
        }

        var kept = past.Where(change => change.Until < next);
        var before = past.FirstOrDefault(change => change.Until >= next)?.Days ?? was;
        return before == now ? [.. kept] : [.. kept, new PastDays(next, before)];
    }

    /// <summary>What the plan stores of its order once it <paramref name="has"/> these in place of the workouts it <paramref name="had"/> (<see cref="PlanTurns.Kept"/>).</summary>
    public static Guid[] OrderWith(TrainingPlan plan, IReadOnlyList<PlanWorkout> had, IReadOnlyList<Guid> has, IReadOnlyList<Guid>? listed) =>
        PlanTurns.Kept(has, plan.TurnOrder is { Length: > 0 } order ? order : [.. had.Select(item => item.Id)], listed);

    /// <summary>
    /// After an edit gave the plan its days and workouts: the sequence carries on, its weeks so far as long as they were
    /// and the workouts it <paramref name="had"/> and dropped still in its turns (where <paramref name="listed"/> has
    /// them, <see cref="PlanTurns.Kept"/>), or starts again when none of them is left. Call before the version is saved.
    /// Returns the next place.
    /// </summary>
    public static async Task<int> CarryOnAsync(
        AppDbContext db,
        TrainingPlan plan,
        IReadOnlyList<PlanWorkout> had,
        int daysWere,
        CancellationToken cancellationToken,
        IReadOnlyList<Guid>? listed = null)
    {
        var has = PlanWorkouts.Parse(plan.Workouts).Select(item => item.Id).ToList();
        if (had.Count > 0 && !had.Any(item => has.Contains(item.Id)))
        {
            await RestartAsync(db, plan, cancellationToken);
            // There's no Start the block again left to undo.
            plan.ReturnUndo = null;
        }
        else
        {
            plan.TurnOrder = OrderWith(plan, had, has, listed);
        }

        var next = await NextPositionAsync(db, plan, cancellationToken);
        plan.PastDays = Changed(plan.PastDays, next, daysWere, plan.Weekdays.Length);
        return next;
    }

    /// <summary>
    /// The plan's sequence starts again (Start the block again, a new split), with its workouts' new ids: no lighter
    /// week taken early, days changed or workouts dropped, and its first block numbered on from the last one with a workout.
    /// Call before the version is saved.
    /// </summary>
    public static async Task RestartAsync(AppDbContext db, TrainingPlan plan, CancellationToken cancellationToken)
    {
        var reached = await db.WorkoutSessions
            .Where(row => row.UserId == plan.UserId && row.PlanId == plan.Id)
            .MaxAsync(row => row.PlanBlock, cancellationToken);
        plan.BlocksBefore = Math.Max(plan.BlocksBefore, reached ?? 0);
        plan.LighterPlaces = [];
        plan.PastDays = [];
        plan.TurnOrder = [];
    }

    /// <summary>
    /// Adds a version when the plan's content differs from its latest version's, or when it has none. Every save
    /// that changes the plan makes one, used or not; none is overwritten. Call before SaveChanges, with the plan's
    /// workouts as they'll be saved. Returns the version added, if any.
    /// </summary>
    public static async Task<TrainingPlanVersion?> SnapshotAsync(
        AppDbContext db,
        TrainingPlan plan,
        string reason,
        DateOnly today,
        int fromPosition,
        DateTimeOffset now,
        CancellationToken cancellationToken,
        Guid? workoutId = null)
    {
        var content = Serialize(ContentOf(plan));
        var latest = await db.TrainingPlanVersions.AsNoTracking()
            .Where(row => row.PlanId == plan.Id)
            .OrderByDescending(row => row.Number)
            .Select(row => new { row.Number, row.Content })
            .FirstOrDefaultAsync(cancellationToken);
        // Also count versions added in this unit of work but not saved yet.
        var pending = db.ChangeTracker.Entries<TrainingPlanVersion>()
            .Where(entry => entry.State == EntityState.Added && entry.Entity.PlanId == plan.Id)
            .Select(entry => entry.Entity)
            .OrderByDescending(row => row.Number)
            .FirstOrDefault();
        var number = Math.Max(latest?.Number ?? 0, pending?.Number ?? 0);
        var latestContent = pending is not null && pending.Number == number ? pending.Content : latest?.Content;
        if (latestContent is not null && Same(latestContent, content))
        {
            return null;
        }

        var version = new TrainingPlanVersion
        {
            Id = Guid.NewGuid(),
            PlanId = plan.Id,
            UserId = plan.UserId,
            Number = number + 1,
            FromDate = today,
            FromPosition = fromPosition,
            Reason = number == 0 ? PlanVersionReasons.Started : reason,
            WorkoutId = workoutId,
            Content = content,
            CreatedAt = now,
        };
        db.TrainingPlanVersions.Add(version);
        return version;
    }

    /// <summary>Postgres jsonb reorders keys, so compare parsed content, not text.</summary>
    private static bool Same(string stored, string next)
    {
        try
        {
            using var a = JsonDocument.Parse(stored);
            using var b = JsonDocument.Parse(next);
            return JsonElement.DeepEquals(a.RootElement, b.RootElement);
        }
        catch (JsonException)
        {
            return false;
        }
    }

    /// <summary>
    /// How far the plan's sequence has got: the highest place done or skipped from one of its workouts, or from one it
    /// dropped since the sequence started. A new split has new workout ids, so it starts again at the first workout.
    /// </summary>
    public static async Task<int?> LastPositionAsync(AppDbContext db, TrainingPlan plan, CancellationToken cancellationToken)
    {
        var ids = PlanTurns.OrderOf(plan).Select(id => (Guid?)id).ToList();
        return await db.WorkoutSessions
            .Where(row => row.UserId == plan.UserId && ids.Contains(row.PlanWorkoutId))
            .MaxAsync(row => row.SequencePosition, cancellationToken);
    }

    /// <summary>The next place in the sequence, where a version saved now starts.</summary>
    public static async Task<int> NextPositionAsync(AppDbContext db, TrainingPlan plan, CancellationToken cancellationToken) =>
        (await LastPositionAsync(db, plan, cancellationToken) ?? -1) + 1;

    /// <summary>Each block as it went, from the workouts' stamps: its first and last day, done and skipped.</summary>
    public static IReadOnlyList<Endpoints.PlanBlockView> Blocks(IEnumerable<(int? Block, DateOnly Date, string Status)> sessions) =>
    [
        .. sessions
            .Where(row => row.Block is not null)
            .GroupBy(row => row.Block!.Value)
            .OrderBy(group => group.Key)
            .Select(group => new Endpoints.PlanBlockView(
                group.Key,
                group.Min(row => row.Date),
                group.Max(row => row.Date),
                group.Count(row => row.Status == WorkoutStatuses.Done),
                group.Count(row => row.Status == WorkoutStatuses.Skipped))),
    ];

    public static TrainingPlanEvent Event(TrainingPlan plan, string kind, DateOnly on, DateTimeOffset now, int? position = null, string? detail = null) => new()
    {
        Id = Guid.NewGuid(),
        PlanId = plan.Id,
        UserId = plan.UserId,
        Kind = kind,
        On = on,
        Position = position,
        Detail = detail,
        CreatedAt = now,
    };

    /// <summary>The place is in a lighter week taken early, or before the last one.</summary>
    public static bool LighterTaken(TrainingPlan plan, int position) => position < plan.LastLighter || BlockAt(plan, position).Early;

    /// <summary>
    /// A lighter week starts at <paramref name="position"/>, and the history says so. Any that hadn't begun make way:
    /// they didn't happen. Nothing changes at a place in, or before, one that has. Saved by the caller.
    /// </summary>
    public static async Task StartLighterAsync(
        AppDbContext db, TrainingPlan plan, int position, int? last, DateOnly on, DateTimeOffset now, CancellationToken cancellationToken, string? detail = null)
    {
        while (plan.LastLighter > (last ?? -1))
        {
            await DropLighterAsync(db, plan, now, cancellationToken);
        }

        if (LighterTaken(plan, position))
        {
            return;
        }

        plan.LighterPlaces = [.. plan.LighterPlaces, position];
        plan.UpdatedAt = now;
        db.TrainingPlanEvents.Add(Event(plan, PlanEventKinds.Lighter, on, now, position, detail));
    }

    /// <summary>
    /// Takes off the plan's last lighter week, if any, with its event: it was moved or undone before it began. The ones
    /// before it stay, and so does an event at the same place from before the sequence started again. Saved by the caller.
    /// </summary>
    public static async Task DropLighterAsync(AppDbContext db, TrainingPlan plan, DateTimeOffset now, CancellationToken cancellationToken)
    {
        if (plan.LastLighter is not { } place)
        {
            return;
        }

        var dropped = await db.TrainingPlanEvents
            .Where(row => row.PlanId == plan.Id && row.UserId == plan.UserId && row.Kind == PlanEventKinds.Lighter && row.Position == place)
            .OrderByDescending(row => row.CreatedAt)
            .FirstOrDefaultAsync(cancellationToken);
        if (dropped is not null)
        {
            db.TrainingPlanEvents.Remove(dropped);
        }

        plan.LighterPlaces = plan.LighterPlaces[..^1];
        plan.UpdatedAt = now;
    }

    /// <summary>Ends a plan: kept with its versions, events and workouts, and listed under Past plans.</summary>
    public static void End(AppDbContext db, TrainingPlan plan, string reason, DateOnly today, DateTimeOffset now)
    {
        plan.Status = PlanStatuses.Ended;
        plan.EndedOn = today;
        plan.EndReason = reason;
        plan.UpdatedAt = now;
        db.TrainingPlanEvents.Add(Event(plan, PlanEventKinds.Ended, today, now, detail: reason));
    }

    /// <summary>
    /// Stamps a workout with where it sat in its plan: the plan holding its plan workout (the active one first, then
    /// any of the person's, by their versions), the latest version holding that workout, and its block and week. A
    /// stamp is set once and kept, so a later change to the plan can't rewrite the past; it's set again only when the
    /// workout's plan workout or place changes. No plan workout clears it. A free workout counted as an extra keeps
    /// its plan (set by the caller) and the plan's latest version, with no block or week: it had no place in the sequence.
    /// </summary>
    public static async Task StampAsync(AppDbContext db, WorkoutSession session, bool changed, CancellationToken cancellationToken)
    {
        if (session.PlanLink == PlanLinks.Extra && session.PlanId is { } extraFor)
        {
            if (changed || session.PlanVersion is null)
            {
                session.PlanVersion = await db.TrainingPlanVersions.AsNoTracking()
                    .Where(row => row.PlanId == extraFor && row.UserId == session.UserId)
                    .MaxAsync(row => (int?)row.Number, cancellationToken);
            }

            session.PlanBlock = null;
            session.PlanWeek = null;
            return;
        }

        if (session.PlanWorkoutId is not { } workoutId || session.SequencePosition is not { } position)
        {
            session.PlanId = null;
            session.PlanVersion = null;
            session.PlanBlock = null;
            session.PlanWeek = null;
            return;
        }

        if (!changed && session.PlanId is not null)
        {
            return;
        }

        var plans = await db.TrainingPlans.AsNoTracking()
            .Where(row => row.UserId == session.UserId)
            .OrderByDescending(row => row.Status == PlanStatuses.Active)
            .ThenByDescending(row => row.UpdatedAt)
            .Select(row => new { row.Id, row.Workouts, row.Weekdays, row.BlockWeeks, row.LighterPlaces, row.BlocksBefore, row.PastDays })
            .ToListAsync(cancellationToken);
        var versions = await db.TrainingPlanVersions.AsNoTracking()
            .Where(row => row.UserId == session.UserId)
            .OrderByDescending(row => row.Number)
            .Select(row => new { row.PlanId, row.Number, row.CreatedAt, row.Content })
            .ToListAsync(cancellationToken);

        foreach (var plan in plans)
        {
            var current = PlanWorkouts.Parse(plan.Workouts).Any(item => item.Id == workoutId);
            var contents = versions
                .Where(row => row.PlanId == plan.Id)
                .Select(row => (row.CreatedAt, row.Number, Content: Parse(row.Content)!))
                .Where(row => row.Content is not null)
                .ToList();
            var version = contents.Find(row => row.Content.Workouts.Any(item => item.Id == workoutId));
            if (!current && version.Content is null)
            {
                continue;
            }

            // The plan's own days and lighter weeks when the workout is from its current workouts; else the version's.
            var at = BlockAt(position, current
                ? new BlockCount(plan.Weekdays.Length, plan.BlockWeeks, plan.LighterPlaces, plan.BlocksBefore, plan.PastDays)
                : BlockCount.Of(version.Content!, await LighterInAsync(db, session.UserId, plan.Id, contents, version.Content!, cancellationToken)));
            // A block past the last one its sequence had begun was never one of the plan's, and its number is another's now.
            var counted = current || EndOf(contents, version.Number) is not { } next || at.Block <= next.BlocksBefore;
            session.PlanId = plan.Id;
            session.PlanVersion = version.Content is null ? null : version.Number;
            session.PlanBlock = counted ? at.Block : null;
            session.PlanWeek = counted ? at.Week : null;
            return;
        }

        session.PlanId = null;
        session.PlanVersion = null;
        session.PlanBlock = null;
        session.PlanWeek = null;
    }

    /// <summary>
    /// What the plan held next once the sequence version <paramref name="number"/> is of had ended; null while it goes on.
    /// Every version of a sequence keeps a workout of those before it, the one undoing Start the block again makes too.
    /// <paramref name="versions"/> are the plan's, latest first.
    /// </summary>
    private static PlanContent? EndOf(IReadOnlyList<(DateTimeOffset CreatedAt, int Number, PlanContent Content)> versions, int number)
    {
        var ids = new HashSet<Guid>();
        PlanContent? next = null;
        foreach (var (_, _, content) in versions.TakeWhile(row => row.Number >= number).Reverse())
        {
            if (ids.Count == 0 || content.Workouts.Any(item => ids.Contains(item.Id)))
            {
                ids.UnionWith(content.Workouts.Select(item => item.Id));
                next = null;
            }
            else
            {
                next ??= content;
            }
        }

        return next;
    }

    /// <summary>
    /// Stamps the workouts of the plan's sequence that are in no block: sent while it had ended (Start the block again),
    /// from past its last one. Call once the plan has its sequence back.
    /// </summary>
    public static async Task StampAgainAsync(AppDbContext db, TrainingPlan plan, CancellationToken cancellationToken)
    {
        var ids = PlanTurns.OrderOf(plan).Select(id => (Guid?)id).ToList();
        var waiting = db.WorkoutSessions.Where(row => row.UserId == plan.UserId && row.PlanId == plan.Id && row.PlanBlock == null && row.SequencePosition != null && ids.Contains(row.PlanWorkoutId));
        foreach (var place in await waiting.Select(row => row.SequencePosition!.Value).Distinct().ToListAsync(cancellationToken))
        {
            var at = BlockAt(place, BlockCount.Of(plan));
            await waiting.Where(row => row.SequencePosition == place)
                .ExecuteUpdateAsync(set => set.SetProperty(row => row.PlanBlock, at.Block).SetProperty(row => row.PlanWeek, at.Week), cancellationToken);
        }
    }

    /// <summary>
    /// The places of the lighter weeks taken early in the sequence <paramref name="content"/> is of. A new split clears
    /// the plan's own, so they come from its events. <paramref name="versions"/> are the plan's, latest first.
    /// </summary>
    private static async Task<IReadOnlyList<int>> LighterInAsync(
        AppDbContext db,
        string userId,
        Guid planId,
        IReadOnlyList<(DateTimeOffset CreatedAt, int Number, PlanContent Content)> versions,
        PlanContent content,
        CancellationToken cancellationToken)
    {
        var lighter = await db.TrainingPlanEvents.AsNoTracking()
            .Where(row => row.UserId == userId && row.PlanId == planId && row.Kind == PlanEventKinds.Lighter && row.Position != null)
            .Select(row => new { row.Position, row.CreatedAt })
            .ToListAsync(cancellationToken);
        return PlanWeekLighter.PlacesIn(content, lighter.Select(row => PlanWeekLighter.Of(row.Position!.Value, row.CreatedAt, versions)));
    }
}
