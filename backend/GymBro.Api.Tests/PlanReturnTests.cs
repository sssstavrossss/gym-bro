using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

public sealed class PlanReturnRulesTests
{
    private static readonly DateOnly Today = new(2026, 12, 4);
    private static readonly EaseBackSettings Settings = TrainingNumbers.Current.EaseBack;

    [Fact]
    public void The_plan_asks_after_three_weeks_with_no_workout_when_it_was_there_for_them()
    {
        Assert.Equal(21, PlanReturns.AwayDays(Today.AddDays(-21), Today.AddDays(-60), Today, Settings));
        Assert.Null(PlanReturns.AwayDays(Today.AddDays(-20), Today.AddDays(-60), Today, Settings));
        // Never trained, or the plan made during the break: nothing to come back to.
        Assert.Null(PlanReturns.AwayDays(null, Today.AddDays(-60), Today, Settings));
        Assert.Null(PlanReturns.AwayDays(Today.AddDays(-30), Today.AddDays(-2), Today, Settings));
    }

    [Fact]
    public void An_answer_counts_for_the_break_it_was_given_in()
    {
        Assert.Equal("again", PlanReturns.ChoiceFor(Today, "again", Today.AddDays(-30)));
        Assert.Null(PlanReturns.ChoiceFor(Today.AddDays(-40), "again", Today.AddDays(-30)));
        Assert.Null(PlanReturns.ChoiceFor(null, null, Today.AddDays(-30)));
    }
}

[Collection(ApiCollection.Name)]
public sealed class PlanReturnEndpointTests(ApiFactory factory)
{
    private static readonly DateTimeOffset Start = new(2026, 10, 1, 12, 0, 0, TimeSpan.Zero);

    private static object Answers(bool? startOver = null, int[]? weekdays = null) => new
    {
        goal = "muscle",
        weekdays = weekdays ?? [0, 2, 4],
        minutes = 60,
        experience = "some",
        equipment = new[] { "gym" },
        goEasy = Array.Empty<string>(),
        easeIn = false,
        startOver,
        timeZone = "UTC",
    };

