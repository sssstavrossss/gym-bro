using GymBro.Api.Nutrition;

namespace GymBro.Api.Training;

/// <summary>The verdicts a block's review can give (<see cref="BlockReview"/>).</summary>
public static class ReviewVerdicts
{
    public const string Worked = "worked";
    public const string Mixed = "mixed";
    public const string Flat = "flat";
    public const string Little = "little";
}

/// <summary>How a lift went over a block: up, held or down, or done too few times to say.</summary>
public static class ReviewTones
{
    public const string Up = "up";
    public const string Held = "held";
    public const string Down = "down";
    public const string Few = "few";
}

/// <summary>The tips a review can give, one at most (<see cref="ReviewSettings.Tips"/> orders them).</summary>
public static class ReviewTips
{
    /// <summary>Under half the workouts done: a plan with the days that happened.</summary>
    public const string FewerDays = "fewerDays";

    /// <summary>Sets ended further from failure than planned, and nothing much went up.</summary>
    public const string FurtherFromFailure = "furtherFromFailure";

    /// <summary>Sets went closer to failure than planned, and a lift dropped.</summary>
    public const string CloserToFailure = "closerToFailure";

    /// <summary>A main lift dropped, and workouts holding it were skipped.</summary>
    public const string DropMissed = "dropMissed";

    /// <summary>A muscle got fewer sets a week than its aim.</summary>
    public const string UnderAim = "underAim";

    /// <summary>Protein was hit on few of the days logged.</summary>
    public const string Protein = "protein";
}

/// <summary>How a block was answered: "How was this block?" (<see cref="BlockReview"/>), 1, 5 or 10 as effort is.</summary>
public static class ReviewAnswers
{
    public const int TooEasy = 1;
    public const int AboutRight = 5;
    public const int TooMuch = 10;

    public static bool Valid(int? answer) => answer is null or TooEasy or AboutRight or TooMuch;
}

/// <summary>A workout of a plan as the review reads it, with its stamp (<see cref="PlanRecord.StampAsync"/>).</summary>
public sealed record ReviewSession(Guid Id, DateOnly Date, string Status, int? Position, int? Block, int? Week, int? Version, Guid? PlanWorkoutId);

/// <summary>A block's shape: days a week, its weeks, whether its last is lighter, and Ease in.</summary>
public sealed record BlockShape(int PerWeek, int BlockWeeks, bool LighterWeek, bool EaseIn);

/// <summary>
/// What a block held, from the stamps alone (cheap enough for Up next and History): its weeks (fewer when Go lighter
/// put the lighter week in early), its lighter week if any, its last working week, its places, what was done and
/// skipped, its first and last day, and whether it's over: a later block began, the plan ended, or every place was used.
/// </summary>
public sealed record BlockFacts(
    int Block,
    int Weeks,
    int? LighterWeek,
    int LastWorking,
    int Planned,
    int Done,
    int Skipped,
    DateOnly From,
    DateOnly To,
    bool Over);

/// <summary>A lift over the block: its best est. max in the first weeks and the last working weeks.</summary>
public sealed record ReviewLift(string ExerciseId, decimal? From, decimal? To, decimal? Change, string Tone, int Days, bool Main);

/// <summary>A muscle's sets a week over the block's working weeks, and whether that's under its aim.</summary>
public sealed record ReviewMuscle(string Muscle, decimal Sets, bool Under);

/// <summary>
/// Body and food over the block: the trend weight at its start and end and the change a week, the aim's (from the
/// goal), the diet phase most of it was on (and whether all of it), the average kcal on days logged and the target's
/// on those days, the days protein was hit, the days with food logged, and the block's days.
/// </summary>
public sealed record ReviewBody(
    decimal? FromKg,
    decimal? ToKg,
    decimal? RateKg,
    decimal? AimRateKg,
    string? Phase,
    bool PhaseAll,
    int? Kcal,
    int? TargetKcal,
    int ProteinDays,
    int LoggedDays,
    int Days);

