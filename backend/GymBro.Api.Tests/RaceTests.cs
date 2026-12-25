using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>Race day (docs/training.md → Plans side by side → Race day): the race's days and how the counting reads them.</summary>
public sealed class RaceRulesTests
{
    private static readonly TrainingNumbers Numbers = TrainingNumbers.Current;
    private static readonly RaceSettings Settings = Numbers.Race;

    // Tuesday 15 December 2026; the race is on Sunday 10 January 2027.
    private static readonly DateOnly Today = new(2026, 12, 15);
    private static readonly DateOnly Sunday = new(2027, 1, 10);
    private static readonly Dictionary<Guid, int> Plans = new() { [Guid.NewGuid()] = 3 };

    private static LifeEntry Race(DateOnly day, string type = RaceTypes.TenK, string? answer = null) =>
        new(Guid.NewGuid(), LifeKinds.Race, day, day, type, [], null, [], new Dictionary<Guid, int>(), answer, null);

    private static LifeRequest Asked(DateOnly from, DateOnly to, string? type = RaceTypes.TenK, string? name = null) =>
        new() { Kind = LifeKinds.Race, From = from, To = to, Mode = type, Name = name };

    private static (LifeEntry? Entry, string? Error) Check(LifeRequest request) => LifeEvents.Check(request, Today, Plans, Numbers.Life);

    [Fact]
    public void A_race_is_one_day_with_its_type_and_maybe_a_name()
    {
        Assert.Equal(LifeEvents.OneDay, Check(Asked(Sunday, Sunday.AddDays(1))).Error);
        Assert.Equal(LifeEvents.BadMode, Check(Asked(Sunday, Sunday, "ultra")).Error);
        Assert.Equal(LifeEvents.BadMode, Check(Asked(Sunday, Sunday, null)).Error);
        Assert.Equal(LifeEvents.NameTooLong(Settings), Check(Asked(Sunday, Sunday, name: new string('a', 61))).Error);

        var (race, error) = Check(Asked(Sunday, Sunday, RaceTypes.Marathon, "  Berlin  "));
        Assert.Null(error);
        Assert.Equal(("race", "marathon", "Berlin"), (race!.Kind, race.Mode, race.Name));
        Assert.False(race.Waits);
        Assert.Null(Check(Asked(Sunday, Sunday)).Entry!.Name);
    }

    [Fact]
    public void A_races_days_follow_its_type()
    {
        var tenK = Races.Windows([Race(Sunday)], Settings).Single();
        Assert.Equal(new DateOnly(2026, 12, 31), tenK.TaperFrom);
        Assert.Equal(new DateOnly(2027, 1, 4), tenK.WeekFrom);
        Assert.Equal(new DateOnly(2027, 1, 6), tenK.LegsFrom);
        Assert.Equal(new DateOnly(2027, 1, 9), tenK.Before);
        Assert.Equal(new DateOnly(2027, 1, 11), tenK.After);
        Assert.Equal(new DateOnly(2027, 1, 13), tenK.EasyTo);

        var marathon = Races.Windows([Race(Sunday, RaceTypes.Marathon)], Settings).Single();
        Assert.Equal((Sunday.AddDays(-21), Sunday.AddDays(-7), Sunday.AddDays(10)), (marathon.TaperFrom, marathon.LegsFrom, marathon.EasyTo));

        // A type not known has Other's days; didn't race has no day after and no easy days.
        var odd = Races.Windows([Race(Sunday, "ultra")], Settings).Single();
        Assert.Equal((Sunday.AddDays(-7), Sunday.AddDays(3)), (odd.TaperFrom, odd.EasyTo));
        var skipped = Races.Windows([Race(Sunday, answer: RaceResults.Skipped)], Settings).Single();
        Assert.Null(skipped.After);
        Assert.Equal(Sunday, skipped.EasyTo);
    }

    [Fact]
    public void A_race_in_another_races_days_just_races()
    {
        var marathon = Race(Sunday, RaceTypes.Marathon);
        var fiveK = Race(Sunday.AddDays(-14), RaceTypes.FiveK);
        var later = Race(Sunday.AddDays(14), RaceTypes.FiveK);
        var windows = Races.Windows([marathon, fiveK, later], Settings);
        var nested = windows.Single(window => window.Id == fiveK.Id);
        Assert.True(nested.Nested);
        Assert.Null(nested.TaperFrom);
        Assert.Equal(nested.Before, nested.NoLegsFrom);
        Assert.False(windows.Single(window => window.Id == marathon.Id).Nested);
        // After the marathon's easy days, a 5K tapers again.
        Assert.False(windows.Single(window => window.Id == later.Id).Nested);
    }

