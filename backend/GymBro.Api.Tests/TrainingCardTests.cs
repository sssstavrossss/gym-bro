using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>The Training numbers card's sums (docs/training.md → Training numbers card).</summary>
public sealed class TrainingCardTests
{
    private static readonly TrainingNumbers Numbers = TrainingNumbers.Current;

    private static readonly ExerciseLibrary Library = ExerciseCatalog.Current;

    private static string MeasureOf(string id) => Library.Find(id)?.Measure ?? ExerciseMeasure.WeightReps;

    private static CardSet Lift(string exercise, DateOnly date, decimal? kg, int reps, int? rir = 0, string type = "working") =>
        new(exercise, new RecordSet(Guid.NewGuid(), date, type, true, kg, reps, rir, null, null));

    private static CardSet Run(DateOnly date, decimal metres, int seconds, string exercise = "run") =>
        new(exercise, new RecordSet(Guid.NewGuid(), date, "working", true, null, null, null, seconds, metres));

    private static readonly DateOnly Day = new(2026, 11, 2);

    [Fact]
    public void The_card_settings_name_exercises_the_library_has_and_can_draw()
    {
        Assert.Equal(3, Numbers.Card.BigThree.Count);
        Assert.All(Numbers.Card.BigThree, id => Assert.Equal(ExerciseMeasure.WeightReps, Library.Find(id)?.Measure));
        Assert.NotEmpty(Numbers.BodyWeightShares);
        Assert.All(Numbers.BodyWeightShares, pair =>
        {
            Assert.Equal(ExerciseMeasure.Reps, Library.Find(pair.Key)?.Measure);
            Assert.InRange(pair.Value, 0.1m, 1m);
        });
        Assert.All(Numbers.Card.Vo2.Exercises, id => Assert.Equal(ExerciseMeasure.DistanceTime, Library.Find(id)?.Measure));
        Assert.Equal(["female", "male"], Numbers.Card.Dots.Keys.Order());
    }

    [Theory]
    [InlineData(5000, 1500, 38.3)]
    [InlineData(5000, 1420, 40.9)]
    [InlineData(10000, 2700, 45.3)]
    public void Vdot_follows_daniels(int metres, int seconds, double expect)
    {
        Assert.Equal(expect, Math.Round(TrainingCard.Vdot(metres, seconds), 1));
    }

    [Theory]
    [InlineData(5000, 1500)]
    [InlineData(5000, 1420)]
    [InlineData(10000, 2700)]
    public void Run_seconds_turns_a_vdot_back_into_a_time(int metres, int seconds)
    {
        Assert.InRange(TrainingCard.RunSeconds(TrainingCard.Vdot(metres, seconds), metres), seconds - 1, seconds + 1);
    }

    [Fact]
    public void Dots_scores_a_total_for_the_body_weight_and_holds_the_weight_to_its_range()
    {
        var male = Numbers.Card.Dots["male"];
        Assert.Equal(229.2m, Math.Round(TrainingCard.Dots(342, 84.1m, male), 1));
        Assert.Equal(196.0m, Math.Round(TrainingCard.Dots(300, 88.2m, male), 1));
        // Heavier than the range scores as the top of it.
        Assert.Equal(TrainingCard.Dots(400, male.MaxKg, male), TrainingCard.Dots(400, male.MaxKg + 30, male));
        // The same total at a lighter weight scores higher.
        Assert.True(TrainingCard.Dots(342, 80m, male) > TrainingCard.Dots(342, 84.1m, male));
    }

    [Fact]
    public void Lifts_keep_the_best_estimate_a_day_and_count_a_body_weight_moves_share()
    {
        var sets = new[]
        {
            Lift("barbell-squat", Day, 100, 5, rir: 2),
            Lift("barbell-squat", Day, 110, 3, rir: 0),
            Lift("barbell-squat", Day, 40, 10, type: "warmup"),
            Lift("pullups", Day, null, 10, rir: 0),
            Lift("pullups", Day.AddDays(1), null, 10, rir: 0),
            Lift("pushups", Day, null, 25, rir: 0),
        };
        BodyWeight? WeightOn(DateOnly day) => day == Day ? new BodyWeight(80m, 0.5m) : null;

        var lifts = TrainingCard.Lifts(sets, MeasureOf, WeightOn, Numbers);
        var squat = Assert.Single(lifts, lift => lift.ExerciseId == "barbell-squat");
        var point = Assert.Single(squat.Points);
        // 100 × 5 at 2 in reserve is 7 to failure, 123.3; 110 × 3 is 121.0.
        Assert.Equal(123.33m, point.Value);
        Assert.Equal((100m, 5), (point.Kg, point.Reps));
        // Likely is half the spread to the high end.
        var estimate = EstimatedMax.With("working", 100, 5, 2, Numbers)!;
        Assert.Equal(Math.Round((estimate.High - estimate.Value) * Numbers.Card.LikelyShare, 2, MidpointRounding.AwayFromZero), point.Likely);

        var pullups = Assert.Single(lifts, lift => lift.ExerciseId == "pullups");
        Assert.True(pullups.BodyWeight);
        // No trend weight the second day, so it's left out; the first lifts all 80 kg.
        var pull = Assert.Single(pullups.Points);
        Assert.Equal((80m, 80m), (pull.Kg, pull.BodyKg));
        // Push-ups at 25 reps are past the estimate's reach, so none.
        Assert.DoesNotContain(lifts, lift => lift.ExerciseId == "pushups");
    }

