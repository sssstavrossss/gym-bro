using System.Text.Json.Serialization;
using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Training;

/// <summary>One piece of a mixed run: <paramref name="Run"/> minutes running, then <paramref name="Walk"/> walking (none after the last).</summary>
public sealed record RunPart(decimal Run, decimal? Walk = null);

/// <summary>
/// One run of a written week (<c>shared/plan-library.json</c>, or a Cardio plan imported with its weeks): steady
/// <paramref name="Minutes"/>, or <paramref name="Reps"/> of <paramref name="On"/> minutes running then
/// <paramref name="Off"/> walking, or <paramref name="Parts"/> in turn (<paramref name="Reps"/> times when given), or
/// <paramref name="Km"/> with the minutes it takes about. <paramref name="Words"/> are the plan's own for what the rest
/// can't say ("10 min easy, 25 min at half-marathon pace, 10 min easy"), with its <paramref name="Minutes"/>.
/// <paramref name="Added"/>: not in the plan that week, an easy session so the week has its days.
/// <paramref name="Race"/>: the race the plan ends with.
/// </summary>
public sealed record WrittenRun(
    int? Minutes = null,
    int? Reps = null,
    decimal? On = null,
    decimal? Off = null,
    decimal? Km = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RunPart>? Parts = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Words = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool Added = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool Race = false);

/// <summary>A Cardio plan's written week: a run for each of its workouts, in order, and whether it's an easier week.</summary>
public sealed record WrittenWeek(IReadOnlyList<WrittenRun> Runs, bool Easier = false);

/// <summary>
/// What a session is in one week of a plan that follows its weeks: its time with the warm-up
/// (<paramref name="Minutes"/>), then <paramref name="Reps"/> of <paramref name="On"/> and <paramref name="Off"/> minutes,
/// or <paramref name="Parts"/> in turn, or <paramref name="Km"/>, else steady for its minutes; the plan's own
/// <paramref name="Words"/> when it says more; <paramref name="WarmUp"/> minutes of brisk walking first, and
/// <paramref name="Easier"/> for a lighter week. <paramref name="Added"/> and <paramref name="Race"/> as
/// <see cref="WrittenRun"/>. The app words it ("6 × (3 min run, 1½ min walk)", "Run 3 · walk 1½ · run 5 min").
/// </summary>
public sealed record RunTarget(
    int Minutes,
    int? Reps = null,
    decimal? On = null,
    decimal? Off = null,
    decimal? Km = null,
    int WarmUp = 0,
    bool Easier = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RunPart>? Parts = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Words = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool Added = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool Race = false);

/// <summary>A workout done or skipped from the plan, in sequence order, with the days its plan had then.</summary>
public sealed record RunSession(int Position, DateOnly Date, bool Done, int? Effort, int Per);

/// <summary>Repeat week <paramref name="Week"/>, from the place in the sequence <paramref name="Position"/>.</summary>
public sealed record RunAgain(int Position, int Week);

/// <summary>A week done: which, the day its last session was, how many sessions, how many felt Hard, and whether it was a repeat.</summary>
public sealed record RunWeekDone(int Week, DateOnly On, int Sessions, int Hard, bool Again);

/// <summary>
/// Where a plan with weeks is: <paramref name="Week"/> of <paramref name="Of"/>, sessions <paramref name="Done"/> of
/// <paramref name="Per"/> in it, <paramref name="Again"/> when it's a repeat (or the last week once they're all done),
/// <paramref name="Hard"/> the week just done when a session of it felt Hard (Repeat it is offered), the day the last
/// week was first done, whether Keep it up was picked since, the library plan to go on to, and the workouts
/// <paramref name="Counted"/> (the app adds the ones done on the phone that aren't among them).
/// </summary>
public sealed record RunWeeksView(
    int Week, int Of, int Done, int Per, bool Again, int? Hard, DateOnly? Finished, bool Kept, string? Next, IReadOnlyList<Guid> Counted);

/// <summary>The plan events a plan with weeks keeps (<see cref="TrainingPlanEvent"/>).</summary>
public static class RunWeekEvents
{
    /// <summary>Repeat a week: <see cref="TrainingPlanEvent.Detail"/> is the week, from <see cref="TrainingPlanEvent.Position"/>.</summary>
    public const string Again = "weekAgain";

    /// <summary>Keep it up, after the last week: the last week goes on repeating and What next is put away.</summary>
    public const string Kept = "weeksKept";
}

/// <summary>
/// A Cardio plan from the library follows its weeks (docs/training.md → The plan library → Weeks, step C1b). The weeks
/// wait for you: a week is done once as many sessions are done as the plan has days (the days it had then); skipped or
/// missed ones don't count, so a break never moves you on. A week can be repeated; after the last one, it repeats.
/// </summary>
public static class RunWeeks
{
    public const string BadWeek = "Repeat this week or the one before.";
    public const string NoWeeks = "This plan has no weeks.";
    public const string NothingToUndo = "There's nothing to undo: a workout has been done since.";

