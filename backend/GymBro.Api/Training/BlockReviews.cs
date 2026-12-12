using GymBro.Api.Data;
using GymBro.Api.Nutrition;
using GymBro.Api.Progress;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Training;

/// <summary>Things that happen to a plan, for its blocks: a block's review was opened, and how it was answered.</summary>
public static class ReviewEvents
{
    /// <summary>
    /// The review of the block in <see cref="TrainingPlanEvent.Position"/> was opened, with "How was this block?"'s
    /// answer (1, 5 or 10) in <see cref="TrainingPlanEvent.Detail"/> once given. One per block.
    /// </summary>
    public const string Review = "review";
}

/// <summary>A plan's workouts, versions, lighter weeks and reviews: what its blocks are read from.</summary>
public sealed record PlanBlocks(
    IReadOnlyList<ReviewSession> Sessions,
    IReadOnlyDictionary<int, PlanContent> Versions,
    IReadOnlyList<int> LighterFrom,
    IReadOnlyDictionary<int, int?> Answers);

/// <summary>A block whose review Up next offers: over, not opened yet, and ended lately; its verdict and weeks.</summary>
public sealed record PlanReviewDue(int Block, string Verdict, int Weeks);

/// <summary>
/// Reads what a block's review needs (docs/training.md → Block review), every query scoped by the plan's owner, and
/// hands it to <see cref="BlockReview"/>. A Cardio or Mobility plan has no blocks, so no reviews.
/// </summary>
public static class BlockReviews
{
    public const string NoBlocks = "A Cardio or Mobility plan has no blocks to review.";
    public const string NotOver = "This block isn't over yet.";
    public const string BadAnswer = "How was this block? is 1 (too easy), 5 (about right) or 10 (too much).";

    public static async Task<PlanBlocks> ReadAsync(AppDbContext db, TrainingPlan plan, CancellationToken cancellationToken)
    {
        var sessions = await db.WorkoutSessions.AsNoTracking()
            .Where(row => row.UserId == plan.UserId && row.PlanId == plan.Id)
            .OrderBy(row => row.LocalDate).ThenBy(row => row.SequencePosition)
            .Select(row => new ReviewSession(row.Id, row.LocalDate, row.Status, row.SequencePosition, row.PlanBlock, row.PlanWeek, row.PlanVersion, row.PlanWorkoutId))
            .ToListAsync(cancellationToken);
        var versions = await db.TrainingPlanVersions.AsNoTracking()
            .Where(row => row.UserId == plan.UserId && row.PlanId == plan.Id)
            .Select(row => new { row.Number, row.Content })
            .ToListAsync(cancellationToken);
        var events = await db.TrainingPlanEvents.AsNoTracking()
            .Where(row => row.UserId == plan.UserId && row.PlanId == plan.Id && (row.Kind == PlanEventKinds.Lighter || row.Kind == ReviewEvents.Review))
            .Select(row => new { row.Kind, row.Position, row.Detail })
            .ToListAsync(cancellationToken);
        return new PlanBlocks(
            sessions,
            versions
                .Select(row => (row.Number, Content: PlanRecord.Parse(row.Content)))
                .Where(row => row.Content is not null)
                .ToDictionary(row => row.Number, row => row.Content!),
            [.. events.Where(row => row.Kind == PlanEventKinds.Lighter && row.Position is not null).Select(row => row.Position!.Value)],
            events
                .Where(row => row.Kind == ReviewEvents.Review && row.Position is not null)
                .GroupBy(row => row.Position!.Value)
                .ToDictionary(group => group.Key, group => int.TryParse(group.First().Detail, out var answer) ? answer : (int?)null));
    }

