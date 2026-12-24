using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Data;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>Step E1: plans side by side (docs/training.md → Plans side by side): loads, the main plan and a week's changes.</summary>
[Collection(ApiCollection.Name)]
public sealed class SideBySideTests(ApiFactory factory)
{
    /// <summary>Wednesday 16 December 2026: its week starts on Monday the 14th.</summary>
    private static readonly DateTimeOffset Start = new(2026, 12, 16, 12, 0, 0, TimeSpan.Zero);
    private static readonly DateOnly Monday = new(2026, 12, 14);

    private static readonly SideBySideSettings Settings = TrainingNumbers.Current.SideBySide;

    private static object Answers(string goal, int[] weekdays) => new
    {
        goal,
        weekdays,
        minutes = 60,
        experience = "some",
        equipment = new[] { "gym" },
        goEasy = Array.Empty<string>(),
        timeZone = "UTC",
    };

    private static async Task<JsonElement> Json(HttpResponseMessage response, HttpStatusCode expected)
    {
        Assert.Equal(expected, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static async Task<JsonElement> Plans(HttpClient client) => await client.GetFromJsonAsync<JsonElement>("/api/plan");

    private static JsonElement PlanOf(JsonElement all, string kind) =>
        all.GetProperty("plans").EnumerateArray().Single(plan => plan.GetProperty("kind").GetString() == kind);

    private static Guid Id(JsonElement plan) => plan.GetProperty("id").GetGuid();

    private static JsonElement[] Workouts(JsonElement plan) => [.. plan.GetProperty("workouts").EnumerateArray()];

    /// <summary>Each workout's name with what it counts as, and what it reads as, in the plan's order.</summary>
    private static (string Name, string Load, string Read)[] Loads(JsonElement plan)
    {
        var loads = plan.GetProperty("loads");
        return [.. Workouts(plan).Select(workout =>
        {
            var load = loads.GetProperty(workout.GetProperty("id").GetString()!);
            return (workout.GetProperty("name").GetString()!, load.GetProperty("load").GetString()!, load.GetProperty("read").GetString()!);
        })];
    }

    private static async Task<JsonElement> Library(HttpClient client, string id, int[] weekdays) =>
        await Json(await client.PostAsJsonAsync($"/api/plans/library/{id}", new { weekdays }), HttpStatusCode.Created);

    [Fact]
    public void Workouts_read_as_heavy_legs_a_key_run_or_easy()
    {
        var library = ExerciseCatalog.Current;
        var upperLower = PlanGenerator.Generate(new PlanAnswers(PlanGoals.Muscle, [0, 1, 3, 4], 60, Experience.Some, [EquipmentPresets.Gym], [], false, Splits.UpperLower), library);
        var loads = SideBySide.Loads(PlanKinds.Gym, upperLower, library, Settings);
        Assert.Equal(
            ["none", "legs", "none", "legs"],
            upperLower.Select(item => loads[item.Id].Load).ToArray());
        // The facts behind it: the working sets of squats, hinges and lunges, and which exercises they are.
        var lower = loads[upperLower[1].Id];
        Assert.True(lower.Sets >= Settings.LegsSets);
        Assert.Equal(
            upperLower[1].Exercises.Where(item => SideBySide.LegsWork(item.ExerciseId, library, Settings)).Select(item => item.ExerciseId).Distinct(),
            lower.Legs!);
        Assert.Null(loads[upperLower[0].Id].Legs);

        // A Cardio plan's workouts by name, then repeats, then the plan's longest.
        static PlanWorkout Run(string name, int minutes, params PlanExercise[] exercises) => new(Guid.NewGuid(), name, minutes, exercises, SessionMinutes: minutes);
        var cardio = new[]
        {
            Run("Easy run", 30),
            Run("Steady run", 30),
            Run("Long run", 50),
            Run("Track", 40, new PlanExercise("run", 5, null, null, null, 90, Metres: 1000)),
            Run("Sunday", 60),
        };
        var read = SideBySide.Loads(PlanKinds.Cardio, cardio, library, Settings);
        Assert.Equal(("easy", (string?)"easy"), (read[cardio[0].Id].Load, read[cardio[0].Id].Word));
        Assert.Equal("easy", read[cardio[1].Id].Load);
        Assert.Equal(("key", (string?)"long"), (read[cardio[2].Id].Load, read[cardio[2].Id].Word));
        Assert.Equal(("key", (int?)5, (int?)1000), (read[cardio[3].Id].Load, read[cardio[3].Id].Repeats, read[cardio[3].Id].Metres));
        Assert.True(read[cardio[4].Id].Longest);
        Assert.Equal("key", read[cardio[4].Id].Load);

        // Runs of about the same length have no long one.
        var even = new[] { Run("Monday", 30), Run("Thursday", 35) };
        Assert.All(SideBySide.Loads(PlanKinds.Cardio, even, library, Settings).Values, load => Assert.Equal("easy", load.Load));

        // A Mobility plan is neither, whatever it holds.
        var stretch = new[] { new PlanWorkout(Guid.NewGuid(), "Long hips", 30, [new PlanExercise("barbell-squat", 4, 5, 8, null, 120)]) };
        Assert.Equal("none", SideBySide.Loads(PlanKinds.Mobility, stretch, library, Settings)[stretch[0].Id].Load);

        // Squats, hinges and lunges: the plans' slots, and compound lifts for the legs' main muscles, never cardio.
        Assert.True(SideBySide.LegsWork("barbell-deadlift", library, Settings));
        Assert.True(SideBySide.LegsWork("leg-press", library, Settings));
        Assert.True(SideBySide.LegsWork("wall-ball", library, Settings));
        Assert.False(SideBySide.LegsWork("run", library, Settings));
        Assert.False(SideBySide.LegsWork("leg-extensions", library, Settings));
        Assert.False(SideBySide.LegsWork("barbell-bench-press-medium-grip", library, Settings));
    }

    [Fact]
    public async Task Written_plans_read_their_workouts_and_a_tag_can_be_set_by_hand()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("side-loads"));
        var run = await Library(client, "10k-base", [1, 3, 5]);
        Assert.Equal([("Easy run", "easy", "easy"), ("Steady run", "easy", "easy"), ("Long run", "key", "key")], Loads(run));
        var hyrox = await Library(client, "hyrox-3", [2, 5, 6]);
        Assert.Equal([("Strength", "legs", "legs"), ("Stations", "legs", "legs"), ("Runs", "key", "key")], Loads(hyrox));

        // Steady run set to a key run by hand: a new version, and it reads as easy still.
        var steady = Workouts(run)[1].GetProperty("id").GetGuid();
        var versions = run.GetProperty("version").GetInt32();
        var tagged = await Json(await client.PutAsJsonAsync($"/api/plan/workouts/{steady}/load", new { load = "key" }), HttpStatusCode.OK);
        Assert.Equal(("Steady run", "key", "easy"), Loads(tagged)[1]);
        Assert.Equal(versions + 1, tagged.GetProperty("version").GetInt32());

        // The same again changes nothing; set back to what it reads as, it goes by what it holds again.
        Assert.Equal(versions + 1, (await Json(await client.PutAsJsonAsync($"/api/plan/workouts/{steady}/load", new { load = "key" }), HttpStatusCode.OK)).GetProperty("version").GetInt32());
        var back = await Json(await client.PutAsJsonAsync($"/api/plan/workouts/{steady}/load", new { load = "easy" }), HttpStatusCode.OK);
        Assert.Equal(("Steady run", "easy", "easy"), Loads(back)[1]);
        Assert.False(Workouts(back)[1].TryGetProperty("load", out _));

        // Null clears a tag too; an unknown one is refused; a workout that isn't yours isn't found.
        await client.PutAsJsonAsync($"/api/plan/workouts/{steady}/load", new { load = "key" });
        Assert.Equal("easy", Loads(await Json(await client.PutAsJsonAsync($"/api/plan/workouts/{steady}/load", new { load = (string?)null }), HttpStatusCode.OK))[1].Load);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync($"/api/plan/workouts/{steady}/load", new { load = "heavy" })).StatusCode);
        var stranger = factory.AsUser(TestData.NewUser("side-loads-other"));
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.PutAsJsonAsync($"/api/plan/workouts/{steady}/load", new { load = "key" })).StatusCode);
    }

    [Fact]
    public async Task The_first_plan_started_is_main_until_another_is_made_main()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("side-main"));
        await Json(await client.PutAsJsonAsync("/api/plan", Answers("muscle", [0, 1, 3, 4])), HttpStatusCode.Created);
        factory.Clock.UtcNow = Start.AddDays(1);
        await Library(client, "10k-base", [1, 3, 5]);
        var all = await Plans(client);
        Assert.True(PlanOf(all, "gym").GetProperty("main").GetBoolean());
        Assert.False(PlanOf(all, "cardio").GetProperty("main").GetBoolean());

        // Made main by hand: every running plan comes back.
        var made = await Json(await client.PutAsJsonAsync("/api/plan/main", new { planId = Id(PlanOf(all, "cardio")) }), HttpStatusCode.OK);
        Assert.Equal(2, made.GetProperty("plans").GetArrayLength());
        Assert.True(PlanOf(made, "cardio").GetProperty("main").GetBoolean());
        Assert.False(PlanOf(made, "gym").GetProperty("main").GetBoolean());

        // Back to the gym plan; a new Gym plan that replaces it is main in its place, though the run plan started first.
        await client.PutAsJsonAsync("/api/plan/main", new { planId = Id(PlanOf(all, "gym")) });
        factory.Clock.UtcNow = Start.AddDays(2);
        await Library(client, "strength-3", [0, 2, 4]);
        all = await Plans(client);
        Assert.True(PlanOf(all, "gym").GetProperty("main").GetBoolean());
        Assert.NotEqual(Id(PlanOf(made, "gym")), Id(PlanOf(all, "gym")));
        Assert.False(PlanOf(all, "cardio").GetProperty("main").GetBoolean());

        // A plan that isn't running, or isn't yours, can't be made main.
        Assert.Equal(HttpStatusCode.NotFound, (await client.PutAsJsonAsync("/api/plan/main", new { planId = Id(PlanOf(made, "gym")) })).StatusCode);
        var stranger = factory.AsUser(TestData.NewUser("side-main-other"));
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.PutAsJsonAsync("/api/plan/main", new { planId = Id(PlanOf(all, "cardio")) })).StatusCode);
    }

    [Fact]
    public async Task Fix_changes_this_week_only()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("side-week"));
        var gym = Id(await Json(await client.PutAsJsonAsync("/api/plan", Answers("muscle", [0, 1, 3, 4])), HttpStatusCode.Created));
        var run = Id(await Library(client, "10k-base", [1, 3, 5]));
        Assert.Empty((await Plans(client)).GetProperty("week").EnumerateArray());

        // Move the long run from Saturday to Sunday, just this week.
        var saturday = Monday.AddDays(5);
        var sunday = Monday.AddDays(6);
        var move = await Json(await client.PostAsJsonAsync("/api/plan/week", new { planId = run, kind = "move", position = 2, from = saturday, to = sunday }), HttpStatusCode.Created);
        Assert.Equal(Monday, move.GetProperty("week").Day());
        Assert.Equal(sunday, move.GetProperty("to").Day());

        // Moving it again replaces the move; a swap, lighter legs and Keep both join it.
        await Json(await client.PostAsJsonAsync("/api/plan/week", new { planId = run, kind = "move", position = 2, from = saturday, to = Monday.AddDays(4) }), HttpStatusCode.Created);
        await Json(await client.PostAsJsonAsync("/api/plan/week", new { planId = run, kind = "swap", position = 1, other = 2 }), HttpStatusCode.Created);
        var lighter = await Json(await client.PostAsJsonAsync("/api/plan/week", new { planId = gym, kind = "lighter", position = 3 }), HttpStatusCode.Created);
        await Json(await client.PostAsJsonAsync("/api/plan/week", new { planId = gym, kind = "keep", position = 1, otherPlanId = run, other = 0 }), HttpStatusCode.Created);
        var week = (await Plans(client)).GetProperty("week").EnumerateArray().ToDictionary(item => item.GetProperty("kind").GetString()!);
        Assert.Equal(["keep", "lighter", "move", "swap"], week.Keys.Order().ToArray());
        Assert.Equal(Monday.AddDays(4), week["move"].GetProperty("to").Day());
        Assert.Equal((1, 2), (week["swap"].GetProperty("position").GetInt32(), week["swap"].GetProperty("other").GetInt32()));
        Assert.Equal(run, week["keep"].GetProperty("otherPlanId").GetGuid());

        // Undo takes one away.
        Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync($"/api/plan/week/{lighter.GetProperty("id").GetGuid()}")).StatusCode);
        Assert.Equal(3, (await Plans(client)).GetProperty("week").GetArrayLength());

        // Refused: an unknown change, a day gone by or onto one of the plan's own days, a swap with itself or across
        // weeks, Keep both without the other plan, and a plan that isn't yours.
        async Task<HttpStatusCode> Post(object body) => (await client.PostAsJsonAsync("/api/plan/week", body)).StatusCode;
        Assert.Equal(HttpStatusCode.BadRequest, await Post(new { planId = run, kind = "skip", position = 0 }));
        Assert.Equal(HttpStatusCode.BadRequest, await Post(new { planId = run, kind = "move", position = 0, from = Monday.AddDays(1), to = Monday.AddDays(2) }));
        Assert.Equal(HttpStatusCode.BadRequest, await Post(new { planId = run, kind = "move", position = 2, from = saturday, to = Monday.AddDays(3) }));
        Assert.Equal(HttpStatusCode.BadRequest, await Post(new { planId = run, kind = "swap", position = 1, other = 1 }));
        Assert.Equal(HttpStatusCode.BadRequest, await Post(new { planId = run, kind = "swap", position = 0, other = 5 }));
        Assert.Equal(HttpStatusCode.BadRequest, await Post(new { planId = gym, kind = "keep", position = 1 }));
        Assert.Equal(HttpStatusCode.BadRequest, await Post(new { planId = run, kind = "lighter", position = -1 }));
        var stranger = factory.AsUser(TestData.NewUser("side-week-other"));
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.PostAsJsonAsync("/api/plan/week", new { planId = run, kind = "lighter", position = 0 })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.DeleteAsync($"/api/plan/week/{move.GetProperty("id").GetGuid()}")).StatusCode);

        // Next week, this week's changes are gone.
        factory.Clock.UtcNow = Start.AddDays(7);
        Assert.Empty((await Plans(client)).GetProperty("week").EnumerateArray());
        await Json(await client.PostAsJsonAsync("/api/plan/week", new { planId = gym, kind = "lighter", position = 1 }), HttpStatusCode.Created);
        Assert.Single((await Plans(client)).GetProperty("week").EnumerateArray());
    }

    [Fact]
    public void A_swap_is_with_a_place_of_the_same_round_of_the_workouts()
    {
        // Two workouts on four days: each comes twice in the week, and the third place is the first one again.
        PlanWorkout Day(string name) => new(Guid.NewGuid(), name, 40, []);
        var run = new TrainingPlan { Id = Guid.NewGuid(), UserId = "u", Weekdays = [0, 1, 3, 5], Workouts = PlanWorkouts.Serialize([Day("Long run"), Day("Easy run")]) };
        string? Swap(int other) =>
            SideBySide.Check(new PlanWeekChangeRequest(run.Id, "swap", 0, other), run, 0, null, null, Monday, Monday).Error;
        Assert.Null(Swap(1));
        Assert.NotNull(Swap(3));
    }

    [Fact]
    public void Keep_both_names_the_other_plans_workout_done_or_coming()
    {
        var gym = new TrainingPlan { Id = Guid.NewGuid(), UserId = "u", Weekdays = [0, 2] };
        var run = new TrainingPlan { Id = Guid.NewGuid(), UserId = "u", Weekdays = [1, 3] };
        // The gym plan's next place is 5: heavy legs at 4 were done yesterday, and the run plan keeps both today.
        PlanWeekChange? Keep(int other) =>
            SideBySide.Check(new PlanWeekChangeRequest(run.Id, "keep", 4, other, gym.Id), run, 4, gym, 5, Monday.AddDays(1), Monday).Change;
        Assert.Equal((4, gym.Id), (Keep(4)!.Other, Keep(4)!.OtherPlanId));
        Assert.NotNull(Keep(5));
        Assert.NotNull(Keep(5 - SideBySide.Ahead));
        Assert.Null(Keep(5 - SideBySide.Ahead - 1));
        Assert.Null(Keep(5 + SideBySide.Ahead));
    }

    [Fact]
    public async Task A_preview_reads_its_workouts_for_the_day_picker()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("side-preview"));
        var preview = await Json(await client.PostAsJsonAsync("/api/plan/preview", Answers("muscle", [0, 1, 3, 4])), HttpStatusCode.OK);
        Assert.Equal(["none", "legs", "none", "legs"], preview.GetProperty("loads").EnumerateArray().Select(item => item.GetString()!).ToArray());
        Assert.Equal(preview.GetProperty("workouts").GetArrayLength(), preview.GetProperty("loads").GetArrayLength());
    }
}

internal static class SideBySideJson
{
    public static DateOnly Day(this JsonElement element) => DateOnly.Parse(element.GetString()!, System.Globalization.CultureInfo.InvariantCulture);
}
