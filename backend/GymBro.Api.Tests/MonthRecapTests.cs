using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Data;
using GymBro.Api.Progress;
using GymBro.Api.Training;
using Microsoft.Extensions.DependencyInjection;

namespace GymBro.Api.Tests;

/// <summary>What a finished month says, and what it can still say with days missing (README → Month recap).</summary>
public sealed class MonthRecapTests
{
    private static readonly TrainingNumbers Numbers = TrainingNumbers.Current;
    private static readonly DateOnly December = new(2026, 12, 1);

    private static DateOnly Nov(int day) => new(2026, 11, day);
    private static DateOnly Dec(int day) => new(2026, 12, day);
    private static IEnumerable<DateOnly> Every(int step, DateOnly from, DateOnly to)
    {
        for (var day = from; day <= to; day = day.AddDays(step))
        {
            yield return day;
        }
    }

    // 80 kg on 1 November, 0.1 kg less a day.
    private static (DateOnly, decimal) Weighed(DateOnly day) => (day, 80 - (day.DayNumber - Nov(1).DayNumber) * 0.1m);

    private static MonthRecap Of(
        IEnumerable<DateOnly>? weighed = null,
        IEnumerable<(DateOnly, decimal, decimal)>? food = null,
        IEnumerable<(DateOnly, int, int, int)>? targets = null,
        IEnumerable<DateOnly>? workouts = null,
        IEnumerable<(DateOnly, decimal)>? sets = null,
        IReadOnlyDictionary<DateOnly, int>? records = null,
        DateOnly? month = null) =>
        MonthRecap.Of(
            month ?? December,
            new RecapFacts(
                (weighed ?? []).Select(Weighed).ToList(),
                (food ?? []).ToList(),
                (targets ?? []).ToList(),
                (workouts ?? []).ToList(),
                (sets ?? []).ToList(),
                records ?? new Dictionary<DateOnly, int>()),
            Numbers);

    private static RecapMonth Month(MonthRecap recap, string month) => recap.Months.Single(item => item.Month == month);

    [Fact]
    public void A_month_weighed_all_through_runs_from_the_month_befores_end_to_its_own()
    {
        var recap = Of(Every(2, Nov(1), Dec(31)));

        Assert.Equal((Dec(1), Dec(31), 31), (recap.From, recap.To, recap.Days.Count));
        Assert.Equal(["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"], recap.Months.Select(month => month.Month));
        Assert.Equal((Nov(30), Dec(31)), (Month(recap, "2026-11").Weight!.On, Month(recap, "2026-12").Weight!.On));
        Assert.Null(Month(recap, "2026-10").Weight);

        var change = recap.WeightChange!;
        Assert.Equal((Nov(30), Dec(31)), (change.From, change.To));
        Assert.Equal(Month(recap, "2026-12").Weight!.Kg - Month(recap, "2026-11").Weight!.Kg, change.Kg);
        // 0.1 kg a day over 31 days.
        Assert.InRange(change.Kg, -3.3m, -2.9m);
        Assert.InRange(change.KgPerWeek, -0.75m, -0.65m);
        Assert.Equal(Month(recap, "2026-11").Weight!.Kg, recap.TrendBefore);
        Assert.All(recap.Days, day => Assert.NotNull(day.TrendKg));
        Assert.All(recap.Days, day => Assert.True(day.Measured));
    }

    [Fact]
    public void Weigh_ins_that_stop_over_a_week_before_the_end_count_to_the_last_one()
    {
        var recap = Of(Every(3, Nov(1), Dec(19)));

        // 1 November and every third day: the last is 19 December, 12 days before the end.
        Assert.Equal(Dec(19), recap.Months[^1].Weight!.On);
        Assert.Equal((Nov(30), Dec(19)), (recap.WeightChange!.From, recap.WeightChange.To));
        Assert.NotNull(recap.Days[18].TrendKg);
        Assert.Null(recap.Days[19].TrendKg);
        Assert.False(recap.Days[19].Measured);
    }

