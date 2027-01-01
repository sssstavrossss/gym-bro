using GymBro.Api.Data;
using GymBro.Api.Endpoints;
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

/// <summary>
/// A plan's workouts, versions, lighter weeks taken early (by their event's id) and reviews, and the person's races:
/// what its blocks are read from.
/// </summary>
public sealed record PlanBlocks(
    IReadOnlyList<ReviewSession> Sessions,
    IReadOnlyDictionary<int, PlanWeekVersion> Versions,
    IReadOnlyDictionary<Guid, PlanWeekLighter> Lighter,
    IReadOnlyDictionary<int, int?> Answers,
    IReadOnlyList<RaceWindow>? Races = null)
{
    /// <summary>The places of the lighter weeks taken early in the sequence <paramref name="content"/> is of.</summary>
    public IReadOnlyList<int> LighterIn(PlanContent content) => PlanWeekLighter.PlacesIn(content, Lighter.Values);

    /// <summary>The block and week a lighter week started in, or null when no version says what the plan held then.</summary>
    public BlockWeek? StartOf(PlanWeekLighter lighter) =>
        lighter.Plan is { } content ? PlanRecord.BlockAt(lighter.Position, BlockCount.Of(content, LighterIn(content))) : null;
}

/// <summary>A Cardio or Mobility plan's six weeks that have begun, with the workouts and life events they're read from.</summary>
public sealed record PlanPeriods(IReadOnlyList<PeriodFacts> Facts, IReadOnlyList<PeriodSession> Sessions, LifeCalendar Life);

/// <summary>
/// A block (or a Cardio or Mobility plan's six weeks) whose review Up next offers: over, not opened yet, and ended
/// lately; its verdict and weeks.
/// </summary>
public sealed record PlanReviewDue(int Block, string Verdict, int Weeks);

/// <summary>Body weight and food for reviews: the trend weight by day, food by day, diet phases and the goal's rate.</summary>
public sealed record ReviewBodyData(Func<DateOnly, BodyWeight?> WeightOn, IReadOnlyList<ReviewFoodDay> Food, IReadOnlyList<DietPhase> Phases, decimal? AimRateKg);

/// <summary>
/// Reads what a block's review needs (docs/training.md → Block review), every query scoped by the plan's owner, and
/// hands it to <see cref="BlockReview"/>. A Cardio or Mobility plan has no blocks: its reviews are of six weeks at a
/// time (<see cref="PeriodReview"/>), numbered as blocks are, so the same endpoints and events serve both.
/// </summary>
public static class BlockReviews
{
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
            .Select(row => new { row.Number, row.FromDate, row.Content, row.CreatedAt })
            .ToListAsync(cancellationToken);
        var events = await db.TrainingPlanEvents.AsNoTracking()
            .Where(row => row.UserId == plan.UserId && row.PlanId == plan.Id && (row.Kind == PlanEventKinds.Lighter || row.Kind == ReviewEvents.Review))
            .Select(row => new { row.Id, row.Kind, row.Position, row.Detail, row.CreatedAt })
            .ToListAsync(cancellationToken);
        var contents = versions
            .Select(row => (row.CreatedAt, row.Number, row.FromDate, Content: PlanRecord.Parse(row.Content)!))
            .Where(row => row.Content is not null)
            .ToList();
        var byNumber = contents.ToDictionary(row => row.Number, row => new PlanWeekVersion(row.Number, row.FromDate, row.Content));
        var current = PlanWorkouts.Parse(plan.Workouts);

        // A lighter week the plan left before it began (Start the block again, a new split, the plan's end) never was one.
        bool Ahead(PlanWeekLighter lighter) =>
            plan.Status == PlanStatuses.Active && plan.LighterPlaces.Contains(lighter.Position) && lighter.In(current);
        bool Began(PlanWeekLighter lighter) =>
            sessions.Any(row => row.Position >= lighter.Position && (row.Version is not { } number || !byNumber.TryGetValue(number, out var version) || lighter.In(version.Content.Workouts)));