    [Fact]
    public void Picks_default_to_the_settings_and_the_most_done_lifts_outside_them()
    {
        var lifts = new[] { "barbell-squat", "a", "b", "c", "d" }
            .Select(id => new CardLift(id, false, [new LiftPoint(Day, 100, 2, 80, 5, 2, null)]))
            .ToList();
        var (bigThree, picked) = TrainingCard.Picks(null, null, lifts, Numbers);
        Assert.Equal(Numbers.Card.BigThree, bigThree);
        Assert.Equal(["a", "b", "c"], picked);

        var saved = TrainingCard.Picks(["x", "y", "z"], ["d", "x"], lifts, Numbers);
        Assert.Equal(["x", "y", "z"], saved.BigThree);
        // A saved lift that has become one of the big three drops out.
        Assert.Equal(["d"], saved.Lifts);
    }

    [Fact]
    public void Relative_adds_each_lifts_latest_and_leaves_out_days_with_one_stale_or_missing()
    {
        CardLift Of(string id, params (int Day, decimal Value)[] points) =>
            new(id, false, points.Select(point => new LiftPoint(Day.AddDays(point.Day), point.Value, 2m, point.Value, 1, 0, null)).ToList());
        var bigThree = new[]
        {
            Of("squat", (0, 140), (55, 150), (120, 155)),
            Of("bench", (1, 100), (50, 105)),
            Of("deadlift", (2, 102), (60, 110)),
        };
        BodyWeight? WeightOn(DateOnly day) => new BodyWeight(85m, 0.85m);

        var points = TrainingCard.Relative(bigThree, WeightOn, "male", Numbers);
        // Days 0 and 1 lack the deadlift; on day 120 the bench and deadlift are past 56 days old.
        Assert.Equal([Day.AddDays(2), Day.AddDays(50), Day.AddDays(55), Day.AddDays(60)], points.Select(point => point.Date));
        Assert.Equal(365m, points[^1].TotalKg);
        var first = points[0];
        Assert.Equal((342m, 85m, 4.024m), (first.TotalKg, first.WeightKg, first.Ratio));
        Assert.NotNull(first.Dots);
        // √((6/342)² + (0.85/85)²)
        Assert.Equal(Math.Round((decimal)Math.Sqrt(Math.Pow(6d / 342, 2) + Math.Pow(0.01, 2)), 4), first.Likely);
        Assert.Null(TrainingCard.Relative(bigThree, WeightOn, null, Numbers)[0].Dots);
        Assert.Empty(TrainingCard.Relative(bigThree, _ => null, "male", Numbers));
    }

    [Fact]
    public void Vo2_takes_the_best_run_of_the_look_back_and_widens_as_it_ages()
    {
        var sets = new[]
        {
            Run(Day, 5000, 1500),
            Run(Day.AddDays(14), 5000, 1800),
            Run(Day.AddDays(40), 1000, 240),
            Run(Day.AddDays(45), 5000, 1560, "running-treadmill"),
        };
        var points = TrainingCard.Vo2(sets, Numbers);
        // The 1 km run is too short to count.
        Assert.Equal([Day, Day.AddDays(14), Day.AddDays(45)], points.Select(point => point.Date));
        Assert.Equal(38.3m, points[0].Value);
        Assert.Equal(1500, points[0].FiveKSeconds);
        // Two weeks on, the first run is still the best, two weeks old.
        Assert.Equal((38.3m, Day), (points[1].Value, points[1].RunDate));
        Assert.Equal(Math.Round(38.3m * (Numbers.Card.Vo2.Likely + 2 * Numbers.Card.Vo2.LikelyPerWeekOld), 1), points[1].Likely);
        // Past the 28 days only the new run counts.
        Assert.Equal(Day.AddDays(45), points[2].RunDate);
    }