    /// <summary>A block's shape: the version its workouts were done in (the latest of them), else the plan as it is.</summary>
    public static BlockShape ShapeOf(TrainingPlan plan, PlanBlocks data, int block)
    {
        var version = data.Sessions.Where(row => row.Block == block && row.Version is not null).Select(row => row.Version!.Value).DefaultIfEmpty().Max();
        return data.Versions.TryGetValue(version, out var content)
            ? new BlockShape(content.Weekdays.Count, content.BlockWeeks, content.LighterWeek, content.EaseIn)
            : new BlockShape(plan.Weekdays.Length, plan.BlockWeeks, plan.LighterWeek, plan.EaseIn);
    }

    public static BlockFacts? FactsOf(TrainingPlan plan, PlanBlocks data, int block, DateOnly today) =>
        BlockReview.Facts(block, data.Sessions, ShapeOf(plan, data, block), data.LighterFrom, plan.Status == PlanStatuses.Ended, today, TrainingNumbers.Current);

    /// <summary>Every block's facts, first block first.</summary>
    public static IReadOnlyList<BlockFacts> AllFacts(TrainingPlan plan, PlanBlocks data, DateOnly today) =>
    [
        .. data.Sessions.Where(row => row.Block is not null).Select(row => row.Block!.Value).Distinct().Order()
            .Select(block => FactsOf(plan, data, block, today))
            .OfType<BlockFacts>(),
    ];

