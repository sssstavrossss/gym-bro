using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;
using Xunit.Abstractions;

namespace GymBro.Api.Tests;

/// <summary>The plan library: written plans, fitted to Your training (docs/training.md → The plan library).</summary>
public sealed class PlanLibraryTests(ITestOutputHelper output)
{
    private static readonly ExerciseLibrary Library = ExerciseCatalog.Current;
    private static readonly LifeSettings Settings = TrainingNumbers.Current.Life;

    private static readonly TrainingSettings FullGym = new(60, Experience.Some, [EquipmentPresets.Gym], [], false, false);
    private static readonly TrainingSettings HomeKnees = new(45, Experience.Some, [EquipmentPresets.Home], [Joints.Knees], false, false);

    private static WrittenPlan Plan(string id) => PlanLibrary.Find(id) ?? throw new InvalidOperationException(id);

    private static LibraryFit Fit(string id, TrainingSettings you) => PlanLibrary.Fit(Plan(id), you, Library, Settings);

    private static string Line(LibraryFit fit) => string.Join(" · ", fit.Changes.Select(change => $"{change.From ?? change.Workout} -> {change.To ?? "out"} ({change.Why})"));

    [Fact]
    public void Every_plan_is_written_soundly_with_exercises_from_the_library()
    {
        Assert.Equal(10, PlanLibrary.Plans.Count);
        Assert.Equal(PlanLibrary.Plans.Count, PlanLibrary.Plans.Select(plan => plan.Id).Distinct().Count());
        foreach (var plan in PlanLibrary.Plans)
        {
            Assert.Contains(plan.Kind, PlanKinds.All);
            Assert.Contains(plan.Goal, PlanGoals.All);
            Assert.Contains(plan.Level, Experience.All);
            Assert.Equal(plan.Days, plan.Sample.Count);
            Assert.All(plan.Sample, day => Assert.InRange(day, 0, 6));
            Assert.NotEmpty(plan.Workouts);
            Assert.False(string.IsNullOrWhiteSpace(plan.For));
            Assert.False(string.IsNullOrWhiteSpace(plan.How));
            Assert.Equal(plan.Kind == PlanKinds.Cardio, plan.Weeks is { Count: > 0 });
            Assert.All(plan.Priorities ?? [], priority => Assert.NotNull(Priorities.Check([priority]).Picks));
            foreach (var workout in plan.Workouts)
            {
                Assert.Equal(plan.Kind == PlanKinds.Cardio, workout.Exercises.Count == 0);
                Assert.False(workout.Exercises.FirstOrDefault()?.Superset ?? false);
                foreach (var item in workout.Exercises)
                {
                    Assert.True(Library.Find(item.Id) is not null, $"{plan.Id}: {item.Id} isn't in the library");
                    Assert.Equal(1, (item.Reps is null ? 0 : 1) + (item.Seconds is null ? 0 : 1) + (item.Metres is null ? 0 : 1));
                    Assert.True(item.Reps is null || (item.Reps.Length == 2 && item.Reps[0] <= item.Reps[1]), $"{plan.Id}: {item.Id} reps");
                    Assert.True(item.Format is null || BlockFormats.All.Contains(item.Format), $"{plan.Id}: {item.Id} format");
                }
            }
        }
    }

    [Fact]
    public void Written_workouts_take_about_the_time_each_plan_is_written_for()
    {
        foreach (var plan in PlanLibrary.Plans.Where(plan => !PlanKinds.Scratch(plan.Kind)))
        {
            var minutes = PlanLibrary.Written(plan, Library).Select(item => item.Minutes).ToList();
            output.WriteLine($"{plan.Id} ({plan.Minutes}): {string.Join(", ", minutes)}");
            Assert.All(minutes, item => Assert.True(item <= plan.Minutes, $"{plan.Id}: {item} min is over {plan.Minutes}"));
            Assert.True(minutes.Max() >= plan.Minutes - 5, $"{plan.Id}: its longest is {minutes.Max()} min, written for {plan.Minutes}");
        }
    }

    [Fact]
    public void A_full_gym_and_an_hour_change_nothing()
    {
        foreach (var plan in PlanLibrary.Plans)
        {
            var fit = PlanLibrary.Fit(plan, FullGym, Library, Settings);
            Assert.True(fit.Changes.Count == 0, $"{plan.Id}: {Line(fit)}");
            Assert.Empty(fit.Poor);
            Assert.Equal(PlanLibrary.Written(plan, Library).Select(item => item.Exercises), fit.Workouts.Select(item => item.Exercises));
        }
    }