    [Fact]
    public void Records_and_cardio_add_up_by_week()
    {
        var sets = new[]
        {
            Lift("barbell-squat", Day, 100, 5),
            Lift("barbell-squat", Day.AddDays(2), 105, 5),
            Run(Day.AddDays(3), 5000, 1500),
        };
        var records = TrainingCard.RecordsByDay(sets, MeasureOf, Numbers);
        Assert.False(records.ContainsKey(Day));
        Assert.True(records[Day.AddDays(2)] > 0);
        var cardio = TrainingCard.CardioByDay(sets, id => id == "run");
        Assert.Equal(1500, cardio[Day.AddDays(3)]);

        var start = Numbers.WeekStart(Day);
        var weeks = TrainingCard.Weeks([new TrainingWeek(start, 2, null, 2, true, 2, 10, 1025, 0, 0)], cardio, records, Numbers);
        Assert.Equal((1500, records[Day.AddDays(2)]), (weeks[0].CardioSeconds, weeks[0].Records));
    }

    [Fact]
    public void A_weeks_totals_so_far_run_to_todays_weekday()
    {
        var monday = Numbers.WeekStart(Day);
        var lastWeek = monday.AddDays(-7);
        var today = monday.AddDays(2);
        WeekWorkout Workout(DateOnly date, decimal sets) => new(date, 3600, sets, 30, 1000, 0);
        var workouts = new[]
        {
            // Last week: Monday and Wednesday count by a Wednesday, Friday doesn't.
            Workout(lastWeek, 10), Workout(lastWeek.AddDays(2), 8), Workout(lastWeek.AddDays(4), 12),
            Workout(monday, 9),
        };
        var cardio = new Dictionary<DateOnly, int> { [lastWeek.AddDays(1)] = 1200, [lastWeek.AddDays(5)] = 900 };
        var soFar = TrainingCard.SoFar(workouts, cardio, today, Numbers);
        Assert.Equal(new WeekSoFar(2, 18, 2000, 7200, 1200), soFar[lastWeek]);
        Assert.Equal(new WeekSoFar(1, 9, 1000, 3600, 0), soFar[monday]);

        var weeks = TrainingCard.Weeks(
            [new TrainingWeek(lastWeek.AddDays(-7), 0, null, 2, false, 0, 0, 0, 0, 0), new TrainingWeek(lastWeek, 3, null, 2, true, 30, 90, 3000, 0, 10800)],
            cardio, new Dictionary<DateOnly, int>(), Numbers, null, soFar);
        // A week with nothing by today has zeros, not none (none is an answer from before this was sent).
        Assert.Equal(WeekSoFar.None, weeks[0].SoFar);
        Assert.Equal(2, weeks[1].SoFar!.Workouts);
        Assert.Null(TrainingCard.Weeks([new TrainingWeek(monday, 1, null, 2, false, 9, 30, 1000, 0, 3600)], cardio, new Dictionary<DateOnly, int>(), Numbers)[0].SoFar);
    }

    [Fact]
    public void Picks_are_checked_before_they_are_saved()
    {
        Assert.Equal((true, null), CardPicks.BigThree([], Library, Numbers));
        Assert.True(CardPicks.BigThree(["barbell-squat", "barbell-bench-press-medium-grip", "barbell-deadlift"], Library, Numbers).Ok);
        Assert.False(CardPicks.BigThree(["barbell-squat", "barbell-squat", "barbell-deadlift"], Library, Numbers).Ok);
        Assert.False(CardPicks.BigThree(["barbell-squat", "barbell-deadlift"], Library, Numbers).Ok);
        Assert.False(CardPicks.BigThree(["barbell-squat", "pullups", "barbell-deadlift"], Library, Numbers).Ok);

        var big = Numbers.Card.BigThree;
        Assert.Equal((true, null), CardPicks.Lifts([], big, Library, Numbers));
        Assert.True(CardPicks.Lifts(["pullups", "dumbbell-bench-press"], big, Library, Numbers).Ok);
        Assert.False(CardPicks.Lifts(["barbell-squat"], big, Library, Numbers).Ok);
        Assert.False(CardPicks.Lifts(["run"], big, Library, Numbers).Ok);
        Assert.False(CardPicks.Lifts(["pullups", "pullups"], big, Library, Numbers).Ok);
        Assert.False(CardPicks.Lifts(["pullups", "dumbbell-bench-press", "chin-up", "pushups"], big, Library, Numbers).Ok);
        Assert.False(CardPicks.Lifts(["not-an-exercise"], big, Library, Numbers).Ok);
    }

