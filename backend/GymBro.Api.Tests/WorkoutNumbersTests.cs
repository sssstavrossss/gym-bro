using System.Net;
using System.Net.Http.Json;
using System.Runtime.CompilerServices;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>
/// The workout numbers (docs/training.md → Workout numbers). The worked examples in shared/training-numbers.cases.json
/// are checked here and by the app's tests/workoutNumbers.test.ts, so the API and the phone can't drift apart.
/// </summary>
public sealed class WorkoutNumbersTests
{
    private static readonly TrainingNumbers Numbers = TrainingNumbers.Current;

    private static readonly JsonElement Cases = JsonDocument.Parse(File.ReadAllText(Path.Combine(RepoRoot(), "shared", "training-numbers.cases.json"))).RootElement;

    private static int? Int(JsonElement row, string name) => row.GetProperty(name).ValueKind == JsonValueKind.Null ? null : row.GetProperty(name).GetInt32();

    private static decimal? Dec(JsonElement row, string name) => row.GetProperty(name).ValueKind == JsonValueKind.Null ? null : row.GetProperty(name).GetDecimal();

    private static RecordSet SetFrom(JsonElement row) => new(
        row.GetProperty("workoutId").GetGuid(),
        DateOnly.Parse(row.GetProperty("date").GetString()!),
        row.GetProperty("type").GetString()!,
        row.GetProperty("done").GetBoolean(),
        Dec(row, "kg"),
        Int(row, "reps"),
        Int(row, "rir"),
        Int(row, "seconds"),
        Dec(row, "metres"));

    [Fact]
    public void The_shared_numbers_load_and_name_a_record_list_for_every_measure()
    {
        Assert.Equal(20, Numbers.EstimatedMax.MaxReps);
        Assert.Equal(10, Numbers.EstimatedMax.RoughAbove);
        Assert.Equal(0.01m, Numbers.SameWithin);
        Assert.Equal(1m, Numbers.WeeksOn.PlanShare);
        Assert.Equal(2, Numbers.WeeksOn.FreeWorkouts);
        Assert.Equal(1m, Numbers.BodyWeightShares["pullups"]);
        foreach (var measure in ExerciseMeasure.All)
        {
            Assert.NotEmpty(Numbers.RecordsFor(measure));
            // Every record a measure keeps can be announced.
            Assert.All(Numbers.RecordsFor(measure), kind => Assert.Contains(kind, Numbers.Announce));
        }
    }

    [Fact]
    public void Estimates_match_the_shared_cases()
    {
        foreach (var row in Cases.GetProperty("estimates").EnumerateArray())
        {
            var set = row.GetProperty("set");
            var estimate = EstimatedMax.With(set.GetProperty("type").GetString()!, Dec(set, "kg"), Int(set, "reps"), Int(set, "rir"), Numbers);
            var expect = row.GetProperty("expect");
            if (expect.ValueKind == JsonValueKind.Null)
            {
                Assert.Null(estimate);
                continue;
            }

            Assert.NotNull(estimate);
            Assert.Equal(expect.GetProperty("value").GetDecimal(), estimate.Value);
            Assert.Equal(expect.GetProperty("low").GetDecimal(), estimate.Low);
            Assert.Equal(expect.GetProperty("high").GetDecimal(), estimate.High);
            Assert.Equal(expect.GetProperty("toFailure").GetInt32(), estimate.ToFailure);
            Assert.Equal(expect.GetProperty("rough").GetBoolean(), estimate.Rough);
        }
    }

    [Fact]
    public void Weeks_start_as_the_shared_cases_say_and_follow_the_setting()
    {
        foreach (var row in Cases.GetProperty("weekStarts").EnumerateArray())
        {
            Assert.Equal(DateOnly.Parse(row.GetProperty("expect").GetString()!), Numbers.WeekStart(DateOnly.Parse(row.GetProperty("day").GetString()!)));
        }

        // Weeks from Sunday: Thursday 3 December's week began on Sunday 29 November.
        Assert.Equal(new DateOnly(2026, 11, 29), (Numbers with { WeekStartsOn = 6 }).WeekStart(new DateOnly(2026, 12, 3)));
    }

