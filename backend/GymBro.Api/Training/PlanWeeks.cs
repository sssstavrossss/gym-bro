using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Training;

/// <summary>What a plan's week counts (<see cref="PlanWeekLine.Unit"/>).</summary>
public static class PlanWeekUnits
{
    /// <summary>Hard sets, as the Hard sets tile counts them: a Gym plan that logs its sets.</summary>
    public const string Sets = "sets";

    /// <summary>Minutes of the workouts: Hybrid, Cardio and Mobility plans, and a Gym plan that logs just the session.</summary>
    public const string Minutes = "min";

    public static string Of(string kind, string log) => kind == PlanKinds.Gym && log == PlanLogs.Sets ? Sets : Minutes;
}

/// <summary>
/// A plan's own week (docs/training.md → Workout numbers → Your plans this week): the days it planned (in order),
/// its workouts done in the week (<see cref="Done"/>) and the ones linked to it as extra (<see cref="Extra"/>), and
/// what it planned against what got done (<see cref="Amount"/>), in <see cref="Unit"/>s (<see cref="PlanWeekUnits"/>).
/// <see cref="Name"/> and <see cref="Split"/> name it as the app does; <see cref="Main"/> is the plan the others give
/// way to.
/// </summary>
public sealed record PlanWeekLine(
    Guid PlanId,
    string? Name,
    string Split,
    string Kind,
    bool Main,
    string Unit,
    IReadOnlyList<DateOnly> Days,
    int Done,
    int Extra,
    int Planned,
    decimal Amount);

/// <summary>A version of a plan as its weeks read it: its number, its first day, and what it held.</summary>
public sealed record PlanWeekVersion(int Number, DateOnly FromDate, PlanContent Content);

/// <summary>
/// A place a lighter week was taken early (Go lighter, race week), and what the plan held then. Starting the sequence
/// again (a new split, Start the block again) gives the workouts new ids and counts its places from 0, so the same
/// place in another sequence isn't in that week. Null when no version says what the plan held.
/// </summary>
public sealed record PlanWeekLighter(int Position, PlanContent? Plan = null)
{
    /// <summary>The lighter week taken at <paramref name="at"/>, with what the plan's latest version by then held.</summary>
    public static PlanWeekLighter Of(int position, DateTimeOffset at, IEnumerable<(DateTimeOffset CreatedAt, int Number, PlanContent Content)> versions) =>
        new(position, versions.Where(row => row.CreatedAt <= at).OrderByDescending(row => row.Number).Select(row => row.Content).FirstOrDefault());

    /// <summary>It was taken in the sequence of these workouts.</summary>
    public bool In(IReadOnlyList<PlanWorkout> workouts) => Plan is null || workouts.Any(item => Plan.Workouts.Any(had => had.Id == item.Id));

    /// <summary>The places of those taken in the sequence <paramref name="content"/> is of.</summary>
    public static IReadOnlyList<int> PlacesIn(PlanContent content, IEnumerable<PlanWeekLighter> lighter) =>
        [.. lighter.Where(item => item.In(content.Workouts)).Select(item => item.Position).Order()];
}

/// <summary>
/// A plan as its weeks are read: what it holds now, when it ran, whether it's the main plan, every place a lighter week
/// was taken early, its versions (oldest first), and each block's "How was this block?" answer (for the steps of the
/// block after).
/// </summary>
public sealed record PlanWeekPlan(
    Guid Id,
    string Kind,
    bool Main,
    DateOnly StartDate,
    DateOnly? EndedOn,
    PlanContent Current,
    IReadOnlyList<PlanWeekLighter>? LighterAt = null,
    IReadOnlyList<PlanWeekVersion>? Versions = null,
    IReadOnlyDictionary<int, int?>? Answers = null);

/// <summary>
/// A workout stamped with a plan, as its weeks read it: done or skipped, how it was linked, its stamp (plan workout,
/// place and whose turn it took, block, week, version), and what it counted: hard sets (<see cref="WorkoutRules.Worth"/>) and seconds
/// (start to end, or its timed sets').
/// </summary>
public sealed record PlanWeekSession(
    Guid PlanId,
    DateOnly Date,
    string Status,
    string? Link = null,
    Guid? WorkoutId = null,
    int? Position = null,
    int? Block = null,
    int? Week = null,
    int? Version = null,
    decimal Sets = 0,
    int Seconds = 0,
    Guid? TurnId = null);

