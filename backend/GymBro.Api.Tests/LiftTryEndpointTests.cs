using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using GymBro.Api.Data;
using GymBro.Api.Endpoints;
using GymBro.Api.Training;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace GymBro.Api.Tests;

/// <summary>What you try for a stuck lift, from Confirm to keep or go back.</summary>
[Collection(ApiCollection.Name)]
public sealed class LiftTryEndpointTests(ApiFactory factory)
{
    private const string Bench = "barbell-bench-press-medium-grip";
    private const string Row = "seated-cable-rows";

    /// <summary>A Wednesday.</summary>
    private static readonly DateTimeOffset Start = new(2026, 12, 16, 12, 0, 0, TimeSpan.Zero);
    private static readonly DateOnly Today = new(2026, 12, 16);

    private static async Task<JsonElement> Json(HttpResponseMessage response, HttpStatusCode expected = HttpStatusCode.OK)
    {
        Assert.True(response.StatusCode == expected, $"{response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static object Answers(string goal = "muscle", int[]? weekdays = null) => new
    {
        goal,
        weekdays = weekdays ?? [0, 3],
        minutes = 60,
        experience = "some",
        equipment = new[] { "gym" },
        goEasy = Array.Empty<string>(),
        timeZone = "UTC",
    };

    /// <summary>
    /// Someone with a plan whose two workouts each bench and row, who did both lifts yesterday: the bench 70 × 8 with
    /// 1 left.
    /// </summary>
    private async Task<(HttpClient Client, string User, Guid Plan)> Someone(string name)
    {
        factory.Clock.UtcNow = Start;
        var user = TestData.NewUser(name);
        var client = factory.AsUser(user);
        await Json(await client.PutAsJsonAsync("/api/plan", Answers()), HttpStatusCode.Created);
        foreach (var workout in Workouts(await Plan(client)))
        {
            object[] exercises =
            [
                new { exerciseId = Bench, sets = 3, repMin = 8, repMax = 10, restSeconds = 120 },
                new { exerciseId = Row, sets = 3, repMin = 8, repMax = 10, restSeconds = 120 },
            ];
            await Json(await client.PutAsJsonAsync($"/api/plan/workouts/{workout.GetProperty("id").GetGuid()}", new { exercises }));
        }

        await Log(client, Today.AddDays(-1), (Bench, 70), (Row, 50));
        return (client, user, (await Plan(client)).GetProperty("id").GetGuid());
    }

    private static async Task Log(HttpClient client, DateOnly date, params (string Exercise, decimal Kg)[] sets) =>
        await Json(await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new
        {
            date,
            timeZone = "UTC",
            sets = sets.Select((set, index) => new { exerciseId = set.Exercise, block = index, type = "working", kg = set.Kg, reps = 8, rir = 1, doneAt = Start }).ToArray(),
        }), HttpStatusCode.Created);

    /// <summary>A bench set of 8 in one of the plan's workouts, at its place.</summary>
    private static async Task Done(HttpClient client, DateOnly date, Guid workout, int place, decimal kg, int rir) =>
        await Json(await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new
        {
            date,
            timeZone = "UTC",
            planWorkoutId = workout,
            sequencePosition = place,
            sets = new[] { new { exerciseId = Bench, block = 0, type = "working", kg, reps = 8, rir, doneAt = Start } },
        }), HttpStatusCode.Created);

    private static async Task<JsonElement> All(HttpClient client) => await client.GetFromJsonAsync<JsonElement>("/api/plan");

    private static async Task<JsonElement> Plan(HttpClient client) => (await All(client)).GetProperty("plan");

    private static JsonElement[] Workouts(JsonElement plan) => [.. plan.GetProperty("workouts").EnumerateArray()];

    private static async Task<string> Shape(HttpClient client) => (await Plan(client)).GetProperty("workouts").GetRawText();

    /// <summary>The first exercise of each workout, with its sets and low end.</summary>
    private static (string? Id, int Sets, int RepMin)[] Firsts(JsonElement all) =>
    [
        .. Workouts(all.GetProperty("plan")).Select(workout =>
        {
            var first = workout.GetProperty("exercises")[0];
            return (first.GetProperty("exerciseId").GetString(), first.GetProperty("sets").GetInt32(), first.GetProperty("repMin").GetInt32());
        }),
    ];

    private static (string? Kind, string? State)[] Tries(JsonElement all) =>
        [.. all.GetProperty("tries").EnumerateArray().Select(item => (item.GetProperty("kind").GetString(), item.GetProperty("state").GetString()))];

    private static async Task<string?[]> Reasons(HttpClient client, Guid plan) =>
    [
        .. (await client.GetFromJsonAsync<JsonElement>($"/api/plans/{plan}/history")).GetProperty("versions").EnumerateArray()
            .Select(item => item.GetProperty("reason").GetString()),
    ];

    private static async Task<JsonElement> Answer(HttpClient client, string answer, string exercise = Bench) =>
        await Json(await client.PutAsJsonAsync($"/api/plan/tries/{exercise}", new { answer }));