    [Fact]
    public void Records_match_the_shared_cases()
    {
        foreach (var row in Cases.GetProperty("records").EnumerateArray())
        {
            var name = row.GetProperty("name").GetString();
            var sets = row.GetProperty("sets").EnumerateArray().Select(SetFrom).ToList();
            var found = Records.Of(sets, row.GetProperty("measure").GetString()!, Numbers);
            var expect = row.GetProperty("expect");
            var records = expect.GetProperty("records").EnumerateArray()
                .Select(record => (record.GetProperty("kind").GetString(), record.GetProperty("value").GetDecimal(), record.GetProperty("workoutId").GetGuid()))
                .ToList();
            Assert.True(records.SequenceEqual(found.Records.Select(record => ((string?)record.Kind, record.Value, record.WorkoutId))), name);
            var repRecords = expect.GetProperty("repRecords").EnumerateArray()
                .Select(record => (record.GetProperty("reps").GetInt32(), record.GetProperty("kg").GetDecimal(), record.GetProperty("workoutId").GetGuid()))
                .ToList();
            Assert.True(repRecords.SequenceEqual(found.RepRecords.Select(record => (record.Reps, record.Kg, record.WorkoutId))), name);
        }
    }

    [Fact]
    public void A_changed_setting_changes_the_numbers_not_the_rules()
    {
        var strict = Numbers with { EstimatedMax = Numbers.EstimatedMax with { MaxReps = 10, RoughAbove = 5 } };
        Assert.Null(EstimatedMax.With(SetTypes.Working, 65, 12, 1, strict));
        Assert.True(EstimatedMax.With(SetTypes.Working, 100, 5, 2, strict)!.Rough);

        // Only the records the measure lists are kept.
        var fewer = Numbers with { Records = new Dictionary<string, IReadOnlyList<string>> { [ExerciseMeasure.WeightReps] = [RecordKinds.Heaviest] } };
        var day = new DateOnly(2026, 11, 2);
        var found = Records.Of([new RecordSet(Guid.NewGuid(), day, SetTypes.Working, true, 80, 8, 2, null, null)], ExerciseMeasure.WeightReps, fewer);
        Assert.Equal([RecordKinds.Heaviest], found.Records.Select(record => record.Kind));
        Assert.Empty(found.RepRecords);
    }

    [Fact]
    public void History_gives_a_row_per_workout_with_its_best_set_and_the_totals()
    {
        var bench = Cases.GetProperty("records")[0].GetProperty("sets").EnumerateArray().Select(SetFrom).ToList();
        var (days, totals) = ExerciseHistory.Of(bench, ExerciseMeasure.WeightReps, Numbers);
        Assert.Equal(4, days.Count);
        var last = days[^1];
        Assert.Equal(new DateOnly(2026, 12, 3), last.Date);
        // Three working sets and the drop set, as half a set (DropSets.Counts); the unticked one doesn't.
        Assert.Equal(3.5m, last.Sets);
        Assert.Equal(43, last.Reps);
        Assert.Equal(2645m, last.VolumeKg);
        Assert.Equal((65m, 12), (last.Best!.Kg, last.Best.Reps));
        Assert.True(last.Best.Estimate.Rough);
        Assert.Equal(65m, last.Heaviest);
        Assert.Null(last.BestPace);
        Assert.Equal(new HistoryTotals(4, 12.5m, 136, 1980m + 2062.5m + 1755m + 2645m, 0, 0), totals);
    }