/// <summary>Every plan someone has had and the workouts stamped with them (<see cref="PlanWeeks.LoadAsync"/>).</summary>
public sealed record PlanWeekHistory(IReadOnlyList<PlanWeekPlan> Plans, IReadOnlyList<PlanWeekSession> Sessions);

/// <summary>
/// Planned against done, plan by plan, week by week (docs/training.md → Workout numbers → Your plans this week).
/// A plan's days are its weekdays in the week (as the version it had then says), less the days life makes it wait
/// and no more than a Busy week keeps (<see cref="TrainingWeeks.PlannedDays"/>). Each day takes a place in the
/// sequence: the places done or skipped that week first, then the places after the last one, each its turn's
/// workout (<see cref="PlanTurns"/>). What a place plans is
/// its workout's sets for its week of the block (a lighter week halves them, growth adds, warm-up moves and stretches
/// one each, <see cref="Growth.WorkoutSets"/>) or its usual minutes. What got done counts every workout from the plan done
/// that week, and the extras.
/// </summary>
public static class PlanWeeks
{
    /// <summary>Each week's plan lines by week start, the main plan first, then by kind; weeks no plan ran have none.</summary>
    public static IReadOnlyDictionary<DateOnly, IReadOnlyList<PlanWeekLine>> Of(
        IEnumerable<DateOnly> starts,
        IReadOnlyList<PlanWeekPlan> plans,
        IReadOnlyList<PlanWeekSession> sessions,
        DateOnly today,
        TrainingNumbers numbers,
        LifeCalendar? life = null,
        IReadOnlyList<DietPhase>? phases = null)
    {
        var byPlan = sessions.ToLookup(row => row.PlanId);
        var ordered = plans
            .OrderByDescending(plan => plan.Main)
            .ThenBy(plan => PlanKinds.Rank(plan.Kind))
            .ThenBy(plan => plan.StartDate)
            .ToList();
        var weeks = new Dictionary<DateOnly, IReadOnlyList<PlanWeekLine>>();
        foreach (var start in starts)
        {
            var lines = ordered
                .Select(plan => Line(plan, start, [.. byPlan[plan.Id]], today, numbers, life, phases))
                .OfType<PlanWeekLine>()
                .ToList();
            if (lines.Count > 0)
            {
                weeks[start] = lines;
            }
        }

        return weeks;
    }