    [Fact]
    public void Home_kit_and_sore_knees_swap_what_they_must_and_say_why()
    {
        foreach (var plan in PlanLibrary.Plans.Where(plan => !PlanKinds.Scratch(plan.Kind)))
        {
            var fit = PlanLibrary.Fit(plan, HomeKnees, Library, Settings);
            output.WriteLine($"{plan.Id}: {Line(fit)}");
            var kit = EquipmentPresets.KitOf(HomeKnees.Equipment);
            // A run goes on the bike, whatever the kit, as Sore or hurt does it.
            foreach (var item in fit.Workouts.SelectMany(workout => workout.Exercises).Where(item => item.ExerciseId != Settings.Bike))
            {
                // Nothing left needs kit a home gym hasn't, or loads the knees (a run goes on the bike).
                Assert.True(LifeWorkouts.Fits(Library.Find(item.ExerciseId)!, kit, Settings), $"{plan.Id}: {item.ExerciseId} needs other kit");
                Assert.DoesNotContain(Joints.Knees, LifeWorkouts.Loads(item.ExerciseId));
            }

            foreach (var change in fit.Changes)
            {
                switch (change.Why)
                {
                    case LibraryChanges.Kit:
                        Assert.NotEmpty(change.Need!);
                        Assert.All(change.Need!, need => Assert.DoesNotContain(need, kit));
                        break;
                    case LibraryChanges.Easy:
                        Assert.Equal(Joints.Knees, change.Joint);
                        break;
                    default:
                        Assert.Contains(change.Why, new[] { LibraryChanges.Time, LibraryChanges.Rounds });
                        break;
                }
            }

            Assert.All(fit.Workouts, workout => Assert.True(workout.Minutes <= HomeKnees.Minutes || workout.Exercises.Count <= PlanLibrary.MinKept, $"{plan.Id}: {workout.Name} is {workout.Minutes} min"));
        }

        // A machine's leg press is a knee lift too: it goes for the knees, the cables' pulldown for the kit.
        var first = Fit("first-steps", HomeKnees);
        Assert.Contains(first.Changes, change => change is { From: "leg-press", Why: LibraryChanges.Easy });
        Assert.Contains(first.Changes, change => change is { From: "wide-grip-lat-pulldown", Why: LibraryChanges.Kit } && change.Need!.Contains(Kit.Cable));
    }

    [Fact]
    public void Hyrox_stations_are_done_another_way_with_their_own_work()
    {
        var home = Fit("hyrox-3", FullGym with { Equipment = [EquipmentPresets.Home] });
        output.WriteLine(Line(home));
        var stations = home.Workouts.Single(workout => workout.Name == "Stations").Exercises;
        // The SkiErg and the sled need the gym: mountain climbers and goblet squats, with their own reps.
        var ski = stations[0];
        Assert.Equal(("mountain-climbers", 30, (int?)null, BlockFormats.ForTime, false), (ski.ExerciseId, ski.RepMin!.Value, ski.Metres, ski.Format, ski.Superset));
        var push = stations.Single(item => item.ExerciseId == "goblet-squat");
        Assert.Equal((15, 15, (int?)null, 0, true), (push.RepMin!.Value, push.RepMax!.Value, push.Metres, push.RestSeconds, push.Superset));
        Assert.Contains(home.Changes, change => change is { From: "sled-push", To: "goblet-squat", Why: LibraryChanges.Kit } && change.Need!.SequenceEqual([Kit.Stations]));
        Assert.Empty(home.Poor);

        // Body weight and sore knees leave little of the stations: not a good fit. The runs go on the bike.
        var little = Fit("hyrox-3", FullGym with { Equipment = [EquipmentPresets.Bodyweight], GoEasy = [Joints.Knees] });
        output.WriteLine(Line(little));
        Assert.Contains("Stations", little.Poor);
        Assert.Contains(little.Changes, change => change is { From: "run", To: "bicycling-stationary", Why: LibraryChanges.Easy, Joint: Joints.Knees });
    }

