using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>Which days were light on purpose (docs/training.md → How the Strength line is worked out → Light weeks).</summary>
public sealed class LightWeeksTests
{
    private static readonly TrainingNumbers Numbers = TrainingNumbers.Current;

    private static readonly DateOnly Monday = new(2026, 1, 5);

    private static DateOnly On(int week, int weekday = 0) => Monday.AddDays(week * 7 + weekday);

    /// <summary>
    /// Lifts a, b, c… on the Monday and Thursday of each week, up 0.4% a week. <paramref name="shares"/> is what a week
    /// lifts of that: 1 a normal week, 0 a week off.
    /// </summary>
    private static IReadOnlyList<CardLift> History(decimal[] shares, int lifts = 4) => History(shares, lifts, (share, _, _) => share);

    /// <summary>The same, with each lift's share on each day read from its week's by <paramref name="lifted"/>.</summary>
    private static IReadOnlyList<CardLift> History(decimal[] shares, int lifts, Func<decimal, int, int, decimal> lifted) =>
        History(shares.Length, lifts, (week, lift, weekday) => lifted(shares[week], lift, weekday));

    /// <summary>The same, with each lift's share on each day of each week from <paramref name="lifted"/>.</summary>
    private static IReadOnlyList<CardLift> History(int weeks, int lifts, Func<int, int, int, decimal> lifted) =>
    [
        .. Enumerable.Range(0, lifts).Select(lift => new CardLift(((char)('a' + lift)).ToString(), false,
        [
            .. from week in Enumerable.Range(0, weeks)
               from weekday in new[] { 0, 3 }
               let share = lifted(week, lift, weekday)
               where share > 0
               select new LiftPoint(On(week, weekday), 100 * (1 + 0.004m * week) * share, 2, 80, 5, 1, null),
        ])),
    ];

    /// <summary>The light days seen once every week is over.</summary>
    private static IReadOnlyList<DateOnly> Seen(IReadOnlyList<CardLift> lifts, params DateOnly[] made) => Seen(lifts, On(100), made);

    private static IReadOnlyList<DateOnly> Seen(IReadOnlyList<CardLift> lifts, DateOnly today, DateOnly[] made) => [.. LightWeeks.Seen(lifts, made.ToHashSet(), today, Numbers).Order()];

    private static DateOnly[] Weeks(params int[] weeks) => [.. weeks.SelectMany(week => new[] { On(week), On(week, 3) })];

    [Fact]
    public void The_settings_can_judge_a_week()
    {
        var rule = Numbers.Card.Strength.LightWeek;
        Assert.InRange(rule.Earlier, 1, rule.Of);
        Assert.InRange(rule.Drop, 0.01m, 0.5m);
        Assert.InRange(rule.Share, 0.5m, 1m);
        Assert.True(rule.Lifts >= 1 && rule.Days >= 1 && Numbers.Card.Strength.Fit.BreakDays >= 7);
    }

    [Fact]
    public void A_week_well_under_the_ones_before_is_light()
    {
        Assert.Equal(Weeks(5), Seen(History([1, 1, 1, 1, 1, 0.85m, 1, 1])));
        Assert.Equal(Weeks(5), Seen(History([1, 1, 1, 1, 1, 0.9m, 1, 1])));
        Assert.Empty(Seen(History([1, 1, 1, 1, 1, 1, 1, 1])));
        // Still the last one: light until the next week says otherwise.
        Assert.Equal(Weeks(5), Seen(History([1, 1, 1, 1, 1, 0.85m])));
        // Held against the last weeks, not the whole history, which a steady climb leaves well behind.
        Assert.Equal(Weeks(38), Seen(History(40, 4, (week, _, _) => week == 38 ? 0.9m : 1)));
    }

    [Fact]
    public void A_light_week_isnt_what_the_next_ones_are_held_against()
    {
        // 7% down every other week: with those weeks among the normal ones, the third would look normal.
        Assert.Equal(Weeks(3, 5, 7), Seen(History([1, 1, 1, 0.93m, 1, 0.93m, 1, 0.93m, 1])));
    }

