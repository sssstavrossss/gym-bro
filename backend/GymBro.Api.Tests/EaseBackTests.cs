using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

public sealed class EaseBackTests
{
    private static readonly DateOnly Today = new(2026, 12, 4);
    private static readonly EaseBackSettings Settings = TrainingNumbers.Current.EaseBack;

    private static DateOnly[] Days(params int[] ago) => [.. ago.Select(days => Today.AddDays(-days))];

    [Theory]
    [InlineData(20, null)]
    [InlineData(21, 0.9)]
    [InlineData(55, 0.9)]
    [InlineData(56, 0.8)]
    [InlineData(182, 0.8)]
    [InlineData(183, 0.7)]
    [InlineData(400, 0.7)]
    public void Tiers_go_by_days_away(int days, double? share) =>
        Assert.Equal((decimal?)share, Settings.ShareFor(days));

    [Fact]
    public void A_break_still_going_ends_today()
    {
        var gap = EaseBack.Gap(Days(70, 66, 63), Today, Settings)!;
        Assert.Equal(Today.AddDays(-63), gap.LastBefore);
        Assert.Equal(Today, gap.Back);
        Assert.Equal(63, gap.Days);
        Assert.Equal(0.8m, gap.Share);
        Assert.Equal(0, gap.SessionsSince);
    }

    [Fact]
    public void Days_back_count_until_the_ramp_is_over()
    {
        // Back 10 days ago after 30 away, then twice more: three days trained since.
        var gap = EaseBack.Gap(Days(40, 10, 7, 3), Today, Settings)!;
        Assert.Equal(Today.AddDays(-10), gap.Back);
        Assert.Equal(30, gap.Days);
        Assert.Equal(3, gap.SessionsSince);
        // Six days back and it's over.
        Assert.Null(EaseBack.Gap(Days(40, 12, 10, 8, 6, 4, 2), Today, Settings));
        // Under three weeks away is no break; nor is training on.
        Assert.Null(EaseBack.Gap(Days(20), Today, Settings));
        Assert.Null(EaseBack.Gap(Days(9, 6, 2), Today, Settings));
        Assert.Null(EaseBack.Gap([], Today, Settings));
    }

    [Fact]
    public void Todays_workout_is_the_one_being_planned()
    {
        // A workout earlier today doesn't end the break for the next one.
        var gap = EaseBack.Gap([.. Days(30), Today], Today, Settings)!;
        Assert.Equal(Today, gap.Back);
        Assert.Equal(0, gap.SessionsSince);
    }

    [Fact]
    public void The_gap_is_per_muscle_group()
    {
        var library = ExerciseCatalog.Current;
        var muscles = EaseBack.MusclesOf("leg-extensions", library);
        Assert.Equal(["quadriceps"], muscles);
        // Leg extensions stopped 60 days ago, but leg press went on: the quads weren't on a break.
        (DateOnly, string)[] sets = [(Today.AddDays(-60), "leg-extensions"), (Today.AddDays(-30), "pullups"),
            .. new[] { 60, 45, 30, 15, 5 }.Select(ago => (Today.AddDays(-ago), "leg-press"))];
        var trained = EaseBack.TrainedDays(sets, "leg-extensions", muscles, library).ToList();
        Assert.Equal(6, trained.Count);
        Assert.Null(EaseBack.Gap(trained, Today, Settings));
        // Pullups (lats) alone don't keep the quads going.
        Assert.NotNull(EaseBack.Gap(EaseBack.TrainedDays(sets[..2], "leg-extensions", muscles, library), Today, Settings));
    }
}

[Collection(ApiCollection.Name)]
public sealed class EaseBackEndpointTests(ApiFactory factory)
{
    private static readonly DateOnly Today = new(2026, 12, 4);

    private static object Workout(DateOnly date, params object[] sets) => new { date, timeZone = "UTC", sets };

    private static object Set(string exercise, decimal kg, int reps) =>
        new { exerciseId = exercise, block = 0, type = "working", kg, reps, rir = 2, doneAt = DateTimeOffset.UtcNow };