/// <summary>The block after this one, and its first day when it has begun.</summary>
public sealed record ReviewNext(int Block, DateOnly? Starts);

/// <summary>The one tip, by <see cref="Kind"/> (<see cref="ReviewTips"/>), with what the app needs to word it.</summary>
public sealed record ReviewTip(string Kind, string? ExerciseId = null, string? Muscle = null, decimal? Value = null, int? Count = null);

/// <summary>
/// A block's review (docs/training.md → Block review): the verdict and what it rests on, what was done against the
/// plan, the lifts, sets a week per muscle against the aim, body and food, the next block, one tip at most, and the
/// answer to "How was this block?", and its last working week (the lifts and sets a week count to it). Names come
/// from the library in the app.
/// </summary>
public sealed record BlockReviewView(
    Guid PlanId,
    string? Name,
    string Split,
    int Block,
    DateOnly From,
    DateOnly To,
    int Weeks,
    string Verdict,
    int Done,
    int Planned,
    int Skipped,
    decimal? SetShare,
    decimal? Rir,
    decimal? PlanRir,
    int Judged,
    int Up,
    int Held,
    int Down,
    decimal? AverageChange,
    IReadOnlyList<ReviewLift> Lifts,
    IReadOnlyList<ReviewMuscle> Muscles,
    VolumeTarget Aim,
    ReviewBody Body,
    ReviewNext? Next,
    ReviewTip? Tip,
    int? Answer,
    int LastWorking);

/// <summary>A day of food: kcal and protein logged, and the target's on that day.</summary>
public sealed record ReviewFoodDay(DateOnly Date, decimal Kcal, decimal Protein, int? TargetKcal, int? TargetProtein);

/// <summary>What a review is worked out from; the loader (<see cref="BlockReviews"/>) reads it, scoped to the caller.</summary>
public sealed record ReviewInput(
    int Block,
    BlockFacts Facts,
    BlockShape Shape,
    string Experience,
    IReadOnlyList<ReviewSession> Sessions,
    IReadOnlyList<CardSet> Sets,
    IReadOnlyDictionary<Guid, PlanWorkout> Workouts,
    Func<DateOnly, BodyWeight?> WeightOn,
    IReadOnlyList<DietPhase> Phases,
    IReadOnlyList<ReviewFoodDay> Food,
    decimal? AimRateKg,
    ReviewNext? Next,
    int? Answer);

/// <summary>
/// "Did the plan work": a block judged against its plan, with fixed rules and the thresholds in
/// <c>shared/training-numbers.json</c> → <c>review</c>. It never changes the plan; a tip only says what might help.
/// </summary>
public static class BlockReview
{
    /// <summary>
    /// What a block held, from its workouts' stamps. A week is <see cref="BlockShape.PerWeek"/> places. Go lighter
    /// (a lighter event at a place in this block) makes that week the lighter one and the block's last; otherwise
    /// the block has its <see cref="BlockShape.BlockWeeks"/>, the last lighter when the plan has a lighter week. A
    /// block of a plan that ended, cut short, counts only the working weeks it reached.
    /// </summary>
    public static BlockFacts? Facts(int block, IReadOnlyList<ReviewSession> sessions, BlockShape shape, IEnumerable<int> lighterFrom, bool planEnded, DateOnly today, TrainingNumbers numbers)
    {
        var mine = sessions.Where(row => row.Block == block).ToList();
        if (mine.Count == 0)
        {
            return null;
        }

        var perWeek = Math.Max(1, shape.PerWeek);
        var early = lighterFrom
            .SelectMany(from => mine.Where(row => row.Position is { } at && at >= from && at < from + perWeek))
            .Select(row => row.Week)
            .FirstOrDefault(week => week is not null);
        var weeks = early ?? Math.Max(1, shape.BlockWeeks);
        int? lighter = early is not null ? early : shape.LighterWeek && weeks > 1 ? weeks : null;
        var lastWorking = lighter is { } light ? light - 1 : weeks;
        var planned = weeks * perWeek;
        var done = mine.Count(row => row.Status == WorkoutStatuses.Done);
        var skipped = mine.Count(row => row.Status == WorkoutStatuses.Skipped);
        var later = sessions.Where(row => row.Block > block).Select(row => row.Date).DefaultIfEmpty().Min();
        var laterBegan = sessions.Any(row => row.Block > block);
        var over = laterBegan || planEnded || done + skipped >= planned;
        if (!laterBegan && planEnded)
        {
            // Cut short by the plan's end: judge the working weeks it reached.
            var reached = mine.Max(row => row.Week ?? 1);
            lastWorking = Math.Min(lastWorking, reached);
        }

        var from = mine.Min(row => row.Date);
        var last = mine.Max(row => row.Date);
        // To the end of the last workout's week, not into the next block or past today.
        var to = numbers.WeekStart(last).AddDays(6);
        if (laterBegan && later.AddDays(-1) < to)
        {
            to = later.AddDays(-1);
        }

        to = new[] { to, today }.Min();
        if (to < last)
        {
            to = last;
        }

        return new BlockFacts(block, weeks, lighter, Math.Max(0, lastWorking), planned, done, skipped, from, to, over);
    }

