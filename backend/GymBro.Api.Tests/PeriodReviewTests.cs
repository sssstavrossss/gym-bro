using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>Cardio and Mobility plans reviewed every six weeks, and a Hybrid block's circuits and runs (step F3).</summary>
public sealed class PeriodReviewRulesTests
{
    private static readonly TrainingNumbers Numbers = TrainingNumbers.Current;
    private static readonly ReviewSettings Settings = Numbers.Review;
    private static readonly DateOnly Monday = new(2026, 11, 2);

    // Running: Tue Thu Sat, Easy run 40, Intervals 35, Long run 60.
    private static readonly int[] RunDays = [1, 3, 5];
    private static readonly PlanWorkout Easy = new(Guid.NewGuid(), "Easy run", 40, [], SessionMinutes: 40);
    private static readonly PlanWorkout Intervals = new(Guid.NewGuid(), "Intervals", 35, [], SessionMinutes: 35);
    private static readonly PlanWorkout Long = new(Guid.NewGuid(), "Long run", 60, [], SessionMinutes: 60);
    private static readonly PlanWorkout[] Runs = [Easy, Intervals, Long];

    /// <summary>
    /// Six weeks of Running from <see cref="Monday"/>: each planned day a workout done (or as <paramref name="status"/>
    /// says, by week and slot), with its effort and minutes.
    /// </summary>
    private static List<PeriodSession> Weeks(Func<int, int, string>? status = null, Func<int, int, int?>? effort = null, int weeks = 6)
    {
        var sessions = new List<PeriodSession>();
        for (var week = 1; week <= weeks; week++)
        {
            for (var slot = 0; slot < RunDays.Length; slot++)
            {
                var state = status?.Invoke(week, slot) ?? WorkoutStatuses.Done;
                if (state == "")
                {
                    continue;
                }

                var day = Monday.AddDays((week - 1) * 7 + RunDays[slot]);
                sessions.Add(new PeriodSession(Guid.NewGuid(), day, state, Runs[slot].Id, 1, effort?.Invoke(week, slot) ?? 5, Runs[slot].Minutes));
            }
        }

        return sessions;
    }

    /// <summary>A run set for each done session: its distance and time from <paramref name="run"/> by week and slot.</summary>
    private static List<CardSet> RunSets(IEnumerable<PeriodSession> sessions, Func<int, int, (decimal Metres, int Seconds)> run)
    {
        var sets = new List<CardSet>();
        foreach (var session in sessions.Where(row => row.Status == WorkoutStatuses.Done))
        {
            var week = (session.Date.DayNumber - Monday.DayNumber) / 7 + 1;
            var slot = Array.FindIndex(Runs, item => item.Id == session.PlanWorkoutId);
            var (metres, seconds) = run(week, slot);
            sets.Add(new CardSet("run", new RecordSet(session.Id, session.Date, SetTypes.Working, true, null, null, null, seconds, metres)));
        }

        return sets;
    }

    private static PlanContent Content(int[] days, IReadOnlyList<PlanWorkout> workouts, string log = PlanLogs.Sets, Guid[]? order = null) =>
        new(PlanContent.CurrentFormat, null, log, PlanGoals.Muscle, days, 60, Experience.Some, [], [], false, Splits.Custom, false, false, 6, false, workouts, TurnOrder: order);

    /// <summary>Running from <paramref name="start"/>, as it is now and as each version had it.</summary>
    private static PlanWeekPlan Running(DateOnly start, DateOnly? ended = null, params PlanWeekVersion[] versions) =>
        new(Guid.NewGuid(), PlanKinds.Cardio, false, start, ended, versions.LastOrDefault()?.Content ?? Content(RunDays, Runs), Versions: versions);

    private static PeriodReviewView Review(List<PeriodSession> sessions, List<CardSet> sets, string kind = PlanKinds.Cardio, string log = PlanLogs.Sets, IReadOnlyList<PlanWorkout>? workouts = null, int[]? days = null)
    {
        var plan = Running(Monday) with { Kind = kind, Current = Content(days ?? RunDays, workouts ?? Runs, log) };
        var facts = PeriodReview.Facts(1, plan, sessions, Monday.AddDays(60), Numbers)!;
        var input = new PeriodInput(facts, kind, sessions, sets, _ => null, [], [], null, new ReviewNext(2, Monday.AddDays(42)), null);
        return PeriodReview.Review(input, Guid.NewGuid(), "Running", Numbers, ExerciseCatalog.Current);
    }

