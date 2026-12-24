using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Training;

/// <summary>A race's type: what it is, and so its taper, legs days and easy days (<see cref="RaceSettings.Types"/>).</summary>
public static class RaceTypes
{
    public const string FiveK = "5k";
    public const string TenK = "10k";
    public const string Half = "half";
    public const string Marathon = "marathon";
    public const string Hyrox = "hyrox";
    public const string Other = "other";

    public static readonly IReadOnlyList<string> All = [FiveK, TenK, Half, Marathon, Hyrox, Other];
}

/// <summary>How a race went, once its day has come: raced (with a time or without), or didn't race.</summary>
public static class RaceResults
{
    public const string Raced = "raced";
    public const string Skipped = "skipped";

    public static readonly IReadOnlyList<string> All = [Raced, Skipped];
}

/// <summary>
/// One race's days (docs/training.md → Plans side by side → Race day). <see cref="Nested"/>: it falls in another
/// race's taper or easy days, so it just races, with no taper, race week or legs days of its own (the
/// <c>From</c> days are then null). Didn't race (<see cref="Skipped"/>) ends it on its day: no easy days after.
/// </summary>
public sealed record RaceWindow(
    Guid Id,
    DateOnly Day,
    string Type,
    bool Nested,
    bool Skipped,
    DateOnly? TaperFrom,
    DateOnly? WeekFrom,
    DateOnly? LegsFrom,
    DateOnly EasyTo)
{
    /// <summary>The day before the race: Gym and Hybrid plans wait, and a run is short and easy.</summary>
    public DateOnly Before => Day.AddDays(-1);

    /// <summary>The day after: every plan but Mobility waits. Didn't race has none.</summary>
    public DateOnly? After => Skipped ? null : Day.AddDays(1);

    /// <summary>The first day with no heavy legs: the legs days before it, else the day before, as every race has.</summary>
    public DateOnly NoLegsFrom => LegsFrom ?? Before;

    /// <summary>
    /// The plan of <paramref name="kind"/> waits on <paramref name="day"/>: nothing on it counts as missed. Every
    /// plan on the race day; all but Mobility the day after; Gym and Hybrid from the first day with no heavy legs to
    /// the easy days' end, as their legs workouts are left out then and lifting at all is up to you.
    /// </summary>
    public bool Waits(DateOnly day, string? kind)
    {
        if (day == Day)
        {
            return true;
        }

        if (kind == PlanKinds.Mobility)
        {
            return false;
        }

        if (day == After)
        {
            return true;
        }

        return kind is PlanKinds.Gym or PlanKinds.Hybrid && NoLegsFrom <= day && day <= EasyTo;
    }

    /// <summary>
    /// In race week, before the race: lifting is lighter. A race nested in another's days has none. One not raced had
    /// its week all the same, as that's only said once the day has come.
    /// </summary>
    public bool InWeek(DateOnly day) => !Nested && WeekFrom <= day && day < Day;

    /// <summary>
    /// Days a review leaves out (Race day): for lifting, race week to the easy days' end, so its fewer sets and the
    /// legs left out don't read as missed; for runs, the taper to the easy days' end, so the shorter and easy runs
    /// and the race itself don't read as the plan's pace.
    /// </summary>
    public (DateOnly From, DateOnly To) Quiet(bool runs) => ((runs ? TaperFrom : WeekFrom) ?? Before, EasyTo);
}

/// <summary>
/// Race day's days (docs/training.md → Plans side by side → Race day): a race is a life event of kind
/// <see cref="LifeKinds.Race"/>, its type in <see cref="LifeEntry.Mode"/>, on one day. The app shapes each plan's
/// workouts from the same days (lib/race.ts); here they're what the counting reads.
/// </summary>
public static class Races
{
    /// <summary>
    /// A review leaves <paramref name="day"/> out (<see cref="RaceWindow.Quiet"/>): race week to the easy days' end
    /// for lifting, the taper to the easy days' end for runs.
    /// </summary>
    public static bool Quiet(IEnumerable<RaceWindow>? races, DateOnly day, bool runs) =>
        races?.Any(race => race.Quiet(runs) is var (from, to) && from <= day && day <= to) == true;

    /// <summary>
    /// Plan places left out around a race: a gap in the positions between two workouts of a block, the two either
    /// side of a race's days with no heavy legs (legs workouts are left out then, and not made up). They aren't missed.
    /// </summary>
    public static int LeftOut(IEnumerable<ReviewSession> block, IReadOnlyList<RaceWindow>? races)
    {
        if (races is null || races.Count == 0)
        {
            return 0;
        }

        var stamped = block.Where(row => row.Position is not null).OrderBy(row => row.Position).ToList();
        var left = 0;
        for (var at = 1; at < stamped.Count; at++)
        {
            var (before, after) = (stamped[at - 1], stamped[at]);
            var gap = after.Position!.Value - before.Position!.Value - 1;
            if (gap > 0 && races.Any(race => !race.Skipped && race.NoLegsFrom <= after.Date && before.Date <= race.EasyTo))
            {
                left += gap;
            }
        }

        return left;
    }