    private static async Task<JsonElement> Undo(HttpClient client, string answer, string exercise = Bench) =>
        await Json(await client.DeleteAsync($"/api/plan/tries/{exercise}?answer={answer}"));

    private static async Task<string> Error(Task<HttpResponseMessage> request, HttpStatusCode status = HttpStatusCode.BadRequest) =>
        (await Json(await request, status)).GetProperty("error").GetString()!;

    [Fact]
    public async Task Confirm_changes_the_plan_with_a_version_and_Undo_puts_it_back()
    {
        var (client, _, plan) = await Someone("try-confirm");
        var before = await Shape(client);
        var versions = (await Reasons(client, plan)).Length;

        var options = await client.GetFromJsonAsync<JsonElement>($"/api/plan/tries/{Bench}?reading=flat");
        Assert.Equal(plan, options.GetProperty("planId").GetGuid());
        Assert.Equal(new string?[] { "sets", "reps", "swap" }, options.GetProperty("options").EnumerateArray().Select(item => item.GetProperty("kind").GetString()));
        var reps = options.GetProperty("options")[1];
        Assert.Equal(70, reps.GetProperty("kg").GetProperty("from").GetDecimal());
        Assert.Equal(2, reps.GetProperty("changes").GetArrayLength());

        var confirmed = await Answer(client, "sets");
        Assert.All(Firsts(confirmed), first => Assert.Equal((Bench, 4, 8), first));
        var shown = Assert.Single(confirmed.GetProperty("tries").EnumerateArray());
        Assert.Equal(plan, shown.GetProperty("planId").GetGuid());
        Assert.Equal((Bench, "sets", "trying", 4), (shown.GetProperty("exerciseId").GetString(), shown.GetProperty("kind").GetString(), shown.GetProperty("state").GetString(), shown.GetProperty("sets").GetInt32()));
        Assert.Equal((Today, Today.AddDays(28)), (shown.GetProperty("from").Deserialize<DateOnly>(), shown.GetProperty("until").Deserialize<DateOnly>()));
        Assert.Equal("try", (await Reasons(client, plan))[^1]);

        // A second tap changes nothing.
        await Answer(client, "sets");
        Assert.Equal(versions + 1, (await Reasons(client, plan)).Length);

        var undone = await Undo(client, "sets");
        Assert.Empty(Tries(undone));
        Assert.Equal(before, await Shape(client));
        Assert.Equal("tryBack", (await Reasons(client, plan))[^1]);

        await Undo(client, "sets");
        Assert.Equal(versions + 2, (await Reasons(client, plan)).Length);
    }

    [Fact]
    public async Task Answers_given_at_once_all_count_once()
    {
        var (client, _, plan) = await Someone("try-at-once");
        var versions = (await Reasons(client, plan)).Length;

        await Task.WhenAll(Answer(client, "sets"), Answer(client, "sets"), Answer(client, "sets", Row));
        var all = await All(client);
        Assert.Equal([("sets", "trying"), ("sets", "trying")], Tries(all));
        Assert.All(Workouts(all.GetProperty("plan")), workout =>
            Assert.Equal([4, 4], workout.GetProperty("exercises").EnumerateArray().Select(item => item.GetProperty("sets").GetInt32())));
        Assert.Equal(versions + 2, (await Reasons(client, plan)).Length);

    }

    [Fact]
    public async Task Answers_and_undos_at_once_count_once_with_no_plan()
    {
        var client = factory.AsUser(TestData.NewUser("try-no-plan"));
        for (var round = 0; round < 3; round++)
        {
            await Task.WhenAll(Answer(client, "leave"), Answer(client, "leave"));
            Assert.Equal([("leave", "quiet")], Tries(await All(client)));
            await Task.WhenAll(Undo(client, "leave"), Undo(client, "leave"));
            Assert.Empty(Tries(await All(client)));
        }
    }

    [Fact]
    public async Task A_hand_edit_at_the_same_moment_as_Confirm_loses_neither()
    {
        var (client, _, _) = await Someone("try-and-edit");
        var first = Workouts(await Plan(client))[0].GetProperty("id").GetGuid();
        async Task Rows(int sets) => await Json(await client.PutAsJsonAsync($"/api/plan/workouts/{first}", new
        {
            exercises = new object[]
            {
                new { exerciseId = Bench, sets = 3, repMin = 8, repMax = 10, restSeconds = 120 },
                new { exerciseId = Row, sets, repMin = 8, repMax = 10, restSeconds = 120 },
            },
        }));

        for (var round = 0; round < 3; round++)
        {
            await Task.WhenAll(Rows(2), Answer(client, "sets"));
            var workouts = Workouts(await Plan(client));
            // The edit is of the first workout, so the second one's bench has its set whichever came first.
            Assert.Equal(2, workouts[0].GetProperty("exercises")[1].GetProperty("sets").GetInt32());
            Assert.Equal(4, workouts[1].GetProperty("exercises")[0].GetProperty("sets").GetInt32());
            await Undo(client, "sets");
            await Rows(3);
        }
    }