    [Fact]
    public async Task Previous_says_what_a_lift_eases_back_from_and_Use_my_usual_weights_turns_it_off()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 4, 12, 0, 0, TimeSpan.Zero);
        var today = new DateOnly(2026, 12, 4);
        using var client = factory.AsUser(TestData.NewUser("ease-back"));
        await TestData.PutWeighIn(client, "2026-12-04", """{"kg":80,"timeZone":"UTC"}""");
        await TestData.PutProfile(client, TestData.Profile());
        var usual = Guid.NewGuid();
        await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", Workout(today.AddDays(-75), Set("barbell-squat", 95, 8)));
        await client.PutAsJsonAsync($"/api/workouts/{usual}", Workout(today.AddDays(-70), Set("barbell-squat", 100, 8), Set("barbell-squat", 100, 7)));
        // Bench went on, so the chest isn't on a break.
        foreach (var ago in new[] { 70, 50, 30, 12, 4 })
        {
            await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", Workout(today.AddDays(-ago), Set("barbell-bench-press-medium-grip", 80, 8)));
        }

        async Task<JsonElement> Previous()
        {
            var json = await client.GetFromJsonAsync<JsonElement>("/api/workouts/previous?exercise=barbell-squat&exercise=barbell-bench-press-medium-grip");
            return json.GetProperty("exercises");
        }

        var found = await Previous();
        var back = found.GetProperty("barbell-squat").GetProperty("back");
        Assert.Equal(today.AddDays(-70), DateOnly.Parse(back.GetProperty("lastBefore").GetString()!));
        Assert.Equal(today, DateOnly.Parse(back.GetProperty("back").GetString()!));
        Assert.Equal(70, back.GetProperty("days").GetInt32());
        Assert.Equal(0.8m, back.GetProperty("share").GetDecimal());
        Assert.Equal(usual, back.GetProperty("workoutId").GetGuid());
        Assert.Equal(2, back.GetProperty("sets").GetArrayLength());
        Assert.False(back.GetProperty("off").GetBoolean());
        Assert.Equal(JsonValueKind.Null, found.GetProperty("barbell-bench-press-medium-grip").GetProperty("back").ValueKind);

        // "Use my usual weights": off for this break.
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync("/api/profile/settings", new { easeOff = true })).StatusCode);
        Assert.True((await Previous()).GetProperty("barbell-squat").GetProperty("back").GetProperty("off").GetBoolean());
        // Still off the next day, before any squat.
        factory.Clock.UtcNow = factory.Clock.UtcNow.AddDays(1);
        Assert.True((await Previous()).GetProperty("barbell-squat").GetProperty("back").GetProperty("off").GetBoolean());
        // "Ease in again".
        await client.PutAsJsonAsync("/api/profile/settings", new { easeOff = false });
        Assert.False((await Previous()).GetProperty("barbell-squat").GetProperty("back").GetProperty("off").GetBoolean());
    }

    // With only lighter workouts since a break, the weight from before it isn't where the lift is any more.
    [Fact]
    public async Task Previous_has_no_usual_workout_to_judge_by_once_lighter_ones_eased_a_lift_back_in()
    {
        using var client = await BackAsync("ease-back-lighter");
        await Done(client, 80, "barbell-squat", 100, lighter: false);
        foreach (var ago in new[] { 20, 17, 14, 11, 8 })
        {
            await Done(client, ago, "barbell-squat", 80, lighter: true);
        }

        // Still easing in: the app works it out itself, as it can be turned off there.
        Assert.Equal("80", await NormalAsync(client));

        await Done(client, 5, "barbell-squat", 80, lighter: true);
        Assert.Equal("", await NormalAsync(client));

        // Pressed once easing in is over, so for another muscle's break.
        await UsualWeights(client, daysAgo: 0);
        Assert.Equal("", await NormalAsync(client));

        // One that isn't lighter counts again, without the one from before the break.
        await Done(client, 2, "barbell-squat", 85, lighter: false);
        Assert.Equal("2", await NormalAsync(client));
    }

    [Theory]
    [InlineData(30)] // before the first workout back
    [InlineData(10)] // while easing in
    public async Task Previous_keeps_the_usual_workout_when_the_person_went_back_to_their_usual_weights(int daysAgo)
    {
        using var client = await BackAsync($"ease-back-pressed-{daysAgo}");
        await Done(client, 80, "barbell-squat", 100, lighter: false);
        await UsualWeights(client, daysAgo);
        foreach (var ago in new[] { 20, 17, 14, 11, 8, 5 })
        {
            await Done(client, ago, "barbell-squat", 100, lighter: true);
        }

        Assert.Equal("80", await NormalAsync(client));
    }

    // The usual weight to go back to after the second break is the one from before it, not from before the first.
    [Fact]
    public async Task Previous_has_no_usual_workout_from_before_an_earlier_break()
    {
        using var client = await BackAsync("ease-back-twice");
        await Done(client, 100, "barbell-squat", 100, lighter: false);
        await Done(client, 40, "barbell-squat", 80, lighter: true);
        Assert.Equal("", await NormalAsync(client));

        // Pressed while easing in from the first break, then from the second.
        foreach (var ago in new[] { 39, 0 })
        {
            await UsualWeights(client, ago);
            Assert.Equal("", await NormalAsync(client));
        }
    }

    [Fact]
    public async Task Previous_keeps_the_usual_workout_from_before_a_break_other_lifts_had_eased_back_from()
    {
        using var client = await BackAsync("ease-back-others");
        await Done(client, 80, "barbell-squat", 100, lighter: false);
        foreach (var ago in new[] { 20, 17, 14, 11, 8, 5 })
        {
            await Done(client, ago, "leg-press", 150, lighter: false);
        }

        // The first squats back, at the usual weight: the legs had been trained again for long enough.
        await Done(client, 2, "barbell-squat", 100, lighter: true);
        Assert.Equal("80", await NormalAsync(client));
    }

    // Usual weights asked for in the first break don't outlast the second, also once that one is over.
    [Fact]
    public async Task Previous_has_no_usual_workout_from_before_an_earlier_break_after_the_second_one()
    {
        using var client = await BackAsync("ease-back-twice-over");
        await Done(client, 100, "barbell-squat", 100, lighter: false);
        await Done(client, 40, "barbell-squat", 80, lighter: true);
        await UsualWeights(client, daysAgo: 39);
        foreach (var ago in new[] { 12, 10, 8, 6, 4, 2 })
        {
            await Done(client, ago, "leg-press", 150, lighter: false);
        }

        Assert.Equal("", await NormalAsync(client));
    }

    // Pressed for another muscle's break, while this lift was trained as usual: its next break is none of that.
    [Theory]
    [InlineData(39, false)]
    [InlineData(20, false)]
    [InlineData(19, true)] // three weeks away: a break by then
    public async Task Use_my_usual_weights_is_only_for_breaks_long_enough_that_day(int daysAgo, bool off)
    {
        using var client = await BackAsync($"ease-back-other-muscle-{daysAgo}");
        await Done(client, 40, "barbell-squat", 100, lighter: false);
        await UsualWeights(client, daysAgo);

        Assert.Equal(off, (await BackOfAsync(client)).GetProperty("off").GetBoolean());
    }

    [Fact]
    public async Task Previous_says_when_todays_workout_is_the_last_one_of_easing_in()
    {
        using var client = await BackAsync("ease-back-ends");
        await Done(client, 80, "barbell-squat", 100, lighter: false);
        foreach (var ago in new[] { 14, 11, 8, 5 })
        {
            await Done(client, ago, "barbell-squat", 80, lighter: false);
        }

        Assert.False((await BackOfAsync(client)).GetProperty("ends").GetBoolean());

        // Any lift for the same muscles counts.
        await Done(client, 2, "leg-press", 150, lighter: false);
        Assert.True((await BackOfAsync(client)).GetProperty("ends").GetBoolean());

        // Today's is the one being planned; tomorrow it's over.
        await Done(client, 0, "barbell-squat", 90, lighter: false);
        Assert.True((await BackOfAsync(client)).GetProperty("ends").GetBoolean());
        factory.Clock.UtcNow = factory.Clock.UtcNow.AddDays(1);
        Assert.Equal(JsonValueKind.Null, (await BackOfAsync(client)).ValueKind);
    }

    private async Task<HttpClient> BackAsync(string user)
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 4, 12, 0, 0, TimeSpan.Zero);
        var client = factory.AsUser(TestData.NewUser(user));
        await TestData.PutWeighIn(client, "2026-12-04", """{"kg":80,"timeZone":"UTC"}""");
        await TestData.PutProfile(client, TestData.Profile());
        return client;
    }

    private static async Task Done(HttpClient client, int daysAgo, string exercise, decimal kg, bool lighter)
    {
        string[] lifts = lighter ? [exercise] : [];
        var saved = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}",
            new { date = Today.AddDays(-daysAgo), timeZone = "UTC", lighter = lifts, sets = new[] { Set(exercise, kg, 8) } });
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
    }

    private async Task UsualWeights(HttpClient client, int daysAgo)
    {
        var now = factory.Clock.UtcNow;
        factory.Clock.UtcNow = now.AddDays(-daysAgo);
        var saved = await client.PutAsJsonAsync("/api/profile/settings", new { easeOff = true });
        factory.Clock.UtcNow = now;
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
    }

    /// <summary>How many days ago the squats the next weight is judged from were, newest first.</summary>
    private static async Task<string> NormalAsync(HttpClient client) =>
        string.Join(", ", (await PreviousAsync(client)).GetProperty("normal").EnumerateArray()
            .Select(time => Today.DayNumber - DateOnly.Parse(time.GetProperty("date").GetString()!).DayNumber));

    /// <summary>The break the squat eases back in from.</summary>
    private static async Task<JsonElement> BackOfAsync(HttpClient client) => (await PreviousAsync(client)).GetProperty("back");

    private static async Task<JsonElement> PreviousAsync(HttpClient client) =>
        (await client.GetFromJsonAsync<JsonElement>("/api/workouts/previous?exercise=barbell-squat")).GetProperty("exercises").GetProperty("barbell-squat");
}
