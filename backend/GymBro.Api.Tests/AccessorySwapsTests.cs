using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>Accessory swaps between blocks (docs/training.md → Plans that grow, Swaps).</summary>
public sealed class AccessorySwapsRulesTests
{
    private static readonly ExerciseLibrary Library = ExerciseCatalog.Current;

    private static PlanAnswers Answers(string[]? priorities = null, string[]? goEasy = null, string[]? equipment = null)
    {
        var (answers, error) = PlanRules.Check(new PlanRequest
        {
            Goal = "muscle",
            Weekdays = [0, 1, 3, 4],
            Minutes = 60,
            Experience = "some",
            Equipment = [.. equipment ?? ["gym"]],
            GoEasy = [.. goEasy ?? []],
            Priorities = priorities is null ? null : [.. priorities],
        });
        Assert.Null(error);
        return answers!;
    }

    private static string Shape(IReadOnlyList<PlanWorkout> workouts) => PlanWorkouts.Serialize(workouts);

    [Fact]
    public void A_block_offers_one_accessory_a_workout_for_the_next_one_for_its_movement()
    {
        var answers = Answers();
        var workouts = PlanGenerator.Generate(answers, Library);
        var offer = AccessorySwaps.Offer(workouts, answers, Library, 2, []);
        var mains = AccessorySwaps.MainLifts(workouts, answers, Library);
        var kit = EquipmentPresets.KitOf(answers.Equipment);
        var inPlan = workouts.SelectMany(item => item.Exercises).Select(item => item.ExerciseId).ToHashSet();

        Assert.NotEmpty(offer);
        Assert.Equal(offer.Count, offer.Select(item => item.WorkoutId).Distinct().Count());
        foreach (var item in offer)
        {
            var workout = workouts.Single(row => row.Id == item.WorkoutId);
            Assert.Equal(workout.Name, item.Workout);
            // Main lifts stay: the first two as made.
            Assert.Equal(workout.Exercises.Take(2).Select(row => row.ExerciseId).Order(), mains[workout.Id].Order());
            Assert.DoesNotContain(item.From, mains[workout.Id]);
            Assert.Contains(workout.Exercises, row => row.ExerciseId == item.From);
            // The next one for the same movement, on the kit, and not one the plan already has.
            var slot = CoreExercises.All.First(row => row.Id == item.To && JsonNamingPolicy.CamelCase.ConvertName(row.Slot.ToString()) == item.Slot);
            Assert.Contains(CoreExercises.All, row => row.Id == item.From && row.Slot == slot.Slot);
            Assert.Contains(slot.Kit, kit.Contains);
            Assert.DoesNotContain(item.To, inPlan);
            Assert.False(item.Swapped);
        }

        Assert.Equal(offer.Count, offer.Select(item => item.To).Distinct().Count());
    }

    [Fact]
    public void Each_block_turns_to_another_accessory()
    {
        var answers = Answers();
        var workouts = PlanGenerator.Generate(answers, Library);
        var two = AccessorySwaps.Offer(workouts, answers, Library, 2, []);
        var three = AccessorySwaps.Offer(workouts, answers, Library, 3, []);
        Assert.NotEqual(two.Select(item => item.From), three.Select(item => item.From));
    }

    [Fact]
    public void Nothing_swaps_in_that_loads_a_go_easy_area()
    {
        var answers = Answers(goEasy: [Joints.Knees, Joints.Shoulders]);
        var workouts = PlanGenerator.Generate(answers, Library);
        foreach (var item in AccessorySwaps.Offer(workouts, answers, Library, 2, []))
        {
            Assert.DoesNotContain(CoreExercises.All.Where(row => row.Id == item.To).SelectMany(row => row.Loads), load => load is Joints.Knees or Joints.Shoulders);
        }
    }

