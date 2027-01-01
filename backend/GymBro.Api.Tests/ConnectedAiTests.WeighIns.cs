using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Ai;
using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol.Client;

namespace GymBro.Api.Tests;

/// <summary>Logging a weigh-in by talking, and taking it back (README → Connected AIs).</summary>
public sealed partial class ConnectedAiTests
{
    private static readonly string[] WeighInTools = ["check_weigh_in", "log_weigh_in", "undo_weigh_in"];

    [Fact]
    public async Task A_weigh_in_is_logged_when_asked_to_and_undo_takes_it_out_again()
    {
        var user = TestData.NewUser("ai-weigh-log");
        using var person = await SetUp(user);
        await using var ai = await Logging(person);

        var made = await Ask(ai, "prepare_weigh_in", Scale(79.6m));
        Assert.Equal("draft", Date(made, "state"));
        Assert.False(made.TryGetProperty("says", out _));
        Assert.False(made.TryGetProperty("asks", out _));
        Assert.False(made.GetProperty("canUndo").GetBoolean());
        Assert.StartsWith("Nothing is logged yet, so say so.", Date(made, "toUseIt"));
        var shown = made.GetProperty("weighIn");
        Assert.Equal("2026-12-29 79.6", $"{Date(shown, "date")} {Number(shown, "kg")}");
        Assert.False(TakesThePlace(made));
        Assert.Equal("""{"date":"2026-12-28","kg":80.00}""", shown.GetProperty("lastBefore").GetRawText());
        Assert.Equal(["28 80"], await Weighed(person));

        var id = TheWeighIn(made);
        var logged = await Ask(ai, "log_weigh_in", id);
        Assert.Equal("logged In your log. Undo takes it out again.", Stands(logged));
        Assert.True(logged.GetProperty("canUndo").GetBoolean());
        Assert.True(JsonElement.DeepEquals(shown, logged.GetProperty("weighIn")));
        Assert.Equal(["28 80", "29 79.6"], await Weighed(person));

        // A second tap, or an answer that got lost, logs nothing more.
        Later();
        Assert.True(JsonElement.DeepEquals(logged, await Ask(ai, "log_weigh_in", id)));
        Assert.True(JsonElement.DeepEquals(logged, await Ask(ai, "check_weigh_in", id)));

        Assert.Equal("draft Taken out of your log again.", Stands(await Ask(ai, "undo_weigh_in", id)));
        Assert.Equal(["28 80"], await Weighed(person));
        Assert.Equal("draft", Stands(await Ask(ai, "undo_weigh_in", id)));
        Assert.Equal("logged In your log. Undo takes it out again.", Stands(await Ask(ai, "log_weigh_in", id)));
        Assert.Equal(["28 80", "29 79.6"], await Weighed(person));
        var connection = (await Listed(person)).Single().GetProperty("id").GetGuid();
        Assert.Equal(
            ["log_weigh_in", "log_weigh_in", "prepare_weigh_in", "undo_weigh_in"],
            (await Calls(person, connection)).Select(call => Date(call, "tool")).Order());
    }