    [Fact]
    public void Six_weeks_by_the_calendar_from_the_week_the_plan_started()
    {
        // Started on a Thursday: period 1 runs from that day to Sunday of week 6; Tuesday of week 1 isn't planned.
        var thursday = Monday.AddDays(3);
        var first = PeriodReview.Facts(1, Running(thursday), [], Monday.AddDays(60), Numbers)!;
        Assert.Equal((thursday, Monday.AddDays(41), 6, 17), (first.From, first.To, first.Weeks, first.Planned));
        Assert.True(first.Over);

        // Period 2 starts the Monday after; on its last Sunday it isn't over yet.
        var second = PeriodReview.Facts(2, Running(thursday), [], Monday.AddDays(83), Numbers)!;
        Assert.Equal((Monday.AddDays(42), Monday.AddDays(83)), (second.From, second.To));
        Assert.False(second.Over);
        Assert.Null(PeriodReview.Facts(3, Running(thursday), [], Monday.AddDays(83), Numbers));
        Assert.Equal(2, PeriodReview.All(Running(thursday), [], Monday.AddDays(83), Numbers).Count);
        Assert.Equal(2, PeriodReview.PeriodOf(Monday.AddDays(42), thursday, Numbers));

        // Saturday of week 6 is the last planned day: a run then (or skipped) makes it over before Sunday is out.
        var saturday = Monday.AddDays(40);
        var beforeIt = Weeks().Where(row => row.Date < saturday).ToList();
        Assert.False(PeriodReview.Facts(1, Running(Monday), beforeIt, saturday, Numbers)!.Over);
        Assert.True(PeriodReview.Facts(1, Running(Monday), Weeks(), saturday, Numbers)!.Over);
        Assert.True(PeriodReview.Facts(1, Running(Monday), Weeks(status: (week, slot) => week == 6 && slot == 2 ? WorkoutStatuses.Skipped : WorkoutStatuses.Done), saturday, Numbers)!.Over);

        // A plan ended in week 3: the period stops there, over.
        var ended = PeriodReview.Facts(1, Running(Monday, Monday.AddDays(18)), Weeks(weeks: 3), Monday.AddDays(60), Numbers)!;
        Assert.Equal((Monday.AddDays(18), 3, 8, 8), (ended.To, ended.Weeks, ended.Planned, ended.Done));
        Assert.True(ended.Over);
    }

    [Fact]
    public void Each_week_has_the_plan_it_ended_with()
    {
        // Easy run and Long run, 100 minutes, then Intervals too from the Wednesday of week 4: 135.
        var two = Content([1, 5], [Easy, Long]);
        var three = Content(RunDays, Runs);
        var changed = Monday.AddDays(23);
        var facts = PeriodReview.Facts(1, Running(Monday, null, new(1, Monday, two), new(2, changed, three)), [], Monday.AddDays(60), Numbers)!;
        Assert.Equal((3 * 2 + 3 * 3, 118, three), (facts.Planned, facts.PlanMinutes, facts.Plan));

        // Changed once they were over, they stay as they were.
        var after = PeriodReview.Facts(1, Running(Monday, null, new(1, Monday, two), new(2, Monday.AddDays(42), three)), [], Monday.AddDays(60), Numbers)!;
        Assert.Equal((12, 100, two), (after.Planned, after.PlanMinutes, after.Plan));
    }

    [Fact]
    public void The_plan_its_last_workout_was_done_from_is_the_one_reviewed()
    {
        var sunday = Monday.AddDays(41);
        var two = Content([1, 5], [Easy, Long]);
        PeriodSession Run(int day, PlanWorkout workout, int version, int place) => Took(Monday.AddDays(day), place, workout) with { Version = version };
        PeriodFacts Facts(PlanContent now, int changed, params PeriodSession[] sessions) =>
            PeriodReview.Facts(1, Running(Monday, null, new(1, Monday, two), new(2, Monday.AddDays(changed), now)), sessions, sunday, Numbers)!;

        // Saturday's Long run ended them. The plan changed after it that day, or on the Sunday, is the next weeks'.
        var one = Content([1], [Easy]);
        Assert.Equal((12, true, two), Read(Facts(one, 40, Run(40, Long, 1, 11))));
        Assert.Equal((12, true, two), Read(Facts(one, 41, Run(40, Long, 1, 11))));
        // So it is with an extra after that, which has the plan's latest version.
        var extra = new PeriodSession(Guid.NewGuid(), sunday, WorkoutStatuses.Done, null, 2, 5, 30);
        Assert.Equal((12, true, two), Read(Facts(one, 40, Run(40, Long, 1, 11), extra)));

        // A Sunday added then, and done, is one of its days.
        var more = Content([1, 5, 6], [Easy, Long, Intervals]);
        Assert.Equal((12, true, two), Read(Facts(more, 40, Run(40, Long, 1, 11))));
        Assert.Equal((13, true, more), Read(Facts(more, 40, Run(40, Long, 1, 11), Run(41, Intervals, 2, 12))));

        // Changed before their last workout: the last week is the new plan's.
        Assert.Equal((11, true, one), Read(Facts(one, 39, Run(36, Easy, 1, 10))));

        // Saturday's logged late, once the plan had changed: it has the new version, which wasn't there that week.
        Assert.Equal((12, true, two), Read(PeriodReview.Facts(
            1, Running(Monday, null, new(1, Monday, two), new(2, Monday.AddDays(43), one)), [Run(40, Long, 2, 11)], Monday.AddDays(44), Numbers)!));

        static (int, bool, PlanContent) Read(PeriodFacts facts) => (facts.Planned, facts.Over, facts.Plan);
    }

    [Theory]
    [InlineData(18, 0, 0, 0, PeriodVerdicts.Kept)]
    [InlineData(15, 0, 0, 0, PeriodVerdicts.Kept)]
    [InlineData(14, 0, 0, 0, PeriodVerdicts.OnOff)]
    [InlineData(9, 0, 0, 0, PeriodVerdicts.OnOff)]
    [InlineData(8, 0, 0, 0, PeriodVerdicts.Missed)]
    // With runs to judge, a block's rules: under half done is too little to tell.
    [InlineData(18, 3, 3, 0, ReviewVerdicts.Worked)]
    [InlineData(18, 3, 1, 1, ReviewVerdicts.Mixed)]
    [InlineData(18, 3, 0, 1, ReviewVerdicts.Flat)]
    [InlineData(8, 3, 3, 0, ReviewVerdicts.Little)]
    public void The_verdict_is_pace_when_there_is_one_else_how_much_was_done(int done, int judged, int ups, int downs, string verdict) =>
        Assert.Equal(verdict, PeriodReview.Verdict(new PeriodFacts(1, Monday, Monday.AddDays(41), 6, 18, done, 0, true, Content(RunDays, Runs), 135), judged, ups, downs, Settings));

