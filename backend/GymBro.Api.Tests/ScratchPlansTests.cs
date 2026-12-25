using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>Cardio and Mobility plans, made from scratch (docs/training.md, Cardio and Mobility plans).</summary>
[Collection(ApiCollection.Name)]
public sealed class ScratchPlansTests(ApiFactory factory)
{
    private static readonly DateTimeOffset Start = new(2026, 12, 12, 12, 0, 0, TimeSpan.Zero);

    private static object Gym(int[] weekdays, bool? add = null, string? kind = null, string? split = null) => new
    {
        goal = "muscle",
        weekdays,
        minutes = 60,
        experience = "some",
        equipment = new[] { "gym" },
        goEasy = Array.Empty<string>(),
        timeZone = "UTC",
        add,
        kind,
        split,
    };

    private static object Scratch(string kind, int[] weekdays, object[] workouts, string? name = null, string? log = null, Guid? planId = null) => new
    {
        kind,
        name,
        log,
        weekdays,
        workouts,
        planId,
        add = planId is null ? true : (bool?)null,
        timeZone = "UTC",
    };

    private static async Task<JsonElement> Put(HttpClient client, object body, HttpStatusCode expected)
    {
        var response = await client.PutAsJsonAsync("/api/plan", body);
        Assert.Equal(expected, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static async Task<JsonElement[]> Plans(HttpClient client) =>
        [.. (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans").EnumerateArray()];

    private static Guid Id(JsonElement plan) => plan.GetProperty("id").GetGuid();

    [Fact]
    public async Task A_cardio_plan_is_a_name_days_and_a_workout_a_day_beside_the_gym_plan()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("scratch-cardio"));
        var gym = await Put(client, Gym([0, 2, 4]), HttpStatusCode.Created);
        var cardio = await Put(client, Scratch(PlanKinds.Cardio, [3, 6], [new { name = "Run", minutes = 45 }, new { name = " Long  run ", minutes = 75 }]), HttpStatusCode.Created);

        Assert.Equal(PlanKinds.Cardio, cardio.GetProperty("kind").GetString());
        Assert.Equal(JsonValueKind.Null, cardio.GetProperty("name").ValueKind);
        Assert.Equal(PlanLogs.Session, cardio.GetProperty("log").GetString());
        Assert.Equal(PlanSources.Own, cardio.GetProperty("source").GetString());
        Assert.False(cardio.GetProperty("lighterWeek").GetBoolean());
        Assert.False(cardio.GetProperty("easeIn").GetBoolean());
        Assert.Equal(60, cardio.GetProperty("minutes").GetInt32());
        var workouts = cardio.GetProperty("workouts").EnumerateArray().ToArray();
        Assert.Equal(["Run", "Long run"], workouts.Select(item => item.GetProperty("name").GetString()));
        Assert.Equal([45, 75], workouts.Select(item => item.GetProperty("sessionMinutes").GetInt32()));
        Assert.Equal([45, 75], workouts.Select(item => item.GetProperty("minutes").GetInt32()));
        Assert.All(workouts, item => Assert.Equal(0, item.GetProperty("exercises").GetArrayLength()));

        // It runs beside the gym plan, listed after it.
        Assert.Equal([Id(gym), Id(cardio)], (await Plans(client)).Select(Id));

        // Edit plan: a kept workout keeps its id, a new day gets a new one, and the name is its own.
        var kept = workouts[0].GetProperty("id").GetGuid();
        var edited = await Put(client, Scratch(PlanKinds.Cardio, [1, 3, 6], [
            new { name = "Swim", minutes = 30 },
            new { id = (Guid?)kept, name = "Run", minutes = 50 },
            new { name = "Long run", minutes = 90 },
        ], name: "Half marathon", planId: Id(cardio)), HttpStatusCode.OK);
        Assert.Equal(Id(cardio), Id(edited));
        Assert.Equal("Half marathon", edited.GetProperty("name").GetString());
        var after = edited.GetProperty("workouts").EnumerateArray().ToArray();
        Assert.Equal(kept, after[1].GetProperty("id").GetGuid());
        Assert.Equal(50, after[1].GetProperty("sessionMinutes").GetInt32());
        Assert.NotEqual(kept, after[0].GetProperty("id").GetGuid());
        Assert.Equal(2, edited.GetProperty("version").GetInt32());

        // A second Cardio plan takes over from the first; the gym plan carries on.
        var next = await Put(client, Scratch(PlanKinds.Cardio, [5], [new { name = "Ride", minutes = 120 }]), HttpStatusCode.Created);
        Assert.Equal([Id(gym), Id(next)], (await Plans(client)).Select(Id));
        var past = Assert.Single((await client.GetFromJsonAsync<JsonElement>("/api/plans/past")).EnumerateArray());
        Assert.Equal(Id(cardio), Id(past));
        Assert.Equal("replaced", past.GetProperty("endReason").GetString());
    }

    [Fact]
    public async Task A_workout_removed_from_a_cardio_plan_keeps_its_place_in_the_sequence()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("scratch-removed"));
        var plan = await Put(client, Scratch(PlanKinds.Cardio, [1, 3, 6], [new { name = "Run", minutes = 45 }, new { name = "Ride", minutes = 60 }, new { name = "Swim", minutes = 30 }]), HttpStatusCode.Created);
        var ids = plan.GetProperty("workouts").EnumerateArray().Select(Id).ToArray();
        for (var position = 0; position < 3; position++)
        {
            Assert.True((await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new { date = "2026-12-12", timeZone = "UTC", status = "done", planWorkoutId = ids[position], sequencePosition = position })).IsSuccessStatusCode);
        }