    [Fact]
    public void A_workout_over_your_time_loses_from_the_end_a_pair_whole_and_a_circuit_its_rounds()
    {
        var short_ = Fit("lower-focus", FullGym with { Minutes = 40 });
        output.WriteLine(Line(short_));
        Assert.All(short_.Workouts, workout => Assert.True(workout.Minutes <= 40, $"{workout.Name}: {workout.Minutes}"));
        var lowerA = short_.Workouts.Single(workout => workout.Name == "Lower A");
        Assert.Equal("barbell-hip-thrust", lowerA.Exercises[0].ExerciseId);
        Assert.Contains(short_.Changes, change => change is { Workout: "Lower A", From: "single-leg-glute-bridge", To: null, Why: LibraryChanges.Time });

        // A pair goes whole.
        var pairs = Fit("short-30", FullGym with { Minutes = 20 });
        output.WriteLine(Line(pairs));
        var a = pairs.Workouts.Single(workout => workout.Name == "Pairs A").Exercises;
        Assert.Equal(0, a.Count % 2);
        Assert.All(a.Where((_, index) => index % 2 == 1), item => Assert.True(item.Superset));
        Assert.Contains(pairs.Changes, change => change is { Workout: "Pairs A", From: "plank", Why: LibraryChanges.Time });
        Assert.Contains(pairs.Changes, change => change is { Workout: "Pairs A", From: "side-lateral-raise", Why: LibraryChanges.Time });

        // The stations circuit goes round fewer times.
        var hyrox = Fit("hyrox-3", FullGym with { Minutes = 25 });
        output.WriteLine(Line(hyrox));
        var circuit = hyrox.Workouts.Single(workout => workout.Name == "Stations").Exercises;
        Assert.Equal(6, circuit.Count);
        Assert.Single(circuit.Select(item => item.Sets).Distinct());
        Assert.Contains(hyrox.Changes, change => change is { Workout: "Stations", Why: LibraryChanges.Rounds } && change.Rounds == circuit[0].Sets);
    }

    [Fact]
    public void Mobility_needs_nothing_and_Cardio_runs_go_on_the_bike_for_knees()
    {
        var mobility = Fit("desk-reset", HomeKnees with { Equipment = [EquipmentPresets.Bodyweight] });
        Assert.Empty(mobility.Changes);
        Assert.Equal(10, mobility.Minutes);

        var runs = Fit("10k-base", HomeKnees);
        Assert.Equal(["Easy run on the bike", "Steady run on the bike", "Long run on the bike"], runs.Workouts.Select(workout => workout.Name));
        Assert.All(runs.Changes, change => Assert.Equal((LibraryChanges.Bike, Joints.Knees), (change.Why, change.Joint)));
        Assert.Equal(3, runs.Changes.Count);
        Assert.Empty(Fit("10k-base", FullGym).Changes);

        // A run already on the bike isn't a run: Sore or hurt doesn't put it on the bike again.
        Assert.False(LifeWorkouts.IsRunName("Easy run on the bike", Settings));
        Assert.True(LifeWorkouts.IsRunName("Easy run", Settings));
    }

    [Fact]
    public void Cardio_and_Mobility_get_a_workout_a_day()
    {
        var plan = Plan("10k-base");
        var fit = PlanLibrary.Fit(plan, FullGym, Library, Settings);
        IReadOnlyList<PlanWorkout> For(int[] days) => PlanLibrary.Workouts(plan, fit, PlanLibrary.Answers(plan, FullGym, days, fit.Minutes), Library);

        // Fewer days keep the first and the last (the long run); more come round again from the first.
        Assert.Equal(["Easy run", "Long run"], For([1, 6]).Select(workout => workout.Name));
        var four = For([0, 2, 4, 6]);
        Assert.Equal(["Easy run", "Steady run", "Long run", "Easy run"], four.Select(workout => workout.Name));
        Assert.Equal([30, 30, 50, 30], four.Select(workout => workout.SessionMinutes ?? 0));
        Assert.Equal(4, four.Select(workout => workout.Id).Distinct().Count());
    }

