using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using GymBro.Api.Data;
using GymBro.Api.Data.Migrations;
using GymBro.Api.Training;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace GymBro.Api.Tests;

public sealed class PlanRecordRulesTests
{
    /// <summary>shared/plan-blocks.cases.json, which the app's blockAt (lib/plan.ts) is checked against too.</summary>
    private sealed record BlockCases(IReadOnlyList<BlockCase> Cases)
    {
        public static IReadOnlyList<BlockCase> Read() => JsonSerializer.Deserialize<BlockCases>(
            File.ReadAllText(Path.Combine(WorkoutNumbersTests.RepoRoot(), "shared", "plan-blocks.cases.json")), JsonSerializerOptions.Web)!.Cases;
    }

    /// <summary>shared/plan-turns.cases.json, which the app's lib/turns.ts is checked against too.</summary>
    private sealed record TurnCases(IReadOnlyList<TurnCase> Cases)
    {
        public static IReadOnlyList<TurnCase> Read() => JsonSerializer.Deserialize<TurnCases>(
            File.ReadAllText(Path.Combine(WorkoutNumbersTests.RepoRoot(), "shared", "plan-turns.cases.json")), JsonSerializerOptions.Web)!.Cases;
    }

    private sealed record TurnCase(string About, string[][] Lists, string[] Done, string[] Comes, int[]? Edits = null);

    private sealed record BlockCase(string About, int Days, JsonElement[][] At, int[]? LighterPlaces = null, int BlocksBefore = 0, PastDays[]? PastDays = null);

    public static TheoryData<string> BlockCaseNames() => [.. BlockCases.Read().Select(row => row.About)];

    [Theory]
    [MemberData(nameof(BlockCaseNames))]
    public void Block_and_week_follow_the_shared_cases(string about)
    {
        var row = BlockCases.Read().Single(item => item.About == about);
        var count = new BlockCount(row.Days, 6, row.LighterPlaces ?? [], row.BlocksBefore, row.PastDays ?? []);

        Assert.All(row.At, at => Assert.Equal(
            (at[0].GetInt32(), new BlockWeek(at[1].GetInt32(), at[2].GetInt32(), at[3].GetBoolean())),
            (at[0].GetInt32(), PlanRecord.BlockAt(at[0].GetInt32(), count))));
    }

    public static TheoryData<string> TurnCaseNames() => [.. TurnCases.Read().Select(row => row.About)];

    [Theory]
    [MemberData(nameof(TurnCaseNames))]
    public void The_workouts_take_turns_as_the_shared_cases_say(string about)
    {
        var row = TurnCases.Read().Single(item => item.About == about);
        var ids = new[] { "A", "B", "C", "D", "E", "Z" }.ToDictionary(name => name, _ => Guid.NewGuid());
        var names = ids.ToDictionary(pair => pair.Value, pair => pair.Key);
        // The order after each edit, as a save keeps it.
        var orders = new List<IReadOnlyList<Guid>>();
        Guid[] has = [];
        foreach (var list in row.Lists)
        {
            has = [.. list.Where(name => !name.EndsWith(" gone")).Select(name => ids[name])];
            var kept = PlanTurns.Kept(has, orders.LastOrDefault() ?? [], [.. list.Select(name => ids[name.Replace(" gone", "")])]);
            orders.Add(kept.Length > 0 ? kept : has);
        }

        PlanOrder Order(IReadOnlyList<Guid> turns) => new(turns, new Dictionary<Guid, string>());
        var turns = PlanTurns.Of(Order(orders[^1]), row.Done.Select((item, place) =>
        {
            var order = row.Edits is { } edits ? Order(orders[edits.Count(done => done <= place)]) : null;
            return item.Split(" for ") is [var workout, var turn] ? new TurnTaken(place, ids[workout], ids[turn], order) : new TurnTaken(place, ids[item], Order: order);
        }));

        Assert.Equal(row.Done.Length, (turns.LastPosition ?? -1) + 1);
        Assert.Equal(row.Comes, turns.Coming(has).Take(row.Comes.Length).Select(id => names[id]));
    }

    /// <summary>
    /// Whatever order the days change and lighter weeks come in, the next workout keeps its block and week, and the
    /// ones done stay where they were.
    /// </summary>
    [Fact]
    public void Changing_the_days_never_moves_a_workout_to_another_block()
    {
        for (var seed = 0; seed < 300; seed++)
        {
            var random = new Random(seed);
            var count = new BlockCount(random.Next(1, 8), 6, [], random.Next(0, 3), []);
            var stamps = new List<BlockWeek>();
            for (var step = 0; step < 120; step++)
            {
                var next = PlanRecord.BlockAt(stamps.Count, count);
                switch (random.Next(8))
                {
                    case 0:
                        var days = random.Next(1, 8);
                        count = count with { PastDays = PlanRecord.Changed(count.PastDays, stamps.Count, count.Days, days), Days = days };
                        Assert.Equal((seed, step, next), (seed, step, PlanRecord.BlockAt(stamps.Count, count)));
                        break;
                    case 1 when !next.Early:
                        count = count with { LighterPlaces = [.. count.LighterPlaces, stamps.Count] };
                        Assert.Equal((seed, step, next with { Early = true }), (seed, step, PlanRecord.BlockAt(stamps.Count, count)));
                        break;
                    default:
                        stamps.Add(next);
                        break;
                }
            }

            Assert.Equal(stamps, stamps.Select((_, at) => PlanRecord.BlockAt(at, count)));
            Assert.Equal(stamps.Select(at => (at.Block, at.Week)).Order(), stamps.Select(at => (at.Block, at.Week)));
        }
    }

    [Fact]
    public void Kinds_follow_the_split()
    {
        Assert.Equal(PlanKinds.Hybrid, PlanKinds.Of(Splits.Hyrox));
        Assert.Equal(PlanKinds.Gym, PlanKinds.Of(Splits.UpperLower));
        Assert.Equal(PlanSources.Own, PlanSources.Of(Splits.Custom));
        Assert.Equal(PlanSources.Built, PlanSources.Of(Splits.FullBody));
    }
}

[Collection(ApiCollection.Name)]
public sealed class PlanRecordEndpointTests(ApiFactory factory)
{
    private static readonly DateTimeOffset Start = new(2026, 11, 25, 12, 0, 0, TimeSpan.Zero);
    private static readonly DateOnly Today = new(2026, 11, 25);

    private static object Answers(int minutes = 60, bool? lighterWeek = null) => new
    {
        lighterWeek,
        goal = "muscle",
        weekdays = new[] { 0, 2, 4, 6 },
        minutes,
        experience = "some",
        equipment = new[] { "gym" },
        goEasy = Array.Empty<string>(),
        timeZone = "UTC",
    };