    /// <summary>One plan's week from <paramref name="start"/>, or null when it planned nothing then and nothing was done from it.</summary>
    public static PlanWeekLine? Line(
        PlanWeekPlan plan,
        DateOnly start,
        IReadOnlyList<PlanWeekSession> mine,
        DateOnly today,
        TrainingNumbers numbers,
        LifeCalendar? life = null,
        IReadOnlyList<DietPhase>? phases = null)
    {
        var end = start.AddDays(6);
        if (end < plan.StartDate || start > today)
        {
            return null;
        }

        var seen = end < today ? end : today;
        var content = ContentAt(plan, seen);
        var days = TrainingWeeks.PlannedDays(start, new PlanDays(content.Weekdays, plan.StartDate, plan.Id, plan.Kind, plan.EndedOn), numbers, life);
        var inWeek = mine.Where(row => row.Date >= start && row.Date <= end).ToList();
        var places = inWeek
            .Where(InSequence)
            .OrderBy(row => row.Position)
            .ToList();
        var done = places.Where(row => row.Status == WorkoutStatuses.Done).ToList();
        var extras = inWeek.Where(row => row.Link == PlanLinks.Extra && row.Status == WorkoutStatuses.Done).ToList();
        if (days.Count == 0 && done.Count == 0 && extras.Count == 0)
        {
            return null;
        }

        var unit = PlanWeekUnits.Of(plan.Kind, content.Log);
        decimal PlannedAt(PlanWorkout? workout, int position, int? block, int? week, PlanContent shape)
        {
            if (workout is null)
            {
                return 0;
            }

            if (unit == PlanWeekUnits.Minutes)
            {
                return workout.SessionMinutes ?? workout.Minutes;
            }

            var at = PlaceOf(plan, position, block, week, shape);
            var lighter = Lighter(plan, position, at, shape);
            IReadOnlyList<int> steps = workout.Exercises.Any(exercise => exercise.Grow > 0) ? StepsOf(plan, mine, at.Block, shape.BlocksBefore, seen, phases, numbers) : [];
            return Growth.WorkoutSets(workout.Exercises, at.Week, steps, lighter, numbers.Priorities).Sum()
                + (workout.WarmUp?.Sum(move => move.Sets) ?? 0)
                + (workout.CoolDown?.Sum(move => move.Sets) ?? 0);
        }

        // The days take the week's places first (each as its workout was then), then the places after the last one.
        var taken = places.Take(days.Count).ToList();
        var planned = taken.Sum(row =>
        {
            var shape = VersionContent(plan, row.Version) ?? content;
            var workout = shape.Workouts.FirstOrDefault(item => item.Id == row.WorkoutId) ?? WorkoutOf(plan, row.WorkoutId);
            return PlannedAt(workout, row.Position!.Value, row.Block, row.Week, shape);
        });
        // Everything its sequence took by the week's end, the places of a workout dropped since too.
        var turns = PlanTurns.Of(PlanOrder.Of(content), mine
            .Where(row => row.Date <= end && InSequence(row) && row.WorkoutId is not null)
            .OrderBy(row => row.Date)
            .Select(row => new TurnTaken(
                row.Position!.Value, row.WorkoutId!.Value, row.TurnId, VersionContent(plan, row.Version) is { } then ? PlanOrder.Of(then) : null)),
            plan.Versions?.Select(row => PlanOrder.Of(row.Content)));
        var workouts = content.Workouts.ToDictionary(item => item.Id);
        var position = turns.LastPosition ?? -1;
        foreach (var id in turns.Coming(workouts.Keys).Take(Math.Max(0, days.Count - taken.Count)))
        {
            position++;
            planned += PlannedAt(workouts[id], position, null, null, content);
        }

        var counted = done.Concat(extras).ToList();
        var amount = unit == PlanWeekUnits.Sets
            ? counted.Sum(row => row.Sets)
            : Math.Round(counted.Sum(row => row.Seconds) / 60m, MidpointRounding.AwayFromZero);
        return new PlanWeekLine(
            plan.Id, plan.Current.Name, plan.Current.Split, plan.Kind, plan.Main, unit, days, done.Count, extras.Count,
            (int)Math.Round(planned, MidpointRounding.AwayFromZero), amount);
    }

    /// <summary>A workout done or skipped at a place of its plan's sequence, which an extra has none in.</summary>
    public static bool InSequence(PlanWeekSession session) =>
        session.Link != PlanLinks.Extra && session.Position is not null && session.Status is WorkoutStatuses.Done or WorkoutStatuses.Skipped;

    /// <summary>
    /// The plan as it was on <paramref name="day"/>: the latest version saved by then, or the plan as it is when it has
    /// none from then.
    /// </summary>
    public static PlanContent ContentAt(PlanWeekPlan plan, DateOnly day) =>
        plan.Versions?.Where(row => row.FromDate <= day).MaxBy(row => row.Number)?.Content ?? plan.Current;

    /// <summary>
    /// A workout done from the plan was in one of its lighter weeks: the block's last, or one taken early (Go lighter,
    /// race week). It reads the version the workout was done from, so changing the plan later changes nothing. An extra
    /// has no place in the block, and Cardio and Mobility plans have no lighter week.
    /// </summary>
    public static bool InLighterWeek(PlanWeekPlan plan, PlanWeekSession session)
    {
        if (session.Link == PlanLinks.Extra || session.Position is not { } position || PlanKinds.Scratch(plan.Kind))
        {
            return false;
        }

        var shape = VersionContent(plan, session.Version) ?? ContentAt(plan, session.Date);
        return Lighter(plan, position, PlaceOf(plan, position, session.Block, session.Week, shape), shape);
    }