    /// <summary>
    /// Reps in reserve for a week of the block, as the app's weekRir (lib/plan.ts): the working weeks step from 3 to 1,
    /// the lighter week is 4, and easing in the first block's first two weeks are 4 then 3.
    /// </summary>
    public static int WeekRir(int week, int blockWeeks, bool easing, bool lighterWeek)
    {
        if (lighterWeek && week >= blockWeeks)
        {
            return 4;
        }

        if (easing && week <= 2)
        {
            return week == 1 ? 4 : 3;
        }

        var working = Math.Max(1, lighterWeek ? blockWeeks - 1 : blockWeeks);
        return 3 - (int)Math.Floor((week - 1) * 2m / Math.Max(1, working - 1));
    }

    public static BlockReviewView Review(ReviewInput input, Guid planId, string? name, string split, TrainingNumbers numbers, ExerciseLibrary library, Func<string, string> measureOf)
    {
        var settings = numbers.Review;
        var facts = input.Facts;
        var shape = input.Shape;
        var mine = input.Sessions.Where(row => row.Block == input.Block).ToList();
        var doneSessions = mine.Where(row => row.Status == WorkoutStatuses.Done).ToList();
        var weekOf = doneSessions.ToDictionary(row => row.Id, row => row.Week ?? 1);
        bool Working(int week) => week <= facts.LastWorking;
        var sets = input.Sets.Where(row => weekOf.ContainsKey(row.Set.WorkoutId)).ToList();
        var working = sets.Where(row => Working(weekOf[row.Set.WorkoutId])).ToList();

        // Lifts: the best est. max in the first weeks against the last working weeks.
        var window = Math.Min(settings.WindowWeeks, facts.LastWorking / 2);
        var all = TrainingCard.Lifts(sets, measureOf, input.WeightOn, numbers);
        IReadOnlyList<CardLift> In(Func<int, bool> weeks) =>
            TrainingCard.Lifts(sets.Where(row => weeks(weekOf[row.Set.WorkoutId])), measureOf, input.WeightOn, numbers);
        var first = window > 0 ? In(week => week <= window) : [];
        var lastFrom = facts.LastWorking - window + 1;
        var end = window > 0 ? In(week => week >= lastFrom && week <= facts.LastWorking) : [];
        var lifts = all
            .Select(lift =>
            {
                var a = first.FirstOrDefault(item => item.ExerciseId == lift.ExerciseId)?.Points.Max(point => point.Value);
                var b = end.FirstOrDefault(item => item.ExerciseId == lift.ExerciseId)?.Points.Max(point => point.Value);
                var best = lift.Points.Max(point => point.Value);
                if (a is not { } start || b is not { } finish || start <= 0)
                {
                    return (Lift: new ReviewLift(lift.ExerciseId, null, null, null, ReviewTones.Few, lift.Points.Count, false), Best: best);
                }

                var change = Math.Round((finish - start) / start, 3, MidpointRounding.AwayFromZero);
                var tone = change >= settings.Up ? ReviewTones.Up : change <= -settings.Down ? ReviewTones.Down : ReviewTones.Held;
                return (Lift: new ReviewLift(lift.ExerciseId, Round1(start), Round1(finish), change, tone, lift.Points.Count, false), Best: best);
            })
            // The heaviest are the main lifts: the big compound lifts carry the most weight.
            .OrderByDescending(item => item.Best)
            .ThenBy(item => item.Lift.ExerciseId, StringComparer.Ordinal)
            .Select((item, index) => item.Lift with { Main = index < settings.MainLifts })
            .ToList();
        var judged = lifts.Where(lift => lift.Main && lift.Tone != ReviewTones.Few).ToList();
        var ups = judged.Count(lift => lift.Tone == ReviewTones.Up);
        var held = judged.Count(lift => lift.Tone == ReviewTones.Held);
        var downs = judged.Count(lift => lift.Tone == ReviewTones.Down);

        // Body and food.
        var days = facts.To.DayNumber - facts.From.DayNumber + 1;
        var phase = MostOf(input.Phases, facts.From, facts.To);
        var onCut = phase.Kind == DietPhases.Cut;
        var body = Body(input, facts, phase, days, settings);

        var verdict = Verdict(facts, judged.Count, ups, held, downs, onCut, settings);
        var average = judged.Count > 0 ? Math.Round(judged.Average(lift => lift.Change!.Value), 3, MidpointRounding.AwayFromZero) : (decimal?)null;

        // What was done against the plan: working sets of the plan's, and reps in reserve against the week's.
        var planned = doneSessions
            .Where(row => Working(row.Week ?? 1) && row.PlanWorkoutId is { } id && input.Workouts.ContainsKey(id))
            .Sum(row => input.Workouts[row.PlanWorkoutId!.Value].Exercises.Sum(exercise => exercise.Sets));
        var workingDone = working.Count(row => row.Set.Done && row.Set.Type == SetTypes.Working);
        decimal? setShare = planned > 0 ? Math.Round((decimal)workingDone / planned, 2, MidpointRounding.AwayFromZero) : null;
        var withRir = working.Where(row => row.Set.Scores && row.Set.Rir is not null).ToList();
        decimal? rir = withRir.Count > 0 ? Round1(withRir.Average(row => (decimal)row.Set.Rir!.Value)) : null;
        decimal? planRir = withRir.Count > 0
            ? Round1(withRir.Average(row => (decimal)WeekRir(weekOf[row.Set.WorkoutId], shape.BlockWeeks, shape.EaseIn && input.Block == 1, shape.LighterWeek)))
            : null;

        // Sets a week per muscle over the working weeks planned, so a missed workout shows.
        var aim = MuscleVolume.TargetFor(input.Experience);
        var weeks = Math.Max(1, facts.LastWorking);
        var muscles = MuscleVolume.Count(working.Where(row => row.Set.Counts).Select(row => (row.Set.Date, row.ExerciseId, WorkoutRules.Worth(row.Set.Type))), library)
            .Where(item => item.Direct > 0)
            .Select(item => new ReviewMuscle(item.Muscle, Round1(item.Sets / weeks), item.Sets / weeks < aim.Low))
            .ToList();

        var tip = Tip(input, facts, verdict, lifts, muscles, aim, rir, planRir, body, library, settings);
        return new BlockReviewView(
            planId, name, split, input.Block, facts.From, facts.To, facts.Weeks, verdict,
            facts.Done, facts.Planned, facts.Skipped, setShare, rir, planRir,
            judged.Count, ups, held, downs, average,
            lifts, muscles, aim, body, input.Next, tip, input.Answer, facts.LastWorking);
    }