    [Fact]
    public void Of_two_races_close_together_only_one_just_races()
    {
        // A 5K two days after a 10K is in the 10K's easy days and the 10K in the 5K's taper: the 5K just races.
        var tenK = Race(Sunday, RaceTypes.TenK);
        var fiveK = Race(Sunday.AddDays(2), RaceTypes.FiveK);
        var windows = Races.Windows([fiveK, tenK], Settings);
        Assert.False(windows.Single(window => window.Id == tenK.Id).Nested);
        Assert.True(windows.Single(window => window.Id == fiveK.Id).Nested);
        // Didn't race the 10K: no easy days, so the 5K tapers and the 10K, in its taper, just races.
        var off = Races.Windows([fiveK, Race(Sunday, RaceTypes.TenK, answer: RaceResults.Skipped) with { Id = tenK.Id }], Settings);
        Assert.True(off.Single(window => window.Id == tenK.Id).Nested);
        Assert.False(off.Single(window => window.Id == fiveK.Id).Nested);
    }

    [Theory]
    // Race day: every plan.
    [InlineData("2027-01-10", PlanKinds.Gym, true)]
    [InlineData("2027-01-10", PlanKinds.Cardio, true)]
    [InlineData("2027-01-10", PlanKinds.Mobility, true)]
    // The day after: all but Mobility.
    [InlineData("2027-01-11", PlanKinds.Cardio, true)]
    [InlineData("2027-01-11", PlanKinds.Mobility, false)]
    [InlineData("2027-01-11", null, true)]
    // The day before: lifting waits, the run is short and easy.
    [InlineData("2027-01-09", PlanKinds.Gym, true)]
    [InlineData("2027-01-09", PlanKinds.Cardio, false)]
    // No heavy legs from the 6th to the easy days' end: lifting is up to you, so nothing's missed.
    [InlineData("2027-01-06", PlanKinds.Hybrid, true)]
    [InlineData("2027-01-05", PlanKinds.Gym, false)]
    [InlineData("2027-01-13", PlanKinds.Gym, true)]
    [InlineData("2027-01-14", PlanKinds.Gym, false)]
    [InlineData("2027-01-13", PlanKinds.Cardio, false)]
    public void Each_plan_waits_on_the_days_its_kind_rests(string day, string? kind, bool waits) =>
        Assert.Equal(waits, new LifeCalendar([Race(Sunday)]).Waits(DateOnly.Parse(day), kind));

    [Fact]
    public void Reviews_leave_the_taper_and_race_week_out_and_a_race_is_a_told_break()
    {
        var life = new LifeCalendar([Race(Sunday)]);
        Assert.True(life.Quiet(new DateOnly(2026, 12, 31), runs: true));
        Assert.False(life.Quiet(new DateOnly(2026, 12, 30), runs: true));
        Assert.False(life.Quiet(new DateOnly(2026, 12, 31), runs: false));
        Assert.True(life.Quiet(new DateOnly(2027, 1, 4), runs: false));
        Assert.True(life.Quiet(new DateOnly(2027, 1, 13), runs: false));
        Assert.False(life.Quiet(new DateOnly(2027, 1, 14), runs: true));
        // From the first day with no heavy legs (the 6th) to the easy days' end (the 13th).
        Assert.Equal(8, life.Told(new DateOnly(2027, 1, 1), new DateOnly(2027, 1, 20)));

        // Weeks on plan, the week after: a Gym plan on Mondays, Wednesdays and Fridays plans only the Friday (the 11th is
        // the day after, the 13th an easy day); a run plan on the same days plans the Wednesday and the Friday.
        var gym = new PlanDays([0, 2, 4], new DateOnly(2026, 11, 2), null, PlanKinds.Gym);
        Assert.Equal(1, TrainingWeeks.Planned(new DateOnly(2027, 1, 11), gym, Numbers, life));
        var runs = new PlanDays([0, 2, 4], new DateOnly(2026, 11, 2), null, PlanKinds.Cardio);
        Assert.Equal(2, TrainingWeeks.Planned(new DateOnly(2027, 1, 11), runs, Numbers, life));
    }

