using GymBro.Api.Nutrition;

namespace GymBro.Api.Training;

/// <summary>
/// The verdicts a Cardio or Mobility review gives when there's no pace to compare: how much of the plan was done
/// (<see cref="PeriodReview"/>). A Cardio plan with paces to compare gets <see cref="ReviewVerdicts"/>.
/// </summary>
public static class PeriodVerdicts
{
    public const string Kept = "kept";
    public const string OnOff = "onoff";
    public const string Missed = "missed";
}

/// <summary>The tips a period's review can give, one at most (<see cref="ReviewSettings.PeriodTips"/> orders them).</summary>
public static class PeriodTips
{
    /// <summary>Fewer days than planned happened most weeks: a plan with that many days. Same as a block's.</summary>
    public const string FewerDays = ReviewTips.FewerDays;

    /// <summary>Under half done, and fewer days wouldn't fit: a shorter usual time.</summary>
    public const string Shorter = "shorter";

    /// <summary>A run got slower and felt Hard on half its days or more: easier keeps it what it's for.</summary>
    public const string HardSlowed = "hardSlowed";

    /// <summary>A Mobility area came up in few of the sessions.</summary>
    public const string RareArea = "rareArea";

    /// <summary>The runs got faster or further and the last weeks felt Easy or Steady: more time on the longest workout.</summary>
    public const string MoreTime = "moreTime";

    /// <summary>A Cardio plan logged without distance and time: log them, and the next review compares pace.</summary>
    public const string LogDistance = "logDistance";
}

/// <summary>Why a workout went up: faster, further at about the same pace, or easier at about the same pace.</summary>
public static class PeriodReasons
{
    public const string Faster = "faster";
    public const string Further = "further";
    public const string Easier = "easier";
}

/// <summary>
/// A workout of a Cardio or Mobility plan as the review reads it: its minutes come from its times. <see cref="Turn"/>
/// is the turn it took, which an extra has none of.
/// </summary>
public sealed record PeriodSession(Guid Id, DateOnly Date, string Status, Guid? PlanWorkoutId, int? Version, int? Effort, int? Minutes, TurnTaken? Turn = null);

/// <summary>
/// Six weeks of a plan without blocks, by the calendar from the week it started: its number, first and last day (the
/// plan's start and end cut them), its weeks, the workouts planned on those days, done and skipped, and whether
/// it's over (its last day is past, the plan ended, or a workout was logged on or after its last planned day).
/// <see cref="Plan"/> is the plan as the period ended, and <see cref="PlanMinutes"/> a week's planned minutes, on average.
/// </summary>
public sealed record PeriodFacts(int Period, DateOnly From, DateOnly To, int Weeks, int Planned, int Done, int Skipped, bool Over, PlanContent Plan, int PlanMinutes);

/// <summary>
/// A plan workout over the six weeks: done against planned, how it felt in the first and last weeks (1–10), and,
/// with distance and time logged, its distance a time and pace (seconds a km) then and now, the change in pace
/// (faster is more), its tone and why. <see cref="ExerciseId"/> is the exercise that went furthest, for its pace unit.
/// </summary>
public sealed record PeriodWorkout(
    Guid Id,
    string Name,
    int Done,
    int Planned,
    int Hard,
    decimal? EffortFrom,
    decimal? EffortTo,
    string? ExerciseId,
    decimal? FromMetres,
    decimal? FromPace,
    decimal? ToMetres,
    decimal? ToPace,
    decimal? Change,
    string Tone,
    string? Reason);

/// <summary>A week of the six: its minutes and workouts done.</summary>
public sealed record PeriodWeek(int Week, int Minutes, int Done);

/// <summary>A muscle a Mobility plan stretched, and in how many of the sessions done.</summary>
public sealed record PeriodArea(string Muscle, int Sessions);

