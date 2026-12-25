using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>Life events (docs/training.md → Life events): the rules, the counting and the diet's steps.</summary>
public sealed class LifeEventsRulesTests
{
    private static readonly TrainingNumbers Numbers = TrainingNumbers.Current;
    private static readonly LifeSettings Settings = Numbers.Life;

    // Tuesday 15 December 2026.
    private static readonly DateOnly Today = new(2026, 12, 15);
    private static readonly Guid Gym = Guid.NewGuid();
    private static readonly Guid Runs = Guid.NewGuid();
    private static readonly Dictionary<Guid, int> Plans = new() { [Gym] = 4, [Runs] = 2 };

    private static LifeRequest Away(DateOnly from, DateOnly to, string mode = "none", string? note = null) =>
        new() { Kind = "away", From = from, To = to, Mode = mode, Note = note };

    private static LifeEntry Entry(string kind, DateOnly from, DateOnly to, string? mode = null, Dictionary<Guid, int>? days = null) =>
        new(Guid.NewGuid(), kind, from, to, mode, [], null, [], days ?? [], null, null);

    private static (LifeEntry? Entry, string? Error) Check(LifeRequest request) => LifeEvents.Check(request, Today, Plans, Settings);

    private static string Steps(IReadOnlyList<int> steps, BlockDiet? diet)
    {
        var (held, effect) = Growth.DietSteps(steps, diet, Numbers.Priorities);
        return $"{string.Join(",", held)}|{effect}";
    }

    [Fact]
    public void An_event_needs_a_kind_its_days_and_how_it_goes()
    {
        Assert.Equal(LifeEvents.BadKind, Check(new LifeRequest { Kind = "holiday", From = Today, To = Today }).Error);
        Assert.Equal(LifeEvents.BadDates, Check(Away(Today, Today.AddDays(-1))).Error);
        Assert.Equal(LifeEvents.BadMode, Check(Away(Today, Today, "maybe")).Error);
        Assert.Equal(LifeEvents.TooEarly(60), Check(Away(Today.AddDays(-61), Today)).Error);
        Assert.Equal(LifeEvents.TooFar(365), Check(Away(Today.AddDays(366), Today.AddDays(370))).Error);
        Assert.Equal(LifeEvents.TooLong("sick", 7), Check(new LifeRequest { Kind = "sick", From = Today, To = Today.AddDays(7), Mode = "rest" }).Error);

        // Days already gone can be told about too, so the counting is fair.
        var (away, error) = Check(Away(Today.AddDays(-10), Today.AddDays(-3), note: "  Christmas at my parents'  "));
        Assert.Null(error);
        Assert.Equal("Christmas at my parents'", away!.Note);
        Assert.True(away.Waits);
        Assert.Equal(LifeEvents.NoteTooLong(Settings), Check(Away(Today, Today, note: new string('a', 281))).Error);
    }

    [Fact]
    public void Each_kind_keeps_only_what_it_uses()
    {
        // Away with kit needs what's there and the minutes; no training drops them.
        Assert.Equal(LifeEvents.NeedKit, Check(Away(Today, Today.AddDays(6), "kit")).Error);
        Assert.Equal(LifeEvents.NeedKit, Check(new LifeRequest { Kind = "away", From = Today, To = Today, Mode = "kit", Equipment = ["rowing-boat"], Minutes = 40 }).Error);
        Assert.Equal(LifeEvents.BadMinutes(Settings), Check(new LifeRequest { Kind = "away", From = Today, To = Today, Mode = "kit", Equipment = ["dumbbells"], Minutes = 5 }).Error);
        var kit = Check(new LifeRequest { Kind = "away", From = Today, To = Today, Mode = "kit", Equipment = ["dumbbells", "bodyweight"], Minutes = 40, Joints = ["knees"] }).Entry!;
        Assert.Equal(["dumbbells", "bodyweight"], kit.Equipment);
        Assert.Equal(40, kit.Minutes);
        Assert.Empty(kit.Joints);
        Assert.False(kit.Waits);
        var none = Check(new LifeRequest { Kind = "away", From = Today, To = Today, Mode = "none", Equipment = ["dumbbells"], Minutes = 40 }).Entry!;
        Assert.Empty(none.Equipment);
        Assert.Null(none.Minutes);

        // Sore or hurt has no mode, and needs a joint.
        Assert.Equal(LifeEvents.NeedJoints, Check(new LifeRequest { Kind = "sore", From = Today, To = Today.AddDays(13) }).Error);
        var sore = Check(new LifeRequest { Kind = "sore", From = Today, To = Today.AddDays(13), Mode = "rest", Joints = ["knees", "elbows", "neck"] }).Entry!;
        Assert.Null(sore.Mode);
        Assert.Equal(["elbows", "knees"], sore.Joints);

        // Not 100% resting waits; lighter doesn't.
        Assert.True(Check(new LifeRequest { Kind = "sick", From = Today, To = Today.AddDays(2), Mode = "rest" }).Entry!.Waits);
        Assert.False(Check(new LifeRequest { Kind = "sick", From = Today, To = Today.AddDays(2), Mode = "lighter" }).Entry!.Waits);
    }

