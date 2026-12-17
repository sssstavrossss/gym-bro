using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>Step E3: sets counted across plans (docs/training.md → Plans side by side → Sets counted across plans).</summary>
public sealed class SetsAcrossRulesTests
{
    private static readonly ExerciseLibrary Library = ExerciseCatalog.Current;
    private static readonly Guid MainId = Guid.NewGuid();

    private static PlanExercise Lift(string id, int sets) => new(id, sets, 8, 12, null, 90);

    private static PlanWorkout Workout(string name, params PlanExercise[] exercises) => new(Guid.NewGuid(), name, 60, exercises);

    /// <summary>
    /// Two days a week of Lower and Upper, so each comes round once: quads 9 sets (squat, leg press, leg extensions),
    /// hamstrings 6 (3 curls and half of the squat's and leg press's).
    /// </summary>
    private static readonly PlanWorkout Lower = Workout("Lower",
        Lift("barbell-squat", 3), Lift("leg-press", 3), Lift("leg-extensions", 3), Lift("seated-leg-curl", 3));

    private static readonly PlanWorkout Upper = Workout("Upper",
        Lift("barbell-bench-press-medium-grip", 3), Lift("side-lateral-raise", 3));

    private static AcrossPlan Gym(IReadOnlyList<string>? priorities = null) => new(Guid.NewGuid(), 2, [Lower, Upper], Experience.Some, priorities);

    private static PlanAcross Give(AcrossPlan plan, Dictionary<string, decimal> there) =>
        SetsAcross.GiveWay(plan, [MainId], there, Library)!;

    [Fact]
    public void An_accessory_gives_way_a_set_at_a_time_and_goes_out_whole_never_leaving_one()
    {
        // With 6 quad sets elsewhere, 15 is one over the top of 10–14: the leg extensions give up one set.
        var one = Give(Gym(), new() { ["quads"] = 6 });
        Assert.Equal(new VolumeTarget(10, 14), one.Aim);
        Assert.Equal([MainId], one.With);
        Assert.Equal([new AcrossOff(Lower.Id, "leg-extensions", 1, "quads")], one.Off);
        var quads = one.Muscles.Single();
        Assert.Equal(("quads", 9m, 8m, 6m, (string?)null), (quads.Muscle, quads.Before, quads.Here, quads.There, quads.Reason));

        // With 13 elsewhere the extensions go from 3 to 2, then out whole (never 1 left); the leg press would take
        // quads under the 6 a plan keeps, and the squat, the workout's first lift, keeps its sets.
        var all = Give(Gym(), new() { ["quads"] = 13, ["hamstrings"] = 10 });
        Assert.Equal([new AcrossOff(Lower.Id, "leg-extensions", 3, "quads")], all.Off);
        var rows = all.Muscles.ToDictionary(row => row.Muscle);
        Assert.Equal(["quads", "hamstrings"], all.Muscles.Select(row => row.Muscle).ToArray());
        Assert.Equal((9m, 6m, 13m, AcrossReasons.Keep), (rows["quads"].Before, rows["quads"].Here, rows["quads"].There, rows["quads"].Reason));
        // Hamstrings are at 6 already: the curls keep their sets.
        Assert.Equal((6m, 6m, AcrossReasons.Keep), (rows["hamstrings"].Before, rows["hamstrings"].Here, rows["hamstrings"].Reason));

        // Nothing over the top: nothing given, no rows.
        var under = Give(Gym(), new() { ["quads"] = 5 });
        Assert.Empty(under.Off);
        Assert.Empty(under.Muscles);
    }

    [Fact]
    public void A_priority_keeps_its_sets()
    {
        var kept = Give(Gym(["muscle:quads"]), new() { ["quads"] = 13 });
        Assert.Empty(kept.Off);
        Assert.Equal(("quads", 9m, AcrossReasons.Priority), (kept.Muscles.Single().Muscle, kept.Muscles.Single().Here, kept.Muscles.Single().Reason));
    }

    [Fact]
    public void What_is_left_in_first_lifts_is_kept_and_said()
    {
        var squats = new AcrossPlan(Guid.NewGuid(), 2,
            [Workout("A", Lift("barbell-squat", 5), Lift("leg-extensions", 2)), Workout("B", Lift("front-barbell-squat", 5), Lift("barbell-bench-press-medium-grip", 3))],
            Experience.Some, null);
        var across = Give(squats, new() { ["quads"] = 10 });
        // Two sets of extensions go out whole; the squats are each workout's first lift.
        Assert.Equal([new AcrossOff(squats.Workouts[0].Id, "leg-extensions", 2, "quads")], across.Off);
        var quads = across.Muscles.Single();
        Assert.Equal((12m, 10m, AcrossReasons.First), (quads.Before, quads.Here, quads.Reason));
        Assert.Equal(["barbell-squat", "front-barbell-squat"], quads.Ids);
    }

