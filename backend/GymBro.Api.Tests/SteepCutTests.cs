using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Data;
using GymBro.Api.Profiles;
using GymBro.Api.Training;
using Microsoft.Extensions.DependencyInjection;

namespace GymBro.Api.Tests;

/// <summary>How steep a cut is (docs/training.md → Steep cuts).</summary>
public sealed class SteepCutTests
{
    private static readonly TrainingNumbers Numbers = TrainingNumbers.Current;

    private static readonly DateOnly Today = new(2026, 11, 25);

    private static (decimal, decimal)[] Days(int count, decimal kcal, decimal protein = 160) => [.. Enumerable.Repeat((kcal, protein), count)];

    private static (string State, CutEaten? Eaten, CutUnder? Under) Read(decimal kcal, int burn, int sd, int days = 12) =>
        SteepCut.Read(Days(days, kcal), burn, sd, Numbers.Card.Cut);

    private static TargetDetails Rate(params (string From, string To)[] changes) =>
        new(null, [.. changes.Select(change => new ProfileChange(ProfileChange.Rate, change.From, change.To))]);

    [Fact]
    public void The_settings_can_be_met()
    {
        var cut = Numbers.Card.Cut;
        Assert.InRange(cut.SteepShare, 0.1m, 0.4m);
        Assert.InRange(cut.MinDays, 1, cut.Days);
        Assert.True(cut.Weeks >= 1 && cut.Workouts >= 1);
    }

    [Fact]
    public void A_cut_is_steep_only_when_even_the_burns_low_end_is_past_the_line()
    {
        // 25% under 2,000 is 1,500, and under the low end, 1,900, it's 1,425.
        Assert.Equal(CutStates.Fine, Read(1501, 2000, 100).State);
        Assert.Equal(CutStates.Unsure, Read(1500, 2000, 100).State);
        Assert.Equal(CutStates.Unsure, Read(1426, 2000, 100).State);
        Assert.Equal(CutStates.Steep, Read(1425, 2000, 100).State);
        Assert.Equal(CutStates.Steep, Read(1500, 2000, 0).State);
    }

    [Fact]
    public void What_was_eaten_is_told_with_the_burns_range()
    {
        var (_, eaten, under) = Read(1500, 2000, 100);
        Assert.Equal(new CutEaten(1500, 160), eaten);
        Assert.Equal(new CutUnder(500, 400, 600, 0.25m, 0.211m, 0.286m), under);
        // Eating over the burn is no deficit, and is told as it is.
        Assert.Equal(-0.1m, Read(2200, 2000, 0).Under!.Share);
    }

    [Fact]
    public void Too_few_days_say_only_the_plan()
    {
        Assert.Equal((CutStates.Planned, null, null), Read(1000, 2000, 0, days: 11));
        Assert.Equal(CutStates.Steep, Read(1000, 2000, 0, days: 12).State);
    }

    [Fact]
    public void A_day_counts_from_half_its_own_target()
    {
        var raised = Today.AddDays(-5);
        var counted = SteepCut.Counted(
            [
                (raised.AddDays(-2), 999, 80),
                (raised.AddDays(-1), 1000, 81),
                (raised, 1000, 82),
                (raised.AddDays(1), 1500, 83),
                (Today.AddDays(-60), 2000, 84),
            ],
            [(Today.AddDays(-30), 2000, 150), (raised, 3000, 150)],
            Numbers.Card.Protein);
        Assert.Equal([(1000m, 81m), (1500m, 83m)], counted);
    }

    [Fact]
    public void The_last_change_of_rate_starts_the_days_again()
    {
        var first = Today.AddDays(-12);
        var last = Today.AddDays(-4);
        Assert.Null(SteepCut.RateChangedOn([]));
        Assert.Null(SteepCut.RateChangedOn([(first, null), (last, new TargetDetails(null, [new ProfileChange("activity", "light", "moderate")]))]));
        Assert.Equal(first, SteepCut.RateChangedOn([(first, Rate(("1", "0.75"))), (last, null)]));
        Assert.Equal(last, SteepCut.RateChangedOn([(first, Rate(("1", "0.75"))), (last, Rate(("0.75", "0.5")))]));
        // Changed and taken back on one day is no change; twice on one day to somewhere else is.
        Assert.Equal(first, SteepCut.RateChangedOn([(first, Rate(("1", "0.75"))), (last, Rate(("0.75", "0.5"), ("0.5", "0.75")))]));
        Assert.Equal(last, SteepCut.RateChangedOn([(last, Rate(("0.75", "0.5"), ("0.5", "0.25")))]));
    }