    private static Guid[] Ids(JsonElement plan) => [.. plan.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid())];

    private static async Task<JsonElement> Plan(HttpClient client) =>
        (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plan");

    private async Task<(HttpClient Client, Guid[] Ids)> AwayFromAPlan(string name)
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser(name));
        var made = await (await client.PutAsJsonAsync("/api/plan", Answers())).Content.ReadFromJsonAsync<JsonElement>();
        var ids = Ids(made);
        // Four plan workouts done, into week 2; then five weeks away.
        factory.Clock.UtcNow = Start.AddDays(6);
        for (var position = 0; position < 4; position++)
        {
            var day = DateOnly.FromDateTime(Start.UtcDateTime).AddDays(position * 2);
            Assert.True((await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new { date = day, timeZone = "UTC", status = "done", planWorkoutId = ids[position % ids.Length], sequencePosition = position })).IsSuccessStatusCode);
        }

        factory.Clock.UtcNow = Start.AddDays(6 + 35);
        return (client, ids);
    }

    [Fact]
    public async Task Up_next_asks_once_and_Start_the_block_again_begins_week_1_easing_in_until_changed()
    {
        var (client, ids) = await AwayFromAPlan("plan-return-again");
        var plan = await Plan(client);
        var back = plan.GetProperty("back");
        Assert.Equal(35, back.GetProperty("days").GetInt32());
        Assert.Equal(JsonValueKind.Null, back.GetProperty("choice").ValueKind);
        Assert.Equal(3, plan.GetProperty("lastPosition").GetInt32());

        var again = await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" });
        Assert.Equal(HttpStatusCode.OK, again.StatusCode);
        plan = await again.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("again", plan.GetProperty("back").GetProperty("choice").GetString());
        // The same workouts with new ids: the sequence starts at the first, and Ease in is on.
        Assert.Equal(JsonValueKind.Null, plan.GetProperty("lastPosition").ValueKind);
        Assert.Empty(Ids(plan).Intersect(ids));
        Assert.Equal(ids.Length, Ids(plan).Length);
        Assert.True(plan.GetProperty("easeIn").GetBoolean());

        // Change, before the first workout back: it's undone and asked again.
        var change = await client.DeleteAsync("/api/plan/return");
        Assert.Equal(HttpStatusCode.OK, change.StatusCode);
        plan = await change.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(ids, Ids(plan));
        Assert.False(plan.GetProperty("easeIn").GetBoolean());
        Assert.Equal(3, plan.GetProperty("lastPosition").GetInt32());
        Assert.Equal(JsonValueKind.Null, plan.GetProperty("back").GetProperty("choice").ValueKind);

        // Pick up where you left: nothing moves, and it isn't asked again.
        plan = await (await client.PutAsJsonAsync("/api/plan/return", new { choice = "pickup" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(ids, Ids(plan));
        Assert.Equal("pickup", (await Plan(client)).GetProperty("back").GetProperty("choice").GetString());

        // A workout back ends it.
        var today = DateOnly.FromDateTime(factory.Clock.UtcNow.UtcDateTime);
        await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new { date = today, timeZone = "UTC", status = "done", planWorkoutId = ids[1], sequencePosition = 4 });
        Assert.Equal(JsonValueKind.Null, (await Plan(client)).GetProperty("back").ValueKind);
        Assert.Equal(HttpStatusCode.Conflict, (await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync("/api/plan/return", new { choice = "later" })).StatusCode);
    }

    private static async Task<(int Block, int Week)> Done(HttpClient client, DateOnly day, Guid workoutId, int position)
    {
        var saved = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new { date = day, timeZone = "UTC", status = "done", planWorkoutId = workoutId, sequencePosition = position });
        Assert.True(saved.IsSuccessStatusCode);
        var plan = (await saved.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("plan");
        return (plan.GetProperty("block").GetInt32(), plan.GetProperty("week").GetInt32());
    }

    private DateOnly Today => DateOnly.FromDateTime(factory.Clock.UtcNow.UtcDateTime);

    [Fact]
    public async Task Start_the_block_again_begins_a_block_of_its_own()
    {
        var (client, _) = await AwayFromAPlan("plan-return-block");
        var before = await Plan(client);
        var again = await (await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" })).Content.ReadFromJsonAsync<JsonElement>();

        // Week 1, of the block after the one left: the two never share a number.
        Assert.Equal((2, 1), await Done(client, Today, Ids(again)[0], 0));
        var history = await client.GetFromJsonAsync<JsonElement>($"/api/plans/{before.GetProperty("id").GetGuid()}/history");
        var blocks = history.GetProperty("blocks").EnumerateArray().ToList();
        Assert.Equal([(1, 4), (2, 1)], blocks.Select(item => (item.GetProperty("block").GetInt32(), item.GetProperty("done").GetInt32())));
    }

    [Fact]
    public async Task Undoing_Start_the_block_again_after_changing_the_days_carries_on_from_the_week_it_was_in()
    {
        var (client, ids) = await AwayFromAPlan("plan-return-days");
        Assert.True((await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" })).IsSuccessStatusCode);
        Assert.True((await client.PutAsJsonAsync("/api/plan", Answers(weekdays: [0, 3]))).IsSuccessStatusCode);
        var undone = await client.DeleteAsync("/api/plan/return");
        Assert.True(undone.IsSuccessStatusCode);
        Assert.Equal(ids, Ids(await undone.Content.ReadFromJsonAsync<JsonElement>()));

        // One of week 2's three was done before the break. At two a week, one more ends it.
        Assert.Equal((1, 2), await Done(client, Today, ids[0], 4));
        Assert.Equal((1, 3), await Done(client, Today, ids[1], 5));
    }

    [Fact]
    public async Task Undoing_Start_the_block_again_keeps_a_lighter_week_already_done()
    {
        var (client, ids) = await AwayFromAPlan("plan-return-lighter");
        // Back at place 4: Go lighter there, the week done and a workout after it. Then five weeks away again.
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync("/api/plan/lighter", new { position = 4 })).StatusCode);
        for (var position = 4; position < 8; position++)
        {
            Assert.Equal(position < 7 ? (1, 2) : (2, 1), await Done(client, Today, ids[position % ids.Length], position));
        }

        factory.Clock.UtcNow = factory.Clock.UtcNow.AddDays(35);
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.DeleteAsync("/api/plan/return")).StatusCode);

        Assert.Equal((2, 1), await Done(client, Today, ids[8 % ids.Length], 8));
    }

    [Fact]
    public async Task Undoing_Start_the_block_again_takes_a_lighter_week_asked_for_since_with_it()
    {
        var (client, ids) = await AwayFromAPlan("plan-return-lighter-since");
        var again = await (await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" })).Content.ReadFromJsonAsync<JsonElement>();
        var lighter = await (await client.PutAsJsonAsync("/api/plan/lighter", new { position = 0 })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal([0], TestData.LighterPlaces(lighter));

        var plan = await (await client.DeleteAsync("/api/plan/return")).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Empty(TestData.LighterPlaces(plan));
        var history = await client.GetFromJsonAsync<JsonElement>($"/api/plans/{again.GetProperty("id").GetGuid()}/history");
        Assert.DoesNotContain("lighter", history.GetProperty("events").EnumerateArray().Select(item => item.GetProperty("kind").GetString()));
        Assert.Equal((1, 2), await Done(client, Today, ids[4 % ids.Length], 4));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_workout_skipped_after_Start_the_block_again_counts_in_no_block_once_that_changes(bool again)
    {
        var (client, ids) = await AwayFromAPlan($"plan-return-skip-{again}");
        async Task<JsonElement> StartAgain() =>
            await (await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" })).Content.ReadFromJsonAsync<JsonElement>();
        var plan = await StartAgain();
        var skipped = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new { date = Today, timeZone = "UTC", status = "skipped", planWorkoutId = Ids(plan)[0], sequencePosition = 0 });
        Assert.True(skipped.IsSuccessStatusCode);

        async Task<(int, int, int)[]> Blocks() =>
        [
            .. (await client.GetFromJsonAsync<JsonElement>($"/api/plans/{plan.GetProperty("id").GetGuid()}/history")).GetProperty("blocks").EnumerateArray()
                .Select(item => (item.GetProperty("block").GetInt32(), item.GetProperty("done").GetInt32(), item.GetProperty("skipped").GetInt32())),
        ];
        Assert.Equal([(1, 4, 0), (2, 0, 1)], await Blocks());

        if (again)
        {
            // Answered the same way again: still the block after the one left.
            plan = await StartAgain();
            Assert.Equal((2, 1), await Done(client, Today, Ids(plan)[0], 0));
            Assert.Equal([(1, 4, 0), (2, 1, 0)], await Blocks());
            return;
        }

        // Changed: the block left goes on, with no block after it.
        Assert.Equal(HttpStatusCode.OK, (await client.DeleteAsync("/api/plan/return")).StatusCode);
        Assert.Equal([(1, 4, 0)], await Blocks());
        Assert.Equal((1, 2), await Done(client, Today, ids[4 % ids.Length], 4));
        Assert.Equal([(1, 5, 0)], await Blocks());
    }

    [Fact]
    public async Task Make_a_new_plan_starts_over_from_today_even_with_the_same_answers()
    {
        var (client, ids) = await AwayFromAPlan("plan-return-new");
        var before = (await Plan(client)).GetProperty("id").GetGuid();
        var made = await client.PutAsJsonAsync("/api/plan", Answers(startOver: true));
        // A new plan: the one so far ends, replaced, and stays under Past plans with its workouts.
        Assert.Equal(HttpStatusCode.Created, made.StatusCode);
        var plan = await made.Content.ReadFromJsonAsync<JsonElement>();
        Assert.NotEqual(before, plan.GetProperty("id").GetGuid());
        Assert.Equal(1, plan.GetProperty("version").GetInt32());
        var past = Assert.Single((await client.GetFromJsonAsync<JsonElement>("/api/plans/past")).EnumerateArray());
        Assert.Equal(before, past.GetProperty("id").GetGuid());
        Assert.Equal("replaced", past.GetProperty("endReason").GetString());
        Assert.Equal(4, past.GetProperty("done").GetInt32());
        Assert.Empty(Ids(plan).Intersect(ids));
        Assert.Equal(JsonValueKind.Null, plan.GetProperty("lastPosition").ValueKind);
        Assert.Equal(DateOnly.FromDateTime(factory.Clock.UtcNow.UtcDateTime), DateOnly.Parse(plan.GetProperty("startDate").GetString()!));
        // Made during the break: nothing to ask.
        Assert.Equal(JsonValueKind.Null, plan.GetProperty("back").ValueKind);
    }
}