    [Fact]
    public void Efforts_average_a_weeks_rir_and_count_its_sets_per_muscle()
    {
        var next = Day.AddDays(7);
        var sets = new[]
        {
            Lift("barbell-bench-press-medium-grip", Day, 60, 8, rir: 3, type: "warmup"),
            Lift("barbell-bench-press-medium-grip", Day, 80, 5, rir: 2),
            Lift("barbell-bench-press-medium-grip", Day, 80, 5, rir: 1),
            Lift("barbell-bench-press-medium-grip", Day.AddDays(2), 70, 8, rir: null),
            Lift("barbell-bench-press-medium-grip", Day.AddDays(2), 55, 10, rir: 0, type: "drop"),
            Lift("barbell-squat", next, 100, 5, rir: 2),
            Run(next, 5000, 1500),
        };
        var efforts = TrainingCard.Efforts(sets, Library, Numbers);
        var first = efforts[Numbers.WeekStart(Day)];
        // The warm-up and the drop set have no say in the RIR; the set without one is left out.
        Assert.Equal(1.5m, first.Rir);
        // Three working sets and a drop set (half): chest is the bench's main muscle on two days, triceps help.
        Assert.Equal(new CardMuscle(3.5m, 2), first.Muscles["chest"]);
        Assert.Equal(1.75m, first.Muscles["triceps"].Sets);
        Assert.Equal(0, first.Muscles["triceps"].Days);
        // The run is cardio, so it works no muscle.
        var second = efforts[Numbers.WeekStart(next)];
        Assert.Equal(2m, second.Rir);
        Assert.Equal(1m, second.Muscles["quadriceps"].Sets);
        Assert.DoesNotContain("chest", second.Muscles.Keys);

        var weeks = TrainingCard.Weeks(
            [new TrainingWeek(Numbers.WeekStart(Day), 2, null, 2, true, 3.5m, 0, 0, 0, 0), new TrainingWeek(Numbers.WeekStart(Day).AddDays(14), 0, null, 2, false, 0, 0, 0, 0, 0)],
            new Dictionary<DateOnly, int>(), new Dictionary<DateOnly, int>(), Numbers, efforts);
        Assert.Equal(1.5m, weeks[0].Rir);
        Assert.Null(weeks[1].Rir);
        Assert.Empty(weeks[1].Muscles);
    }

    [Fact]
    public void Lift_muscles_come_from_the_library_and_a_helping_muscle_is_never_a_main_one()
    {
        var muscles = TrainingCard.MusclesOf(["barbell-squat", "barbell-bench-press-medium-grip", "not-an-exercise"], Library);
        Assert.Contains("quadriceps", muscles["barbell-squat"].Main);
        Assert.Contains("chest", muscles["barbell-bench-press-medium-grip"].Main);
        Assert.Contains("triceps", muscles["barbell-bench-press-medium-grip"].Helping);
        Assert.All(muscles.Values, lift => Assert.Empty(lift.Main.Intersect(lift.Helping)));
        Assert.Empty(muscles["not-an-exercise"].Main);
    }

    [Fact]
    public void Lifts_say_whether_theyre_isolation_ones()
    {
        var muscles = TrainingCard.MusclesOf(["leg-extensions", "barbell-squat", "reverse-hyperextension", "not-an-exercise"], Library);
        Assert.True(muscles["leg-extensions"].Isolation);
        Assert.False(muscles["barbell-squat"].Isolation);
        // The library doesn't say for one and doesn't know the other: both count as compound.
        Assert.Null(Library.Find("reverse-hyperextension")!.Mechanic);
        Assert.False(muscles["reverse-hyperextension"].Isolation);
        Assert.False(muscles["not-an-exercise"].Isolation);
    }