    /// <summary>The reviews of the blocks asked for, reading the sets, weigh-ins and food once for all of them.</summary>
    public static async Task<IReadOnlyList<BlockReviewView>> ReviewsAsync(
        AppDbContext db, TrainingPlan plan, PlanBlocks data, IReadOnlyList<BlockFacts> blocks, DateOnly today, CancellationToken cancellationToken)
    {
        if (blocks.Count == 0)
        {
            return [];
        }

        var userId = plan.UserId;
        var numbers = TrainingNumbers.Current;
        var library = ExerciseCatalog.Current;
        var from = blocks.Min(block => block.From);
        var to = blocks.Max(block => block.To);
        var asked = blocks.Select(block => (int?)block.Block).ToList();
        var ids = data.Sessions.Where(row => asked.Contains(row.Block) && row.Status == WorkoutStatuses.Done).Select(row => row.Id).ToList();

        var rows = await db.WorkoutSets.AsNoTracking()
            .Where(set => set.UserId == userId && ids.Contains(set.SessionId))
            .Join(db.WorkoutSessions.Where(row => row.UserId == userId), set => set.SessionId, row => row.Id, (set, row) => new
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

        var logged = await db.LogEntries.AsNoTracking()
            .Where(row => row.UserId == userId && row.DeletedAt == null && row.LocalDate >= from && row.LocalDate <= to)
            .GroupBy(row => row.LocalDate)
            .Select(group => new { Date = group.Key, Kcal = group.Sum(row => row.Kcal), Protein = group.Sum(row => row.Protein) })
            .ToListAsync(cancellationToken);
        var targets = await db.TargetHistories.AsNoTracking()
            .Where(row => row.UserId == userId && row.EffectiveDate <= to)
            .OrderBy(row => row.EffectiveDate).ThenBy(row => row.CreatedAt).ThenBy(row => row.Id)
            .Select(row => new { row.EffectiveDate, row.Kcal, row.ProteinGrams, row.Tdee })
            .ToListAsync(cancellationToken);
        var targetRows = targets.Select(row => (row.EffectiveDate, row.Kcal, row.ProteinGrams)).ToList();
        var food = logged
            .Select(day =>
            {
                var target = ProgressMath.TargetAt(targetRows, day.Date);
                return new ReviewFoodDay(day.Date, day.Kcal, day.Protein, target?.Kcal, target?.Protein);
            })
            .ToList();
        var phases = TrainingCard.Phases(targets.Select(row => (row.EffectiveDate, row.Kcal, row.Tdee)).ToList(), to, numbers.Card.Phases);

        var profile = await db.Profiles.AsNoTracking()
            .Where(row => row.UserId == userId)
            .Select(row => new { row.Goal, row.RateKgPerWeek })
            .FirstOrDefaultAsync(cancellationToken);
        decimal? aimRate = profile?.Goal switch
        {
            Goals.Lose => -(profile.RateKgPerWeek ?? 0),
            Goals.Gain => profile.RateKgPerWeek ?? 0,
            Goals.Maintain => 0,
            _ => null,
        };

        // Each plan workout as it was: the versions' (older first, so a later version's wins), then the plan's own.
        var workouts = new Dictionary<Guid, PlanWorkout>();
        foreach (var content in data.Versions.OrderBy(pair => pair.Key).Select(pair => pair.Value))
        {
            foreach (var workout in content.Workouts)
            {
                workouts[workout.Id] = workout;
            }
        }

        foreach (var workout in PlanWorkouts.Parse(plan.Workouts))
        {
            workouts[workout.Id] = workout;
        }

        var lastBlock = data.Sessions.Max(row => row.Block) ?? 0;
        return
        [
            .. blocks.Select(facts =>
            {
                var nextStarts = data.Sessions.Where(row => row.Block == facts.Block + 1).Select(row => (DateOnly?)row.Date).Min();
                // The next block: begun, or still to come while the plan runs.
                var next = nextStarts is not null || (plan.Status == PlanStatuses.Active && facts.Block >= lastBlock)
                    ? new ReviewNext(facts.Block + 1, nextStarts)
                    : null;
                var input = new ReviewInput(
                    facts.Block,
                    facts,
                    ShapeOf(plan, data, facts.Block),
                    plan.Experience,
                    data.Sessions,
                    sets,
                    workouts,
                    day => trend.GetValueOrDefault(day),
                    phases,
                    food,
                    aimRate,
                    next,
                    data.Answers.GetValueOrDefault(facts.Block));
                return BlockReview.Review(input, plan.Id, plan.Name, plan.Split, numbers, library, MeasureOf);
            }),
        ];
    }

    /// <summary>
    /// The block Up next offers to review: the latest that's over, not opened, and ended within
    /// <see cref="ReviewSettings.OfferDays"/>, with its verdict. None for a Cardio or Mobility plan.
    /// </summary>
    public static async Task<PlanReviewDue?> DueAsync(AppDbContext db, TrainingPlan plan, DateOnly today, CancellationToken cancellationToken)
    {
        if (PlanKinds.Scratch(plan.Kind))
        {
            return null;
        }

        var data = await ReadAsync(db, plan, cancellationToken);
        var over = AllFacts(plan, data, today).Where(facts => facts.Over).LastOrDefault();
        if (over is null || data.Answers.ContainsKey(over.Block) || over.To.AddDays(TrainingNumbers.Current.Review.OfferDays) < today)
        {
            return null;
        }

        var review = (await ReviewsAsync(db, plan, data, [over], today, cancellationToken))[0];
        return new PlanReviewDue(over.Block, review.Verdict, over.Weeks);
    }

    /// <summary>
    /// Marks a block's review opened, with "How was this block?"'s answer when given (null keeps the one there). One
    /// event per block; call SaveChanges after.
    /// </summary>
    public static async Task MarkAsync(AppDbContext db, TrainingPlan plan, int block, int? answer, DateOnly today, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var existing = await db.TrainingPlanEvents
            .FirstOrDefaultAsync(row => row.UserId == plan.UserId && row.PlanId == plan.Id && row.Kind == ReviewEvents.Review && row.Position == block, cancellationToken);
        if (existing is null)
        {
            db.TrainingPlanEvents.Add(PlanRecord.Event(plan, ReviewEvents.Review, today, now, block, answer?.ToString(System.Globalization.CultureInfo.InvariantCulture)));
            return;
        }

        if (answer is { } given)
        {
            existing.Detail = given.ToString(System.Globalization.CultureInfo.InvariantCulture);
        }
    }

    private static string MeasureOf(string exerciseId) => ExerciseCatalog.Current.Find(exerciseId)?.Measure ?? ExerciseMeasure.WeightReps;
}