    [Fact]
    public void History_gives_each_workout_its_values_the_records_it_beat_and_its_sets()
    {
        var day = new DateOnly(2026, 11, 2);
        RecordSet Set(int week, string type, decimal kg, int reps, int? rir = 1) =>
            new(Guid.Parse($"00000000-0000-0000-0000-{week:D12}"), day.AddDays(week * 7), type, true, kg, reps, rir, null, null);
        var sets = new[]
        {
            Set(0, SetTypes.Warmup, 40, 10, null), Set(0, SetTypes.Working, 60, 8), Set(0, SetTypes.Working, 60, 8),
            // Heavier for fewer reps: a heaviest and a rep record (5 reps), not a best set or volume.
            Set(1, SetTypes.Working, 65, 5), Set(1, SetTypes.Working, 65, 5),
            // The same as week 0: a tie is no record.
            Set(2, SetTypes.Working, 60, 8), Set(2, SetTypes.Working, 60, 8),
            // More of everything.
            Set(3, SetTypes.Working, 62.5m, 10), Set(3, SetTypes.Working, 62.5m, 9), Set(3, SetTypes.Drop, 50, 10, null),
        };
        var (days, totals) = ExerciseHistory.Of(sets, ExerciseMeasure.WeightReps, Numbers, day.AddDays(7));

        // Only the range's workouts, but measured against the one before it.
        Assert.Equal([day.AddDays(7), day.AddDays(14), day.AddDays(21)], days.Select(row => row.Date));
        Assert.Equal(3, totals.Workouts);
        Assert.Equal([RecordKinds.Heaviest, RecordKinds.RepRecord], days[0].New);
        Assert.Empty(days[1].New);
        Assert.Equal([RecordKinds.EstimatedMax, RecordKinds.BestSet, RecordKinds.BestSession], days[2].New);

        var last = days[2];
        Assert.Equal(625m, last.Values[RecordKinds.BestSet]);
        Assert.Equal(62.5m, last.Values[RecordKinds.Heaviest]);
        // Working sets and the drop set: 625 + 562.5 + 500.
        Assert.Equal(1687.5m, last.Values[RecordKinds.BestSession]);
        Assert.Equal(last.Best!.Estimate.Value, last.Values[RecordKinds.EstimatedMax]);
        Assert.False(last.Values.ContainsKey(RecordKinds.RepRecord));
        Assert.Equal([SetTypes.Working, SetTypes.Working, SetTypes.Drop], last.Done.Select(set => set.Type));

        // Reps-only moves keep reps.
        var pullups = new[] { new RecordSet(Guid.NewGuid(), day, SetTypes.Working, true, null, 8, 1, null, null) };
        var (rows, _) = ExerciseHistory.Of(pullups, ExerciseMeasure.Reps, Numbers);
        Assert.Equal(8m, rows[0].Values[RecordKinds.MostReps]);
        Assert.Equal(8m, rows[0].Values[RecordKinds.MostRepsSession]);
        Assert.Empty(rows[0].New);
    }

    // Thursday 3 December 2026; its week began on Monday 30 November.
    private static readonly DateOnly Thursday = new(2026, 12, 3);

    // Mon, Wed, Fri and Sat, from Wednesday 4 November: that week has three of its days left.
    private static readonly PlanDays FourDays = new([0, 2, 4, 5], new DateOnly(2026, 11, 4));

    private static readonly DateOnly[] Trained =
    [
        new(2026, 11, 4), new(2026, 11, 6), new(2026, 11, 7),
        new(2026, 11, 9), new(2026, 11, 11), new(2026, 11, 13), new(2026, 11, 14),
        new(2026, 11, 16), new(2026, 11, 18), new(2026, 11, 20),
        new(2026, 11, 23), new(2026, 11, 25), new(2026, 11, 27), new(2026, 11, 28),
        new(2026, 11, 30), new(2026, 12, 2),
    ];

    [Fact]
    public void A_plan_week_counts_only_with_all_its_days_done_and_this_week_never_ends_the_run()
    {
        // 23 Nov had all four; 16 Nov had three of four, which ends the run. This week has two so far.
        var run = TrainingWeeks.Run(Trained, Thursday, [FourDays], Numbers);
        Assert.Equal(new WeeksRun(TrainingWeeks.PlanRun, 1, 0, 2, 4), run);
    }

    [Fact]
    public void A_pause_or_a_lower_share_carries_a_missed_week()
    {
        var pause = Numbers with { WeeksOn = Numbers.WeeksOn with { PauseWeeks = 1 } };
        // 23 Nov, then 16 Nov missed and carried, then 9 Nov and the plan's first week (three days, all done).
        Assert.Equal(new WeeksRun(TrainingWeeks.PlanRun, 3, 1, 2, 4), TrainingWeeks.Run(Trained, Thursday, [FourDays], pause));

        var gentler = Numbers with { WeeksOn = Numbers.WeeksOn with { PlanShare = 0.75m } };
        Assert.Equal(new WeeksRun(TrainingWeeks.PlanRun, 4, 0, 2, 3), TrainingWeeks.Run(Trained, Thursday, [FourDays], gentler));
    }

