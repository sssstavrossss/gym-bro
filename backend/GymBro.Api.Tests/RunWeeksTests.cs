using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>A written Cardio plan's weeks (docs/training.md → The plan library → Weeks).</summary>
public sealed class RunWeeksTests
{
    private const int Hard = 10;
    private static readonly DateOnly Monday = new(2026, 12, 14);

    private static WrittenPlan Plan(string id) => PlanLibrary.Find(id) ?? throw new InvalidOperationException(id);

    /// <summary>Sessions a day apart from Monday, in order: done unless skipped, Hard when asked.</summary>
    private static List<RunSession> Sessions(int count, int per = 3, ISet<int>? skipped = null, ISet<int>? hard = null) =>
        [.. Enumerable.Range(0, count).Select(at => new RunSession(at, Monday.AddDays(at), !(skipped?.Contains(at) ?? false), hard?.Contains(at) ?? false ? Hard : 5, per))];

    [Fact]
    public void Each_week_is_what_it_says_with_the_warm_up()
    {
        var start = Plan("start-running");
        Assert.Equal((5, "10k-base"), (start.WarmUp, start.Next));
        var weeks = RunWeeks.Targets(start, 0)!;
        Assert.Equal(9, weeks.Count);
        // 8 × (1 min run, 2 min walk) after 5 minutes of brisk walking.
        Assert.Equal(new RunTarget(29, 8, 1m, 2m, null, 5), weeks[0]);
        Assert.Equal(new RunTarget(32, 6, 3m, 1.5m, null, 5), weeks[2]);
        Assert.Equal(new RunTarget(35, WarmUp: 5), weeks[8]);

        // 10K base: three runs a week, the third the long one; weeks 4 and 8 are easier, and week 8 ends on 10 km.
        var tenK = Plan("10k-base");
        Assert.Equal(8, RunWeeks.Targets(tenK, 0)!.Count);
        Assert.Equal([40, 45, 50, 40, 55, 60, 65, 65], RunWeeks.Targets(tenK, 2)!.Select(week => week.Minutes));
        Assert.Equal([4, 8], RunWeeks.Targets(tenK, 0)!.Select((week, at) => (week, at)).Where(item => item.week.Easier).Select(item => item.at + 1));
        Assert.Equal(10m, RunWeeks.Targets(tenK, 2)![7].Km);

        // Only written Cardio plans have weeks.
        Assert.All(PlanLibrary.Plans, plan => Assert.Equal(plan.Kind == PlanKinds.Cardio, RunWeeks.Targets(plan, 0) is not null));
    }

    [Fact]
    public void The_weeks_wait_for_you_skipped_ones_dont_count()
    {
        // Two done, one skipped: still week 1.
        var (state, log) = RunWeeks.Walk(9, 3, Sessions(3, skipped: new HashSet<int> { 1 }), [], Hard);
        Assert.Equal((1, 2, 3, false), (state.Week, state.Done, state.Per, state.Again));
        Assert.Empty(log);

        // The third done, days later: week 2.
        (state, log) = RunWeeks.Walk(9, 3, Sessions(4, skipped: new HashSet<int> { 1 }), [], Hard);
        Assert.Equal((2, 0), (state.Week, state.Done));
        Assert.Equal([new RunWeekDone(1, Monday.AddDays(3), 3, 0, false)], log);
        Assert.Null(state.Hard);
    }

    [Fact]
    public void A_week_that_felt_Hard_is_offered_again_until_the_next_session()
    {
        var (state, log) = RunWeeks.Walk(9, 3, Sessions(3, hard: new HashSet<int> { 2 }), [], Hard);
        Assert.Equal((2, 1), (state.Week, state.Hard));
        Assert.Equal(1, log[0].Hard);

        // A session of week 2 done: the offer is gone.
        (state, _) = RunWeeks.Walk(9, 3, Sessions(4, hard: new HashSet<int> { 2 }), [], Hard);
        Assert.Equal((2, 1, (int?)null), (state.Week, state.Done, state.Hard));

        // Repeated: week 1 again from the next session, and it's logged as a repeat once done.
        (state, _) = RunWeeks.Walk(9, 3, Sessions(3, hard: new HashSet<int> { 2 }), [new RunAgain(3, 1)], Hard);
        Assert.Equal((1, 0, true, (int?)null), (state.Week, state.Done, state.Again, state.Hard));
        (state, log) = RunWeeks.Walk(9, 3, Sessions(6, hard: new HashSet<int> { 2 }), [new RunAgain(3, 1)], Hard);
        Assert.Equal((2, false), (state.Week, state.Again));
        Assert.Equal([1, 1], log.Select(week => week.Week));
        Assert.True(log[1].Again);

        // Only this week or the one before can be repeated.
        Assert.True(RunWeeks.CanRepeat(state, 2));
        Assert.True(RunWeeks.CanRepeat(state, 1));
        Assert.False(RunWeeks.CanRepeat(state, 3));
        Assert.False(RunWeeks.CanRepeat(state with { Week = 4 }, 2));
    }