    /// <summary>The days with a workout done in its plan's lighter week (<see cref="InLighterWeek"/>).</summary>
    public static IReadOnlySet<DateOnly> LighterDays(PlanWeekHistory history)
    {
        var plans = history.Plans.ToDictionary(plan => plan.Id);
        return history.Sessions
            .Where(row => row.Status == WorkoutStatuses.Done && plans.TryGetValue(row.PlanId, out var plan) && InLighterWeek(plan, row))
            .Select(row => row.Date)
            .ToHashSet();
    }

    /// <summary>
    /// The reps in reserve the plan asked for on each day it was trained (<see cref="BlockReview.WeekRir"/>), from the
    /// version each workout was done from. A day whose plans asked for different ones has none, nor has an extra.
    /// </summary>
    public static IReadOnlyDictionary<DateOnly, int> RirByDay(PlanWeekHistory history)
    {
        var plans = history.Plans.ToDictionary(plan => plan.Id);
        return history.Sessions
            .Where(row => row.Status == WorkoutStatuses.Done && plans.ContainsKey(row.PlanId))
            .Select(row => (row.Date, Rir: RirOf(plans[row.PlanId], row)))
            .Where(row => row.Rir is not null)
            .GroupBy(row => row.Date, row => row.Rir!.Value)
            .Where(day => day.Distinct().Count() == 1)
            .ToDictionary(day => day.Key, day => day.First());
    }

    private static int? RirOf(PlanWeekPlan plan, PlanWeekSession session)
    {
        if (session.Link == PlanLinks.Extra || session.Position is not { } position || PlanKinds.Scratch(plan.Kind))
        {
            return null;
        }

        var shape = VersionContent(plan, session.Version) ?? ContentAt(plan, session.Date);
        var at = PlaceOf(plan, position, session.Block, session.Week, shape);
        var lighter = Lighter(plan, position, at, shape);
        return BlockReview.WeekRir(lighter ? shape.BlockWeeks : at.Week, shape.BlockWeeks, shape.EaseIn && at.Block == shape.BlocksBefore + 1, lighter || shape.LighterWeek);
    }

    /// <summary>The seconds a workout counts: start to end when it has both, else its ticked-off timed sets'.</summary>
    public static int SecondsOf(DateTimeOffset? started, DateTimeOffset? ended, int setSeconds) =>
        started is { } from && ended is { } to && to > from ? (int)(to - from).TotalSeconds : setSeconds;

    private static PlanContent? VersionContent(PlanWeekPlan plan, int? number) =>
        number is { } n ? plan.Versions?.FirstOrDefault(row => row.Number == n)?.Content : null;

    /// <summary>A plan workout by id: in the plan now, else in its latest version holding it.</summary>
    private static PlanWorkout? WorkoutOf(PlanWeekPlan plan, Guid? id) =>
        id is not { } workoutId ? null
            : plan.Current.Workouts.FirstOrDefault(item => item.Id == workoutId)
                ?? plan.Versions?.OrderByDescending(row => row.Number).SelectMany(row => row.Content.Workouts).FirstOrDefault(item => item.Id == workoutId);

    /// <summary>A place's block and week: as its workout was stamped, else as <paramref name="shape"/> counts it.</summary>
    private static BlockWeek PlaceOf(PlanWeekPlan plan, int position, int? block, int? week, PlanContent shape) =>
        block is { } b && week is { } w
            ? new BlockWeek(b, w, false)
            : PlanRecord.BlockAt(position, CountOf(plan, shape));

    /// <summary>A place is in a lighter week: one taken early, or the block's last when the plan has them.</summary>
    private static bool Lighter(PlanWeekPlan plan, int position, BlockWeek at, PlanContent shape) =>
        PlanRecord.BlockAt(position, CountOf(plan, shape)).Early || (shape.LighterWeek && at.Week >= Math.Max(1, shape.BlockWeeks));

    /// <summary>What <paramref name="shape"/>'s blocks are counted from, with the lighter weeks taken early in its sequence.</summary>
    private static BlockCount CountOf(PlanWeekPlan plan, PlanContent shape) =>
        BlockCount.Of(shape, PlanWeekLighter.PlacesIn(shape, plan.LighterAt ?? []));