    [Fact]
    public void With_no_plan_a_week_counts_at_two_workouts()
    {
        // Every week has two or more, this one included.
        Assert.Equal(new WeeksRun(TrainingWeeks.FreeRun, 5, 0, 2, 2), TrainingWeeks.Run(Trained, Thursday, [], Numbers));

        // One workout last week ends it; one so far this week doesn't, and doesn't add.
        DateOnly[] sparse = [new(2026, 11, 9), new(2026, 11, 12), new(2026, 11, 17), new(2026, 11, 23), new(2026, 11, 26), new(2026, 12, 1)];
        Assert.Equal(new WeeksRun(TrainingWeeks.FreeRun, 1, 0, 1, 2), TrainingWeeks.Run(sparse, Thursday, [], Numbers));
        Assert.Equal(new WeeksRun(TrainingWeeks.FreeRun, 0, 0, 0, 2), TrainingWeeks.Run([], Thursday, [], Numbers));
    }

    [Fact]
    public void Weeks_list_every_week_with_its_days_and_totals()
    {
        WeekWorkout At(int day, int sets) => new(new DateOnly(2026, 11, day), 3000, sets, sets * 10, sets * 500m, 0);
        var weeks = TrainingWeeks.Of([At(4, 10), At(6, 12), At(23, 8)], new DateOnly(2026, 11, 5), Thursday, [FourDays], Numbers);
        Assert.Equal([new DateOnly(2026, 11, 2), new(2026, 11, 9), new(2026, 11, 16), new(2026, 11, 23), new(2026, 11, 30)], weeks.Select(week => week.Start));
        Assert.Equal(new TrainingWeek(new DateOnly(2026, 11, 2), 2, 3, 3, false, 22, 220, 11000m, 0, 6000), weeks[0]);
        Assert.Equal((0, 4, false), (weeks[1].Workouts, weeks[1].Planned!.Value, weeks[1].Met));

        // Before the plan began a week has no plan days, and needs the free number.
        var before = TrainingWeeks.Of([], new DateOnly(2026, 10, 26), new DateOnly(2026, 11, 1), [FourDays], Numbers);
        Assert.Equal((null, 2), (before[0].Planned, before[0].Needed));
    }

    /// <summary>Up from this source file, or from the test binaries when the build maps source paths.</summary>
    internal static string RepoRoot([CallerFilePath] string here = "")
    {
        foreach (var start in new[] { Path.GetDirectoryName(here), AppContext.BaseDirectory })
        {
            for (var dir = start; !string.IsNullOrEmpty(dir); dir = Path.GetDirectoryName(dir))
            {
                if (File.Exists(Path.Combine(dir, "shared", "training-numbers.cases.json")))
                {
                    return dir;
                }
            }
        }

        throw new InvalidOperationException("The repository root was not found.");
    }
}

[Collection(ApiCollection.Name)]
public sealed class WorkoutNumbersEndpointTests(ApiFactory factory)
{
    private readonly DateOnly Today = Start(factory);