    [Fact]
    public void Phases_follow_each_targets_calories_over_its_burn_and_join_runs_of_one_kind()
    {
        var settings = new PhaseSettings(0.95m, 1.03m);
        var phases = TrainingCard.Phases(
            [(Day, 2500, 2500), (Day.AddDays(10), 2000, 2500), (Day.AddDays(20), 2100, 2450), (Day.AddDays(40), 2480, 2500), (Day.AddDays(50), 2800, 2500), (Day.AddDays(90), 1500, 2500)],
            Day.AddDays(60),
            settings);
        Assert.Equal(
            [
                new DietPhase(DietPhases.Maintain, Day, Day.AddDays(9)),
                new DietPhase(DietPhases.Cut, Day.AddDays(10), Day.AddDays(39)),
                new DietPhase(DietPhases.Maintain, Day.AddDays(40), Day.AddDays(49)),
                new DietPhase(DietPhases.Bulk, Day.AddDays(50), Day.AddDays(60)),
            ],
            phases);
        Assert.Empty(TrainingCard.Phases([], Day, settings));
        // A target without a burn reads as maintaining.
        Assert.Equal(DietPhases.Maintain, TrainingCard.Phases([(Day, 2000, 0)], Day, settings)[0].Kind);
        Assert.Equal((0.95m, 1.03m), (Numbers.Card.Phases.CutBelow, Numbers.Card.Phases.BulkAbove));
    }
}

[Collection(ApiCollection.Name)]
public sealed class TrainingCardEndpointTests(ApiFactory factory)
{
    private readonly DateOnly Today = Start(factory);

