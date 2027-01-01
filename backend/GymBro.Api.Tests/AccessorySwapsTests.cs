using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>Accessory swaps between blocks (docs/training.md → Plans that grow, Swaps).</summary>
public sealed class AccessorySwapsRulesTests
{
    private static readonly ExerciseLibrary Library = ExerciseCatalog.Current;

    private static PlanAnswers Answers(string[]? priorities = null, string[]? goEasy = null, string[]? equipment = null, int[]? weekdays = null, int minutes = 60)
    {
        var (answers, error) = PlanRules.Check(new PlanRequest
        {
            Goal = "muscle",
            Weekdays = [.. weekdays ?? [0, 1, 3, 4]],
            Minutes = minutes,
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

        Assert.Equal(Shape(workouts), Shape(AccessorySwaps.Revert(swapped, answers, Library, [])));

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
        Assert.Equal(Shape(settled), Shape(AccessorySwaps.Revert(settled, answers, Library, [])));
        // The block after offers from the swapped plan, and the first exercise stays where it came from.
        var next = AccessorySwaps.Offer(settled, answers, Library, 3, []);
        Assert.NotEmpty(next);
        var further = AccessorySwaps.Apply(settled, next, answers, Library);
        var back = AccessorySwaps.Revert(further, answers, Library, []);
        Assert.Equal(Shape(settled), Shape(back));
    }

    /// <summary>
    /// A plan edited by hand, with the chest first and one exercise for it: another for its movement trains the back
    /// instead. One for the chest comes in with the block's swaps and leaves with them, until the next block's answer
    /// makes them the plan's own.
    /// </summary>
    [Fact]
    public void What_came_in_because_of_the_swaps_leaves_with_them()
    {
        const string brought = "cable-crossover";
        var answers = Answers(["muscle:chest", "muscle:back"], weekdays: [0, 3]);
        var made = PlanGenerator.Generate(answers, Library);
        PlanWorkout Edited(int day, params string[] ids)
        {
            List<PlanExercise> exercises = [.. ids.Select((id, place) => PlanGenerator.Prescribe(Library.Find(id)!, true, place == 0, answers))];
            return made[day] with { Edited = true, Exercises = exercises, Minutes = PlanGenerator.Minutes(exercises, answers.Minutes) };
        }

        IReadOnlyList<PlanWorkout> plan =
        [
            Edited(0, "bent-over-barbell-row", "pullups", "straight-arm-dumbbell-pullover", "barbell-squat"),
            Edited(1, "romanian-deadlift", "plank", "stiff-legged-dumbbell-deadlift"),
        ];
        var workouts = PlanGenerator.Grown(plan, answers, Library, before: plan);
        var swapped = AccessorySwaps.Apply(workouts, AccessorySwaps.Offer(workouts, answers, Library, 2, []), answers, Library);
        bool Has(IReadOnlyList<PlanWorkout> plan) => plan.Any(workout => workout.Exercises.Any(item => item.ExerciseId == brought));

        Assert.False(Has(workouts));
        Assert.True(Has(swapped));
        Assert.Equal(Shape(workouts), Shape(AccessorySwaps.Revert(swapped, answers, Library, [])));

        var settled = AccessorySwaps.Settle(swapped);
        var next = AccessorySwaps.Apply(settled, AccessorySwaps.Offer(settled, answers, Library, 3, []), answers, Library);
        Assert.NotEqual(Shape(settled), Shape(next));
        Assert.True(Has(AccessorySwaps.Revert(next, answers, Library, [])));
    }

    /// <summary>When only one of the two trains the priority, the stand-in has another place in the workout. Undone, the other is where it was (#610).</summary>
    [Theory]
    [InlineData("muscle:glutes", 60, 3)]
    [InlineData("muscle:glutes", 90, 3)]
    public void A_swap_undone_puts_the_exercise_where_it_was(string priority, int minutes, int block)
    {
        var answers = Answers([priority], weekdays: [0, 1], minutes: minutes);
        var workouts = PlanGenerator.Generate(answers, Library);
        var offer = AccessorySwaps.Offer(workouts, answers, Library, block, []);
        var swapped = AccessorySwaps.Apply(workouts, offer, answers, Library);
        int Place(IReadOnlyList<PlanWorkout> plan, SwapItem item, string id) =>
            plan.Single(workout => workout.Id == item.WorkoutId).Exercises.Select(each => each.ExerciseId).ToList().IndexOf(id);

        Assert.Contains(offer, item => Place(swapped, item, item.To) != Place(workouts, item, item.From));
        Assert.Equal(Shape(workouts), Shape(AccessorySwaps.Revert(swapped, answers, Library, [])));
    }

    /// <summary>
    /// The priorities moved the stand-in, and do again on each save. The exercise still goes back where it was, wherever
    /// the person put the stand-in (#628).
    /// </summary>
    [Fact]
    public void A_swap_undone_after_an_edit_puts_the_exercise_where_it_was()
    {
        var answers = Answers(["muscle:glutes"], weekdays: [0, 1]);
        var workouts = PlanGenerator.Generate(answers, Library);
        var swapped = AccessorySwaps.Apply(workouts, AccessorySwaps.Offer(workouts, answers, Library, 3, []), answers, Library);
        var workout = swapped.First(item => item.Exercises.Any(exercise => exercise.Replaced?.Follows is not null));
        var to = workout.Exercises.First(exercise => exercise.Replaced?.Follows is not null);

        // What the app sends is without the swaps.
        IReadOnlyList<PlanExercise> Undone(IEnumerable<PlanExercise> saved)
        {
            var kept = AccessorySwaps.Kept([.. saved.Select(item => item.Unswapped())], workout.Exercises);
            var edited = PlanGenerator.Grown([.. swapped.Select(item => item.Id == workout.Id ? item with { Exercises = kept, Edited = true } : item)], answers, Library, before: swapped);
            return AccessorySwaps.Revert(edited, answers, Library, []).Single(item => item.Id == workout.Id).Exercises;
        }

        string[] Ids(IEnumerable<PlanExercise> exercises) => [.. exercises.Select(item => item.ExerciseId)];

        var was = Ids(workouts.Single(item => item.Id == workout.Id).Exercises);
        Assert.Equal(was, Ids(Undone(workout.Exercises)));
        Assert.Equal(was, Ids(Undone([.. workout.Exercises.Where(item => item != to), to])));
    }

    /// <summary>An exercise the person gave their own sets, reps and rest has them again once its swap is undone (#611).</summary>
    [Fact]
    public void A_swap_undone_gives_the_exercise_the_persons_own_sets_reps_and_rest()
    {
        var answers = Answers(weekdays: [0, 3]);
        var made = PlanGenerator.Generate(answers, Library);
        IReadOnlyList<PlanWorkout> plan =
        [
            .. made.Select(workout =>
            {
                List<PlanExercise> own = [.. workout.Exercises.Select(item => item.RepMin is null ? item : item with { Sets = 4, RepMin = 6, RepMax = 9, RestSeconds = 200 })];
                return workout with { Exercises = own, Edited = true, Minutes = PlanGenerator.Minutes(own, answers.Minutes) };
            }),
        ];
        var offer = AccessorySwaps.Offer(plan, answers, Library, 2, []);
        var swapped = AccessorySwaps.Apply(plan, offer, answers, Library);

        Assert.NotEmpty(offer);
        Assert.Equal(Shape(plan), Shape(AccessorySwaps.Revert(swapped, answers, Library, [])));

        // Kept and swapped again the next block: the second one undone gives the first one's.
        var settled = AccessorySwaps.Settle(swapped);
        var next = AccessorySwaps.Apply(settled, AccessorySwaps.Offer(settled, answers, Library, 3, []), answers, Library);
        Assert.NotEqual(Shape(settled), Shape(next));
        Assert.Equal(Shape(settled), Shape(AccessorySwaps.Revert(next, answers, Library, [])));
    }

    /// <summary>
    /// The person picks the exercise a swap took out again, for another one. It stays, its stand-in beside it, when the
    /// swap is undone and when the priorities change (#615). It no longer counts as swapped (#619).
    /// </summary>
    [Fact]
    public void An_exercise_picked_again_stays_beside_its_stand_in()
    {
        var (answers, others) = (Answers(), Answers(["group:arms"]));
        var workouts = PlanGenerator.Generate(answers, Library);
        var offer = AccessorySwaps.Offer(workouts, answers, Library, 2, []);
        var swapped = AccessorySwaps.Apply(workouts, offer, answers, Library);

        Assert.NotEmpty(offer);
        Assert.Equal(offer.Count, AccessorySwaps.Count(swapped));
        foreach (var item in offer)
        {
            List<string> Own(IReadOnlyList<PlanWorkout> plan) =>
                [.. plan.Single(workout => workout.Id == item.WorkoutId).Exercises.Where(each => !each.Added).Select(each => each.ExerciseId).Order()];
            var other = Own(swapped).First(id => id != item.To);
            var (picked, _) = PlanSwaps.Swap(swapped, [item.WorkoutId], Library.Find(other)!, Library.Find(item.From)!, answers, Library);

            Assert.Contains(item.From, Own(picked));
            var kept = AccessorySwaps.Revert(picked, answers, Library, []);
            Assert.Equal(Own(picked), Own(kept));
            Assert.Equal((offer.Count - 1, 0), (AccessorySwaps.Count(picked), AccessorySwaps.Count(kept)));
            Assert.Equal(Own(picked), Own(AccessorySwaps.WithoutSwaps(picked, answers, others, Library, from => PlanGenerator.Grown(from, others, Library, before: null))));
        }
    }

    /// <summary>A priority muscle that had nothing before the block's swaps gets nothing because of them.</summary>
    [Fact]
    public void Swaps_bring_nothing_in_for_a_muscle_that_had_nothing()
    {
        var answers = Answers(["group:core"], weekdays: [0, 3], minutes: 45);
        var workouts = PlanGenerator.Generate(answers, Library);
        var offer = AccessorySwaps.Offer(workouts, answers, Library, 2, []);
        var swapped = AccessorySwaps.Apply(workouts, offer, answers, Library);

        Assert.NotEmpty(offer);
        Assert.Equal(
            workouts.SelectMany(workout => workout.Exercises).Select(item => offer.FirstOrDefault(swap => swap.From == item.ExerciseId)?.To ?? item.ExerciseId).Order(),
            swapped.SelectMany(workout => workout.Exercises).Select(item => item.ExerciseId).Order());
    }
}

/// <summary>Swaps through the API: offered on the block's review, answered, undone, closed once the next block starts.</summary>
[Collection(ApiCollection.Name)]
public sealed class AccessorySwapsApiTests(ApiFactory factory)
{
    private static object Answers(string[]? priorities = null, Guid? planId = null, string goal = "muscle", int[]? weekdays = null, int minutes = 60, string equipment = "gym", string experience = "some") => new
    {
        goal,
        weekdays = weekdays ?? [0, 1, 3, 4],
        minutes,
        experience,
        equipment = new[] { equipment },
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

    private static async Task<(Guid Id, IReadOnlyList<Guid> Workouts)> Plan(HttpClient client)
    {
        var plan = await (await client.PutAsJsonAsync("/api/plan", Answers())).Content.ReadFromJsonAsync<JsonElement>();
        return (plan.GetProperty("id").GetGuid(), [.. plan.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid())]);
    }

    private static async Task<JsonElement> Swaps(HttpClient client, Guid plan, int block) =>
        (await client.GetFromJsonAsync<JsonElement>($"/api/plans/{plan}/blocks/{block}/review")).GetProperty("swaps");

    private static List<(Guid Workout, string From, string To, bool Swapped)> Items(JsonElement swaps) =>
    [
        .. swaps.GetProperty("items").EnumerateArray().Select(item =>
            (item.GetProperty("workoutId").GetGuid(), item.GetProperty("from").GetString()!, item.GetProperty("to").GetString()!, item.GetProperty("swapped").GetBoolean())),
    ];

    private static async Task<JsonElement> Swap(HttpClient client, Guid plan, int block, params (Guid Workout, string From)[] picks)
    {
        var answered = await client.PutAsJsonAsync($"/api/plans/{plan}/blocks/{block}/swaps", new { swap = picks.Select(pick => new { workoutId = pick.Workout, exerciseId = pick.From }) });
        Assert.True(answered.IsSuccessStatusCode, await answered.Content.ReadAsStringAsync());
        return await answered.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static async Task Try(HttpClient client, string lift, object answer)
    {
        var confirmed = await client.PutAsJsonAsync($"/api/plan/tries/{lift}", answer);
        Assert.True(confirmed.IsSuccessStatusCode, await confirmed.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task A_lift_something_is_tried_for_is_not_offered_until_the_try_goes_back()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("plan-swaps-try"));
        var (plan, workouts) = await Plan(client);
        await Skip(client, workouts, 0, 24);

        var offered = Items(await Swaps(client, plan, 1));
        var (workout, lift, _, _) = offered[0];
        await Try(client, lift, new { answer = "reps" });
        Assert.DoesNotContain(lift, Items(await Swaps(client, plan, 1)).Select(item => item.From));
        var refused = await client.PutAsJsonAsync($"/api/plans/{plan}/blocks/1/swaps", new { swap = new[] { new { workoutId = workout, exerciseId = lift } } });
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);

        Assert.True((await client.DeleteAsync($"/api/plan/tries/{lift}?answer=reps")).IsSuccessStatusCode);
        Assert.Equal(offered, Items(await Swaps(client, plan, 1)));
    }

    [Fact]
    public async Task Easier_sets_keep_a_lift_from_being_offered_only_while_they_last()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("plan-swaps-easier"));
        var (plan, workouts) = await Plan(client);
        await Skip(client, workouts, 0, 24);

        var offered = Items(await Swaps(client, plan, 1));
        var logged = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new
        {
            date = "2026-12-14",
            timeZone = "UTC",
            sets = new[] { new { exerciseId = offered[0].From, block = 0, type = "working", kg = 40m, reps = 8, rir = 1, doneAt = factory.Clock.UtcNow } },
        });
        Assert.True(logged.IsSuccessStatusCode, await logged.Content.ReadAsStringAsync());
        await Try(client, offered[0].From, new { answer = "easier", reading = "slip" });
        Assert.DoesNotContain(offered[0].From, Items(await Swaps(client, plan, 1)).Select(item => item.From));