    [Fact]
    public void Runs_go_up_faster_further_or_easier_at_the_same_pace()
    {
        // Easy run: 5 km, 6:12 /km in weeks 1–2, 5:58 in weeks 5–6. Intervals: same pace, Steady → Easy. Long run: 8 → 11 km.
        var sessions = Weeks(effort: (week, slot) => slot == 1 && week >= 5 ? 1 : 5);
        var sets = RunSets(sessions, (week, slot) => slot switch
        {
            0 => (5000, week <= 2 ? 1860 : week >= 5 ? 1790 : 1830),
            1 => (6000, 1770),
            _ => (week <= 2 ? 8000 : week >= 5 ? 11000 : 9500, week <= 2 ? 2800 : week >= 5 ? 3850 : 3325),
        });
        var review = Review(sessions, sets);

        Assert.Equal(ReviewVerdicts.Worked, review.Verdict);
        Assert.Equal((3, 3, 0, 0), (review.Judged, review.Up, review.Held, review.Down));
        var easy = review.Workouts.Single(item => item.Name == "Easy run");
        Assert.Equal((ReviewTones.Up, PeriodReasons.Faster), (easy.Tone, easy.Reason));
        Assert.Equal((372m, 358m), (easy.FromPace, easy.ToPace));
        Assert.Equal("run", easy.ExerciseId);
        Assert.Equal(PeriodReasons.Easier, review.Workouts.Single(item => item.Name == "Intervals").Reason);
        var longRun = review.Workouts.Single(item => item.Name == "Long run");
        Assert.Equal((PeriodReasons.Further, 8000m, 11000m), (longRun.Reason, longRun.FromMetres, longRun.ToMetres));
        Assert.Equal((18, 18, 6, 6), (review.Done, review.Planned, longRun.Done, longRun.Planned));
        Assert.Equal(135, review.PlanMinutes);
        Assert.Equal(135, review.Minutes);
        Assert.Equal(6, review.WeekMinutes.Count);

        // Every run felt Steady or easier at the end, and it worked: more time on the longest, 10% to the nearest 5.
        Assert.Equal(new ReviewTip(PeriodTips.MoreTime, Value: 5, Workout: "Long run"), review.Tip);
    }

    [Fact]
    public void A_run_that_slowed_and_felt_hard_is_the_tip()
    {
        // Long run slows 4% and feels Hard on most days; the others hold.
        var sessions = Weeks(effort: (week, slot) => slot == 2 && week >= 2 ? 10 : 5);
        var sets = RunSets(sessions, (week, slot) => slot == 2 ? (10000, week >= 5 ? 3640 : 3500) : (5000, 1800));
        var review = Review(sessions, sets);

        Assert.Equal(ReviewVerdicts.Flat, review.Verdict);
        var longRun = review.Workouts.Single(item => item.Name == "Long run");
        Assert.Equal(ReviewTones.Down, longRun.Tone);
        Assert.Equal(5, longRun.Hard);
        Assert.Equal(new ReviewTip(PeriodTips.HardSlowed, Value: 6, Count: 5, Workout: "Long run"), review.Tip);
    }

    [Fact]
    public void Just_the_session_is_judged_on_how_much_was_done()
    {
        // No sets: every workout done but two, Steady to Easy. Kept it up, and logging distance is the tip.
        var kept = Review(Weeks(status: (week, slot) => week == 3 && slot > 0 ? "" : WorkoutStatuses.Done, effort: (week, _) => week >= 5 ? 1 : 5), [], log: PlanLogs.Session);
        Assert.Equal(PeriodVerdicts.Kept, kept.Verdict);
        Assert.Equal((16, 18, 0), (kept.Done, kept.Planned, kept.Judged));
        Assert.Equal((5m, 1m), (kept.EffortFrom, kept.EffortTo));
        Assert.Equal(new ReviewTip(PeriodTips.LogDistance), kept.Tip);

        // Two days most weeks of three: on and off, and a 2-day plan is the tip.
        var onOff = Review(Weeks(status: (_, slot) => slot == 1 ? "" : WorkoutStatuses.Done), [], log: PlanLogs.Session);
        Assert.Equal(PeriodVerdicts.OnOff, onOff.Verdict);
        Assert.Equal(new ReviewTip(PeriodTips.FewerDays, Value: 2, Count: 3), onOff.Tip);
    }

    // Morning mobility: Mon–Fri, 15 minutes.
    private static readonly int[] Weekdays = [0, 1, 2, 3, 4];
    private static readonly PlanWorkout Flow = new(Guid.NewGuid(), "Morning flow", 15, [], SessionMinutes: 15);