        var fewer = await Put(client, Scratch(PlanKinds.Cardio, [1, 3], [new { id = ids[0], name = "Run", minutes = 45 }, new { id = ids[1], name = "Ride", minutes = 60 }], planId: Id(plan)), HttpStatusCode.OK);

        Assert.Equal(2, fewer.GetProperty("lastPosition").GetInt32());
    }

    [Theory]
    // Ride is the last one done.
    [InlineData("Ride,Run,Swim", "Run")]
    [InlineData("Run,Ride,Row,Swim", "Row")]
    [InlineData("Run,Swim", "Swim")]
    [InlineData("Swim,Run", "Swim")]
    public async Task The_turn_goes_on_after_the_latest_workout_still_in_the_plan(string list, string next)
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("scratch-turn"));
        string[] names = ["Run", "Ride", "Swim"];
        var plan = await Put(client, Scratch(PlanKinds.Cardio, [1, 3, 6], [.. names.Select(name => new { name, minutes = 45 })]), HttpStatusCode.Created);
        var ids = plan.GetProperty("workouts").EnumerateArray().ToDictionary(item => item.GetProperty("name").GetString()!, Id);
        for (var position = 0; position < 5; position++)
        {
            Assert.True((await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new { date = "2026-12-12", timeZone = "UTC", status = "done", planWorkoutId = ids[names[position % 3]], sequencePosition = position })).IsSuccessStatusCode);
        }

        var workouts = list.Split(',').Select(name => new { id = ids.TryGetValue(name, out var id) ? id : (Guid?)null, name, minutes = 45 }).ToArray();
        var changed = await Put(client, Scratch(PlanKinds.Cardio, [.. Enumerable.Range(0, workouts.Length)], workouts, planId: Id(plan)), HttpStatusCode.OK);

        Assert.Equal(next, UpNext(changed));
    }

    [Theory]
    // Swim is the last one done, and taken off. The new one is after it, before it, or the list doesn't say where it stood.
    [InlineData("Run,Ride,Swim gone,Row", "Row")]
    [InlineData("Run,Ride,Row,Swim gone", "Run")]
    [InlineData("Run,Ride,Row", "Run")]
    // Just the one taken off, and one that was never in the plan.
    [InlineData("Run,Swim gone,Ride", "Ride")]
    [InlineData("Run,Ride,Climb gone,Row", "Run")]
    public async Task A_workout_taken_off_keeps_the_turn_the_list_gives_it(string list, string next)
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("scratch-gone"));
        string[] names = ["Run", "Ride", "Swim"];
        var plan = await Put(client, Scratch(PlanKinds.Cardio, [1, 3, 6], [.. names.Select(name => new { name, minutes = 45 })]), HttpStatusCode.Created);
        var ids = plan.GetProperty("workouts").EnumerateArray().ToDictionary(item => item.GetProperty("name").GetString()!, Id);
        for (var position = 0; position < 3; position++)
        {
            Assert.True((await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new { date = "2026-12-12", timeZone = "UTC", status = "done", planWorkoutId = ids[names[position]], sequencePosition = position })).IsSuccessStatusCode);
        }

        var rows = list.Split(',').Select(item => (Name: item.Replace(" gone", ""), Gone: item.EndsWith(" gone"))).ToArray();
        var workouts = rows.Select(row => row.Gone
            ? (object)new { id = ids.GetValueOrDefault(row.Name, Guid.NewGuid()), gone = true }
            : new { id = ids.TryGetValue(row.Name, out var id) ? id : (Guid?)null, name = row.Name, minutes = 45 }).ToArray();
        var changed = await Put(client, Scratch(PlanKinds.Cardio, [.. Enumerable.Range(0, rows.Count(row => !row.Gone))], workouts, planId: Id(plan)), HttpStatusCode.OK);

        Assert.Equal(rows.Where(row => !row.Gone).Select(row => row.Name), changed.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("name").GetString()));
        Assert.Equal(next, UpNext(changed));
    }

    /// <summary>The name of the workout Up next shows.</summary>
    private static string UpNext(JsonElement plan) =>
        plan.GetProperty("workouts").EnumerateArray().Single(item => Id(item) == TestData.UpNext(plan).Workout).GetProperty("name").GetString()!;

    [Theory]
    // C and D swapped, D done in C's place: C is still to come, in D's.
    [InlineData("A,B,D for C", "D", "C,A,B")]
    [InlineData("A,B,D for C", null, "C,A,B,C,D")]
    // B and C swapped, C done in B's place: B was still to come, in C's.
    [InlineData("A,C for B", "B", "D,A,C")]
    [InlineData("A,C for B", null, "B,D,A,B,C")]
    // A and C swapped and both done: dropping two reads neither again.
    [InlineData("C for A,B,A for C", "C,D", "A,B,A")]
    // A and D swapped, D done: A is still to come, in D's turn.
    [InlineData("D for A", "D", "B,C,A,A,B")]
    public async Task The_other_half_of_a_swap_comes_in_its_place(string done, string? drop, string comes)
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("scratch-swap"));
        string[] names = ["A", "B", "C", "D"];
        var plan = await Put(client, Scratch(PlanKinds.Cardio, [0, 1, 3, 4], [.. names.Select(name => new { name, minutes = 45 })]), HttpStatusCode.Created);
        var ids = plan.GetProperty("workouts").EnumerateArray().ToDictionary(item => item.GetProperty("name").GetString()!, Id);
        var position = 0;
        async Task Do(Guid workout, Guid turn) => Assert.True((await client.PutAsJsonAsync(
            $"/api/workouts/{Guid.NewGuid()}",
            new { date = "2026-12-12", timeZone = "UTC", status = "done", planWorkoutId = workout, planTurnId = turn, sequencePosition = position++ })).IsSuccessStatusCode);
        foreach (var parts in done.Split(',').Select(item => item.Split(" for ")))
        {
            await Do(ids[parts[0]], ids[parts[^1]]);
        }

        if (drop is not null)
        {
            var left = names.Except(drop.Split(',')).ToArray();
            await Put(client, Scratch(PlanKinds.Cardio, [.. Enumerable.Range(0, left.Length)], [.. left.Select(name => new { id = ids[name], name, minutes = 45 })], planId: Id(plan)), HttpStatusCode.OK);
        }

        var went = new List<string>();
        foreach (var _ in comes.Split(','))
        {
            var (workout, turn) = TestData.UpNext((await Plans(client)).Single());
            went.Add(ids.Single(item => item.Value == workout).Key);
            await Do(workout, turn);
        }

        Assert.Equal(comes, string.Join(",", went));
    }

    /// <summary>A Cardio plan's save as the setup sends it, with the weekday its first workout is shown on.</summary>
    private static object Dated(int[] weekdays, object[] workouts, int? firstDay, Guid? planId = null, string? name = null, string? log = null) => new
    {
        kind = PlanKinds.Cardio,
        name,
        log,
        weekdays,
        workouts,
        planId,
        add = planId is null ? true : (bool?)null,
        firstDay,
        timeZone = "UTC",
    };

    private static async Task<int?> FirstDay(HttpClient client, Guid planId)
    {
        var day = (await client.GetFromJsonAsync<JsonElement>($"/api/plans/{planId}/history")).GetProperty("firstDay");
        return day.ValueKind == JsonValueKind.Null ? null : day.GetInt32();
    }

    private static string Names(JsonElement plan) => string.Join(", ", plan.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("name").GetString()));

    private static Guid[] WorkoutIds(JsonElement plan) => [.. plan.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid())];

    [Fact]
    public async Task Used_again_a_plan_opens_with_the_workout_asked_for_and_each_keeps_its_day()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("scratch-again"));
        async Task<JsonElement> EndAndUse(JsonElement plan, Guid? first, HttpStatusCode expected = HttpStatusCode.Created)
        {
            await client.DeleteAsync($"/api/plan?planId={Id(plan)}");
            var used = await client.PostAsync($"/api/plans/{Id(plan)}/again{(first is null ? "" : $"?first={first}")}", null);
            Assert.Equal(expected, used.StatusCode);
            return await used.Content.ReadFromJsonAsync<JsonElement>();
        }

        var plan = await Put(client, Dated([1, 3, 6], [new { name = "Run", minutes = 45 }, new { name = "Tempo", minutes = 40 }, new { name = "Long run", minutes = 90 }], 1), HttpStatusCode.Created);
        Assert.Equal(1, await FirstDay(client, Id(plan)));

        var second = await EndAndUse(plan, WorkoutIds(plan)[2]);
        Assert.Equal("Long run, Run, Tempo", Names(second));
        Assert.Equal(6, await FirstDay(client, Id(second)));
        Assert.Empty(WorkoutIds(second).Intersect(WorkoutIds(plan)));

        // Used again itself, it still has the days; with none asked for it goes in the order it had.
        var third = await EndAndUse(second, null);
        Assert.Equal("Long run, Run, Tempo", Names(third));
        Assert.Equal(6, await FirstDay(client, Id(third)));
        var fourth = await EndAndUse(third, WorkoutIds(third)[2]);
        Assert.Equal("Tempo, Long run, Run", Names(fourth));
        Assert.Equal(3, await FirstDay(client, Id(fourth)));

        // Only one of its own workouts, and only when they have their days.
        Assert.Equal(ScratchPlans.BadFirst, (await EndAndUse(fourth, WorkoutIds(plan)[0], HttpStatusCode.BadRequest)).GetProperty("error").GetString());
        var ordered = await Put(client, Dated([3, 6], [new { name = "Run", minutes = 45 }, new { name = "Long run", minutes = 90 }], null), HttpStatusCode.Created);
        await EndAndUse(ordered, WorkoutIds(ordered)[1], HttpStatusCode.BadRequest);
        var same = await EndAndUse(ordered, null);
        Assert.Equal("Run, Long run", Names(same));
        Assert.Null(await FirstDay(client, Id(same)));
    }

    /// <summary>Run on Thursday and Long run on Sunday, saved again once missed days show the first one on Sunday.</summary>
    [Theory]
    [InlineData("3 6", "Run, Long run", 3)] // Only its name, log and usual times: the days stay as they were set.
    [InlineData("3 6", "Easy run, Long run", 3)] // A new name on a workout moves none.
    [InlineData("3 6", "Long run, Run", 6)] // Named the other way round: each day has its workout by hand.
    [InlineData("3 6", "Long run, Easy run", 6)] // One of them takes the other's name.
    [InlineData("3 6", "Run, -Long run, Ride", 6)] // One off and one on.
    [InlineData("2 6", "Run, Long run", 6)] // Other days.
    public async Task A_plan_keeps_the_days_its_workouts_were_last_put_on(string days, string names, int expected)
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("scratch-days"));
        var plan = await Put(client, Dated([3, 6], [new { name = "Run", minutes = 45 }, new { name = "Long run", minutes = 90 }], 3), HttpStatusCode.Created);
        var ids = new Queue<Guid>(WorkoutIds(plan));
        object Row(string name) => name[0] == '-'
            ? new { id = (Guid?)ids.Dequeue(), gone = true }
            : new { id = ids.TryDequeue(out var id) ? id : (Guid?)null, name, minutes = 50 };
        object Save(int? firstDay) => Dated([.. days.Split(' ').Select(int.Parse)], [.. names.Split(", ").Select(Row)], firstDay, Id(plan), "Half marathon", PlanLogs.Sets);

        await Put(client, Save(6), HttpStatusCode.OK);
        Assert.Equal(expected, await FirstDay(client, Id(plan)));
    }

    [Fact]
    public async Task The_first_workout_is_on_one_of_the_plans_days()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("scratch-first-day"));
        object[] runs = [new { name = "Run", minutes = 45 }, new { name = "Long run", minutes = 90 }];
        Assert.Equal(ScratchPlans.BadFirstDay, (await Put(client, Dated([3, 6], runs, 4), HttpStatusCode.BadRequest)).GetProperty("error").GetString());

        // An app from before it says none, so a change of days leaves only the order.
        var plan = await Put(client, Dated([3, 6], runs, 3), HttpStatusCode.Created);
        await Put(client, Dated([2, 6], runs, null, Id(plan)), HttpStatusCode.OK);
        Assert.Null(await FirstDay(client, Id(plan)));
    }

    [Fact]
    public async Task A_mobility_plan_on_every_set_starts_with_whole_body_holds_fitted_to_its_time()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("scratch-mobility"));
        var plan = await Put(client, Scratch(PlanKinds.Mobility, [2, 6], [new { name = "Full body", minutes = 20 }, new { name = "Hips", minutes = 10 }], log: PlanLogs.Sets), HttpStatusCode.Created);
        var workouts = plan.GetProperty("workouts").EnumerateArray().ToArray();
        // 45 s holds and 15 s between: 20 in 20 minutes, 10 in 10.
        Assert.Equal(20, workouts[0].GetProperty("exercises").GetArrayLength());
        Assert.Equal(10, workouts[1].GetProperty("exercises").GetArrayLength());
        Assert.All(workouts[0].GetProperty("exercises").EnumerateArray(), item => Assert.Equal(45, item.GetProperty("seconds").GetInt32()));
        Assert.Equal(20, workouts[0].GetProperty("minutes").GetInt32());

        // Just the session: no holds for a new workout, and the ones made are kept.
        var session = await Put(client, Scratch(PlanKinds.Mobility, [2, 4, 6], [
            new { id = (Guid?)workouts[0].GetProperty("id").GetGuid(), name = "Full body", minutes = 20 },
            new { id = (Guid?)null, name = "Yoga", minutes = 30 },
            new { id = (Guid?)workouts[1].GetProperty("id").GetGuid(), name = "Hips", minutes = 10 },
        ], log: PlanLogs.Session, planId: Id(plan)), HttpStatusCode.OK);
        var now = session.GetProperty("workouts").EnumerateArray().ToArray();
        Assert.Equal([20, 0, 10], now.Select(item => item.GetProperty("exercises").GetArrayLength()));

        // A workout can be saved with no exercises in a Mobility plan, taking its usual time.
        var yoga = now[1].GetProperty("id").GetGuid();
        var edit = await client.PutAsJsonAsync($"/api/plan/workouts/{yoga}", new { exercises = Array.Empty<object>(), name = "Yin yoga", sessionMinutes = 40 });
        Assert.Equal(HttpStatusCode.OK, edit.StatusCode);
        var yin = (await edit.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("workouts")[1];
        Assert.Equal("Yin yoga", yin.GetProperty("name").GetString());
        Assert.Equal(40, yin.GetProperty("minutes").GetInt32());
    }

    [Fact]
    public async Task Your_own_takes_the_kind_asked_for_and_scratch_plans_check_what_they_get()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("scratch-checks"));
        var gym = await Put(client, Gym([0, 2, 4]), HttpStatusCode.Created);

        // Add a plan → Hybrid → Start from scratch: Your own, as a Hybrid plan beside the gym one.
        var hybrid = await Put(client, Gym([1, 5], add: true, kind: PlanKinds.Hybrid, split: Splits.Custom), HttpStatusCode.Created);
        Assert.Equal(PlanKinds.Hybrid, hybrid.GetProperty("kind").GetString());
        Assert.Equal([Id(gym), Id(hybrid)], (await Plans(client)).Select(Id));

        // A Cardio plan only changes from its own setup, and stays Cardio.
        var cardio = await Put(client, Scratch(PlanKinds.Cardio, [3], [new { name = "Run", minutes = 45 }]), HttpStatusCode.Created);
        var gymAnswers = new { goal = "muscle", weekdays = new[] { 3 }, minutes = 60, experience = "some", equipment = new[] { "gym" }, timeZone = "UTC", planId = Id(cardio) };
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync("/api/plan", gymAnswers)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync("/api/plan", Scratch(PlanKinds.Mobility, [3], [new { name = "Stretch", minutes = 20 }], planId: Id(cardio)))).StatusCode);

        // A workout a day, each named, 5 to 600 minutes; a name up to 30 characters; sets or session.
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync("/api/plan", Scratch(PlanKinds.Cardio, [3, 6], [new { name = "Run", minutes = 45 }]))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync("/api/plan", Scratch(PlanKinds.Cardio, [3], [new { name = " ", minutes = 45 }]))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync("/api/plan", Scratch(PlanKinds.Cardio, [3], [new { name = "Run", minutes = 4 }]))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync("/api/plan", Scratch(PlanKinds.Cardio, [3], [new { name = "Run", minutes = 45 }], name: new string('x', 31)))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync("/api/plan", Scratch(PlanKinds.Cardio, [3], [new { name = "Run", minutes = 45 }], log: "laps"))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync("/api/plan", Scratch(PlanKinds.Cardio, [], []))).StatusCode);

        // A gym plan's workout still needs an exercise.
        var gymWorkout = gym.GetProperty("workouts")[0].GetProperty("id").GetGuid();
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync($"/api/plan/workouts/{gymWorkout}", new { exercises = Array.Empty<object>() })).StatusCode);
    }

    [Fact]
    public void Session_holds_fit_the_time_and_go_easy_areas()
    {
        var library = ExerciseCatalog.Current;
        var short10 = Mobility.Session(10, Experience.Some, [], library);
        Assert.Equal(10, short10.Count);
        Assert.Equal(short10.Count, short10.Select(item => item.ExerciseId).Distinct().Count());

        // An hour holds each of the whole-body list about three times.
        var hour = Mobility.Session(60, Experience.Some, [], library);
        Assert.All(hour, item => Assert.Equal(3, item.Sets));
        Assert.All(hour, item => Assert.NotNull(library.Find(item.ExerciseId)));

        // New to training: 30 s holds, so more of them.
        Assert.Equal(13, Mobility.Session(10, Experience.New, [], library).Count);
        Assert.All(Mobility.Session(10, Experience.New, [], library), item => Assert.Equal(30, item.Seconds));

        // Going easy on the shoulders leaves out the stretches that load them.
        var easy = Mobility.Session(60, Experience.Some, [Joints.Shoulders], library);
        Assert.DoesNotContain(easy, item => item.ExerciseId is "chest-and-front-of-shoulder-stretch" or "triceps-stretch");
    }
}