    [Theory]
    [InlineData(24, 31)] // 7 days before the end: near enough.
    [InlineData(23, 23)]
    public void A_months_end_is_known_with_a_weigh_in_within_a_week_of_it(int last, int on)
    {
        var recap = Of([Nov(1), Nov(20), Dec(5), Dec(last)]);

        Assert.Equal(Dec(on), recap.Months[^1].Weight!.On);
        // 5 December is within a week of November's end, so November is known there too.
        Assert.Equal(Nov(30), recap.Months[^2].Weight!.On);
        // 15 days from 20 November to 5 December: dashed.
        Assert.False(recap.Days[0].Measured);
    }

    [Fact]
    public void A_month_before_that_was_last_weighed_early_is_measured_from_that_day()
    {
        var recap = Of([Nov(1), Nov(15), Dec(9), Dec(20), Dec(30)]);

        Assert.Equal(Nov(15), recap.Months[^2].Weight!.On);
        Assert.Equal((Nov(15), Dec(31)), (recap.WeightChange!.From, recap.WeightChange.To));
        // 0.1 kg a day over the 46 days between.
        Assert.InRange(recap.WeightChange.KgPerWeek, -0.75m, -0.6m);
    }

    [Fact]
    public void A_month_without_a_weigh_in_has_no_weight_and_no_change()
    {
        var recap = Of(Every(2, new DateOnly(2026, 9, 1), Nov(29)));

        Assert.Equal(0, recap.Months[^1].WeighIns);
        Assert.Null(recap.Months[^1].Weight);
        Assert.Null(recap.WeightChange);
        Assert.Null(recap.TrendBefore);
        Assert.All(recap.Days, day => Assert.Null(day.TrendKg));
    }

    [Fact]
    public void After_over_28_days_without_one_the_change_starts_at_the_first_weigh_in_back()
    {
        // 9 November to 9 December is 30 days.
        var recap = Of([Nov(1), Nov(9), .. Every(2, Dec(9), Dec(31))]);

        Assert.Equal((Dec(9), Dec(31)), (recap.WeightChange!.From, recap.WeightChange.To));
        Assert.Null(recap.TrendBefore);
        Assert.Null(recap.Days[7].TrendKg);
        Assert.NotNull(recap.Days[8].TrendKg);
        // November keeps its own last weigh-in: its end is inside the gap.
        Assert.Equal(Nov(9), recap.Months[^2].Weight!.On);
    }

    [Fact]
    public void A_month_end_inside_a_long_gap_is_not_known_even_with_a_weigh_in_just_after_it()
    {
        // 1 November to 3 December is 32 days, though the 3rd is within a week of November's end.
        var recap = Of([Nov(1), .. Every(2, Dec(3), Dec(31))]);

        Assert.Equal(Nov(1), recap.Months[^2].Weight!.On);
        Assert.Equal(Dec(3), recap.WeightChange!.From);
    }

    [Fact]
    public void A_change_needs_two_weigh_ins_in_the_month_and_two_weeks_between()
    {
        Assert.Null(Of([.. Every(2, Nov(1), Nov(29)), Dec(20)]).WeightChange);
        Assert.NotNull(Of([.. Every(2, Nov(1), Nov(29)), Dec(18), Dec(20)]).WeightChange);
        // Last weighed on the 3rd, three days after November's end.
        Assert.Null(Of([.. Every(1, Nov(1), Nov(30)), Dec(2), Dec(3)]).WeightChange);
        // The first month, begun on the 18th: 13 days to the 31st.
        Assert.Null(Of(Every(1, Dec(18), Dec(31))).WeightChange);
        Assert.Equal((Dec(17), Dec(31)), Of(Every(1, Dec(17), Dec(31))).WeightChange is { } change ? (change.From, change.To) : default);
        // Over 28 days between its only two: a fresh start inside the month.
        Assert.Null(Of([Dec(1), Dec(31)]).WeightChange);
    }

    [Fact]
    public void A_later_weigh_in_never_changes_a_recap()
    {
        var then = Of(Every(3, Nov(1), Nov(20)), month: Nov(1));

        Assert.Equal("2026-11", then.Month);
        Assert.Equal(Nov(19), then.Months[^1].Weight!.On);
    }