    [Fact]
    public void After_the_last_week_it_keeps_going()
    {
        var (state, log) = RunWeeks.Walk(2, 2, Sessions(4, per: 2), [], Hard);
        Assert.Equal((2, 0, true), (state.Week, state.Done, state.Again));
        Assert.Equal(Monday.AddDays(3), state.Finished);
        Assert.Equal(2, log.Count);

        // More runs repeat the last week: the day it was first done stays, and the log doesn't grow.
        (state, log) = RunWeeks.Walk(2, 2, Sessions(7, per: 2), [], Hard);
        Assert.Equal((2, 1, Monday.AddDays(3)), (state.Week, state.Done, state.Finished));
        Assert.Equal(2, log.Count);

        // A Hard last week isn't offered again: it repeats anyway.
        (state, _) = RunWeeks.Walk(2, 2, Sessions(4, per: 2, hard: new HashSet<int> { 3 }), [], Hard);
        Assert.Null(state.Hard);
    }

    [Fact]
    public void A_week_counts_the_days_its_plan_had_then()
    {
        // Three a week, then two: the first week took three, the second two.
        List<RunSession> sessions = [.. Sessions(3, per: 3), .. Sessions(5, per: 2).Skip(3)];
        var (state, log) = RunWeeks.Walk(9, 2, sessions, [], Hard);
        Assert.Equal((3, 0), (state.Week, state.Done));
        Assert.Equal([3, 2], log.Select(week => week.Sessions));

        // Two done of a three-day week, now two days: that week is done.
        (state, _) = RunWeeks.Walk(9, 2, Sessions(2, per: 3), [], Hard);
        Assert.Equal((2, 0), (state.Week, state.Done));
    }

    [Fact]
    public void Edit_plan_keeps_the_weeks_unless_a_workout_gets_its_own_time()
    {
        var weeks = RunWeeks.Targets(Plan("10k-base"), 0);
        var easy = new PlanWorkout(Guid.NewGuid(), "Easy run", 30, [], SessionMinutes: 30, Weeks: weeks);
        var steady = new PlanWorkout(Guid.NewGuid(), "Steady run", 30, [], SessionMinutes: 30, Weeks: weeks);

        var after = RunWeeks.Kept([easy, steady], [
            easy with { Name = "Easy jog" },
            steady with { Minutes = 40, SessionMinutes = 40 },
            new PlanWorkout(Guid.NewGuid(), "easy run", 30, [], SessionMinutes: 30),
            new PlanWorkout(Guid.NewGuid(), "Steady run", 45, [], SessionMinutes: 45),
        ]);
        Assert.Equal([true, false, true, false], after.Select(item => item.Weeks is not null));
    }
}

/// <summary>The weeks through the endpoints: Up next's place, Repeat week and its Undo, Keep it up, Plan history.</summary>
[Collection(ApiCollection.Name)]
public sealed class RunWeeksEndpointTests(ApiFactory factory)
{
    private static readonly DateOnly Monday = new(2026, 12, 14);