    [Fact]
    public void Busy_is_one_week_and_fewer_days_says_each_plans_days()
    {
        // Monday 14 to Sunday 20 December is a week; to Monday 21 isn't.
        Assert.Equal(LifeEvents.BusyWeek, Check(new LifeRequest { Kind = "busy", From = Today, To = Today.AddDays(6), Mode = "short", Minutes = 40 }).Error);
        Assert.Equal(40, Check(new LifeRequest { Kind = "busy", From = Today, To = Today.AddDays(5), Mode = "short", Minutes = 40 }).Entry!.Minutes);

        Assert.Equal(LifeEvents.BadPlanDays, Check(new LifeRequest { Kind = "busy", From = Today, To = Today.AddDays(5), Mode = "fewer" }).Error);
        Assert.Equal(LifeEvents.BadPlanDays, Check(new LifeRequest { Kind = "busy", From = Today, To = Today.AddDays(5), Mode = "fewer", PlanDays = new() { [Gym] = 4, [Runs] = 1 } }).Error);
        Assert.Equal(LifeEvents.BadPlanDays, Check(new LifeRequest { Kind = "busy", From = Today, To = Today.AddDays(5), Mode = "fewer", PlanDays = new() { [Gym] = 2, [Runs] = 1, [Guid.NewGuid()] = 1 } }).Error);
        var fewer = Check(new LifeRequest { Kind = "busy", From = Today, To = Today.AddDays(5), Mode = "fewer", PlanDays = new() { [Gym] = 2, [Runs] = 1 } }).Entry!;
        Assert.Equal(2, fewer.PlanDays[Gym]);
        Assert.Equal(1, fewer.PlanDays[Runs]);
        // A plan with one day can't have fewer, so it isn't asked.
        Assert.Null(LifeEvents.Check(new LifeRequest { Kind = "busy", From = Today, To = Today, Mode = "fewer", PlanDays = new() { [Gym] = 3 } }, Today, new Dictionary<Guid, int> { [Gym] = 4, [Runs] = 1 }, Settings).Error);
    }

    [Fact]
    public void One_of_each_kind_at_a_time_and_kinds_stack()
    {
        var away = Entry("away", Today.AddDays(5), Today.AddDays(12), "none");
        Assert.True(LifeEvents.Overlaps(Entry("away", Today.AddDays(12), Today.AddDays(14), "kit"), [away]));
        Assert.False(LifeEvents.Overlaps(Entry("away", Today.AddDays(13), Today.AddDays(14), "kit"), [away]));
        Assert.False(LifeEvents.Overlaps(Entry("sick", Today.AddDays(6), Today.AddDays(8), "lighter"), [away]));
        // A change to itself isn't an overlap.
        Assert.False(LifeEvents.Overlaps(away with { To = Today.AddDays(20) }, [away]));
    }

    [Fact]
    public void Ending_one_makes_yesterday_its_last_day_or_takes_it_away()
    {
        Assert.Equal(Today.AddDays(-1), LifeEvents.EndedTo(Entry("sick", Today.AddDays(-2), Today.AddDays(4), "rest"), Today));
        // Begun today, or not yet: nothing happened.
        Assert.Null(LifeEvents.EndedTo(Entry("sick", Today, Today.AddDays(2), "rest"), Today));
        Assert.Null(LifeEvents.EndedTo(Entry("away", Today.AddDays(5), Today.AddDays(12), "none"), Today));
        // Already over: as it was.
        Assert.Equal(Today.AddDays(-3), LifeEvents.EndedTo(Entry("busy", Today.AddDays(-5), Today.AddDays(-3), "short"), Today));
    }