    [Fact]
    public void The_aim_is_what_the_targets_were_set_for_over_the_same_days()
    {
        // 550 under the burn is half a kilo a week; the last 16 days hold.
        var recap = Of(
            Every(2, Nov(1), Dec(31)),
            targets: [(Nov(1), 1950, 150, 2500), (Dec(16), 2500, 150, 2500)]);

        // 15 days at −0.5 and 16 at 0, over 31.
        Assert.Equal(-0.24m, recap.WeightChange!.AimKgPerWeek);
        Assert.Equal([new DietPhase("cut", Dec(1), Dec(15)), new DietPhase("maintain", Dec(16), Dec(31))], recap.Phases);
        // Weighed until the 15th only, so the days after it aren't in the pace nor in its aim.
        Assert.Equal(-0.5m, Of(Every(2, Nov(1), Dec(15)), targets: [(Nov(1), 1950, 150, 2500), (Dec(16), 2500, 150, 2500)]).WeightChange!.AimKgPerWeek);
        Assert.Null(Of(Every(2, Nov(1), Dec(31))).WeightChange!.AimKgPerWeek);
        // A cut that ended before the month isn't one of its phases.
        Assert.Equal(
            [new DietPhase("maintain", Dec(1), Dec(31))],
            Of(targets: [(Nov(1), 1950, 150, 2500), (Nov(20), 2500, 150, 2500)]).Phases);
    }

    [Fact]
    public void Food_averages_the_logged_days_and_needs_ten()
    {
        var ten = Every(1, Dec(1), Dec(10)).Select(day => (day, day.Day <= 5 ? 1800m : 2101m, 150.4m)).ToList();
        (DateOnly, int, int, int)[] targets = [(Nov(1), 2000, 160, 2500), (Dec(6), 2200, 170, 2500), (Dec(20), 3000, 200, 2500)];
        var recap = Of(food: ten, targets: targets);

        var month = recap.Months[^1];
        Assert.Equal((10, 1951, 150), (month.FoodDays, month.Kcal, month.Protein));
        // The targets of the logged days, so a change after them isn't in it.
        Assert.Equal((2100, 165), (month.TargetKcal, month.TargetProtein));
        Assert.Equal((2101, 150, 2200), (recap.Days[9].Kcal, recap.Days[9].Protein, recap.Days[9].TargetKcal));
        Assert.Equal((null, null, 3000), (recap.Days[30].Kcal, recap.Days[30].Protein, recap.Days[30].TargetKcal));

        var nine = Of(food: ten.Take(9), targets: targets).Months[^1];
        Assert.Equal((9, null, null), (nine.FoodDays, nine.Kcal, nine.Protein));
    }

    [Fact]
    public void Workouts_sets_and_records_are_counted_in_their_own_month()
    {
        var recap = Of(
            workouts: [Nov(28), Dec(1), Dec(1), Dec(8)],
            sets: [(Nov(28), 1), (Dec(1), 1), (Dec(1), 0.5m), (Dec(8), 1)],
            records: new Dictionary<DateOnly, int> { [Nov(28)] = 4, [Dec(1)] = 2, [Dec(8)] = 1 });

        Assert.Equal((3, 2.5m, 3), (recap.Months[^1].Workouts, recap.Months[^1].Sets, recap.Months[^1].Records));
        Assert.Equal((1, 1m, 4), (recap.Months[^2].Workouts, recap.Months[^2].Sets, recap.Months[^2].Records));
        Assert.Equal(2, recap.Days[0].Workouts);
    }

    [Fact]
    public void A_break_over_the_months_end_leads_both_months()
    {
        // Off from 13 November to 9 December.
        var recap = Of(workouts: [Nov(2), Nov(5), Nov(12), Dec(10), Dec(12), Dec(12), Dec(20)]);

        Assert.Equal(new RecapBreak(Nov(13), Dec(9), 27, 0, 4), recap.Months[^1].Break);
        // November is read as it ended, with the break still running.
        Assert.Equal(new RecapBreak(Nov(13), Nov(30), 18, 3, 0), recap.Months[^2].Break);
    }

