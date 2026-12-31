namespace GymBro.Api.Training;

public static class WorkoutKinds
{
    public const string Strength = "strength";
    public const string Cardio = "cardio";
    public const string Hybrid = "hybrid";
    public const string Mobility = "mobility";
    public const string Sport = "sport";

    public static readonly IReadOnlySet<string> All = new HashSet<string>([Strength, Cardio, Hybrid, Mobility, Sport]);

    /// <summary>
    /// The kind a workout sent without one is saved as, from its exercises: all cardio is cardio, cardio with anything
    /// else is hybrid, all stretching is mobility, and the rest (or none) is strength.
    /// </summary>
    public static string Of(IEnumerable<string> exerciseIds, ExerciseLibrary library)
    {
        var categories = exerciseIds.Distinct().Select(id => library.Find(id)?.Category).OfType<string>().ToHashSet();
        if (categories.Count == 0)
        {
            return Strength;
        }

        if (categories.Contains("cardio"))
        {
            return categories.Count == 1 ? Cardio : Hybrid;
        }

        return categories.All(category => category == "stretching") ? Mobility : Strength;
    }
}

public static class WorkoutStatuses
{
    public const string Done = "done";
    public const string Skipped = "skipped";

    public static readonly IReadOnlySet<string> All = new HashSet<string>([Done, Skipped]);
}

public static class SetTypes
{
    public const string Warmup = "warmup";
    public const string Working = "working";
    public const string Drop = "drop";

    public static readonly IReadOnlySet<string> All = new HashSet<string>([Warmup, Working, Drop]);
}

/// <summary>A workout as the app sends it: the whole session, sets in order.</summary>
public sealed class WorkoutRequest
{
    public string? Kind { get; set; }

    public DateOnly? Date { get; set; }

    /// <summary>The person's time zone, so "not in the future" means their today.</summary>
    public string? TimeZone { get; set; }

    public string? Name { get; set; }

    public string? Status { get; set; }

    public DateTimeOffset? StartedAt { get; set; }

    public DateTimeOffset? EndedAt { get; set; }

    public string? Notes { get; set; }

    /// <summary>How it felt: 1, 5 or 10 (<see cref="WorkoutEfforts"/>), or null.</summary>
    public int? Effort { get; set; }

    /// <summary>For a free workout: "extra" with <see cref="PlanId"/>, "none", or null (<see cref="PlanLinks"/>).</summary>
    public string? PlanLink { get; set; }

    /// <summary>The plan an extra counts for.</summary>
    public Guid? PlanId { get; set; }

    /// <summary>The plan workout it was done (or skipped) from, with its place in the sequence. Null for a free workout.</summary>
    public Guid? PlanWorkoutId { get; set; }

    public int? SequencePosition { get; set; }

    /// <summary>The plan workout whose turn it took, when that isn't its own: a swap, or a plan day copied in.</summary>
    public Guid? PlanTurnId { get; set; }

    /// <summary>The exercises the app asked for lighter (<see cref="Data.WorkoutSession.LighterLifts"/>). Null when it doesn't know.</summary>
    public List<string>? Lighter { get; set; }

    public List<WorkoutSetRequest>? Sets { get; set; }

    /// <summary>Blocks done on the clock (EMOM, AMRAP, for time), by the sets' block. Left out for none.</summary>
    public List<TimedBlockRequest?>? Blocks { get; set; }
}

public sealed class WorkoutSetRequest
{
    public string? ExerciseId { get; set; }

    public int Block { get; set; }

    public string? Type { get; set; }

    public int? Reps { get; set; }

    public decimal? Kg { get; set; }

    public int? Rir { get; set; }

    public int? Seconds { get; set; }

    public decimal? Metres { get; set; }

    public int? Calories { get; set; }

    public DateTimeOffset? DoneAt { get; set; }
}

/// <summary>A checked workout, ready to store.</summary>
public sealed record WorkoutDraft(
    string Kind,
    DateOnly Date,
    string? Name,
    string Status,
    DateTimeOffset? StartedAt,
    DateTimeOffset? EndedAt,
    string? Notes,
    Guid? PlanWorkoutId,
    int? SequencePosition,
    IReadOnlyList<SetDraft> Sets,
    IReadOnlyList<TimedBlock> Blocks,
    short? Effort = null,
    string? PlanLink = null,
    Guid? LinkPlanId = null,
    Guid? PlanTurnId = null,
    string[]? Lighter = null);

/// <summary>How a workout felt (docs/training.md, Plan history → Effort): three words kept as numbers, so finer steps fit later.</summary>
public static class WorkoutEfforts
{
    public const short Easy = 1;
    public const short Steady = 5;
    public const short Hard = 10;

    public static readonly IReadOnlySet<int> All = new HashSet<int> { Easy, Steady, Hard };
}

