using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using GymBro.Api.Ai;
using GymBro.Api.Data;
using GymBro.Api.Training;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using ModelContextProtocol.Client;
using ModelContextProtocol.Protocol;
using ModelContextProtocol.Server;

namespace GymBro.Api.Tests;

/// <summary>What an AI you connect can and can't do (README → Connected AIs), through the client an AI app uses.</summary>
[Collection(ApiCollection.Name)]
public sealed partial class ConnectedAiTests(ApiFactory factory)
{
    // Tuesday 29 December 2026; its week starts on Monday the 28th.
    private static readonly DateTimeOffset Now = new(2026, 12, 29, 12, 0, 0, TimeSpan.Zero);

    private static readonly string[] ToolNames = ["check_meal", "check_plan", "check_swap", "check_weigh_in", "draft_plan", "find_foods", "get_food", "get_log_overview", "get_next_workout", "get_plan", "get_strength", "get_swaps", "get_week", "get_weight", "get_workouts", "how_it_works", "log_meal", "log_weigh_in", "prepare_meal", "prepare_swap", "prepare_weigh_in", "save_plan", "save_swap", "show_week", "undo_meal", "undo_plan", "undo_swap", "undo_weigh_in"];

    private static readonly string[] AskingTools = ["ask_to_log_meal", "ask_to_log_weigh_in", "ask_to_save_plan", "ask_to_save_swap"];

    [Fact]
    public async Task A_key_opens_the_tools_and_nothing_else()
    {
        using var person = await SignIn("ai-doors");
        var (_, key) = await Connect(person);

        await using var ai = await Open(key);
        Assert.Equal(ToolNames, (await ai.ListToolsAsync()).Select(tool => tool.Name).Order());

        using var withKey = factory.CreateClient();
        withKey.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", key);
        Assert.Equal(HttpStatusCode.Unauthorized, (await withKey.GetAsync("/api/me")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await withKey.GetAsync("/api/ai/connections")).StatusCode);

        // And the app's own sign-in doesn't open the tools.
        Assert.Equal(HttpStatusCode.Unauthorized, await Knock(person));
        Assert.Equal(HttpStatusCode.Unauthorized, await Knock(factory.CreateClient()));
        using var wrong = factory.CreateClient();
        wrong.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", AiKeys.New());
        Assert.Equal(HttpStatusCode.Unauthorized, await Knock(wrong));
    }