    [Fact]
    public async Task A_second_weigh_in_that_day_takes_the_firsts_place_and_undo_brings_it_back()
    {
        var user = TestData.NewUser("ai-weigh-twice");
        using var person = await SetUp(user);
        await Save([Weight(user, 29, 79.9m)]);
        await using var ai = await Logging(person);

        var made = await Ask(ai, "prepare_weigh_in", Scale(79.6m));
        Assert.Equal("draft Takes the place of 79.9 kg, already there today.", Stands(made));
        Assert.True(TakesThePlace(made));
        var first = TheWeighIn(made);
        Assert.Equal("logged In your log. Undo brings 79.9 kg back.", Stands(await Ask(ai, "log_weigh_in", first)));
        Later();
        var second = TheWeighIn(await Ask(ai, "prepare_weigh_in", Scale(79.4m)));
        Assert.Equal("logged In your log. Undo brings 79.9 kg back.", Stands(await Ask(ai, "check_weigh_in", first)));
        Assert.Equal("logged In your log. Undo brings 79.6 kg back.", Stands(await Ask(ai, "log_weigh_in", second)));
        Assert.Equal(["28 80", "29 79.4"], await Weighed(person));
        foreach (var tool in WeighInTools)
        {
            Assert.Equal("replaced A later one took its place.", Stands(await Ask(ai, tool, first)));
        }

        // Undone one by one, each is back the way it was, down to what the app had.
        Assert.Equal("draft 79.6 kg is back.", Stands(await Ask(ai, "undo_weigh_in", second)));
        Assert.Equal(["28 80", "29 79.6"], await Weighed(person));
        Assert.Equal("logged In your log. Undo brings 79.9 kg back.", Stands(await Ask(ai, "check_weigh_in", first)));
        Assert.Equal("older 79.9 kg is back. There's a newer one further down.", Stands(await Ask(ai, "undo_weigh_in", first)));
        Assert.Equal(["28 80", "29 79.9"], await Weighed(person));
        Assert.Equal("older There's a newer one further down.", Stands(await Ask(ai, "log_weigh_in", first)));
        Assert.Equal(["28 80", "29 79.9"], await Weighed(person));
    }

    [Fact]
    public async Task A_correction_can_change_the_number_and_the_day_and_undo_puts_both_days_back()
    {
        var user = TestData.NewUser("ai-weigh-correct");
        using var person = await SetUp(user);
        await Save([Weight(user, 26, 80.4m), Weight(user, 27, 80.2m)]);
        await using var ai = await Logging(person);
        var first = TheWeighIn(await Ask(ai, "prepare_weigh_in", Scale(79.1m)));
        await Text(ai, "log_weigh_in", first);
        Later();
        var number = TheWeighIn(await Ask(ai, "prepare_weigh_in", [.. Scale(79.5m), ("insteadOf", first.Value)]));
        Assert.Equal("logged In your log. Undo brings 79.1 kg back.", Stands(await Ask(ai, "log_weigh_in", number)));
        Later();

        // It was Sunday's. Today has nothing left of it, and Sunday's own gives way.
        var made = await Ask(ai, "prepare_weigh_in", [.. Scale(79.5m), ("date", "2026-12-27"), ("insteadOf", number.Value)]);
        Assert.Equal("draft Moves it here from today, in the place of 80.2 kg, already there.", Stands(made));
        var day = TheWeighIn(made);
        Assert.Equal("logged In your log. Undo puts it back as it was.", Stands(await Ask(ai, "log_weigh_in", day)));
        Assert.Equal(["26 80.4", "27 79.5", "28 80"], await Weighed(person));
        foreach (var earlier in new[] { first, number })
        {
            Assert.Equal("replaced A later one took its place.", Stands(await Ask(ai, "check_weigh_in", earlier)));
        }

        // One that's only prepared changes nothing about which weigh-in took its place.
        var another = TheWeighIn(await Ask(ai, "prepare_weigh_in", [.. Scale(79.4m), ("date", "2026-12-27")]));
        await Text(ai, "log_weigh_in", another);
        await Text(ai, "prepare_weigh_in", [.. Scale(79.4m), ("date", "2026-12-26"), ("insteadOf", another.Value)]);
        Assert.Equal("replaced A later one took its place.", Stands(await Ask(ai, "check_weigh_in", day)));
        await Text(ai, "undo_weigh_in", another);

        Assert.Equal("draft Put back as it was.", Stands(await Ask(ai, "undo_weigh_in", day)));
        Assert.Equal(["26 80.4", "27 80.2", "28 80", "29 79.5"], await Weighed(person));
        Assert.Equal("logged In your log. Undo brings 79.1 kg back.", Stands(await Ask(ai, "check_weigh_in", number)));

        // A correction keeps the day it isn't asked to change, and can go to an empty one.
        await Text(ai, "log_weigh_in", day);
        made = await Ask(ai, "prepare_weigh_in", [.. Scale(79.3m), ("insteadOf", day.Value)]);
        Assert.Equal("2026-12-27", Date(made.GetProperty("weighIn"), "date"));
        made = await Ask(ai, "prepare_weigh_in", [.. Scale(79.3m), ("date", "2026-12-25"), ("insteadOf", day.Value)]);
        Assert.Equal("draft Moves it here from Sun 27 Dec.", Stands(made));
        Assert.True(TakesThePlace(made));
        await Text(ai, "log_weigh_in", TheWeighIn(made));
        Assert.Equal(["25 79.3", "26 80.4", "27 80.2", "28 80"], await Weighed(person));
    }