    [Fact]
    public void Training_is_two_workouts_in_each_of_the_last_three_whole_weeks()
    {
        var monday = Numbers.WeekStart(Today);
        DateOnly[] Weeks(params int[] perWeek) =>
            [.. perWeek.SelectMany((count, back) => Enumerable.Range(0, count).Select(day => monday.AddDays(-7 * (back + 1) + day)))];
        bool Trains(DateOnly[] workouts, params LifeEntry[] life) => SteepCut.Trains(workouts, Today, new LifeCalendar(life), Numbers);
        LifeEntry Away(int back) => new(
            Guid.NewGuid(), LifeKinds.Away, monday.AddDays(-7 * back), monday.AddDays(-7 * back + 6), LifeModes.None, [], null, [], new Dictionary<Guid, int>(), null, null);

        Assert.True(Trains(Weeks(2, 2, 2)));
        Assert.False(Trains(Weeks(2, 1, 2)));
        // This week isn't over, so it says nothing either way.
        Assert.False(Trains([monday, monday.AddDays(1), .. Weeks(1, 2, 2)]));
        // A week away is left out, unless there's nothing else.
        Assert.True(Trains(Weeks(2, 0, 2), Away(2)));
        Assert.False(Trains(Weeks(1, 0, 2), Away(2)));
        Assert.False(Trains([], Away(1), Away(2), Away(3)));
    }
}

[Collection(ApiCollection.Name)]
public sealed class SteepCutEndpointTests(ApiFactory factory)
{
    private static readonly DateOnly Today = new(2026, 11, 25);
    private static readonly DateOnly Start = Today.AddDays(-30);

    private void At(DateOnly day) => factory.Clock.UtcNow = new DateTimeOffset(day.ToDateTime(new TimeOnly(12, 0)), TimeSpan.Zero);

    /// <summary>Someone who set up on <paramref name="start"/>, 90 kg and burning about 2,900, and it's today now.</summary>
    private async Task<(string User, HttpClient Client)> SetUp(string label, decimal? rate = 1m, string goal = "lose", DateOnly? start = null)
    {
        var user = TestData.NewUser(label);
        var client = factory.AsUser(user);
        At(start ?? Start);
        await TestData.PutWeighIn(client, (start ?? Start).ToString("yyyy-MM-dd"), """{"kg":90,"timeZone":"UTC"}""");
        await PutRate(client, rate, goal);
        At(Today);
        return (user, client);
    }

    private static Task<JsonElement> PutRate(HttpClient client, decimal? rate, string goal = "lose") =>
        TestData.PutProfile(client, TestData.Profile(goal: goal, rateKgPerWeek: rate, goalWeightKg: goal == "lose" ? 80 : 90));