/// <summary>
/// A Cardio or Mobility plan's review of six weeks (docs/training.md → Block review, F3). <see cref="Block"/> is the
/// period's number, as a block's is, so the same endpoints and events serve both. Minutes are a week's on average,
/// the plan's from its workouts' usual times.
/// </summary>
public sealed record PeriodReviewView(
    Guid PlanId,
    string? Name,
    string Kind,
    string Log,
    int Block,
    DateOnly From,
    DateOnly To,
    int Weeks,
    string Verdict,
    int Done,
    int Planned,
    int Skipped,
    int Minutes,
    int PlanMinutes,
    decimal? EffortFrom,
    decimal? EffortTo,
    int Judged,
    int Up,
    int Held,
    int Down,
    IReadOnlyList<PeriodWorkout> Workouts,
    IReadOnlyList<PeriodWeek> WeekMinutes,
    IReadOnlyList<PeriodArea> Areas,
    ReviewBody Body,
    ReviewNext? Next,
    ReviewTip? Tip,
    int? Answer);

/// <summary>What a period's review is worked out from; the loader (<see cref="BlockReviews"/>) reads it.</summary>
public sealed record PeriodInput(
    PeriodFacts Facts,
    string Kind,
    IReadOnlyList<PeriodSession> Sessions,
    IReadOnlyList<CardSet> Sets,
    Func<DateOnly, BodyWeight?> WeightOn,
    IReadOnlyList<DietPhase> Phases,
    IReadOnlyList<ReviewFoodDay> Food,
    decimal? AimRateKg,
    ReviewNext? Next,
    int? Answer,
    LifeCalendar? Life = null);

/// <summary>
/// "Did the plan work" for a Cardio or Mobility plan, which has no blocks: every <see cref="ReviewSettings.PeriodWeeks"/>
/// weeks by the calendar. A Cardio plan's runs are judged on pace, first weeks against last, as a block's lifts
/// are; without paces to compare (just the session, or Mobility) it's how much of the plan was done.
/// </summary>
public static class PeriodReview
{
    /// <summary>The Monday of the week the plan started: period 1 begins there.</summary>
    public static DateOnly Origin(DateOnly start, TrainingNumbers numbers) => numbers.WeekStart(start);

    /// <summary>The period a day falls in, from 1.</summary>
    public static int PeriodOf(DateOnly day, DateOnly start, TrainingNumbers numbers) =>
        Math.Max(0, day.DayNumber - Origin(start, numbers).DayNumber) / (7 * numbers.Review.PeriodWeeks) + 1;

    /// <summary>
    /// A period's facts: its days cut by the plan's start and end, the plan's days in them
    /// (<see cref="TrainingWeeks.PlannedDays"/>), and its workouts done or skipped then. Null before it begins. Each
    /// week has the plan it ended with (<see cref="PlanWeeks.ContentAt"/>), so a change of plan leaves the weeks before
    /// it alone. The workout that ends the period settles the last week too: the plan it was done from is the one
    /// reviewed, even when it's changed that same day.
    /// </summary>
    public static PeriodFacts? Facts(int period, PlanWeekPlan plan, IReadOnlyList<PeriodSession> sessions, DateOnly today, TrainingNumbers numbers, LifeCalendar? life = null)
    {
        var days = 7 * numbers.Review.PeriodWeeks;
        var monday = Origin(plan.StartDate, numbers).AddDays((period - 1) * days);
        var sunday = monday.AddDays(days - 1);
        var from = monday < plan.StartDate ? plan.StartDate : monday;
        var to = plan.EndedOn is { } end && end < sunday ? end : sunday;
        if (period < 1 || from > to || from > today)
        {
            return null;
        }

        var lastWeek = numbers.WeekStart(to);
        IReadOnlyList<DateOnly> DaysOf(DateOnly week, PlanContent content, LifeCalendar? waits) =>
            TrainingWeeks.PlannedDays(week, new PlanDays(content.Weekdays, from, plan.Id, plan.Kind, to.AddDays(1)), numbers, waits);
        // Done or skipped on or after the last planned day: Workout done can review it straight away (endsPeriod in
        // lib/blockReview.ts).
        bool Ends(PeriodSession row, PlanContent content) => DaysOf(lastWeek, content, null) is [.., var lastDay] && row.Date >= lastDay;

        var mine = sessions.Where(row => row.Date >= from && row.Date <= to).ToList();
        var taken = mine.Where(row => row.Status is WorkoutStatuses.Done or WorkoutStatuses.Skipped).ToList();
        // One in the plan's turns before an extra, which has whatever version was the latest.
        var settled = taken
            .Select(row => (Row: row, Version: plan.Versions?.FirstOrDefault(version => version.Number == row.Version && version.FromDate <= row.Date)))
            .Where(item => item.Version is { } version && Ends(item.Row, version.Content))
            .OrderByDescending(item => item.Row.Turn is not null)
            .ThenByDescending(item => item.Version!.Number)
            .FirstOrDefault().Version;
        var ended = settled?.Content ?? PlanWeeks.ContentAt(plan, to);

        var weeks = new List<(DateOnly Start, PlanContent Plan)>();
        for (var week = numbers.WeekStart(from); week <= lastWeek; week = week.AddDays(7))
        {
            weeks.Add((week, week == lastWeek ? ended : PlanWeeks.ContentAt(plan, week.AddDays(6))));
        }

        return new PeriodFacts(
            period, from, to, weeks.Count,
            weeks.Sum(week => DaysOf(week.Start, week.Plan, life).Count),
            mine.Count(row => row.Status == WorkoutStatuses.Done),
            mine.Count(row => row.Status == WorkoutStatuses.Skipped),
            today > sunday || plan.EndedOn is not null || taken.Any(row => Ends(row, ended)),
            ended,
            (int)Math.Round(weeks.Average(week => (decimal)MinutesOf(week.Plan)), MidpointRounding.AwayFromZero));
    }