    /// <summary>
    /// Too little to tell under <see cref="ReviewSettings.MinDone"/> of the places done, or with no main lift done
    /// in both the first and last weeks; it worked with at least <see cref="ReviewSettings.UpShare"/> up and at most
    /// <see cref="ReviewSettings.MaxDown"/> down (on a cut, holding counts as up); it didn't move with none up; else mixed.
    /// </summary>
    public static string Verdict(BlockFacts facts, int judged, int ups, int held, int downs, bool onCut, ReviewSettings settings)
    {
        if (facts.Planned <= 0 || facts.Done < facts.Planned * settings.MinDone || judged == 0)
        {
            return ReviewVerdicts.Little;
        }

        var counted = ups + (onCut ? held : 0);
        if (counted >= judged * settings.UpShare && downs <= settings.MaxDown)
        {
            return ReviewVerdicts.Worked;
        }

        return counted == 0 ? ReviewVerdicts.Flat : ReviewVerdicts.Mixed;
    }

    /// <summary>The diet phase over most of the days, and whether it covered them all; none with no targets.</summary>
    public static (string? Kind, bool All) MostOf(IReadOnlyList<DietPhase> phases, DateOnly from, DateOnly to)
    {
        var total = to.DayNumber - from.DayNumber + 1;
        var byKind = phases
            .Select(phase => (phase.Kind, Days: Math.Min(phase.To.DayNumber, to.DayNumber) - Math.Max(phase.From.DayNumber, from.DayNumber) + 1))
            .Where(item => item.Days > 0)
            .GroupBy(item => item.Kind)
            .Select(group => (Kind: group.Key, Days: group.Sum(item => item.Days)))
            .OrderByDescending(item => item.Days)
            .ToList();
        return byKind.Count == 0 ? (null, false) : (byKind[0].Kind, byKind[0].Days >= total);
    }