    private static DateOnly Start(ApiFactory factory)
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 11, 25, 12, 0, 0, TimeSpan.Zero);
        return new DateOnly(2026, 11, 25);
    }

    private static object Workout(DateOnly date, params object[] sets) => new { date, timeZone = "UTC", sets };

    private static object Set(string exercise, decimal? kg, int? reps, int? seconds = null, decimal? metres = null) =>
        new { exerciseId = exercise, block = 0, type = "working", kg, reps, rir = 2, seconds, metres, doneAt = DateTimeOffset.UtcNow };

    [Fact]
    public async Task The_card_has_weeks_lifts_the_total_for_your_weight_and_vo2_max_for_the_caller_only()
    {
        var client = factory.AsUser(TestData.NewUser("card"));
        for (var day = -7; day <= 0; day++)
        {
            await TestData.PutWeighIn(client, Today.AddDays(day).ToString("yyyy-MM-dd"), """{"kg":85,"timeZone":"UTC"}""");
        }

        await TestData.PutProfile(client, TestData.Profile());

        await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", Workout(
            Today.AddDays(-7),
            Set("barbell-squat", 100, 5), Set("barbell-bench-press-medium-grip", 70, 5), Set("barbell-deadlift", 120, 5), Set("pullups", null, 8)));
        await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", Workout(
            Today,
            Set("barbell-squat", 105, 5), Set("dumbbell-bench-press", 30, 8), Set("run", null, null, 1500, 5000)));

        using var json = JsonDocument.Parse(await client.GetStringAsync("/api/workouts/numbers?range=30d"));
        var root = json.RootElement;
        Assert.Equal("male", root.GetProperty("sex").GetString());
        Assert.Equal(["barbell-squat", "barbell-bench-press-medium-grip", "barbell-deadlift"], root.GetProperty("bigThree").EnumerateArray().Select(id => id.GetString()));
        // The dumbbell press and pull-ups, one day each; the press was done last, so it comes first.
        Assert.Equal(["dumbbell-bench-press", "pullups"], root.GetProperty("picks").EnumerateArray().Select(id => id.GetString()));
        var lifts = root.GetProperty("lifts").EnumerateArray().ToDictionary(lift => lift.GetProperty("exerciseId").GetString()!);
        Assert.Equal(2, lifts["barbell-squat"].GetProperty("points").GetArrayLength());
        Assert.True(lifts["pullups"].GetProperty("bodyWeight").GetBoolean());
        Assert.Equal("Barbell Squat", root.GetProperty("names").GetProperty("barbell-squat").GetString());

        // Both days have all three; today's squat is newer.
        var relative = root.GetProperty("relative");
        Assert.Equal(2, relative.GetArrayLength());
        Assert.True(relative[1].GetProperty("totalKg").GetDecimal() > relative[0].GetProperty("totalKg").GetDecimal());
        Assert.True(relative[1].GetProperty("dots").GetDecimal() > 0);

        var vo2 = Assert.Single(root.GetProperty("vo2").EnumerateArray());
        Assert.Equal(38.3m, vo2.GetProperty("value").GetDecimal());

        var weeks = root.GetProperty("weeks");
        var thisWeek = weeks[weeks.GetArrayLength() - 1];
        Assert.Equal(1500, thisWeek.GetProperty("cardioSeconds").GetInt32());
        Assert.True(thisWeek.GetProperty("records").GetInt32() > 0);
        // Every set logged RIR 2; the squat's quads are this week's, the bench's chest last week's.
        Assert.Equal(2m, thisWeek.GetProperty("rir").GetDecimal());
        Assert.Equal(1m, thisWeek.GetProperty("muscles").GetProperty("quadriceps").GetProperty("sets").GetDecimal());
        Assert.Equal(1, thisWeek.GetProperty("muscles").GetProperty("quadriceps").GetProperty("days").GetInt32());
        Assert.Contains("quadriceps", root.GetProperty("muscles").GetProperty("barbell-squat").GetProperty("main").EnumerateArray().Select(item => item.GetString()));
        Assert.False(root.GetProperty("muscles").GetProperty("barbell-squat").GetProperty("isolation").GetBoolean());
        // The profile wrote a target, so there's a phase up to today.
        var phase = root.GetProperty("phases").EnumerateArray().Last();
        Assert.Equal(Today.ToString("yyyy-MM-dd"), phase.GetProperty("to").GetString());
        Assert.Contains(phase.GetProperty("kind").GetString(), new[] { "cut", "maintain", "bulk" });

        // Someone else sees none of it.
        var other = factory.AsUser(TestData.NewUser("card-other"));
        using var empty = JsonDocument.Parse(await other.GetStringAsync("/api/workouts/numbers?range=30d"));
        Assert.Equal(0, empty.RootElement.GetProperty("lifts").GetArrayLength());
        Assert.Equal(0, empty.RootElement.GetProperty("vo2").GetArrayLength());
        Assert.Equal(0, empty.RootElement.GetProperty("phases").GetArrayLength());
        Assert.Equal(JsonValueKind.Null, empty.RootElement.GetProperty("sex").ValueKind);

        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("/api/workouts/numbers?range=2y")).StatusCode);
    }

    [Fact]
    public async Task Picks_save_with_the_settings_and_steer_the_card()
    {
        var client = factory.AsUser(TestData.NewUser("card-picks"));
        await TestData.PutWeighIn(client, Today.ToString("yyyy-MM-dd"), """{"kg":85,"timeZone":"UTC"}""");
        await TestData.PutProfile(client, TestData.Profile());

        var bigThree = new[] { "barbell-squat", "barbell-bench-press-medium-grip", "romanian-deadlift" };
        var saved = await client.PutAsJsonAsync("/api/profile/settings", new
        {
            bigThree,
            cardLifts = new[] { "pullups" },
            trainingNumbersHidden = new[] { "records" },
            trainingNumbersOrder = new[] { "workouts", "index" },
        });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        var profile = (await client.GetFromJsonAsync<JsonElement>("/api/profile")).GetProperty("profile");
        Assert.Equal(bigThree, profile.GetProperty("bigThree").EnumerateArray().Select(id => id.GetString()));
        Assert.Equal(["pullups"], profile.GetProperty("cardLifts").EnumerateArray().Select(id => id.GetString()));
        Assert.Equal(["records"], profile.GetProperty("trainingNumbersHidden").EnumerateArray().Select(id => id.GetString()));
        Assert.Equal(["workouts", "index"], profile.GetProperty("trainingNumbersOrder").EnumerateArray().Select(id => id.GetString()));

        using (var json = JsonDocument.Parse(await client.GetStringAsync("/api/workouts/numbers?range=30d")))
        {
            Assert.Equal(bigThree, json.RootElement.GetProperty("bigThree").EnumerateArray().Select(id => id.GetString()));
            Assert.Equal(["pullups"], json.RootElement.GetProperty("picks").EnumerateArray().Select(id => id.GetString()));
        }

        // Wrong picks are turned away, and the saved ones stay.
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync("/api/profile/settings", new { bigThree = new[] { "barbell-squat" } })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync("/api/profile/settings", new { cardLifts = new[] { "barbell-squat" } })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync("/api/profile/settings", new { cardLifts = new[] { "run" } })).StatusCode);

        // An empty list goes back to the defaults.
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync("/api/profile/settings", new { bigThree = Array.Empty<string>(), cardLifts = Array.Empty<string>() })).StatusCode);
        profile = (await client.GetFromJsonAsync<JsonElement>("/api/profile")).GetProperty("profile");
        Assert.Equal(JsonValueKind.Null, profile.GetProperty("bigThree").ValueKind);
        Assert.Equal(JsonValueKind.Null, profile.GetProperty("cardLifts").ValueKind);
    }
}