    private static DateOnly Start(ApiFactory factory)
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 11, 25, 12, 0, 0, TimeSpan.Zero);
        return new DateOnly(2026, 11, 25);
    }

    private static object Workout(DateOnly date, params object[] sets) => new { date, timeZone = "UTC", sets };

    private static object Set(string exercise, decimal? kg, int? reps, string type = "working") =>
        new { exerciseId = exercise, block = 0, type, kg, reps, rir = 2, doneAt = DateTimeOffset.UtcNow };

    [Fact]
    public async Task An_exercises_numbers_have_its_records_and_a_row_per_workout_in_the_range()
    {
        var client = factory.AsUser(TestData.NewUser("numbers-exercise"));
        await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", Workout(Today.AddDays(-7), Set("barbell-squat", 100, 5), Set("barbell-squat", 100, 5)));
        await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", Workout(Today, Set("barbell-squat", 40, 10, "warmup"), Set("barbell-squat", 105, 5)));

        using var json = JsonDocument.Parse(await client.GetStringAsync("/api/workouts/exercises/barbell-squat?range=30d"));
        var root = json.RootElement;
        Assert.Equal("weight_reps", root.GetProperty("measure").GetString());
        var records = root.GetProperty("records").EnumerateArray().ToDictionary(row => row.GetProperty("kind").GetString()!, row => row.GetProperty("value").GetDecimal());
        // 105 × 5 at 2 in reserve is 129.5; the first workout's 1,000 kg beats the second's 525.
        Assert.Equal(new Dictionary<string, decimal> { ["estimatedMax"] = 129.5m, ["heaviest"] = 105m, ["bestSet"] = 525m, ["bestSession"] = 1000m }, records);
        var repRecords = root.GetProperty("repRecords");
        Assert.Equal(5, repRecords.GetArrayLength());
        Assert.Equal(105m, repRecords[4].GetProperty("kg").GetDecimal());

        var days = root.GetProperty("days");
        Assert.Equal(2, days.GetArrayLength());
        var estimate = days[1].GetProperty("best").GetProperty("estimate");
        // 5 reps + 2 in reserve is 7 to failure: ±5%, halves rounded up as on the phone.
        Assert.Equal((129.5m, 123.03m, 135.98m, false), (estimate.GetProperty("value").GetDecimal(), estimate.GetProperty("low").GetDecimal(), estimate.GetProperty("high").GetDecimal(), estimate.GetProperty("rough").GetBoolean()));
        var totals = root.GetProperty("totals");
        Assert.Equal((2, 3, 15, 1525m), (totals.GetProperty("workouts").GetInt32(), totals.GetProperty("sets").GetInt32(), totals.GetProperty("reps").GetInt32(), totals.GetProperty("volumeKg").GetDecimal()));

        // Last week only, in a 7-day range; the records stay all-time.
        using var week = JsonDocument.Parse(await client.GetStringAsync("/api/workouts/exercises/barbell-squat?range=7d"));
        Assert.Equal(1, week.RootElement.GetProperty("days").GetArrayLength());
        // Each row's points and the records it beat, against the workout before the range too, and its ticked sets.
        var row = week.RootElement.GetProperty("days")[0];
        Assert.Equal(["estimatedMax", "heaviest", "repRecord", "bestSet"], row.GetProperty("new").EnumerateArray().Select(kind => kind.GetString()));
        Assert.Equal(525m, row.GetProperty("values").GetProperty("bestSet").GetDecimal());
        Assert.Equal(["warmup", "working"], row.GetProperty("done").EnumerateArray().Select(set => set.GetProperty("type").GetString()));
        Assert.Equal(1000m, week.RootElement.GetProperty("records")[3].GetProperty("value").GetDecimal());

        // previous carries the same records, for new records on the phone.
        using var previous = JsonDocument.Parse(await client.GetStringAsync("/api/workouts/previous?exercise=barbell-squat"));
        Assert.Equal(129.5m, previous.RootElement.GetProperty("exercises").GetProperty("barbell-squat").GetProperty("records").GetProperty("records")[0].GetProperty("value").GetDecimal());

        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/api/workouts/exercises/not-an-exercise")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("/api/workouts/exercises/barbell-squat?range=2y")).StatusCode);
    }

    [Fact]
    public async Task Weeks_count_done_workouts_and_the_run_of_active_weeks_with_no_plan()
    {
        var client = factory.AsUser(TestData.NewUser("numbers-weeks"));
        // This week (from Monday 23 November): two. Last week: one done and a skip, which doesn't count.
        await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", Workout(Today.AddDays(-2), Set("barbell-squat", 100, 5)));
        await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", Workout(Today, Set("barbell-squat", 100, 5), Set("pullups", null, 8)));
        await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", Workout(Today.AddDays(-9), Set("barbell-squat", 100, 5)));
        await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new { date = Today.AddDays(-8), timeZone = "UTC", status = "skipped", sets = Array.Empty<object>() });

        using var json = JsonDocument.Parse(await client.GetStringAsync("/api/workouts/weeks?range=30d"));
        var root = json.RootElement;
        Assert.Equal(new DateOnly(2026, 10, 26), DateOnly.Parse(root.GetProperty("from").GetString()!));
        Assert.Equal(JsonValueKind.Null, root.GetProperty("plan").ValueKind);
        var weeks = root.GetProperty("weeks");
        Assert.Equal(5, weeks.GetArrayLength());
        var thisWeek = weeks[4];
        Assert.Equal((2, 3, 18, 1000m, true), (thisWeek.GetProperty("workouts").GetInt32(), thisWeek.GetProperty("sets").GetInt32(), thisWeek.GetProperty("reps").GetInt32(), thisWeek.GetProperty("volumeKg").GetDecimal(), thisWeek.GetProperty("met").GetBoolean()));
        Assert.False(weeks[3].GetProperty("met").GetBoolean());

        var run = root.GetProperty("run");
        Assert.Equal(("free", 1, 2, 2), (run.GetProperty("kind").GetString(), run.GetProperty("weeks").GetInt32(), run.GetProperty("thisWeekDone").GetInt32(), run.GetProperty("thisWeekNeeded").GetInt32()));
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("/api/workouts/weeks?range=2y")).StatusCode);
    }
}