    private static ReviewBody Body(ReviewInput input, BlockFacts facts, (string? Kind, bool All) phase, int days, ReviewSettings settings)
    {
        BodyWeight? FirstFrom(DateOnly day, int step, DateOnly limit)
        {
            for (var date = day; step > 0 ? date <= limit : date >= limit; date = date.AddDays(step))
            {
                if (input.WeightOn(date) is { } weight)
                {
                    return weight;
                }
            }

            return null;
        }

        var start = FirstFrom(facts.From, 1, facts.To);
        var finish = FirstFrom(facts.To, -1, facts.From);
        decimal? rate = start is not null && finish is not null && days >= TrendWeight.RateMinSpanDays
            ? Math.Round((finish.Kg - start.Kg) * 7 / days, 2, MidpointRounding.AwayFromZero)
            : null;
        var food = input.Food.Where(day => day.Date >= facts.From && day.Date <= facts.To).ToList();
        var withTarget = food.Where(day => day.TargetKcal is not null).ToList();
        return new ReviewBody(
            start is null ? null : Round1(start.Kg),
            finish is null ? null : Round1(finish.Kg),
            rate,
            input.AimRateKg,
            phase.Kind,
            phase.All,
            food.Count > 0 ? (int)Math.Round(food.Average(day => day.Kcal), MidpointRounding.AwayFromZero) : null,
            withTarget.Count > 0 ? (int)Math.Round(withTarget.Average(day => (decimal)day.TargetKcal!.Value), MidpointRounding.AwayFromZero) : null,
            food.Count(day => day.TargetProtein is { } target && target > 0 && day.Protein >= target * settings.ProteinHit),
            food.Count,
            days);
    }