    [Fact]
    public async Task A_weigh_in_changed_in_the_app_since_is_left_alone()
    {
        var user = TestData.NewUser("ai-weigh-changed");
        using var person = await SetUp(user);
        await using var ai = await Logging(person);
        var id = TheWeighIn(await Ask(ai, "prepare_weigh_in", Scale(79.6m)));
        await Text(ai, "log_weigh_in", id);
        Later();
        await Weigh(person, 29, 79.8m);
        foreach (var tool in WeighInTools)
        {
            var answer = await Ask(ai, tool, id);
            Assert.Equal("changed That day's weigh-in was changed since, so change it in Gym Bro.", Stands(answer));
            Assert.False(answer.GetProperty("canUndo").GetBoolean());
        }

        Assert.Equal(["28 80", "29 79.8"], await Weighed(person));
        Assert.Equal(HttpStatusCode.NoContent, (await person.DeleteAsync("/api/weigh-ins/2026-12-29")).StatusCode);
        Assert.Equal("draft You took it out in Gym Bro. You can log it again here.", Stands(await Ask(ai, "check_weigh_in", id)));
        Assert.Equal("logged In your log. Undo takes it out again.", Stands(await Ask(ai, "log_weigh_in", id)));
        Assert.Equal(["28 80", "29 79.6"], await Weighed(person));

        // The day it moved away from was filled in the app, so Undo leaves that day as it is now.
        Later();
        var moved = TheWeighIn(await Ask(ai, "prepare_weigh_in", [.. Scale(79.6m), ("date", "2026-12-27"), ("insteadOf", id.Value)]));
        await Text(ai, "log_weigh_in", moved);
        Later();
        await Weigh(person, 29, 79.7m);
        Assert.Equal("logged In your log. Undo takes it out again.", Stands(await Ask(ai, "check_weigh_in", moved)));
        await Text(ai, "undo_weigh_in", moved);
        Assert.Equal(["28 80", "29 79.7"], await Weighed(person));
    }

    [Fact]
    public async Task A_number_far_from_the_others_is_asked_about_before_its_logged()
    {
        var user = TestData.NewUser("ai-weigh-odd");
        using var person = await SetUp(user);
        await using var ai = await Logging(person);
        var made = await Ask(ai, "prepare_weigh_in", Scale(69));
        Assert.Equal("11.0 kg under your trend. Is that right?", Date(made, "asks"));
        var id = TheWeighIn(made);
        var asked = await Ask(ai, "log_weigh_in", id);
        Assert.Equal("draft", Stands(asked));
        Assert.Equal("11.0 kg under your trend. Is that right?", Date(asked, "asks"));
        Assert.Equal(["28 80"], await Weighed(person));

        var logged = await Ask(ai, "log_weigh_in", id, ("sure", true));
        Assert.Equal("logged In your log. Undo takes it out again.", Stands(logged));
        Assert.False(logged.TryGetProperty("asks", out _));
        Assert.Equal(["28 80", "29 69"], await Weighed(person));
        await Text(ai, "undo_weigh_in", id);
        Assert.Equal("11.0 kg under your trend. Is that right?", Date(await Ask(ai, "check_weigh_in", id), "asks"));
        Assert.Equal("11.5 kg over your trend. Is that right?", Date(await Ask(ai, "prepare_weigh_in", Scale(91.5m)), "asks"));

        // The app asks about the same numbers.
        Assert.Equal(HttpStatusCode.Conflict, (await person.PutAsJsonAsync("/api/weigh-ins/2026-12-29", new { kg = 69 })).StatusCode);
    }