    [Fact]
    public void Two_low_weeks_running_are_a_real_drop()
    {
        Assert.Empty(Seen(History([1, 1, 1, 1, 1, 0.9m, 0.9m])));
        Assert.Empty(Seen(History([1, 1, 1, 1, 1, 0.85m, 0.85m, 0.85m, 0.85m, 0.85m])));
        // The usual starts again from the drop: held against weeks from before it, the third would read as light.
        Assert.Empty(Seen(History([1, 1, 1, 1, 1, 0.9m, 0.9m, 0.9m, 0.9m, 0.9m])));
        // And a light week after it is still seen.
        Assert.Equal(Weeks(9), Seen(History([1, 1, 1, 1, 1, 0.9m, 0.9m, 0.9m, 0.9m, 0.75m, 0.9m])));
        // The drop's first week is the first of the new usual's.
        Assert.Equal(Weeks(8), Seen(History([1, 1, 1, 1, 1, 0.9m, 0.9m, 0.9m, 0.75m, 0.9m])));
    }

    [Fact]
    public void A_week_still_going_takes_nothing_back_from_the_one_before()
    {
        var lifts = History([1, 1, 1, 1, 1, 0.85m, 0.85m]);
        Assert.Equal(Weeks(5, 6), Seen(lifts, On(6, 6), []));
        Assert.Empty(Seen(lifts, On(7), []));
    }

    [Fact]
    public void One_low_session_isnt_a_light_week()
    {
        decimal[] shares = [1, 1, 1, 1, 1, 0.85m, 1, 1];
        // The Monday is low and the Thursday isn't; then only the Monday is trained.
        Assert.Empty(Seen(History(shares, 4, (share, _, weekday) => weekday == 0 ? share : 1)));
        Assert.Empty(Seen(History(shares, 4, (share, _, weekday) => share < 1 && weekday == 3 ? 0 : share)));
    }

    [Fact]
    public void Too_few_lifts_or_too_few_of_them_low_isnt_a_light_week()
    {
        decimal[] shares = [1, 1, 1, 1, 1, 0.85m, 1, 1];
        Assert.Empty(Seen(History(shares, 2)));
        Assert.Equal(Weeks(5), Seen(History(shares, 3)));
        // Two of three low, then three of four.
        Assert.Empty(Seen(History(shares, 3, (share, lift, _) => lift < 2 ? share : 1)));
        Assert.Equal(Weeks(5), Seen(History(shares, 4, (share, lift, _) => lift < 3 ? share : 1)));
        // Only two weeks to hold it against.
        Assert.Empty(Seen(History([1, 1, 0.85m, 1, 1])));
    }

    [Fact]
    public void What_a_break_cost_isnt_a_light_week()
    {
        Assert.Empty(Seen(History([1, 1, 1, 1, 0, 0, 0, 0, 0.9m, 1, 1])));
        // A week off isn't a break.
        Assert.Equal(Weeks(5), Seen(History([1, 1, 1, 1, 0, 0.9m, 1, 1])));
    }

    [Fact]
    public void Lifts_coming_back_after_others_took_their_place_arent_a_light_week()
    {
        // Four lifts for 6 weeks, four others for 6, then the first four again, 10% down.
        Assert.Empty(Seen(History(16, 8, (week, lift, _) => lift < 4 == week is < 6 or >= 12 ? week is 12 ? 0.9m : 1 : 0)));
    }

    [Fact]
    public void Days_the_app_made_lighter_say_nothing_of_a_normal_week_but_arent_a_break()
    {
        // Week 4 is known to be light, so week 5 isn't the second low one running.
        Assert.Equal(Weeks(5), Seen(History([1, 1, 1, 1, 0.9m, 0.9m, 1]), Weeks(4)));
        // From week 2 to week 5 is a break, but the lifts were done in week 3.
        Assert.Equal(Weeks(5), Seen(History([1, 1, 1, 0.9m, 0, 0.9m, 1]), Weeks(3)));
    }