    [Fact]
    public void The_calendar_knows_waiting_days_busy_weeks_and_told_breaks()
    {
        var life = new LifeCalendar([
            Entry("away", Today.AddDays(5), Today.AddDays(12), "none"),
            Entry("away", Today.AddDays(20), Today.AddDays(25), "kit"),
            Entry("sick", Today.AddDays(-3), Today.AddDays(-2), "rest"),
            Entry("sick", Today.AddDays(-1), Today, "lighter"),
            Entry("busy", Today.AddDays(-1), Today.AddDays(5), "fewer", new() { [Gym] = 2 }),
        ]);
        Assert.True(life.Waits(Today.AddDays(5)));
        Assert.True(life.Waits(Today.AddDays(-3)));
        Assert.False(life.Waits(Today.AddDays(20)));
        Assert.False(life.Waits(Today));
        Assert.Equal(2, life.BusyDays(Gym, Numbers.WeekStart(Today)));
        Assert.Null(life.BusyDays(Runs, Numbers.WeekStart(Today)));
        Assert.Null(life.BusyDays(Gym, Numbers.WeekStart(Today).AddDays(7)));
        Assert.Null(life.BusyDays(null, Numbers.WeekStart(Today)));
        // Away of either kind and Not 100% of either kind explain days; Busy doesn't.
        Assert.Equal(4 + 8 + 6, life.Told(Today.AddDays(-5), Today.AddDays(30)));
    }

    [Fact]
    public void A_week_away_neither_counts_nor_breaks_weeks_on_plan()
    {
        // Mon, Wed, Fri since 2 November; every week done but the week of 30 November, away Monday to Sunday.
        var plans = new[] { new PlanDays([0, 2, 4], new DateOnly(2026, 11, 2), Gym) };
        var away = new DateOnly(2026, 11, 30);
        var done = Enumerable.Range(0, 7)
            .SelectMany(week => new[] { 0, 2, 4 }.Select(day => new DateOnly(2026, 11, 2).AddDays(week * 7 + day)))
            .Where(day => day < away || day > away.AddDays(6))
            .Where(day => day <= Today)
            .ToList();

        Assert.Equal(1, TrainingWeeks.Run(done, Today, plans, Numbers).Weeks);
        var life = new LifeCalendar([Entry("away", away, away.AddDays(6), "none")]);
        Assert.Equal(5, TrainingWeeks.Run(done, Today, plans, Numbers, life).Weeks);
        Assert.Equal(0, TrainingWeeks.Planned(away, plans[0], Numbers, life));

        // Away with kit keeps the days: a week missed while away with kit is missed.
        Assert.Equal(1, TrainingWeeks.Run(done, Today, plans, Numbers, new LifeCalendar([Entry("away", away, away.AddDays(6), "kit")])).Weeks);

        // Part of a week away: it needs only the days left. Resting Wednesday and Friday leaves Monday.
        var partly = new LifeCalendar([Entry("sick", away.AddDays(2), away.AddDays(4), "rest")]);
        Assert.Equal(1, TrainingWeeks.Planned(away, plans[0], Numbers, partly));
        Assert.Equal(6, TrainingWeeks.Run([.. done, away], Today, plans, Numbers, partly).Weeks);
    }

    [Fact]
    public void A_busy_week_with_fewer_days_counts_with_those()
    {
        var plans = new[] { new PlanDays([0, 1, 3, 4], new DateOnly(2026, 11, 2), Gym), new PlanDays([2, 5], new DateOnly(2026, 11, 2), Runs) };
        var monday = Numbers.WeekStart(Today);
        var busy = new LifeCalendar([Entry("busy", monday, monday.AddDays(6), "fewer", new() { [Gym] = 2, [Runs] = 1 })]);
        Assert.Equal(6, TrainingWeeks.Planned(monday, plans, Numbers));
        Assert.Equal(3, TrainingWeeks.Planned(monday, plans, Numbers, busy));
        Assert.Equal(6, TrainingWeeks.Planned(monday.AddDays(7), plans, Numbers, busy));
    }