    /// <summary><paramref name="kcal"/> logged on each of the <paramref name="days"/> before today.</summary>
    private async Task Eat(string user, decimal kcal, int days = 21, int until = 1)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        db.AddRange(Enumerable.Range(until, days).Select(back => new LogEntry
        {
            Id = Guid.NewGuid(),
            UserId = user,
            LocalDate = Today.AddDays(-back),
            LoggedAt = Today.AddDays(-back).ToDateTime(new TimeOnly(12, 0)),
            TimeZone = "UTC",
            Source = "quick",
            Name = "Fictional stew",
            Amount = 1,
            Unit = "serving",
            Kcal = kcal,
            Protein = 170,
            IdempotencyKey = Guid.NewGuid().ToString("N"),
        }));
        await db.SaveChangesAsync();
    }

    private static async Task Train(HttpClient client, params int[] daysAgo)
    {
        foreach (var ago in daysAgo)
        {
            var saved = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new { date = Today.AddDays(-ago), timeZone = "UTC", status = "done", sets = Array.Empty<object>() });
            saved.EnsureSuccessStatusCode();
        }
    }

    private static async Task<JsonElement> Diet(HttpClient client)
    {
        using var json = JsonDocument.Parse(await client.GetStringAsync("/api/workouts/numbers?range=30d"));
        return json.RootElement.GetProperty("diet").Clone();
    }

    private static async Task<JsonElement> Cut(HttpClient client) => (await Diet(client)).GetProperty("cut");

    private static string? State(JsonElement cut) => cut.GetProperty("state").GetString();

    private static string? Text(JsonElement row, string name) => row.TryGetProperty(name, out var value) ? value.GetString() : null;

    [Fact]
    public async Task A_cut_past_the_line_is_steep_and_says_what_makes_it()
    {
        var (user, client) = await SetUp("cut-steep");
        await Eat(user, 1700);
        await Train(client, 4, 6, 10, 12, 18, 20);

        var diet = await Diet(client);
        Assert.True(diet.GetProperty("trains").GetBoolean());
        var burn = diet.GetProperty("burn").GetProperty("kcal").GetInt32();
        var sd = diet.GetProperty("burn").GetProperty("sd").GetInt32();
        Assert.False(diet.GetProperty("burn").GetProperty("measured").GetBoolean());
        Assert.Equal(Start.ToString("yyyy-MM-dd"), diet.GetProperty("burn").GetProperty("setOn").GetString());

        var cut = diet.GetProperty("cut");
        Assert.Equal("steep", State(cut));
        Assert.Equal(Start.ToString("yyyy-MM-dd"), Text(cut, "since"));
        Assert.Null(Text(cut, "changedOn"));
        Assert.Equal(1m, cut.GetProperty("rateKg").GetDecimal());
        Assert.Equal((21, 21), (cut.GetProperty("counted").GetInt32(), cut.GetProperty("of").GetInt32()));
        Assert.Equal((1700, 170), (cut.GetProperty("eaten").GetProperty("kcal").GetInt32(), cut.GetProperty("eaten").GetProperty("protein").GetInt32()));
        var under = cut.GetProperty("under");
        Assert.Equal((burn - 1700, burn - sd - 1700, burn + sd - 1700), (under.GetProperty("kcal").GetInt32(), under.GetProperty("low").GetInt32(), under.GetProperty("high").GetInt32()));
        Assert.Equal(burn, cut.GetProperty("target").GetProperty("kcal").GetInt32() + cut.GetProperty("target").GetProperty("under").GetInt32());
        Assert.False(cut.GetProperty("kept").GetBoolean());
    }

    [Fact]
    public async Task Without_enough_workouts_the_reading_is_the_same_and_training_isnt()
    {
        var (user, client) = await SetUp("cut-idle");
        await Eat(user, 1700);
        await Train(client, 4, 10, 18);

        var diet = await Diet(client);
        Assert.False(diet.GetProperty("trains").GetBoolean());
        Assert.Equal("steep", State(diet.GetProperty("cut")));
    }

    [Fact]
    public async Task Food_today_or_before_the_window_doesnt_count()
    {
        var (user, client) = await SetUp("cut-window");
        await Eat(user, 3000, days: 1, until: 0);
        await Eat(user, 3000, days: 5, until: 22);
        await Eat(user, 1700, days: 11);
        var early = await Cut(client);
        Assert.Equal(("planned", 11), (State(early), early.GetProperty("counted").GetInt32()));

        await Eat(user, 1700, days: 1, until: 12);
        var cut = await Cut(client);
        Assert.Equal(("steep", 1700), (State(cut), cut.GetProperty("eaten").GetProperty("kcal").GetInt32()));
    }

    [Fact]
    public async Task Each_slower_rate_is_what_saving_it_gives()
    {
        var (_, client) = await SetUp("cut-slower");
        var slower = (await Cut(client)).GetProperty("slower").EnumerateArray().ToList();
        Assert.Equal([0.75m, 0.5m, 0.25m], slower.Select(item => item.GetProperty("rateKg").GetDecimal()));

        foreach (var item in slower)
        {
            await PutRate(client, item.GetProperty("rateKg").GetDecimal());
            Assert.Equal(item.GetRawText(), (await Cut(client)).GetProperty("target").GetRawText());
        }

        Assert.Empty((await Cut(client)).GetProperty("slower").EnumerateArray());
    }

    [Fact]
    public async Task A_new_rate_starts_the_days_again_and_taking_it_back_the_same_day_doesnt()
    {
        var (user, client) = await SetUp("cut-changed");
        await Eat(user, 1700);
        await PutRate(client, 0.5m);

        var changed = await Cut(client);
        Assert.Equal(("planned", Today.ToString("yyyy-MM-dd")), (State(changed), Text(changed, "changedOn")));
        Assert.Equal((0, 0), (changed.GetProperty("counted").GetInt32(), changed.GetProperty("of").GetInt32()));
        Assert.Equal(Start.ToString("yyyy-MM-dd"), Text(changed, "since"));

        await PutRate(client, 1m);
        var back = await Cut(client);
        Assert.Equal(("steep", 21), (State(back), back.GetProperty("counted").GetInt32()));
        Assert.Null(Text(back, "changedOn"));
    }

    [Fact]
    public async Task A_kept_cut_stays_kept_at_that_rate_or_slower_and_can_be_taken_back()
    {
        var (_, client) = await SetUp("cut-kept", 0.75m);
        async Task<bool> Kept() => (await Cut(client)).GetProperty("kept").GetBoolean();

        Assert.False(await Kept());
        Assert.Equal(HttpStatusCode.NoContent, (await client.PutAsync("/api/profile/cut-kept", null)).StatusCode);
        Assert.True(await Kept());

        await PutRate(client, 0.5m);
        Assert.True(await Kept());
        await PutRate(client, 1m);
        Assert.False(await Kept());

        await PutRate(client, 0.75m);
        Assert.True(await Kept());
        Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync("/api/profile/cut-kept")).StatusCode);
        Assert.False(await Kept());
    }

    [Fact]
    public async Task The_next_cut_asks_again()
    {
        var (_, client) = await SetUp("cut-next", 0.75m);
        At(Today.AddDays(-10));
        await client.PutAsync("/api/profile/cut-kept", null);
        At(Today.AddDays(-5));
        await PutRate(client, null, "maintain");
        Assert.Equal(JsonValueKind.Null, (await Diet(client)).TryGetProperty("cut", out var none) ? none.ValueKind : JsonValueKind.Null);
        At(Today);
        await PutRate(client, 0.75m);

        var cut = await Cut(client);
        Assert.Equal(Today.ToString("yyyy-MM-dd"), Text(cut, "since"));
        Assert.False(cut.GetProperty("kept").GetBoolean());
    }

    [Fact]
    public async Task Each_person_has_their_own()
    {
        var (user, client) = await SetUp("cut-mine");
        var (other, theirs) = await SetUp("cut-theirs");
        await Eat(user, 1700);
        await Eat(other, 2900);
        await client.PutAsync("/api/profile/cut-kept", null);
        await theirs.DeleteAsync("/api/profile/cut-kept");

        var (mine, others) = (await Cut(client), await Cut(theirs));
        Assert.Equal(("steep", true), (State(mine), mine.GetProperty("kept").GetBoolean()));
        Assert.Equal(("fine", false), (State(others), others.GetProperty("kept").GetBoolean()));
    }

    [Fact]
    public async Task With_no_profile_there_is_no_diet_and_nothing_to_keep()
    {
        var client = factory.AsUser(TestData.NewUser("cut-none"));
        At(Today);
        using var json = JsonDocument.Parse(await client.GetStringAsync("/api/workouts/numbers?range=30d"));
        Assert.True(!json.RootElement.TryGetProperty("diet", out var diet) || diet.ValueKind == JsonValueKind.Null);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsync("/api/profile/cut-kept", null)).StatusCode);
    }
}