        return new PlanBlocks(
            sessions,
            byNumber,
            events.Where(row => row.Kind == PlanEventKinds.Lighter && row.Position is not null)
                .Select(row => (row.Id, Lighter: PlanWeekLighter.Of(row.Position!.Value, row.CreatedAt, contents.Select(version => (version.CreatedAt, version.Number, version.Content)))))
                .Where(row => Ahead(row.Lighter) || Began(row.Lighter))
                .ToDictionary(row => row.Id, row => row.Lighter),
            events
                .Where(row => row.Kind == ReviewEvents.Review && row.Position is not null)
                .GroupBy(row => row.Position!.Value)
                .ToDictionary(group => group.Key, group => int.TryParse(group.First().Detail, out var answer) ? answer : (int?)null),
            (await LifeCalendar.ReadAsync(db, plan.UserId, cancellationToken)).RaceDays);
    }

    /// <summary>
    /// A plan's blocks as they went (Plan history, and the plan row under the charts): each block's first and last
    /// workout, how many were done and skipped, and once it's over its review's verdict and whether the review was
    /// opened. A Cardio or Mobility plan's blocks are its six weeks at a time by the calendar, each with a verdict once
    /// it's over with a workout done.
    /// </summary>
    public static async Task<IReadOnlyList<Endpoints.PlanBlockView>> ViewsAsync(AppDbContext db, TrainingPlan plan, PlanBlocks data, DateOnly today, CancellationToken cancellationToken)
    {
        if (PlanKinds.Scratch(plan.Kind))
        {
            var periods = await ReadPeriodsAsync(db, plan, data, today, cancellationToken);
            var reviewed = (await PeriodReviewsAsync(db, plan, periods, data.Answers, [.. periods.Facts.Where(Reviewable)], today, cancellationToken))
                .ToDictionary(review => review.Block, review => review.Verdict);
            return
            [
                .. periods.Facts.Select(period => new Endpoints.PlanBlockView(
                    period.Period, period.From, period.To, period.Done, period.Skipped,
                    reviewed.GetValueOrDefault(period.Period), data.Answers.ContainsKey(period.Period))),
            ];
        }

        var verdicts = (await ReviewsAsync(db, plan, data, [.. AllFacts(plan, data, today).Where(facts => facts.Over)], today, cancellationToken))
            .ToDictionary(review => review.Block, review => review.Verdict);
        return
        [
            .. PlanRecord.Blocks(data.Sessions.Select(row => (row.Block, row.Date, row.Status)))
                .Select(block => verdicts.TryGetValue(block.Block, out var verdict)
                    ? block with { Verdict = verdict, Seen = data.Answers.ContainsKey(block.Block) }
                    : block),
        ];
    }

    /// <summary>What the plan held in a block: the version its workouts were done in (the latest of them), else the plan as it is.</summary>
    private static PlanContent ContentOf(TrainingPlan plan, PlanBlocks data, int block)
    {
        var version = data.Sessions.Where(row => row.Block == block && row.Version is not null).Select(row => row.Version!.Value).DefaultIfEmpty().Max();
        return data.Versions.GetValueOrDefault(version)?.Content ?? PlanRecord.ContentOf(plan);
    }

    public static BlockShape ShapeOf(TrainingPlan plan, PlanBlocks data, int block) => ShapeOf(ContentOf(plan, data, block));

    private static BlockShape ShapeOf(PlanContent content) =>
        new(content.Weekdays.Count, content.BlockWeeks, content.LighterWeek, content.EaseIn, content.BlocksBefore, content.PastDays);

    /// <summary>
    /// A block's facts. Its lighter week is one taken early in its own sequence: Start the block again and a new split
    /// count their places from 0 again. A block from before the sequence started again has ended, as when the plan has.
    /// </summary>
    public static BlockFacts? FactsOf(TrainingPlan plan, PlanBlocks data, int block, DateOnly today)
    {
        var content = ContentOf(plan, data, block);
        return BlockReview.Facts(
            block, data.Sessions, ShapeOf(content), data.LighterIn(content),
            plan.Status == PlanStatuses.Ended || Restarted(plan, block), today, TrainingNumbers.Current, data.Races);
    }

    /// <summary>The plan's sequence started again (Start the block again, a new split) after this block began.</summary>
    private static bool Restarted(TrainingPlan plan, int block) => block <= plan.BlocksBefore;

    /// <summary>
    /// How the block before <paramref name="block"/> was answered, or null: not yet, or it's the first since the plan's
    /// sequence started (again), which follows none.
    /// </summary>
    public static int? AnswerBefore(IReadOnlyDictionary<int, int?>? answers, int block, int blocksBefore) =>
        block == blocksBefore + 1 ? null : answers?.GetValueOrDefault(block - 1);

    /// <summary>Every block's facts, first block first.</summary>
    public static IReadOnlyList<BlockFacts> AllFacts(TrainingPlan plan, PlanBlocks data, DateOnly today) =>
    [
        .. data.Sessions.Where(row => row.Block is not null).Select(row => row.Block!.Value).Distinct().Order()
            .Select(block => FactsOf(plan, data, block, today))
            .OfType<BlockFacts>(),
    ];

    /// <summary>
    /// The reviews of the blocks asked for, reading the sets, weigh-ins and food once for all of them. The blocks over
    /// before them are reviewed too, in order, for each muscle's run of blocks under its aim (the under-aim tip's
    /// streak, docs/training.md → Muscles left behind); only the asked ones come back, in the order asked.
    /// </summary>
    public static async Task<IReadOnlyList<BlockReviewView>> ReviewsAsync(
        AppDbContext db, TrainingPlan plan, PlanBlocks data, IReadOnlyList<BlockFacts> asked, DateOnly today, CancellationToken cancellationToken)
    {
        if (asked.Count == 0)
        {
            return [];
        }

        var askedBlocks = asked.Select(facts => facts.Block).ToHashSet();
        var lastAsked = askedBlocks.Max();
        IReadOnlyList<BlockFacts> blocks =
        [
            .. AllFacts(plan, data, today).Where(facts => facts.Over && facts.Block < lastAsked && !askedBlocks.Contains(facts.Block))
                .Concat(asked)
                .OrderBy(facts => facts.Block),
        ];
        var userId = plan.UserId;
        var numbers = TrainingNumbers.Current;
        var library = ExerciseCatalog.Current;
        var from = blocks.Min(block => block.From);
        var to = blocks.Max(block => block.To);
        var reviewed = blocks.Select(block => (int?)block.Block).ToList();
        var ids = data.Sessions.Where(row => reviewed.Contains(row.Block) && row.Status == WorkoutStatuses.Done).Select(row => row.Id).ToList();

        var rows = await db.WorkoutSets.AsNoTracking()
            .Where(set => set.UserId == userId && ids.Contains(set.SessionId))
            .Join(db.WorkoutSessions.Where(row => row.UserId == userId), set => set.SessionId, row => row.Id, (set, row) => new
            {
                row.Id,
                row.LocalDate,
                Started = row.StartedAt ?? row.CreatedAt,
                set.ExerciseId,
                set.Position,
                set.Block,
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

        var bodyData = await BodyAsync(db, userId, from, to, today, cancellationToken);

        // Other plans' sets on the same days (Sets counted across plans): ticked off, not warm-ups.
        var others = (await db.WorkoutSets.AsNoTracking()
            .Where(set => set.UserId == userId && set.DoneAt != null && set.Type != SetTypes.Warmup)
            .Join(
                db.WorkoutSessions.Where(row => row.UserId == userId && row.Status == WorkoutStatuses.Done && row.PlanId != null && row.PlanId != plan.Id
                    && row.LocalDate >= from && row.LocalDate <= to),
                set => set.SessionId, row => row.Id, (set, row) => new { PlanId = row.PlanId!.Value, row.LocalDate, set.ExerciseId, set.Type })
            .ToListAsync(cancellationToken))
            .Select(row => new OtherSet(row.PlanId, row.LocalDate, row.ExerciseId, row.Type))
            .ToList();

        // A Hybrid circuit's score: its time, and the rounds of its busiest exercise.
        var circuits = new Dictionary<Guid, CircuitScore>();
        if (plan.Kind == PlanKinds.Hybrid)
        {
            var timed = await db.WorkoutSessions.AsNoTracking()
                .Where(row => row.UserId == userId && ids.Contains(row.Id))
                .Select(row => new { row.Id, row.Blocks })
                .ToListAsync(cancellationToken);
            foreach (var session in timed)
            {
                var forTime = TimedBlocks.Deserialize(session.Blocks).FirstOrDefault(block => block.Format == BlockFormats.ForTime && block.Seconds is > 0);
                if (forTime is null)
                {
                    continue;
                }

                var rounds = rows.Where(row => row.Id == session.Id && row.Block == forTime.Block && row.Done)
                    .GroupBy(row => row.ExerciseId)
                    .Select(group => group.Count())
                    .DefaultIfEmpty(0)
                    .Max();
                if (rounds > 0)
                {
                    circuits[session.Id] = new CircuitScore(forTime.Seconds!.Value, rounds);
                }
            }
        }

        // Each plan workout as it was: the versions' (older first, so a later version's wins), then the plan's own.
        var workouts = new Dictionary<Guid, PlanWorkout>();
        foreach (var content in data.Versions.OrderBy(pair => pair.Key).Select(pair => pair.Value.Content))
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
        var followDiet = await FollowsDietAsync(db, userId, cancellationToken);
        var reviews = InOrder(blocks, Review, numbers.Review);
        return [.. asked.Select(facts => reviews[facts.Block])];

        BlockReviewView Review(BlockFacts facts, IReadOnlyDictionary<string, int> before)
        {
            var nextStarts = data.Sessions.Where(row => row.Block == facts.Block + 1).Select(row => (DateOnly?)row.Date).Min();
            // The next block: begun, or still to come while the plan runs.
            var next = nextStarts is not null || (plan.Status == PlanStatuses.Active && facts.Block >= lastBlock)
                ? new ReviewNext(facts.Block + 1, nextStarts)
                : null;
            var shape = ShapeOf(plan, data, facts.Block);
            var input = new ReviewInput(
                facts.Block,
                facts,
                shape,
                plan.Experience,
                data.Sessions,
                sets,
                workouts,
                bodyData.WeightOn,
                bodyData.Phases,
                bodyData.Food,
                bodyData.AimRateKg,
                next,
                data.Answers.GetValueOrDefault(facts.Block),
                plan.Kind,
                circuits,
                Growth.DietSteps(
                    Growth.StepWeeks(AnswerBefore(data.Answers, facts.Block, shape.BlocksBefore), numbers.Priorities),
                    followDiet ? Growth.DietOf(bodyData.Phases, BlockRows(data.Sessions, facts.Block), facts.To) : null,
                    numbers.Priorities).Steps,
                others,
                data.Races,
                before);
            return BlockReview.Review(input, plan.Id, plan.Name, plan.Split, numbers, library, CardSets.MeasureOf);
        }
    }

    /// <summary>
    /// Reviews blocks oldest first, each with the muscles under their aim in the blocks right before it and for how
    /// many blocks running (<see cref="BlockReview.StreaksAfter"/>), and each muscle's own run (<see cref="ReviewMuscle.Blocks"/>).
    /// A gap in the block numbers starts the runs again.
    /// </summary>
    public static IReadOnlyDictionary<int, BlockReviewView> InOrder(
        IEnumerable<BlockFacts> blocks, Func<BlockFacts, IReadOnlyDictionary<string, int>, BlockReviewView> review, ReviewSettings settings)
    {
        var reviews = new Dictionary<int, BlockReviewView>();
        IReadOnlyDictionary<string, int> streaks = new Dictionary<string, int>(StringComparer.Ordinal);
        var previous = 0;
        foreach (var facts in blocks.OrderBy(facts => facts.Block))
        {
            if (facts.Block != previous + 1)
            {
                streaks = new Dictionary<string, int>(StringComparer.Ordinal);
            }

            var done = review(facts, streaks);
            streaks = BlockReview.StreaksAfter(done, streaks, settings);
            previous = facts.Block;
            var after = streaks;
            reviews[facts.Block] = done with { Muscles = [.. done.Muscles.Select(muscle => muscle with { Blocks = after.GetValueOrDefault(muscle.Muscle) })] };
        }

        return reviews;
    }

    /// <summary>Growth follows your diet, a Your training switch: on until switched off.</summary>
    public static async Task<bool> FollowsDietAsync(AppDbContext db, string userId, CancellationToken cancellationToken) =>
        await db.Profiles.AsNoTracking().Where(row => row.UserId == userId).Select(row => row.TrainingFollowDiet).FirstOrDefaultAsync(cancellationToken) != false;

    /// <summary>A block's workouts done or skipped: each one's day and week.</summary>
    public static IReadOnlyList<(DateOnly Date, int Week)> BlockRows(IEnumerable<ReviewSession> sessions, int block) =>
        [.. sessions.Where(row => row.Block == block && row.Status is WorkoutStatuses.Done or WorkoutStatuses.Skipped).Select(row => (row.Date, row.Week ?? 1))];

    /// <summary>
    /// The diet as the plan's <paramref name="block"/> goes, for its steps (<see cref="Growth.DietSteps"/>): null when
    /// Growth follows your diet is off. The phases come from the targets' history, up to today.
    /// </summary>
    public static async Task<BlockDiet?> DietAsync(AppDbContext db, TrainingPlan plan, int block, DateOnly today, CancellationToken cancellationToken)
    {
        if (!await FollowsDietAsync(db, plan.UserId, cancellationToken))
        {
            return null;
        }

        var targets = await db.TargetHistories.AsNoTracking()
            .Where(row => row.UserId == plan.UserId && row.EffectiveDate <= today)
            .OrderBy(row => row.EffectiveDate).ThenBy(row => row.CreatedAt).ThenBy(row => row.Id)
            .Select(row => new { row.EffectiveDate, row.Kcal, row.Tdee })
            .ToListAsync(cancellationToken);
        var phases = TrainingCard.Phases([.. targets.Select(row => (row.EffectiveDate, row.Kcal, row.Tdee))], today, TrainingNumbers.Current.Card.Phases);
        var rows = await db.WorkoutSessions.AsNoTracking()
            .Where(row => row.UserId == plan.UserId && row.PlanId == plan.Id && row.PlanBlock == block
                && (row.Status == WorkoutStatuses.Done || row.Status == WorkoutStatuses.Skipped) && row.LocalDate <= today)
            .Select(row => new { row.LocalDate, row.PlanWeek })
            .ToListAsync(cancellationToken);
        return Growth.DietOf(phases, [.. rows.Select(row => (row.LocalDate, row.PlanWeek ?? 1))], today);
    }

    /// <summary>The trend weight, food and diet phases from <paramref name="from"/> to <paramref name="to"/>, and the goal's rate.</summary>
    public static async Task<ReviewBodyData> BodyAsync(AppDbContext db, string userId, DateOnly from, DateOnly to, DateOnly today, CancellationToken cancellationToken)
    {
        var numbers = TrainingNumbers.Current;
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
                return new ReviewFoodDay(day.Date, day.Kcal, day.Protein, target?.Kcal, target?.Protein, day.Date < today);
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
        return new ReviewBodyData(day => trend.GetValueOrDefault(day), food, phases, aimRate);
    }

    /// <summary>A Cardio or Mobility plan's periods that have begun, from its versions in <paramref name="data"/>, its workouts and the days life made it wait.</summary>
    public static async Task<PlanPeriods> ReadPeriodsAsync(AppDbContext db, TrainingPlan plan, PlanBlocks data, DateOnly today, CancellationToken cancellationToken)
    {
        var sessions = await ReadPeriodSessionsAsync(db, plan, cancellationToken);
        var life = await LifeCalendar.ReadAsync(db, plan.UserId, cancellationToken);
        var versioned = new PlanWeekPlan(plan.Id, plan.Kind, plan.Main, plan.StartDate, plan.EndedOn, PlanRecord.ContentOf(plan), Versions: [.. data.Versions.Values]);
        return new PlanPeriods(PeriodReview.All(versioned, sessions, today, TrainingNumbers.Current, life), sessions, life);
    }

    /// <summary>A Cardio or Mobility plan's workouts: each one's day, status, plan workout, how it felt, its minutes and its turn.</summary>
    private static async Task<IReadOnlyList<PeriodSession>> ReadPeriodSessionsAsync(AppDbContext db, TrainingPlan plan, CancellationToken cancellationToken)
    {
        var rows = await db.WorkoutSessions.AsNoTracking()
            .Where(row => row.UserId == plan.UserId && row.PlanId == plan.Id)
            .OrderBy(row => row.LocalDate).ThenBy(row => row.SequencePosition).ThenBy(row => row.CreatedAt)
            .Select(row => new { row.Id, row.LocalDate, row.Status, row.PlanWorkoutId, row.SequencePosition, row.PlanTurnId, row.PlanVersion, row.Effort, row.StartedAt, row.EndedAt })
            .ToListAsync(cancellationToken);
        var orders = await PlanTurns.OrdersAsync(db, plan, rows.Select(row => (row.PlanTurnId, row.PlanVersion)), cancellationToken);
        return
        [
            .. rows.Select(row => new PeriodSession(
                row.Id, row.LocalDate, row.Status, row.PlanWorkoutId, row.PlanVersion, row.Effort,
                row.StartedAt is { } started && row.EndedAt is { } ended && ended > started && ended - started < TimeSpan.FromDays(1)
                    ? (int)Math.Round((ended - started).TotalMinutes, MidpointRounding.AwayFromZero)
                    : null,
                row is { SequencePosition: { } place, PlanWorkoutId: { } workoutId }
                    ? new TurnTaken(place, workoutId, row.PlanTurnId, orders.GetValueOrDefault(row.PlanVersion ?? 0))
                    : null)),
        ];
    }

    /// <summary>A period has a review once it's over with a workout done in it: six weeks of nothing has nothing to show.</summary>
    public static bool Reviewable(PeriodFacts facts) => facts.Over && facts.Done > 0;

    /// <summary>The reviews of the periods <paramref name="asked"/> for, reading sets, weigh-ins and food once for all of them.</summary>
    public static async Task<IReadOnlyList<PeriodReviewView>> PeriodReviewsAsync(
        AppDbContext db, TrainingPlan plan, PlanPeriods periods, IReadOnlyDictionary<int, int?> answers, IReadOnlyList<PeriodFacts> asked, DateOnly today, CancellationToken cancellationToken)
    {
        if (asked.Count == 0)
        {
            return [];
        }

        var userId = plan.UserId;
        var sessions = periods.Sessions;
        var from = asked.Min(period => period.From);
        var to = asked.Max(period => period.To);
        var ids = sessions.Where(row => row.Date >= from && row.Date <= to && row.Status == WorkoutStatuses.Done).Select(row => row.Id).ToList();
        var rows = await db.WorkoutSets.AsNoTracking()
            .Where(set => set.UserId == userId && ids.Contains(set.SessionId))
            .OrderBy(set => set.SessionId).ThenBy(set => set.Position)
            .Select(set => new { set.SessionId, set.ExerciseId, set.Type, Done = set.DoneAt != null, set.Kg, set.Reps, set.Rir, set.Seconds, set.Metres })
            .ToListAsync(cancellationToken);
        var dates = sessions.ToDictionary(row => row.Id, row => row.Date);
        var sets = rows
            .Select(row => new CardSet(row.ExerciseId, new RecordSet(row.SessionId, dates[row.SessionId], row.Type, row.Done, row.Kg, row.Reps, row.Rir, row.Seconds, row.Metres)))
            .ToList();
        var bodyData = await BodyAsync(db, userId, from, to, today, cancellationToken);
        var active = plan.Status == PlanStatuses.Active;
        return
        [
            .. asked.Select(facts => PeriodReview.Review(
                new PeriodInput(
                    facts,
                    plan.Kind,
                    sessions,
                    sets,
                    bodyData.WeightOn,
                    bodyData.Phases,
                    bodyData.Food,
                    bodyData.AimRateKg,
                    active ? new ReviewNext(facts.Period + 1, facts.To.AddDays(1)) : null,
                    answers.GetValueOrDefault(facts.Period),
                    periods.Life),
                plan.Id,
                plan.Name,
                TrainingNumbers.Current,
                ExerciseCatalog.Current)),
        ];
    }

    /// <summary>
    /// The block Up next offers to review: the latest that's over, not opened, and ended within
    /// <see cref="ReviewSettings.OfferDays"/>, with its verdict. For a Cardio or Mobility plan, the latest six weeks.
    /// </summary>
    public static async Task<PlanReviewDue?> DueAsync(AppDbContext db, TrainingPlan plan, DateOnly today, CancellationToken cancellationToken)
    {
        var data = await ReadAsync(db, plan, cancellationToken);
        if (PlanKinds.Scratch(plan.Kind))
        {
            var periods = await ReadPeriodsAsync(db, plan, data, today, cancellationToken);
            var period = periods.Facts.LastOrDefault(Reviewable);
            if (period is null || data.Answers.ContainsKey(period.Period) || period.To.AddDays(TrainingNumbers.Current.Review.OfferDays) < today)
            {
                return null;
            }

            var judged = (await PeriodReviewsAsync(db, plan, periods, data.Answers, [period], today, cancellationToken))[0];
            return new PlanReviewDue(period.Period, judged.Verdict, period.Weeks);
        }

        // One left before its end for a new sequence has its review in Plan history; Up next doesn't ask for it.
        var over = AllFacts(plan, data, today)
            .LastOrDefault(facts => facts.Over && !(Restarted(plan, facts.Block) && facts.Done + facts.Skipped < facts.Planned));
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

    /// <summary>
    /// Takes back the review marks of blocks that aren't over: one cut short, its review opened, then running again
    /// has a new review once it ends.
    /// </summary>
    public static async Task ForgetRunningAsync(AppDbContext db, TrainingPlan plan, DateOnly today, CancellationToken cancellationToken)
    {
        var running = AllFacts(plan, await ReadAsync(db, plan, cancellationToken), today).Where(facts => !facts.Over).Select(facts => (int?)facts.Block).ToList();
        await db.TrainingPlanEvents
            .Where(row => row.UserId == plan.UserId && row.PlanId == plan.Id && row.Kind == ReviewEvents.Review && running.Contains(row.Position))
            .ExecuteDeleteAsync(cancellationToken);
    }

    /// <summary>
    /// The accessory swaps block <paramref name="block"/>'s review offers for the next block (<see cref="AccessorySwaps"/>):
    /// open until the next block's first workout, then only the answer. Null for a plan they don't apply to, an ended
    /// one, or nothing to offer or answer.
    /// </summary>
    public static async Task<ReviewSwaps?> SwapsAsync(AppDbContext db, TrainingPlan plan, PlanBlocks data, int block, DateOnly today, CancellationToken cancellationToken)
    {
        if (!AccessorySwaps.Applies(plan) || plan.Status != PlanStatuses.Active)
        {
            return null;
        }

        var answer = await SwapEventAsync(db, plan, block, tracked: false, cancellationToken);
        var (state, count) = AccessorySwaps.Parse(answer?.Detail);
        if (state is not null && SwapCount(plan, data, block) is { } made)
        {
            // A swap can also come back after the answer, when a try for what it brought in goes back.
            (state, count) = (made > 0 ? SwapStates.Swapped : state, made);
        }

        var answers = PlanRules.AnswersOf(plan);
        if (!SwapsOpen(data, block))
        {
            return state is null ? null : new ReviewSwaps(block + 1, state, count, false, [], [], answers.GoEasy);
        }

        var workouts = PlanWorkouts.Parse(plan.Workouts);
        var held = Held(await LiftTryEndpoints.RunningAsync(db, plan, cancellationToken), plan, workouts, today);
        var before = BeforeSwaps(workouts, answered: state is not null, answers, held);
        var offer = Offer(workouts, before, block, answered: state is not null, answers, held);
        if (offer.Count == 0 && state is null)
        {
            return null;
        }

        var mains = AccessorySwaps.MainLifts(before, answers, ExerciseCatalog.Current);
        IReadOnlyList<string> kept = [.. before.SelectMany(workout => workout.Exercises.Select(item => item.ExerciseId).Where(mains[workout.Id].Contains)).Distinct()];
        return new ReviewSwaps(
            block + 1,
            state,
            count,
            true,
            [.. offer.Select(item => item with { Swapped = workouts.Any(workout => workout.Id == item.WorkoutId && workout.Exercises.Any(exercise => exercise.ExerciseId == item.To && exercise.SwappedFrom == item.From)) })],
            kept,
            answers.GoEasy);
    }

    /// <summary>
    /// How many of block <paramref name="block"/>'s swaps the plan has now, or had when the next block began: one the
    /// person put back by hand isn't counted (#628). Null when no version says what the plan held then.
    /// </summary>
    private static int? SwapCount(TrainingPlan plan, PlanBlocks data, int block)
    {
        if (SwapsOpen(data, block))
        {
            return AccessorySwaps.Count(PlanWorkouts.Parse(plan.Workouts));
        }

        return data.Sessions.Where(row => row.Block > block).Min(row => row.Version) is { } first && data.Versions.TryGetValue(first, out var version)
            ? AccessorySwaps.Count(version.Content.Workouts)
            : null;
    }

    /// <summary>The next block hasn't begun: no workout done or skipped in a later block.</summary>
    public static bool SwapsOpen(PlanBlocks data, int block) => !data.Sessions.Any(row => row.Block > block);

    /// <summary>
    /// Answers block <paramref name="block"/>'s swaps: the picked ones made (none keeps every exercise), replacing an
    /// earlier answer. The last block's swaps are settled first, in what a try gives back too, so this can't undo them.
    /// With <paramref name="picks"/> null, undoes the answer, which stays while one of its swaps does. What's being tried
    /// for a stuck lift goes in again after, so it knows the workouts as they are without it (#631). The picks must be
    /// ones offered (else the error). Call SaveChanges after.
    /// </summary>
    public static async Task<string?> AnswerSwapsAsync(AppDbContext db, TrainingPlan plan, int block, IReadOnlyList<SwapPick>? picks, DateOnly today, DateTimeOffset now, int fromPosition, CancellationToken cancellationToken)
    {
        var answer = await SwapEventAsync(db, plan, block, tracked: true, cancellationToken);
        var answered = answer is not null;
        var workouts = PlanWorkouts.Parse(plan.Workouts);
        var answers = PlanRules.AnswersOf(plan);
        var library = ExerciseCatalog.Current;
        var tries = await LiftTryEndpoints.RunningAsync(db, plan, cancellationToken);
        var held = Held(tries, plan, workouts, today);
        var before = BeforeSwaps(workouts, answered, answers, held);
        var offer = Offer(workouts, before, block, answered, answers, held);
        var picked = new List<SwapItem>();
        foreach (var pick in picks ?? [])
        {
            if (offer.FirstOrDefault(item => item.WorkoutId == pick.WorkoutId && item.From == pick.ExerciseId) is not { } item)
            {
                return AccessorySwaps.NotOffered;
            }

            if (!picked.Contains(item))
            {
                picked.Add(item);
            }
        }

        // How many stand with nothing tried in the workouts: one can be behind what a try has in its place.
        var standing = 0;
        IReadOnlyList<PlanWorkout> Answered(IReadOnlyList<PlanWorkout> from)
        {
            var without = answered ? AccessorySwaps.Revert(from, answers, library, held) : from;
            var made = picked.Count > 0 ? AccessorySwaps.Apply(without, picked, answers, library, answered ? AccessorySwaps.Made(workouts) : null) : without;
            standing = AccessorySwaps.Count(made);
            return made;
        }

        var (result, running) = LiftTries.WithoutTries(
            answered ? workouts : before,
            [.. tries.Select(row => TryChanges.Parse(row.Changes)).Select(changes => answered ? changes : changes.Settled())],
            answers,
            answers,
            library,
            Answered);
        foreach (var (row, changes) in tries.Zip(running))
        {
            row.Changes = changes.Serialize();
        }

        if (answer is not null && picks is null && standing == 0)
        {
            db.TrainingPlanEvents.Remove(answer);
        }
        else if (answer is not null || picks is not null)
        {
            var detail = AccessorySwaps.Detail(AccessorySwaps.Count(result));
            if (answer is null)
            {
                foreach (var row in await db.LiftTries.Where(row => row.UserId == plan.UserId && row.PlanId == plan.Id).ToListAsync(cancellationToken))
                {
                    row.Changes = TryChanges.Parse(row.Changes).Settled().Serialize();
                }

                db.TrainingPlanEvents.Add(PlanRecord.Event(plan, AccessorySwaps.Event, today, now, block, detail));
            }
            else
            {
                answer.Detail = detail;
                answer.On = today;
            }
        }

        var serialized = PlanWorkouts.Serialize(result);
        if (serialized != plan.Workouts)
        {
            plan.Workouts = serialized;
            plan.UpdatedAt = now;
            await PlanRecord.SnapshotAsync(db, plan, PlanVersionReasons.Swaps, today, fromPosition, now, cancellationToken);
        }

        return null;
    }

    /// <summary>The exercises the plan's open tries need left as they are.</summary>
    private static IReadOnlyCollection<string> Held(IReadOnlyList<LiftTry> tries, TrainingPlan plan, IReadOnlyList<PlanWorkout> workouts, DateOnly today) =>
    [
        .. tries.Where(row => LiftTries.Present(row.Kind, row.ExerciseId, TryChanges.Parse(row.Changes), plan, workouts))
            .SelectMany(row => LiftTries.Holds(row, today)),
    ];

    /// <summary>
    /// The workouts without the block's swaps: an earlier answer taken back (<paramref name="answered"/>), else the last
    /// block's swaps settled. The <paramref name="held"/> exercises stay.
    /// </summary>
    private static IReadOnlyList<PlanWorkout> BeforeSwaps(IReadOnlyList<PlanWorkout> workouts, bool answered, PlanAnswers answers, IReadOnlyCollection<string> held) =>
        answered ? AccessorySwaps.Revert(workouts, answers, ExerciseCatalog.Current, held) : AccessorySwaps.Settle(workouts);

    /// <summary>What block <paramref name="block"/>'s answer can swap in the workouts <paramref name="before"/> its swaps.</summary>
    private static IReadOnlyList<SwapItem> Offer(
        IReadOnlyList<PlanWorkout> workouts, IReadOnlyList<PlanWorkout> before, int block, bool answered, PlanAnswers answers, IReadOnlyCollection<string> held) =>
        AccessorySwaps.Offer(before, answers, ExerciseCatalog.Current, block + 1, held, answered ? AccessorySwaps.Made(workouts) : null);

    private static Task<TrainingPlanEvent?> SwapEventAsync(AppDbContext db, TrainingPlan plan, int block, bool tracked, CancellationToken cancellationToken)
    {
        var events = tracked ? db.TrainingPlanEvents : db.TrainingPlanEvents.AsNoTracking();
        return events.FirstOrDefaultAsync(row => row.UserId == plan.UserId && row.PlanId == plan.Id && row.Kind == AccessorySwaps.Event && row.Position == block, cancellationToken);
    }
}