    private static Guid[] Ids(JsonElement plan) => [.. plan.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid())];

    private static async Task<JsonElement> History(HttpClient client, Guid id) => await client.GetFromJsonAsync<JsonElement>($"/api/plans/{id}/history");

    private static async Task<JsonElement> Done(HttpClient client, DateOnly day, Guid workoutId, int position, Guid? id = null, Guid? turnId = null)
    {
        var response = await client.PutAsJsonAsync($"/api/workouts/{id ?? Guid.NewGuid()}", new { date = day, timeZone = "UTC", status = "done", planWorkoutId = workoutId, sequencePosition = position, planTurnId = turnId });
        Assert.True(response.IsSuccessStatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    [Fact]
    public async Task Every_change_is_a_version_and_a_save_that_changes_nothing_isnt()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-record-versions"));
        var made = await (await client.PutAsJsonAsync("/api/plan", Answers())).Content.ReadFromJsonAsync<JsonElement>();
        var id = made.GetProperty("id").GetGuid();
        Assert.Equal(1, made.GetProperty("version").GetInt32());
        Assert.Equal("gym", made.GetProperty("kind").GetString());
        Assert.Equal("sets", made.GetProperty("log").GetString());
        Assert.Equal("built", made.GetProperty("source").GetString());

        // The same answers again: nothing changed, no version.
        Assert.Equal(1, (await (await client.PutAsJsonAsync("/api/plan", Answers())).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("version").GetInt32());

        // Two workouts done, then the minutes change: version 2 from the next place, never used yet.
        var ids = Ids(made);
        factory.Clock.UtcNow = Start.AddDays(14);
        await Done(client, Today, ids[0], 0);
        await Done(client, Today.AddDays(2), ids[1], 1);
        var longer = await (await client.PutAsJsonAsync("/api/plan", Answers(minutes: 75))).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(2, longer.GetProperty("version").GetInt32());

        // A workout changed by hand: version 3, naming it.
        var edit = new { name = "Push day", exercises = new[] { new { exerciseId = "barbell-bench-press-medium-grip", sets = 3, repMin = 6, repMax = 10, restSeconds = 120 } } };
        Assert.Equal(3, (await (await client.PutAsJsonAsync($"/api/plan/workouts/{ids[2]}", edit)).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("version").GetInt32());

        var history = await History(client, id);
        var versions = history.GetProperty("versions").EnumerateArray().ToList();
        Assert.Equal(new string?[] { "started", "answers", "workout" }, versions.Select(item => item.GetProperty("reason").GetString()));
        Assert.Equal(new[] { 0, 2, 2 }, versions.Select(item => item.GetProperty("fromPosition").GetInt32()));
        Assert.Equal(60, versions[0].GetProperty("content").GetProperty("minutes").GetInt32());
        Assert.Equal(75, versions[1].GetProperty("content").GetProperty("minutes").GetInt32());
        Assert.Equal(ids[2], versions[2].GetProperty("workoutId").GetGuid());
        Assert.Equal("Push day", versions[2].GetProperty("content").GetProperty("workouts")[2].GetProperty("name").GetString());
        // The lighter week switched is a change too.
        Assert.Equal(4, (await (await client.PutAsJsonAsync("/api/plan", Answers(minutes: 75, lighterWeek: false))).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("version").GetInt32());
    }

    [Theory]
    [InlineData(null)]
    [InlineData("custom")]
    [InlineData("hyrox")]
    public async Task A_version_backfilled_by_the_migration_reads_as_the_plan_so_the_next_save_adds_none(string? split)
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser($"plan-record-backfill-{split}"));
        var body = split is null ? Answers() : new
        {
            goal = split == "hyrox" ? "hyrox" : "muscle",
            weekdays = new[] { 0, 2, 4 },
            minutes = 60,
            experience = "some",
            equipment = new[] { "gym" },
            goEasy = Array.Empty<string>(),
            split,
            timeZone = "UTC",
        };
        var made = await client.PutAsJsonAsync("/api/plan", body);
        Assert.Equal(HttpStatusCode.Created, made.StatusCode);
        var id = (await made.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            await db.TrainingPlanVersions.Where(row => row.PlanId == id).ExecuteDeleteAsync();
            await db.Database.ExecuteSqlRawAsync(AddPlanRecord.VersionsSql + " WHERE p.id = {0}", id);
        }

        var again = await (await client.PutAsJsonAsync("/api/plan", body)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, again.GetProperty("version").GetInt32());
    }

    [Fact]
    public async Task A_workout_keeps_the_plan_version_block_and_week_it_was_done_in()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-record-stamps"));
        var made = await (await client.PutAsJsonAsync("/api/plan", Answers())).Content.ReadFromJsonAsync<JsonElement>();
        var planId = made.GetProperty("id").GetGuid();
        var ids = Ids(made);
        factory.Clock.UtcNow = Start.AddDays(14);

        var first = await Done(client, Today, ids[0], 0);
        var stamp = first.GetProperty("plan");
        Assert.Equal(planId, stamp.GetProperty("id").GetGuid());
        Assert.Equal(1, stamp.GetProperty("version").GetInt32());
        Assert.Equal(1, stamp.GetProperty("block").GetInt32());
        Assert.Equal(1, stamp.GetProperty("week").GetInt32());

        // Four a week: the fifth is week 2.
        var fifth = await Done(client, Today.AddDays(8), ids[0], 4);
        Assert.Equal(2, fifth.GetProperty("plan").GetProperty("week").GetInt32());

        // The plan changes; the first workout saved again keeps what it was done with.
        await client.PutAsJsonAsync("/api/plan", Answers(minutes: 75));
        var again = await Done(client, Today, ids[0], 0, first.GetProperty("id").GetGuid());
        Assert.Equal(1, again.GetProperty("plan").GetProperty("version").GetInt32());
        // A new one is stamped with the version it's done with.
        Assert.Equal(2, (await Done(client, Today.AddDays(10), ids[1], 5)).GetProperty("plan").GetProperty("version").GetInt32());

        // Not from a plan: no stamp. In the history list too.
        var free = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new { date = Today, timeZone = "UTC", status = "done" });
        Assert.Equal(JsonValueKind.Null, (await free.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("plan").ValueKind);

        var history = await History(client, planId);
        Assert.Equal(3, history.GetProperty("sessions").GetArrayLength());
        var block = Assert.Single(history.GetProperty("blocks").EnumerateArray());
        Assert.Equal(1, block.GetProperty("block").GetInt32());
        Assert.Equal(3, block.GetProperty("done").GetInt32());
        Assert.Equal(Today, DateOnly.Parse(block.GetProperty("from").GetString()!));
        Assert.Equal(Today.AddDays(10), DateOnly.Parse(block.GetProperty("to").GetString()!));
    }

    [Fact]
    public async Task Ending_keeps_the_plan_under_Past_plans_to_use_again_or_delete()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-record-past"));
        var made = await (await client.PutAsJsonAsync("/api/plan", Answers())).Content.ReadFromJsonAsync<JsonElement>();
        var planId = made.GetProperty("id").GetGuid();
        var ids = Ids(made);
        var workout = (await Done(client, Today, ids[0], 0)).GetProperty("id").GetGuid();
        Assert.Empty((await client.GetFromJsonAsync<JsonElement>("/api/plans/past")).EnumerateArray());
        // Only a past plan can be used again or deleted.
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsync($"/api/plans/{planId}/again", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await client.DeleteAsync($"/api/plans/{planId}")).StatusCode);

        factory.Clock.UtcNow = Start.AddDays(3);
        Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync("/api/plan")).StatusCode);
        Assert.Equal(JsonValueKind.Null, (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plan").ValueKind);
        var past = Assert.Single((await client.GetFromJsonAsync<JsonElement>("/api/plans/past")).EnumerateArray());
        Assert.Equal(planId, past.GetProperty("id").GetGuid());
        Assert.Equal("stopped", past.GetProperty("endReason").GetString());
        Assert.Equal(Today.AddDays(3), DateOnly.Parse(past.GetProperty("endedOn").GetString()!));
        Assert.Equal(1, past.GetProperty("done").GetInt32());
        Assert.Equal(1, past.GetProperty("versions").GetInt32());

        var history = await History(client, planId);
        Assert.Equal("ended", history.GetProperty("status").GetString());
        Assert.Equal("ended", Assert.Single(history.GetProperty("events").EnumerateArray()).GetProperty("kind").GetString());

        // Use again: a new plan from today, the same workouts with new ids, at the first one.
        var again = await client.PostAsync($"/api/plans/{planId}/again", null);
        Assert.Equal(HttpStatusCode.Created, again.StatusCode);
        var fresh = await again.Content.ReadFromJsonAsync<JsonElement>();
        Assert.NotEqual(planId, fresh.GetProperty("id").GetGuid());
        Assert.Equal("again", fresh.GetProperty("source").GetString());
        Assert.Equal(1, fresh.GetProperty("version").GetInt32());
        Assert.Equal(JsonValueKind.Null, fresh.GetProperty("lastPosition").ValueKind);
        Assert.Empty(Ids(fresh).Intersect(ids));
        Assert.Equal(made.GetProperty("workouts").GetArrayLength(), fresh.GetProperty("workouts").GetArrayLength());
        Assert.Equal(fresh.GetProperty("id").GetGuid(), (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plan").GetProperty("id").GetGuid());

        // Using another past plan again replaces the active one.
        Assert.Equal(HttpStatusCode.Created, (await client.PostAsync($"/api/plans/{planId}/again", null)).StatusCode);
        var pastNow = (await client.GetFromJsonAsync<JsonElement>("/api/plans/past")).EnumerateArray().ToList();
        Assert.Equal(2, pastNow.Count);
        Assert.Contains(pastNow, item => item.GetProperty("id").GetGuid() == fresh.GetProperty("id").GetGuid() && item.GetProperty("endReason").GetString() == "replaced");
        // A replaced plan names the plan that took its place; one ended by hand names none.
        var replaced = pastNow.Single(item => item.GetProperty("id").GetGuid() == fresh.GetProperty("id").GetGuid());
        Assert.Equal(made.GetProperty("split").GetString(), replaced.GetProperty("replacedBy").GetProperty("split").GetString());
        Assert.Equal(JsonValueKind.Null, pastNow.Single(item => item.GetProperty("id").GetGuid() == planId).GetProperty("replacedBy").ValueKind);
        Assert.Equal(0, replaced.GetProperty("skipped").GetInt32());
        Assert.Equal("again", (await History(client, fresh.GetProperty("id").GetGuid())).GetProperty("source").GetString());

        // Deleting a past plan keeps its workouts, without the plan.
        Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync($"/api/plans/{planId}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync($"/api/plans/{planId}/history")).StatusCode);
        var kept = await client.GetFromJsonAsync<JsonElement>($"/api/workouts/{workout}");
        Assert.Equal(JsonValueKind.Null, kept.GetProperty("plan").ValueKind);
        Assert.Equal(ids[0], kept.GetProperty("planWorkoutId").GetGuid());
    }

    [Fact]
    public async Task Go_lighter_is_an_event_until_undone()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-record-lighter"));
        var made = await (await client.PutAsJsonAsync("/api/plan", Answers())).Content.ReadFromJsonAsync<JsonElement>();
        var planId = made.GetProperty("id").GetGuid();
        await Done(client, Today, Ids(made)[0], 0);

        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync("/api/plan/lighter", new { position = 1 })).StatusCode);
        var lighter = Assert.Single((await History(client, planId)).GetProperty("events").EnumerateArray());
        Assert.Equal("lighter", lighter.GetProperty("kind").GetString());
        Assert.Equal(1, lighter.GetProperty("position").GetInt32());

        Assert.Equal(HttpStatusCode.OK, (await client.DeleteAsync("/api/plan/lighter")).StatusCode);
        Assert.Empty((await History(client, planId)).GetProperty("events").EnumerateArray());
    }

    /// <summary>Four a week, a lighter week at 8 done, and two weeks of block 2 after it: the next place is 20.</summary>
    private async Task<(HttpClient Client, Guid PlanId, Guid[] Ids)> AfterAnEarlyLighterWeek(string name)
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser(name));
        var made = await (await client.PutAsJsonAsync("/api/plan", Answers())).Content.ReadFromJsonAsync<JsonElement>();
        var ids = Ids(made);
        factory.Clock.UtcNow = Start.AddDays(60);
        for (var position = 0; position < 20; position++)
        {
            if (position == 8)
            {
                Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync("/api/plan/lighter", new { position })).StatusCode);
            }

            await Done(client, Today.AddDays(position * 2), ids[position % ids.Length], position);
        }

        return (client, made.GetProperty("id").GetGuid(), ids);
    }

    private static (int Block, int Week) Stamp(JsonElement workout)
    {
        var plan = workout.GetProperty("plan");
        return (plan.GetProperty("block").GetInt32(), plan.GetProperty("week").GetInt32());
    }

    [Fact]
    public async Task A_second_early_lighter_week_counts_on_from_the_first()
    {
        var (client, planId, ids) = await AfterAnEarlyLighterWeek("plan-record-lighter-twice");
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync("/api/plan/lighter", new { position = 20 })).StatusCode);
        for (var position = 20; position < 24; position++)
        {
            Assert.Equal((2, 3), Stamp(await Done(client, Today.AddDays(position * 2), ids[position % ids.Length], position)));
        }

        Assert.Equal((3, 1), Stamp(await Done(client, Today.AddDays(48), ids[0], 24)));
        var blocks = (await History(client, planId)).GetProperty("blocks").EnumerateArray().ToList();
        Assert.Equal([(1, 12), (2, 12), (3, 1)], blocks.Select(item => (item.GetProperty("block").GetInt32(), item.GetProperty("done").GetInt32())));
    }

    [Fact]
    public async Task Undoing_a_second_lighter_week_keeps_the_first()
    {
        var (client, planId, ids) = await AfterAnEarlyLighterWeek("plan-record-lighter-undone");
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync("/api/plan/lighter", new { position = 20 })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.DeleteAsync("/api/plan/lighter")).StatusCode);

        Assert.Equal((2, 3), Stamp(await Done(client, Today.AddDays(40), ids[0], 20)));
        var kept = Assert.Single((await History(client, planId)).GetProperty("events").EnumerateArray());
        Assert.Equal(8, kept.GetProperty("position").GetInt32());
        // The first is done, so there's nothing left to undo.
        Assert.Equal(HttpStatusCode.Conflict, (await client.DeleteAsync("/api/plan/lighter")).StatusCode);
    }

    [Fact]
    public async Task Go_lighter_takes_the_place_of_every_lighter_week_not_begun()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-record-lighter-deleted"));
        var made = await (await client.PutAsJsonAsync("/api/plan", Answers())).Content.ReadFromJsonAsync<JsonElement>();
        var (planId, ids) = (made.GetProperty("id").GetGuid(), Ids(made));
        factory.Clock.UtcNow = Start.AddDays(60);
        var workouts = new List<Guid>();
        for (var position = 0; position < 14; position++)
        {
            if (position is 6 or 13)
            {
                Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync("/api/plan/lighter", new { position })).StatusCode);
            }

            workouts.Add(Guid.NewGuid());
            await Done(client, Today.AddDays(position), ids[position % ids.Length], position, workouts[^1]);
        }

        // Both lighter weeks' workouts are deleted, back to four done: neither has begun any more.
        foreach (var workout in workouts.Skip(4))
        {
            Assert.True((await client.DeleteAsync($"/api/workouts/{workout}")).IsSuccessStatusCode);
        }

        var lighter = await (await client.PutAsJsonAsync("/api/plan/lighter", new { position = 4 })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal([4], TestData.LighterPlaces(lighter));
        Assert.Equal([4], (await History(client, planId)).GetProperty("events").EnumerateArray().Select(item => item.GetProperty("position").GetInt32()));
        Assert.Equal(HttpStatusCode.OK, (await client.DeleteAsync("/api/plan/lighter")).StatusCode);
        Assert.Empty((await History(client, planId)).GetProperty("events").EnumerateArray());
    }

    private static object DaysAWeek(int days, string goal = "muscle", string? split = "full_body") => new
    {
        goal,
        split,
        weekdays = Enumerable.Range(0, days).ToArray(),
        minutes = 60,
        experience = "some",
        equipment = new[] { "gym" },
        goEasy = Array.Empty<string>(),
        timeZone = "UTC",
    };

    private static async Task<JsonElement> Saved(HttpClient client, object answers)
    {
        var response = await client.PutAsJsonAsync("/api/plan", answers);
        Assert.True(response.IsSuccessStatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    /// <summary>The plan's places from <paramref name="from"/> up to <paramref name="to"/>, done a day apart, with their stamps.</summary>
    private static async Task<List<(int Block, int Week)>> Places(HttpClient client, Guid[] ids, int from, int to)
    {
        var stamps = new List<(int, int)>();
        for (var position = from; position < to; position++)
        {
            stamps.Add(Stamp(await Done(client, Today.AddDays(position), ids[position % ids.Length], position)));
        }

        return stamps;
    }

    [Fact]
    public async Task More_days_a_week_carry_on_from_the_block_and_week_the_plan_was_in()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-record-more-days"));
        var made = await Saved(client, DaysAWeek(2));
        var (planId, ids) = (made.GetProperty("id").GetGuid(), Ids(made));
        factory.Clock.UtcNow = Start.AddDays(60);
        // Seven weeks of two: block 1 and the first week of block 2.
        Assert.Equal((2, 1), (await Places(client, ids, 0, 14))[^1]);

        var changed = await Saved(client, DaysAWeek(3));
        Assert.Equal(ids, Ids(changed));

        Assert.Equal([(2, 2), (2, 2), (2, 2), (2, 3)], await Places(client, ids, 14, 18));
        var blocks = (await History(client, planId)).GetProperty("blocks").EnumerateArray().ToList();
        Assert.Equal([(1, 12), (2, 6)], blocks.Select(item => (item.GetProperty("block").GetInt32(), item.GetProperty("done").GetInt32())));
    }

    [Fact]
    public async Task Days_changed_partway_through_a_week_finish_it()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-record-mid-week"));
        var ids = Ids(await Saved(client, DaysAWeek(4)));
        factory.Clock.UtcNow = Start.AddDays(60);
        // Two of week 2's four done, then two a week: the next one ends week 2.
        Assert.Equal((1, 2), (await Places(client, ids, 0, 6))[^1]);
        await Saved(client, DaysAWeek(2));
        Assert.Equal([(1, 2), (1, 3)], await Places(client, ids, 6, 8));

        // One of week 3's two done, then four a week: three more in week 3.
        await Saved(client, DaysAWeek(4));
        Assert.Equal([(1, 3), (1, 3), (1, 3), (1, 4)], await Places(client, ids, 8, 12));
    }

    [Fact]
    public async Task Days_changed_and_changed_back_leave_the_blocks_as_they_were()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-record-days-back"));
        var ids = Ids(await Saved(client, DaysAWeek(2)));
        factory.Clock.UtcNow = Start.AddDays(60);
        await Places(client, ids, 0, 5);

        await Saved(client, DaysAWeek(3));
        await Saved(client, DaysAWeek(2));

        Assert.Equal([(1, 3), (1, 4), (1, 4), (1, 5)], await Places(client, ids, 5, 9));
    }

    [Fact]
    public async Task Days_changed_before_the_first_workout_count_from_the_start()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-record-days-first"));
        await Saved(client, DaysAWeek(2));
        var ids = Ids(await Saved(client, DaysAWeek(3)));
        factory.Clock.UtcNow = Start.AddDays(60);

        Assert.Equal([(1, 1), (1, 1), (1, 1), (1, 2)], await Places(client, ids, 0, 4));
    }

    [Theory]
    // Hyrox turns through six workouts from three days a week and four at two: Strength and Stations stay, Runs go and come.
    [InlineData("hyrox", "hyrox", 3, 2, new[] { 0, 1, 3, 4 }, new[] { 0, 1, 2, 3 })]
    [InlineData("hyrox", "hyrox", 2, 3, new[] { 0, 1, 2, 3 }, new[] { 0, 1, 3, 4 })]
    // Push / Pull / Legs has an A and a B of each from six days a week: the A is the one it had.
    [InlineData("muscle", "push_pull_legs", 5, 6, new[] { 0, 1, 2 }, new[] { 0, 1, 2 })]
    [InlineData("muscle", "push_pull_legs", 6, 5, new[] { 0, 1, 2 }, new[] { 0, 1, 2 })]
    public async Task Days_that_give_another_number_of_workouts_keep_the_ones_both_have_and_the_place_in_the_block(
        string goal, string split, int days, int changed, int[] kept, int[] now)
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser($"plan-count-{split[..4]}-{days}"));
        var made = await Saved(client, DaysAWeek(days, goal, split));
        var (planId, before) = (made.GetProperty("id").GetGuid(), Ids(made));
        factory.Clock.UtcNow = Start.AddDays(60);
        // The first week of block 2 is done.
        Assert.Equal((2, 1), (await Places(client, before, 0, 7 * days))[^1]);

        var plan = await Saved(client, DaysAWeek(changed, goal, split));
        var ids = Ids(plan);
        Assert.Equal(kept.Select(at => before[at]), now.Select(at => ids[at]));
        Assert.Equal(kept.Length, ids.Intersect(before).Count());
        Assert.Equal((7 * days) - 1, LastPosition(plan));

        Assert.Equal((2, 2), Stamp(await Done(client, Today.AddDays(7 * days), TestData.UpNext(plan).Workout, 7 * days)));
        var blocks = (await History(client, planId)).GetProperty("blocks").EnumerateArray().ToList();
        Assert.Equal([(1, 6 * days), (2, days + 1)], blocks.Select(item => (item.GetProperty("block").GetInt32(), item.GetProperty("done").GetInt32())));
    }

    private static string[] Names(JsonElement plan) => [.. plan.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("name").GetString()!)];

    /// <summary>
    /// The names of the next <paramref name="count"/> workouts from <paramref name="place"/>, each done in its turn when
    /// it's up next. Their stamps go in <paramref name="stamps"/>.
    /// </summary>
    private static async Task<List<string>> Went(HttpClient client, JsonElement plan, int place, int count, List<(int, int)>? stamps = null)
    {
        var went = new List<string>();
        for (var end = place + count; place < end; place++)
        {
            went.Add(Names(plan)[UpNext(plan)]);
            var (workout, turn) = TestData.UpNext(plan);
            var stamp = Stamp(await Done(client, Today.AddDays(place), workout, place, turnId: turn));
            stamps?.Add(stamp);
            plan = (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plan");
        }

        return went;
    }

    [Theory]
    // Push A was the last one done, then Push B: Pull, not Push again.
    [InlineData("push_pull_legs", 6, 5, 1, new[] { "Pull", "Legs", "Push", "Pull" })]
    [InlineData("push_pull_legs", 6, 5, 4, new[] { "Pull", "Legs", "Push", "Pull" })]
    [InlineData("push_pull_legs", 6, 5, 6, new[] { "Push", "Pull", "Legs" })]
    // Legs was the last one done: the new Push B. Push was: Pull, the one it had.
    [InlineData("push_pull_legs", 5, 6, 3, new[] { "Push B", "Pull B", "Legs B", "Push A" })]
    [InlineData("push_pull_legs", 5, 6, 4, new[] { "Pull A", "Legs A", "Push B" })]
    // Runs A was the last one done, or Runs B, and goes: what came after it.
    [InlineData("hyrox", 3, 2, 3, new[] { "Strength B", "Stations B", "Strength A" })]
    [InlineData("hyrox", 3, 2, 6, new[] { "Strength A", "Stations A", "Strength B" })]
    // Stations A was the last one done: the new Runs A.
    [InlineData("hyrox", 2, 3, 2, new[] { "Runs A", "Strength B", "Stations B", "Runs B" })]
    public async Task Days_that_give_another_number_of_workouts_leave_the_turns_where_they_were(string split, int days, int changed, int done, string[] turn)
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser($"plan-turns-{split[..4]}-{days}-{done}"));
        var goal = split == "hyrox" ? split : "muscle";
        var before = Ids(await Saved(client, DaysAWeek(days, goal, split)));
        factory.Clock.UtcNow = Start.AddDays(60);
        await Places(client, before, 0, done);

        var plan = await Saved(client, DaysAWeek(changed, goal, split));

        Assert.Equal(turn, await Went(client, plan, done, turn.Length));
    }

    [Theory]
    [InlineData("push_pull_legs", 6, 5, 4)]
    [InlineData("hyrox", 3, 2, 3)]
    public async Task Days_that_give_another_number_of_workouts_and_back_leave_the_same_kind_next(string split, int days, int changed, int done)
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser($"plan-back-{split[..4]}"));
        var goal = split == "hyrox" ? split : "muscle";
        var ids = Ids(await Saved(client, DaysAWeek(days, goal, split)));
        factory.Clock.UtcNow = Start.AddDays(60);
        await Places(client, ids, 0, done);

        var fewer = await Saved(client, DaysAWeek(changed, goal, split));
        var back = await Saved(client, DaysAWeek(days, goal, split));

        // Push B was done: Pull comes, whichever of the two it is. Runs A was: Strength B.
        Assert.Equal(Names(fewer)[UpNext(fewer)][..4], Names(back)[UpNext(back)][..4]);
        Assert.Equal(done - 1, LastPosition(back));
        Assert.Equal((1, (done / days) + 1), Stamp(await Done(client, Today.AddDays(done), TestData.UpNext(back).Workout, done)));
    }

    /// <summary>A Push / Pull / Legs plan of so many days a week with these <paramref name="done"/>, "Push A for Push B" in another's turn.</summary>
    private static async Task<Dictionary<string, Guid>> PushPullLegs(HttpClient client, int days, string[] done)
    {
        var made = await Saved(client, DaysAWeek(days, split: "push_pull_legs"));
        var ids = Names(made).Zip(Ids(made)).ToDictionary(pair => pair.First, pair => pair.Second);
        for (var place = 0; place < done.Length; place++)
        {
            await InTurn(client, ids, done[place], place);
        }

        return ids;
    }

    private static Task<JsonElement> InTurn(HttpClient client, Dictionary<string, Guid> ids, string done, int place)
    {
        var item = done.Split(" for ");
        return Done(client, Today.AddDays(place), ids[item[0]], place, turnId: ids[item[^1]]);
    }

    private static async Task<JsonElement> Preview(HttpClient client, JsonElement answers, Guid planId)
    {
        var body = answers.EnumerateObject().ToDictionary(item => item.Name, item => (object)item.Value);
        body["planId"] = planId;
        var response = await client.PostAsJsonAsync("/api/plan/preview", body);
        Assert.True(response.IsSuccessStatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    [Theory]
    // Pull A in Pull B's turn: a Pull's turn, so Legs comes. Pull A in Push B's: Push still comes, in the Pull's.
    [InlineData(new[] { "Push A", "Pull A", "Legs A", "Push B" }, "Pull A for Pull B", new[] { "Legs", "Push", "Pull" })]
    [InlineData(new[] { "Push A", "Pull A", "Legs A" }, "Pull A for Push B", new[] { "Push", "Legs", "Push" })]
    [InlineData(new[] { "Push A", "Pull A", "Legs A", "Push B", "Pull B" }, "Push A for Legs B", new[] { "Legs", "Pull", "Legs" })]
    public async Task A_swap_under_way_while_the_days_change_takes_the_turn_of_the_one_left_like_it(string[] done, string underWay, string[] turn)
    {
        factory.Clock.UtcNow = Start.AddDays(60);
        var client = factory.AsUser(TestData.NewUser($"plan-underway-{done.Length}"));
        var ids = await PushPullLegs(client, 6, done);

        await Saved(client, DaysAWeek(5, split: "push_pull_legs"));
        await InTurn(client, ids, underWay, done.Length);

        var plan = (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plan");
        Assert.Equal(turn, await Went(client, plan, done.Length + 1, turn.Length));
    }

    [Theory]
    // Six days for a while, and nothing sent from then but a Pull in the turn of Push B, which has gone since.
    [InlineData(5, new[] { "Push", "Pull", "Legs" }, new[] { "Pull A for Push B" })]
    [InlineData(6, new string[0], new[] { "Push A", "Pull A", "Legs A", "Pull A for Push B" })]
    public async Task A_swap_sent_late_takes_its_turn_when_nothing_sent_before_is_from_the_days_that_had_it(int days, string[] done, string[] late)
    {
        factory.Clock.UtcNow = Start.AddDays(60);
        var client = factory.AsUser(TestData.NewUser($"plan-late-{days}"));
        await PushPullLegs(client, days, done);
        var six = await Saved(client, DaysAWeek(6, split: "push_pull_legs"));
        var ids = Names(six).Zip(Ids(six)).ToDictionary(pair => pair.First, pair => pair.Second);

        await Saved(client, DaysAWeek(5, split: "push_pull_legs"));
        for (var item = 0; item < late.Length; item++)
        {
            await InTurn(client, ids, late[item], done.Length + item);
        }

        var plan = (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plan");
        Assert.Equal(["Push", "Legs", "Push"], await Went(client, plan, 4, 3));
    }

    [Theory]
    [InlineData(3, "Push B", "Pull")]
    [InlineData(4, "Pull B", "Legs")]
    [InlineData(5, "Legs B", "Push")]
    public async Task A_workout_the_days_take_off_stands_after_the_one_left_like_it(int done, string last, string next)
    {
        factory.Clock.UtcNow = Start.AddDays(60);
        var client = factory.AsUser(TestData.NewUser($"plan-beside-{done}"));
        string[] sequence = ["Push A", "Pull A", "Legs A", "Push B", "Pull B", "Legs B"];
        var ids = await PushPullLegs(client, 6, sequence[..done]);

        // The phone goes on from the order it has, with the last one not sent yet.
        var plan = await Saved(client, DaysAWeek(5, split: "push_pull_legs"));
        var order = plan.GetProperty("turns").GetProperty("order").EnumerateArray().Select(item => item.GetGuid()).ToList();
        var then = order.Concat(order).Skip(order.IndexOf(ids[last]) + 1).First(Ids(plan).Contains);

        Assert.Equal(next, Names(plan)[Array.IndexOf(Ids(plan), then)]);
    }

    [Theory]
    [InlineData("push_pull_legs", 6, 5, 4, "Pull")]
    [InlineData("push_pull_legs", 5, 6, 3, "Push B")]
    [InlineData("hyrox", 3, 2, 3, "Strength B")]
    [InlineData("custom", 4, 3, 4, "Workout A")]
    [InlineData("full_body", 3, 3, 1, "Full body B")]
    // Another split: a new sequence, from its first workout.
    [InlineData("push_pull_legs", 6, 3, 4, "Full body A", "full_body")]
    public async Task The_preview_of_other_days_says_whose_turn_saving_them_leaves(string split, int days, int changed, int done, string next, string? to = null)
    {
        factory.Clock.UtcNow = Start.AddDays(60);
        var client = factory.AsUser(TestData.NewUser($"plan-preview-{split[..4]}-{days}-{changed}"));
        var goal = split == "hyrox" ? split : "muscle";
        var made = await Saved(client, DaysAWeek(days, goal, split));
        await Places(client, Ids(made), 0, done);
        var answers = JsonSerializer.SerializeToElement(DaysAWeek(changed, goal, to ?? split));

        var preview = await Preview(client, answers, made.GetProperty("id").GetGuid());
        var saved = await Saved(client, answers);

        Assert.Equal(next, Names(preview)[UpNext(preview)]);
        Assert.Equal(next, Names(saved)[UpNext(saved)]);
    }

    [Theory]
    // Push B came in Push A's turn, or Push A in Push B's: with one Push left, that was it.
    [InlineData(6, 5, new[] { "Push B for Push A" }, new[] { "Pull", "Legs", "Push", "Pull" })]
    [InlineData(6, 5, new[] { "Push A", "Pull A", "Legs A", "Push A for Push B" }, new[] { "Pull", "Legs", "Push", "Pull" })]
    // Push B still comes in Pull A's turn: as the Push that's left.
    [InlineData(6, 5, new[] { "Push A", "Pull A", "Legs A", "Pull A for Push B" }, new[] { "Push", "Legs", "Push", "Pull" })]
    // Legs and Push came in the turns of Push and Pull: with one of each left, Pull is the one that didn't.
    [InlineData(6, 5, new[] { "Legs B for Push A", "Push B for Pull A" }, new[] { "Pull", "Push", "Pull", "Legs" })]
    // Pull still comes in the next Push's turn, which is the new one's.
    [InlineData(4, 6, new[] { "Push", "Push for Pull", "Legs" }, new[] { "Pull A", "Pull B", "Legs B", "Push A" })]
    public async Task Days_that_give_another_number_of_workouts_leave_what_a_swap_still_owes(int days, int changed, string[] done, string[] turn)
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser($"plan-owed-{days}-{done.Length}-{done[^1][..4]}"));
        factory.Clock.UtcNow = Start.AddDays(60);
        await PushPullLegs(client, days, done);

        var plan = await Saved(client, DaysAWeek(changed, split: "push_pull_legs"));
        Assert.Equal(turn, await Went(client, plan, done.Length, turn.Length));
    }

    [Theory]
    [InlineData("hyrox", 3, 2, 7, "Stations A")]
    [InlineData("hyrox", 3, 2, 3, "Strength B")]
    [InlineData("hyrox", 2, 3, 2, "Runs A")]
    [InlineData("push_pull_legs", 6, 5, 4, "Pull")]
    [InlineData("push_pull_legs", 5, 6, 3, "Push B")]
    [InlineData("custom", 4, 3, 7, "Workout A")]
    public async Task Days_changed_after_Start_the_block_again_are_as_changed_without_it_once_thats_undone(string split, int days, int changed, int done, string next)
    {
        async Task<(string Went, string Stamps)> Change(bool again)
        {
            factory.Clock.UtcNow = Start;
            var client = factory.AsUser(TestData.NewUser($"plan-undo-{split[..4]}-{days}-{done}-{(again ? 1 : 0)}"));
            var goal = split == "hyrox" ? split : "muscle";
            var ids = Ids(await Saved(client, DaysAWeek(days, goal, split)));
            factory.Clock.UtcNow = Start.AddDays(60);
            await Places(client, ids, 0, done);
            if (again)
            {
                Assert.True((await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" })).IsSuccessStatusCode);
            }

            var plan = await Saved(client, DaysAWeek(changed, goal, split));
            if (again)
            {
                // Skipped since, up to one the change brought: they go with the block started again.
                for (var place = 0; place < 3; place++)
                {
                    var skipped = new { date = Today.AddDays(60), timeZone = "UTC", status = "skipped", planWorkoutId = Ids(plan)[place], sequencePosition = place };
                    Assert.True((await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", skipped)).IsSuccessStatusCode);
                }

                plan = await (await client.DeleteAsync("/api/plan/return")).Content.ReadFromJsonAsync<JsonElement>();
            }

            Assert.Equal(done - 1, LastPosition(plan));
            var stamps = new List<(int, int)>();
            var went = await Went(client, plan, done, 2 * ids.Length, stamps);
            return (string.Join(", ", went), string.Join(", ", stamps));
        }

        var changedOnly = await Change(again: false);
        Assert.StartsWith(next, changedOnly.Went);
        Assert.Equal(changedOnly, await Change(again: true));
    }

    [Fact]
    public async Task A_new_split_starts_a_block_of_its_own()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-record-new-split"));
        var before = Ids(await Saved(client, DaysAWeek(3, split: "push_pull_legs")));
        factory.Clock.UtcNow = Start.AddDays(60);
        Assert.Equal((1, 2), (await Places(client, before, 0, 4))[^1]);

        var ids = Ids(await Saved(client, DaysAWeek(3, split: "full_body")));
        Assert.Empty(ids.Intersect(before));

        Assert.Equal((2, 1), Stamp(await Done(client, Today.AddDays(30), ids[0], 0)));
    }

    private static int? LastPosition(JsonElement plan) => plan.GetProperty("lastPosition") is { ValueKind: JsonValueKind.Number } last ? last.GetInt32() : null;

    [Theory]
    [InlineData(4, 3, 24, 2, 1)]
    [InlineData(4, 3, 12, 1, 4)]
    [InlineData(5, 3, 30, 2, 1)]
    public async Task Fewer_days_of_your_own_plan_carry_on_after_the_workouts_it_drops(int days, int fewer, int done, int block, int week)
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser($"plan-record-drop-{days}-{done}"));
        var ids = Ids(await Saved(client, DaysAWeek(days, split: "custom")));
        factory.Clock.UtcNow = Start.AddDays(60);
        await Places(client, ids, 0, done);

        var changed = await Saved(client, DaysAWeek(fewer, split: "custom"));

        Assert.Equal(ids[..fewer], Ids(changed));
        Assert.Equal(done - 1, LastPosition(changed));
        Assert.Equal([(block, week)], await Places(client, Ids(changed), done, done + 1));
    }

    [Fact]
    public async Task Workouts_dropped_before_Start_the_block_again_count_once_that_changes()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-record-drop-again"));
        var ids = Ids(await Saved(client, DaysAWeek(4, split: "custom")));
        factory.Clock.UtcNow = Start.AddDays(60);
        await Places(client, ids, 0, 4);
        await Saved(client, DaysAWeek(3, split: "custom"));

        var again = await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" });
        Assert.Null(LastPosition(await again.Content.ReadFromJsonAsync<JsonElement>()));

        var changed = await client.DeleteAsync("/api/plan/return");
        Assert.Equal(3, LastPosition(await changed.Content.ReadFromJsonAsync<JsonElement>()));
        Assert.Equal([(1, 2)], await Places(client, ids[..3], 4, 5));
    }

    /// <summary>The place in the plan's list of the workout Up next shows.</summary>
    private static int UpNext(JsonElement plan) => Array.IndexOf(Ids(plan), TestData.UpNext(plan).Workout);

    [Theory]
    // Four, and D was the last one done: A.
    [InlineData(4, 3, 4, new[] { 0, 1, 2, 0 })]
    // Four, and B was the last one done: C, which stays.
    [InlineData(4, 3, 6, new[] { 2, 0, 1, 2 })]
    // Four, and C was the last one done, which goes with D: A.
    [InlineData(4, 2, 3, new[] { 0, 1, 0 })]
    // Three, and C was the last one done: the new D.
    [InlineData(3, 4, 6, new[] { 3, 0, 1, 2, 3 })]
    // Three, and B was the last one done: C, then the new D.
    [InlineData(3, 4, 5, new[] { 2, 3, 0, 1 })]
    public async Task Your_own_plans_workouts_take_turns_through_a_change_of_days(int days, int changed, int done, int[] turn)
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser($"plan-turn-{days}-{changed}-{done}"));
        var ids = Ids(await Saved(client, DaysAWeek(days, split: "custom")));
        factory.Clock.UtcNow = Start.AddDays(60);
        await Places(client, ids, 0, done);

        var plan = await Saved(client, DaysAWeek(changed, split: "custom"));

        var went = new List<int>();
        for (var place = done; place < done + turn.Length; place++)
        {
            went.Add(UpNext(plan));
            await Done(client, Today.AddDays(place), Ids(plan)[went[^1]], place);
            plan = (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plan");
        }

        Assert.Equal(turn, went);
    }

    [Fact]
    public async Task A_day_dropped_and_added_again_leaves_the_same_workout_next()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-turn-back"));
        var ids = Ids(await Saved(client, DaysAWeek(4, split: "custom")));
        factory.Clock.UtcNow = Start.AddDays(60);
        await Places(client, ids, 0, 4);

        Assert.Equal(0, UpNext(await Saved(client, DaysAWeek(3, split: "custom"))));
        Assert.Equal(0, UpNext(await Saved(client, DaysAWeek(4, split: "custom"))));
    }

    private static async Task<int> UpNextNow(HttpClient client) =>
        UpNext((await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plan"));

    [Theory]
    // D is under way and goes with its day: once it's done, A.
    [InlineData(4, 3, 3, 0)]
    // A is under way when a new D joins at the end: once it's done, B.
    [InlineData(3, 4, 0, 1)]
    public async Task The_turn_goes_on_from_the_workout_under_way_while_the_days_changed(int days, int changed, int underWay, int next)
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser($"plan-turn-under-way-{days}"));
        var ids = Ids(await Saved(client, DaysAWeek(days, split: "custom")));
        factory.Clock.UtcNow = Start.AddDays(60);
        await Places(client, ids, 0, 3);
        await Saved(client, DaysAWeek(changed, split: "custom"));

        await Done(client, Today.AddDays(3), ids[underWay], 3);

        Assert.Equal(next, await UpNextNow(client));
    }

    [Theory]
    [InlineData("deleted")]
    [InlineData("unlinked")]
    public async Task A_dropped_workout_taken_off_the_history_leaves_the_same_workout_next(string how)
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser($"plan-turn-{how}"));
        var ids = Ids(await Saved(client, DaysAWeek(4, split: "custom")));
        factory.Clock.UtcNow = Start.AddDays(60);
        await Places(client, ids, 0, 2);
        var third = Guid.NewGuid();
        var fourth = Guid.NewGuid();
        await Done(client, Today.AddDays(2), ids[2], 2, third);
        await Done(client, Today.AddDays(3), ids[3], 3, fourth);
        Assert.Equal(0, UpNext(await Saved(client, DaysAWeek(3, split: "custom"))));

        async Task TakeOff(Guid workout) => Assert.True((how == "deleted"
            ? await client.DeleteAsync($"/api/workouts/{workout}")
            : await client.PutAsJsonAsync($"/api/workouts/{workout}", new { date = Today, timeZone = "UTC", status = "done" })).IsSuccessStatusCode);

        await TakeOff(fourth);
        Assert.Equal(0, await UpNextNow(client));

        // One that's still in the plan is offered again.
        await TakeOff(third);
        Assert.Equal(2, await UpNextNow(client));
    }

    [Fact]
    public async Task Undoing_Start_the_block_again_takes_a_skipped_workout_dropped_since_out_of_its_block()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-turn-skipped-dropped"));
        var made = await Saved(client, DaysAWeek(4, split: "custom"));
        factory.Clock.UtcNow = Start.AddDays(60);
        await Places(client, Ids(made), 0, 4);
        var again = Ids(await (await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" })).Content.ReadFromJsonAsync<JsonElement>());
        var skipped = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new { date = Today.AddDays(60), timeZone = "UTC", status = "skipped", planWorkoutId = again[3], sequencePosition = 0 });
        Assert.Equal((2, 1), Stamp(await skipped.Content.ReadFromJsonAsync<JsonElement>()));
        await Saved(client, DaysAWeek(3, split: "custom"));
        await Saved(client, DaysAWeek(4, split: "custom"));

        Assert.Equal(HttpStatusCode.OK, (await client.DeleteAsync("/api/plan/return")).StatusCode);

        var blocks = (await History(client, made.GetProperty("id").GetGuid())).GetProperty("blocks").EnumerateArray();
        Assert.Equal([1], blocks.Select(item => item.GetProperty("block").GetInt32()));
    }

    [Fact]
    public async Task Start_the_block_again_starts_the_turn_at_the_first_workout_and_undoing_it_brings_the_turn_back()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-turn-again"));
        var ids = Ids(await Saved(client, DaysAWeek(3, split: "custom")));
        factory.Clock.UtcNow = Start.AddDays(60);
        await Places(client, ids, 0, 5);
        Assert.Equal(2, UpNext(await Saved(client, DaysAWeek(4, split: "custom"))));

        var again = await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" });
        Assert.Equal(0, UpNext(await again.Content.ReadFromJsonAsync<JsonElement>()));

        var undone = await client.DeleteAsync("/api/plan/return");
        Assert.Equal(2, UpNext(await undone.Content.ReadFromJsonAsync<JsonElement>()));
    }

    /// <summary>A workout the split before still had to send: its block and week, or none.</summary>
    private static async Task<(int Block, int Week)?> Late(HttpClient client, Guid[] ids, int position)
    {
        var plan = (await Done(client, Today.AddDays(position), ids[position % ids.Length], position)).GetProperty("plan");
        return plan.GetProperty("block").ValueKind == JsonValueKind.Null ? null : (plan.GetProperty("block").GetInt32(), plan.GetProperty("week").GetInt32());
    }

    private static async Task<(int Block, int Done)[]> BlocksDone(HttpClient client, Guid planId) =>
        [.. (await History(client, planId)).GetProperty("blocks").EnumerateArray().Select(item => (item.GetProperty("block").GetInt32(), item.GetProperty("done").GetInt32()))];

    [Fact]
    public async Task Workouts_sent_late_from_the_split_before_are_in_none_of_the_new_ones_blocks()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-record-sent-late"));
        var made = await Saved(client, DaysAWeek(4));
        var (planId, before) = (made.GetProperty("id").GetGuid(), Ids(made));
        factory.Clock.UtcNow = Start.AddDays(60);
        await Places(client, before, 0, 23);
        var after = Ids(await Saved(client, DaysAWeek(4, split: "upper_lower")));

        // Done offline before the change: the last of block 1, then two of what was to be block 2.
        Assert.Equal((1, 6), await Late(client, before, 23));
        Assert.Null(await Late(client, before, 24));
        Assert.Null(await Late(client, before, 25));

        Assert.Null(LastPosition((await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plan")));
        Assert.Equal([(2, 1)], await Places(client, after, 0, 1));
        Assert.Equal([(1, 24), (2, 1)], await BlocksDone(client, planId));
    }

    [Fact]
    public async Task Workouts_sent_late_from_a_split_with_none_done_leave_the_new_one_its_first_block()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-record-late-none"));
        var made = await Saved(client, DaysAWeek(4));
        var (planId, before) = (made.GetProperty("id").GetGuid(), Ids(made));
        factory.Clock.UtcNow = Start.AddDays(60);
        var after = Ids(await Saved(client, DaysAWeek(4, split: "upper_lower")));

        Assert.Null(await Late(client, before, 0));
        Assert.Null(await Late(client, before, 1));

        Assert.Null(LastPosition((await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plan")));
        Assert.Equal([(1, 1)], await Places(client, after, 0, 1));
        Assert.Equal([(1, 1)], await BlocksDone(client, planId));
    }

    [Fact]
    public async Task Workouts_sent_late_from_before_the_block_started_again_are_not_in_the_new_block()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-record-late-again"));
        var made = await Saved(client, DaysAWeek(4));
        var (planId, before) = (made.GetProperty("id").GetGuid(), Ids(made));
        factory.Clock.UtcNow = Start.AddDays(60);
        await Places(client, before, 0, 23);
        var again = await (await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" })).Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal((1, 6), await Late(client, before, 23));
        Assert.Null(await Late(client, before, 24));

        Assert.Equal([(2, 1)], await Places(client, Ids(again), 0, 1));
        Assert.Equal([(1, 24), (2, 1)], await BlocksDone(client, planId));
    }

    [Fact]
    public async Task Undoing_Start_the_block_again_gives_the_workouts_sent_late_since_their_blocks()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-record-late-undone"));
        var made = await Saved(client, DaysAWeek(4));
        var (planId, before) = (made.GetProperty("id").GetGuid(), Ids(made));
        factory.Clock.UtcNow = Start.AddDays(60);
        await Places(client, before, 0, 23);
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" })).StatusCode);
        Assert.Equal((1, 6), await Late(client, before, 23));
        var late = Guid.NewGuid();
        Assert.Equal(JsonValueKind.Null, (await Done(client, Today.AddDays(24), before[0], 24, late)).GetProperty("plan").GetProperty("block").ValueKind);
        Assert.Null(await Late(client, before, 25));

        Assert.Equal(HttpStatusCode.OK, (await client.DeleteAsync("/api/plan/return")).StatusCode);

        Assert.Equal((2, 1), Stamp(await client.GetFromJsonAsync<JsonElement>($"/api/workouts/{late}")));
        Assert.Equal([(1, 24), (2, 2)], await BlocksDone(client, planId));
    }

    [Fact]
    public async Task A_workout_dropped_before_versions_kept_the_order_is_still_in_its_block()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-record-late-no-order"));
        var made = await Saved(client, DaysAWeek(4, split: "custom"));
        var ids = Ids(made);
        factory.Clock.UtcNow = Start.AddDays(60);
        await Places(client, ids, 0, 15);
        await Saved(client, DaysAWeek(3, split: "custom"));
        await Saved(client, DaysAWeek(2, split: "custom"));
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var planId = made.GetProperty("id").GetGuid();
            foreach (var version in await db.TrainingPlanVersions.Where(row => row.PlanId == planId).ToListAsync())
            {
                var content = JsonNode.Parse(version.Content!)!.AsObject();
                content.Remove("turnOrder");
                version.Content = content.ToJsonString();
            }

            Assert.Equal(3, await db.SaveChangesAsync());
        }

        Assert.Equal((1, 4), await Late(client, ids, 15));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_workout_sent_late_from_the_split_before_keeps_the_block_an_early_lighter_week_gave_it(bool lighterSince)
    {
        var (client, _, before) = await AfterAnEarlyLighterWeek($"record-late-{lighterSince}");
        factory.Clock.UtcNow = factory.Clock.UtcNow.AddMinutes(1);
        var ids = Ids(await Saved(client, DaysAWeek(4)));
        if (lighterSince)
        {
            // The new split's own early lighter week isn't the old one's.
            factory.Clock.UtcNow = factory.Clock.UtcNow.AddMinutes(1);
            await Places(client, ids, 0, 4);
            Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync("/api/plan/lighter", new { position = 4 })).StatusCode);
        }

        // Done offline before the change.
        Assert.Equal([(2, 3)], await Places(client, before, 20, 21));
    }

    [Fact]
    public async Task A_workout_sent_late_after_the_plan_dropped_it_keeps_the_block_an_early_lighter_week_gave_it()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-record-late-dropped"));
        var ids = Ids(await Saved(client, DaysAWeek(4, split: "custom")));
        factory.Clock.UtcNow = Start.AddDays(60);
        await Places(client, ids, 0, 8);
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync("/api/plan/lighter", new { position = 8 })).StatusCode);
        await Places(client, ids, 8, 15);
        factory.Clock.UtcNow = factory.Clock.UtcNow.AddMinutes(1);
        Assert.Equal(ids[..3], Ids(await Saved(client, DaysAWeek(3, split: "custom"))));

        // Done offline before the change: the last workout of block 2's first week.
        Assert.Equal([(2, 1)], await Places(client, ids, 15, 16));
    }

    [Fact]
    public async Task Workouts_sent_late_after_the_plan_dropped_the_last_keep_the_week_they_were_done_in()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-record-late-week"));
        var ids = Ids(await Saved(client, DaysAWeek(4, split: "custom")));
        factory.Clock.UtcNow = Start.AddDays(60);
        await Places(client, ids, 0, 14);
        factory.Clock.UtcNow = factory.Clock.UtcNow.AddMinutes(1);
        await Saved(client, DaysAWeek(3, split: "custom"));

        // Done offline before the change: the last two of a week of four, which the server's three would end after one.
        Assert.Equal([(1, 4), (1, 4)], await Places(client, ids, 14, 16));
    }

    /// <summary>The lighter weeks in the plan's history: each one's place, and the block and week it's in.</summary>
    private static async Task<List<(int? Position, int? Block, int? Week)>> LighterWeeks(HttpClient client, Guid planId)
    {
        static int? Number(JsonElement item, string name) => item.TryGetProperty(name, out var value) ? value.GetInt32() : null;
        return
        [
            .. (await History(client, planId)).GetProperty("events").EnumerateArray()
                .Where(item => item.GetProperty("kind").GetString() == "lighter")
                .Select(item => (Number(item, "position"), Number(item, "block"), Number(item, "week"))),
        ];
    }

    [Fact]
    public async Task Each_lighter_week_names_the_block_it_was_in_also_when_the_split_changes_the_same_day()
    {
        var (client, planId, ids) = await AfterAnEarlyLighterWeek("plan-record-lighter-named");
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync("/api/plan/lighter", new { position = 20 })).StatusCode);
        await Done(client, Today.AddDays(40), ids[0], 20);

        factory.Clock.UtcNow = factory.Clock.UtcNow.AddMinutes(1);
        ids = Ids(await Saved(client, DaysAWeek(4)));
        factory.Clock.UtcNow = factory.Clock.UtcNow.AddMinutes(1);
        await Places(client, ids, 0, 4);
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync("/api/plan/lighter", new { position = 4 })).StatusCode);

        Assert.Equal([(8, 1, 3), (20, 2, 3), (4, 3, 2)], await LighterWeeks(client, planId));
    }

    [Theory]
    [InlineData("split")]
    [InlineData("again")]
    [InlineData("end")]
    public async Task A_lighter_week_that_never_began_leaves_the_history(string how)
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-record-left-" + how));
        var made = await Saved(client, Answers());
        var planId = made.GetProperty("id").GetGuid();
        factory.Clock.UtcNow = Start.AddDays(60);
        await Places(client, Ids(made), 0, 6);
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync("/api/plan/lighter", new { position = 6 })).StatusCode);
        Assert.Equal([(6, 1, 2)], await LighterWeeks(client, planId));

        factory.Clock.UtcNow = factory.Clock.UtcNow.AddMinutes(1);
        var left = how switch
        {
            "split" => await client.PutAsJsonAsync("/api/plan", DaysAWeek(4)),
            "again" => await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" }),
            _ => await client.DeleteAsync("/api/plan"),
        };
        Assert.True(left.IsSuccessStatusCode);
        Assert.Empty(await LighterWeeks(client, planId));

        if (how == "again")
        {
            // Changed, the plan goes on where it was, with its lighter week next.
            Assert.Equal(HttpStatusCode.OK, (await client.DeleteAsync("/api/plan/return")).StatusCode);
            Assert.Equal([(6, 1, 2)], await LighterWeeks(client, planId));
        }
    }

    [Fact]
    public async Task Someone_elses_plans_arent_there()
    {
        factory.Clock.UtcNow = Start;
        var owner = factory.AsUser(TestData.NewUser("plan-record-owner"));
        var other = factory.AsUser(TestData.NewUser("plan-record-other"));
        var planId = (await (await owner.PutAsJsonAsync("/api/plan", Answers())).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        await owner.DeleteAsync("/api/plan");

        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync($"/api/plans/{planId}/history")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.PostAsync($"/api/plans/{planId}/again", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.DeleteAsync($"/api/plans/{planId}")).StatusCode);
        Assert.Empty((await other.GetFromJsonAsync<JsonElement>("/api/plans/past")).EnumerateArray());
        Assert.Single((await owner.GetFromJsonAsync<JsonElement>("/api/plans/past")).EnumerateArray());
    }
}