    /// <summary>A written plan's weeks for its workout at <paramref name="workout"/>, null when it has none.</summary>
    public static IReadOnlyList<RunTarget>? Targets(WrittenPlan plan, int workout) =>
        plan.Weeks is { Count: > 0 } weeks
            ? [.. weeks.Select(week => Target(week.Runs[Math.Min(workout, week.Runs.Count - 1)], plan.WarmUp ?? 0, week.Easier))]
            : null;

    /// <summary>A written run as a session: its time with the warm-up, and what it is.</summary>
    public static RunTarget Target(WrittenRun run, int warmUp, bool easier) =>
        new(MainMinutes(run) + warmUp, run.Reps, run.On, run.Off, run.Km, warmUp, easier, run.Parts is { Count: > 0 } ? run.Parts : null, run.Words, run.Added, run.Race);

    /// <summary>A run's minutes past the warm-up: its pieces', its repeats', else as written.</summary>
    public static int MainMinutes(WrittenRun run) =>
        run.Parts is { Count: > 0 } parts ? (int)Math.Round((run.Reps ?? 1) * parts.Sum(part => part.Run + (part.Walk ?? 0)))
        : run.Reps is { } reps && run.On is { } on && run.Off is { } off ? (int)Math.Round(reps * (on + off))
        : run.Minutes ?? 0;

    /// <summary>
    /// A plan's weeks back from its workouts' sessions (a shared plan saved under Imported): a run for each workout each
    /// week, steady for its usual time where one has no weeks, and the warm-up walk. Null when none has weeks.
    /// </summary>
    public static (IReadOnlyList<WrittenWeek> Weeks, int? WarmUp)? Written(IReadOnlyList<PlanWorkout> workouts)
    {
        var of = Of(workouts);
        if (of == 0)
        {
            return null;
        }

        var weeks = Enumerable.Range(0, of).Select(week =>
        {
            var targets = workouts.Select(item => item.Weeks is { Count: > 0 } all ? all[Math.Min(week, all.Count - 1)] : null).ToList();
            var runs = targets.Select((target, at) => target is null
                ? new WrittenRun(Usual(workouts[at]))
                : new WrittenRun(
                    target.Parts is null && (target.Reps is null || target.On is null || target.Off is null) ? target.Minutes - target.WarmUp : null,
                    target.Reps, target.On, target.Off, target.Km, target.Parts, target.Words, target.Added, target.Race)).ToList();
            return new WrittenWeek(runs, targets.Any(target => target?.Easier == true));
        }).ToList();
        var warmUp = workouts.Select(item => item.Weeks?.FirstOrDefault()?.WarmUp).FirstOrDefault(value => value is > 0);
        return (weeks, warmUp);
    }

    /// <summary>A week that can be repeated now: the one you're on, or the one before it.</summary>
    public static bool CanRepeat(RunWeeksView state, int week) => week >= Math.Max(1, state.Week - 1) && week <= state.Week;

    /// <summary>How many weeks the workouts have: the longest's, 0 for a plan without weeks.</summary>
    public static int Of(IReadOnlyList<PlanWorkout> workouts) => workouts.Count == 0 ? 0 : workouts.Max(item => item.Weeks?.Count ?? 0);

    /// <summary>
    /// The weeks as they went, and where they are now. Each done session counts toward the week it's in, with the days
    /// its plan had then; a repeat starts its week again from its place; a session that felt Hard (effort
    /// <paramref name="hardEffort"/> or more) offers its week again once it's done. After the last week it repeats.
    /// </summary>
    public static (RunWeeksView State, IReadOnlyList<RunWeekDone> Log) Walk(int of, int per, IReadOnlyList<RunSession> sessions, IReadOnlyList<RunAgain> agains, int hardEffort)
    {
        var week = 1;
        var done = 0;
        var hard = 0;
        var again = false;
        int? offer = null;
        DateOnly? finished = null;
        DateOnly? last = null;
        var log = new List<RunWeekDone>();
        var pending = new Queue<RunAgain>(agains.OrderBy(item => item.Position));

        void Repeat(RunAgain item)
        {
            week = Math.Clamp(item.Week, 1, of);
            done = 0;
            hard = 0;
            again = true;
            offer = null;
            if (week < of)
            {
                finished = null;
            }
        }

        void Complete(DateOnly on)
        {
            if (finished is null)
            {
                log.Add(new RunWeekDone(week, on, done, hard, again));
            }

            offer = hard > 0 && week < of ? week : null;
            if (week >= of)
            {
                finished ??= on;
            }
            else
            {
                week++;
            }

            again = finished is not null;
            done = 0;
            hard = 0;
        }

        foreach (var session in sessions.OrderBy(item => item.Position))
        {
            while (pending.Count > 0 && pending.Peek().Position <= session.Position)
            {
                Repeat(pending.Dequeue());
            }

            if (!session.Done)
            {
                continue;
            }

            done++;
            last = session.Date;
            if (session.Effort >= hardEffort)
            {
                hard++;
            }

            offer = null;
            if (done >= Math.Max(1, session.Per))
            {
                Complete(session.Date);
            }
        }

        while (pending.Count > 0)
        {
            Repeat(pending.Dequeue());
        }

        // Fewer days now than when the sessions were done: the week is done with what it has.
        if (done > 0 && done >= Math.Max(1, per) && last is { } day)
        {
            Complete(day);
        }

        return (new RunWeeksView(week, of, done, per, again, done == 0 ? offer : null, finished, false, null, []), log);
    }