    // ---- From the plan and from life ----

    private static PlanContent Content(int blockWeeks, bool lighterWeek = true, params Guid[] workouts) =>
        new(PlanContent.CurrentFormat, null, PlanLogs.Sets, PlanGoals.Muscle, [0, 3], 60, Experience.Some, [], [], false, Splits.UpperLower, false, false, blockWeeks, lighterWeek,
            [.. workouts.Select(id => new PlanWorkout(id, "Upper", 60, []))]);

    private static PlanWeekPlan Plan(PlanContent content, string kind = PlanKinds.Gym, IReadOnlyList<PlanWeekLighter>? lighterAt = null, IReadOnlyList<PlanWeekVersion>? versions = null) =>
        new(Guid.NewGuid(), kind, true, Monday, null, content, LighterAt: lighterAt, Versions: versions);

    /// <summary>A workout done from the plan on its place's day, stamped as the plan is now.</summary>
    private static PlanWeekSession Done(PlanWeekPlan plan, int position, int? version = null, string status = WorkoutStatuses.Done, string? link = null) =>
        new(plan.Id, On(position / 2, position % 2 * 3), status, link, Guid.NewGuid(), position, position / 2 / plan.Current.BlockWeeks + 1, position / 2 % plan.Current.BlockWeeks + 1, version);

    private static IReadOnlyList<DateOnly> Made(PlanWeekPlan plan, IEnumerable<PlanWeekSession> sessions) =>
        [.. LightWeeks.Made([], new([plan], [.. sessions]), LifeCalendar.None).Order()];

    [Fact]
    public void A_plans_lighter_week_is_light()
    {
        var plan = Plan(Content(4));
        var places = Enumerable.Range(0, 10).ToList();
        Assert.Equal(Weeks(3), Made(plan, places.Select(place => Done(plan, place))));

        // Go lighter, or race week, in week 2 of the block.
        var early = Plan(Content(4), lighterAt: [new(2)]);
        Assert.Equal(Weeks(1, 3), Made(early, places.Select(place => Done(early, place))));

        var without = Plan(Content(4, lighterWeek: false));
        Assert.Empty(Made(without, places.Select(place => Done(without, place))));
    }

    [Fact]
    public void Only_workouts_done_in_the_plans_own_places_are_light()
    {
        var plan = Plan(Content(4));
        Assert.Equal([On(3)], Made(plan, [Done(plan, 6), Done(plan, 7, status: WorkoutStatuses.Skipped)]));
        Assert.Empty(Made(plan, [Done(plan, 6, link: PlanLinks.Extra)]));
        var cardio = Plan(Content(4), PlanKinds.Cardio);
        Assert.Empty(Made(cardio, [Done(cardio, 6)]));
    }

    [Fact]
    public void The_version_a_workout_was_done_from_says_which_week_is_lighter()
    {
        // Blocks were 6 weeks when week 4 was done, and are 4 now.
        var plan = Plan(Content(4), versions: [new(1, Monday, 0, Content(6)), new(2, On(4), 8, Content(4))]);
        Assert.Empty(Made(plan, [Done(plan, 6, version: 1)]));
        Assert.Equal([On(3)], Made(plan, [Done(plan, 6, version: 2)]));
        // With no version on the workout, the plan as it was that day.
        Assert.Empty(Made(plan, [Done(plan, 6)]));
    }