    /// <summary>A week's minutes as the plan has them: each workout's usual time, one a day.</summary>
    private static int MinutesOf(PlanContent plan) =>
        plan.Workouts.Take(Math.Max(1, plan.Weekdays.Count)).Sum(workout => workout.SessionMinutes ?? workout.Minutes);

    /// <summary>Every period that has begun, first first.</summary>
    public static IReadOnlyList<PeriodFacts> All(PlanWeekPlan plan, IReadOnlyList<PeriodSession> sessions, DateOnly today, TrainingNumbers numbers, LifeCalendar? life = null)
    {
        var list = new List<PeriodFacts>();
        for (var period = 1; Facts(period, plan, sessions, today, numbers, life) is { } facts; period++)
        {
            list.Add(facts);
        }

        return list;
    }

    public static PeriodReviewView Review(PeriodInput input, Guid planId, string? name, TrainingNumbers numbers, ExerciseLibrary library)
    {
        var settings = numbers.Review;
        var facts = input.Facts;
        var inPeriod = input.Sessions.Where(row => row.Date >= facts.From && row.Date <= facts.To).ToList();
        var done = inPeriod.Where(row => row.Status == WorkoutStatuses.Done).ToList();
        var origin = numbers.WeekStart(facts.From);
        int WeekOf(DateOnly day) => (numbers.WeekStart(day).DayNumber - origin.DayNumber) / 7 + 1;

        // The first weeks against the last, half the weeks at most each.
        var window = Math.Min(settings.WindowWeeks, facts.Weeks / 2);
        bool First(DateOnly day) => window > 0 && WeekOf(day) <= window;
        bool Last(DateOnly day) => window > 0 && WeekOf(day) > facts.Weeks - window;

        var cardio = input.Kind == PlanKinds.Cardio;
        // A race's taper, the race and its easy days aren't the plan's pace (Race day).
        bool Quiet(DateOnly day) => input.Life?.Quiet(day, runs: true) == true;
        var planned = Planned(input).CountBy(id => id).ToDictionary();
        var workouts = facts.Plan.Workouts
            .Select(workout =>
            {
                var mine = done.Where(row => row.PlanWorkoutId == workout.Id).ToList();
                return Workout(workout, planned.GetValueOrDefault(workout.Id), mine, input.Sets, First, Last, cardio, settings, Quiet);
            })
            .ToList();
        var judged = workouts.Where(item => item.Tone != ReviewTones.Few).ToList();
        var ups = judged.Count(item => item.Tone == ReviewTones.Up);
        var held = judged.Count(item => item.Tone == ReviewTones.Held);
        var downs = judged.Count(item => item.Tone == ReviewTones.Down);
        var verdict = Verdict(facts, judged.Count, ups, downs, settings);

        // Minutes a week, against the plan's.
        var weeks = Enumerable.Range(1, facts.Weeks)
            .Select(week => new PeriodWeek(
                week,
                done.Where(row => WeekOf(row.Date) == week).Sum(row => row.Minutes ?? 0),
                done.Count(row => WeekOf(row.Date) == week)))
            .ToList();
        var minutes = (int)Math.Round((decimal)weeks.Sum(week => week.Minutes) / Math.Max(1, facts.Weeks), MidpointRounding.AwayFromZero);

        decimal? Effort(Func<DateOnly, bool> when)
        {
            var felt = done.Where(row => when(row.Date) && row.Effort is not null).Select(row => (decimal)row.Effort!.Value).ToList();
            return felt.Count > 0 ? Round1(felt.Average()) : null;
        }

        // Areas a Mobility plan stretched: each muscle a done exercise works as a main one, a session at most once.
        var ids = done.Select(row => row.Id).ToHashSet();
        var areas = input.Kind == PlanKinds.Mobility
            ? input.Sets
                .Where(row => ids.Contains(row.Set.WorkoutId) && row.Set.Done)
                .SelectMany(row => (library.Find(row.ExerciseId)?.PrimaryMuscles ?? []).Select(muscle => (Muscle: muscle, row.Set.WorkoutId)))
                .Distinct()
                .GroupBy(item => item.Muscle)
                .Select(group => new PeriodArea(group.Key, group.Count()))
                .OrderByDescending(area => area.Sessions)
                .ThenBy(area => area.Muscle, StringComparer.Ordinal)
                .ToList()
            : [];

        var phase = BlockReview.MostOf(input.Phases, facts.From, facts.To);
        var body = BlockReview.Body(input.WeightOn, input.Food, input.AimRateKg, facts.From, facts.To, phase, settings);
        var tip = Tip(input, facts, verdict, workouts, areas, done, Last, settings);
        return new PeriodReviewView(
            planId, name, input.Kind, facts.Plan.Log, facts.Period, facts.From, facts.To, facts.Weeks, verdict,
            facts.Done, facts.Planned, facts.Skipped, minutes, facts.PlanMinutes, Effort(First), Effort(Last),
            judged.Count, ups, held, downs, workouts, weeks, areas, body, input.Next, tip, input.Answer);
    }

