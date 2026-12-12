using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>Several plans at once, one active per kind (docs/training.md, Plan history → Several plans).</summary>
[Collection(ApiCollection.Name)]
public sealed class SeveralPlansTests(ApiFactory factory)
{
    private static readonly DateTimeOffset Start = new(2026, 11, 25, 12, 0, 0, TimeSpan.Zero);

    private static object Answers(string goal, int[] weekdays, Guid? planId = null, bool? add = null, bool? startOver = null) => new
    {
        goal,
        weekdays,
        minutes = 60,
        experience = "some",
        equipment = new[] { "gym" },
        goEasy = Array.Empty<string>(),
        timeZone = "UTC",
        planId,
        add,
        startOver,
    };

    private static async Task<JsonElement> Put(HttpClient client, object answers, HttpStatusCode expected)
    {
        var response = await client.PutAsJsonAsync("/api/plan", answers);
        Assert.Equal(expected, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static async Task<JsonElement[]> Plans(HttpClient client) =>
        [.. (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans").EnumerateArray()];

    private static Guid Id(JsonElement plan) => plan.GetProperty("id").GetGuid();

    [Fact]
    public async Task A_plan_of_another_kind_runs_beside_and_one_of_the_same_kind_takes_over()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("several-plans"));
        var gym = await Put(client, Answers("muscle", [0, 2, 4]), HttpStatusCode.Created);
        var hyrox = await Put(client, Answers("hyrox", [1, 5], add: true), HttpStatusCode.Created);
        Assert.Equal(PlanKinds.Hybrid, hyrox.GetProperty("kind").GetString());

        // Both run, Gym first; `plan` is the first, for an app from before several plans.
        var plans = await Plans(client);
        Assert.Equal([Id(gym), Id(hyrox)], plans.Select(Id));
        Assert.Equal(Id(gym), Id((await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plan")));

        // Editing one leaves the other as it was.
        var edited = await Put(client, Answers("hyrox", [1, 3, 5], planId: Id(hyrox)), HttpStatusCode.OK);
        Assert.Equal(Id(hyrox), Id(edited));
        Assert.Equal(3, edited.GetProperty("weekdays").GetArrayLength());
        Assert.Equal(1, (await Plans(client))[0].GetProperty("version").GetInt32());

        // With no plan named and no Add (an app from before several plans), the first plan changes.
        Assert.Equal(Id(gym), Id(await Put(client, Answers("muscle", [0, 2, 4, 5]), HttpStatusCode.OK)));

        // A new Gym plan takes over from the Gym one; Hyrox carries on.
        var strength = await Put(client, Answers("strength", [0, 3], add: true), HttpStatusCode.Created);
        plans = await Plans(client);
        Assert.Equal([Id(strength), Id(hyrox)], plans.Select(Id));
        var past = await client.GetFromJsonAsync<JsonElement>("/api/plans/past");
        var ended = Assert.Single(past.EnumerateArray());
        Assert.Equal(Id(gym), Id(ended));
        Assert.Equal("replaced", ended.GetProperty("endReason").GetString());
        Assert.Equal(strength.GetProperty("split").GetString(), ended.GetProperty("replacedBy").GetProperty("split").GetString());

        // Use again ends only the plan of its kind.
        var again = await client.PostAsync($"/api/plans/{Id(gym)}/again", null);
        Assert.Equal(HttpStatusCode.Created, again.StatusCode);
        var back = await again.Content.ReadFromJsonAsync<JsonElement>();
        plans = await Plans(client);
        Assert.Equal([Id(back), Id(hyrox)], plans.Select(Id));
    }

    [Fact]
    public async Task Each_plan_has_its_own_workouts_lighter_week_and_end()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("several-plans-own"));
        var gym = await Put(client, Answers("muscle", [0, 2, 4]), HttpStatusCode.Created);
        var hyrox = await Put(client, Answers("hyrox", [1, 5], add: true), HttpStatusCode.Created);
        var hyroxWorkout = hyrox.GetProperty("workouts")[0];

        // A workout edit finds its own plan.
        var edit = await client.PutAsJsonAsync($"/api/plan/workouts/{hyroxWorkout.GetProperty("id").GetGuid()}", new
        {
            name = "Engine",
            exercises = hyroxWorkout.GetProperty("exercises"),
        });
        Assert.Equal(HttpStatusCode.OK, edit.StatusCode);
        var edited = await edit.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(Id(hyrox), Id(edited));
        Assert.Equal("Engine", edited.GetProperty("workouts")[0].GetProperty("name").GetString());

        // Go lighter on one plan only.
        var lighter = await client.PutAsJsonAsync($"/api/plan/lighter?planId={Id(hyrox)}", new { position = 0 });
        Assert.Equal(HttpStatusCode.OK, lighter.StatusCode);
        var plans = await Plans(client);
        Assert.Equal(JsonValueKind.Null, plans[0].GetProperty("lighterFrom").ValueKind);
        Assert.Equal(0, plans[1].GetProperty("lighterFrom").GetInt32());

        // Ending one keeps the other; a plan that isn't active is not found.
        Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync($"/api/plan?planId={Id(gym)}")).StatusCode);
        Assert.Equal([Id(hyrox)], (await Plans(client)).Select(Id));
        Assert.Equal(HttpStatusCode.NotFound, (await client.PutAsJsonAsync($"/api/plan/lighter?planId={Id(gym)}", new { position = 0 })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await client.PutAsJsonAsync("/api/plan", Answers("muscle", [0, 2, 4], planId: Id(gym)))).StatusCode);
    }

    [Fact]
    public async Task A_week_counts_every_plans_days()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("several-plans-weeks"));
        await Put(client, Answers("muscle", [0, 2, 4]), HttpStatusCode.Created);
        await Put(client, Answers("hyrox", [1, 5], add: true), HttpStatusCode.Created);
        var weeks = await client.GetFromJsonAsync<JsonElement>("/api/workouts/weeks");
        Assert.Equal(5, weeks.GetProperty("plan").GetProperty("days").GetInt32());
    }
}