    [Fact]
    public void A_swap_undone_gives_the_plan_back_and_a_remake_keeps_it()
    {
        var answers = Answers(["group:chest"]);
        var workouts = PlanGenerator.Generate(answers, Library);
        var offer = AccessorySwaps.Offer(workouts, answers, Library, 2, []);
        var swapped = AccessorySwaps.Apply(workouts, offer, answers, Library);
        foreach (var item in offer)
        {
            var workout = swapped.Single(row => row.Id == item.WorkoutId);
            var exercise = Assert.Single(workout.Exercises, row => row.ExerciseId == item.To);
            Assert.Equal(item.From, exercise.Origin);
            Assert.Equal(item.From, exercise.SwappedFrom);
            Assert.DoesNotContain(workout.Exercises, row => row.ExerciseId == item.From && !row.Added);
        }

        Assert.Equal(Shape(workouts), Shape(AccessorySwaps.Revert(swapped, answers, Library)));

        // A change of priorities makes the workouts again: the swaps come back in.
        var changed = Answers(["group:arms"]);
        var made = PlanGenerator.Generate(changed, Library, [.. workouts.Select(item => item.Id)]);
        var carried = AccessorySwaps.Carry(swapped, made, changed, Library);
        foreach (var item in offer)
        {
            Assert.Contains(carried.Single(row => row.Id == item.WorkoutId).Exercises, row => row.ExerciseId == item.To && row.Origin == item.From);
        }

        // Settled by the next block's answer, a swap is the plan's own: undoing the next block leaves it.
        var settled = AccessorySwaps.Settle(swapped);
        Assert.DoesNotContain(settled.SelectMany(row => row.Exercises), row => row.SwappedFrom is not null);
        Assert.Equal(Shape(settled), Shape(AccessorySwaps.Revert(settled, answers, Library)));
        // The block after offers from the swapped plan, and the first exercise stays where it came from.
        var next = AccessorySwaps.Offer(settled, answers, Library, 3, []);
        Assert.NotEmpty(next);
        var further = AccessorySwaps.Apply(settled, next, answers, Library);
        var back = AccessorySwaps.Revert(further, answers, Library);
        Assert.Equal(Shape(settled), Shape(back));
    }
}

/// <summary>Swaps through the API: offered on the block's review, answered, undone, closed once the next block starts.</summary>
[Collection(ApiCollection.Name)]
public sealed class AccessorySwapsApiTests(ApiFactory factory)
{
    private static object Answers(string[]? priorities = null, Guid? planId = null) => new
    {
        goal = "muscle",
        weekdays = new[] { 0, 1, 3, 4 },
        minutes = 60,
        experience = "some",
        equipment = new[] { "gym" },
        goEasy = Array.Empty<string>(),
        timeZone = "UTC",
        planId,
        priorities,
    };

    private static IEnumerable<string> Ids(JsonElement plan) =>
        plan.GetProperty("workouts").EnumerateArray().SelectMany(workout => workout.GetProperty("exercises").EnumerateArray().Select(item => item.GetProperty("exerciseId").GetString()!));