    [Fact]
    public void Mobility_counts_the_areas_stretched_and_a_rare_one_is_the_tip()
    {
        // Every weekday for six weeks: hamstrings each time, calves one day in five.
        var sessions = Enumerable.Range(0, 30)
            .Select(index => new PeriodSession(Guid.NewGuid(), Monday.AddDays(index / 5 * 7 + index % 5), WorkoutStatuses.Done, Flow.Id, 1, 1, 15))
            .ToList();
        var sets = sessions.SelectMany((session, index) => new[] { "hamstring-stretch", index % 5 == 0 ? "calf-stretch-hands-against-wall" : "hamstring-stretch" }
            .Select(id => new CardSet(id, new RecordSet(session.Id, session.Date, SetTypes.Working, true, null, null, null, 45, null))))
            .ToList();
        var review = Review(sessions, sets, PlanKinds.Mobility, workouts: [Flow, Flow, Flow, Flow, Flow], days: Weekdays);

        Assert.Equal(PeriodVerdicts.Kept, review.Verdict);
        Assert.All(review.Workouts, item => Assert.Equal(ReviewTones.Few, item.Tone));
        var library = ExerciseCatalog.Current;
        var hamstrings = library.Find("hamstring-stretch")!.PrimaryMuscles[0];
        var calves = library.Find("calf-stretch-hands-against-wall")!.PrimaryMuscles[0];
        Assert.Equal(new PeriodArea(hamstrings, 30), review.Areas[0]);
        Assert.Equal(new PeriodArea(calves, 6), review.Areas.Single(area => area.Muscle == calves));
        Assert.Equal(new ReviewTip(PeriodTips.RareArea, Muscle: calves, Value: 30, Count: 6, Workout: "Morning flow"), review.Tip);
    }

    [Fact]
    public void Mostly_missed_with_one_a_week_suggests_a_shorter_time()
    {
        // One morning a week of five: fewer days would be 1, which is a plan too; under half, shorter isn't reached.
        var once = Enumerable.Range(0, 6)
            .Select(week => new PeriodSession(Guid.NewGuid(), Monday.AddDays(week * 7), WorkoutStatuses.Done, Flow.Id, 1, 5, 15))
            .ToList();
        var review = Review(once, [], PlanKinds.Mobility, PlanLogs.Session, [Flow, Flow, Flow, Flow, Flow], Weekdays);
        Assert.Equal(PeriodVerdicts.Missed, review.Verdict);
        Assert.Equal(new ReviewTip(PeriodTips.FewerDays, Value: 1, Count: 5), review.Tip);

        // Under one a week: fewer days can't fit, so a shorter usual time does (two thirds of 15, to the nearest 5).
        var review2 = Review(once.Take(2).ToList(), [], PlanKinds.Mobility, PlanLogs.Session, [Flow, Flow, Flow, Flow, Flow], Weekdays);
        Assert.Equal(new ReviewTip(PeriodTips.Shorter, Value: 10, Count: 15), review2.Tip);
    }

    // Two a week, Thursday and Sunday, from Saturday 7 November: Long run on the first Sunday, then Run, in turn.
    private static readonly int[] ThuSun = [3, 6];
    private static readonly DateOnly Saturday = Monday.AddDays(5);
    private static readonly PlanWorkout[] LongThenEasy = [Long, Easy];

    /// <summary>The plan's days from its start: 11 in its first six weeks, 12 in the next.</summary>
    private static List<DateOnly> TurnDays(int weeks = 6) =>
        [.. Enumerable.Range(0, weeks * 7 - 5).Select(Saturday.AddDays).Where(day => day.DayOfWeek is DayOfWeek.Thursday or DayOfWeek.Sunday)];

    /// <summary>Workouts done in turn on <paramref name="days"/>, or as <paramref name="status"/> says by place.</summary>
    private static List<PeriodSession> InTurn(IEnumerable<DateOnly> days, PlanWorkout[]? plan = null, Func<int, string>? status = null)
    {
        var turns = plan ?? LongThenEasy;
        return [.. days.Select((day, place) => Took(day, place, turns[place % turns.Length], status?.Invoke(place)))];
    }

    private static PeriodSession Took(DateOnly day, int place, PlanWorkout workout, string? status = null, Guid? turn = null) =>
        new(Guid.NewGuid(), day, status ?? WorkoutStatuses.Done, workout.Id, 1, 5, workout.Minutes, new TurnTaken(place, workout.Id, turn));

    /// <summary>Each workout of the plan, done and planned, in a period of its weeks.</summary>
    private static (string Name, int Done, int Planned)[] Counts(List<PeriodSession> sessions, int period = 1, LifeCalendar? life = null, PlanWorkout[]? plan = null, Guid[]? order = null, Guid? planId = null)
    {
        var workouts = plan ?? LongThenEasy;
        var thuSun = Running(Saturday) with { Id = planId ?? Guid.NewGuid(), Current = Content(ThuSun, workouts, PlanLogs.Session, order) };
        var facts = PeriodReview.Facts(period, thuSun, sessions, Monday.AddDays(100), Numbers, life)!;
        var input = new PeriodInput(facts, PlanKinds.Cardio, sessions, [], _ => null, [], [], null, null, null, life);
        var review = PeriodReview.Review(input, Guid.NewGuid(), null, Numbers, ExerciseCatalog.Current);
        return [.. review.Workouts.Select(item => (item.Name, item.Done, item.Planned))];
    }