    /// <summary>
    /// The weeks of <paramref name="block"/> that add a step, as the plan has them (Plans that grow): by the block
    /// before's answer (<see cref="BlockReviews.AnswerBefore"/>), and the diet when growth follows it
    /// (<paramref name="phases"/> null when it doesn't).
    /// </summary>
    private static IReadOnlyList<int> StepsOf(PlanWeekPlan plan, IReadOnlyList<PlanWeekSession> mine, int block, int blocksBefore, DateOnly upTo, IReadOnlyList<DietPhase>? phases, TrainingNumbers numbers)
    {
        var steps = Growth.StepWeeks(BlockReviews.AnswerBefore(plan.Answers, block, blocksBefore), numbers.Priorities);
        var rows = mine
            .Where(row => row.Block == block && row.Date <= upTo && row.Status is WorkoutStatuses.Done or WorkoutStatuses.Skipped)
            .Select(row => (row.Date, row.Week ?? 1))
            .ToList();
        return Growth.DietSteps(steps, phases is null ? null : Growth.DietOf(phases, rows, upTo), numbers.Priorities).Steps;
    }

    /// <summary>
    /// The caller's plans that ran since <paramref name="from"/> (active, or ended since), or with
    /// <paramref name="everyPlan"/> all they have had, with their versions and events, and the workouts stamped with
    /// them. What a workout counted is only read from <paramref name="from"/>'s week on. Every query is scoped by the
    /// caller's id.
    /// </summary>
    public static async Task<PlanWeekHistory> LoadAsync(
        AppDbContext db, string userId, DateOnly from, DateOnly today, TrainingNumbers numbers, CancellationToken cancellationToken, bool everyPlan = false)
    {
        var rows = await db.TrainingPlans.AsNoTracking()
            .Where(row => row.UserId == userId && row.StartDate <= today && (everyPlan || row.Status == PlanStatuses.Active || row.EndedOn >= from))
            .ToListAsync(cancellationToken);
        if (rows.Count == 0)
        {
            return new([], []);
        }

        var ids = rows.Select(row => row.Id).ToList();
        var versions = (await db.TrainingPlanVersions.AsNoTracking()
                .Where(row => row.UserId == userId && ids.Contains(row.PlanId))
                .Select(row => new { row.PlanId, row.Number, row.FromDate, row.Content, row.CreatedAt })
                .ToListAsync(cancellationToken))
            .Select(row => (row.PlanId, row.CreatedAt, Version: PlanRecord.Parse(row.Content) is { } content ? new PlanWeekVersion(row.Number, row.FromDate, content) : null))
            .Where(row => row.Version is not null)
            .ToLookup(row => row.PlanId, row => (row.CreatedAt, Version: row.Version!));
        var events = (await db.TrainingPlanEvents.AsNoTracking()
                .Where(row => row.UserId == userId && ids.Contains(row.PlanId) && row.Position != null && (row.Kind == PlanEventKinds.Lighter || row.Kind == ReviewEvents.Review))
                .Select(row => new { row.PlanId, row.Kind, row.Position, row.Detail, row.CreatedAt })
                .ToListAsync(cancellationToken))
            .ToLookup(row => row.PlanId);
        var main = SideBySide.MainOf(rows.Where(row => row.Status == PlanStatuses.Active))?.Id;
        var plans = rows.Select(row => new PlanWeekPlan(
            row.Id,
            row.Kind,
            row.Id == main,
            row.StartDate,
            row.Status == PlanStatuses.Ended ? row.EndedOn : null,
            PlanRecord.ContentOf(row),
            [
                .. events[row.Id].Where(item => item.Kind == PlanEventKinds.Lighter).Select(item =>
                    PlanWeekLighter.Of(item.Position!.Value, item.CreatedAt, versions[row.Id].Select(version => (version.CreatedAt, version.Version.Number, version.Version.Content)))),
            ],
            [.. versions[row.Id].Select(item => item.Version).OrderBy(item => item.Number)],
            events[row.Id]
                .Where(item => item.Kind == ReviewEvents.Review)
                .GroupBy(item => item.Position!.Value)
                .ToDictionary(group => group.Key, group => int.TryParse(group.First().Detail, out var answer) ? answer : (int?)null))).ToList();

        // Every workout stamped with them (stamps only), and what the ones in the weeks counted.
        var weekFrom = numbers.WeekStart(from);
        var stamped = await db.WorkoutSessions.AsNoTracking()
            .Where(row => row.UserId == userId && row.PlanId != null && ids.Contains(row.PlanId.Value) && row.LocalDate <= today)
            .OrderBy(row => row.LocalDate).ThenBy(row => row.CreatedAt)
            .Select(row => new
            {
                row.Id,
                PlanId = row.PlanId!.Value,
                row.LocalDate,
                row.Status,
                row.PlanLink,
                row.PlanWorkoutId,
                row.SequencePosition,
                row.PlanTurnId,
                row.PlanBlock,
                row.PlanWeek,
                row.PlanVersion,
                row.StartedAt,
                row.EndedAt,
            })
            .ToListAsync(cancellationToken);
        var counted = stamped.Where(row => row.LocalDate >= weekFrom && row.Status == WorkoutStatuses.Done).Select(row => row.Id).ToList();
        var sets = (await db.WorkoutSets.AsNoTracking()
                .Where(set => set.UserId == userId && set.DoneAt != null && set.Type != SetTypes.Warmup && counted.Contains(set.SessionId))
                .Select(set => new { set.SessionId, set.Type, set.Seconds })
                .ToListAsync(cancellationToken))
            .ToLookup(set => set.SessionId);
        var sessions = stamped.Select(row => new PlanWeekSession(
            row.PlanId,
            row.LocalDate,
            row.Status,
            row.PlanLink,
            row.PlanWorkoutId,
            row.SequencePosition,
            row.PlanBlock,
            row.PlanWeek,
            row.PlanVersion,
            sets[row.Id].Sum(set => WorkoutRules.Worth(set.Type)),
            SecondsOf(row.StartedAt, row.EndedAt, sets[row.Id].Sum(set => set.Seconds ?? 0)),
            row.PlanTurnId)).ToList();
        return new(plans, sessions);
    }