    [Fact]
    public void How_a_race_went_is_told_on_its_day_or_after()
    {
        var race = Race(Sunday);
        var away = new LifeEntry(Guid.NewGuid(), LifeKinds.Away, Sunday, Sunday, LifeModes.None, [], null, [], new Dictionary<Guid, int>(), null, null);
        RaceResultRequest Result(string? result, int? seconds = null) => new() { Result = result, Seconds = seconds };

        Assert.Equal(LifeEvents.NotRace, LifeEvents.RaceResult(away, Result("raced"), Sunday, Settings).Error);
        Assert.Equal(LifeEvents.NotRaceDay, LifeEvents.RaceResult(race, Result("raced"), Sunday.AddDays(-1), Settings).Error);
        Assert.Equal(LifeEvents.BadResult, LifeEvents.RaceResult(race, Result("won"), Sunday, Settings).Error);
        Assert.Equal(LifeEvents.BadSeconds(Settings), LifeEvents.RaceResult(race, Result("raced", 30), Sunday, Settings).Error);
        Assert.Equal(LifeEvents.BadSeconds(Settings), LifeEvents.RaceResult(race, Result("raced", 36001), Sunday, Settings).Error);

        Assert.Equal(("raced", 2950, (string?)null), LifeEvents.RaceResult(race, Result("raced", 2950), Sunday, Settings));
        Assert.Equal(("raced", (int?)null, (string?)null), LifeEvents.RaceResult(race, Result("raced"), Sunday.AddDays(3), Settings));
        // Didn't race keeps no time; nothing takes it back, any day.
        Assert.Equal(("skipped", (int?)null, (string?)null), LifeEvents.RaceResult(race, Result("skipped", 2950), Sunday, Settings));
        Assert.Equal(((string?)null, (int?)null, (string?)null), LifeEvents.RaceResult(race, Result(null), Sunday.AddDays(-5), Settings));
    }

    [Theory]
    // Three days a week, six-week blocks with the sixth lighter: race week in weeks 4 or 5 brings it forward.
    [InlineData(4, true)]
    [InlineData(5, true)]
    [InlineData(3, false)]
    [InlineData(6, false)]
    [InlineData(1, false)]
    public void Race_week_is_the_lighter_week_when_one_is_due_within_two_weeks(int week, bool early)
    {
        var races = Races.Windows([Race(Sunday)], Settings);
        Assert.Equal(early, Races.LighterEarly(new DateOnly(2027, 1, 5), (week - 1) * 3, true, new BlockCount(3, 6, [], 0, []), races, Settings));
    }

    [Fact]
    public void Race_week_makes_no_lighter_week_outside_its_week_or_when_one_covers_it()
    {
        var races = Races.Windows([Race(Sunday)], Settings);
        // The Sunday before race week, a plan with no lighter week, or Go lighter already there.
        Assert.False(Races.LighterEarly(new DateOnly(2027, 1, 3), 9, true, new BlockCount(3, 6, [], 0, []), races, Settings));
        Assert.False(Races.LighterEarly(new DateOnly(2027, 1, 5), 9, false, new BlockCount(3, 6, [], 0, []), races, Settings));
        Assert.False(Races.LighterEarly(new DateOnly(2027, 1, 5), 10, true, new BlockCount(3, 6, [9], 0, []), races, Settings));
        // A race nested in another's days has no race week of its own.
        var nested = Races.Windows([Race(Sunday, RaceTypes.Marathon), Race(Sunday.AddDays(-14), RaceTypes.FiveK)], Settings);
        Assert.False(Races.LighterEarly(new DateOnly(2026, 12, 22), 9, true, new BlockCount(3, 6, [], 0, []), [.. nested.Where(window => window.Nested)], Settings));
        // In the second block, after an early lighter week in the first (from place 9): place 24 is its week 5.
        Assert.True(Races.LighterEarly(new DateOnly(2027, 1, 5), 24, true, new BlockCount(3, 6, [9], 0, []), races, Settings));
    }

