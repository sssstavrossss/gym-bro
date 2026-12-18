using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>
/// Plans on the charts (docs/training.md → Plans on the charts): <c>GET /api/plans/blocks</c> lists every plan with a
/// workout from it and its blocks as they went, and an exercise's numbers say which plan each workout was done from.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class PlanBlocksTests(ApiFactory factory)
{
    private static readonly DateOnly Monday = new(2026, 11, 2);

    private void At(DateOnly day, int hour = 8) =>
        factory.Clock.UtcNow = new DateTimeOffset(day.ToDateTime(new TimeOnly(hour, 0)), TimeSpan.Zero);

    /// <summary>A workout saved as done, each of its exercises 3 sets of 8 at <paramref name="kg"/>; its id.</summary>
    private static async Task<Guid> Do(HttpClient client, JsonElement? workout, int? position, DateOnly day, decimal kg, IEnumerable<string>? exercises = null)
    {
        var ids = exercises ?? workout!.Value.GetProperty("exercises").EnumerateArray().Select(exercise => exercise.GetProperty("exerciseId").GetString()!);
        var id = Guid.NewGuid();
        var response = await client.PutAsJsonAsync($"/api/workouts/{id}", new
        {
            date = day,
            timeZone = "UTC",
            status = "done",
            planWorkoutId = workout?.GetProperty("id").GetGuid(),
            sequencePosition = position,
            sets = ids
                .SelectMany(exerciseId => Enumerable.Range(0, 3).Select(_ => (object)new
                {
                    exerciseId,
                    block = 0,
                    type = "working",
                    kg,
                    reps = 8,
                    rir = 2,
                    doneAt = DateTimeOffset.UtcNow,
                }))
                .ToArray(),
        });
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        return id;
    }

    private static JsonElement PlanOf(JsonElement list, Guid id) =>
        list.EnumerateArray().First(plan => plan.GetProperty("id").GetGuid() == id);

    [Fact]
    public async Task Every_plan_with_a_workout_lists_its_blocks_and_an_exercise_day_says_its_plan()
    {
        At(Monday);
        var client = factory.AsUser(TestData.NewUser("plan-blocks"));
        var made = await (await client.PutAsJsonAsync("/api/plan", new
        {
            goal = "muscle",
            weekdays = new[] { 0, 1, 3, 4 },
            minutes = 60,
            experience = "some",
            equipment = new[] { "gym" },
            goEasy = Array.Empty<string>(),
            timeZone = "UTC",
        })).Content.ReadFromJsonAsync<JsonElement>();
        var gym = made.GetProperty("id").GetGuid();
        var workouts = made.GetProperty("workouts").EnumerateArray().ToList();
        var blockWeeks = made.GetProperty("blockWeeks").GetInt32();
        var hyrox = await (await client.PostAsJsonAsync("/api/plans/library/hyrox-3", new { weekdays = new[] { 2, 5, 6 } })).Content.ReadFromJsonAsync<JsonElement>();
        // A Cardio plan added and never used: it has no blocks, so it isn't listed.
        var unused = await client.PutAsJsonAsync("/api/plan", new
        {
            kind = "cardio",
            name = "Running",
            weekdays = new[] { 1, 3, 5 },
            log = "sets",
            workouts = new[] { new { name = "Easy run", minutes = 40 }, new { name = "Intervals", minutes = 35 }, new { name = "Long run", minutes = 60 } },
            add = true,
            timeZone = "UTC",
        });
        Assert.True(unused.IsSuccessStatusCode, await unused.Content.ReadAsStringAsync());

        // The whole first block, lifts climbing each week, then the second block's first workout; a Hyrox workout and
        // a workout from no plan in between.
        At(Monday.AddDays(39));
        var hyroxDay = Monday.AddDays(9);
        await Do(client, hyrox.GetProperty("workouts")[0], 0, hyroxDay, 40);
        var places = 4 * blockWeeks;
        var planned = new List<Guid>();
        for (var place = 0; place < places; place++)
        {
            var week = place / 4;
            planned.Add(await Do(client, workouts[place % workouts.Count], place, Monday.AddDays(week * 7 + new[] { 0, 1, 3, 4 }[place % 4]), 60 + week * 2.5m));
        }

        var exerciseId = workouts[0].GetProperty("exercises")[0].GetProperty("exerciseId").GetString()!;
        var free = await Do(client, null, null, Monday.AddDays(38), 50, [exerciseId]);
        At(Monday.AddDays(42));
        planned.Add(await Do(client, workouts[places % workouts.Count], places, Monday.AddDays(42), 65));

        var list = await client.GetFromJsonAsync<JsonElement>("/api/plans/blocks");
        Assert.Equal(2, list.GetArrayLength());
        var gymPlan = PlanOf(list, gym);
        // Main is only set once you pick it (Several plans): here no plan is.
        Assert.Equal(("gym", "active", false), (gymPlan.GetProperty("kind").GetString(), gymPlan.GetProperty("status").GetString(), gymPlan.GetProperty("main").GetBoolean()));
        var blocks = gymPlan.GetProperty("blocks").EnumerateArray().ToList();
        Assert.Equal(2, blocks.Count);
        // Block 1 is over: its first and last workout, its counts and its review's verdict, as Plan history has it.
        Assert.Equal(
            (1, Monday.ToString("yyyy-MM-dd"), Monday.AddDays(39).ToString("yyyy-MM-dd"), places, ReviewVerdicts.Worked),
            (blocks[0].GetProperty("block").GetInt32(), blocks[0].GetProperty("from").GetString(), blocks[0].GetProperty("to").GetString(),
                blocks[0].GetProperty("done").GetInt32(), blocks[0].GetProperty("verdict").GetString()));
        var history = (await client.GetFromJsonAsync<JsonElement>($"/api/plans/{gym}/history")).GetProperty("blocks");
        Assert.Equal(history.GetRawText(), gymPlan.GetProperty("blocks").GetRawText());
        // Block 2 has begun: no verdict yet.
        Assert.Equal((2, JsonValueKind.Null), (blocks[1].GetProperty("block").GetInt32(), blocks[1].GetProperty("verdict").ValueKind));

        var hyroxPlan = PlanOf(list, hyrox.GetProperty("id").GetGuid());
        Assert.Equal("hybrid", hyroxPlan.GetProperty("kind").GetString());
        var hyroxBlock = hyroxPlan.GetProperty("blocks")[0];
        Assert.Equal((hyroxDay.ToString("yyyy-MM-dd"), 1), (hyroxBlock.GetProperty("from").GetString(), hyroxBlock.GetProperty("done").GetInt32()));

        // The exercise page's days: each workout's plan, none for the one from no plan.
        var days = (await client.GetFromJsonAsync<JsonElement>($"/api/workouts/exercises/{exerciseId}?range=all")).GetProperty("days").EnumerateArray().ToList();
        Assert.Equal(JsonValueKind.Null, days.Single(day => day.GetProperty("workoutId").GetGuid() == free).GetProperty("planId").ValueKind);
        var fromGym = days.Where(day => planned.Contains(day.GetProperty("workoutId").GetGuid())).ToList();
        Assert.NotEmpty(fromGym);
        Assert.All(fromGym, day => Assert.Equal(gym, day.GetProperty("planId").GetGuid()));

        // Someone else has none.
        var other = factory.AsUser(TestData.NewUser("plan-blocks-other"));
        Assert.Equal(0, (await other.GetFromJsonAsync<JsonElement>("/api/plans/blocks")).GetArrayLength());
    }

    [Fact]
    public async Task A_cardio_plan_lists_its_six_weeks_at_a_time()
    {
        At(Monday);
        var client = factory.AsUser(TestData.NewUser("plan-blocks-cardio"));
        var made = await (await client.PutAsJsonAsync("/api/plan", new
        {
            kind = "cardio",
            name = "Running",
            weekdays = new[] { 1, 3, 5 },
            log = "sets",
            workouts = new[] { new { name = "Easy run", minutes = 40 }, new { name = "Intervals", minutes = 35 }, new { name = "Long run", minutes = 60 } },
            add = true,
            timeZone = "UTC",
        })).Content.ReadFromJsonAsync<JsonElement>();
        var id = made.GetProperty("id").GetGuid();
        var runs = made.GetProperty("workouts").EnumerateArray().ToList();

        // Six weeks of runs, then the first run of the next six.
        var position = 0;
        for (var week = 0; week <= 6; week++)
        {
            foreach (var day in week < 6 ? new[] { 1, 3, 5 } : [1])
            {
                var date = Monday.AddDays(week * 7 + day);
                At(date, 19);
                var started = new DateTimeOffset(date.ToDateTime(new TimeOnly(18, 0)), TimeSpan.Zero);
                var saved = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new
                {
                    date,
                    timeZone = "UTC",
                    status = "done",
                    startedAt = started,
                    endedAt = started.AddMinutes(40),
                    effort = 5,
                    planWorkoutId = runs[position % 3].GetProperty("id").GetGuid(),
                    sequencePosition = position++,
                    sets = new[] { new { exerciseId = "run", block = 0, type = "working", metres = 5000m, seconds = 1800 - week * 15, doneAt = started.AddMinutes(30) } },
                });
                Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
            }
        }

        var plan = PlanOf(await client.GetFromJsonAsync<JsonElement>("/api/plans/blocks"), id);
        Assert.Equal("cardio", plan.GetProperty("kind").GetString());
        var blocks = plan.GetProperty("blocks").EnumerateArray().ToList();
        Assert.Equal(2, blocks.Count);
        // Calendar weeks: the first six from the plan's start, with their verdict once over; the next ones begun.
        Assert.Equal((1, Monday.ToString("yyyy-MM-dd"), 18), (blocks[0].GetProperty("block").GetInt32(), blocks[0].GetProperty("from").GetString(), blocks[0].GetProperty("done").GetInt32()));
        Assert.Equal(JsonValueKind.String, blocks[0].GetProperty("verdict").ValueKind);
        Assert.Equal((2, Monday.AddDays(42).ToString("yyyy-MM-dd"), JsonValueKind.Null), (blocks[1].GetProperty("block").GetInt32(), blocks[1].GetProperty("from").GetString(), blocks[1].GetProperty("verdict").ValueKind));
        var history = (await client.GetFromJsonAsync<JsonElement>($"/api/plans/{id}/history")).GetProperty("blocks");
        Assert.Equal(history.GetRawText(), plan.GetProperty("blocks").GetRawText());
    }
}