    [Fact]
    public void A_break_told_about_isnt_asked_about()
    {
        var settings = Numbers.EaseBack;
        // 24 days since the last workout, 23 of them away: told.
        Assert.True(PlanReturns.Told(24, 23, settings));
        // 30 days, a week of it away: 23 untold days are still a break, so Up next asks.
        Assert.False(PlanReturns.Told(30, 7, settings));
        Assert.False(PlanReturns.Told(25, 0, settings));
    }

    [Fact]
    public void A_period_plans_only_the_days_you_were_there()
    {
        // Running on Tue, Thu, Sat from Monday 2 November: 18 days in six weeks.
        var start = new DateOnly(2026, 11, 2);
        var today = new DateOnly(2026, 12, 20);
        int Planned(Guid planId, LifeCalendar? life = null) =>
            PeriodReview.Facts(1, new PlanWeekPlan(planId, PlanKinds.Cardio, false, start, null, PlanRecord.ContentOf(new() { Weekdays = [1, 3, 5] })), [], today, Numbers, life)!.Planned;
        Assert.Equal(18, Planned(Runs));
        // A week away (3 days) and a Busy week keeping 1 of 3.
        var life = new LifeCalendar([
            Entry("away", new DateOnly(2026, 11, 9), new DateOnly(2026, 11, 15), "none"),
            Entry("busy", new DateOnly(2026, 11, 16), new DateOnly(2026, 11, 22), "fewer", new() { [Runs] = 1 }),
        ]);
        Assert.Equal(13, Planned(Runs, life));
        Assert.Equal(15, Planned(Gym, life));
    }

    [Fact]
    public void Steps_hold_on_a_cut_and_take_one_more_on_a_gain()
    {
        int[] planned = [3, 5];
        Assert.Equal("3,5|", Steps(planned, null));
        Assert.Equal("3,5|", Steps(planned, new BlockDiet(DietPhases.Maintain, null)));
        Assert.Equal("|cut", Steps(planned, new BlockDiet(DietPhases.Cut, null)));
        // A cut from week 4: the step of week 3 stays, week 5's waits. From week 6, nothing is left to hold.
        Assert.Equal("3|cut", Steps(planned, new BlockDiet(DietPhases.Maintain, 4)));
        Assert.Equal("3,5|", Steps(planned, new BlockDiet(DietPhases.Maintain, 6)));
        // A gain: week 4 too, or week 2 after Too easy. Too much holds every step, gain or not.
        Assert.Equal("3,4,5|bulk", Steps(planned, new BlockDiet(DietPhases.Bulk, null)));
        Assert.Equal("2,3,4,5|bulk", Steps([3, 4, 5], new BlockDiet(DietPhases.Bulk, null)));
        Assert.Equal("|", Steps([], new BlockDiet(DietPhases.Bulk, null)));
    }

    [Fact]
    public void The_diet_is_read_at_the_blocks_first_workout_and_from_a_cut_begun_since()
    {
        var phases = new List<DietPhase>
        {
            new(DietPhases.Maintain, new DateOnly(2026, 10, 1), new DateOnly(2026, 11, 20)),
            new(DietPhases.Cut, new DateOnly(2026, 11, 21), new DateOnly(2026, 12, 15)),
        };
        IReadOnlyList<(DateOnly, int)> block =
        [
            (new DateOnly(2026, 11, 2), 1), (new DateOnly(2026, 11, 9), 2), (new DateOnly(2026, 11, 16), 3), (new DateOnly(2026, 11, 23), 4),
        ];
        Assert.Equal(new BlockDiet(DietPhases.Maintain, 3), Growth.DietOf(phases, block, Today));
        // A block begun on the cut holds it all.
        Assert.Equal(new BlockDiet(DietPhases.Cut, null), Growth.DietOf(phases, [(new DateOnly(2026, 11, 30), 1)], Today));
        // Not begun: today's phase.
        Assert.Equal(new BlockDiet(DietPhases.Cut, null), Growth.DietOf(phases, [], Today));
        // No targets: nothing to follow.
        Assert.Equal(new BlockDiet(null, null), Growth.DietOf([], block, Today));
    }
}