    [Fact]
    public void A_started_plan_grows_with_its_priorities_and_warms_up_as_Your_training_asks()
    {
        var plan = Plan("lower-focus");
        var you = FullGym with { WarmUp = true, Priorities = ["group:chest"] };
        var fit = PlanLibrary.Fit(plan, you, Library, Settings);
        var answers = PlanLibrary.Answers(plan, you, [0, 1, 3, 4], PlanLibrary.Limit(plan, you));
        // Its own priorities, not Your training's.
        Assert.Equal(["muscle:glutes", "muscle:hamstrings"], answers.Priorities);
        Assert.Equal(Splits.Custom, answers.Split);
        var workouts = PlanLibrary.Workouts(plan, fit, answers, Library);
        Assert.All(workouts, workout => Assert.NotEmpty(workout.WarmUp ?? []));
        Assert.All(workouts, workout => Assert.NotEqual(Guid.Empty, workout.Id));
        Assert.Equal(plan.Workouts.Select(workout => workout.Name), workouts.Select(workout => workout.Name));
    }
}

/// <summary>The plan library's endpoints: the list, Use this plan and its Undo.</summary>
[Collection(ApiCollection.Name)]
public sealed class PlanLibraryEndpointTests(ApiFactory factory)
{
    private static readonly DateTimeOffset Start = new(2026, 12, 16, 12, 0, 0, TimeSpan.Zero);

    private static async Task<JsonElement> Library(HttpClient client) => await client.GetFromJsonAsync<JsonElement>("/api/plans/library");

    private static JsonElement Find(JsonElement library, string id) =>
        library.GetProperty("plans").EnumerateArray().Single(plan => plan.GetProperty("id").GetString() == id);

    private static async Task<JsonElement[]> Plans(HttpClient client) =>
        [.. (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans").EnumerateArray()];

    private static Guid Id(JsonElement plan) => plan.GetProperty("id").GetGuid();

    private static async Task<HttpResponseMessage> Use(HttpClient client, string id, int[] weekdays) =>
        await client.PostAsJsonAsync($"/api/plans/library/{id}", new { weekdays });

    [Fact]
    public async Task The_library_is_fitted_to_Your_training()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("library-list"));

        // Before Your training: a full gym and an hour, so nothing changes.
        var library = await Library(client);
        Assert.Equal(10, library.GetProperty("plans").GetArrayLength());
        var first = Find(library, "first-steps");
        Assert.Equal("gym", first.GetProperty("kind").GetString());
        Assert.Equal("sets", first.GetProperty("log").GetString());
        Assert.Empty(first.GetProperty("fit").GetProperty("changes").EnumerateArray());
        Assert.Equal("session", Find(library, "start-running").GetProperty("log").GetString());
        var running = Find(library, "start-running");
        Assert.Equal((9, "10k-base"), (running.GetProperty("weeks").GetInt32(), running.GetProperty("next").GetString()));
        Assert.Equal(9, running.GetProperty("fit").GetProperty("workouts")[0].GetProperty("weeks").GetArrayLength());

        await TestData.PutWeighIn(client, "2026-12-16", """{"kg":83.6,"timeZone":"UTC"}""");
        await TestData.PutProfile(client, TestData.Profile());
        var saved = await client.PutAsJsonAsync("/api/profile/settings", new { training = new { minutes = 45, experience = "some", equipment = new[] { "home" }, goEasy = new[] { "knees" } } });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        first = Find(await Library(client), "first-steps");
        var changes = first.GetProperty("fit").GetProperty("changes").EnumerateArray().ToList();
        Assert.Contains(changes, change => change.GetProperty("from").GetString() == "wide-grip-lat-pulldown" && change.GetProperty("why").GetString() == "kit");
        Assert.Contains(changes, change => change.GetProperty("why").GetString() == "easy" && change.GetProperty("joint").GetString() == "knees");
    }