    private static async Task Skip(HttpClient client, IReadOnlyList<Guid> ids, int from, int to)
    {
        for (var position = from; position < to; position++)
        {
            var skipped = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new
            {
                date = "2026-12-14",
                timeZone = "UTC",
                status = "skipped",
                planWorkoutId = ids[position % ids.Count],
                sequencePosition = position,
                sets = Array.Empty<object>(),
            });
            Assert.True(skipped.IsSuccessStatusCode, await skipped.Content.ReadAsStringAsync());
        }
    }

    [Fact]
    public async Task A_blocks_review_offers_swaps_until_the_next_block_starts()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        var user = TestData.NewUser("plan-swaps");
        using var client = factory.AsUser(user);
        await TestData.PutWeighIn(client, "2026-12-14", """{"kg":83.6,"timeZone":"UTC"}""");
        await TestData.PutProfile(client, TestData.Profile());
        var created = await client.PutAsJsonAsync("/api/plan", Answers(["group:chest"]));
        var plan = await created.Content.ReadFromJsonAsync<JsonElement>();
        var planId = plan.GetProperty("id").GetGuid();
        var ids = plan.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid()).ToList();
        await Skip(client, ids, 0, 24);

        var review = await client.GetFromJsonAsync<JsonElement>($"/api/plans/{planId}/blocks/1/review");
        var swaps = review.GetProperty("swaps");
        Assert.Equal(2, swaps.GetProperty("block").GetInt32());
        Assert.True(swaps.GetProperty("open").GetBoolean());
        Assert.Equal(JsonValueKind.Null, swaps.GetProperty("state").ValueKind);
        var items = swaps.GetProperty("items").EnumerateArray().ToList();
        Assert.NotEmpty(items);
        Assert.NotEmpty(swaps.GetProperty("kept").EnumerateArray());

        // Swap the first two: the plan has them, a version each change.
        var picks = items.Take(2).Select(item => new { workoutId = item.GetProperty("workoutId").GetGuid(), exerciseId = item.GetProperty("from").GetString() }).ToArray();
        var answered = await client.PutAsJsonAsync($"/api/plans/{planId}/blocks/1/swaps", new { swap = picks });
        Assert.Equal(HttpStatusCode.OK, answered.StatusCode);
        var body = await answered.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("swapped", body.GetProperty("swaps").GetProperty("state").GetString());
        Assert.Equal(2, body.GetProperty("swaps").GetProperty("count").GetInt32());
        Assert.Equal([true, true], body.GetProperty("swaps").GetProperty("items").EnumerateArray().Take(2).Select(item => item.GetProperty("swapped").GetBoolean()));
        var swappedPlan = body.GetProperty("plan");
        Assert.Contains(items[0].GetProperty("to").GetString(), Ids(swappedPlan));
        Assert.Contains(items[1].GetProperty("to").GetString(), Ids(swappedPlan));
        Assert.Equal(plan.GetProperty("version").GetInt32() + 1, swappedPlan.GetProperty("version").GetInt32());

        // Update plan's change of priorities keeps them.
        var regrown = await (await client.PutAsJsonAsync("/api/plan", Answers(["group:arms"], planId))).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Contains(items[0].GetProperty("to").GetString(), Ids(regrown));

        // Keep all instead: the plan's exercises are back.
        var kept = await (await client.PutAsJsonAsync($"/api/plans/{planId}/blocks/1/swaps", new { swap = Array.Empty<object>() })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("kept", kept.GetProperty("swaps").GetProperty("state").GetString());
        Assert.DoesNotContain(items[0].GetProperty("to").GetString(), Ids(kept.GetProperty("plan")));
        Assert.Contains(items[0].GetProperty("from").GetString(), Ids(kept.GetProperty("plan")));

        // A swap not offered is refused.
        var bogus = await client.PutAsJsonAsync($"/api/plans/{planId}/blocks/1/swaps", new { swap = new[] { new { workoutId = ids[0], exerciseId = "barbell-squat" } } });
        Assert.Equal(HttpStatusCode.BadRequest, bogus.StatusCode);

        // Undo: the review asks again.
        await client.PutAsJsonAsync($"/api/plans/{planId}/blocks/1/swaps", new { swap = picks.Take(1).ToArray() });
        var undone = await client.DeleteAsync($"/api/plans/{planId}/blocks/1/swaps");
        Assert.Equal(HttpStatusCode.OK, undone.StatusCode);
        var again = await undone.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(JsonValueKind.Null, again.GetProperty("swaps").GetProperty("state").ValueKind);
        Assert.DoesNotContain(items[0].GetProperty("to").GetString(), Ids(again.GetProperty("plan")));

        // Swapped, then block 2's first workout: the answer stands.
        await client.PutAsJsonAsync($"/api/plans/{planId}/blocks/1/swaps", new { swap = picks.Take(1).ToArray() });
        await Skip(client, ids, 24, 25);
        var closed = await client.PutAsJsonAsync($"/api/plans/{planId}/blocks/1/swaps", new { swap = Array.Empty<object>() });
        Assert.Equal(HttpStatusCode.Conflict, closed.StatusCode);
        Assert.Contains("Block 2 has started", await closed.Content.ReadAsStringAsync());
        var after = (await client.GetFromJsonAsync<JsonElement>($"/api/plans/{planId}/blocks/1/review")).GetProperty("swaps");
        Assert.False(after.GetProperty("open").GetBoolean());
        Assert.Equal("swapped", after.GetProperty("state").GetString());
        Assert.Equal(1, after.GetProperty("count").GetInt32());
    }

    [Fact]
    public async Task A_lift_something_is_tried_for_is_not_offered_until_the_try_goes_back()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("plan-swaps-try"));
        var plan = await (await client.PutAsJsonAsync("/api/plan", Answers())).Content.ReadFromJsonAsync<JsonElement>();
        var planId = plan.GetProperty("id").GetGuid();
        await Skip(client, [.. plan.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid())], 0, 24);
        async Task<List<(Guid Workout, string From)>> Offered() =>
        [
            .. (await client.GetFromJsonAsync<JsonElement>($"/api/plans/{planId}/blocks/1/review")).GetProperty("swaps").GetProperty("items").EnumerateArray()
                .Select(item => (item.GetProperty("workoutId").GetGuid(), item.GetProperty("from").GetString()!)),
        ];

        var offered = await Offered();
        var (workout, lift) = offered[0];
        var confirmed = await client.PutAsJsonAsync($"/api/plan/tries/{lift}", new { answer = "reps" });
        Assert.True(confirmed.IsSuccessStatusCode, await confirmed.Content.ReadAsStringAsync());
        Assert.DoesNotContain(lift, (await Offered()).Select(item => item.From));
        var refused = await client.PutAsJsonAsync($"/api/plans/{planId}/blocks/1/swaps", new { swap = new[] { new { workoutId = workout, exerciseId = lift } } });
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);

        Assert.True((await client.DeleteAsync($"/api/plan/tries/{lift}?answer=reps")).IsSuccessStatusCode);
        Assert.Equal(offered, await Offered());
    }
}