    [Fact]
    public void Each_workout_is_planned_on_the_days_its_turn_came()
    {
        // All 11 days done: Long run on the six Sundays, Easy run on the five Thursdays.
        Assert.Equal([("Long run", 6, 6), ("Easy run", 5, 5)], Counts(InTurn(TurnDays())));

        // A day missed moves the turns on: the last one didn't get its day. Two missed: one of each.
        var days = TurnDays();
        Assert.Equal([("Long run", 5, 6), ("Easy run", 5, 5)], Counts(InTurn(days.Where((_, at) => at != 3))));
        Assert.Equal([("Long run", 5, 6), ("Easy run", 4, 5)], Counts(InTurn(days.Where((_, at) => at is not (3 or 6)))));

        // Skipped takes its turn and its day.
        Assert.Equal([("Long run", 5, 6), ("Easy run", 5, 5)], Counts(InTurn(days, status: place => place == 2 ? WorkoutStatuses.Skipped : WorkoutStatuses.Done)));

        // Nothing done yet: the days take the turns from the first.
        Assert.Equal([("Long run", 0, 6), ("Easy run", 0, 5)], Counts([]));

        // An extra on a rest day has no turn, so it plans nothing.
        var extra = new PeriodSession(Guid.NewGuid(), Saturday, WorkoutStatuses.Done, null, null, 5, 30);
        Assert.Equal([("Long run", 6, 6), ("Easy run", 5, 5)], Counts([extra, .. InTurn(days)]));
    }

    [Fact]
    public void A_later_period_goes_on_from_the_turn_reached()
    {
        // 11 turns in the first six weeks end on Long run, so the next 12 days start with Easy run on Thursday.
        Assert.Equal([("Long run", 6, 6), ("Easy run", 6, 6)], Counts(InTurn(TurnDays(12)), period: 2));

        // One missed in the first six weeks: the next ones start on Long run. Its last two days missed leave one of each.
        var days = TurnDays(12);
        Assert.Equal([("Long run", 5, 6), ("Easy run", 5, 6)], Counts(InTurn(days.Where((_, at) => at is not (3 or 21 or 22))), period: 2));
        // What came after it changes nothing.
        Assert.Equal([("Long run", 5, 6), ("Easy run", 5, 5)], Counts(InTurn(days.Where((_, at) => at != 3))));
    }

    [Fact]
    public void A_swapped_workout_is_planned_where_it_was_done()
    {
        // Easy run done in Long run's first turn, and Long run in Easy run's: each still has its days.
        var days = TurnDays();
        var swapped = InTurn(days);
        swapped[0] = Took(days[0], 0, Easy, turn: Long.Id);
        swapped[1] = Took(days[1], 1, Long, turn: Easy.Id);
        Assert.Equal([("Long run", 6, 6), ("Easy run", 5, 5)], Counts(swapped));

        // Long run in Easy run's last turn, and the day after missed: Easy run was to come then.
        var last = InTurn(days.Take(9));
        last.Add(Took(days[9], 9, Long, turn: Easy.Id));
        Assert.Equal([("Long run", 6, 6), ("Easy run", 4, 5)], Counts(last));
    }

    [Fact]
    public void Days_life_took_out_are_no_workouts_day()
    {
        LifeEntry Entry(string kind, DateOnly from, DateOnly to, string mode, Dictionary<Guid, int>? planDays = null) =>
            new(Guid.NewGuid(), kind, from, to, mode, [], null, [], planDays ?? [], null, null);

        // A race on the third Sunday, logged as that day's Long run: done, on a day that wasn't planned.
        var days = TurnDays();
        var race = new LifeCalendar([Entry(LifeKinds.Race, days[4], days[4], RaceTypes.TenK)]);
        Assert.Equal([("Long run", 6, 5), ("Easy run", 5, 5)], Counts(InTurn(days), life: race));
        // Not logged, its turn went to the next day.
        Assert.Equal([("Long run", 5, 5), ("Easy run", 5, 5)], Counts(InTurn(days.Where((_, at) => at != 4)), life: race));

        // Away from the second Thursday to that Sunday.
        var away = new LifeCalendar([Entry(LifeKinds.Away, days[3], days[4], LifeModes.None)]);
        Assert.Equal([("Long run", 5, 5), ("Easy run", 4, 4)], Counts(InTurn(days.Where((_, at) => at is not (3 or 4))), life: away));
        // An Easy run then all the same is one more than planned, unless a day at home was missed: it makes up for that.
        Assert.Equal([("Long run", 5, 5), ("Easy run", 5, 4)], Counts(InTurn(days.Where((_, at) => at != 4)), life: away));
        Assert.Equal([("Long run", 5, 5), ("Easy run", 4, 4)], Counts(InTurn(days.Where((_, at) => at is not (4 or 10))), life: away));

        // Busy the third week, keeping one day of two.
        var planId = Guid.NewGuid();
        var busy = new LifeCalendar([Entry(LifeKinds.Busy, Monday.AddDays(14), Monday.AddDays(20), LifeModes.Fewer, new() { [planId] = 1 })]);
        Assert.Equal([("Long run", 5, 5), ("Easy run", 5, 5)], Counts(InTurn(days.Where((_, at) => at != 4)), life: busy, planId: planId));
    }