    [Fact]
    public void What_stops_at_the_least_a_plan_keeps_says_which_muscle_it_keeps()
    {
        // Quads 7: either accessory's 2 sets out would take them to 5, under the 6 a plan keeps.
        var own = new AcrossPlan(Guid.NewGuid(), 1, [Workout("Lower", Lift("barbell-squat", 3), Lift("leg-press", 2), Lift("leg-extensions", 2))], Experience.Some, null);
        var kept = Give(own, new() { ["quads"] = 10 });
        Assert.Empty(kept.Off);
        Assert.Equal((7m, AcrossReasons.Keep, (IReadOnlyList<string>?)null), (kept.Muscles.Single().Here, kept.Muscles.Single().Reason, kept.Muscles.Single().Ids));

        // A set of leg press off would take hamstrings, 3.5 here, under what they had: another muscle keeps it.
        var other = new AcrossPlan(Guid.NewGuid(), 1, [Workout("Lower", Lift("barbell-squat", 2), Lift("leg-press", 5))], Experience.Some, null);
        var others = Give(other, new() { ["quads"] = 10 });
        Assert.Empty(others.Off);
        Assert.Equal((7m, AcrossReasons.Others), (others.Muscles.Single().Here, others.Muscles.Single().Reason));
        Assert.Equal(["leg-press"], others.Muscles.Single().Ids);
    }

    [Fact]
    public void Stations_and_circuits_never_give_way_and_runs_count_nothing()
    {
        var stations = Workout("Stations",
            new PlanExercise("sled-push", 4, null, null, null, 0, Metres: 50, Format: BlockFormats.ForTime),
            new PlanExercise("sandbag-lunge", 4, null, null, null, 0, Metres: 20, Superset: true),
            new PlanExercise("wall-ball", 4, 20, 20, null, 0, Superset: true));
        var runs = Workout("Runs", new PlanExercise("run", 6, null, null, null, 90, Metres: 1000));
        var hyrox = new AcrossPlan(Guid.NewGuid(), 2, [stations, runs], Experience.Some, null);

        var across = Give(hyrox, new() { ["quads"] = 9 });
        Assert.Empty(across.Off);
        var quads = across.Muscles.Single(row => row.Muscle == "quads");
        Assert.Equal((12m, 12m, AcrossReasons.Stations), (quads.Before, quads.Here, quads.Reason));
        Assert.Equal(["sled-push", "sandbag-lunge", "wall-ball"], quads.Ids);

        // A plan of runs alone counts no sets: there's nothing to give way.
        Assert.Null(SetsAcross.GiveWay(new AcrossPlan(Guid.NewGuid(), 3, [runs], null, null), [MainId], new Dictionary<string, decimal> { ["quads"] = 20 }, Library));
    }

    [Fact]
    public void The_main_plan_gives_nothing_and_each_plan_gives_way_to_the_ones_before_it()
    {
        // Main: 8 sets of squats once a week. Then two plans of Lower alone, once a week.
        var main = new AcrossPlan(MainId, 1, [Workout("Squats", Lift("barbell-squat", 8))], Experience.Some, null);
        AcrossPlan Legs() => new(Guid.NewGuid(), 1, [Workout("Lower", Lift("barbell-squat", 3), Lift("leg-press", 3), Lift("leg-extensions", 3))], Experience.Some, null);
        var second = Legs();
        var third = Legs();
        var runs = new AcrossPlan(Guid.NewGuid(), 3, [Workout("Run", new PlanExercise("run", 1, null, null, null, 0, Metres: 5000))], null, null);

        var all = SetsAcross.All([main, runs, second, third], Library);
        Assert.False(all.ContainsKey(main.Id));
        Assert.False(all.ContainsKey(runs.Id));

        // 8 + 9 is 17: the second plan's extensions go out, and 14 is at the top, not over it.
        var two = all[second.Id];
        Assert.Equal([main.Id, runs.Id], two.With);
        Assert.Equal([new AcrossOff(second.Workouts[0].Id, "leg-extensions", 3, "quads")], two.Off);
        Assert.Null(two.Muscles.Single().Reason);

        // The third counts the main plan's 8 and the second's 6, after it gave way.
        var three = all[third.Id];
        Assert.Equal([main.Id, runs.Id, second.Id], three.With);
        Assert.Equal((9m, 6m, 14m, AcrossReasons.Keep), (three.Muscles.Single().Before, three.Muscles.Single().Here, three.Muscles.Single().There, three.Muscles.Single().Reason));

        // Alone, or with only runs before it, a plan has nothing to give way to.
        Assert.Empty(SetsAcross.All([second], Library));
        Assert.Empty(SetsAcross.All([runs, second], Library));
    }