    private static async Task<JsonElement> Cardio(HttpClient client) =>
        (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans").EnumerateArray().First(plan => plan.GetProperty("kind").GetString() == "cardio");

    private static (int Week, int Done, int Per, bool Again, int? Hard) Where(JsonElement plan)
    {
        var weeks = plan.GetProperty("weeks");
        return (weeks.GetProperty("week").GetInt32(), weeks.GetProperty("done").GetInt32(), weeks.GetProperty("per").GetInt32(),
            weeks.GetProperty("again").GetBoolean(), weeks.GetProperty("hard").ValueKind == JsonValueKind.Null ? null : weeks.GetProperty("hard").GetInt32());
    }

    private static async Task<JsonElement> Ok(HttpResponseMessage response)
    {
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    [Fact]
    public async Task Start_running_follows_its_weeks()
    {
        factory.Clock.UtcNow = new DateTimeOffset(Monday.ToDateTime(new TimeOnly(8, 0)), TimeSpan.Zero);
        var client = factory.AsUser(TestData.NewUser("run-weeks"));
        var plan = await Ok(await client.PostAsJsonAsync("/api/plans/library/start-running", new { weekdays = new[] { 0, 2, 4 } }));
        var id = plan.GetProperty("id").GetGuid();
        var ids = plan.GetProperty("workouts").EnumerateArray().Select(workout => workout.GetProperty("id").GetGuid()).ToList();
        Assert.Equal((1, 0, 3, false, (int?)null), Where(plan));
        Assert.Equal((9, "10k-base"), (plan.GetProperty("weeks").GetProperty("of").GetInt32(), plan.GetProperty("weeks").GetProperty("next").GetString()));
        var third = plan.GetProperty("workouts")[0].GetProperty("weeks")[2];
        Assert.Equal((32, 6, 5), (third.GetProperty("minutes").GetInt32(), third.GetProperty("reps").GetInt32(), third.GetProperty("warmUp").GetInt32()));

        var position = 0;
        async Task<Guid> Log(string status = "done", int effort = 5)
        {
            var workout = Guid.NewGuid();
            var day = Monday.AddDays(position);
            factory.Clock.UtcNow = new DateTimeOffset(day.ToDateTime(new TimeOnly(19, 0)), TimeSpan.Zero);
            await Ok(await client.PutAsJsonAsync($"/api/workouts/{workout}", new
            {
                date = day,
                timeZone = "UTC",
                status,
                effort = status == "done" ? effort : (int?)null,
                planWorkoutId = ids[position % ids.Count],
                sequencePosition = position++,
            }));
            return workout;
        }

        // A skipped one doesn't count: the week waits. The plan says which ones it counted.
        var first = await Log();
        await Log("skipped");
        var second = await Log();
        plan = await Cardio(client);
        Assert.Equal((1, 2, 3, false, (int?)null), Where(plan));
        Assert.Equal(new[] { first, second }.Order(), plan.GetProperty("weeks").GetProperty("counted").EnumerateArray().Select(item => item.GetGuid()).Order());

        // Done, the last one Hard: week 2, with week 1 offered again.
        await Log(effort: 10);
        Assert.Equal((2, 0, 3, false, (int?)1), Where(await Cardio(client)));

        // Not two weeks on, nor a plan that isn't theirs, nor one without weeks.
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/plans/{id}/weeks/again", new { week = 3 })).StatusCode);
        var other = factory.AsUser(TestData.NewUser("run-weeks-other"));
        Assert.Equal(HttpStatusCode.NotFound, (await other.PostAsJsonAsync($"/api/plans/{id}/weeks/again", new { week = 1 })).StatusCode);
        var gym = await Ok(await client.PostAsJsonAsync("/api/plans/library/first-steps", new { weekdays = new[] { 1, 3 } }));
        Assert.Equal(JsonValueKind.Null, gym.GetProperty("weeks").ValueKind);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/plans/{gym.GetProperty("id").GetGuid()}/weeks/again", new { week = 1 })).StatusCode);

        // Repeat week 1, changed to week 2, then undone: back where it was. Nothing left to undo after.
        Assert.Equal((1, 0, 3, true, (int?)null), Where(await Ok(await client.PostAsJsonAsync($"/api/plans/{id}/weeks/again", new { week = 1 }))));
        Assert.Equal((2, 0, 3, true, (int?)null), Where(await Ok(await client.PostAsJsonAsync($"/api/plans/{id}/weeks/again", new { week = 2 }))));
        Assert.Equal((2, 0, 3, false, (int?)1), Where(await Ok(await client.DeleteAsync($"/api/plans/{id}/weeks/again"))));
        Assert.Equal(HttpStatusCode.Conflict, (await client.DeleteAsync($"/api/plans/{id}/weeks/again")).StatusCode);

        // Repeated after all; a workout done, and it can't be undone.
        await Ok(await client.PostAsJsonAsync($"/api/plans/{id}/weeks/again", new { week = 1 }));
        await Log();
        Assert.Equal((1, 1, 3, true, (int?)null), Where(await Cardio(client)));
        Assert.Equal(HttpStatusCode.Conflict, (await client.DeleteAsync($"/api/plans/{id}/weeks/again")).StatusCode);

        // Keep it up waits for the last week.
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsync($"/api/plans/{id}/weeks/keep", null)).StatusCode);

        // Plan history lists the weeks done.
        await Log();
        await Log();
        var history = await client.GetFromJsonAsync<JsonElement>($"/api/plans/{id}/history");
        Assert.Equal([(1, false), (1, true)], history.GetProperty("weeks").EnumerateArray().Select(week => (week.GetProperty("week").GetInt32(), week.GetProperty("again").GetBoolean())));

        // Edit plan: one workout given its own time stops its weeks; the others keep theirs.
        plan = await Cardio(client);
        var workouts = plan.GetProperty("workouts").EnumerateArray().ToList();
        var edited = await Ok(await client.PutAsJsonAsync("/api/plan", new
        {
            planId = id,
            kind = "cardio",
            name = plan.GetProperty("name").GetString(),
            weekdays = new[] { 0, 2, 4 },
            log = "session",
            workouts = workouts.Select((workout, at) => new { id = workout.GetProperty("id").GetGuid(), name = workout.GetProperty("name").GetString(), minutes = at == 2 ? 40 : 30 }),
            timeZone = "UTC",
        }));
        Assert.Equal([true, true, false], edited.GetProperty("workouts").EnumerateArray().Select(workout => workout.TryGetProperty("weeks", out var weeks) && weeks.ValueKind == JsonValueKind.Array));
        Assert.Equal((2, 0, 3, false, (int?)null), Where(edited));
    }