    [Fact]
    public void Legs_workouts_left_out_around_a_race_arent_missed()
    {
        var races = Races.Windows([Race(Sunday)], Settings);
        var workout = Guid.NewGuid();
        ReviewSession At(int position, DateOnly date) => new(Guid.NewGuid(), date, WorkoutStatuses.Done, position, 1, position / 3 + 1, 1, workout);
        // Places 10 and 11 were left out between the 4th and the 13th; places 3 and 4 between two December days weren't.
        List<ReviewSession> block =
        [
            At(0, new DateOnly(2026, 11, 30)), At(1, new DateOnly(2026, 12, 2)), At(2, new DateOnly(2026, 12, 4)),
            At(5, new DateOnly(2026, 12, 11)), At(6, new DateOnly(2026, 12, 14)), At(7, new DateOnly(2026, 12, 16)),
            At(8, new DateOnly(2026, 12, 18)), At(9, new DateOnly(2027, 1, 4)), At(12, new DateOnly(2027, 1, 13)),
        ];
        Assert.Equal(2, Races.LeftOut(block, races));
        Assert.Equal(0, Races.LeftOut(block, []));
        var shape = new BlockShape(3, 6, true, false);
        Assert.Equal(16, BlockReview.Facts(1, block, shape, [], false, new DateOnly(2027, 1, 14), Numbers, races)!.Planned);
        Assert.Equal(18, BlockReview.Facts(1, block, shape, [], false, new DateOnly(2027, 1, 14), Numbers)!.Planned);
    }
}

/// <summary>Races through the API: saved as a life event, how it went, its session, and race week's lighter week.</summary>
[Collection(ApiCollection.Name)]
public sealed class RaceApiTests(ApiFactory factory)
{
    private static JsonElement[] Events(JsonElement list) => [.. list.GetProperty("events").EnumerateArray()];

    [Fact]
    public async Task A_race_is_saved_raced_and_its_week_is_the_lighter_one()
    {
        var start = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        factory.Clock.UtcNow = start;
        using var client = factory.AsUser(TestData.NewUser("race"));
        await TestData.PutWeighIn(client, "2026-12-14", """{"kg":83.6,"timeZone":"UTC"}""");
        await TestData.PutProfile(client, TestData.Profile());
        var plan = await (await client.PutAsJsonAsync("/api/plan", new
        {
            goal = "muscle", weekdays = new[] { 0, 2, 4 }, minutes = 60, experience = "some", equipment = new[] { "gym" },
            goEasy = Array.Empty<string>(), easeIn = false, timeZone = "UTC",
        })).Content.ReadFromJsonAsync<JsonElement>();
        var ids = plan.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid()).ToArray();

        // A 10K on Sunday 10 January: one day, one race a day.
        var made = await client.PostAsJsonAsync("/api/life", new { kind = "race", from = "2027-01-10", to = "2027-01-10", mode = "10k", name = "  City 10K  " });
        Assert.Equal(HttpStatusCode.OK, made.StatusCode);
        var race = Events(await made.Content.ReadFromJsonAsync<JsonElement>()).Single();
        Assert.Equal(("race", "10k", "City 10K"), (race.GetProperty("kind").GetString(), race.GetProperty("mode").GetString(), race.GetProperty("name").GetString()));
        var raceId = race.GetProperty("id").GetGuid();
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync("/api/life", new { kind = "race", from = "2027-01-10", to = "2027-01-11", mode = "10k" })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsJsonAsync("/api/life", new { kind = "race", from = "2027-01-10", to = "2027-01-10", mode = "5k" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/life/{raceId}/race", new { result = "raced" })).StatusCode);

        // Three weeks of the plan, then race week's first workout in week 4: the lighter week starts there.
        var days = new[] { 14, 16, 18, 21, 23, 25, 28, 30 }.Select(day => new DateOnly(2026, 12, day)).Append(new DateOnly(2027, 1, 1)).ToList();
        factory.Clock.UtcNow = new DateTimeOffset(2027, 1, 4, 9, 0, 0, TimeSpan.Zero);
        for (var position = 0; position < days.Count; position++)
        {
            Assert.True((await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new { date = days[position], timeZone = "UTC", status = "done", planWorkoutId = ids[position % ids.Length], sequencePosition = position })).IsSuccessStatusCode);
        }

        async Task<JsonElement> Plan() => (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plan");
        Assert.Empty(TestData.LighterPlaces(await Plan()));
        Assert.True((await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new { date = "2027-01-04", timeZone = "UTC", status = "done", planWorkoutId = ids[9 % ids.Length], sequencePosition = 9 })).IsSuccessStatusCode);
        var raceWeek = await Plan();
        Assert.Equal([9], TestData.LighterPlaces(raceWeek));

        // Race day: raced in 49:10, its session saved with the race's id. Didn't race takes the session away.
        factory.Clock.UtcNow = new DateTimeOffset(2027, 1, 10, 12, 0, 0, TimeSpan.Zero);
        var raced = Events(await (await client.PostAsJsonAsync($"/api/life/{raceId}/race", new { result = "raced", seconds = 2950 })).Content.ReadFromJsonAsync<JsonElement>()).Single();
        Assert.Equal(("raced", 2950), (raced.GetProperty("answer").GetString(), raced.GetProperty("seconds").GetInt32()));
        Assert.True((await client.PutAsJsonAsync($"/api/workouts/{raceId}", new { date = "2027-01-10", timeZone = "UTC", status = "done", kind = "cardio", name = "City 10K" })).IsSuccessStatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync($"/api/workouts/{raceId}")).StatusCode);