    [Fact]
    public async Task Pounds_are_taken_as_said_and_shown_in_the_persons_unit()
    {
        var user = TestData.NewUser("ai-weigh-pounds");
        using var person = await SetUp(user);
        await using var ai = await Logging(person);
        var made = await Ask(ai, "prepare_weigh_in", ("weight", 176), ("unit", "lb"));
        Assert.Equal("draft You said 176 lb.", Stands(made));
        Assert.Equal(79.83m, Number(made.GetProperty("weighIn"), "kg"));
        // An AI that works the kilos out itself isn't sent back for its decimals.
        Assert.Equal(79.83m, Number((await Ask(ai, "prepare_weigh_in", Scale(79.832257m))).GetProperty("weighIn"), "kg"));

        Assert.True((await person.PutAsJsonAsync("/api/profile/settings", new { weightUnit = "lb" })).IsSuccessStatusCode);
        made = await Ask(ai, "prepare_weigh_in", ("weight", 176.4), ("unit", "LB"));
        Assert.Equal("draft", Stands(made));
        Assert.Equal("lb", Date(made, "showWeightsIn"));
        await Text(ai, "log_weigh_in", TheWeighIn(made));
        Later();
        Assert.Equal("draft Takes the place of 176.4 lb, already there today.", Stands(await Ask(ai, "prepare_weigh_in", ("weight", 175), ("unit", "lb"))));
        Assert.Equal("24.4 lb under your trend. Is that right?", Date(await Ask(ai, "prepare_weigh_in", ("weight", 152), ("unit", "lb")), "asks"));
        Assert.StartsWith("draft Takes the place of 176.4 lb", Stands(await Ask(ai, "prepare_weigh_in", Scale(79.5m))));
    }

    [Theory]
    [InlineData(79.6, "stone", null, "`unit` must be kg or lb.")]
    [InlineData(20, "kg", null, "Weight should be between 30 and 300 kg, with at most two decimals.")]
    [InlineData(301, "kg", null, "Weight should be between 30 and 300 kg, with at most two decimals.")]
    [InlineData(79.6, "kg", "2026-12-30", "That date is in the future.")]
    [InlineData(79.6, "kg", "2026-12-21", "A new weigh-in has to be from 7 days ago through today.")]
    [InlineData(79.6, "kg", "yesterday", "`date` must be a date like 2026-10-24.")]
    public async Task A_weigh_in_the_app_wouldnt_take_is_refused_with_why(double weight, string unit, string? date, string why)
    {
        using var person = await SetUp(TestData.NewUser("ai-weigh-no"));
        await using var ai = await Logging(person);
        Assert.Equal(why, await Refused(ai, "prepare_weigh_in", ("weight", weight), ("unit", unit), ("date", date)));
    }

    [Fact]
    public async Task Earlier_days_work_for_a_week_and_an_older_one_only_when_its_there_to_change()
    {
        var user = TestData.NewUser("ai-weigh-days");
        using var person = await SetUp(user);
        await Save([Weight(user, 20, 80.8m)]);
        await using var ai = await Logging(person);
        var wednesday = await Ask(ai, "prepare_weigh_in", [.. Scale(80.4m), ("date", "2026-12-22")]);
        Assert.Equal("""{"date":"2026-12-20","kg":80.80}""", wednesday.GetProperty("weighIn").GetProperty("lastBefore").GetRawText());
        var older = await Ask(ai, "prepare_weigh_in", [.. Scale(80.6m), ("date", "2026-12-20")]);
        Assert.Equal("draft Takes the place of 80.8 kg, already there on Sun 20 Dec.", Stands(older));
        await Text(ai, "log_weigh_in", TheWeighIn(older));

        // Left until tomorrow, the day is out of reach, in the app too.
        factory.Clock.UtcNow = Now.AddDays(1);
        Assert.Equal("late That day is too long ago to log now.", Stands(await Ask(ai, "log_weigh_in", TheWeighIn(wednesday))));
        Assert.Equal(["20 80.6", "28 80"], await Weighed(person));
    }