    /// <summary>
    /// Race week counts as the block's lighter week (Race day): a Gym or Hybrid plan's workout at
    /// <paramref name="position"/> on <paramref name="date"/>, in a race's week before it, when the plan's lighter week
    /// was due within <see cref="RaceSettings.EarlyWithin"/> weeks and Go lighter doesn't already cover it. The plan's
    /// lighter week then starts there, as Go lighter would, and the next block after it. A race nested in another's
    /// days has no race week of its own. The app reads the same (lib/race.ts raceLighter).
    /// </summary>
    public static bool LighterEarly(DateOnly date, int position, int perWeek, int blockWeeks, bool lighterWeek, int? lighterFrom, IReadOnlyList<RaceWindow> races, RaceSettings settings)
    {
        if (!lighterWeek || blockWeeks < 2
            || !races.Any(race => !race.Skipped && race.InWeek(date)))
        {
            return false;
        }

        if (lighterFrom is { } from && position >= from && position < from + Math.Max(1, perWeek))
        {
            return false;
        }

        var at = PlanRecord.BlockAt(position, perWeek, blockWeeks, lighterFrom is { } start && start <= position ? start : null);
        return !at.Early && at.Week >= blockWeeks - settings.EarlyWithin && at.Week <= blockWeeks - 1;
    }

    /// <summary>
    /// On saving a plan workout (<see cref="LighterEarly"/>): its plan's lighter week starts at its place, a Lighter
    /// event marked "race" with it, and any later Go lighter not begun goes. Call before stamping the workout.
    /// </summary>
    public static async Task LighterAsync(AppDbContext db, WorkoutSession session, DateTimeOffset now, CancellationToken cancellationToken)
    {
        if (session.PlanLink == PlanLinks.Extra || session.PlanWorkoutId is not { } workoutId || session.SequencePosition is not { } position)
        {
            return;
        }

        var plans = await db.TrainingPlans.Active()
            .Where(row => row.UserId == session.UserId && (row.Kind == PlanKinds.Gym || row.Kind == PlanKinds.Hybrid) && row.LighterWeek)
            .ToListAsync(cancellationToken);
        var plan = plans.FirstOrDefault(row => PlanWorkouts.Parse(row.Workouts).Any(item => item.Id == workoutId));
        if (plan is null)
        {
            return;
        }

        var races = (await LifeCalendar.ReadAsync(db, session.UserId, cancellationToken)).RaceDays;
        if (!LighterEarly(session.LocalDate, position, plan.Weekdays.Length, plan.BlockWeeks, plan.LighterWeek, plan.LighterFrom, races, TrainingNumbers.Current.Race))
        {
            return;
        }

        if (plan.LighterFrom >= position)
        {
            await PlanRecord.DropLighterAsync(db, plan, cancellationToken);
        }

        plan.LighterFrom = position;
        plan.UpdatedAt = now;
        db.TrainingPlanEvents.Add(PlanRecord.Event(plan, PlanEventKinds.Lighter, session.LocalDate, now, position, RaceLighter));
    }

    /// <summary>A Lighter event's detail when race week made it.</summary>
    public const string RaceLighter = "race";

    /// <summary>A type's days, or Other's for a type not known.</summary>
    public static RaceType TypeOf(string? type, RaceSettings settings) =>
        type is not null && settings.Types.TryGetValue(type, out var known) ? known : settings.Types[RaceTypes.Other];

    /// <summary>
    /// Every race's days, by date. A race whose day falls in another's own taper or easy days is nested: it just
    /// races. Of two close together only one is: the later one when it's in the earlier one's easy days, else the
    /// earlier one when it's in the later one's taper (a race on the way to a bigger one). Each is first laid out on
    /// its own.
    /// </summary>
    public static IReadOnlyList<RaceWindow> Windows(IEnumerable<LifeEntry> events, RaceSettings settings)
    {
        var races = events.Where(entry => entry.Kind == LifeKinds.Race).OrderBy(entry => entry.From).ToList();
        var own = races.Select(race => Own(race, settings)).ToList();
        return [.. own.Select(window =>
            own.Any(other => other.Id != window.Id && Nests(other, window))
                ? window with { Nested = true, TaperFrom = null, WeekFrom = null, LegsFrom = null }
                : window)];
    }

    /// <summary>Whether <paramref name="other"/>'s own days make <paramref name="window"/> just race.</summary>
    private static bool Nests(RaceWindow other, RaceWindow window) =>
        (other.Day < window.Day && window.Day <= other.EasyTo)
        || (window.Day < other.Day && other.TaperFrom <= window.Day && window.EasyTo < other.Day);

    private static RaceWindow Own(LifeEntry race, RaceSettings settings)
    {
        var type = TypeOf(race.Mode, settings);
        var day = race.From;
        var skipped = race.Answer == RaceResults.Skipped;
        return new RaceWindow(
            race.Id,
            day,
            race.Mode ?? RaceTypes.Other,
            false,
            skipped,
            day.AddDays(-type.Taper),
            day.AddDays(-(settings.WeekDays - 1)),
            day.AddDays(-type.Legs),
            skipped ? day : day.AddDays(type.Easy));
    }
}
