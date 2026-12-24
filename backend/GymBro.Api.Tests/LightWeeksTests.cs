using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

[Collection(ApiCollection.Name)]
public sealed class LightWeeksEndpointTests(ApiFactory factory)
{
    private static readonly DateOnly Monday = new(2026, 11, 2);

    private static readonly string[] Lifts = ["barbell-squat", "barbell-bench-press-medium-grip", "barbell-deadlift"];

    private void At(DateOnly day) => factory.Clock.UtcNow = new DateTimeOffset(day.ToDateTime(new TimeOnly(18, 0)), TimeSpan.Zero);

    /// <summary>The three lifts for 5 at <paramref name="kg"/>, from a plan's workout or none.</summary>
    private async Task Train(HttpClient client, DateOnly day, decimal kg, Guid? workout = null, int? position = null)
    {
        At(day);
        var response = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new
        {
            date = day,
            timeZone = "UTC",
            status = "done",
            planWorkoutId = workout,
            sequencePosition = position,
            sets = Lifts.Select(exerciseId => new { exerciseId, block = 0, type = "working", kg, reps = 5, rir = 0, doneAt = factory.Clock.UtcNow }),
        });
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
    }

    /// <summary>A Monday and Thursday plan made on <paramref name="day"/>: its workouts and how many weeks its blocks have.</summary>
    private async Task<(IReadOnlyList<Guid> Workouts, int BlockWeeks)> Plan(HttpClient client, DateOnly day)
    {
        At(day);
        var response = await client.PutAsJsonAsync("/api/plan", new
        {
            goal = "muscle",
            weekdays = new[] { 0, 3 },
            minutes = 60,
            experience = "some",
            equipment = new[] { "gym" },
            goEasy = Array.Empty<string>(),
            timeZone = "UTC",
        });
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        var made = await response.Content.ReadFromJsonAsync<JsonElement>();
        return ([.. made.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid())], made.GetProperty("blockWeeks").GetInt32());
    }

    /// <summary>The days the answer's points are on, and which of them are light. Every lift must agree, and a normal point says nothing.</summary>
    private static async Task<(IReadOnlyList<DateOnly> Days, IReadOnlyList<DateOnly> Light)> Read(HttpClient client, string range)
    {
        var numbers = await client.GetFromJsonAsync<JsonElement>($"/api/workouts/numbers?range={range}");
        var points = numbers.GetProperty("lifts").EnumerateArray().SelectMany(lift => lift.GetProperty("points").EnumerateArray())
            .Select(point => (Date: DateOnly.Parse(point.GetProperty("date").GetString()!), Light: point.TryGetProperty("light", out var light) ? light.GetBoolean() : (bool?)null))
            .ToList();
        Assert.DoesNotContain(points, point => point.Light == false);
        Assert.All(points.GroupBy(point => point.Date), day => Assert.Single(day.Select(point => point.Light).Distinct()));
        return ([.. points.Select(point => point.Date).Distinct().Order()], [.. points.Where(point => point.Light == true).Select(point => point.Date).Distinct().Order()]);
    }

    [Fact]
    public async Task Points_say_when_their_day_was_light_and_only_for_whose_plan_and_events_they_are()
    {
        var client = factory.AsUser(TestData.NewUser("light-weeks"));
        var other = factory.AsUser(TestData.NewUser("light-weeks-other"));
        var (workouts, blockWeeks) = await Plan(client, Monday);
        await Train(client, Monday, 100, workouts[0], 0);
        await Train(other, Monday, 100);
        // The plan's lighter week, lifted as hard as ever, then a day training lighter at Not 100%.
        var place = 2 * (blockWeeks - 1);
        await Train(client, Monday.AddDays(7), 100, workouts[place % workouts.Count], place);
        await Train(other, Monday.AddDays(7), 100);
        At(Monday.AddDays(14));
        var sick = await client.PostAsJsonAsync("/api/life", new { kind = "sick", from = Monday.AddDays(14), to = Monday.AddDays(15), mode = "lighter" });
        Assert.True(sick.IsSuccessStatusCode, await sick.Content.ReadAsStringAsync());
        await Train(client, Monday.AddDays(14), 100);
        await Train(other, Monday.AddDays(14), 100);

        DateOnly[] days = [Monday, Monday.AddDays(7), Monday.AddDays(14)];
        var mine = await Read(client, "30d");
        Assert.Equal(days, mine.Days);
        Assert.Equal(days[1..], mine.Light);
        // The same days with no plan and no event of their own.
        var theirs = await Read(other, "30d");
        Assert.Equal(days, theirs.Days);
        Assert.Empty(theirs.Light);
    }

    [Fact]
    public async Task A_plan_that_ended_before_the_dates_asked_for_still_counts()
    {
        var client = factory.AsUser(TestData.NewUser("light-weeks-ended"));
        foreach (var week in new[] { 0, 1, 2 })
        {
            await Train(client, Monday.AddDays(week * 7), 100);
            await Train(client, Monday.AddDays(week * 7 + 3), 100);
        }

        // Week 4 is a plan's lighter week, and the plan ends on its Friday.
        var (workouts, blockWeeks) = await Plan(client, Monday.AddDays(21));
        var place = 2 * (blockWeeks - 1);
        await Train(client, Monday.AddDays(21), 85, workouts[place % workouts.Count], place);
        await Train(client, Monday.AddDays(24), 85, workouts[(place + 1) % workouts.Count], place + 1);
        At(Monday.AddDays(25));
        Assert.True((await client.DeleteAsync("/api/plan")).IsSuccessStatusCode);

        // A week off, then one 8% down. Had the plan's week been read from the log, this would be the second low week
        // running, a real drop, and not light.
        await Train(client, Monday.AddDays(35), 92);
        await Train(client, Monday.AddDays(38), 92);

        var (days, light) = await Read(client, "7d");
        Assert.Equal([Monday.AddDays(35), Monday.AddDays(38)], days);
        Assert.Equal(days, light);
    }
}