    [Fact]
    public async Task A_key_is_shown_once_and_only_its_hash_is_kept()
    {
        using var person = await SignIn("ai-once");
        var made = await person.PostAsync("/api/ai/connections", null);
        Assert.True(made.Headers.CacheControl?.NoStore);
        var key = (await made.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("key").GetString()!;

        Assert.StartsWith(AiKeys.Prefix, key);
        Assert.DoesNotContain(key, await person.GetStringAsync("/api/ai/connections"));
        await using var scope = factory.Services.CreateAsyncScope();
        var hashes = await scope.ServiceProvider.GetRequiredService<AppDbContext>().AiTokens.Select(row => row.Hash).ToListAsync();
        Assert.Contains(AiKeys.Hash(key), hashes);
        Assert.DoesNotContain(hashes, hash => hash.Contains(key));
    }

    [Fact]
    public async Task A_key_stops_when_its_disconnected_and_after_its_last_day()
    {
        using var person = await SignIn("ai-ends");
        var (first, firstKey) = await Connect(person);
        var (_, secondKey) = await Connect(person);

        Assert.Equal(HttpStatusCode.NoContent, (await person.DeleteAsync($"/api/ai/connections/{first}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await person.DeleteAsync($"/api/ai/connections/{first}")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, await Knock(WithKey(firstKey)));
        Assert.Equal(HttpStatusCode.OK, await Knock(WithKey(secondKey)));

        factory.Clock.UtcNow = Now.AddDays(AiLimits.KeyDays).AddMinutes(-1);
        Assert.Equal(HttpStatusCode.OK, await Knock(WithKey(secondKey)));
        factory.Clock.UtcNow = Now.AddDays(AiLimits.KeyDays);
        Assert.Equal(HttpStatusCode.Unauthorized, await Knock(WithKey(secondKey)));
    }

    [Fact]
    public async Task Trying_keys_gets_slowed_down_for_that_address_but_not_for_a_key_that_works()
    {
        using var person = await SignIn("ai-guess");
        var (_, key) = await Connect(person);
        var (_, unused) = await Connect(person);
        const string address = "2001:db8:1:2::3";
        Assert.Equal(HttpStatusCode.OK, await Knock(WithKey(key, address)));
        for (var tried = 1; tried < AiLimits.KeysPerMinute; tried++)
        {
            Assert.Equal(HttpStatusCode.Unauthorized, await Knock(WithKey(AiKeys.New(), address)));
        }

        var slowed = await Send(WithKey(AiKeys.New(), address));
        Assert.Equal(HttpStatusCode.TooManyRequests, slowed.StatusCode);
        Assert.Equal(TimeSpan.FromMinutes(1), slowed.Headers.RetryAfter!.Delta);
        Assert.Equal("Too many wrong keys. Try again in a minute.", (await slowed.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString());

        // A right guess is refused as well.
        Assert.Equal(HttpStatusCode.TooManyRequests, await Knock(WithKey(unused, address)));
        Assert.Equal(HttpStatusCode.OK, await Knock(WithKey(unused)));

        // The same network has more addresses than anyone could count. Another network is someone else.
        Assert.Equal(HttpStatusCode.TooManyRequests, await Knock(WithKey(AiKeys.New(), "2001:db8:1:2:ffff::9")));
        Assert.Equal(HttpStatusCode.Unauthorized, await Knock(WithKey(AiKeys.New(), "2001:db8:1:3::3")));
        Assert.Equal(HttpStatusCode.OK, await Knock(WithKey(key, address)));
    }

    [Fact]
    public async Task An_AI_that_goes_on_with_an_ended_key_gets_slowed_down_too()
    {
        using var person = await SignIn("ai-ended-again");
        var (id, key) = await Connect(person);
        using var ai = WithKey(key, "203.0.113.7");
        Assert.Equal(HttpStatusCode.OK, await Knock(ai));
        await person.DeleteAsync($"/api/ai/connections/{id}");

        for (var tried = 0; tried < AiLimits.KeysPerMinute; tried++)
        {
            Assert.Equal(HttpStatusCode.Unauthorized, await Knock(ai));
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, await Knock(ai));
    }

    [Fact]
    public async Task A_person_has_five_connections_at_most_each_with_its_own_name()
    {
        using var person = await SignIn("ai-five");
        for (var made = 0; made < AiLimits.Connections; made++)
        {
            factory.Clock.UtcNow = Now.AddMinutes(made);
            await Connect(person);
        }

        var full = await person.PostAsync("/api/ai/connections", null);
        Assert.Equal(HttpStatusCode.Conflict, full.StatusCode);
        Assert.Equal(AiConnections.TooMany, (await full.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString());
        Assert.Equal(
            ["Claude Code", "Claude Code 2", "Claude Code 3", "Claude Code 4", "Claude Code 5"],
            (await Listed(person)).Select(row => row.GetProperty("name").GetString()));
    }

    [Fact]
    public async Task Nobody_else_sees_or_changes_a_connection()
    {
        using var person = await SignIn("ai-mine");
        using var stranger = await SignIn("ai-stranger");
        var (id, _) = await Connect(person);

        Assert.Empty(await Listed(stranger));
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.GetAsync($"/api/ai/connections/{id}/calls")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Allow(stranger, id, "food")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.DeleteAsync($"/api/ai/connections/{id}")).StatusCode);
        Assert.Single(await Listed(person));
    }

    [Fact]
    public async Task An_ai_reads_its_own_persons_days_only()
    {
        var mine = TestData.NewUser("ai-own");
        var theirs = TestData.NewUser("ai-other");
        using var person = await SignInAs(mine);
        using var other = await SignInAs(theirs);
        await Save([Food(mine, 27, 1800), Food(theirs, 27, 3333), Food(theirs, 25, 3333), Weight(mine, 27, 80), Weight(theirs, 27, 111), Weight(theirs, 25, 111)]);
        await Train(person, 27, 100);
        await Train(other, 27, 222);
        await Train(other, 25, 222);
        await MakePlan(other);
        await Sick(other, 27);
        var (id, key) = await Connect(person);
        await Allow(person, id, "food", "training", "notes", "plans", "meals");
        await using var ai = await Open(key);

        foreach (var tool in ToolNames.Except([.. SavingTools, .. LoggingTools, .. WeighInTools, "prepare_meal", "prepare_swap", "prepare_weigh_in"]))
        {
            // Without the ids: they're random, so one can hold these numbers by chance.
            var text = Regex.Replace(await Text(ai, tool, tool == "draft_plan" ? EverythingAsked : Needed(tool)), "[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}", "");
            Assert.DoesNotContain("3333", text);
            Assert.DoesNotContain("111", text);
            Assert.DoesNotContain("222", text);
        }

        Assert.StartsWith("No Gym or Hybrid plan is running", await Refused(ai, "prepare_swap", Swaps(("squats", "leg press", null))));
        Assert.Equal(1800, (await Ask(ai, "get_food")).GetProperty("averages").GetProperty("eaten").GetProperty("kcal").GetDecimal());
        var log = await Ask(ai, "get_log_overview");
        Assert.All(["food", "weight", "workouts"], kind => Assert.Equal(1, log.GetProperty(kind).GetProperty("daysLogged").GetInt32()));
        Assert.Equal("""{"running":0,"past":0}""", log.GetProperty("plans").GetRawText());
        Assert.Equal("""{"count":0}""", log.GetProperty("lifeEvents").GetRawText());
    }

    [Fact]
    public async Task Whats_switched_off_is_refused_by_name_and_left_out_of_the_week()
    {
        using var person = await SignIn("ai-rights");
        var (id, key) = await Connect(person);
        await using var ai = await Open(key);
        Assert.Equal(["food", "training"], Rights(await Listed(person)));

        // It counts from the next call: the same open connection is refused.
        Assert.Equal(HttpStatusCode.NoContent, (await Allow(person, id, "training")).StatusCode);
        Assert.Contains("food and weight", await Refused(ai, "get_food"));
        Assert.Contains("food and weight", await Refused(ai, "get_weight"));
        var week = await Ask(ai, "get_week");
        Assert.False(week.TryGetProperty("food", out _));
        Assert.False(week.TryGetProperty("weight", out _));
        Assert.True(week.TryGetProperty("training", out _));
        Assert.Equal(["food", "weight"], week.GetProperty("leftOut").EnumerateArray().Select(item => item.GetString()));

        Assert.Equal(HttpStatusCode.NoContent, (await Allow(person, id)).StatusCode);
        Assert.Contains("food and weight or training", await Refused(ai, "get_week"));
        Assert.Contains("training", await Refused(ai, "get_plan"));

        // A refusal isn't a look: only the week was read.
        Assert.Equal(["get_week"], (await Calls(person, id)).Select(call => call.GetProperty("tool").GetString()));
        Assert.Equal(HttpStatusCode.BadRequest, (await Allow(person, id, "food", "everything")).StatusCode);
        Assert.Empty(Rights(await Listed(person)));
    }

    [Fact]
    public async Task Notes_and_life_events_need_their_own_switch()
    {
        using var person = await SignIn("ai-notes");
        await Train(person, 28, 100, notes: "Left knee clicked");
        var sick = await person.PostAsJsonAsync("/api/life", new { kind = "sick", from = "2026-12-28", to = "2026-12-30", mode = "lighter" });
        Assert.True(sick.IsSuccessStatusCode, await sick.Content.ReadAsStringAsync());
        var (id, key) = await Connect(person);
        await using var ai = await Open(key);

        var workouts = await Ask(ai, "get_workouts");
        Assert.DoesNotContain("knee", workouts.GetRawText());
        Assert.Equal("notes", workouts.GetProperty("leftOut")[0].GetString());
        var plan = await Ask(ai, "get_plan");
        Assert.False(plan.TryGetProperty("lifeEvents", out _));
        Assert.Equal("life events", plan.GetProperty("leftOut")[0].GetString());

        await Allow(person, id, "training", "notes");
        workouts = await Ask(ai, "get_workouts");
        Assert.Equal("Left knee clicked", workouts.GetProperty("workouts")[0].GetProperty("notes").GetString());
        Assert.False(workouts.TryGetProperty("leftOut", out _));
        Assert.Equal("Not 100%", (await Ask(ai, "get_plan")).GetProperty("lifeEvents")[0].GetProperty("what").GetString());
    }

    [Fact]
    public async Task What_it_did_keeps_the_days_it_looked_at_and_the_newest_calls()
    {
        using var person = await SignIn("ai-calls");
        var (id, key) = await Connect(person);
        await using var ai = await Open(key);
        await Ask(ai, "get_week", ("weekOf", "2026-12-23"));
        factory.Clock.UtcNow = Now.AddMinutes(1);
        await Ask(ai, "get_food", ("from", "2026-12-24"), ("to", "2027-01-31"));
        factory.Clock.UtcNow = Now.AddMinutes(2);
        await Ask(ai, "get_plan");

        Assert.Equal(
            [("get_plan", null, null), ("get_food", "2026-12-24", "2026-12-29"), ("get_week", "2026-12-21", "2026-12-27")],
            (await Calls(person, id)).Select(call => (call.GetProperty("tool").GetString(), call.GetProperty("from").GetString(), call.GetProperty("to").GetString())));
        Assert.Equal(Now.AddMinutes(2), (await Listed(person)).Single().GetProperty("lastUsedAt").GetDateTimeOffset());

        await Save(Enumerable.Range(3, AiLimits.CallsKept).Select(minute => new AiCall { Id = Guid.NewGuid(), ConnectionId = id, At = Now.AddMinutes(minute), Tool = "get_food" }));
        factory.Clock.UtcNow = Now.AddDays(1);
        await Ask(ai, "get_plan");
        var kept = await Calls(person, id);
        Assert.Equal(AiLimits.CallsKept, kept.Count);
        Assert.Equal("get_plan", kept[0].GetProperty("tool").GetString());
        Assert.DoesNotContain(kept, call => call.GetProperty("tool").GetString() == "get_week");
    }

    [Fact]
    public async Task Food_is_averaged_over_the_logged_days_that_are_over()
    {
        var user = TestData.NewUser("ai-food");
        using var person = await SignInAs(user);
        await Save([Target(user, 1), Food(user, 24, 1900), Food(user, 26, 1000), Food(user, 26, 1100), Food(user, 29, 400), Food(user, 29, 5000, deleted: Now)]);
        await using var ai = await Open((await Connect(person)).Key);

        var food = await Ask(ai, "get_food");
        Assert.Equal(("2026-12-29", "2026-12-23", "2026-12-29", 3), (Date(food, "today"), Date(food, "from"), Date(food, "to"), food.GetProperty("daysLogged").GetInt32()));
        var averages = food.GetProperty("averages");
        Assert.Equal((2, 2000m, 2000), (averages.GetProperty("overDays").GetInt32(), averages.GetProperty("eaten").GetProperty("kcal").GetDecimal(), averages.GetProperty("target").GetProperty("kcal").GetInt32()));
        Assert.Equal(["2026-12-24", "2026-12-26", "2026-12-29"], food.GetProperty("days").EnumerateArray().Select(day => Date(day, "date")));
        Assert.DoesNotContain("Fictional bar", food.GetRawText());
        Assert.False(averages.GetProperty("eaten").TryGetProperty("fibreG", out _), "none of the foods say their fibre");

        var listed = await Ask(ai, "get_food", ("withFoods", true));
        Assert.Equal(2, listed.GetProperty("days")[1].GetProperty("foods").GetArrayLength());
        Assert.Equal("12:00", listed.GetProperty("days")[1].GetProperty("foods")[0].GetProperty("time").GetString());
    }

    [Fact]
    public async Task Today_has_its_target_before_anything_is_logged()
    {
        var user = TestData.NewUser("ai-food-today");
        using var person = await SignInAs(user);
        await Save([Target(user, 1), Food(user, 28, 1900)]);
        await using var ai = await Open((await Connect(person)).Key);

        var food = await Ask(ai, "get_food", ("withFoods", true));
        Assert.Equal(["2026-12-28", "2026-12-29"], food.GetProperty("days").EnumerateArray().Select(day => Date(day, "date")));
        var today = food.GetProperty("days")[1];
        Assert.Equal(2000, today.GetProperty("target").GetProperty("kcal").GetInt32());
        Assert.False(today.TryGetProperty("eaten", out _), "nothing logged is unknown, not 0");
        Assert.False(today.TryGetProperty("foods", out _));
        Assert.Equal((1, 1), (food.GetProperty("daysLogged").GetInt32(), food.GetProperty("averages").GetProperty("overDays").GetInt32()));

        var before = await Ask(ai, "get_food", ("from", "2026-12-26"), ("to", "2026-12-28"));
        Assert.Equal(["2026-12-28"], before.GetProperty("days").EnumerateArray().Select(day => Date(day, "date")));
    }

    [Fact]
    public async Task Fibre_counts_a_food_that_doesnt_say_as_0_once_another_says()
    {
        var user = TestData.NewUser("ai-fibre");
        using var person = await SignInAs(user);
        var salted = Food(user, 25, 900);
        salted.Fiber = 12;
        salted.Salt = 1;
        await Save([Target(user, 1), Food(user, 24, 1900), Food(user, 25, 1000), salted]);
        await using var ai = await Open((await Connect(person)).Key);

        var food = await Ask(ai, "get_food");
        Assert.False(food.GetProperty("days")[0].GetProperty("eaten").TryGetProperty("fibreG", out _));
        var day = food.GetProperty("days")[1].GetProperty("eaten");
        Assert.Equal((12m, 400m), (day.GetProperty("fibreG").GetDecimal(), day.GetProperty("sodiumMg").GetDecimal()));
        Assert.False(day.TryGetProperty("saturatedFatG", out _));
        Assert.Equal(6m, food.GetProperty("averages").GetProperty("eaten").GetProperty("fibreG").GetDecimal());
    }

    [Fact]
    public async Task Weight_reads_as_it_stood_on_the_last_day_asked_about()
    {
        var user = TestData.NewUser("ai-weight");
        using var person = await SignInAs(user);
        await Save(Enumerable.Range(1, 28).Select(day => Weight(user, day, 82 - day * 0.1m)));
        var profile = await person.PutAsJsonAsync("/api/profile", TestData.Profile());
        Assert.True(profile.IsSuccessStatusCode, await profile.Content.ReadAsStringAsync());
        await using var ai = await Open((await Connect(person)).Key);

        var weight = await Ask(ai, "get_weight", ("from", "2026-12-08"), ("to", "2026-12-21"));
        Assert.Equal(14, weight.GetProperty("weighIns").GetArrayLength());
        Assert.Equal("2026-12-21", Date(weight.GetProperty("trendAtEnd"), "date"));
        Assert.True(weight.GetProperty("trendAtEnd").GetProperty("plusMinusKg").GetDecimal() > 0);
        // The app's own figures for that day.
        var app = await person.GetFromJsonAsync<JsonElement>("/api/weight/trend?date=2026-12-21");
        Assert.Equal(app.GetProperty("trendKg").GetDecimal(), weight.GetProperty("trendAtEnd").GetProperty("kg").GetDecimal());
        Assert.Equal(app.GetProperty("rateKgPerWeek").GetDecimal(), weight.GetProperty("trendKgPerWeek").GetDecimal());
        var change = weight.GetProperty("trendAtEnd").GetProperty("kg").GetDecimal() - weight.GetProperty("trendAtStart").GetProperty("kg").GetDecimal();
        Assert.True(change < 0);
        Assert.Equal(change, weight.GetProperty("trendChangeKg").GetDecimal());
        Assert.Equal(("lose", 80m), (weight.GetProperty("goal").GetProperty("direction").GetString(), weight.GetProperty("goal").GetProperty("goalWeightKg").GetDecimal()));

        // What came after isn't in it.
        await Save([Weight(user, 29, 95)]);
        Assert.Equal(weight.GetRawText(), (await Ask(ai, "get_weight", ("from", "2026-12-08"), ("to", "2026-12-21"))).GetRawText());
    }

    [Fact]
    public async Task Workouts_show_what_was_ticked_and_each_set_only_when_asked()
    {
        using var person = await SignIn("ai-workouts");
        await Train(person, 28, 100);
        await using var ai = await Open((await Connect(person)).Key);

        var workout = (await Ask(ai, "get_workouts")).GetProperty("workouts")[0];
        Assert.Equal(2, workout.GetProperty("sets").GetDecimal());
        var squat = workout.GetProperty("exercises")[0];
        Assert.Equal((100m, 5), (squat.GetProperty("topSet").GetProperty("kg").GetDecimal(), squat.GetProperty("topSet").GetProperty("reps").GetInt32()));
        Assert.False(squat.TryGetProperty("eachSet", out _));

        var sets = (await Ask(ai, "get_workouts", ("withSets", true))).GetProperty("workouts")[0].GetProperty("exercises")[0].GetProperty("eachSet");
        Assert.Equal(["warmup", null, null], sets.EnumerateArray().Select(set => set.TryGetProperty("type", out var type) ? type.GetString() : null));
    }

    [Fact]
    public async Task The_plan_and_the_week_say_what_was_planned_and_done()
    {
        using var person = await SignIn("ai-plan");
        await MakePlan(person);
        await Train(person, 28, 100);
        await using var ai = await Open((await Connect(person)).Key);

        var plan = (await Ask(ai, "get_plan")).GetProperty("plans").EnumerateArray().Single();
        Assert.Equal(4, plan.GetProperty("workouts").GetArrayLength());
        Assert.All(plan.GetProperty("workouts").EnumerateArray(), workout => Assert.NotEqual(0, workout.GetProperty("exercises").GetArrayLength()));

        var training = (await Ask(ai, "get_week")).GetProperty("training");
        Assert.Equal(1, training.GetProperty("workoutsDone").GetInt32());
        var line = training.GetProperty("plans").EnumerateArray().Single();
        Assert.Equal(("sets", plan.GetProperty("name").GetString()), (line.GetProperty("unit").GetString(), line.GetProperty("name").GetString()));
        Assert.True(line.GetProperty("planned").GetInt32() > 0);
    }

    [Theory]
    [InlineData("show_week", "ui://gym-bro/week")]
    [InlineData("draft_plan", "ui://gym-bro/plan")]
    [InlineData("prepare_swap", "ui://gym-bro/swap")]
    [InlineData("prepare_meal", "ui://gym-bro/meal")]
    [InlineData("prepare_weigh_in", "ui://gym-bro/weigh-in")]
    public async Task A_card_is_a_page_a_chat_can_read_with_nobodys_data_in_it(string named, string kept)
    {
        using var person = await SignIn("ai-card");
        var (id, key) = await Connect(person);
        await Allow(person, id, "food", "training", "plans", "meals");
        await using var ai = await Open(key);

        var tool = (await ai.ListToolsAsync()).Single(tool => tool.Name == named);
        var address = tool.ProtocolTool.Meta!["ui"]!["resourceUri"]!.GetValue<string>();
        Assert.Equal(kept, address);
        Assert.Contains(address, (await ai.ListResourcesAsync()).Select(resource => resource.Uri));

        var page = Assert.IsType<TextResourceContents>(Assert.Single((await ai.ReadResourceAsync(address)).Contents));
        Assert.Equal((address, "text/html;profile=mcp-app"), (page.Uri, page.MimeType));
        Assert.StartsWith("<!doctype html>", page.Text, StringComparison.OrdinalIgnoreCase);
        Assert.False(page.Meta!["ui"]!["prefersBorder"]!.GetValue<bool>());
    }

    [Fact]
    public async Task The_shown_week_is_the_week_the_AI_can_look_up_next_to_the_one_before()
    {
        var user = TestData.NewUser("ai-show");
        using var person = await SignInAs(user);
        await Save([
            Target(user, 1), Target(user, 24, 1800),
            Weight(user, 14, 82), Weight(user, 17, 81.8m), Weight(user, 21, 81.6m), Weight(user, 24, 81.2m), Weight(user, 27, 81.1m),
            Food(user, 15, 2100), Food(user, 21, 1900), Food(user, 22, 2600), Food(user, 24, 2000),
        ]);
        await Train(person, 16, 90);
        await Train(person, 22, 100);
        var (id, key) = await Connect(person);
        await using var ai = await Open(key);

        var result = await Call(ai, "show_week", ("weekOf", "2026-12-25"));
        var shown = result.StructuredContent!.Value;
        Assert.Equal(Assert.IsType<TextContentBlock>(Assert.Single(result.Content)).Text, shown.GetRawText());
        Assert.Equal(ApiFactory.AppUrl + "/progress", shown.GetProperty("openAt").GetString());
        Assert.Equal([("show_week", "2026-12-14", "2026-12-27")], (await Calls(person, id)).Select(call => (Date(call, "tool"), Date(call, "from"), Date(call, "to"))));

        var week = await Ask(ai, "get_week", ("weekOf", "2026-12-25"));
        Assert.All(week.EnumerateObject(), part => Assert.Equal(part.Value.GetRawText(), shown.GetProperty(part.Name).GetRawText()));
        var before = await Ask(ai, "get_week", ("weekOf", "2026-12-18"));
        Assert.All(["food", "weight", "training"], part => Assert.Equal(before.GetProperty(part).GetRawText(), shown.GetProperty("before").GetProperty(part).GetRawText()));

        var days = shown.GetProperty("days").EnumerateArray().ToList();
        Assert.Equal(Enumerable.Range(21, 7).Select(Dec), days.Select(day => day.GetProperty("date").Deserialize<DateOnly>()));
        Assert.Equal([1900, 2600, null, 2000, null, null, null], days.Select(day => Number(day, "kcal")));
        // A day has its target also with nothing logged.
        Assert.Equal([2000, 2000, 2000, 1800, 1800, 1800, 1800], days.Select(day => Number(day, "kcalTarget")));
        Assert.Equal((100, 150), (Number(days[0], "proteinG"), Number(days[0], "proteinTargetG")));
        Assert.Equal([null, 1, null, null, null, null, null], days.Select(day => Number(day, "workoutsDone")));
        Assert.All(days, day => Assert.False(day.TryGetProperty("workoutsLeft", out _)));
        Assert.Equal(shown.GetProperty("weight").GetProperty("trend").GetProperty("kg").GetDecimal(), Number(days[6], "trendKg"));
    }

    [Fact]
    public async Task The_running_week_shows_whats_planned_and_still_to_do()
    {
        var user = TestData.NewUser("ai-show-now");
        using var person = await SignInAs(user);
        factory.Clock.UtcNow = Now.AddDays(-1);
        var plan = await MakePlan(person);
        factory.Clock.UtcNow = Now;
        await Save([Target(user, 1), Food(user, 28, 1900), Food(user, 29, 700), new DayStatus { UserId = user, LocalDate = Dec(27), Fasting = true }]);
        await using var ai = await Open((await Connect(person)).Key);

        // Monday, Tuesday, Thursday and Friday are planned, and today is Tuesday.
        var shown = await Ask(ai, "show_week");
        Assert.False(shown.GetProperty("weekIsOver").GetBoolean());
        Assert.Equal(1900, shown.GetProperty("food").GetProperty("averages").GetProperty("eaten").GetProperty("kcal").GetDecimal());
        Assert.Equal([1, 1, null, 1, 1, null, null], Left(shown));

        await DoFrom(plan, person, 0, 28);
        Assert.Equal([null, 1, null, 1, 1, null, null], Left(await Ask(ai, "show_week")));

        // A week with nothing but a fast has a day that is known to be empty.
        var last = (await Ask(ai, "show_week", ("weekOf", "2026-12-27"))).GetProperty("days")[6];
        Assert.True(last.GetProperty("fasting").GetBoolean());
        Assert.False(last.TryGetProperty("kcal", out _));
    }

    [Fact]
    public async Task A_week_nobody_has_logged_in_yet_already_has_its_target()
    {
        var user = TestData.NewUser("ai-show-monday");
        using var person = await SignInAs(user);
        await Save([Target(user, 1)]);
        factory.Clock.UtcNow = Now.AddDays(-1);
        await using var ai = await Open((await Connect(person)).Key);

        var shown = await Ask(ai, "show_week");
        Assert.False(shown.GetProperty("food").TryGetProperty("averages", out _));
        Assert.All(shown.GetProperty("days").EnumerateArray(), day => Assert.Equal((2000, 150), (Number(day, "kcalTarget"), Number(day, "proteinTargetG"))));
    }

    [Fact]
    public async Task A_planned_day_is_only_done_with_that_plans_workout()
    {
        using var person = await SignIn("ai-show-two");
        factory.Clock.UtcNow = Now.AddDays(-1);
        var gym = await MakePlan(person);
        var runs = await person.PutAsJsonAsync("/api/plan", new
        {
            kind = "cardio", name = "Running", weekdays = new[] { 1, 5 }, log = "sets", workouts = new[] { new { name = "Easy run", minutes = 40 }, new { name = "Long run", minutes = 60 } }, add = true, timeZone = "UTC",
        });
        Assert.True(runs.IsSuccessStatusCode, await runs.Content.ReadAsStringAsync());
        factory.Clock.UtcNow = Now;
        await using var ai = await Open((await Connect(person)).Key);
        Assert.Equal([1, 2, null, 1, 1, 1, null], Left(await Ask(ai, "show_week")));

        // Monday's gym workout was skipped and something else was done; Tuesday's was done, and the run wasn't.
        await DoFrom(gym, person, 0, 28, "skipped");
        await Train(person, 28, 100);
        await DoFrom(gym, person, 1, 29);
        Assert.Equal([1, 1, null, 1, 1, 1, null], Left(await Ask(ai, "show_week")));
    }

    [Fact]
    public async Task A_workout_done_late_takes_the_place_of_the_first_day_missed()
    {
        using var person = await SignIn("ai-show-late");
        factory.Clock.UtcNow = Now.AddDays(-8);
        var plan = await MakePlan(person);
        factory.Clock.UtcNow = Now.AddDays(-6);
        await DoFrom(plan, person, 0, 23);

        factory.Clock.UtcNow = Now;
        await using var ai = await Open((await Connect(person)).Key);
        Assert.Equal([null, 1, null, 1, 1, null, null], Left(await Ask(ai, "show_week", ("weekOf", "2026-12-21"))));
    }

    [Fact]
    public async Task A_workout_done_on_another_day_leaves_no_planned_day_open()
    {
        using var person = await SignIn("ai-show-moved");
        factory.Clock.UtcNow = Now.AddDays(-8);
        var plan = await MakePlan(person);
        foreach (var (place, day) in new[] { 21, 23, 24, 26 }.Index())
        {
            factory.Clock.UtcNow = Now.AddDays(day - 29);
            await DoFrom(plan, person, place, day);
        }

        factory.Clock.UtcNow = Now;
        await using var ai = await Open((await Connect(person)).Key);
        var shown = await Ask(ai, "show_week", ("weekOf", "2026-12-21"));
        var line = shown.GetProperty("training").GetProperty("plans")[0];
        Assert.Equal((4, 4), (line.GetProperty("workoutsPlanned").GetInt32(), line.GetProperty("workoutsDone").GetInt32()));
        Assert.Equal([null, null, null, null, null, null, null], Left(shown));
    }

    [Fact]
    public async Task The_shown_week_leaves_out_whats_switched_off_everywhere()
    {
        var user = TestData.NewUser("ai-show-off");
        using var person = await SignInAs(user);
        await Save([Target(user, 1), Food(user, 22, 1900), Weight(user, 21, 80), Weight(user, 24, 80)]);
        await Train(person, 22, 100);
        var (id, key) = await Connect(person);
        await using var ai = await Open(key);

        await Allow(person, id, "training");
        var shown = await Text(ai, "show_week", ("weekOf", "2026-12-21"));
        Assert.All(["kcal", "protein", "trend", "\"weight\":", "\"food\":"], word => Assert.DoesNotContain(word, shown));
        Assert.Contains("\"leftOut\":[\"food\",\"weight\"]", shown);

        await Allow(person, id, "food");
        shown = await Text(ai, "show_week", ("weekOf", "2026-12-21"));
        Assert.DoesNotContain("workouts", shown);
        Assert.Contains("\"leftOut\":[\"training\"]", shown);
        Assert.Contains("\"trendKg\":80", shown);
    }

    [Fact]
    public async Task An_emom_has_a_set_each_minute_in_the_plan_also_in_a_lighter_week()
    {
        using var person = await SignIn("ai-emom");
        await MakePlan(person, "fitness", "kettlebells");
        Assert.True((await person.PutAsJsonAsync("/api/plan/lighter", new { position = 0 })).IsSuccessStatusCode);
        await using var ai = await Open((await Connect(person)).Key);

        var plan = (await Ask(ai, "get_plan")).GetProperty("plans")[0];
        Assert.True(plan.GetProperty("lighterWeek").GetBoolean());
        var emom = plan.GetProperty("workouts")[0].GetProperty("exercises").EnumerateArray().Single(exercise => exercise.TryGetProperty("format", out var format) && format.GetString() == "emom");
        Assert.Equal((10, 10), (emom.GetProperty("minutes").GetInt32(), emom.GetProperty("sets").GetInt32()));
    }

    [Fact]
    public async Task The_next_workout_is_the_one_train_shows_with_what_to_try()
    {
        using var person = await SignIn("ai-next");
        await MakePlan(person);
        // The top of the plan's 6 to 10 reps, with the 3 in reserve its first week asks for: time to go up.
        await Train(person, 28, 60, exercise: "barbell-bench-press-medium-grip", reps: 10, rir: 3);
        await using var ai = await Open((await Connect(person)).Key);

        var next = (await Ask(ai, "get_next_workout")).GetProperty("workouts").EnumerateArray().Single();
        Assert.Equal(("Upper A", "2026-12-29", 1, 6), (next.GetProperty("workout").GetString(), Date(next, "on"), next.GetProperty("week").GetInt32(), next.GetProperty("weeksInBlock").GetInt32()));
        Assert.Equal(["Lower A", "Upper B", "Lower B"], next.GetProperty("comingDays").EnumerateArray().Select(day => day.GetProperty("workout").GetString()));
        Assert.False(next.TryGetProperty("why", out _), "nothing differs from the plan");
        Assert.False(next.TryGetProperty("plannedSets", out _));

        var bench = next.GetProperty("exercises")[0];
        Assert.Equal(("Barbell Bench Press - Medium Grip", 62.5m), (bench.GetProperty("name").GetString(), bench.GetProperty("tryKg").GetDecimal()));
        Assert.Equal(bench.GetProperty("sets").GetInt32(), bench.GetProperty("tryReps").GetArrayLength());
        var last = bench.GetProperty("last");
        Assert.Equal(("2026-12-28", 2, 60m), (Date(last, "on"), last.GetProperty("sets").GetArrayLength(), last.GetProperty("sets")[0].GetProperty("kg").GetDecimal()));
        Assert.False(next.GetProperty("exercises")[1].TryGetProperty("last", out _), "never done");
    }

    [Fact]
    public async Task Two_lighter_workouts_leave_the_weight_to_try_where_it_was()
    {
        using var person = await SignIn("ai-next-lighter");
        await MakePlan(person);
        await Train(person, 20, 60, exercise: "barbell-bench-press-medium-grip", reps: 10, rir: 3);
        await Train(person, 24, 60, exercise: "barbell-bench-press-medium-grip", reps: 5, rir: 5, lighter: true);
        await Train(person, 28, 60, exercise: "barbell-bench-press-medium-grip", reps: 5, rir: 5, lighter: true);
        await using var ai = await Open((await Connect(person)).Key);

        var bench = (await Ask(ai, "get_next_workout")).GetProperty("workouts")[0].GetProperty("exercises")[0];
        Assert.Equal(62.5m, bench.GetProperty("tryKg").GetDecimal());
        Assert.Equal(("2026-12-28", 5), (Date(bench.GetProperty("last"), "on"), bench.GetProperty("last").GetProperty("sets")[0].GetProperty("reps").GetInt32()));
    }

    [Theory]
    [InlineData("done")]
    [InlineData("skipped")]
    public async Task After_todays_workout_it_says_what_happened_to_it(string status)
    {
        using var person = await SignIn($"ai-already-{status}");
        var today = (await MakePlan(person)).GetProperty("workouts")[0];
        await using var ai = await Open((await Connect(person)).Key);
        Assert.False((await Next()).TryGetProperty("alreadyToday", out _));

        var set = new { exerciseId = "barbell-squat", block = 0, type = "working", kg = 60, reps = 5, doneAt = DateTimeOffset.UtcNow };
        var saved = await person.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new
        {
            date = Dec(29), timeZone = "UTC", status, planWorkoutId = today.GetProperty("id").GetGuid(), sequencePosition = 0, sets = status == "done" ? new[] { set } : [],
        });
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());

        var next = await Next();
        Assert.Equal(("Lower A", status), (next.GetProperty("workout").GetString(), next.GetProperty("alreadyToday").GetString()));

        async Task<JsonElement> Next() => (await Ask(ai, "get_next_workout")).GetProperty("workouts")[0];
    }

    [Fact]
    public async Task A_swap_thats_over_is_put_back_in_the_answer_and_only_the_app_saves_it()
    {
        const string bench = "barbell-bench-press-medium-grip";
        var user = TestData.NewUser("ai-swap-over");
        using var person = await SignInAs(user);
        await MakePlan(person);
        await Train(person, 28, 60, exercise: bench);
        var swap = await person.PutAsJsonAsync($"/api/plan/tries/{bench}", new { answer = "swap" });
        Assert.True(swap.IsSuccessStatusCode, await swap.Content.ReadAsStringAsync());
        await using var ai = await Open((await Connect(person)).Key);
        Assert.NotEqual("Barbell Bench Press - Medium Grip", await First());

        factory.Clock.UtcNow = Now.AddDays(28);
        Assert.Equal("Barbell Bench Press - Medium Grip", await First());
        Assert.Equal("open", await State());
        await person.GetAsync("/api/plan");
        Assert.Equal("back", await State());

        async Task<string?> First() => (await Ask(ai, "get_next_workout")).GetProperty("workouts")[0].GetProperty("exercises")[0].GetProperty("name").GetString();

        async Task<string> State()
        {
            await using var scope = factory.Services.CreateAsyncScope();
            return await scope.ServiceProvider.GetRequiredService<AppDbContext>().LiftTries.Where(row => row.UserId == user).Select(row => row.State).SingleAsync();
        }
    }

    [Fact]
    public async Task A_lighter_day_shows_and_its_reason_needs_the_notes_switch()
    {
        using var person = await SignIn("ai-lighter");
        await MakePlan(person);
        var sick = await person.PostAsJsonAsync("/api/life", new { kind = "sick", from = "2026-12-28", to = "2026-12-30", mode = "lighter" });
        Assert.True(sick.IsSuccessStatusCode, await sick.Content.ReadAsStringAsync());
        var (id, key) = await Connect(person);
        await using var ai = await Open(key);

        var answer = await Ask(ai, "get_next_workout");
        var next = answer.GetProperty("workouts")[0];
        Assert.True(next.GetProperty("sets").GetInt32() < next.GetProperty("plannedSets").GetInt32());
        Assert.Equal(["This workout, or the days after it, isn't quite as planned. The reason is under notes and life events, which is switched off."], Why(next));
        Assert.Equal("life events", answer.GetProperty("leftOut")[0].GetString());

        await Allow(person, id, "training", "notes");
        answer = await Ask(ai, "get_next_workout");
        Assert.Equal(["Not 100% until Wed 30 Dec: fewer sets, and more reps left in reserve"], Why(answer.GetProperty("workouts")[0]));
        Assert.False(answer.TryGetProperty("leftOut", out _));

        static IEnumerable<string?> Why(JsonElement workout) => workout.GetProperty("why").EnumerateArray().Select(line => line.GetString());
    }

    private const string Bench = "barbell-bench-press-medium-grip";

    [Fact]
    public async Task Strength_says_how_every_lift_is_going_and_which_muscles_are_left_behind()
    {
        var user = $"ai-strength-{Guid.NewGuid():N}";
        using var person = await SignInAs(user);
        await Save(Weeks(user, 20, ago => [(Bench, Stuck(ago)), ("barbell-squat", 140 - ago)]));
        await Save(Weeks(user, 40, ago => ago > 20 ? [("barbell-curl", 40)] : []));
        await using var ai = await Open((await Connect(person)).Key);

        var answer = await Ask(ai, "get_strength");
        var lifts = answer.GetProperty("lifts").EnumerateArray().ToDictionary(lift => lift.GetProperty("name").GetString()!);
        Assert.Equal("flat", lifts["Barbell Bench Press - Medium Grip"].GetProperty("read").GetString());
        Assert.StartsWith("Flat for about ", lifts["Barbell Bench Press - Medium Grip"].GetProperty("says").GetString());
        Assert.Equal("going up", lifts["Barbell Squat"].GetProperty("read").GetString());
        Assert.False(lifts["Barbell Squat"].TryGetProperty("lastDone", out _));
        Assert.Equal("not done lately", lifts["Barbell Curl"].GetProperty("read").GetString());
        Assert.Equal(Monday(21).AddDays(3), DateOnly.Parse(Date(lifts["Barbell Curl"], "lastDone")!, CultureInfo.InvariantCulture));

        var sets = answer.GetProperty("setsAWeek");
        Assert.Matches("^[0-9]+–[0-9]+$", sets.GetProperty("aim").GetString());
        var muscles = sets.GetProperty("muscles").EnumerateArray().ToDictionary(muscle => muscle.GetProperty("name").GetString()!);
        Assert.Equal(6, muscles["Chest"].GetProperty("sets").GetDecimal());
        Assert.False(muscles["Chest"].TryGetProperty("leftBehind", out _));
        Assert.True(muscles["Biceps"].GetProperty("leftBehind").GetBoolean());
        Assert.False(answer.TryGetProperty("leftOut", out _));
    }

    [Theory]
    [InlineData("Barbell Bench Press - Medium Grip")]
    [InlineData("Bench Press (Barbell)")]
    [InlineData("medium bench press")]
    public async Task Strength_of_one_lift_has_its_max_its_weeks_and_what_to_try(string asked)
    {
        var user = $"ai-lift-{Guid.NewGuid():N}";
        using var person = await SignInAs(user);
        await Save(Weeks(user, 20, ago => [(Bench, Stuck(ago)), ("incline-dumbbell-press", 40 - ago), ("barbell-squat", 140 - ago)]));
        await using var ai = await Open((await Connect(person)).Key);

        var lift = await Ask(ai, "get_strength", ("exercise", asked));
        Assert.Equal(("Barbell Bench Press - Medium Grip", "flat", "nothing now"), (lift.GetProperty("exercise").GetString(), lift.GetProperty("read").GetString(), lift.GetProperty("trying").GetString()));
        Assert.True(lift.GetProperty("workoutsSince").GetInt32() > 5);
        Assert.NotNull(Date(lift, "since"));

        var max = lift.GetProperty("estimatedMax");
        Assert.Equal(("100 kg × 5", max.GetProperty("nowKg").GetDecimal()), (max.GetProperty("bestSet").GetString(), max.GetProperty("bestKg").GetDecimal()));
        Assert.True(max.GetProperty("nowKg").GetDecimal() > 100);
        Assert.True(max.GetProperty("plusMinusKg").GetDecimal() > 0);
        Assert.Equal(["Incline Dumbbell Press"], lift.GetProperty("sameMuscle").EnumerateArray().Select(other => other.GetProperty("name").GetString()));
        Assert.Equal(["Add a set", "Change the reps", "Swap it for a while"], CouldTry(lift));

        var weeks = lift.GetProperty("byWeek").EnumerateArray().ToList();
        Assert.Equal(10, weeks.Count);
        Assert.Equal((Monday(10), Monday(1)), (DateOnly.Parse(Date(weeks[0], "on")!, CultureInfo.InvariantCulture), DateOnly.Parse(Date(weeks[^1], "on")!, CultureInfo.InvariantCulture)));
        Assert.Equal("100 kg × 5", weeks[^1].GetProperty("bestSet").GetString());
    }

    [Fact]
    public async Task What_a_plans_lift_could_try_is_what_the_plan_has_room_for()
    {
        var user = $"ai-try-{Guid.NewGuid():N}";
        using var person = await SignInAs(user);
        await MakePlan(person);
        await Save(Weeks(user, 20, ago => [(Bench, Stuck(ago))]));
        await using var ai = await Open((await Connect(person)).Key);
        var offered = (await person.GetFromJsonAsync<JsonElement>($"/api/plan/tries/{Bench}?reading=flat")).GetProperty("options").EnumerateArray().Select(option => option.GetProperty("kind").GetString()).ToList();
        Assert.Contains("swap", offered);
        Assert.Equal(offered.Count, CouldTry(await Ask(ai, "get_strength", ("exercise", "bench press"))).Count);

        var swap = await person.PutAsJsonAsync($"/api/plan/tries/{Bench}", new { answer = "swap" });
        Assert.True(swap.IsSuccessStatusCode, await swap.Content.ReadAsStringAsync());
        var lift = await Ask(ai, "get_strength", ("exercise", "bench press"));
        Assert.StartsWith("Trying a swap. From ", lift.GetProperty("trying").GetString());
        Assert.NotEqual("Barbell Bench Press - Medium Grip", lift.GetProperty("swappedFor").GetString());
        Assert.DoesNotContain("Swap it for a while", CouldTry(lift));
    }

    [Theory]
    [InlineData("the same sets every time")]
    [InlineData("a heavier set of fewer reps, and more reps without weight")]
    [InlineData("three weeks without pull-ups")]
    [InlineData("one bad week")]
    [InlineData("a plan that grows the chest, with the bench swapped")]
    public async Task Strength_without_food_and_weight_is_the_same_whatever_the_weight_and_the_target_did(string training)
    {
        var plain = await WithoutFood(_ => 90);
        Assert.Contains("Pullups", plain);
        Assert.DoesNotContain("cut", plain);
        Assert.Equal(plain, await WithoutFood(daysAgo => 88 + daysAgo / 10m, cutFrom: new DateOnly(2026, 8, 13)));
        Assert.Equal(plain, await WithoutFood(daysAgo => 108 - daysAgo / 10m));
        Assert.Equal(plain, await WithoutFood(kg: null));

        async Task<string> WithoutFood(Func<int, decimal>? kg, DateOnly? cutFrom = null)
        {
            using var person = await SomeoneWithPullups(kg, cutFrom, training);
            var (id, key) = await Connect(person);
            await Allow(person, id, "training");
            await using var ai = await Open(key);
            var answers = new List<string> { await Text(ai, "get_strength") };
            foreach (var exercise in new[] { "bench press", "barbell squat", "pullups", "barbell curl" })
            {
                answers.Add(await Text(ai, "get_strength", ("exercise", exercise)));
            }

            return string.Join('\n', answers);
        }
    }

    [Fact]
    public async Task What_body_weight_and_a_cut_do_to_strength_needs_food_and_weight()
    {
        using var person = await SomeoneWithPullups(daysAgo => 80 + daysAgo / 14m, cutFrom: new DateOnly(2026, 8, 13));
        var (id, key) = await Connect(person);
        await using var ai = await Open(key);
        Assert.Equal("holding on a cut", (await Ask(ai, "get_strength", ("exercise", "bench press"))).GetProperty("read").GetString());
        var pullups = await Ask(ai, "get_strength", ("exercise", "pullups"));
        Assert.True(pullups.GetProperty("includesBodyWeight").GetBoolean());
        Assert.True(pullups.GetProperty("estimatedMax").GetProperty("nowKg").GetDecimal() > 77);
        Assert.False(pullups.TryGetProperty("leftOut", out _));

        await Allow(person, id, "training");
        var bench = await Ask(ai, "get_strength", ("exercise", "bench press"));
        Assert.Equal("flat", bench.GetProperty("read").GetString());
        Assert.True(bench.TryGetProperty("estimatedMax", out _));
        pullups = await Ask(ai, "get_strength", ("exercise", "pullups"));
        Assert.Equal("not told", pullups.GetProperty("read").GetString());
        Assert.True(pullups.GetProperty("includesBodyWeight").GetBoolean());
        foreach (var hidden in new[] { "estimatedMax", "since", "workoutsSince", "couldTry" })
        {
            Assert.False(pullups.TryGetProperty(hidden, out _), hidden);
        }

        var week = pullups.GetProperty("byWeek")[0];
        Assert.Equal("8 reps", week.GetProperty("bestSet").GetString());
        Assert.False(week.TryGetProperty("estimatedMaxKg", out _));
        foreach (var answer in new[] { await Ask(ai, "get_strength"), bench, pullups })
        {
            Assert.Equal(["food", "weight"], answer.GetProperty("leftOut").EnumerateArray().Select(item => item.GetString()));
        }
    }

    [Fact]
    public async Task One_persons_burst_of_questions_waits_and_the_rest_is_refused()
    {
        var user = $"ai-burst-{Guid.NewGuid():N}";
        using var person = await SignInAs(user);
        await using var ai = await Open((await Connect(person)).Key);
        using var other = await SignIn("ai-calm");
        await using var others = await Open((await Connect(other)).Key);

        var turns = factory.Services.GetRequiredService<AiTurns>();
        var taken = Enumerable.Range(0, AiLimits.CallsAtOnce + AiLimits.CallsWaiting).Select(_ => turns.TakeAsync(user, default).AsTask()).ToList();
        Assert.Equal(AiLimits.CallsAtOnce, taken.Count(turn => turn.IsCompleted));
        Assert.Equal(AiTurns.TooMany, await Refused(ai, "get_plan"));
        await Ask(others, "get_plan");

        foreach (var turn in taken)
        {
            (await turn).Dispose();
        }

        await Ask(ai, "get_plan");
    }

    /// <summary>
    /// A bench that got stuck, a squat that goes up, curls and pull-ups, twice a week for twenty weeks, with what they
    /// weighed so many days ago. No <paramref name="kg"/> is someone who never weighs in.
    /// </summary>
    private async Task<HttpClient> SomeoneWithPullups(Func<int, decimal>? kg, DateOnly? cutFrom, string training = "the same sets every time")
    {
        var user = $"ai-pullup-{Guid.NewGuid():N}";
        var person = await SignInAs(user);
        await Save(
            from ago in Enumerable.Range(1, 20)
            from day in new[] { 0, 3 }
            let bad = training == "one bad week" && ago == 6 ? 0.92m : 1
            let pullups = training switch
            {
                "a heavier set of fewer reps, and more reps without weight" => new[] { ("pullups", (decimal?)5, 5), ("pullups", null, 7) },
                "three weeks without pull-ups" when ago is >= 2 and <= 4 => [],
                _ => [("pullups", null, bad < 1 ? 7 : 8)],
            }
            select Workout(user, Monday(ago).AddDays(day), [.. pullups, (Bench, Stuck(ago) * bad, 5), ("barbell-squat", (140 - ago) * bad, 5), ("barbell-curl", 30, 5)]));
        if (training == "a plan that grows the chest, with the bench swapped")
        {
            await MakePlan(person, priorities: ["group:chest"]);
            var swap = await person.PutAsJsonAsync($"/api/plan/tries/{Bench}", new { answer = "swap" });
            Assert.True(swap.IsSuccessStatusCode, await swap.Content.ReadAsStringAsync());
        }

        if (kg is not null)
        {
            await Save(Enumerable.Range(0, 40).Select(week => week * 5).Select(daysAgo =>
                new WeighIn { Id = Guid.NewGuid(), UserId = user, LocalDate = Dec(28).AddDays(-daysAgo), Kg = Math.Round(kg(daysAgo), 1) }));
        }

        if (cutFrom is { } from)
        {
            var cut = Target(user, 1);
            cut.EffectiveDate = from;
            await Save([cut, Food(user, 24, 1500), Food(user, 25, 1600)]);
        }

        return person;
    }

    [Fact]
    public async Task A_lift_it_cant_tell_from_the_name_is_asked_about()
    {
        var user = $"ai-which-{Guid.NewGuid():N}";
        using var person = await SignInAs(user);
        await Save(Weeks(user, 6, ago => [("incline-dumbbell-press", 30), ("barbell-incline-bench-press-medium-grip", 60)]));
        await using var ai = await Open((await Connect(person)).Key);
        var which = await Refused(ai, "get_strength", ("exercise", "incline presses"));
        Assert.StartsWith("Which one is \"incline presses\"? ", which);
        Assert.Contains("Incline Dumbbell Press", which);
        Assert.StartsWith("There's no estimated max for \"Plank\"", await Refused(ai, "get_strength", ("exercise", "Plank")));
    }

    /// <summary>The Monday some weeks before this one, the 28th.</summary>
    private static DateOnly Monday(int weeksAgo) => Dec(28).AddDays(-7 * weeksAgo);

    /// <summary>Went up until twelve weeks ago, and the same since.</summary>
    private static decimal Stuck(int weeksAgo) => 100 - Math.Max(0, weeksAgo - 12) * 1.5m;

    private static List<string?> CouldTry(JsonElement lift) =>
        lift.TryGetProperty("couldTry", out var ways) ? [.. ways.EnumerateArray().Select(way => way.GetString()!.Split(':')[0])] : [];

    /// <summary>A Monday and a Thursday workout in each of the weeks before this one: 3 sets of 5 of each lift.</summary>
    private static IEnumerable<WorkoutSession> Weeks(string user, int weeks, Func<int, (string Exercise, decimal? Kg)[]> lifts) =>
        from ago in Enumerable.Range(1, weeks)
        let done = lifts(ago)
        where done.Length > 0
        from day in new[] { 0, 3 }
        select Workout(user, Monday(ago).AddDays(day), [.. done.SelectMany(lift => Enumerable.Repeat((lift.Exercise, lift.Kg, 5), 3))]);

    /// <summary>A workout of these sets, each lift's one after the other and two reps short of failure.</summary>
    private static WorkoutSession Workout(string user, DateOnly date, IReadOnlyList<(string Exercise, decimal? Kg, int Reps)> sets, string status = WorkoutStatuses.Done)
    {
        var at = new DateTimeOffset(date, new TimeOnly(12, 0), TimeSpan.Zero);
        var blocks = sets.Select(set => set.Exercise).Distinct().ToList();
        return new WorkoutSession
        {
            Id = Guid.NewGuid(), UserId = user, LocalDate = date, Status = status, StartedAt = at, EndedAt = at.AddHours(1), CreatedAt = at, UpdatedAt = at,
            Sets = [.. sets.Select((set, index) => new WorkoutSet
            {
                Id = Guid.NewGuid(), UserId = user, ExerciseId = set.Exercise, Block = blocks.IndexOf(set.Exercise), Position = index, Type = "working", Kg = set.Kg, Reps = set.Reps, Rir = 2, DoneAt = at,
            })],
        };
    }

    [Fact]
    public async Task Whats_in_the_log_says_how_far_back_it_goes_and_where_it_has_gaps()
    {
        var user = TestData.NewUser("ai-log");
        using var person = await SignInAs(user);
        await MakePlan(person);
        Assert.True((await person.DeleteAsync("/api/plan")).IsSuccessStatusCode);
        await MakePlan(person);
        await Save([
            Food(user, 1, 1800), Food(user, 2, 900), Food(user, 2, 900), Food(user, 9, 1800), Food(user, 5, 1800, deleted: Now),
            new DayStatus { UserId = user, LocalDate = Dec(3), Fasting = true },
            Weight(user, 20, 80), Weight(user, 29, 79),
            // A day ahead, logged before flying west.
            Food(user, 30, 1800), Weight(user, 30, 79), Workout(user, Dec(30), []),
            Workout(user, Dec(24), [], WorkoutStatuses.Skipped),
        ]);
        await Train(person, 26, 100);
        await Train(person, 26, 100);
        await Sick(person, 27);
        var (id, key) = await Connect(person);
        await Allow(person, id, "food", "training", "notes");
        await using var ai = await Open(key);

        var log = await Ask(ai, "get_log_overview");
        // The fast isn't a gap, the food taken off again doesn't fill one, and today isn't over. A skipped workout isn't one.
        Assert.Equal(
            """{"first":"2026-12-01","last":"2026-12-09","daysLogged":4,"ofDays":28,"last28Days":4,"longestGap":{"from":"2026-12-10","to":"2026-12-28","days":19}}""",
            log.GetProperty("food").GetRawText());
        Assert.Equal(
            """{"first":"2026-12-20","last":"2026-12-29","daysLogged":2,"ofDays":10,"last28Days":2,"longestGap":{"from":"2026-12-21","to":"2026-12-28","days":8}}""",
            log.GetProperty("weight").GetRawText());
        Assert.Equal(
            """{"first":"2026-12-26","last":"2026-12-26","daysLogged":1,"ofDays":3,"last28Days":1,"longestGap":{"from":"2026-12-27","to":"2026-12-28","days":2},"workouts":2}""",
            log.GetProperty("workouts").GetRawText());
        Assert.Equal("""{"running":1,"past":1}""", log.GetProperty("plans").GetRawText());
        Assert.Equal("""{"first":"2026-12-27","count":1}""", log.GetProperty("lifeEvents").GetRawText());
        Assert.Contains("sleep", log.GetProperty("notInGymBro").EnumerateArray().Select(item => item.GetString()));
        Assert.False(log.TryGetProperty("leftOut", out _));
    }

    [Theory]
    [InlineData("food", new[] { "food", "weight", "burn" }, new[] { "training", "life events" })]
    [InlineData("training", new[] { "workouts", "plans" }, new[] { "food", "weight", "life events" })]
    [InlineData("notes", new[] { "lifeEvents" }, new[] { "food", "weight", "training" })]
    public async Task Whats_in_the_log_keeps_to_what_is_switched_on(string right, string[] shown, string[] leftOut)
    {
        var user = TestData.NewUser("ai-log-rights");
        using var person = await SignInAs(user);
        await MakePlan(person);
        await Save([Food(user, 27, 1800), Weight(user, 27, 80), Target(user, 1)]);
        await Train(person, 27, 100);
        var (id, key) = await Connect(person);
        await Allow(person, id, right);
        await using var ai = await Open(key);

        var log = await Ask(ai, "get_log_overview");
        Assert.Equal(shown, log.EnumerateObject().Select(item => item.Name).Except(["today", "notInGymBro", "leftOut"]));
        Assert.Equal(leftOut, log.GetProperty("leftOut").EnumerateArray().Select(item => item.GetString()));
    }

    /// <summary>Every text an AI gets has hints, never a formula: no number behind one, in words either.</summary>
    internal const string NumberInWords = @"(?i)\b(two|three|four|five|six|seven|eight|nine|ten|twice|double|half|third|quarter|percent)\b|\b(the|a) (day|week|month) (before|after)\b";

    [Fact]
    public async Task How_it_works_gives_hints_and_never_a_number()
    {
        using var person = await SignIn("ai-how");
        await using var ai = await Open((await Connect(person)).Key);
        var topics = (await Ask(ai, "how_it_works")).GetProperty("topics").EnumerateArray().Select(topic => topic.GetString()!).ToList();
        var offered = (await ai.ListToolsAsync()).Single(tool => tool.Name == "how_it_works").Description;
        Assert.EndsWith($"Topics: {string.Join(", ", topics)}.", offered);
        Assert.DoesNotMatch(NumberInWords, ai.ServerInstructions!);
        Assert.All(await ai.ListToolsAsync(), tool => Assert.DoesNotMatch(NumberInWords, tool.Description));

        foreach (var topic in topics)
        {
            var text = await Text(ai, "how_it_works", ("topic", topic));
            Assert.Equal(topic, JsonDocument.Parse(text).RootElement.GetProperty("topic").GetString());
            // "Not 100%" is what the app calls a life event.
            Assert.DoesNotMatch("[0-9%]", text.Replace("ot 100%", ""));
            Assert.DoesNotMatch(NumberInWords, text);
        }

        Assert.Equal("weight trend", (await Ask(ai, "how_it_works", ("topic", "Trend"))).GetProperty("topic").GetString());
        Assert.Contains("weight trend, targets and burn", await Refused(ai, "how_it_works", ("topic", "plans")));
        Assert.Contains("weight trend, targets and burn", await Refused(ai, "how_it_works", ("topic", "sleep")));
    }

    [Fact]
    public async Task A_new_person_gets_empty_answers_not_errors()
    {
        using var person = await SignIn("ai-new");
        var (id, key) = await Connect(person);
        await Allow(person, id, "food", "training", "meals");
        await using var ai = await Open(key);
        foreach (var tool in ToolNames.Except([.. SavingTools, .. LoggingTools, .. WeighInTools, "draft_plan", "how_it_works", "prepare_meal", "prepare_swap", "prepare_weigh_in"]))
        {
            Assert.Equal("2026-12-29", Date(await Ask(ai, tool, Needed(tool)), "today"));
        }
    }

    private static (string Name, object? Value)[] Needed(string tool) => tool switch
    {
        "get_swaps" => [("exercise", "Barbell Squat")],
        "find_foods" => [Look("rice")],
        _ => [],
    };

    [Theory]
    [InlineData("get_food", "from", "yesterday", "`from` must be a date like 2026-10-24.")]
    [InlineData("get_food", "from", "2026-01-01", "That's more than 92 days, the most one call can cover. Ask for fewer days, or in parts.")]
    [InlineData("get_food", "from", "2027-01-02", "Nothing is logged after today, 2026-12-29.")]
    [InlineData("get_week", "weekOf", "2027-01-04", "That week hasn't started. Today is 2026-12-29.")]
    [InlineData("get_week", "weekOf", "0001-01-01", "The oldest week this can show starts on 2024-12-30.")]
    [InlineData("show_week", "weekOf", "2027-01-04", "That week hasn't started. Today is 2026-12-29.")]
    public async Task A_question_it_cant_answer_says_why(string tool, string name, string value, string why)
    {
        using var person = await SignIn("ai-why");
        await using var ai = await Open((await Connect(person)).Key);
        Assert.Equal(why, await Refused(ai, tool, (name, value)));
    }

    [Fact]
    public async Task Looking_for_a_sign_in_page_finds_none()
    {
        // The app answers unknown paths with its own page, which an AI app would read as a broken sign-in.
        using var client = factory.CreateClient();
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/.well-known/oauth-protected-resource/mcp")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/.well-known/oauth-authorization-server")).StatusCode);
    }

    [Fact]
    public void Every_tool_says_what_it_sees_and_only_saving_and_logging_change_anything()
    {
        var tools = factory.Services.GetServices<McpServerTool>().ToList();
        Assert.Equal([.. AskingTools, .. ToolNames], tools.Select(tool => tool.ProtocolTool.Name).Order());
        Assert.All(tools, tool =>
        {
            var needs = AiGate.NeedsOf(tool);
            Assert.NotEmpty(needs.AnyOf);
            Assert.All(needs.AnyOf.Append(needs.AndDoes ?? needs.AnyOf[0]), right => Assert.NotNull(AiRights.Find(right)));
        });
        Assert.Equal([.. AskingTools, "log_meal", "log_weigh_in", "save_plan", "save_swap", "undo_meal", "undo_plan", "undo_swap", "undo_weigh_in"], tools.Where(tool => tool.ProtocolTool.Annotations?.ReadOnlyHint != true).Select(tool => tool.ProtocolTool.Name).Order());
        Assert.All(tools, tool => Assert.NotEqual(true, tool.ProtocolTool.Annotations?.DestructiveHint));
    }

    private Task<HttpClient> SignIn(string label) => SignInAs(TestData.NewUser(label));

    // A first call makes the user's row, which the rest hangs on.
    private async Task<HttpClient> SignInAs(string user)
    {
        factory.Clock.UtcNow = Now;
        var client = factory.AsUser(user);
        (await client.GetAsync("/api/me")).EnsureSuccessStatusCode();
        return client;
    }

    private static async Task<(Guid Id, string Key)> Connect(HttpClient person)
    {
        var made = await person.PostAsync("/api/ai/connections", null);
        Assert.Equal(HttpStatusCode.OK, made.StatusCode);
        var body = await made.Content.ReadFromJsonAsync<JsonElement>();
        return (body.GetProperty("connection").GetProperty("id").GetGuid(), body.GetProperty("key").GetString()!);
    }

    private static Task<HttpResponseMessage> Allow(HttpClient person, Guid id, params string[] rights) =>
        person.PutAsJsonAsync($"/api/ai/connections/{id}", new { rights });

    private static async Task<List<JsonElement>> Listed(HttpClient person) => (await person.GetFromJsonAsync<List<JsonElement>>("/api/ai/connections"))!;

    private static async Task<List<JsonElement>> Calls(HttpClient person, Guid id) => (await person.GetFromJsonAsync<List<JsonElement>>($"/api/ai/connections/{id}/calls"))!;

    private static IEnumerable<string?> Rights(List<JsonElement> rows) => rows.Single().GetProperty("rights").EnumerateArray().Select(right => right.GetString());

    private HttpClient WithKey(string key, string? address = null)
    {
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Forwarded-For", address ?? ApiFactory.NewAddress());
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", key);
        return client;
    }

    private static async Task<HttpStatusCode> Knock(HttpClient client) => (await Send(client)).StatusCode;

    /// <summary>How the AI's address answers a first message.</summary>
    private static async Task<HttpResponseMessage> Send(HttpClient client)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, AiServer.Path)
        {
            Content = new StringContent("""{"jsonrpc":"2.0","id":1,"method":"tools/list"}""", Encoding.UTF8, "application/json"),
        };
        request.Headers.Accept.ParseAdd("application/json");
        request.Headers.Accept.ParseAdd("text/event-stream");
        return await client.SendAsync(request);
    }

    /// <summary>An AI's app. What it's called and what it can show the person goes with each of its requests.</summary>
    private async Task<McpClient> Open(string key, McpClientOptions? app = null) => await McpClient.CreateAsync(
        new HttpClientTransport(
            new HttpClientTransportOptions { Endpoint = new Uri(factory.Server.BaseAddress, AiServer.Path), TransportMode = HttpTransportMode.StreamableHttp },
            WithKey(key),
            ownsHttpClient: true),
        app);

    /// <summary>A connection made by signing in from an app, where <see cref="Connect"/> makes one with a key.</summary>
    private async Task SignedInFrom(string? app, Guid connection) => await Db(async db =>
    {
        (await db.AiConnections.SingleAsync(row => row.Id == connection)).ClientId = app;
        await db.SaveChangesAsync();
    });

    private static async Task<CallToolResult> Call(McpClient ai, string tool, params (string Name, object? Value)[] asks) =>
        await ai.CallToolAsync(tool, asks.ToDictionary(ask => ask.Name, ask => ask.Value));

    private static async Task<string> Text(McpClient ai, string tool, params (string Name, object? Value)[] asks)
    {
        var result = await Call(ai, tool, asks);
        var text = Assert.IsType<TextContentBlock>(Assert.Single(result.Content)).Text;
        Assert.False(result.IsError is true, text);
        return text;
    }

    private static async Task<JsonElement> Ask(McpClient ai, string tool, params (string Name, object? Value)[] asks) =>
        JsonDocument.Parse(await Text(ai, tool, asks)).RootElement;

    private static async Task<string> Refused(McpClient ai, string tool, params (string Name, object? Value)[] asks)
    {
        var result = await Call(ai, tool, asks);
        Assert.True(result.IsError);
        return Assert.IsType<TextContentBlock>(Assert.Single(result.Content)).Text;
    }

    private static decimal? Number(JsonElement item, string name) => item.TryGetProperty(name, out var number) ? number.GetDecimal() : null;

    private static IEnumerable<decimal?> Left(JsonElement week) => week.GetProperty("days").EnumerateArray().Select(day => Number(day, "workoutsLeft"));

    private static string? Date(JsonElement item, string name) => item.GetProperty(name).GetString();

    private static DateOnly Dec(int day) => new(2026, 12, day);

    private static WeighIn Weight(string user, int day, decimal kg) => new() { Id = Guid.NewGuid(), UserId = user, LocalDate = Dec(day), Kg = kg };

    private static LogEntry Food(string user, int day, decimal kcal, DateTimeOffset? deleted = null) => new()
    {
        Id = Guid.NewGuid(),
        UserId = user,
        LocalDate = Dec(day),
        LoggedAt = Dec(day).ToDateTime(new TimeOnly(12, 0)),
        TimeZone = "UTC",
        Source = "quick",
        Name = "Fictional bar",
        Amount = 1,
        Unit = "serving",
        Kcal = kcal,
        Protein = 100,
        IdempotencyKey = Guid.NewGuid().ToString("N"),
        DeletedAt = deleted,
    };

    private static TargetHistory Target(string user, int day, int kcal = 2000) => new()
    {
        UserId = user,
        EffectiveDate = Dec(day),
        Bmr = 1700,
        Tdee = 2550,
        Kcal = kcal,
        ProteinGrams = 150,
        FormulaTdee = 2550,
        BurnSdKcal = 350,
        Reasons = ["setup"],
        CreatedAt = new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero),
    };

    /// <summary>A plan for Monday, Tuesday, Thursday and Friday.</summary>
    private static async Task<JsonElement> MakePlan(HttpClient client, string goal = "muscle", string equipment = "gym", string[]? priorities = null, int[]? days = null, string? split = null)
    {
        var made = await client.PutAsJsonAsync("/api/plan", new
        {
            goal, split, weekdays = days ?? [0, 1, 3, 4], minutes = 60, experience = "some", equipment = new[] { equipment }, goEasy = Array.Empty<string>(), priorities = priorities ?? [], timeZone = "UTC",
        });
        Assert.True(made.IsSuccessStatusCode, await made.Content.ReadAsStringAsync());
        return await made.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static async Task Train(HttpClient client, int day, decimal kg, string? notes = null, string exercise = "barbell-squat", int reps = 5, int rir = 2, bool lighter = false)
    {
        object Set(string type, decimal load, bool ticked = true) =>
            new { exerciseId = exercise, block = 0, type, kg = load, reps, rir, doneAt = ticked ? DateTimeOffset.UtcNow : (DateTimeOffset?)null };
        var saved = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new
        {
            date = Dec(day), timeZone = "UTC", status = "done", notes, lighter = lighter ? new[] { exercise } : [], sets = new[] { Set("warmup", 40), Set("working", kg), Set("working", kg), Set("working", kg, ticked: false) },
        });
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
    }

    /// <summary>A plan's workout, the one at <paramref name="place"/> in its sequence.</summary>
    private static async Task DoFrom(JsonElement plan, HttpClient client, int place, int day, string status = "done")
    {
        var workouts = plan.GetProperty("workouts");
        var saved = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new
        {
            date = Dec(day), timeZone = "UTC", status, planWorkoutId = workouts[place % workouts.GetArrayLength()].GetProperty("id").GetGuid(), sequencePosition = place,
        });
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
    }

    private static async Task Sick(HttpClient client, int day)
    {
        var told = await client.PostAsJsonAsync("/api/life", new { kind = "sick", from = Dec(day), to = Dec(30), mode = "lighter" });
        Assert.True(told.IsSuccessStatusCode, await told.Content.ReadAsStringAsync());
    }

    private async Task Save(IEnumerable<object> rows)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        db.AddRange(rows);
        await db.SaveChangesAsync();
    }
}