    [Fact]
    public void A_lighter_week_taken_early_stays_in_the_sequence_it_was_taken_in()
    {
        // Week 2 was taken lighter, then the block started again: new workout ids, and places from 0.
        Guid first = Guid.NewGuid(), second = Guid.NewGuid();
        var plan = Plan(
            Content(4, workouts: second),
            lighterAt: [new(2, Content(4, workouts: first))],
            versions: [new(1, Monday, 0, Content(4, workouts: first)), new(2, On(8), 0, Content(4, workouts: second))]);
        Assert.Equal([On(1)], Made(plan, [Done(plan, 2, version: 1)]));
        Assert.Empty(Made(plan, [Done(plan, 2, version: 2)]));
    }

    private static LifeEntry Life(string kind, string mode, DateOnly from, DateOnly to, string? answer = null) =>
        new(Guid.NewGuid(), kind, from, to, mode, [], null, [], new Dictionary<Guid, int>(), answer, null);

    [Fact]
    public void Each_day_has_the_reps_in_reserve_its_own_week_asked_for()
    {
        IEnumerable<(DateOnly, int)> Asked(params (PlanWeekPlan Plan, PlanWeekSession Done)[] done) =>
            PlanWeeks.RirByDay(new([.. done.Select(item => item.Plan).Distinct()], [.. done.Select(item => item.Done)])).Select(day => (day.Key, day.Value)).Order();

        var plan = Plan(Content(6));
        Assert.Equal([(On(0), 3), (On(2), 2), (On(4), 1), (On(5), 4)], Asked([.. new[] { 0, 4, 8, 10 }.Select(place => (plan, Done(plan, place)))]));
        // Taken lighter in week 3, and an extra or a skipped one asks for nothing.
        var early = Plan(Content(6), lighterAt: [new(4)]);
        Assert.Equal([(On(2), 4)], Asked((early, Done(early, 4)), (early, Done(early, 0, link: PlanLinks.Extra)), (early, Done(early, 2, status: WorkoutStatuses.Skipped))));
        // Two plans' workouts in one day that ask for different ones.
        var other = Plan(Content(6), PlanKinds.Hybrid);
        Assert.Equal([(On(0), 3)], Asked((plan, Done(plan, 0)), (other, Done(other, 0)), (plan, Done(plan, 4)), (other, Done(other, 8) with { Date = On(2) })));
    }

    [Fact]
    public void Days_life_made_lighter_are_light()
    {
        var lifts = History([1, 1, 1]);
        IReadOnlyList<DateOnly> Of(params LifeEntry[] events) => [.. LightWeeks.Days(lifts, new([], []), new LifeCalendar(events), On(100), Numbers).Order()];

        Assert.Equal([On(1)], Of(Life(LifeKinds.Sick, LifeModes.Lighter, On(1), On(1, 1))));
        Assert.Empty(Of(Life(LifeKinds.Sick, LifeModes.Rest, On(1), On(1, 1)), Life(LifeKinds.Busy, LifeModes.Short, On(2), On(2, 6))));

        // A race on the Thursday of week 2: its week is from the Friday before to the Wednesday, and not the day itself.
        Assert.Equal([On(2)], Of(Life(LifeKinds.Race, RaceTypes.TenK, On(2, 3), On(2, 3))));
        // Didn't race is said once the day has come, so its week was lighter all the same.
        Assert.Equal([On(2)], Of(Life(LifeKinds.Race, RaceTypes.TenK, On(2, 3), On(2, 3), RaceResults.Skipped)));
    }

    [Fact]
    public void Marks_every_lift_on_a_light_day_and_nothing_else()
    {
        var marked = LightWeeks.Mark(History([1, 1], lifts: 2), new HashSet<DateOnly> { On(1) });
        Assert.All(marked, lift => Assert.Equal([false, false, true, false], lift.Points.Select(point => point.Light)));
    }
}

/// <summary>GET /api/workouts/numbers saying which of a lift's points were light.</summary>
[Collection(ApiCollection.Name)]
public sealed class LightWeeksEndpointTests(ApiFactory factory)
{
    private static readonly DateOnly Monday = new(2026, 11, 2);

    private static readonly string[] Lifts = ["barbell-squat", "barbell-bench-press-medium-grip", "barbell-deadlift"];