/// <summary>Life events through the API: saved, one of each kind, ended, and read by the counting.</summary>
[Collection(ApiCollection.Name)]
public sealed class LifeEventsApiTests(ApiFactory factory)
{
    private static object Away(string from, string to, string mode = "none", string? note = null) => new { kind = "away", from, to, mode, note };

    private static JsonElement[] Events(JsonElement list) => [.. list.GetProperty("events").EnumerateArray()];

    [Fact]
    public async Task Events_are_saved_one_of_each_kind_and_ended()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 15, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("life-events"));
        await TestData.PutWeighIn(client, "2026-12-15", """{"kg":83.6,"timeZone":"UTC"}""");
        await TestData.PutProfile(client, TestData.Profile());
        Assert.Empty(Events(await client.GetFromJsonAsync<JsonElement>("/api/life")));

        var made = await client.PostAsJsonAsync("/api/life", Away("2026-12-20", "2026-12-27", note: "Christmas at my parents'"));
        Assert.Equal(HttpStatusCode.OK, made.StatusCode);
        var away = Events(await made.Content.ReadFromJsonAsync<JsonElement>()).Single();
        Assert.Equal("away", away.GetProperty("kind").GetString());
        Assert.Equal("2026-12-20", away.GetProperty("from").GetString());
        Assert.Equal("Christmas at my parents'", away.GetProperty("note").GetString());
        var id = away.GetProperty("id").GetGuid();

        // Another Away on any of those days is refused; Not 100% stacks.
        var twice = await client.PostAsJsonAsync("/api/life", new { kind = "away", from = "2026-12-27", to = "2026-12-30", mode = "kit", equipment = new[] { "dumbbells" }, minutes = 40 });
        Assert.Equal(HttpStatusCode.Conflict, twice.StatusCode);
        Assert.Equal(LifeEvents.Overlap("away"), (await twice.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString());
        var sick = await client.PostAsJsonAsync("/api/life", new { kind = "sick", from = "2026-12-15", to = "2026-12-17", mode = "lighter" });
        Assert.Equal(HttpStatusCode.OK, sick.StatusCode);
        var list = Events(await sick.Content.ReadFromJsonAsync<JsonElement>());
        Assert.Equal(["sick", "away"], list.Select(item => item.GetProperty("kind").GetString()));

        // A change keeps the event; a bad one says why.
        var changed = await client.PutAsJsonAsync($"/api/life/{id}", Away("2026-12-19", "2026-12-27"));
        Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
        var after = Events(await changed.Content.ReadFromJsonAsync<JsonElement>()).Single(item => item.GetProperty("id").GetGuid() == id);
        Assert.Equal("2026-12-19", after.GetProperty("from").GetString());
        Assert.Equal(JsonValueKind.Null, after.GetProperty("note").ValueKind);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync($"/api/life/{id}", Away("2026-12-27", "2026-12-19"))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync($"/api/life/{id}", new { kind = "busy", from = "2026-12-15", to = "2026-12-16", mode = "short", minutes = 40 })).StatusCode);

        // I'm better ends Not 100% yesterday... begun today, it goes. Cancel takes an Away that hasn't begun.
        var sickId = list.Single(item => item.GetProperty("kind").GetString() == "sick").GetProperty("id").GetGuid();
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 16, 9, 0, 0, TimeSpan.Zero);
        var better = Events(await (await client.PostAsync($"/api/life/{sickId}/end", null)).Content.ReadFromJsonAsync<JsonElement>());
        Assert.Equal("2026-12-15", better.Single(item => item.GetProperty("kind").GetString() == "sick").GetProperty("to").GetString());
        var cancelled = Events(await (await client.PostAsync($"/api/life/{id}/end", null)).Content.ReadFromJsonAsync<JsonElement>());
        Assert.DoesNotContain(cancelled, item => item.GetProperty("kind").GetString() == "away");

        // Someone else's isn't there for them.
        using var other = factory.AsUser(TestData.NewUser("life-other"));
        Assert.Empty(Events(await other.GetFromJsonAsync<JsonElement>("/api/life")));
        Assert.Equal(HttpStatusCode.NotFound, (await other.PostAsync($"/api/life/{sickId}/end", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.DeleteAsync($"/api/life/{sickId}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.PutAsJsonAsync($"/api/life/{sickId}", new { kind = "sick", from = "2026-12-15", to = "2026-12-15", mode = "rest" })).StatusCode);

        Assert.Empty(Events(await (await client.DeleteAsync($"/api/life/{sickId}")).Content.ReadFromJsonAsync<JsonElement>()));
    }

    [Fact]
    public async Task A_week_away_keeps_weeks_on_plan_and_a_told_break_isnt_asked_about()
    {
        var start = new DateTimeOffset(2026, 10, 5, 9, 0, 0, TimeSpan.Zero);
        factory.Clock.UtcNow = start;
        using var client = factory.AsUser(TestData.NewUser("life-weeks"));
        await TestData.PutWeighIn(client, "2026-10-05", """{"kg":83.6,"timeZone":"UTC"}""");
        await TestData.PutProfile(client, TestData.Profile());
        var plan = await (await client.PutAsJsonAsync("/api/plan", new
        {
            goal = "muscle", weekdays = new[] { 0, 2, 4 }, minutes = 60, experience = "some", equipment = new[] { "gym" },
            goEasy = Array.Empty<string>(), easeIn = false, timeZone = "UTC",
        })).Content.ReadFromJsonAsync<JsonElement>();
        var ids = plan.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid()).ToArray();

        // Two weeks on plan, a week away (19 to 25 October), then another week on plan.
        var position = 0;
        foreach (var week in new[] { 0, 1, 3 })
        {
            foreach (var day in new[] { 0, 2, 4 })
            {
                var date = DateOnly.FromDateTime(start.UtcDateTime).AddDays(week * 7 + day);
                factory.Clock.UtcNow = start.AddDays(week * 7 + day);
                Assert.True((await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new { date, timeZone = "UTC", status = "done", planWorkoutId = ids[position % ids.Length], sequencePosition = position })).IsSuccessStatusCode);
                position++;
            }
        }

        factory.Clock.UtcNow = start.AddDays(25);
        async Task<int> Weeks() => (await client.GetFromJsonAsync<JsonElement>("/api/workouts/weeks?range=90d")).GetProperty("run").GetProperty("weeks").GetInt32();
        Assert.Equal(1, await Weeks());
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/life", Away("2026-10-19", "2026-10-25"))).StatusCode);
        Assert.Equal(3, await Weeks());

        // Then away 31 October to 27 November, back on the 28th: 29 days since the last workout, 28 of them told.
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/life", Away("2026-10-31", "2026-11-27", note: "Work trip"))).StatusCode);
        factory.Clock.UtcNow = new DateTimeOffset(2026, 11, 28, 9, 0, 0, TimeSpan.Zero);
        var back = (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plan").GetProperty("back");
        Assert.Equal(29, back.GetProperty("days").GetInt32());
        Assert.True(back.GetProperty("told").GetBoolean());
    }

    [Fact]
    public async Task Priority_steps_follow_the_diet_unless_switched_off()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("life-diet"));
        await TestData.PutWeighIn(client, "2026-12-14", """{"kg":83.6,"timeZone":"UTC"}""");
        var answers = new
        {
            goal = "muscle", weekdays = new[] { 0, 1, 3, 4 }, minutes = 60, experience = "some", equipment = new[] { "gym" },
            goEasy = Array.Empty<string>(), timeZone = "UTC", priorities = new[] { "group:chest" },
        };

        // Losing half a kilo a week is a cut: the steps hold.
        await TestData.PutProfile(client, TestData.Profile());
        var cut = await (await client.PutAsJsonAsync("/api/plan", answers)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Empty(cut.GetProperty("stepWeeks").EnumerateArray());
        Assert.Equal("cut", cut.GetProperty("diet").GetString());

        // Gaining: a step more.
        await TestData.PutProfile(client, TestData.Profile(goal: "gain", rateKgPerWeek: 0.25m, goalWeightKg: 88));
        var gain = (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plan");
        Assert.Equal([3, 4, 5], gain.GetProperty("stepWeeks").EnumerateArray().Select(item => item.GetInt32()));
        Assert.Equal("bulk", gain.GetProperty("diet").GetString());

        // Switched off in Your training: as planned, and Your training says so.
        var off = await client.PutAsJsonAsync("/api/profile/settings", new { training = new { minutes = 60, experience = "some", equipment = new[] { "gym" }, followDiet = false } });
        Assert.Equal(HttpStatusCode.OK, off.StatusCode);
        var plain = (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plan");
        Assert.Equal([3, 5], plain.GetProperty("stepWeeks").EnumerateArray().Select(item => item.GetInt32()));
        Assert.Equal(JsonValueKind.Null, plain.GetProperty("diet").ValueKind);
        var training = (await client.GetFromJsonAsync<JsonElement>("/api/profile")).GetProperty("profile").GetProperty("training");
        Assert.False(training.GetProperty("followDiet").GetBoolean());

        // An app from before the switch leaves it as it was.
        await client.PutAsJsonAsync("/api/profile/settings", new { training = new { minutes = 60, experience = "some", equipment = new[] { "gym" } } });
        training = (await client.GetFromJsonAsync<JsonElement>("/api/profile")).GetProperty("profile").GetProperty("training");
        Assert.False(training.GetProperty("followDiet").GetBoolean());
    }

    [Fact]
    public async Task Sore_or_hurt_swaps_the_plans_workouts_and_its_answer_ends_extends_or_keeps_it()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 15, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("life-sore"));
        await TestData.PutWeighIn(client, "2026-12-15", """{"kg":83.6,"timeZone":"UTC"}""");
        await TestData.PutProfile(client, TestData.Profile());
        await client.PutAsJsonAsync("/api/plan", new
        {
            goal = "muscle", weekdays = new[] { 0, 1, 3, 4 }, minutes = 60, experience = "some", equipment = new[] { "gym" },
            goEasy = Array.Empty<string>(), easeIn = false, timeZone = "UTC",
        });
        async Task<JsonElement> Plan() => (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plan");
        async Task<JsonElement[]> Answer(Guid id, string answer)
        {
            var response = await client.PostAsJsonAsync($"/api/life/{id}/answer", new { answer });
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            return Events(await response.Content.ReadFromJsonAsync<JsonElement>());
        }

        Assert.Empty((await Plan()).GetProperty("life").EnumerateArray());

        // Before it's saved, the sheet shows what changes: the lower days for knees, every day with dumbbells.
        var sore = new { kind = "sore", from = "2026-12-15", to = "2026-12-28", joints = new[] { "knees" }, note = "Twisted it at football" };
        var preview = await (await client.PostAsJsonAsync("/api/life/preview", sore)).Content.ReadFromJsonAsync<JsonElement>();
        var changed = preview.GetProperty("plans").EnumerateArray().Single().GetProperty("workouts").EnumerateArray().ToArray();
        Assert.Equal(2, changed.Length);
        Assert.All(changed, workout => Assert.NotEmpty(workout.GetProperty("swaps").EnumerateArray()));
        var kit = await (await client.PostAsJsonAsync("/api/life/preview", new { kind = "away", from = "2026-12-20", to = "2026-12-27", mode = "kit", equipment = new[] { "dumbbells" }, minutes = 40 })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(4, kit.GetProperty("plans")[0].GetProperty("workouts").GetArrayLength());
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync("/api/life/preview", new { kind = "sore", from = "2026-12-15", to = "2026-12-28", joints = new[] { "ears" } })).StatusCode);

        // Saved, the plan carries the swapped workouts until its last day.
        var id = Events(await (await client.PostAsJsonAsync("/api/life", sore)).Content.ReadFromJsonAsync<JsonElement>()).Single().GetProperty("id").GetGuid();
        var span = (await Plan()).GetProperty("life").EnumerateArray().Single();
        Assert.Equal(("2026-12-15", "2026-12-28"), (span.GetProperty("from").GetString(), span.GetProperty("to").GetString()));
        Assert.Equal(["knees"], span.GetProperty("joints").EnumerateArray().Select(item => item.GetString()));
        Assert.Equal(2, span.GetProperty("workouts").GetArrayLength());

        // Its question takes three answers, for a Sore or hurt only.
        var bad = await client.PostAsJsonAsync($"/api/life/{id}/answer", new { answer = "maybe" });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        Assert.Equal(LifeEvents.BadAnswer, (await bad.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString());
        var away = Events(await (await client.PostAsJsonAsync("/api/life", Away("2027-02-01", "2027-02-07"))).Content.ReadFromJsonAsync<JsonElement>())
            .Single(item => item.GetProperty("kind").GetString() == "away").GetProperty("id").GetGuid();
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/life/{away}/answer", new { answer = "yes" })).StatusCode);

        // On its last day, a week more; a week on, Go easy for good: it ends, Your training goes easy on knees, and
        // the swaps stay until the plan does too.
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 28, 9, 0, 0, TimeSpan.Zero);
        var more = (await Answer(id, "more")).Single(item => item.GetProperty("id").GetGuid() == id);
        Assert.Equal("2027-01-04", more.GetProperty("to").GetString());
        Assert.Equal(JsonValueKind.Null, more.GetProperty("answer").ValueKind);
        factory.Clock.UtcNow = new DateTimeOffset(2027, 1, 4, 9, 0, 0, TimeSpan.Zero);
        var kept = (await Answer(id, "keep")).Single(item => item.GetProperty("id").GetGuid() == id);
        Assert.Equal(("2027-01-03", "keep"), (kept.GetProperty("to").GetString(), kept.GetProperty("answer").GetString()));
        var training = (await client.GetFromJsonAsync<JsonElement>("/api/profile")).GetProperty("profile").GetProperty("training");
        Assert.Equal(["knees"], training.GetProperty("goEasy").EnumerateArray().Select(item => item.GetString()));
        var plan = await Plan();
        Assert.Equal("2027-01-04", plan.GetProperty("life").EnumerateArray().Single().GetProperty("from").GetString());
        Assert.Empty(plan.GetProperty("lifeEase").EnumerateArray());

        // Better now ends a live one early as a yes: what it swapped comes back lighter for a week.
        var shoulders = Events(await (await client.PostAsJsonAsync("/api/life", new { kind = "sore", from = "2027-01-04", to = "2027-01-17", joints = new[] { "shoulders" } })).Content.ReadFromJsonAsync<JsonElement>())
            .Single(item => item.GetProperty("joints").EnumerateArray().Any(joint => joint.GetString() == "shoulders")).GetProperty("id").GetGuid();
        factory.Clock.UtcNow = new DateTimeOffset(2027, 1, 8, 9, 0, 0, TimeSpan.Zero);
        var better = Events(await (await client.PostAsync($"/api/life/{shoulders}/end", null)).Content.ReadFromJsonAsync<JsonElement>())
            .Single(item => item.GetProperty("id").GetGuid() == shoulders);
        Assert.Equal(("2027-01-07", "yes"), (better.GetProperty("to").GetString(), better.GetProperty("answer").GetString()));
        var ease = (await Plan()).GetProperty("lifeEase").EnumerateArray().Single();
        Assert.Equal(("2027-01-08", "2027-01-14"), (ease.GetProperty("from").GetString(), ease.GetProperty("to").GetString()));
        Assert.NotEmpty(ease.GetProperty("exercises").EnumerateArray());

        // Undone (saved again as it was), it asks again on its last day.
        var undone = Events(await (await client.PutAsJsonAsync($"/api/life/{shoulders}", new { kind = "sore", from = "2027-01-04", to = "2027-01-17", joints = new[] { "shoulders" } })).Content.ReadFromJsonAsync<JsonElement>())
            .Single(item => item.GetProperty("id").GetGuid() == shoulders);
        Assert.Equal(("2027-01-17", JsonValueKind.Null), (undone.GetProperty("to").GetString(), undone.GetProperty("answer").ValueKind));
        Assert.Empty((await Plan()).GetProperty("lifeEase").EnumerateArray());

        // Someone else can't answer it.
        using var other = factory.AsUser(TestData.NewUser("life-sore-other"));
        Assert.Equal(HttpStatusCode.NotFound, (await other.PostAsJsonAsync($"/api/life/{id}/answer", new { answer = "yes" })).StatusCode);
    }
}