    [Fact]
    public async Task Use_this_plan_takes_over_from_the_plan_of_its_kind_and_Undo_puts_it_back()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("library-use"));
        var built = await client.PutAsJsonAsync("/api/plan", new { goal = "muscle", weekdays = new[] { 0, 2, 4 }, minutes = 60, experience = "some", equipment = new[] { "gym" }, timeZone = "UTC" });
        Assert.Equal(HttpStatusCode.Created, built.StatusCode);
        var old = await built.Content.ReadFromJsonAsync<JsonElement>();

        factory.Clock.UtcNow = Start.AddMinutes(5);
        var used = await Use(client, "first-steps", [1, 3, 5]);
        Assert.Equal(HttpStatusCode.Created, used.StatusCode);
        var plan = await used.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(("First steps", "gym", "custom", "library", "first-steps"), (
            plan.GetProperty("name").GetString(), plan.GetProperty("kind").GetString(), plan.GetProperty("split").GetString(),
            plan.GetProperty("source").GetString(), plan.GetProperty("library").GetString()));
        Assert.Equal([1, 3, 5], plan.GetProperty("weekdays").EnumerateArray().Select(day => day.GetInt32()));
        Assert.Equal(["Full body A", "Full body B"], plan.GetProperty("workouts").EnumerateArray().Select(workout => workout.GetProperty("name").GetString()));
        Assert.Equal(1, plan.GetProperty("version").GetInt32());
        Assert.Equal([Id(plan)], (await Plans(client)).Select(Id));
        var past = Assert.Single((await client.GetFromJsonAsync<JsonElement>("/api/plans/past")).EnumerateArray());
        Assert.Equal(Id(old), Id(past));

        // Undo: the library plan goes, and the plan it replaced is back as it was, with no "ended" in its history.
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync($"/api/plans/{Id(plan)}/undo", null)).StatusCode);
        var back = Assert.Single(await Plans(client));
        Assert.Equal(Id(old), Id(back));
        Assert.Equal(old.GetProperty("version").GetInt32(), back.GetProperty("version").GetInt32());
        Assert.Empty((await client.GetFromJsonAsync<JsonElement>("/api/plans/past")).EnumerateArray());
        var history = await client.GetFromJsonAsync<JsonElement>($"/api/plans/{Id(old)}/history");
        Assert.DoesNotContain(history.GetProperty("events").EnumerateArray(), item => item.GetProperty("kind").GetString() == "ended");
        Assert.Equal(HttpStatusCode.NotFound, (await client.PostAsync($"/api/plans/{Id(plan)}/undo", null)).StatusCode);

        // A built plan isn't undone this way.
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsync($"/api/plans/{Id(old)}/undo", null)).StatusCode);
    }

    [Fact]
    public async Task A_library_plan_keeps_its_workouts_through_a_change_of_days_and_then_cant_be_undone()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("library-days"));
        var plan = await (await Use(client, "strength-3", [0, 2, 4])).Content.ReadFromJsonAsync<JsonElement>();
        var names = plan.GetProperty("workouts").EnumerateArray().Select(workout => workout.GetProperty("name").GetString()).ToList();

        // Two days: the three workouts still take turns, none dropped, none added.
        var changed = await client.PutAsJsonAsync("/api/plan", new
        {
            planId = Id(plan),
            goal = "strength",
            weekdays = new[] { 1, 4 },
            minutes = 60,
            experience = "some",
            equipment = new[] { "gym" },
            split = "custom",
            timeZone = "UTC",
        });
        Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
        var two = await changed.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(names, two.GetProperty("workouts").EnumerateArray().Select(workout => workout.GetProperty("name").GetString()));
        Assert.Equal("library", two.GetProperty("source").GetString());

        // Changed, it's undone only by ending it.
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsync($"/api/plans/{Id(plan)}/undo", null)).StatusCode);

        // Someone else's isn't found.
        var other = factory.AsUser(TestData.NewUser("library-other"));
        Assert.Equal(HttpStatusCode.NotFound, (await other.PostAsync($"/api/plans/{Id(plan)}/undo", null)).StatusCode);
    }

    [Fact]
    public async Task A_Cardio_plan_from_the_library_logs_the_session_a_workout_a_day()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("library-cardio"));
        Assert.Equal(HttpStatusCode.NotFound, (await Use(client, "no-such-plan", [1])).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Use(client, "10k-base", [])).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Use(client, "10k-base", [7])).StatusCode);

        var plan = await (await Use(client, "10k-base", [1, 3, 6])).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(("cardio", "session", 35, false), (
            plan.GetProperty("kind").GetString(), plan.GetProperty("log").GetString(), plan.GetProperty("minutes").GetInt32(), plan.GetProperty("lighterWeek").GetBoolean()));
        Assert.Equal([30, 30, 50], plan.GetProperty("workouts").EnumerateArray().Select(workout => workout.GetProperty("sessionMinutes").GetInt32()));

        // A Mobility plan beside it, logging its holds.
        var mobility = await (await Use(client, "desk-reset", [0, 1, 2, 3, 4])).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(5, mobility.GetProperty("workouts").GetArrayLength());
        Assert.Equal(5, mobility.GetProperty("workouts")[0].GetProperty("exercises").GetArrayLength());
        Assert.Equal(2, (await Plans(client)).Length);
    }
}