    /// <summary>
    /// Every plan's weeks from <paramref name="from"/>'s to today's, for the caller, from their <paramref name="history"/>:
    /// the plans that ran in them (active, or ended since).
    /// </summary>
    public static async Task<IReadOnlyDictionary<DateOnly, IReadOnlyList<PlanWeekLine>>> ReadAsync(
        AppDbContext db, string userId, PlanWeekHistory history, DateOnly from, DateOnly today, TrainingNumbers numbers, LifeCalendar life, CancellationToken cancellationToken)
    {
        var plans = history.Plans.Where(plan => plan.EndedOn is null || plan.EndedOn >= from).ToList();
        if (plans.Count == 0)
        {
            return new Dictionary<DateOnly, IReadOnlyList<PlanWeekLine>>();
        }

        // Growth that follows your diet reads the diet phases, from the targets' history.
        IReadOnlyList<DietPhase>? phases = null;
        if (plans.Any(plan => plan.Current.Priorities is { Count: > 0 } || plan.Versions!.Any(item => item.Content.Priorities is { Count: > 0 }))
            && await BlockReviews.FollowsDietAsync(db, userId, cancellationToken))
        {
            var targets = await db.TargetHistories.AsNoTracking()
                .Where(row => row.UserId == userId && row.EffectiveDate <= today)
                .OrderBy(row => row.EffectiveDate)
                .Select(row => new { row.EffectiveDate, row.Kcal, row.Tdee })
                .ToListAsync(cancellationToken);
            phases = TrainingCard.Phases([.. targets.Select(row => (row.EffectiveDate, row.Kcal, row.Tdee))], today, numbers.Card.Phases);
        }

        var starts = new List<DateOnly>();
        for (var start = numbers.WeekStart(from); start <= today; start = start.AddDays(7))
        {
            starts.Add(start);
        }

        return Of(starts, plans, history.Sessions, today, numbers, life, phases);
    }
}