    [Fact]
    public void Of_two_breaks_the_one_with_more_of_the_month_in_it_leads()
    {
        // 36 days from 2 November with 7 of them in December, then 22 from the 10th.
        Assert.Equal(new RecapBreak(Dec(10), Dec(31), 22, 2, 0), Of(workouts: [Nov(1), Dec(8), Dec(9)]).Months[^1].Break);
        // 16 days, then 14.
        Assert.Equal(new RecapBreak(Dec(1), Dec(16), 16, 0, 1), Of(workouts: [Nov(30), Dec(17)]).Months[^1].Break);
    }

    [Theory]
    [InlineData(15, false)] // 1 to 15 December: 13 days off between.
    [InlineData(16, true)]
    public void A_break_is_fourteen_days_off(int back, bool isBreak)
    {
        var recap = Of(workouts: [Dec(1), Dec(back), Dec(24), Dec(31)]);

        Assert.Equal(isBreak, recap.Months[^1].Break is not null);
    }

    [Theory]
    [InlineData(7, false)] // Back on the 7th: 6 days of it are December's.
    [InlineData(8, true)]
    public void A_break_leads_a_month_with_a_week_of_it_in_there(int back, bool leads)
    {
        var recap = Of(workouts: [Nov(10), .. Every(7, Dec(back), Dec(31))]);

        Assert.Equal(leads, recap.Months[^1].Break is not null);
        Assert.NotNull(recap.Months[^2].Break);
    }

    [Fact]
    public void A_whole_month_off_is_a_break_and_the_days_before_the_first_workout_are_none()
    {
        Assert.Equal(new RecapBreak(Nov(13), Dec(31), 49, 0, 0), Of(workouts: [Nov(12)]).Months[^1].Break);
        Assert.Null(Of(workouts: [Dec(28)]).Months[^1].Break);
        Assert.Null(Of().Months[^1].Break);
    }
}

/// <summary><c>GET /api/recap</c>: the caller's own months, and only the finished ones.</summary>
[Collection(ApiCollection.Name)]
public sealed class MonthRecapEndpointTests(ApiFactory factory)
{
    [Fact]
    public async Task Only_a_signed_in_caller_and_a_finished_month_get_one()
    {
        Assert.Equal(HttpStatusCode.Unauthorized, (await factory.CreateClient().GetAsync("/api/recap")).StatusCode);

        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 31, 12, 0, 0, TimeSpan.Zero);
        var client = await SignIn(TestData.NewUser("recap-months"));
        Assert.Equal("Use a month as YYYY-MM.", await Refused(client, "2026-13"));
        Assert.Equal("Use a month as YYYY-MM.", await Refused(client, "2026-11-01"));
        Assert.Equal("Use a month as YYYY-MM.", await Refused(client, "0001-01"));
        Assert.Equal("That month isn't over yet.", await Refused(client, "2026-12"));
        Assert.Equal("2026-11", (await Get(client)).GetProperty("month").GetString());