        factory.Clock.UtcNow = factory.Clock.UtcNow.AddDays(60);
        Assert.Equal(offered, Items(await Swaps(client, plan, 1)));
    }

    [Fact]
    public async Task A_swap_made_can_be_taken_back_and_made_again_after_a_try_for_another_lift()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("plan-swaps-turn"));
        var (plan, workouts) = await Plan(client);
        await Skip(client, workouts, 0, 24);
        var first = Items(await Swaps(client, plan, 1));
        await Skip(client, workouts, 24, 48);
        var (workout, from, to, _) = Items(await Swaps(client, plan, 2))[0];
        var other = first.Single(item => item.Workout == workout).From;
        Assert.NotEqual(other, from);

        // The other lift comes before this one in the workout's turn, so without it the turn would move on.
        await Swap(client, plan, 2, (workout, from));
        await Try(client, other, new { answer = "reps" });
        Assert.Contains((workout, from, to, true), Items(await Swaps(client, plan, 2)));

        var kept = await Swap(client, plan, 2);
        Assert.Contains(from, Ids(kept.GetProperty("plan")));
        Assert.Contains((workout, from, to, false), Items(kept.GetProperty("swaps")));
        var again = await Swap(client, plan, 2, (workout, from));
        Assert.Contains(to, Ids(again.GetProperty("plan")));
    }

    [Fact]
    public async Task A_swap_stands_while_something_is_tried_for_what_it_brought_in()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("plan-swaps-stand"));
        var (plan, workouts) = await Plan(client);
        await Skip(client, workouts, 0, 24);
        var offered = Items(await Swaps(client, plan, 1));
        var (workout, from, to, _) = offered[0];
        await Swap(client, plan, 1, (workout, from), (offered[1].Workout, offered[1].From));
        await Try(client, to, new { answer = "reps" });

        var kept = await Swap(client, plan, 1);
        Assert.Contains(to, Ids(kept.GetProperty("plan")));
        Assert.DoesNotContain(offered[1].To, Ids(kept.GetProperty("plan")));
        var swaps = kept.GetProperty("swaps");
        Assert.Equal(("swapped", 1), (swaps.GetProperty("state").GetString(), swaps.GetProperty("count").GetInt32()));
        Assert.DoesNotContain(workout, Items(swaps).Select(item => item.Workout));

        // The try gone back, the swap can be taken back too.
        Assert.True((await client.DeleteAsync($"/api/plan/tries/{to}?answer=reps")).IsSuccessStatusCode);
        Assert.Contains((workout, from, to, true), Items(await Swaps(client, plan, 1)));
        Assert.DoesNotContain(to, Ids((await Swap(client, plan, 1)).GetProperty("plan")));
    }

    [Fact]
    public async Task A_swap_that_comes_back_when_a_try_goes_back_can_be_taken_back()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("plan-swaps-return"));
        var (plan, workouts) = await Plan(client);
        await Skip(client, workouts, 0, 24);
        var (workout, from, to, _) = Items(await Swaps(client, plan, 1))[0];
        await Swap(client, plan, 1, (workout, from));
        await Try(client, to, new { answer = "swap" });

        // Another exercise is in its place for the try, so there's no swap to take back.
        Assert.Equal(("kept", 0), Answer((await Swap(client, plan, 1)).GetProperty("swaps")));

        Assert.True((await client.DeleteAsync($"/api/plan/tries/{to}?answer=swap")).IsSuccessStatusCode);
        var swaps = await Swaps(client, plan, 1);
        Assert.Equal(("swapped", 1), Answer(swaps));
        Assert.Contains((workout, from, to, true), Items(swaps));
        Assert.Contains(from, Ids((await Swap(client, plan, 1)).GetProperty("plan")));
    }

    /// <summary>Block 2's answer makes block 1's swap the plan's own, also while another exercise is tried in its place.</summary>
    [Fact]
    public async Task A_last_blocks_swap_that_comes_back_when_a_try_goes_back_is_not_this_blocks()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("plan-swaps-older"));
        var (plan, workouts) = await Plan(client);
        await Skip(client, workouts, 0, 24);
        var (workout, from, to, _) = Items(await Swaps(client, plan, 1))[0];
        await Swap(client, plan, 1, (workout, from));
        await Skip(client, workouts, 24, 48);
        await Try(client, to, new { answer = "swap" });
        await Swap(client, plan, 2);

        Assert.True((await client.DeleteAsync($"/api/plan/tries/{to}?answer=swap")).IsSuccessStatusCode);
        Assert.Equal(("kept", 0), Answer(await Swaps(client, plan, 2)));
        var kept = (await Swap(client, plan, 2)).GetProperty("plan");
        Assert.Contains(to, Ids(kept));
        var held = kept.GetProperty("workouts").EnumerateArray().Single(item => item.GetProperty("id").GetGuid() == workout);
        Assert.False(held.GetProperty("edited").GetBoolean());
    }

    /// <summary>The swap taken back and made again while something else in its workout is tried: once that's over, nobody edited the workout.</summary>
    [Fact]
    public async Task A_swap_made_again_during_a_try_leaves_the_workout_unedited()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("plan-swaps-unedited"));
        var (plan, workouts) = await Plan(client);
        await Skip(client, workouts, 0, 24);
        var (workout, from, _, _) = Items(await Swaps(client, plan, 1))[0];
        var swapped = (await Swap(client, plan, 1, (workout, from))).GetProperty("plan");
        var lift = Of(swapped).GetProperty("exercises").EnumerateArray().First().GetProperty("exerciseId").GetString()!;
        await Try(client, lift, new { answer = "reps" });
        Assert.True((await client.DeleteAsync($"/api/plans/{plan}/blocks/1/swaps")).IsSuccessStatusCode);
        await Swap(client, plan, 1, (workout, from));

        Assert.True((await client.DeleteAsync($"/api/plan/tries/{lift}?answer=reps")).IsSuccessStatusCode);
        var now = (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans")[0];
        Assert.False(Of(now).GetProperty("edited").GetBoolean());

        JsonElement Of(JsonElement of) => of.GetProperty("workouts").EnumerateArray().Single(item => item.GetProperty("id").GetGuid() == workout);
    }

    /// <summary>
    /// A swap made while something else in its workout is tried, or between giving that up and taking giving up back:
    /// once the try is over, nobody edited the workout (#631).
    /// </summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_swap_made_during_a_try_leaves_the_workout_unedited(bool gaveUp)
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser($"plan-swaps-during-{gaveUp}"));
        var (plan, workouts) = await Plan(client);
        await Skip(client, workouts, 0, 24);
        var (workout, from, to, _) = Items(await Swaps(client, plan, 1))[0];
        var lift = (string)(await Exercises(client, workout))[0]["exerciseId"]!;
        await Try(client, lift, new { answer = "reps" });
        if (gaveUp)
        {
            await Try(client, lift, new { answer = "back" });
        }

        await Swap(client, plan, 1, (workout, from));
        if (gaveUp)
        {
            Assert.True((await client.DeleteAsync($"/api/plan/tries/{lift}?answer=back")).IsSuccessStatusCode);
        }

        await Try(client, lift, new { answer = "back" });
        var now = (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans")[0];
        Assert.Contains(to, Ids(now));
        Assert.False(now.GetProperty("workouts").EnumerateArray().Single(item => item.GetProperty("id").GetGuid() == workout).GetProperty("edited").GetBoolean());
    }

    /// <summary>
    /// New priorities bring in the exercise that already stands in for another. Both are in the workout then, so nothing
    /// stands in for anything, and taking the swap or the try back loses neither (#632).
    /// </summary>
    [Theory]
    [InlineData(false, "dumbbells", new[] { 0, 1, 2, 3, 4 }, 60, "hammer-curls")]
    [InlineData(true, "home", new[] { 0, 3 }, 75, "barbell-curl")]
    public async Task A_priority_that_brings_in_a_stand_in_keeps_both(bool tried, string equipment, int[] weekdays, int minutes, string standIn)
    {
        const string Lift = "dumbbell-bicep-curl";
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);

        async Task<(HttpClient Client, Guid Id)> Made(string user, bool standsIn)
        {
            var client = factory.AsUser(TestData.NewUser($"plan-swaps-both-{tried}-{user}"));
            var plan = await (await client.PutAsJsonAsync("/api/plan", Answers(weekdays: weekdays, minutes: minutes, equipment: equipment))).Content.ReadFromJsonAsync<JsonElement>();
            var id = plan.GetProperty("id").GetGuid();
            IReadOnlyList<Guid> workouts = [.. plan.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid())];
            await Skip(client, workouts, 0, 6 * weekdays.Length);
            if (standsIn && tried)
            {
                await Try(client, Lift, new { answer = "swap" });
            }
            else if (standsIn)
            {
                var (workout, from, _, _) = Items(await Swaps(client, id, 1)).Single(item => item.From == Lift && item.To == standIn);
                await Swap(client, id, 1, (workout, from));
            }

            Assert.Equal(standsIn, Ids(await Current(client)).Contains(standIn));
            return (client, id);
        }

        static async Task<JsonElement> Current(HttpClient client) => (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans")[0];

        async Task<IReadOnlyList<string>> Biceps(HttpClient client, Guid id)
        {
            var saved = await client.PutAsJsonAsync("/api/plan", Answers(["muscle:biceps"], id, weekdays: weekdays, minutes: minutes, equipment: equipment));
            Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
            return [.. Ids(await Current(client))];
        }

        var (plainClient, plainId) = await Made("plain", standsIn: false);
        var (swapClient, swapId) = await Made("swap", standsIn: true);
        using (plainClient)
        using (swapClient)
        {
            var expected = await Biceps(plainClient, plainId);
            Assert.Contains(Lift, expected);
            Assert.Contains(standIn, expected);
            Assert.Equal(expected, await Biceps(swapClient, swapId));
            if (tried)
            {
                await Try(swapClient, Lift, new { answer = "back" });
            }
            else
            {
                Assert.Equal(("swapped", 0), Answer(await Swaps(swapClient, swapId, 1)));
                await Swap(swapClient, swapId, 1);
            }

            Assert.Equal(expected, Ids(await Current(swapClient)));
        }
    }

    /// <summary>
    /// A swap is tried back to what the block's swap replaced, and then new priorities bring in the stand-in of their own.
    /// Both are in the workout, so the try is over there, and giving it up leaves the plan alone (#632).
    /// </summary>
    [Fact]
    public async Task A_try_is_over_when_a_priority_brings_its_lift_back()
    {
        const string Pullover = "straight-arm-dumbbell-pullover";
        const string Pulldown = "wide-grip-lat-pulldown";
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("plan-swaps-try-over"));
        object Asked(string[] priorities, Guid? planId = null) => Answers(priorities, planId, weekdays: [0, 3], experience: "new");
        var plan = await (await client.PutAsJsonAsync("/api/plan", Asked(["muscle:lower-back", "muscle:chest"]))).Content.ReadFromJsonAsync<JsonElement>();
        var id = plan.GetProperty("id").GetGuid();
        await Skip(client, [.. plan.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid())], 0, 12);
        var (workout, _, _, _) = Items(await Swaps(client, id, 1)).Single(item => item.From == Pullover && item.To == Pulldown);
        await Swap(client, id, 1, (workout, Pullover));
        await Try(client, Pulldown, new { answer = "swap" });
        Assert.Equal("trying", await State());
        Assert.Contains(Pullover, await There());

        var saved = await client.PutAsJsonAsync("/api/plan", Asked(["area:upper", "muscle:triceps"], id));
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
        var expected = await There();
        Assert.Contains(Pullover, expected);
        Assert.Contains(Pulldown, expected);
        Assert.NotEqual("trying", await State());
        await client.PutAsJsonAsync($"/api/plan/tries/{Pulldown}", new { answer = "back" });
        Assert.Equal(expected, await There());

        async Task<IReadOnlyList<string>> There() => [.. (await Exercises(client, workout)).Select(item => (string)item["exerciseId"]!)];
        async Task<string?> State() => (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("tries").EnumerateArray()
            .Where(item => item.GetProperty("exerciseId").GetString() == Pulldown).Select(item => item.GetProperty("state").GetString()).SingleOrDefault();
    }

    /// <summary>
    /// Keeping every exercise changes nothing, also while two lifts are tried in a plan whose workouts were changed by
    /// hand since its priorities were shared out.
    /// </summary>
    [Fact]
    public async Task Keeping_every_exercise_changes_nothing_while_lifts_are_tried()
    {
        const string Curls = "lying-leg-curls";
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("plan-swaps-keep-all"));
        var asked = Answers(["muscle:traps", "group:legs", "muscle:lower-back"], goal: "strength", minutes: 45, experience: "new");
        var plan = await (await client.PutAsJsonAsync("/api/plan", asked)).Content.ReadFromJsonAsync<JsonElement>();
        await Skip(client, [.. plan.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid())], 0, 24);
        await Try(client, "barbell-bench-press-medium-grip", new { answer = "swap" });
        await Try(client, "barbell-deadlift", new { answer = "swap" });
        var lower = plan.GetProperty("workouts").EnumerateArray().First(item => item.GetProperty("exercises").EnumerateArray().Any(exercise => exercise.GetProperty("exerciseId").GetString() == Curls)).GetProperty("id").GetGuid();
        await Save(client, lower, (await Exercises(client, lower)).Where(item => (string?)item["exerciseId"] != Curls));

        var before = await Shown();
        await Swap(client, plan.GetProperty("id").GetGuid(), 1);
        Assert.Equal(before, await Shown());

        async Task<string> Shown()
        {
            var all = await client.GetFromJsonAsync<JsonElement>("/api/plan");
            return all.GetProperty("plans")[0].GetProperty("workouts").GetRawText() + all.GetProperty("tries").GetRawText();
        }
    }

    /// <summary>
    /// Two swaps tried in one workout, and new priorities that move what they brought in. Whatever order they go back in,
    /// also when both are over on the same day, each lift is where it was and nobody edited the workout.
    /// </summary>
    [Theory]
    [InlineData("in order")]
    [InlineData("latest first")]
    [InlineData("on their own")]
    [InlineData("after an undo")]
    public async Task Two_swaps_tried_in_one_workout_go_back_in_any_order(string how)
    {
        const string Bench = "barbell-bench-press-medium-grip";
        const string Deadlift = "romanian-deadlift";
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        object Asked(string[]? priorities = null, Guid? planId = null) => Answers(priorities, planId, weekdays: [0, 3], minutes: 75);

        async Task<(string Shape, HttpClient Client)> Made(bool tried)
        {
            var client = factory.AsUser(TestData.NewUser($"swaps-two-{how[..5].Trim()}-{tried}"));
            var id = (await (await client.PutAsJsonAsync("/api/plan", Asked())).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
            foreach (var lift in tried ? new[] { Bench, Deadlift } : [])
            {
                factory.Clock.UtcNow = factory.Clock.UtcNow.AddMinutes(1);
                await Try(client, lift, new { answer = "swap" });
            }

            var saved = await client.PutAsJsonAsync("/api/plan", Asked(["group:back"], id));
            Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
            return (await Shape(client), client);
        }

        static async Task<string> Shape(HttpClient client)
        {
            var plan = (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans")[0];
            return string.Join(", ", Ids(plan)) + " " + string.Join(", ", plan.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("edited").GetBoolean()));
        }

        var (expected, plainClient) = await Made(tried: false);
        var (swapped, client) = await Made(tried: true);
        using (plainClient)
        using (client)
        {
            Assert.DoesNotContain(Bench, swapped);
            Assert.DoesNotContain(Deadlift, swapped);
            if (how == "on their own")
            {
                factory.Clock.UtcNow = factory.Clock.UtcNow.AddDays(7 * TrainingNumbers.Current.Plateau.Tries.Weeks + 1);
            }
            else
            {
                if (how == "after an undo")
                {
                    await Try(client, Bench, new { answer = "back" });
                    Assert.True((await client.DeleteAsync($"/api/plan/tries/{Bench}?answer=back")).IsSuccessStatusCode);
                    Assert.Equal(swapped, await Shape(client));
                }

                foreach (var lift in how == "latest first" ? new[] { Deadlift, Bench } : [Bench, Deadlift])
                {
                    await Try(client, lift, new { answer = "back" });
                }
            }

            Assert.Equal(expected, await Shape(client));
        }
    }

    /// <summary>The swap that went back in and the later one had each to know of the other, or the workout stayed marked as edited.</summary>
    [Fact]
    public async Task A_swap_put_in_again_leaves_the_workout_unedited_when_every_try_goes_back()
    {
        const string Squat = "barbell-squat";
        const string Bench = "barbell-bench-press-medium-grip";
        const string Row = "bent-over-barbell-row";
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("swaps-undone-back"));
        var start = await (await client.PutAsJsonAsync("/api/plan", Answers(weekdays: [0, 3]))).Content.ReadFromJsonAsync<JsonElement>();

        async Task Tried(string lift, string answer)
        {
            factory.Clock.UtcNow = factory.Clock.UtcNow.AddMinutes(1);
            await Try(client, lift, new { answer });
        }

        await Tried(Squat, "swap");
        await Tried(Bench, "swap");
        await Tried(Squat, "back");
        Assert.True((await client.DeleteAsync($"/api/plan/tries/{Squat}?answer=back")).IsSuccessStatusCode);
        await Tried(Row, "reps");
        foreach (var lift in new[] { Squat, Row, Bench })
        {
            await Tried(lift, "back");
        }

        var end = (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans")[0];
        Assert.Equal(Ids(start), Ids(end));
        Assert.All(end.GetProperty("workouts").EnumerateArray(), workout => Assert.False(workout.GetProperty("edited").GetBoolean()));
    }

    /// <summary>A try is over once what it brought in is out of the plan, so a block's swap to the same exercise isn't its to take back (#634).</summary>
    [Theory]
    [InlineData("made again")]
    [InlineData("by hand")]
    public async Task A_blocks_swap_to_what_was_tried_before_stands(string how)
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("swaps-tried-before"));
        var (plan, workouts) = await Plan(client);
        await Skip(client, workouts, 0, 24);
        var (workout, from, to, _) = Items(await Swaps(client, plan, 1))[0];
        await Try(client, from, new { answer = "swap" });
        Assert.Contains(to, Ids(await Current(client)));
        if (how == "by hand")
        {
            await SwapByHand(client, workout, to, from);
        }
        else
        {
            await MakeAgain(client, plan);
        }

        await Swap(client, plan, 1, (workout, from));
        factory.Clock.UtcNow = factory.Clock.UtcNow.AddDays(40);

        Assert.Empty((await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("tries").EnumerateArray());
        Assert.Contains(to, Ids(await Current(client)));
        Assert.Equal(("swapped", 1), Answer(await Swaps(client, plan, 1)));
    }

    [Fact]
    public async Task A_plan_made_again_ends_a_try_and_keeps_the_blocks_swap_it_stood_in_for()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("swaps-made-again"));
        var (plan, workouts) = await Plan(client);
        await Skip(client, workouts, 0, 24);
        var (workout, from, to, _) = Items(await Swaps(client, plan, 1))[0];
        await Swap(client, plan, 1, (workout, from));
        var swapped = Ids(await Current(client));
        await Try(client, to, new { answer = "swap" });
        Assert.DoesNotContain(to, Ids(await Current(client)));

        await MakeAgain(client, plan);

        Assert.Equal(swapped, Ids(await Current(client)));
        Assert.Equal(("swapped", 1), Answer(await Swaps(client, plan, 1)));
    }

    /// <summary>A try that had ended before the plan was made again is over too, so undoing its end doesn't put it in.</summary>
    [Theory]
    [InlineData("reps")]
    [InlineData("back")]
    public async Task Undoing_what_ended_a_try_leaves_a_plan_made_again_as_it_is(string ended)
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("swaps-ended-before"));
        var (plan, workouts) = await Plan(client);
        await Skip(client, workouts, 0, 24);
        var (_, from, to, _) = Items(await Swaps(client, plan, 1))[0];
        await Try(client, from, new { answer = "swap" });
        Assert.Contains(to, Ids(await Current(client)));
        await Try(client, from, new { answer = ended });
        await MakeAgain(client, plan);
        var made = (await Current(client)).GetProperty("workouts").GetRawText();

        Assert.True((await client.DeleteAsync($"/api/plan/tries/{from}?answer={ended}")).IsSuccessStatusCode);

        Assert.Equal(made, (await Current(client)).GetProperty("workouts").GetRawText());
        Assert.Empty((await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("tries").EnumerateArray());
    }

    /// <summary>With another exercise tried in its place, a swap comes back later, so its answer stays too.</summary>
    [Theory]
    [InlineData("reps", "swapped", 1)]
    [InlineData("swap", "kept", 0)]
    public async Task An_answer_undone_stays_while_a_try_keeps_one_of_its_swaps(string tried, string state, int count)
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("swaps-undone-held"));
        var (plan, workouts) = await Plan(client);
        await Skip(client, workouts, 0, 24);
        var offered = Items(await Swaps(client, plan, 1));
        var to = offered[0].To;
        await Swap(client, plan, 1, (offered[0].Workout, offered[0].From), (offered[1].Workout, offered[1].From));
        await Try(client, to, new { answer = tried });
        async Task Undo() => Assert.True((await client.DeleteAsync($"/api/plans/{plan}/blocks/1/swaps")).IsSuccessStatusCode);

        await Undo();
        Assert.DoesNotContain(offered[1].To, Ids(await Current(client)));
        Assert.Equal((state, count), Answer(await Swaps(client, plan, 1)));

        // The try gone back, the swap can be taken back from the review as well.
        Assert.True((await client.DeleteAsync($"/api/plan/tries/{to}?answer={tried}")).IsSuccessStatusCode);
        Assert.Equal(("swapped", 1), Answer(await Swaps(client, plan, 1)));
        await Undo();
        Assert.Contains(offered[0].From, Ids(await Current(client)));
        Assert.Equal((null, 0), Answer(await Swaps(client, plan, 1)));
    }

    private static async Task<JsonElement> Current(HttpClient client) =>
        (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans")[0];

    /// <summary>Edit plan saved with the same answers, which makes the workouts again.</summary>
    private static async Task MakeAgain(HttpClient client, Guid plan)
    {
        var saved = await client.PutAsJsonAsync("/api/plan", Answers(planId: plan));
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
    }

    private static async Task<List<JsonObject>> Exercises(HttpClient client, Guid workout)
    {
        var plan = (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans")[0];
        var exercises = plan.GetProperty("workouts").EnumerateArray().Single(item => item.GetProperty("id").GetGuid() == workout).GetProperty("exercises");
        return [.. exercises.EnumerateArray().Select(item => JsonNode.Parse(item.GetRawText())!.AsObject())];
    }

    /// <summary>A workout saved in the app's editor, which sends the whole workout.</summary>
    private static async Task Save(HttpClient client, Guid workout, IEnumerable<JsonObject> exercises)
    {
        var saved = await client.PutAsJsonAsync($"/api/plan/workouts/{workout}", new { exercises });
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
    }

    /// <summary>The exercise swapped for another in the editor.</summary>
    private static async Task SwapByHand(HttpClient client, Guid workout, string from, string to)
    {
        var exercises = await Exercises(client, workout);
        exercises.Single(item => (string?)item["exerciseId"] == from)["exerciseId"] = to;
        await Save(client, workout, exercises);
    }

    private static (string? State, int Count) Answer(JsonElement swaps) => (swaps.GetProperty("state").GetString(), swaps.GetProperty("count").GetInt32());

    [Fact]
    public async Task A_swap_can_still_be_taken_back_after_its_workout_is_edited()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("plan-swaps-edit"));
        var (plan, workouts) = await Plan(client);
        await Skip(client, workouts, 0, 24);
        var (workout, from, to, _) = Items(await Swaps(client, plan, 1))[0];
        var before = await Exercises(client, workout);
        await Swap(client, plan, 1, (workout, from));

        // The first exercise gets a set less, and what came in two more.
        var exercises = await Exercises(client, workout);
        var sets = (int)exercises[0]["sets"]! - 1;
        exercises[0]["sets"] = sets;
        var swapped = exercises.Single(item => (string?)item["exerciseId"] == to);
        swapped["sets"] = (int)swapped["sets"]! + 2;
        await Save(client, workout, exercises);

        var swaps = await Swaps(client, plan, 1);
        Assert.Equal(("swapped", 1), Answer(swaps));
        Assert.Contains((workout, from, to, true), Items(swaps));

        await Swap(client, plan, 1);
        before[0]["sets"] = sets;
        Assert.Equal(before.Select(item => item.ToJsonString()), (await Exercises(client, workout)).Select(item => item.ToJsonString()));
    }

    /// <summary>Taking one swap back leaves what the person changed in the other.</summary>
    [Fact]
    public async Task Answering_again_keeps_the_sets_given_to_what_came_in()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("plan-swaps-own-sets"));
        var (plan, workouts) = await Plan(client);
        await Skip(client, workouts, 0, 24);
        var offered = Items(await Swaps(client, plan, 1));
        await Swap(client, plan, 1, (offered[0].Workout, offered[0].From), (offered[1].Workout, offered[1].From));
        var exercises = await Exercises(client, offered[0].Workout);
        var swapped = exercises.Single(item => (string?)item["exerciseId"] == offered[0].To);
        swapped["sets"] = (int)swapped["sets"]! + 2;
        await Save(client, offered[0].Workout, exercises);
        var own = await Exercises(client, offered[0].Workout);

        await Swap(client, plan, 1, (offered[0].Workout, offered[0].From));

        Assert.Equal(own.Select(item => item.ToJsonString()), (await Exercises(client, offered[0].Workout)).Select(item => item.ToJsonString()));
        Assert.DoesNotContain(offered[1].To, (await Exercises(client, offered[1].Workout)).Select(item => (string?)item["exerciseId"]));
    }

    [Fact]
    public async Task A_blocks_swaps_are_counted_as_the_plan_has_them_until_the_next_block_begins()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("plan-swaps-count"));
        var (plan, workouts) = await Plan(client);
        await Skip(client, workouts, 0, 24);
        var offered = Items(await Swaps(client, plan, 1));
        Assert.Equal(("swapped", 2), Answer((await Swap(client, plan, 1, (offered[0].Workout, offered[0].From), (offered[1].Workout, offered[1].From))).GetProperty("swaps")));

        // Both put back by hand, then one of them swapped again.
        await SwapByHand(client, offered[0].Workout, offered[0].To, offered[0].From);
        Assert.Equal(("swapped", 1), Answer(await Swaps(client, plan, 1)));
        await SwapByHand(client, offered[1].Workout, offered[1].To, offered[1].From);
        Assert.Equal(("swapped", 0), Answer(await Swaps(client, plan, 1)));
        await Swap(client, plan, 1, (offered[1].Workout, offered[1].From));

        // Block 2 begins with that one. Nothing changed after says otherwise, nor does block 2's own answer.
        await Skip(client, workouts, 24, 25);
        await SwapByHand(client, offered[1].Workout, offered[1].To, offered[1].From);
        Assert.Equal(("swapped", 1), Answer(await Swaps(client, plan, 1)));
        await Skip(client, workouts, 25, 48);
        await Swap(client, plan, 2);
        Assert.Equal(("swapped", 1), Answer(await Swaps(client, plan, 1)));
    }

    /// <summary>
    /// A workout changed by hand keeps its exercises when the priorities change. The deadlift trains the lower back and
    /// its stand-in doesn't: undone, the swap leaves nothing that only came in because of the stand-in (#615).
    /// </summary>
    [Fact]
    public async Task A_swap_undone_after_the_priorities_changed_leaves_an_edited_workout_as_without_it()
    {
        string[] own = ["barbell-squat", "barbell-bench-press-medium-grip", "barbell-deadlift"];
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);

        async Task<IReadOnlyList<string>> After(bool swap)
        {
            using var client = factory.AsUser(TestData.NewUser($"plan-swaps-edited-{swap}"));
            object Plan(string[]? priorities = null, Guid? planId = null) => Answers(priorities, planId, "strength", [0, 2, 4], 75);
            async Task<JsonElement> Put(string url, object body)
            {
                var saved = await client.PutAsJsonAsync(url, body);
                Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
                return await saved.Content.ReadFromJsonAsync<JsonElement>();
            }

            var made = await Put("/api/plan", Plan());
            var (id, workouts) = (made.GetProperty("id").GetGuid(), made.GetProperty("workouts").EnumerateArray().ToList());
            var edited = workouts[0].GetProperty("id").GetGuid();
            await Put($"/api/plan/workouts/{edited}", new { exercises = workouts[0].GetProperty("exercises").EnumerateArray().Where(item => own.Contains(item.GetProperty("exerciseId").GetString())) });
            await Skip(client, [.. workouts.Select(item => item.GetProperty("id").GetGuid())], 0, 18);

            var (workout, from, to, _) = Items(await Swaps(client, id, 1)).Single(item => item.Workout == edited);
            Assert.Equal("barbell-deadlift", from);
            if (swap)
            {
                await Swap(client, id, 1, (workout, from));
            }

            var changed = await Put("/api/plan", Plan(["muscle:lower-back"], id));
            Assert.Equal(swap, Ids(changed).Contains(to));
            var plan = swap ? (await Swap(client, id, 1)).GetProperty("plan") : changed;
            return [.. plan.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("exercises").GetRawText())];
        }

        Assert.Equal(await After(swap: false), await After(swap: true));
    }
}