    /// <summary>
    /// The workout of each day the period planned, as a week's planned days have theirs (<see cref="PlanWeeks"/>): the
    /// ones done and skipped first, then the ones to come after the last. One on a day the plans waited (a race) wasn't
    /// planned, so it only has a day when there's one to spare.
    /// </summary>
    private static IReadOnlyList<Guid> Planned(PeriodInput input)
    {
        var facts = input.Facts;
        var until = input.Sessions.Where(row => row.Turn is not null && row.Date <= facts.To).ToList();
        var taken = until
            .Where(row => row.Date >= facts.From)
            .OrderBy(row => input.Life?.Waits(row.Date, input.Kind) == true)
            .ThenBy(row => row.Turn!.Place)
            .Select(row => row.Turn!.WorkoutId)
            .Take(facts.Planned)
            .ToList();
        var coming = PlanTurns.Of(PlanTurns.OrderOf(facts.Plan), until.Select(row => row.Turn!)).Coming([.. facts.Plan.Workouts.Select(workout => workout.Id)]);
        return [.. taken, .. coming.Take(facts.Planned - taken.Count)];
    }

    /// <summary>
    /// With runs to judge: too little to tell under <see cref="ReviewSettings.MinDone"/> done, else as a block's
    /// (half or more up and at most <see cref="ReviewSettings.MaxDown"/> down worked, none up didn't move). Without:
    /// <see cref="ReviewSettings.KeptUp"/> done or more kept it up, <see cref="ReviewSettings.MinDone"/> on and off,
    /// else mostly missed.
    /// </summary>
    public static string Verdict(PeriodFacts facts, int judged, int ups, int downs, ReviewSettings settings)
    {
        var share = facts.Planned > 0 ? (decimal)facts.Done / facts.Planned : 0;
        if (judged > 0)
        {
            if (share < settings.MinDone)
            {
                return ReviewVerdicts.Little;
            }

            if (ups >= judged * settings.UpShare && downs <= settings.MaxDown)
            {
                return ReviewVerdicts.Worked;
            }

            return ups == 0 ? ReviewVerdicts.Flat : ReviewVerdicts.Mixed;
        }

        return share >= settings.KeptUp ? PeriodVerdicts.Kept : share >= settings.MinDone ? PeriodVerdicts.OnOff : PeriodVerdicts.Missed;
    }