    /// <summary>The first tip in <see cref="ReviewSettings.Tips"/>'s order that applies, or none.</summary>
    private static ReviewTip? Tip(
        ReviewInput input,
        BlockFacts facts,
        string verdict,
        IReadOnlyList<ReviewLift> lifts,
        IReadOnlyList<ReviewMuscle> muscles,
        VolumeTarget aim,
        decimal? rir,
        decimal? planRir,
        ReviewBody body,
        ExerciseLibrary library,
        ReviewSettings settings)
    {
        var mine = input.Sessions.Where(row => row.Block == input.Block).ToList();
        var dropped = lifts.Where(lift => lift.Main && lift.Tone == ReviewTones.Down).ToList();
        foreach (var kind in settings.Tips)
        {
            switch (kind)
            {
                case ReviewTips.FewerDays when verdict == ReviewVerdicts.Little && facts.Done < facts.Planned * settings.MinDone:
                {
                    var perWeek = (int)Math.Round((decimal)facts.Done / Math.Max(1, facts.Weeks), MidpointRounding.AwayFromZero);
                    if (perWeek >= 1 && perWeek < input.Shape.PerWeek)
                    {
                        return new ReviewTip(kind, Value: perWeek, Count: input.Shape.PerWeek);
                    }

                    break;
                }

                case ReviewTips.FurtherFromFailure when verdict is ReviewVerdicts.Flat or ReviewVerdicts.Mixed
                    && rir is { } done && planRir is { } plan && done - plan >= settings.RirGap:
                    return new ReviewTip(kind, Value: Round1(done - plan));

                case ReviewTips.CloserToFailure when dropped.Count > 0 && rir is { } done && planRir is { } plan && plan - done >= settings.RirGap:
                    return new ReviewTip(kind, ExerciseId: dropped[0].ExerciseId, Value: Round1(plan - done));

                case ReviewTips.DropMissed when dropped.Count > 0:
                {
                    foreach (var lift in dropped)
                    {
                        var missed = mine.Count(row => row.Status == WorkoutStatuses.Skipped && row.PlanWorkoutId is { } id
                            && input.Workouts.TryGetValue(id, out var workout) && workout.Exercises.Any(exercise => exercise.ExerciseId == lift.ExerciseId));
                        if (missed > 0)
                        {
                            return new ReviewTip(kind, ExerciseId: lift.ExerciseId, Count: missed);
                        }
                    }

                    break;
                }

                case ReviewTips.UnderAim when verdict != ReviewVerdicts.Little:
                {
                    var under = muscles
                        .Where(muscle => aim.Low - muscle.Sets >= settings.UnderBy)
                        .OrderBy(muscle => muscle.Sets - aim.Low)
                        .ThenBy(muscle => muscle.Muscle, StringComparer.Ordinal)
                        .FirstOrDefault();
                    if (under is not null)
                    {
                        // An exercise in the block's workouts working it as a main muscle, to add a set to.
                        var exercise = mine
                            .Select(row => row.PlanWorkoutId is { } id && input.Workouts.TryGetValue(id, out var workout) ? workout : null)
                            .OfType<PlanWorkout>()
                            .SelectMany(workout => workout.Exercises)
                            .Select(item => item.ExerciseId)
                            .FirstOrDefault(id => library.Find(id)?.PrimaryMuscles.Contains(under.Muscle, StringComparer.Ordinal) == true);
                        return new ReviewTip(kind, ExerciseId: exercise, Muscle: under.Muscle, Value: under.Sets);
                    }

                    break;
                }

                case ReviewTips.Protein when body.LoggedDays * 2 >= body.Days && body.ProteinDays < body.LoggedDays * settings.ProteinShare:
                    return new ReviewTip(kind, Count: body.ProteinDays, Value: body.LoggedDays);
            }
        }

        return null;
    }

    private static decimal Round1(decimal value) => Math.Round(value, 1, MidpointRounding.AwayFromZero);
}