    [Fact]
    public async Task A_try_follows_the_block_started_again_and_its_undo()
    {
        var (client, _, _) = await Someone("try-again");
        await Answer(client, "sets");
        // The plan's break starts from a workout done in it.
        await Log(client, Today, (Row, 50));

        factory.Clock.UtcNow = Start.AddDays(22);
        await Json(await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" }));
        Assert.Equal([("sets", "trying")], Tries(await All(client)));
        await Json(await client.DeleteAsync("/api/plan/return"));
        Assert.Equal([("sets", "trying")], Tries(await All(client)));

        await Json(await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" }));
        Assert.All(Firsts(await Answer(client, "back")), first => Assert.Equal((Bench, 3, 8), first));
        Assert.All(Firsts(await Undo(client, "back")), first => Assert.Equal((Bench, 4, 8), first));
    }

    [Fact]
    public async Task A_try_that_is_over_is_kept_and_the_lift_left_alone_for_a_while()
    {
        var (client, _, _) = await Someone("try-keep");
        await Answer(client, "sets");

        factory.Clock.UtcNow = Start.AddDays(28);
        Assert.Equal([("sets", "over")], Tries(await All(client)));

        var kept = await Answer(client, "keep");
        Assert.Equal([("sets", "quiet")], Tries(kept));
        Assert.Equal(Today.AddDays(28 + 56), kept.GetProperty("tries")[0].GetProperty("quietUntil").Deserialize<DateOnly>());
        Assert.All(Firsts(kept), first => Assert.Equal(4, first.Sets));

        Assert.Equal([("sets", "over")], Tries(await Undo(client, "keep")));

        await Answer(client, "keep");
        factory.Clock.UtcNow = Start.AddDays(28 + 56);
        Assert.Empty(Tries(await All(client)));
    }

    [Fact]
    public async Task Go_back_takes_the_change_out_and_Undo_puts_it_in_again()
    {
        var (client, _, plan) = await Someone("try-back");
        var before = await Shape(client);
        await Answer(client, "reps");
        var tried = await Shape(client);

        factory.Clock.UtcNow = Start.AddDays(28);
        var back = await Answer(client, "back");
        Assert.Empty(Tries(back));
        Assert.Equal(before, await Shape(client));
        await Answer(client, "back");

        var again = await Undo(client, "back");
        Assert.Equal([("reps", "over")], Tries(again));
        Assert.Equal(tried, await Shape(client));
        Assert.Equal(new string?[] { "try", "tryBack", "try" }, (await Reasons(client, plan))[^3..]);
    }

    [Fact]
    public async Task A_try_over_a_try_puts_the_first_back_and_Undo_brings_it_in_again()
    {
        var (client, _, plan) = await Someone("try-over-try");
        var before = await Shape(client);
        await Answer(client, "sets");
        var sets = await Shape(client);
        var versions = (await Reasons(client, plan)).Length;

        factory.Clock.UtcNow = Start.AddMinutes(1);
        var reps = await Answer(client, "reps");
        Assert.All(Firsts(reps), first => Assert.Equal((Bench, 3, 5), first));
        Assert.Equal([("reps", "trying")], Tries(reps));
        Assert.Equal(versions + 1, (await Reasons(client, plan)).Length);

        var undone = await Undo(client, "reps");
        Assert.Equal([("sets", "trying")], Tries(undone));
        Assert.Equal(sets, await Shape(client));

        await Undo(client, "reps");
        Assert.Equal(sets, await Shape(client));

        await Undo(client, "sets");
        Assert.Equal(before, await Shape(client));
    }

    [Fact]
    public async Task A_swap_comes_back_by_itself_once_however_many_read_it()
    {
        var (client, _, plan) = await Someone("try-swap");
        var before = await Shape(client);
        var swapped = await Answer(client, "swap");
        Assert.All(Firsts(swapped), first => Assert.NotEqual(Bench, first.Id));
        // Asked again while it runs, the options are still the lift's own.
        var options = await client.GetFromJsonAsync<JsonElement>($"/api/plan/tries/{Bench}?reading=flat");
        Assert.Equal(plan, options.GetProperty("planId").GetGuid());
        var versions = (await Reasons(client, plan)).Length;

        factory.Clock.UtcNow = Start.AddDays(28);
        var reads = await Task.WhenAll(All(client), All(client), All(client));
        Assert.All(reads, read => Assert.All(Firsts(read), first => Assert.Equal(Bench, first.Id)));
        Assert.Empty(Tries(await All(client)));
        Assert.Equal(before, await Shape(client));
        Assert.Equal(versions + 1, (await Reasons(client, plan)).Length);
    }

    /// <summary>
    /// Another priority picked while a swap runs. Once the swap is over the plan has what picking it with no swap gives:
    /// no exercise the stand-in made needless is missing, and none it needed is left.
    /// </summary>
    [Theory]
    [InlineData("muscle", 2, 60, "muscle:lower-back", "romanian-deadlift")]
    [InlineData("strength", 3, 60, "group:legs", "barbell-deadlift")]
    [InlineData("strength", 4, 45, "muscle:lower-back", "barbell-deadlift")]
    [InlineData("strength", 2, 75, "muscle:hamstrings", "barbell-deadlift")]
    public async Task Priorities_changed_while_a_swap_runs_come_out_as_they_would_without_it(string goal, int days, int minutes, string first, string lift)
    {
        async Task<(HttpClient Client, Guid Plan)> Planned(string name)
        {
            factory.Clock.UtcNow = Start;
            var client = factory.AsUser(TestData.NewUser(name));
            await Json(await client.PutAsJsonAsync("/api/plan", With(null, first)), HttpStatusCode.Created);
            await Log(client, Today.AddDays(-1), (lift, 100));
            return (client, (await Plan(client)).GetProperty("id").GetGuid());
        }

        object With(Guid? planId, params string[] priorities) => new
        {
            planId, goal, weekdays = Enumerable.Range(0, days).ToArray(), minutes, experience = "some",
            equipment = new[] { "gym" }, goEasy = Array.Empty<string>(), timeZone = "UTC", priorities,
        };

        static string[][] Sets(JsonElement plan) =>
        [
            .. Workouts(plan).Select(workout => workout.GetProperty("exercises").EnumerateArray()
                .Select(item => $"{item.GetProperty("exerciseId").GetString()} {item.GetProperty("sets").GetInt32()}").Order(StringComparer.Ordinal).ToArray()),
        ];

        var (plain, plainPlan) = await Planned("try-priorities-plain");
        var expected = Sets(await Json(await plain.PutAsJsonAsync("/api/plan", With(plainPlan, first, "muscle:biceps"))));

        var (back, backPlan) = await Planned("try-priorities-back");
        await Answer(back, "swap", lift);
        var preview = Sets(await Json(await back.PostAsJsonAsync("/api/plan/preview", With(backPlan, first, "muscle:biceps"))));
        Assert.Equal(preview, Sets(await Json(await back.PutAsJsonAsync("/api/plan", With(backPlan, first, "muscle:biceps")))));
        Assert.DoesNotContain(preview, workout => workout.Any(item => item.StartsWith($"{lift} ", StringComparison.Ordinal)));
        Assert.Equal(expected, Sets((await Undo(back, "swap", lift)).GetProperty("plan")));

        var (over, overPlan) = await Planned("try-priorities-over");
        await Answer(over, "swap", lift);
        await Json(await over.PutAsJsonAsync("/api/plan", With(overPlan, first, "muscle:biceps")));
        factory.Clock.UtcNow = Start.AddDays(28);
        Assert.Equal(expected, Sets(await Plan(over)));
    }

    /// <summary>
    /// The same plan to the last set, in its order and as the app made it: a workout isn't left marked as edited by hand
    /// because the priorities changed while something was tried (#610).
    /// </summary>
    [Theory]
    [InlineData("swap", "dumbbell-lunges", "group:legs", null)]
    [InlineData("swap", "romanian-deadlift", null, "muscle:lower-back")]
    [InlineData("reps", "dumbbell-lunges", "group:legs", null)]
    public async Task A_workout_is_as_the_app_made_it_after_a_try_the_priorities_changed_during(string answer, string lift, string? first, string? then)
    {
        object With(Guid? planId, string? priority) => new
        {
            planId, goal = "muscle", weekdays = new[] { 0, 1, 2 }, minutes = 60, experience = "some",
            equipment = new[] { "gym" }, goEasy = Array.Empty<string>(), timeZone = "UTC", priorities = priority is null ? [] : new[] { priority },
        };

        async Task<JsonElement> Planned(string name, bool tried)
        {
            factory.Clock.UtcNow = Start;
            var client = factory.AsUser(TestData.NewUser(name));
            await Json(await client.PutAsJsonAsync("/api/plan", With(null, first)), HttpStatusCode.Created);
            await Log(client, Today.AddDays(-1), (lift, 100));
            var plan = (await Plan(client)).GetProperty("id").GetGuid();
            if (tried)
            {
                await Answer(client, answer, lift);
            }

            var changed = await Json(await client.PutAsJsonAsync("/api/plan", With(plan, then)));
            return tried ? (await Undo(client, answer, lift)).GetProperty("plan") : changed;
        }

        static string[] Shapes(JsonElement plan) =>
            [.. Workouts(plan).Select(workout => $"{workout.GetProperty("edited").GetBoolean()} {workout.GetProperty("minutes").GetInt32()} {workout.GetProperty("exercises").GetRawText()}")];

        Assert.Equal(Shapes(await Planned("try-mark-plain", tried: false)), Shapes(await Planned("try-mark-tried", tried: true)));
    }

    /// <summary>
    /// A workout put in another order by hand while something is tried stays marked as edited after going back, also when
    /// the only exercise passed is one the priorities brought in (#635).
    /// </summary>
    [Theory]
    [InlineData("swap", "barbell-deadlift")]
    [InlineData("reps", "seated-dumbbell-press")]
    public async Task A_workout_reordered_by_hand_during_a_try_is_still_edited_after_going_back(string answer, string lift)
    {
        async Task<JsonElement> Reordered(string name, bool tried)
        {
            factory.Clock.UtcNow = Start;
            var client = factory.AsUser(TestData.NewUser(name));
            await Json(
                await client.PutAsJsonAsync("/api/plan", new
                {
                    goal = "strength", weekdays = new[] { 0, 2, 4 }, minutes = 45, experience = "some", equipment = new[] { "gym" },
                    goEasy = Array.Empty<string>(), timeZone = "UTC", priorities = new[] { "area:rear" },
                }),
                HttpStatusCode.Created);
            await Log(client, Today.AddDays(-1), (lift, 100));
            if (tried)
            {
                await Answer(client, answer, lift);
            }

            // The editor sends an exercise without what the priorities did to it.
            var workout = Workouts(await Plan(client))[1];
            var exercises = workout.GetProperty("exercises").EnumerateArray().Select(item => JsonNode.Parse(item.GetRawText())!.AsObject()).ToList();
            Assert.True((bool?)exercises[3]["added"]);
            foreach (var item in exercises)
            {
                item["restSeconds"] = (int)item["restSeconds"]! + ((int?)item["restCut"] ?? 0);
                item.Remove("restCut");
                item.Remove("lean");
                item.Remove("grow");
            }

            var edited = await Json(await client.PutAsJsonAsync(
                $"/api/plan/workouts/{workout.GetProperty("id").GetGuid()}", new { exercises = new[] { exercises[0], exercises[1], exercises[3], exercises[2] } }));
            return Workouts(tried ? (await Undo(client, answer, lift)).GetProperty("plan") : edited)[1];
        }

        static string Shape(JsonElement workout) =>
            $"{workout.GetProperty("edited").GetBoolean()} {workout.GetProperty("minutes").GetInt32()} {workout.GetProperty("exercises").GetRawText()}";

        var expected = Shape(await Reordered("try-order-plain", tried: false));
        Assert.StartsWith("True ", expected, StringComparison.Ordinal);
        Assert.Equal(expected, Shape(await Reordered("try-order-tried", tried: true)));
    }

    [Fact]
    public async Task Leave_it_be_is_quiet_and_can_be_undone()
    {
        var (client, _, _) = await Someone("try-leave");
        var before = await Shape(client);
        var left = await Answer(client, "leave");
        Assert.Equal([("leave", "quiet")], Tries(left));
        Assert.Equal(Today.AddDays(56), left.GetProperty("tries")[0].GetProperty("quietUntil").Deserialize<DateOnly>());
        Assert.Equal(before, await Shape(client));

        Assert.Empty(Tries(await Undo(client, "leave")));
        Assert.Equal(LiftTryEndpoints.NothingToKeep, await Error(client.PutAsJsonAsync($"/api/plan/tries/{Bench}", new { answer = "keep" })));
    }

    [Fact]
    public async Task A_lighter_week_is_taken_and_undone_until_it_has_begun()
    {
        var (client, _, _) = await Someone("try-lighter");
        var taken = await Json(await client.PutAsJsonAsync($"/api/plan/tries/{Bench}", new { answer = "lighter", reading = "slip" }));
        var next = Assert.Single(TestData.LighterPlaces(taken.GetProperty("plan")));
        Assert.Equal([("lighter", "trying")], Tries(taken));

        // Another option is read with the lighter week taken back, as Confirm would.
        async Task<int[]> LighterPlaces() => TestData.LighterPlaces(await client.GetFromJsonAsync<JsonElement>($"/api/plan/tries/{Bench}?reading=slip"));
        Assert.Empty(await LighterPlaces());

        var undone = await Undo(client, "lighter");
        Assert.Empty(TestData.LighterPlaces(undone.GetProperty("plan")));

        await Answer(client, "lighter");
        var workout = Workouts(await Plan(client))[0].GetProperty("id").GetGuid();
        await Json(await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new { date = Today, timeZone = "UTC", status = "done", planWorkoutId = workout, sequencePosition = next }), HttpStatusCode.Created);
        await Error(client.DeleteAsync($"/api/plan/tries/{Bench}?answer=lighter"), HttpStatusCode.Conflict);
        var kept = TestData.LighterPlaces(await Plan(client));
        Assert.Equal([next], kept);
        Assert.Equal(kept, await LighterPlaces());
    }

    [Fact]
    public async Task A_lighter_week_undone_from_the_plan_ends_the_try()
    {
        var (client, _, _) = await Someone("try-lighter-plan");
        await Answer(client, "lighter");
        await Json(await client.DeleteAsync("/api/plan/lighter"));
        Assert.Empty(Tries(await All(client)));

        // Nor is the lift left alone for a while after the week it never had.
        factory.Clock.UtcNow = Start.AddDays(7);
        Assert.Empty(Tries(await All(client)));
    }

    /// <summary>
    /// A new split and Start the block again both start the sequence again, with no lighter week in it. Undoing the
    /// answer given before or after that puts none at the old place.
    /// </summary>
    [Theory]
    [InlineData("split", "back", true)]
    [InlineData("split", "leave", false)]
    [InlineData("again", "back", true)]
    [InlineData("again", "leave", true)]
    [InlineData("again", "leave", false)]
    public async Task A_lighter_week_stays_out_of_a_sequence_started_after_it(string change, string answer, bool answeredFirst)
    {
        var (client, _, _) = await Someone("try-lighter-old");
        await Answer(client, "lighter");
        await Log(client, Today, (Row, 50));
        if (answeredFirst)
        {
            await Answer(client, answer);
        }

        if (change == "split")
        {
            await Json(await client.PutAsJsonAsync("/api/plan", Answers(weekdays: [0, 1, 3, 4])));
        }
        else
        {
            factory.Clock.UtcNow = Start.AddDays(22);
            await Json(await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" }));
        }

        if (!answeredFirst)
        {
            await Answer(client, answer);
        }

        Assert.Empty(Tries(await Undo(client, answer)));
        Assert.Empty(TestData.LighterPlaces(await Plan(client)));
    }

    [Fact]
    public async Task The_workout_screen_starts_at_a_trys_weight_until_the_lift_is_done_again()
    {
        var (client, _, _) = await Someone("try-start");
        async Task<JsonElement> Previous() =>
            (await client.GetFromJsonAsync<JsonElement>($"/api/workouts/previous?exercise={Bench}")).GetProperty("exercises").GetProperty(Bench);

        Assert.Equal(JsonValueKind.Null, (await Previous()).GetProperty("start").ValueKind);
        // Confirmed after the lift was done, on the same day.
        await Log(client, Today, (Bench, 70));
        factory.Clock.UtcNow = Start.AddHours(1);
        await Answer(client, "easier");
        var start = (await Previous()).GetProperty("start");
        Assert.Equal((62.5m, "easier"), (start.GetProperty("kg").GetDecimal(), start.GetProperty("kind").GetString()));

        factory.Clock.UtcNow = Start.AddDays(1);
        await Log(client, Today.AddDays(1), (Bench, 62.5m));
        Assert.Equal(JsonValueKind.Null, (await Previous()).GetProperty("start").ValueKind);
    }

    [Fact]
    public async Task A_lighter_week_first_doesnt_use_up_a_trys_weight()
    {
        var (client, _, _) = await Someone("try-start-lighter");
        async Task<JsonValueKind> Starts() =>
            (await client.GetFromJsonAsync<JsonElement>($"/api/workouts/previous?exercise={Bench}")).GetProperty("exercises").GetProperty(Bench).GetProperty("start").ValueKind;

        await Json(await client.PutAsJsonAsync("/api/plan/lighter", new { position = 0 }));
        factory.Clock.UtcNow = Start.AddHours(1);
        await Answer(client, "easier");
        var workouts = Workouts(await Plan(client)).Select(item => item.GetProperty("id").GetGuid()).ToList();
        for (var place = 0; place < 3; place++)
        {
            Assert.Equal(JsonValueKind.Object, await Starts());
            factory.Clock.UtcNow = Start.AddDays(place + 1);
            await Done(client, Today.AddDays(place + 1), workouts[place % workouts.Count], place, 62.5m, 3);
        }

        // The third is the first after the lighter week.
        Assert.Equal(JsonValueKind.Null, await Starts());
    }

    // Lighter legs, the first workout back and back in after a sore joint are lighter on days the calendar doesn't know.
    [Fact]
    public async Task A_trys_weight_waits_for_a_workout_that_wasnt_lighter_for_the_lift()
    {
        var (client, _, _) = await Someone("try-start-said");
        async Task<JsonValueKind> Starts() =>
            (await client.GetFromJsonAsync<JsonElement>($"/api/workouts/previous?exercise={Bench}")).GetProperty("exercises").GetProperty(Bench).GetProperty("start").ValueKind;
        async Task<JsonElement> Save(Guid id, int day, string[]? lighter, HttpStatusCode code = HttpStatusCode.Created) =>
            await Json(await client.PutAsJsonAsync($"/api/workouts/{id}", new
            {
                date = Today.AddDays(day),
                timeZone = "UTC",
                lighter,
                sets = new[] { Bench, Row }.Select((lift, block) => new { exerciseId = lift, block, type = "working", kg = 60m, reps = 8, rir = 3, doneAt = Start }),
            }), code);

        factory.Clock.UtcNow = Start.AddHours(1);
        await Answer(client, "easier");
        factory.Clock.UtcNow = Start.AddDays(1);
        var first = Guid.NewGuid();
        // One that isn't in the workout is left out.
        var saved = await Save(first, 1, [Bench, "barbell-squat"]);
        Assert.Equal([Bench], saved.GetProperty("lighter").EnumerateArray().Select(item => item.GetString()));
        Assert.Equal(JsonValueKind.Object, await Starts());

        // An edit that doesn't say keeps it.
        await Save(first, 1, null, HttpStatusCode.OK);
        Assert.Equal(JsonValueKind.Object, await Starts());

        // Another lift was the lighter one.
        factory.Clock.UtcNow = Start.AddDays(2);
        await Save(Guid.NewGuid(), 2, [Row]);
        Assert.Equal(JsonValueKind.Null, await Starts());
    }

    [Fact]
    public async Task A_workout_at_its_usual_weights_uses_up_a_trys_weight_on_a_lighter_day_too()
    {
        var (client, _, _) = await Someone("try-start-free");
        async Task<JsonValueKind> Starts() =>
            (await client.GetFromJsonAsync<JsonElement>($"/api/workouts/previous?exercise={Bench}")).GetProperty("exercises").GetProperty(Bench).GetProperty("start").ValueKind;
        object Workout(string[]? lighter) => new
        {
            date = Today.AddDays(1),
            timeZone = "UTC",
            lighter,
            sets = new[] { new { exerciseId = Bench, block = 0, type = "working", kg = 62.5m, reps = 8, rir = 3, doneAt = Start } },
        };

        factory.Clock.UtcNow = Start.AddHours(1);
        await Answer(client, "easier");
        await Json(await client.PostAsJsonAsync("/api/life", new { kind = "sick", from = Today, to = Today.AddDays(2), mode = "lighter" }));
        factory.Clock.UtcNow = Start.AddDays(1);
        var id = Guid.NewGuid();
        // An app that doesn't say which: the day was a lighter one.
        await Json(await client.PutAsJsonAsync($"/api/workouts/{id}", Workout(null)), HttpStatusCode.Created);
        Assert.Equal(JsonValueKind.Object, await Starts());
        // A free workout isn't made lighter, so it showed the try's weight.
        await Json(await client.PutAsJsonAsync($"/api/workouts/{id}", Workout([])));
        Assert.Equal(JsonValueKind.Null, await Starts());
    }

    [Fact]
    public async Task Effort_is_held_against_the_week_the_last_day_was_in()
    {
        var (client, _, _) = await Someone("try-effort");
        async Task<JsonElement> Effort() =>
            (await client.GetFromJsonAsync<JsonElement>($"/api/plan/tries/{Bench}?reading=slip")).GetProperty("options")[0].GetProperty("effort");
        async Task<int?[]> Asked() =>
        [
            .. (await client.GetFromJsonAsync<JsonElement>("/api/workouts/numbers?range=30d")).GetProperty("lifts").EnumerateArray()
                .Single(lift => lift.GetProperty("exerciseId").GetString() == Bench).GetProperty("points").EnumerateArray()
                .Select(point => point.TryGetProperty("planRir", out var rir) ? rir.GetInt32() : (int?)null),
        ];

        // Yesterday's workout wasn't from the plan.
        Assert.Equal(JsonValueKind.Null, (await Effort()).ValueKind);
        Assert.Equal([null], await Asked());

        // The block's fifth week asks for 1 left; the sixth is lighter, so the next working week is a new block's first.
        await Done(client, Today, Workouts(await Plan(client))[0].GetProperty("id").GetGuid(), 8, 70, 1);
        var effort = await Effort();
        Assert.Equal((1m, 1), (effort.GetProperty("from").GetDecimal(), effort.GetProperty("planned").GetInt32()));
        Assert.Equal([null, 1], await Asked());
    }

    [Fact]
    public async Task A_swap_starts_the_new_exercise_at_the_weight_last_done_with_it()
    {
        var (client, _, _) = await Someone("try-swap-start");
        var options = await client.GetFromJsonAsync<JsonElement>($"/api/plan/tries/{Bench}?reading=flat");
        var to = options.GetProperty("options")[2].GetProperty("swapTo").GetString()!;
        await Log(client, Today.AddDays(-2), (to, 30));

        factory.Clock.UtcNow = Start.AddHours(1);
        await Answer(client, "swap");
        var found = (await client.GetFromJsonAsync<JsonElement>($"/api/workouts/previous?exercise={to}&exercise={Bench}")).GetProperty("exercises");
        var start = found.GetProperty(to).GetProperty("start");
        Assert.Equal((30m, "swap"), (start.GetProperty("kg").GetDecimal(), start.GetProperty("kind").GetString()));
        Assert.Equal(JsonValueKind.Null, found.GetProperty(Bench).GetProperty("start").ValueKind);
    }

    [Fact]
    public async Task A_break_wins_over_a_trys_weight()
    {
        var (client, _, _) = await Someone("try-break");
        factory.Clock.UtcNow = Start.AddDays(40);
        await Answer(client, "reps");
        var bench = (await client.GetFromJsonAsync<JsonElement>($"/api/workouts/previous?exercise={Bench}")).GetProperty("exercises").GetProperty(Bench);
        Assert.Equal(JsonValueKind.Object, bench.GetProperty("back").ValueKind);
        Assert.Equal(JsonValueKind.Null, bench.GetProperty("start").ValueKind);
    }

    [Fact]
    public async Task Someone_elses_tries_and_plan_are_never_touched()
    {
        var (client, _, _) = await Someone("try-mine");
        await Answer(client, "sets");
        var mine = await Shape(client);

        var stranger = factory.AsUser(TestData.NewUser("try-stranger"));
        var options = await stranger.GetFromJsonAsync<JsonElement>($"/api/plan/tries/{Bench}?reading=flat");
        Assert.Equal(JsonValueKind.Null, options.GetProperty("planId").ValueKind);
        Assert.Empty(options.GetProperty("options").EnumerateArray());
        Assert.Empty(Tries(await Undo(stranger, "sets")));
        await Error(stranger.PutAsJsonAsync($"/api/plan/tries/{Bench}", new { answer = "sets" }));
        await Error(stranger.PutAsJsonAsync($"/api/plan/tries/{Bench}", new { answer = "back" }));

        Assert.Equal([("sets", "trying")], Tries(await All(client)));
        Assert.Equal(mine, await Shape(client));
    }

    [Fact]
    public async Task A_try_whose_plan_was_remade_or_ended_is_over()
    {
        var (client, user, plan) = await Someone("try-replaced");
        await Answer(client, "swap");
        var remade = await Json(await client.PutAsJsonAsync("/api/plan", Answers("strength")));
        Assert.Equal(plan, remade.GetProperty("id").GetGuid());
        Assert.Empty(Tries(await All(client)));

        // Ended: its swap is never put back into it.
        var (other, otherUser, _) = await Someone("try-ended");
        await Answer(other, "swap");
        Assert.Equal(HttpStatusCode.NoContent, (await other.DeleteAsync("/api/plan")).StatusCode);
        factory.Clock.UtcNow = Start.AddDays(28);
        Assert.Empty(Tries(await All(other)));
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        Assert.Equal(TryStates.Open, (await db.LiftTries.SingleAsync(row => row.UserId == otherUser)).State);

        await Json(await client.PostAsync("/api/reset/training", null));
        await Json(await other.PostAsync("/api/reset/training", null));
        Assert.False(await db.LiftTries.AnyAsync(row => row.UserId == user || row.UserId == otherUser));
    }

    [Fact]
    public async Task A_phone_a_time_zone_away_can_still_confirm()
    {
        var (client, _, _) = await Someone("try-zones");
        async Task<DateOnly> From(DateOnly from) =>
            (await Json(await client.PutAsJsonAsync($"/api/plan/tries/{Bench}", new { answer = "sets", from }))).GetProperty("tries")[0].GetProperty("from").Deserialize<DateOnly>();

        // Its yesterday is the account's today, and its last day one past the account's.
        Assert.Equal(Today, await From(Today.AddDays(-1)));
        await Undo(client, "sets");
        Assert.Equal(Today.AddDays(22), await From(Today.AddDays(22)));
    }

    [Fact]
    public async Task What_is_not_on_offer_is_refused()
    {
        var (client, _, _) = await Someone("try-refused");
        var before = await Shape(client);

        await Error(client.GetAsync("/api/plan/tries/no-such-lift?reading=flat"), HttpStatusCode.NotFound);
        await Error(client.PutAsJsonAsync("/api/plan/tries/no-such-lift", new { answer = "sets" }), HttpStatusCode.NotFound);
        await Error(client.GetAsync($"/api/plan/tries/{Bench}?reading=up"));
        await Error(client.PutAsJsonAsync($"/api/plan/tries/{Bench}", new { answer = "more" }));
        await Error(client.PutAsJsonAsync($"/api/plan/tries/{Bench}", new { answer = "sets", from = Today.AddDays(-2) }));
        await Error(client.PutAsJsonAsync($"/api/plan/tries/{Bench}", new { answer = "sets", from = Today.AddDays(23) }));
        // Easier sets are for a slipping lift.
        await Error(client.PutAsJsonAsync($"/api/plan/tries/{Bench}", new { answer = "easier", reading = "flat" }));
        await Error(client.PutAsJsonAsync($"/api/plan/tries/{Bench}", new { answer = "back" }));
        Assert.Equal(before, await Shape(client));
        Assert.Empty(Tries(await All(client)));

        // Refused over a running try, that try runs on.
        await Answer(client, "sets");
        var tried = await Shape(client);
        await Error(client.PutAsJsonAsync($"/api/plan/tries/{Bench}", new { answer = "easier", reading = "flat" }));
        Assert.Equal(tried, await Shape(client));
        Assert.Equal([("sets", "trying")], Tries(await All(client)));
    }
}