    /// <summary>
    /// A workout over the period. On a Cardio plan, its working sets with a distance and a time give a pace (seconds a
    /// km) and a distance a time, in the first weeks and the last: faster by <see cref="ReviewSettings.Up"/> is up,
    /// slower by <see cref="ReviewSettings.Down"/> down (held when it also went further), <see cref="ReviewSettings.Further"/>
    /// further or felt <see cref="ReviewSettings.EasierBy"/> easier at about the same pace up, else held. Too few
    /// without both. Runs on a race's <paramref name="quiet"/> days (the taper to the easy days' end) give no pace.
    /// </summary>
    private static PeriodWorkout Workout(
        PlanWorkout workout,
        int planned,
        IReadOnlyList<PeriodSession> mine,
        IReadOnlyList<CardSet> sets,
        Func<DateOnly, bool> first,
        Func<DateOnly, bool> last,
        bool cardio,
        ReviewSettings settings,
        Func<DateOnly, bool> quiet)
    {
        decimal? Felt(Func<DateOnly, bool> when)
        {
            var felt = mine.Where(row => when(row.Date) && row.Effort is not null).Select(row => (decimal)row.Effort!.Value).ToList();
            return felt.Count > 0 ? Round1(felt.Average()) : null;
        }

        var effortFrom = Felt(first);
        var effortTo = Felt(last);
        var hard = mine.Count(row => row.Effort >= ReviewAnswers.TooMuch);
        var none = new PeriodWorkout(workout.Id, workout.Name, mine.Count, planned, hard, effortFrom, effortTo, null, null, null, null, null, null, ReviewTones.Few, null);
        if (!cardio)
        {
            return none;
        }

        var ids = mine.Where(row => !quiet(row.Date)).ToDictionary(row => row.Id, row => row.Date);
        var distance = sets
            .Where(row => ids.ContainsKey(row.Set.WorkoutId) && row.Set.Done && row.Set.Type != SetTypes.Warmup
                && row.Set.Metres is > 0 && row.Set.Seconds is > 0)
            .ToList();
        if (distance.Count == 0)
        {
            return none;
        }

        var exercise = distance.GroupBy(row => row.ExerciseId).OrderByDescending(group => group.Sum(row => row.Set.Metres!.Value)).First().Key;
        (decimal Metres, decimal Pace)? In(Func<DateOnly, bool> when)
        {
            var rows = distance.Where(row => when(ids[row.Set.WorkoutId])).ToList();
            var sessions = rows.Select(row => row.Set.WorkoutId).Distinct().Count();
            var metres = rows.Sum(row => row.Set.Metres!.Value);
            var seconds = rows.Sum(row => row.Set.Seconds!.Value);
            return sessions > 0 && metres > 0 ? (Math.Round(metres / sessions, 0, MidpointRounding.AwayFromZero), Math.Round(seconds * 1000m / metres, 1, MidpointRounding.AwayFromZero)) : null;
        }

        if (In(first) is not { } a || In(last) is not { } b || a.Pace <= 0)
        {
            return none with { ExerciseId = exercise };
        }

        var change = Math.Round((a.Pace - b.Pace) / a.Pace, 3, MidpointRounding.AwayFromZero);
        var further = b.Metres >= a.Metres * (1 + settings.Further);
        var easier = effortFrom is { } then && effortTo is { } now && then - now >= settings.EasierBy;
        var (tone, reason) = change >= settings.Up ? (ReviewTones.Up, PeriodReasons.Faster)
            : change <= -settings.Down ? (further ? (ReviewTones.Held, (string?)PeriodReasons.Further) : (ReviewTones.Down, null))
            : further ? (ReviewTones.Up, PeriodReasons.Further)
            : easier ? (ReviewTones.Up, PeriodReasons.Easier)
            : (ReviewTones.Held, null);
        return none with { ExerciseId = exercise, FromMetres = a.Metres, FromPace = a.Pace, ToMetres = b.Metres, ToPace = b.Pace, Change = change, Tone = tone, Reason = reason };
    }