    [Fact]
    public async Task After_the_last_week_What_next_until_Keep_it_up()
    {
        factory.Clock.UtcNow = new DateTimeOffset(Monday.ToDateTime(new TimeOnly(8, 0)), TimeSpan.Zero);
        var client = factory.AsUser(TestData.NewUser("run-weeks-done"));
        var plan = await Ok(await client.PostAsJsonAsync("/api/plans/library/10k-base", new { weekdays = new[] { 0 } }));
        var id = plan.GetProperty("id").GetGuid();
        var workout = plan.GetProperty("workouts")[0].GetProperty("id").GetGuid();
        for (var position = 0; position < 8; position++)
        {
            var day = Monday.AddDays(position * 7);
            factory.Clock.UtcNow = new DateTimeOffset(day.ToDateTime(new TimeOnly(19, 0)), TimeSpan.Zero);
            await Ok(await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new { date = day, timeZone = "UTC", status = "done", effort = 5, planWorkoutId = workout, sequencePosition = position }));
        }

        var weeks = (await Cardio(client)).GetProperty("weeks");
        Assert.Equal((8, 8, true, false), (weeks.GetProperty("week").GetInt32(), weeks.GetProperty("of").GetInt32(), weeks.GetProperty("again").GetBoolean(), weeks.GetProperty("kept").GetBoolean()));
        Assert.Equal(Monday.AddDays(49), DateOnly.Parse(weeks.GetProperty("finished").GetString()!));
        Assert.Equal(JsonValueKind.Null, weeks.GetProperty("next").ValueKind);

        // Keep it up puts What next away; asked twice, it's still the one event.
        weeks = (await Ok(await client.PostAsync($"/api/plans/{id}/weeks/keep", null))).GetProperty("weeks");
        Assert.True(weeks.GetProperty("kept").GetBoolean());
        await Ok(await client.PostAsync($"/api/plans/{id}/weeks/keep", null));
        var history = await client.GetFromJsonAsync<JsonElement>($"/api/plans/{id}/history");
        Assert.Single(history.GetProperty("events").EnumerateArray(), item => item.GetProperty("kind").GetString() == RunWeekEvents.Kept);
        Assert.Equal(8, history.GetProperty("weeks").GetArrayLength());
    }
}