        // A new name keeps how it went; a bad time says why.
        var renamed = Events(await (await client.PutAsJsonAsync($"/api/life/{raceId}", new { kind = "race", from = "2027-01-10", to = "2027-01-10", mode = "10k", name = "Park 10K" })).Content.ReadFromJsonAsync<JsonElement>()).Single();
        Assert.Equal(("raced", 2950), (renamed.GetProperty("answer").GetString(), renamed.GetProperty("seconds").GetInt32()));
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/life/{raceId}/race", new { result = "raced", seconds = 20 })).StatusCode);

        var skipped = Events(await (await client.PostAsJsonAsync($"/api/life/{raceId}/race", new { result = "skipped" })).Content.ReadFromJsonAsync<JsonElement>()).Single();
        Assert.Equal("skipped", skipped.GetProperty("answer").GetString());
        Assert.Equal(JsonValueKind.Null, skipped.GetProperty("seconds").ValueKind);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync($"/api/workouts/{raceId}")).StatusCode);

        // Someone else can't tell how it went.
        using var other = factory.AsUser(TestData.NewUser("race-other"));
        Assert.Equal(HttpStatusCode.NotFound, (await other.PostAsJsonAsync($"/api/life/{raceId}/race", new { result = "raced" })).StatusCode);

        // Deleting the race takes its session with it.
        await client.PostAsJsonAsync($"/api/life/{raceId}/race", new { result = "raced" });
        Assert.True((await client.PutAsJsonAsync($"/api/workouts/{raceId}", new { date = "2027-01-10", timeZone = "UTC", status = "done", kind = "cardio", name = "Park 10K" })).IsSuccessStatusCode);
        Assert.Empty(Events(await (await client.DeleteAsync($"/api/life/{raceId}")).Content.ReadFromJsonAsync<JsonElement>()));
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync($"/api/workouts/{raceId}")).StatusCode);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Race_week_starts_the_lighter_week_with_a_workout_the_plan_dropped_before_it_was_sent(bool dropped)
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser($"race-dropped-{dropped}"));
        async Task<Guid[]> Save(int days) => [.. (await (await client.PutAsJsonAsync("/api/plan", new
        {
            goal = "muscle", split = "custom", weekdays = Enumerable.Range(0, days).ToArray(), minutes = 60, experience = "some",
            equipment = new[] { "gym" }, goEasy = Array.Empty<string>(), easeIn = false, timeZone = "UTC",
        })).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid())];
        async Task<JsonElement> Done(DateOnly date, Guid id, int position) =>
            await (await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new { date, timeZone = "UTC", status = "done", planWorkoutId = id, sequencePosition = position })).Content.ReadFromJsonAsync<JsonElement>();

        var ids = await Save(3);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/life", new { kind = "race", from = "2027-01-10", to = "2027-01-10", mode = "10k" })).StatusCode);
        factory.Clock.UtcNow = new DateTimeOffset(2027, 1, 5, 9, 0, 0, TimeSpan.Zero);
        // Three weeks and two workouts, the last a day before race week.
        for (var position = 0; position < 11; position++)
        {
            await Done(new DateOnly(2026, 12, 14).AddDays(position * 2 - (position > 9 ? 1 : 0)), ids[position % 3], position);
        }

        if (dropped)
        {
            Assert.Equal(ids[..2], await Save(2));
        }

        // Race week's first, done offline before the change.
        var sent = await Done(new DateOnly(2027, 1, 4), ids[2], 11);

        var plan = (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plan");
        Assert.Equal([11], TestData.LighterPlaces(plan));
        Assert.Equal((1, 4), (sent.GetProperty("plan").GetProperty("block").GetInt32(), sent.GetProperty("plan").GetProperty("week").GetInt32()));
    }
}