    /// <summary>The first tip in <see cref="ReviewSettings.PeriodTips"/>'s order that applies, or none.</summary>
    private static ReviewTip? Tip(
        PeriodInput input,
        PeriodFacts facts,
        string verdict,
        IReadOnlyList<PeriodWorkout> workouts,
        IReadOnlyList<PeriodArea> areas,
        IReadOnlyList<PeriodSession> done,
        Func<DateOnly, bool> last,
        ReviewSettings settings)
    {
        var share = facts.Planned > 0 ? (decimal)facts.Done / facts.Planned : 0;
        var perWeek = facts.Plan.Weekdays.Count;
        var usual = facts.Plan.Workouts.Count > 0 ? (decimal)facts.Plan.Workouts.Average(workout => workout.SessionMinutes ?? workout.Minutes) : 0;
        var cardio = input.Kind == PlanKinds.Cardio;
        foreach (var kind in settings.PeriodTips)
        {
            switch (kind)
            {
                case PeriodTips.FewerDays when share < settings.KeptUp:
                {
                    var happened = (int)Math.Round((decimal)facts.Done / Math.Max(1, facts.Weeks), MidpointRounding.AwayFromZero);
                    if (happened >= 1 && happened < perWeek)
                    {
                        return new ReviewTip(kind, Value: happened, Count: perWeek);
                    }

                    break;
                }

                case PeriodTips.Shorter when share < settings.MinDone && usual > 10:
                {
                    var minutes = Math.Max(5, Math.Floor(usual * settings.ShorterShare / 5) * 5);
                    if (minutes < usual)
                    {
                        return new ReviewTip(kind, Value: minutes, Count: (int)Math.Round(usual, MidpointRounding.AwayFromZero));
                    }

                    break;
                }

                case PeriodTips.HardSlowed when cardio:
                {
                    var slowed = workouts.FirstOrDefault(item => item.Tone == ReviewTones.Down && item.Done > 0 && item.Hard * 2 >= item.Done);
                    if (slowed is not null)
                    {
                        return new ReviewTip(kind, Workout: slowed.Name, Count: slowed.Hard, Value: slowed.Done);
                    }

                    break;
                }

                case PeriodTips.RareArea when input.Kind == PlanKinds.Mobility && done.Count > 0 && areas.Count > 1:
                {
                    var rare = areas.Where(area => area.Sessions < done.Count * settings.RareShare).OrderBy(area => area.Sessions).ThenBy(area => area.Muscle, StringComparer.Ordinal).FirstOrDefault();
                    if (rare is not null)
                    {
                        return new ReviewTip(kind, Muscle: rare.Muscle, Workout: facts.Plan.Workouts.FirstOrDefault()?.Name, Count: rare.Sessions, Value: done.Count);
                    }

                    break;
                }

                case PeriodTips.MoreTime when cardio && verdict == ReviewVerdicts.Worked:
                {
                    var felt = done.Where(row => last(row.Date) && row.Effort is not null).ToList();
                    var longest = facts.Plan.Workouts.OrderByDescending(workout => workout.SessionMinutes ?? workout.Minutes).FirstOrDefault();
                    if (felt.Count > 0 && felt.All(row => row.Effort <= ReviewAnswers.AboutRight) && longest is not null)
                    {
                        var time = longest.SessionMinutes ?? longest.Minutes;
                        var more = Math.Max(5, Math.Round(time * settings.MoreShare / 5, MidpointRounding.AwayFromZero) * 5);
                        return new ReviewTip(kind, Workout: longest.Name, Value: more);
                    }

                    break;
                }

                case PeriodTips.LogDistance when cardio && workouts.All(item => item.ExerciseId is null) && verdict != PeriodVerdicts.Missed:
                    return new ReviewTip(kind);
            }
        }

        return null;
    }

    private static decimal Round1(decimal value) => Math.Round(value, 1, MidpointRounding.AwayFromZero);
}