    private void At(DateOnly day) => factory.Clock.UtcNow = new DateTimeOffset(day.ToDateTime(new TimeOnly(18, 0)), TimeSpan.Zero);

    /// <summary>The three lifts for 5 at <paramref name="kg"/>, from a plan's workout or none.</summary>
    private async Task Train(HttpClient client, DateOnly day, decimal kg, Guid? workout = null, int? position = null)
    {
        At(day);
        var response = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new
        {
            date = day,
            timeZone = "UTC",
            status = "done",
            planWorkoutId = workout,
            sequencePosition = position,
            sets = Lifts.Select(exerciseId => new { exerciseId, block = 0, type = "working", kg, reps = 5, rir = 0, doneAt = factory.Clock.UtcNow }),
        });
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
    }

    /// <summary>A Monday and Thursday plan made on <paramref name="day"/>: its workouts and how many weeks its blocks have.</summary>
    private async Task<(IReadOnlyList<Guid> Workouts, int BlockWeeks)> Plan(HttpClient client, DateOnly day)
    {
        At(day);
        var response = await client.PutAsJsonAsync("/api/plan", new
        {
            goal = "muscle",
            weekdays = new[] { 0, 3 },
            minutes = 60,
            experience = "some",
            equipment = new[] { "gym" },
            goEasy = Array.Empty<string>(),
            timeZone = "UTC",
        });
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        var made = await response.Content.ReadFromJsonAsync<JsonElement>();
        return ([.. made.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid())], made.GetProperty("blockWeeks").GetInt32());
    }

    /// <summary>The days the answer's points are on, and which of them are light. Every lift must agree, and a normal point says nothing.</summary>
    private static async Task<(IReadOnlyList<DateOnly> Days, IReadOnlyList<DateOnly> Light)> Read(HttpClient client, string range)
    {
        var numbers = await client.GetFromJsonAsync<JsonElement>($"/api/workouts/numbers?range={range}");
        var points = numbers.GetProperty("lifts").EnumerateArray().SelectMany(lift => lift.GetProperty("points").EnumerateArray())
            .Select(point => (Date: DateOnly.Parse(point.GetProperty("date").GetString()!), Light: point.TryGetProperty("light", out var light) ? light.GetBoolean() : (bool?)null))
            .ToList();
        Assert.DoesNotContain(points, point => point.Light == false);
        Assert.All(points.GroupBy(point => point.Date), day => Assert.Single(day.Select(point => point.Light).Distinct()));
        return ([.. points.Select(point => point.Date).Distinct().Order()], [.. points.Where(point => point.Light == true).Select(point => point.Date).Distinct().Order()]);
    }

    [Fact]
    public async Task Points_say_when_their_day_was_light_and_only_for_whose_plan_and_events_they_are()
    {
        var client = factory.AsUser(TestData.NewUser("light-weeks"));
        var other = factory.AsUser(TestData.NewUser("light-weeks-other"));
        var (workouts, blockWeeks) = await Plan(client, Monday);
        await Train(client, Monday, 100, workouts[0], 0);
        await Train(other, Monday, 100);
        // The plan's lighter week, lifted as hard as ever, then a day training lighter at Not 100%.
        var place = 2 * (blockWeeks - 1);
        await Train(client, Monday.AddDays(7), 100, workouts[place % workouts.Count], place);
        await Train(other, Monday.AddDays(7), 100);
        At(Monday.AddDays(14));
        var sick = await client.PostAsJsonAsync("/api/life", new { kind = "sick", from = Monday.AddDays(14), to = Monday.AddDays(15), mode = "lighter" });
        Assert.True(sick.IsSuccessStatusCode, await sick.Content.ReadAsStringAsync());
        await Train(client, Monday.AddDays(14), 100);
        await Train(other, Monday.AddDays(14), 100);

        DateOnly[] days = [Monday, Monday.AddDays(7), Monday.AddDays(14)];
        var mine = await Read(client, "30d");
        Assert.Equal(days, mine.Days);
        Assert.Equal(days[1..], mine.Light);
        // The same days with no plan and no event of their own.
        var theirs = await Read(other, "30d");
        Assert.Equal(days, theirs.Days);
        Assert.Empty(theirs.Light);
    }

    [Fact]
    public async Task Starting_the_block_again_keeps_the_early_lighter_week_it_had_and_doesnt_repeat_it()
    {
        var client = factory.AsUser(TestData.NewUser("light-weeks-again"));
        var (workouts, _) = await Plan(client, Monday);
        await Train(client, Monday, 100, workouts[0], 0);
        // Go lighter for the next two places, and one more after them.
        Assert.True((await client.PutAsJsonAsync("/api/plan/lighter", new { position = 1 })).IsSuccessStatusCode);
        await Train(client, Monday.AddDays(3), 100, workouts[1 % workouts.Count], 1);
        await Train(client, Monday.AddDays(7), 100, workouts[2 % workouts.Count], 2);
        await Train(client, Monday.AddDays(10), 100, workouts[3 % workouts.Count], 3);

        At(Monday.AddDays(42));
        var again = await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" });
        Assert.True(again.IsSuccessStatusCode, await again.Content.ReadAsStringAsync());
        var plan = await again.Content.ReadFromJsonAsync<JsonElement>();
        workouts = [.. plan.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid())];
        // Go lighter at the same place of the new sequence, undone before it began.
        Assert.True((await client.PutAsJsonAsync("/api/plan/lighter", new { position = 0 })).IsSuccessStatusCode);
        Assert.True((await client.PutAsJsonAsync("/api/plan/lighter", new { position = 1 })).IsSuccessStatusCode);
        Assert.True((await client.DeleteAsync("/api/plan/lighter")).IsSuccessStatusCode);
        await Train(client, Monday.AddDays(42), 100, workouts[0], 0);
        await Train(client, Monday.AddDays(45), 100, workouts[1 % workouts.Count], 1);

        Assert.Equal([Monday.AddDays(3), Monday.AddDays(7)], (await Read(client, "90d")).Light);
        var history = await client.GetFromJsonAsync<JsonElement>($"/api/plans/{plan.GetProperty("id").GetGuid()}/history");
        var lighter = Assert.Single(history.GetProperty("events").EnumerateArray(), item => item.GetProperty("kind").GetString() == "lighter");
        Assert.Equal(1, lighter.GetProperty("position").GetInt32());
    }

    [Fact]
    public async Task A_plan_that_ended_before_the_dates_asked_for_still_counts()
    {
        var client = factory.AsUser(TestData.NewUser("light-weeks-ended"));
        foreach (var week in new[] { 0, 1, 2 })
        {
            await Train(client, Monday.AddDays(week * 7), 100);
            await Train(client, Monday.AddDays(week * 7 + 3), 100);
        }

        // Week 4 is a plan's lighter week, and the plan ends on its Friday.
        var (workouts, blockWeeks) = await Plan(client, Monday.AddDays(21));
        var place = 2 * (blockWeeks - 1);
        await Train(client, Monday.AddDays(21), 85, workouts[place % workouts.Count], place);
        await Train(client, Monday.AddDays(24), 85, workouts[(place + 1) % workouts.Count], place + 1);
        At(Monday.AddDays(25));
        Assert.True((await client.DeleteAsync("/api/plan")).IsSuccessStatusCode);

        // A week off, then one 8% down. Had the plan's week been read from the log, this would be the second low week
        // running, a real drop, and not light.
        await Train(client, Monday.AddDays(35), 92);
        await Train(client, Monday.AddDays(38), 92);

        var (days, light) = await Read(client, "7d");
        Assert.Equal([Monday.AddDays(35), Monday.AddDays(38)], days);
        Assert.Equal(days, light);
    }
}