    [Fact]
    public async Task The_only_weigh_in_stays_and_the_same_one_isnt_logged_twice()
    {
        var user = TestData.NewUser("ai-weigh-only");
        using var person = await SetUp(user);
        await using var ai = await Logging(person);
        var same = await Ask(ai, "prepare_weigh_in", [.. Scale(80), ("date", "2026-12-28")]);
        Assert.Equal("logged It's in your log already, so there's nothing to do.", Stands(same));
        Assert.False(same.GetProperty("canUndo").GetBoolean());
        Assert.Equal(Stands(same), Stands(await Ask(ai, "log_weigh_in", TheWeighIn(same))));

        var today = TheWeighIn(await Ask(ai, "prepare_weigh_in", Scale(79.6m)));
        await Text(ai, "log_weigh_in", today);
        Assert.Equal(HttpStatusCode.NoContent, (await person.DeleteAsync("/api/weigh-ins/2026-12-28")).StatusCode);
        var only = await Ask(ai, "undo_weigh_in", today);
        Assert.Equal("logged In your log. It's your only weigh-in, so it stays.", Stands(only));
        Assert.False(only.GetProperty("canUndo").GetBoolean());
        Assert.Equal(["29 79.6"], await Weighed(person));
    }

    [Fact]
    public async Task A_weigh_in_logged_in_the_app_stays_when_the_day_is_corrected_here_and_the_answer_says_so()
    {
        var user = TestData.NewUser("ai-weigh-stays");
        using var person = await SetUp(user);
        await Save([Weight(user, 27, 80.2m), Weight(user, 29, 79.6m)]);
        await using var ai = await Logging(person);
        var there = TheWeighIn(await Ask(ai, "prepare_weigh_in", Scale(79.6m)));
        var made = await Ask(ai, "prepare_weigh_in", [.. Scale(79.6m), ("date", "2026-12-27"), ("insteadOf", there.Value)]);
        const string too = "79.6 kg is in your log today too. If that's wrong, take it out in Gym Bro.";
        Assert.Equal($"draft Takes the place of 80.2 kg, already there on Sun 27 Dec. {too}", Stands(made));
        Assert.Equal($"logged In your log. Undo brings 80.2 kg back. {too}", Stands(await Ask(ai, "log_weigh_in", TheWeighIn(made))));
        Assert.Equal(["27 79.6", "28 80", "29 79.6"], await Weighed(person));
        Assert.Equal(HttpStatusCode.NoContent, (await person.DeleteAsync("/api/weigh-ins/2026-12-29")).StatusCode);
        Assert.Equal("logged In your log. Undo brings 80.2 kg back.", Stands(await Ask(ai, "check_weigh_in", TheWeighIn(made))));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task With_food_and_weight_off_every_number_is_asked_about_in_the_same_words(bool cards)
    {
        var user = TestData.NewUser($"ai-weigh-guess-{cards}");
        using var person = await SetUp(user);
        await using var ai = await (cards ? WithCards(person, "training") : Logging(person, "training"));
        foreach (var kg in new[] { 80m, 69, 91.5m })
        {
            var made = await Ask(ai, "prepare_weigh_in", Scale(kg));
            Assert.Equal("Is that number right?", Date(made, "asks"));
            Assert.Equal("draft", Stands(made));
            var unsure = await Ask(ai, "log_weigh_in", TheWeighIn(made));
            Assert.Equal(("Is that number right?", "draft"), (Date(unsure, "asks"), Stands(unsure)));
            Assert.Equal("Is that number right?", Date(await Drawn(ai, "check_weigh_in", TheWeighIn(made)), "asks"));
            Assert.Equal(["28 80"], await Weighed(person));
        }
    }

    [Fact]
    public async Task With_food_and_weight_off_the_ai_hears_its_own_number_and_no_other()
    {
        var user = TestData.NewUser("ai-weigh-hidden");
        using var person = await SetUp(user);
        await Save([Weight(user, 29, 79.9m)]);
        await using var ai = await Logging(person, "training");
        var made = await Ask(ai, "prepare_weigh_in", Scale(69));
        var id = TheWeighIn(made);
        Assert.Equal("draft Takes the place of the one already there today.", Stands(made));
        Assert.Equal(["food", "weight"], Strings(made, "leftOut"));
        Assert.Equal($$"""{"id":"{{id.Value}}","date":"2026-12-29","kg":69,"takesThePlace":true}""", made.GetProperty("weighIn").GetRawText());
        Assert.Equal("logged In your log. Undo brings back the one before it.", Stands(await Ask(ai, "log_weigh_in", id, ("sure", true))));
        Assert.Equal("draft The one before it is back.", Stands(await Ask(ai, "undo_weigh_in", id)));

        // It can't find out what's there by trying numbers.
        Assert.Equal("draft Takes the place of the one already there today.", Stands(await Ask(ai, "prepare_weigh_in", Scale(79.9m))));
    }

    [Fact]
    public async Task The_card_draws_the_apps_own_weight_graph_and_the_chat_gets_only_the_numbers()
    {
        var user = TestData.NewUser("ai-weigh-graph");
        using var person = await SetUp(user);
        await Since(user, 1);
        await Save([.. Enumerable.Range(1, 26).Where(day => day % 3 != 0).Select(day => Weight(user, day, 82.4m - (day * 0.08m) + (day % 2 * 0.5m))), Food(user, 28, 2100)]);
        await using var ai = await WithCards(person);
        var before = await App(person, "weight/trend");

        var drawn = await Drawn(ai, "prepare_weigh_in", Scale(79.6m));
        Assert.StartsWith("Nothing is logged yet. The person logs it with the button on the card", Date(drawn, "toUseIt"));
        var shown = drawn.GetProperty("weighIn");
        var id = TheWeighIn(drawn);
        Assert.Equal(AppTrend(before), Trend(shown.GetProperty("trendBefore")));
        Assert.Equal(Number((await App(person, "weight/expected?date=2026-12-29")).GetProperty("expected"), "expectedKg"), Number(shown, "expectedKg"));

        // The draft's graph is the one the app draws once it's logged, and it stays that after the tap.
        var logged = await Drawn(ai, "log_weigh_in", id);
        var graph = (await App(person, "weight/chart")).GetProperty("series");
        Assert.Equal(30, graph.GetArrayLength());
        Assert.Equal(Points(graph), Points(drawn.GetProperty("graph")));
        Assert.Equal(Points(graph), Points(logged.GetProperty("graph")));
        Assert.Equal(AppTrend(await App(person, "weight/trend")), Trend(shown.GetProperty("trendWithIt")));
        Assert.True(JsonElement.DeepEquals(shown, logged.GetProperty("weighIn")));
        Assert.NotEqual(AppTrend(before), Trend(shown.GetProperty("trendWithIt")));

        // What the AI reads has the same numbers, and not the graph's 30 days.
        var read = await Ask(ai, "check_weigh_in", id);
        Assert.True(JsonElement.DeepEquals(shown, read.GetProperty("weighIn")));
        Assert.False(read.TryGetProperty("graph", out _));
    }

    [Fact]
    public async Task After_a_long_break_the_trend_starts_over_and_theres_no_graph_to_draw()
    {
        var user = TestData.NewUser("ai-weigh-break");
        using var person = await SignInAs(user);
        await Save([new WeighIn { Id = Guid.NewGuid(), UserId = user, LocalDate = new DateOnly(2026, 10, 1), Kg = 84 }]);
        Assert.True((await person.PutAsJsonAsync("/api/profile", TestData.Profile())).IsSuccessStatusCode);
        await using var ai = await WithCards(person);
        var drawn = await Drawn(ai, "prepare_weigh_in", Scale(81.6m));
        var shown = drawn.GetProperty("weighIn");
        Assert.True(shown.GetProperty("trendStartsOver").GetBoolean());
        Assert.Equal(81.6m, Number(shown.GetProperty("trendWithIt"), "kg"));
        Assert.Equal("""{"date":"2026-10-01","kg":84.00}""", shown.GetProperty("lastBefore").GetRawText());
        Assert.False(shown.TryGetProperty("trendBefore", out _));
        Assert.False(drawn.TryGetProperty("graph", out _));
    }

    [Fact]
    public async Task A_weigh_in_stays_with_the_connection_and_the_person_it_was_made_for()
    {
        using var person = await SetUp(TestData.NewUser("ai-weigh-two"));
        await using var ai = await Logging(person);
        await using var other = await Logging(person);
        using var someone = await SignIn("ai-weigh-someone");
        await using var theirs = await Logging(someone);
        var id = TheWeighIn(await Ask(ai, "prepare_weigh_in", Scale(79.6m)));
        foreach (var another in new[] { other, theirs })
        {
            foreach (var tool in WeighInTools)
            {
                var answer = await Ask(another, tool, id);
                Assert.Equal("older This one isn't kept any more. If you logged it, it's in Gym Bro.", Stands(answer));
                Assert.False(answer.TryGetProperty("weighIn", out _));
            }
        }

        Assert.StartsWith("The weigh-in in `insteadOf` isn't one from prepare_weigh_in", await Refused(other, "prepare_weigh_in", [.. Scale(79.5m), ("insteadOf", id.Value)]));
        Assert.StartsWith("Save your profile", await Refused(theirs, "prepare_weigh_in", Scale(79.6m)));
        Assert.Equal(["28 80"], await Weighed(person));

        // Another AI's weigh-in that day isn't a change made in the app.
        await Text(ai, "log_weigh_in", id);
        Later();
        await Text(other, "log_weigh_in", TheWeighIn(await Ask(other, "prepare_weigh_in", Scale(79.4m))));
        Assert.Equal("changed That day's weigh-in was changed since, so change it in Gym Bro.", Stands(await Ask(ai, "check_weigh_in", id)));
    }

    [Fact]
    public async Task Weigh_ins_are_refused_when_meals_and_weigh_ins_are_switched_off()
    {
        using var person = await SetUp(TestData.NewUser("ai-weigh-off"));
        var (connection, key) = await Connect(person);
        await Allow(person, connection, "food", "meals");
        await using var ai = await Open(key);
        var id = TheWeighIn(await Ask(ai, "prepare_weigh_in", Scale(79.6m)));
        await Allow(person, connection, "food");
        const string off = "The person has not let this connection prepare meals and weigh-ins.";
        Assert.StartsWith(off, await Refused(ai, "prepare_weigh_in", Scale(79.6m)));
        foreach (var tool in WeighInTools)
        {
            Assert.StartsWith(off, await Refused(ai, tool, id));
        }
    }

    [Fact]
    public async Task Old_weigh_ins_are_dropped_and_a_nutrition_reset_leaves_them_as_it_leaves_the_log()
    {
        var user = TestData.NewUser("ai-weigh-kept");
        using var person = await SetUp(user);
        await using var ai = await Logging(person);
        var logged = TheWeighIn(await Ask(ai, "prepare_weigh_in", Scale(79.6m)));
        await Text(ai, "log_weigh_in", logged);
        await Db(async db =>
        {
            var row = await db.AiWeighIns.AsNoTracking().SingleAsync(weighIn => weighIn.UserId == user);
            db.AiWeighIns.AddRange(Enumerable.Range(0, AiLimits.DraftsKept + 5).Select(_ =>
            {
                var id = Guid.NewGuid();
                return new AiWeighIn { Id = id, WeighInId = id, ConnectionId = row.ConnectionId, UserId = user, LocalDate = Dec(27), Kg = 80 };
            }));
            await db.SaveChangesAsync();
        });
        await Text(ai, "prepare_weigh_in", [.. Scale(80.1m), ("date", "2026-12-27")]);
        await Db(async db => Assert.Equal(AiLimits.DraftsKept + 1, await db.AiWeighIns.CountAsync(row => row.UserId == user)));
        Assert.Equal("logged", Date(await Ask(ai, "check_weigh_in", logged), "state"));

        Assert.True((await person.PostAsJsonAsync("/api/reset/nutrition", new { foods = false })).IsSuccessStatusCode);
        Assert.Equal("logged", Date(await Ask(ai, "check_weigh_in", logged), "state"));
    }

    private static (string Name, object? Value)[] Scale(decimal kg) => [("weight", kg), ("unit", "kg")];

    private static (string Name, object? Value) TheWeighIn(JsonElement answer) => ("weighIn", Date(answer.GetProperty("weighIn"), "id"));

    private static bool TakesThePlace(JsonElement answer) => answer.GetProperty("weighIn").TryGetProperty("takesThePlace", out _);

    private static string Stands(JsonElement answer) => answer.TryGetProperty("says", out var says) ? $"{Date(answer, "state")} {says.GetString()}" : Date(answer, "state")!;

    /// <summary>A minute goes by: what's logged after it is told apart from what was there.</summary>
    private void Later() => factory.Clock.UtcNow = factory.Clock.UtcNow.AddMinutes(1);

    /// <summary>A chat that shows our cards.</summary>
    private async Task<McpClient> WithCards(HttpClient person, string sees = "food")
    {
        var (connection, key) = await Connect(person);
        await Allow(person, connection, sees, "meals");
        await Db(async db =>
        {
            (await db.AiConnections.SingleAsync(row => row.Id == connection)).ClientId = AiClient.ClaudeId;
            await db.SaveChangesAsync();
        });
        return await Open(key);
    }

    private static async Task Weigh(HttpClient person, int day, decimal kg) =>
        Assert.True((await person.PutAsJsonAsync($"/api/weigh-ins/{Dec(day):yyyy-MM-dd}", new { kg })).IsSuccessStatusCode);

    /// <summary>The app's own weigh-ins, oldest first: the day and the kilos.</summary>
    private static async Task<List<string>> Weighed(HttpClient person) =>
        [.. (await App(person, "weigh-ins")).GetProperty("weighIns").EnumerateArray()
            .Select(row => $"{Date(row, "localDate")![^2..]} {row.GetProperty("kg").GetDecimal():0.##}").Reverse()];

    private static Task<JsonElement> App(HttpClient person, string what) => person.GetFromJsonAsync<JsonElement>($"/api/{what}");

    /// <summary>What a card is given to draw, next to the text that the AI reads.</summary>
    private static async Task<JsonElement> Drawn(McpClient ai, string tool, params (string Name, object? Value)[] asks)
    {
        var result = await Call(ai, tool, asks);
        Assert.False(result.IsError is true);
        return Assert.NotNull(result.StructuredContent);
    }

    private static string Trend(JsonElement trend, string kg = "kg", string band = "plusMinusKg") => $"{Number(trend, kg)} ± {Number(trend, band)}";

    private static string AppTrend(JsonElement weight) => Trend(weight, "trendKg", "bandKg");

    /// <summary>A graph's days as the app and the card both read them: what's missing and what's null are the same.</summary>
    private static List<string> Points(JsonElement series) =>
        [.. series.EnumerateArray().Select(day => string.Join(' ', day.EnumerateObject()
            .Where(part => part.Value.ValueKind is not (JsonValueKind.Null or JsonValueKind.Undefined))
            .OrderBy(part => part.Name, StringComparer.Ordinal)
            .Select(part => $"{part.Name}={(part.Value.ValueKind == JsonValueKind.Number ? part.Value.GetDecimal().ToString("0.###", System.Globalization.CultureInfo.InvariantCulture) : part.Value.ToString())}")))];
}