    [Fact]
    public void A_workout_changed_since_keeps_the_days_it_took()
    {
        // Easy run gave way to Intervals after four turns: its two days stay its own, the rest are Intervals'.
        var days = TurnDays();
        PlanWorkout[] now = [Long, Intervals];
        var sessions = InTurn(days.Take(4));
        sessions.AddRange(days.Skip(4).Select((day, at) => Took(day, at + 4, now[at % 2])));
        Assert.Equal([("Long run", 6, 6), ("Intervals", 3, 3)], Counts(sessions, plan: now, order: [Long.Id, Easy.Id, Intervals.Id]));
    }

    // A Hybrid block: Strength (squat), Stations (a circuit for time) and Runs (1 km repeats), in turn over 4 days.
    private static readonly PlanWorkout Strength = new(Guid.NewGuid(), "Strength A", 50, [new PlanExercise("barbell-squat", 3, 6, 10, null, 120)]);
    private static readonly PlanWorkout Stations = new(Guid.NewGuid(), "Stations A", 40,
        [new PlanExercise("run", 3, null, null, null, 0, Metres: 1000, Format: BlockFormats.ForTime), new PlanExercise("skierg", 3, null, null, null, 0, Metres: 500, Superset: true)]);
    private static readonly PlanWorkout Repeats = new(Guid.NewGuid(), "Runs A", 35, [new PlanExercise("run", 5, null, null, null, 90, Metres: 1000)]);

    [Fact]
    public void A_hybrid_block_judges_its_circuits_and_runs_with_its_lifts()
    {
        PlanWorkout[] order = [Strength, Stations, Repeats, Strength];
        var shape = new BlockShape(4, 6, true, false);
        var sessions = new List<ReviewSession>();
        var sets = new List<CardSet>();
        var circuits = new Dictionary<Guid, CircuitScore>();
        for (var place = 0; place < 24; place++)
        {
            var week = place / 4 + 1;
            var day = Monday.AddDays((week - 1) * 7 + place % 4);
            var workout = order[place % 4];
            // Week 3's Runs A is skipped.
            var skipped = workout == Repeats && week == 3;
            var session = new ReviewSession(Guid.NewGuid(), day, skipped ? WorkoutStatuses.Skipped : WorkoutStatuses.Done, place, 1, week, 1, workout.Id);
            sessions.Add(session);
            if (skipped)
            {
                continue;
            }

            if (workout == Strength)
            {
                for (var set = 0; set < 3; set++)
                {
                    sets.Add(new CardSet("barbell-squat", new RecordSet(session.Id, day, SetTypes.Working, true, 100 + week * 2.5m, 8, 2, null, null)));
                }
            }
            else if (workout == Stations)
            {
                // Three rounds in weeks 1–2, then four: compared a round at a time, faster each week.
                var rounds = week <= 2 ? 3 : 4;
                circuits[session.Id] = new CircuitScore(rounds * (500 - week * 10), rounds);
            }
            else
            {
                // 1 km repeats slowing 4% in the last working weeks.
                for (var set = 0; set < 5; set++)
                {
                    sets.Add(new CardSet("run", new RecordSet(session.Id, day, SetTypes.Working, true, null, null, null, week >= 4 ? 312 : 300, 1000)));
                }
            }
        }

        var facts = BlockReview.Facts(1, sessions, shape, [], false, Monday.AddDays(60), Numbers)!;
        var input = new ReviewInput(
            1, facts, shape, Experience.Some, sessions, sets,
            new Dictionary<Guid, PlanWorkout> { [Strength.Id] = Strength, [Stations.Id] = Stations, [Repeats.Id] = Repeats },
            _ => null, [], [], null, new ReviewNext(2, null), null, PlanKinds.Hybrid, circuits);
        var review = BlockReview.Review(input, Guid.NewGuid(), null, Splits.Hyrox, Numbers, ExerciseCatalog.Current, _ => ExerciseMeasure.WeightReps);

        Assert.Equal(PlanKinds.Hybrid, review.Kind);
        Assert.Equal(["Stations A", "Runs A"], review.Conditioning.Select(item => item.Name));
        var circuit = review.Conditioning[0];
        Assert.Equal((ConditioningKinds.Circuit, 3, 4, 485m, 455m, ReviewTones.Up), (circuit.Kind, circuit.FromRounds, circuit.ToRounds, circuit.From, circuit.To, circuit.Tone));
        var runs = review.Conditioning[1];
        Assert.Equal((ConditioningKinds.Runs, "run", 300m, 312m, ReviewTones.Down), (runs.Kind, runs.ExerciseId, runs.From, runs.To, runs.Tone));
        // The run sets aren't lifts; the squat is the one main lift. Squat up, circuit up, runs down: it worked.
        Assert.Equal(["barbell-squat"], review.Lifts.Select(lift => lift.ExerciseId));
        Assert.Equal((3, 2, 0, 1), (review.Judged, review.Up, review.Held, review.Down));
        Assert.Equal(ReviewVerdicts.Worked, review.Verdict);
        // The runs slowed with one of their days skipped.
        Assert.Equal(new ReviewTip(ReviewTips.DropMissed, Count: 1, Workout: "Runs A"), review.Tip);
    }
}

[Collection(ApiCollection.Name)]
public sealed class PeriodReviewEndpointTests(ApiFactory factory)
{
    private static readonly DateOnly Monday = new(2026, 11, 2);

    private static JsonElement CardioPlan(JsonElement plans) =>
        plans.GetProperty("plans").EnumerateArray().First(plan => plan.GetProperty("kind").GetString() == "cardio");