    [Fact]
    public void Aims_come_from_the_shared_numbers()
    {
        Assert.Equal(new VolumeTarget(8, 10), MuscleVolume.TargetFor(Experience.New));
        Assert.Equal(new VolumeTarget(10, 14), MuscleVolume.TargetFor(null));
        Assert.Equal(new VolumeTarget(14, 18), MuscleVolume.TargetFor(Experience.Experienced));
        var wider = new VolumeSettings(new Dictionary<string, VolumeTarget> { [Experience.Some] = new(12, 20) });
        Assert.Equal(new VolumeTarget(12, 20), MuscleVolume.TargetFor("unknown", wider));
    }
}

[Collection(ApiCollection.Name)]
public sealed class SetsAcrossEndpointTests(ApiFactory factory)
{
    private static readonly DateTimeOffset Start = new(2026, 12, 16, 12, 0, 0, TimeSpan.Zero);

    private static async Task<JsonElement> Json(HttpResponseMessage response, HttpStatusCode expected)
    {
        Assert.Equal(expected, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static JsonElement PlanOf(JsonElement all, string kind) =>
        all.GetProperty("plans").EnumerateArray().Single(plan => plan.GetProperty("kind").GetString() == kind);

    private static bool HasAcross(JsonElement plan) => plan.TryGetProperty("across", out var across) && across.ValueKind == JsonValueKind.Object;

    [Fact]
    public async Task The_plan_that_gives_way_carries_its_cuts_and_nothing_is_stored()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("sets-across"));
        await Json(await client.PutAsJsonAsync("/api/plan", new
        {
            goal = "muscle",
            weekdays = new[] { 0, 1, 3, 4 },
            minutes = 60,
            experience = "some",
            equipment = new[] { "gym" },
            goEasy = Array.Empty<string>(),
            timeZone = "UTC",
        }), HttpStatusCode.Created);
        factory.Clock.UtcNow = Start.AddDays(1);
        var hyrox = await Json(await client.PostAsJsonAsync("/api/plans/library/hyrox-3", new { weekdays = new[] { 2, 5, 6 } }), HttpStatusCode.Created);

        // The gym plan started first, so it's main: Hyrox gives way to it.
        var first = await client.GetFromJsonAsync<JsonElement>("/api/plan");
        Assert.False(HasAcross(PlanOf(first, "gym")));
        Assert.True(HasAcross(PlanOf(first, "hybrid")));

        // Hyrox made main: the gym plan gives way to it, quads first.
        var all = await Json(await client.PutAsJsonAsync("/api/plan/main", new { planId = hyrox.GetProperty("id").GetGuid() }), HttpStatusCode.OK);
        var gym = PlanOf(all, "gym");
        Assert.False(HasAcross(PlanOf(all, "hybrid")));
        Assert.True(HasAcross(gym));
        var across = gym.GetProperty("across");
        Assert.Equal([hyrox.GetProperty("id").GetGuid()], across.GetProperty("with").EnumerateArray().Select(item => item.GetGuid()).ToArray());
        Assert.Equal(14, across.GetProperty("aim").GetProperty("high").GetInt32());
        Assert.Contains(across.GetProperty("muscles").EnumerateArray(), row => row.GetProperty("muscle").GetString() == "quads");
        var off = across.GetProperty("off").EnumerateArray().ToList();
        Assert.NotEmpty(off);
        // Never a workout's first lift; the plan's own sets are as they were.
        var workouts = gym.GetProperty("workouts").EnumerateArray().ToDictionary(item => item.GetProperty("id").GetGuid());
        foreach (var item in off)
        {
            var exercises = workouts[item.GetProperty("workout").GetGuid()].GetProperty("exercises").EnumerateArray().ToList();
            var at = exercises.FindIndex(exercise => exercise.GetProperty("exerciseId").GetString() == item.GetProperty("exerciseId").GetString());
            Assert.True(at > 0);
            Assert.True(item.GetProperty("sets").GetInt32() <= exercises[at].GetProperty("sets").GetInt32());
        }

        // Read again, the same: nothing was stored. The gym plan made main again gets its sets back.
        Assert.Equal(across.GetRawText(), PlanOf(await client.GetFromJsonAsync<JsonElement>("/api/plan"), "gym").GetProperty("across").GetRawText());
        var back = await Json(await client.PutAsJsonAsync("/api/plan/main", new { planId = gym.GetProperty("id").GetGuid() }), HttpStatusCode.OK);
        Assert.False(HasAcross(PlanOf(back, "gym")));
        Assert.True(HasAcross(PlanOf(back, "hybrid")));
    }
}