        factory.Clock.UtcNow = new DateTimeOffset(2027, 1, 1, 12, 0, 0, TimeSpan.Zero);
        var empty = await Get(client);
        Assert.Equal("2026-12", empty.GetProperty("month").GetString());
        Assert.Equal(0, empty.GetProperty("available").GetArrayLength());
        Assert.Equal(JsonValueKind.Null, empty.GetProperty("weightChange").ValueKind);
        Assert.Equal(31, empty.GetProperty("days").GetArrayLength());
    }

    [Fact]
    public async Task A_month_is_over_when_it_is_over_where_the_caller_is()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 31, 12, 0, 0, TimeSpan.Zero);
        var client = await SignIn(TestData.NewUser("recap-zone"));
        await TestData.PutWeighIn(client, "2026-12-31", """{"kg":80,"timeZone":"UTC"}""");
        await TestData.PutProfile(client, TestData.Profile());
        (await client.PutAsJsonAsync("/api/profile/settings", new { timeZone = "Pacific/Auckland", timeZoneFollowsDevice = false })).EnsureSuccessStatusCode();

        // Already 1 January in Auckland.
        Assert.Equal("2026-12", (await Get(client)).GetProperty("month").GetString());
    }

    [Fact]
    public async Task A_recap_reads_the_callers_own_log_up_to_the_months_end()
    {
        var user = TestData.NewUser("recap");
        var other = TestData.NewUser("recap-other");
        factory.Clock.UtcNow = new DateTimeOffset(2027, 1, 5, 12, 0, 0, TimeSpan.Zero);
        var client = await SignIn(user);
        var others = await SignIn(other);
        await Save(
            [
                .. Enumerable.Range(0, 64).Select(day => Weight(user, new DateOnly(2026, 11, 1).AddDays(day), 80 - day * 0.05m)),
                .. Enumerable.Range(1, 12).Select(day => Food(user, new DateOnly(2026, 12, day), 2000)),
                Food(user, new DateOnly(2026, 12, 12), 600),
                Food(user, new DateOnly(2026, 12, 13), 9000, deleted: DateTimeOffset.UnixEpoch),
                Food(user, new DateOnly(2026, 8, 3), 2000),
                Food(user, new DateOnly(2027, 1, 2), 2000),
                Target(user, new DateOnly(2026, 11, 1)),
                Weight(other, new DateOnly(2026, 10, 1), 60),
                Food(other, new DateOnly(2026, 12, 20), 3000),
            ]);
        await Train(client, new DateOnly(2026, 9, 2), 60);
        await Train(client, new DateOnly(2026, 9, 9), 70);
        await Train(client, new DateOnly(2026, 12, 3), 60);
        await Train(client, new DateOnly(2026, 12, 10), 65);
        await Train(client, new DateOnly(2027, 1, 3), 70);
        await Train(client, new DateOnly(2026, 12, 17), 100, status: "skipped");

        var recap = await Get(client);

        Assert.Equal(["2026-12", "2026-11", "2026-09", "2026-08"], recap.GetProperty("available").EnumerateArray().Select(month => month.GetString()));
        var month = recap.GetProperty("months")[5];
        Assert.Equal(12, month.GetProperty("foodDays").GetInt32());
        Assert.Equal(2050, month.GetProperty("kcal").GetInt32());
        Assert.Equal(2000, month.GetProperty("targetKcal").GetInt32());
        Assert.Equal(31, month.GetProperty("weighIns").GetInt32());
        Assert.Equal("2026-12-31", month.GetProperty("weight").GetProperty("on").GetString());
        Assert.Equal(2, month.GetProperty("workouts").GetInt32());
        // Two working sets each time, not the warm-up or the one never ticked off.
        Assert.Equal(4m, month.GetProperty("sets").GetDecimal());
        // 65 kg beats the 60 a week before it, but not September's 70.
        Assert.Equal(0, month.GetProperty("records").GetInt32());
        Assert.True(recap.GetProperty("months")[2].GetProperty("records").GetInt32() > 0);
        // Off from the 11th to the month's end, whatever came in January.
        Assert.Equal(21, month.GetProperty("break").GetProperty("days").GetInt32());
        Assert.Equal(2, month.GetProperty("break").GetProperty("before").GetInt32());
        var change = recap.GetProperty("weightChange");
        Assert.Equal("2026-11-30", change.GetProperty("from").GetString());
        Assert.InRange(change.GetProperty("kg").GetDecimal(), -1.7m, -1.4m);
        Assert.Equal(-0.5m, change.GetProperty("aimKgPerWeek").GetDecimal());
        Assert.Equal("cut", Assert.Single(recap.GetProperty("phases").EnumerateArray()).GetProperty("kind").GetString());
        Assert.Equal(2600, recap.GetProperty("days")[11].GetProperty("kcal").GetInt32());
        Assert.Equal(1, recap.GetProperty("days")[2].GetProperty("workouts").GetInt32());

        // November on its own: the same months to page through, and nothing of December's.
        var before = await Get(client, "2026-11");
        Assert.Equal(4, before.GetProperty("available").GetArrayLength());
        Assert.Equal(0, before.GetProperty("months")[5].GetProperty("workouts").GetInt32());
        // Its first weigh-in is the first ever, so the change starts there.
        Assert.Equal("2026-11-01", before.GetProperty("weightChange").GetProperty("from").GetString());

        var theirs = await Get(others);
        Assert.Equal(["2026-12", "2026-10"], theirs.GetProperty("available").EnumerateArray().Select(item => item.GetString()));
        Assert.Equal(1, theirs.GetProperty("months")[5].GetProperty("foodDays").GetInt32());
        Assert.Equal(0, theirs.GetProperty("months")[5].GetProperty("workouts").GetInt32());
        Assert.Equal(0, theirs.GetProperty("phases").GetArrayLength());
    }

    [Fact]
    public async Task A_month_reads_the_same_after_weigh_ins_that_came_later()
    {
        var user = TestData.NewUser("recap-later");
        factory.Clock.UtcNow = new DateTimeOffset(2027, 1, 5, 12, 0, 0, TimeSpan.Zero);
        var client = await SignIn(user);
        await Save(Enumerable.Range(1, 20).Select(day => Weight(user, new DateOnly(2026, 11, day), 80)));
        var then = (await Get(client, "2026-11")).GetProperty("months")[5].GetRawText();

        // Within a week of November's end, so December's recap knows where November ended.
        await Save([Weight(user, new DateOnly(2026, 12, 3), 78)]);

        Assert.Equal(then, (await Get(client, "2026-11")).GetProperty("months")[5].GetRawText());
        Assert.Contains("\"on\":\"2026-11-20\"", then);
        Assert.Equal("2026-11-30", (await Get(client, "2026-12")).GetProperty("months")[4].GetProperty("weight").GetProperty("on").GetString());
    }

    private static WeighIn Weight(string user, DateOnly date, decimal kg) => new() { Id = Guid.NewGuid(), UserId = user, LocalDate = date, Kg = kg };

    private static LogEntry Food(string user, DateOnly date, decimal kcal, DateTimeOffset? deleted = null) => new()
    {
        Id = Guid.NewGuid(),
        UserId = user,
        LocalDate = date,
        LoggedAt = date.ToDateTime(new TimeOnly(12, 0)),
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

    // 550 under the burn: half a kilo a week.
    private static TargetHistory Target(string user, DateOnly date) => new()
    {
        UserId = user,
        EffectiveDate = date,
        Bmr = 1700,
        Tdee = 2550,
        Kcal = 2000,
        ProteinGrams = 150,
        FormulaTdee = 2550,
        BurnSdKcal = 350,
        Reasons = ["setup"],
        CreatedAt = new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero),
    };

    private static async Task Train(HttpClient client, DateOnly date, decimal kg, string status = "done")
    {
        object Set(string type, decimal load, bool ticked = true) =>
            new { exerciseId = "barbell-squat", block = 0, type, kg = load, reps = 5, rir = 2, doneAt = ticked ? DateTimeOffset.UtcNow : (DateTimeOffset?)null };
        var saved = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new { date, timeZone = "UTC", status, sets = new[] { Set("warmup", 40), Set("working", kg), Set("working", kg), Set("working", kg, ticked: false) } });
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
    }

    private static async Task<JsonElement> Get(HttpClient client, string? month = null) =>
        await client.GetFromJsonAsync<JsonElement>(month is null ? "/api/recap" : $"/api/recap?month={month}");

    private static async Task<string?> Refused(HttpClient client, string month)
    {
        var response = await client.GetAsync($"/api/recap?month={month}");
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString();
    }

    // A first call makes the user's row, which the rest hangs on.
    private async Task<HttpClient> SignIn(string user)
    {
        var client = factory.AsUser(user);
        (await client.GetAsync("/api/me")).EnsureSuccessStatusCode();
        return client;
    }

    private async Task Save(IEnumerable<object> rows)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        db.AddRange(rows);
        await db.SaveChangesAsync();
    }
}