/// <summary>What a free workout counts for (docs/training.md, Logging and links).</summary>
public static class PlanLinks
{
    /// <summary>Counted as the plan's next workout after it was done: a plan workout, so the plan moves on.</summary>
    public const string Instead = "instead";

    /// <summary>Counted in a plan's totals; the plan's next workout stays next.</summary>
    public const string Extra = "extra";

    /// <summary>Not part of a plan; not offered again.</summary>
    public const string None = "none";
}

public sealed record SetDraft(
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

/// <summary>
/// What a saved workout may hold. The limits are generous: they catch typos and abuse, not hard sessions.
/// Dates follow weigh-ins: not after the person's today. Unlike food, a workout may be from before setup,
/// since training history is not tied to the nutrition target.
/// </summary>
public static class WorkoutRules
{
    public const int MaxSets = 300;
    public const int MaxBlock = 99;
    public const int MaxNameLength = 80;
    public const int MaxNotesLength = 2000;
    public const int MaxReps = 1000;
    public const decimal MaxKg = 1000m;
    public const int MaxRir = 10;
    public const int MaxSeconds = 86_400;
    public const decimal MaxMetres = 1_000_000m;
    public const int MaxCalories = 10_000;
    public static readonly TimeSpan MaxLength = TimeSpan.FromHours(24);
    public static readonly DateOnly Earliest = new(2000, 1, 1);
    public const int MaxSequencePosition = 100_000;

    public const string NeedsDate = "Say which day the workout was, like 2026-11-25.";
    public const string TooEarly = "That date is too long ago.";
    public const string UnknownKind = "Use a kind of workout the app knows.";
    public const string UnknownStatus = "A workout is done or skipped.";
    public const string NameTooLong = "Keep the name to 80 characters.";
    public const string NotesTooLong = "Keep the notes to 2,000 characters.";
    public const string TooManySets = "A workout can hold up to 300 sets.";
    public const string EndsBeforeStart = "A workout can't end before it starts.";
    public const string TooLong = "A workout can last up to 24 hours.";
    public const string UnknownSetType = "A set is a warm-up, working or drop set.";
    public const string BadBlock = "A set's block is a number from 0 to 99.";
    public const string OutOfRange = "A set has a number outside what the app accepts.";
    public const string BadSequence = "A plan workout needs its place in the sequence, from 0.";
    public const string UnknownEffort = "How it felt is 1 (easy), 5 (steady) or 10 (hard).";
    public const string BadLink = "A free workout counts as a plan's workout, an extra for a plan, or for none.";

    public static string UnknownExercise(string? id) => $"\"{id}\" is not an exercise the app knows.";

    /// <summary>Checks a workout and returns it cleaned up, or the first thing wrong with it.</summary>
    public static (WorkoutDraft? Draft, string? Error) Check(WorkoutRequest request, ExerciseLibrary library, DateOnly clientToday, DateOnly serverToday)
    {
        if (request.Date is not { } date)
        {
            return (null, NeedsDate);
        }

        if (date > clientToday || date.DayNumber - serverToday.DayNumber > Logging.LogEntryRules.ZoneToleranceDays)
        {
            return (null, Logging.LogEntryRules.FutureDate);
        }

        if (date < Earliest)
        {
            return (null, TooEarly);
        }

        var kind = string.IsNullOrWhiteSpace(request.Kind) ? null : request.Kind.Trim();
        if (kind is not null && !WorkoutKinds.All.Contains(kind))
        {
            return (null, UnknownKind);
        }

        var status = string.IsNullOrWhiteSpace(request.Status) ? WorkoutStatuses.Done : request.Status.Trim();
        if (!WorkoutStatuses.All.Contains(status))
        {
            return (null, UnknownStatus);
        }

        var name = Clean(request.Name);
        if (name?.Length > MaxNameLength)
        {
            return (null, NameTooLong);
        }

        var notes = Clean(request.Notes);
        if (notes?.Length > MaxNotesLength)
        {
            return (null, NotesTooLong);
        }

        if (request.StartedAt is { } started && request.EndedAt is { } ended)
        {
            if (ended < started)
            {
                return (null, EndsBeforeStart);
            }

            if (ended - started > MaxLength)
            {
                return (null, TooLong);
            }
        }

        if (request.PlanWorkoutId is null != request.SequencePosition is null
            || (request.PlanWorkoutId is null && request.PlanTurnId is not null)
            || request.SequencePosition is < 0 or > MaxSequencePosition)
        {
            return (null, BadSequence);
        }

        if (request.Effort is { } effort && !WorkoutEfforts.All.Contains(effort))
        {
            return (null, UnknownEffort);
        }

        // "instead" is a plan workout counted after it was done; an extra names its plan; "none" names nothing.
        var link = string.IsNullOrWhiteSpace(request.PlanLink) ? null : request.PlanLink.Trim();
        var fits = link switch
        {
            null => request.PlanId is null,
            PlanLinks.Instead => request.PlanWorkoutId is not null && request.PlanId is null,
            PlanLinks.Extra => request.PlanWorkoutId is null && request.PlanId is not null,
            PlanLinks.None => request.PlanWorkoutId is null && request.PlanId is null,
            _ => false,
        };
        if (!fits)
        {
            return (null, BadLink);
        }

        var requested = request.Sets ?? [];
        if (requested.Count > MaxSets)
        {
            return (null, TooManySets);
        }

        var sets = new List<SetDraft>(requested.Count);
        foreach (var set in requested)
        {
            if (set is null || string.IsNullOrWhiteSpace(set.ExerciseId) || library.Find(set.ExerciseId) is null)
            {
                return (null, UnknownExercise(set?.ExerciseId));
            }

            var type = string.IsNullOrWhiteSpace(set.Type) ? SetTypes.Working : set.Type.Trim();
            if (!SetTypes.All.Contains(type))
            {
                return (null, UnknownSetType);
            }

            if (set.Block is < 0 or > MaxBlock)
            {
                return (null, BadBlock);
            }

            if (!Within(set.Reps, MaxReps) || !Within(set.Kg, MaxKg) || !Within(set.Rir, MaxRir)
                || !Within(set.Seconds, MaxSeconds) || !Within(set.Metres, MaxMetres) || !Within(set.Calories, MaxCalories))
            {
                return (null, OutOfRange);
            }

            var exerciseId = set.ExerciseId.Trim();
            if (type == SetTypes.Drop && !DropsFrom(sets.LastOrDefault(), exerciseId, set.Block))
            {
                type = SetTypes.Working;
            }

            sets.Add(new SetDraft(
                exerciseId,
                set.Block,
                type,
                set.Reps,
                set.Kg is { } kg ? decimal.Round(kg, 2, MidpointRounding.AwayFromZero) : null,
                set.Rir,
                set.Seconds,
                set.Metres is { } metres ? decimal.Round(metres, 1, MidpointRounding.AwayFromZero) : null,
                set.Calories,
                set.DoneAt));
        }

        var (blocks, blockError) = TimedBlocks.Check(request.Blocks, sets.Select(set => set.Block).ToHashSet());
        if (blocks is null)
        {
            return (null, blockError);
        }

        kind ??= WorkoutKinds.Of(sets.Select(set => set.ExerciseId), library);
        return (new WorkoutDraft(kind, date, name, status, request.StartedAt, request.EndedAt, notes, request.PlanWorkoutId, request.SequencePosition, sets, blocks, (short?)request.Effort, link, request.PlanId,
            request.PlanTurnId == request.PlanWorkoutId ? null : request.PlanTurnId,
            request.Lighter is { } lighter ? [.. sets.Select(set => set.ExerciseId).Distinct().Where(lighter.Contains)] : null), null);
    }

    /// <summary>
    /// Volume in kg: weight × reps over the sets that count (done, not warm-ups). Sets without a weight add
    /// nothing, so a bodyweight workout has no volume.
    /// </summary>
    public static decimal Volume(IEnumerable<Data.WorkoutSet> sets) =>
        sets.Where(Counts).Sum(set => (set.Kg ?? 0) * (set.Reps ?? 0));

    /// <summary>Distance covered, in metres: sets that count and carry no weight (a run, not a sled push).</summary>
    public static decimal Distance(IEnumerable<Data.WorkoutSet> sets) =>
        sets.Where(set => Counts(set) && set.Kg is null).Sum(set => set.Metres ?? 0);

    /// <summary>A set that counts toward the workout's totals: ticked off and not a warm-up.</summary>
    public static bool Counts(Data.WorkoutSet set) => set.DoneAt is not null && set.Type != SetTypes.Warmup;

    /// <summary>What a set counts for among sets: a warm-up nothing, a drop set <see cref="DropSets.Counts"/>, others 1.</summary>
    public static decimal Worth(string type) => type == SetTypes.Warmup ? 0 : type == SetTypes.Drop ? DropSets.Counts : 1;

    /// <summary>How many sets the ticked-off ones count for (<see cref="Worth"/>).</summary>
    public static decimal SetCount(IEnumerable<Data.WorkoutSet> sets) => sets.Where(Counts).Sum(set => Worth(set.Type));

    /// <summary>
    /// Whether a drop set has a set to drop from: the set before it, of the same exercise and block and not a warm-up.
    /// One with none is saved as a working set (#458), as the app saves it (lib/workout.ts canDropFrom).
    /// </summary>
    private static bool DropsFrom(SetDraft? before, string exerciseId, int block) =>
        before is { Type: not SetTypes.Warmup } && before.ExerciseId == exerciseId && before.Block == block;

    private static string? Clean(string? text) => string.IsNullOrWhiteSpace(text) ? null : text.Trim();

    internal static bool Within(int? value, int max) => value is null || (value >= 0 && value <= max);

    private static bool Within(decimal? value, decimal max) => value is null || (value >= 0 && value <= max);
}