    /// <summary>
    /// A plan's weeks from its workouts, versions and events: null for a plan without weeks. A repeat asked at
    /// <paramref name="without"/> is left out (the weeks as they'd be before it).
    /// </summary>
    public static async Task<(RunWeeksView State, IReadOnlyList<RunWeekDone> Log)?> ReadAsync(
        AppDbContext db, TrainingPlan plan, IReadOnlyList<PlanWorkout> workouts, CancellationToken cancellationToken, int? without = null)
    {
        var of = Of(workouts);
        if (of == 0)
        {
            return null;
        }

        var per = plan.Weekdays.Length;
        var versions = await db.TrainingPlanVersions.AsNoTracking()
            .Where(row => row.UserId == plan.UserId && row.PlanId == plan.Id)
            .Select(row => new { row.Number, row.Content })
            .ToListAsync(cancellationToken);
        var days = versions.ToDictionary(row => row.Number, row => PlanRecord.Parse(row.Content)?.Weekdays.Count ?? per);
        var rows = await db.WorkoutSessions.AsNoTracking()
            .Where(row => row.UserId == plan.UserId && row.PlanId == plan.Id && row.SequencePosition != null)
            .Select(row => new { row.Id, Position = row.SequencePosition!.Value, row.LocalDate, row.Status, row.Effort, row.PlanVersion })
            .ToListAsync(cancellationToken);
        var sessions = rows.Select(row => new RunSession(
            row.Position, row.LocalDate, row.Status == WorkoutStatuses.Done, row.Effort,
            row.PlanVersion is { } number && days.TryGetValue(number, out var then) ? then : per)).ToList();
        var events = await db.TrainingPlanEvents.AsNoTracking()
            .Where(row => row.UserId == plan.UserId && row.PlanId == plan.Id && (row.Kind == RunWeekEvents.Again || row.Kind == RunWeekEvents.Kept))
            .Select(row => new { row.Kind, row.On, row.Position, row.Detail })
            .ToListAsync(cancellationToken);
        var agains = events
            .Where(row => row.Kind == RunWeekEvents.Again && row.Position is not null && row.Position != without && int.TryParse(row.Detail, out _))
            .Select(row => new RunAgain(row.Position!.Value, int.Parse(row.Detail!)))
            .ToList();
        var (state, log) = Walk(of, per, sessions, agains, TrainingNumbers.Current.RunWeeks.HardEffort);
        var kept = state.Finished is { } finished && events.Any(row => row.Kind == RunWeekEvents.Kept && row.On >= finished);
        var next = plan.LibraryId is { } id ? PlanLibrary.Find(id)?.Next : null;
        var counted = rows.Where(row => row.Status == WorkoutStatuses.Done).Select(row => row.Id).ToList();
        return (state with { Kept = kept, Next = next, Counted = counted }, log);
    }

    /// <summary>
    /// The workouts after Edit plan on a plan with weeks: one kept with its usual time keeps its weeks, one given its
    /// own time (or exercises) stops them, and a new one takes the weeks of a workout of the same name and time.
    /// </summary>
    public static IReadOnlyList<PlanWorkout> Kept(IReadOnlyList<PlanWorkout> before, IReadOnlyList<PlanWorkout> after)
    {
        var byId = before.ToDictionary(item => item.Id);
        return [.. after.Select(item =>
        {
            if (byId.TryGetValue(item.Id, out var was))
            {
                return item.Weeks is not null && (Usual(was) != Usual(item) || item.Exercises.Count > 0) ? item with { Weeks = null } : item;
            }

            var same = before.FirstOrDefault(other => other.Weeks is not null && item.Exercises.Count == 0
                && string.Equals(other.Name, item.Name, StringComparison.OrdinalIgnoreCase) && Usual(other) == Usual(item));
            return same is null ? item : item with { Weeks = same.Weeks };
        })];
    }

    private static int Usual(PlanWorkout workout) => workout.SessionMinutes ?? workout.Minutes;
}