    [Fact]
    public async Task A_cardio_plan_has_a_review_every_six_weeks()
    {
        factory.Clock.UtcNow = new DateTimeOffset(Monday.ToDateTime(new TimeOnly(8, 0)), TimeSpan.Zero);
        var client = factory.AsUser(TestData.NewUser("period-review"));
        var response = await client.PutAsJsonAsync("/api/plan", new
        {
            kind = "cardio",
            name = "Running",
            weekdays = new[] { 1, 3, 5 },
            log = "sets",
            workouts = new[] { new { name = "Easy run", minutes = 40 }, new { name = "Intervals", minutes = 35 }, new { name = "Long run", minutes = 60 } },
            add = true,
            timeZone = "UTC",
        });
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        var made = await response.Content.ReadFromJsonAsync<JsonElement>();
        var id = made.GetProperty("id").GetGuid();
        var workouts = made.GetProperty("workouts").EnumerateArray().ToList();

        // Six weeks of runs, each a bit faster, logged as they happen.
        var position = 0;
        for (var week = 0; week < 6; week++)
        {
            foreach (var (day, slot) in new[] { (1, 0), (3, 1), (5, 2) })
            {
                var date = Monday.AddDays(week * 7 + day);
                if (week == 5 && slot == 2)
                {
                    // Saturday of week 6, before its run: not over yet.
                    factory.Clock.UtcNow = new DateTimeOffset(date.ToDateTime(new TimeOnly(8, 0)), TimeSpan.Zero);
                    Assert.Equal(HttpStatusCode.Conflict, (await client.GetAsync($"/api/plans/{id}/blocks/1/review")).StatusCode);
                    Assert.Equal(JsonValueKind.Null, CardioPlan(await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("review").ValueKind);
                }

                factory.Clock.UtcNow = new DateTimeOffset(date.ToDateTime(new TimeOnly(19, 0)), TimeSpan.Zero);
                var started = new DateTimeOffset(date.ToDateTime(new TimeOnly(18, 0)), TimeSpan.Zero);
                var saved = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new
                {
                    date,
                    timeZone = "UTC",
                    status = "done",
                    startedAt = started,
                    endedAt = started.AddMinutes(40),
                    effort = 5,
                    planWorkoutId = workouts[slot].GetProperty("id").GetGuid(),
                    sequencePosition = position++,
                    sets = new[] { new { exerciseId = "run", block = 0, type = "working", metres = 5000m, seconds = 1800 - week * 15, doneAt = started.AddMinutes(30) } },
                });
                Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
            }
        }

        // Its last planned day's run is in: it's over, so Workout done and Up next can offer it now, and still on Monday.
        Assert.Equal(1, CardioPlan(await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("review").GetProperty("block").GetInt32());
        factory.Clock.UtcNow = new DateTimeOffset(Monday.AddDays(42).ToDateTime(new TimeOnly(8, 0)), TimeSpan.Zero);
        var due = CardioPlan(await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("review");
        Assert.Equal((1, 6), (due.GetProperty("block").GetInt32(), due.GetProperty("weeks").GetInt32()));
        Assert.Equal(ReviewVerdicts.Worked, due.GetProperty("verdict").GetString());

        var review = await client.GetFromJsonAsync<JsonElement>($"/api/plans/{id}/blocks/1/review");
        Assert.Equal("cardio", review.GetProperty("kind").GetString());
        Assert.Equal((18, 18), (review.GetProperty("done").GetInt32(), review.GetProperty("planned").GetInt32()));
        Assert.Equal((120, 135), (review.GetProperty("minutes").GetInt32(), review.GetProperty("planMinutes").GetInt32()));
        Assert.Equal(3, review.GetProperty("workouts").GetArrayLength());
        Assert.Equal(Monday.AddDays(42).ToString("yyyy-MM-dd"), review.GetProperty("next").GetProperty("starts").GetString());

        // History has the six weeks with the verdict; opening it marks it seen and Up next stops offering it.
        var block = (await client.GetFromJsonAsync<JsonElement>($"/api/plans/{id}/history")).GetProperty("blocks")[0];
        Assert.Equal((1, ReviewVerdicts.Worked, false), (block.GetProperty("block").GetInt32(), block.GetProperty("verdict").GetString(), block.GetProperty("seen").GetBoolean()));
        Assert.True((await client.PutAsJsonAsync($"/api/plans/{id}/blocks/1/review", new { answer = 5 })).IsSuccessStatusCode);
        Assert.Equal(JsonValueKind.Null, CardioPlan(await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("review").ValueKind);
        Assert.Equal(5, (await client.GetFromJsonAsync<JsonElement>($"/api/plans/{id}/blocks/1/review")).GetProperty("answer").GetInt32());

        // The second six weeks have begun with nothing done: nothing to review, and it isn't over.
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync($"/api/plans/{id}/blocks/2/review")).StatusCode);
        var other = factory.AsUser(TestData.NewUser("period-review-other"));
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync($"/api/plans/{id}/blocks/1/review")).StatusCode);
    }

    [Theory]
    // Every day done: Long run on its six Sundays, Run on its five Thursdays.
    [InlineData(null, 6, 6, 5, 5)]
    // The second Thursday missed: Run comes that Sunday and the turns move on, so the Long run after the last day is the one missed.
    [InlineData(12, 5, 6, 5, 5)]
    public async Task Each_workout_is_planned_on_the_days_its_turn_came(int? missed, int longDone, int longPlanned, int runDone, int runPlanned)
    {
        // Run on Thursdays and Long run on Sundays, started on a Saturday: it opens with Sunday's (#503).
        var saturday = Monday.AddDays(5);
        factory.Clock.UtcNow = new DateTimeOffset(saturday.ToDateTime(new TimeOnly(8, 0)), TimeSpan.Zero);
        var client = factory.AsUser(TestData.NewUser("period-turns"));
        var response = await client.PutAsJsonAsync("/api/plan", new
        {
            kind = "cardio",
            weekdays = new[] { 3, 6 },
            log = "session",
            workouts = new[] { new { name = "Long run", minutes = 60 }, new { name = "Run", minutes = 30 } },
            add = true,
            timeZone = "UTC",
        });
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        var made = await response.Content.ReadFromJsonAsync<JsonElement>();
        var workouts = made.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid()).ToList();

        var position = 0;
        foreach (var date in Enumerable.Range(0, 37).Select(saturday.AddDays).Where(day => day.DayOfWeek is DayOfWeek.Thursday or DayOfWeek.Sunday && day != (missed is { } off ? saturday.AddDays(off) : null)))
        {
            factory.Clock.UtcNow = new DateTimeOffset(date.ToDateTime(new TimeOnly(19, 0)), TimeSpan.Zero);
            var saved = await client.PutAsJsonAsync(
                $"/api/workouts/{Guid.NewGuid()}",
                new { date, timeZone = "UTC", status = "done", planWorkoutId = workouts[position % 2], sequencePosition = position++ });
            Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
        }

        var review = await client.GetFromJsonAsync<JsonElement>($"/api/plans/{made.GetProperty("id").GetGuid()}/blocks/1/review");
        Assert.Equal((longDone + runDone, 11), (review.GetProperty("done").GetInt32(), review.GetProperty("planned").GetInt32()));
        Assert.Equal(
            [("Long run", longDone, longPlanned), ("Run", runDone, runPlanned)],
            review.GetProperty("workouts").EnumerateArray().Select(item => (item.GetProperty("name").GetString()!, item.GetProperty("done").GetInt32(), item.GetProperty("planned").GetInt32())));
    }

    [Theory]
    // The week after: a day more with a new workout on it, a day fewer with Run off the plan, and Run swapped for a longer one.
    [InlineData(43, new[] { 1, 3, 5 }, "Run,Hills,Long run")]
    [InlineData(43, new[] { 5 }, "Long run")]
    [InlineData(43, new[] { 1, 5 }, "Tempo,Long run")]
    // The Saturday they ended on, straight from the review.
    [InlineData(40, new[] { 5 }, "Long run")]
    [InlineData(40, new[] { 1, 5, 6 }, "Run,Long run,Hills")]
    public async Task Six_weeks_already_over_keep_the_plan_they_had(int changedOn, int[] days, string names)
    {
        factory.Clock.UtcNow = new DateTimeOffset(Monday.ToDateTime(new TimeOnly(8, 0)), TimeSpan.Zero);
        var client = factory.AsUser(TestData.NewUser("period-kept"));
        var ids = new Dictionary<string, Guid>();
        async Task<Guid> Save(Guid? planId, int[] weekdays, string[] workouts)
        {
            var response = await client.PutAsJsonAsync("/api/plan", new
            {
                planId,
                kind = "cardio",
                weekdays,
                log = "session",
                workouts = workouts.Select(name => new { id = ids.TryGetValue(name, out var id) ? id : (Guid?)null, name, minutes = name == "Run" ? 30 : 60 }),
                add = planId is null,
                timeZone = "UTC",
            });
            Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
            var plan = await response.Content.ReadFromJsonAsync<JsonElement>();
            foreach (var workout in plan.GetProperty("workouts").EnumerateArray())
            {
                ids[workout.GetProperty("name").GetString()!] = workout.GetProperty("id").GetGuid();
            }

            return plan.GetProperty("id").GetGuid();
        }

        // Run on Tuesdays and Long run on Saturdays, all twelve done.
        var id = await Save(null, [1, 5], ["Run", "Long run"]);
        for (var position = 0; position < 12; position++)
        {
            var date = Monday.AddDays(position / 2 * 7 + (position % 2 == 0 ? 1 : 5));
            factory.Clock.UtcNow = new DateTimeOffset(date.ToDateTime(new TimeOnly(19, 0)), TimeSpan.Zero);
            var saved = await client.PutAsJsonAsync(
                $"/api/workouts/{Guid.NewGuid()}",
                new { date, timeZone = "UTC", status = "done", planWorkoutId = ids[position % 2 == 0 ? "Run" : "Long run"], sequencePosition = position });
            Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
        }

        factory.Clock.UtcNow = new DateTimeOffset(Monday.AddDays(changedOn).ToDateTime(new TimeOnly(20, 0)), TimeSpan.Zero);
        var before = await client.GetStringAsync($"/api/plans/{id}/blocks/1/review");
        var review = JsonDocument.Parse(before).RootElement;
        Assert.Equal((12, 12, 90, PeriodVerdicts.Kept), (review.GetProperty("done").GetInt32(), review.GetProperty("planned").GetInt32(), review.GetProperty("planMinutes").GetInt32(), review.GetProperty("verdict").GetString()));

        await Save(id, days, names.Split(','));

        Assert.Equal(before, await client.GetStringAsync($"/api/plans/{id}/blocks/1/review"));
    }
}
