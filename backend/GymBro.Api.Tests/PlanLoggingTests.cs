using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>Step A, PR 4: what to log, how it felt, and counting a free workout for a plan (docs/training.md, Logging and links).</summary>
[Collection(ApiCollection.Name)]
public sealed class PlanLoggingTests(ApiFactory factory)
{
    private static readonly DateTimeOffset Start = new(2026, 11, 25, 12, 0, 0, TimeSpan.Zero);
    private static readonly DateOnly Today = new(2026, 11, 25);

    private static object Answers(string goal, int[] weekdays, bool? add = null) => new
    {
        goal,
        weekdays,
        minutes = 60,
        experience = "some",
        equipment = new[] { "gym" },
        goEasy = Array.Empty<string>(),
        timeZone = "UTC",
        add,
    };

    private static async Task<JsonElement> Json(HttpResponseMessage response, HttpStatusCode expected)
    {
        Assert.Equal(expected, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static JsonElement[] Workouts(JsonElement plan) => [.. plan.GetProperty("workouts").EnumerateArray()];

    private static object EditOf(JsonElement workout, string? log = null, int? sessionMinutes = null) => new
    {
        exercises = workout.GetProperty("exercises").EnumerateArray().Select(item => new
        {
            exerciseId = item.GetProperty("exerciseId").GetString(),
            sets = item.GetProperty("sets").GetInt32(),
            repMin = item.TryGetProperty("repMin", out var min) && min.ValueKind == JsonValueKind.Number ? min.GetInt32() : (int?)null,
            repMax = item.TryGetProperty("repMax", out var max) && max.ValueKind == JsonValueKind.Number ? max.GetInt32() : (int?)null,
            seconds = item.TryGetProperty("seconds", out var s) && s.ValueKind == JsonValueKind.Number ? s.GetInt32() : (int?)null,
            restSeconds = item.GetProperty("restSeconds").GetInt32(),
            metres = item.TryGetProperty("metres", out var m) && m.ValueKind == JsonValueKind.Number ? m.GetInt32() : (int?)null,
        }).ToArray(),
        log,
        sessionMinutes,
    };

    private static string? LogOf(JsonElement workout) =>
        workout.TryGetProperty("log", out var log) && log.ValueKind == JsonValueKind.String ? log.GetString() : null;

    [Fact]
    public async Task A_workout_logs_its_own_way_only_while_it_differs_from_the_plan()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-log"));
        var plan = await Json(await client.PutAsJsonAsync("/api/plan", Answers("hyrox", [1, 5])), HttpStatusCode.Created);
        Assert.Equal(PlanLogs.Sets, plan.GetProperty("log").GetString());
        var stations = Workouts(plan)[1];
        var id = stations.GetProperty("id").GetGuid();

        // Just the session, with a usual time: kept on the workout, and a new version.
        var edited = await Json(await client.PutAsJsonAsync($"/api/plan/workouts/{id}", EditOf(stations, PlanLogs.Session, 55)), HttpStatusCode.OK);
        var after = Workouts(edited)[1];
        Assert.Equal(PlanLogs.Session, LogOf(after));
        Assert.Equal(55, after.GetProperty("sessionMinutes").GetInt32());
        Assert.Equal(2, edited.GetProperty("version").GetInt32());

        // Left out, the next edit keeps it.
        edited = await Json(await client.PutAsJsonAsync($"/api/plan/workouts/{id}", EditOf(after)), HttpStatusCode.OK);
        Assert.Equal(PlanLogs.Session, LogOf(Workouts(edited)[1]));

        // Changing the answers keeps a kept workout's own way.
        edited = await Json(await client.PutAsJsonAsync("/api/plan", Answers("hyrox", [1, 3])), HttpStatusCode.OK);
        Assert.Equal(PlanLogs.Session, LogOf(Workouts(edited).Single(item => item.GetProperty("id").GetGuid() == id)));

        // The plan logs just the session now: the workout's own way is the plan's, so it follows the plan again.
        edited = await Json(await client.PutAsJsonAsync("/api/plan/log", new { log = PlanLogs.Session }), HttpStatusCode.OK);
        Assert.Equal(PlanLogs.Session, edited.GetProperty("log").GetString());
        Assert.All(Workouts(edited), item => Assert.Null(LogOf(item)));
        var versions = edited.GetProperty("version").GetInt32();

        // The same again changes nothing.
        Assert.Equal(versions, (await Json(await client.PutAsJsonAsync("/api/plan/log", new { log = PlanLogs.Session }), HttpStatusCode.OK)).GetProperty("version").GetInt32());

        // Setting a workout to the plan's own way stores nothing.
        var first = Workouts(edited)[0];
        edited = await Json(await client.PutAsJsonAsync($"/api/plan/workouts/{first.GetProperty("id").GetGuid()}", EditOf(first, PlanLogs.Session)), HttpStatusCode.OK);
        Assert.Null(LogOf(Workouts(edited)[0]));

        // Unknown ways and times are refused.
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync("/api/plan/log", new { log = "minutes" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync($"/api/plan/workouts/{id}", EditOf(after, "laps"))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync($"/api/plan/workouts/{id}", EditOf(after, PlanLogs.Session, 2))).StatusCode);
    }

    [Fact]
    public async Task Just_the_session_saves_with_no_sets_and_how_it_felt()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-session"));
        var plan = await Json(await client.PutAsJsonAsync("/api/plan", Answers("hyrox", [1, 5])), HttpStatusCode.Created);
        var stations = Workouts(plan)[1].GetProperty("id").GetGuid();
        var id = Guid.NewGuid();
        var saved = await Json(await client.PutAsJsonAsync($"/api/workouts/{id}", new
        {
            date = Today,
            timeZone = "UTC",
            kind = "hybrid",
            name = "Stations A",
            status = "done",
            startedAt = Start.AddMinutes(-55),
            endedAt = Start,
            notes = "Sled felt heavy",
            effort = 5,
            planWorkoutId = stations,
            sequencePosition = 1,
        }), HttpStatusCode.Created);
        Assert.Equal(5, saved.GetProperty("effort").GetInt32());
        Assert.Equal("Sled felt heavy", saved.GetProperty("notes").GetString());
        Assert.Empty(saved.GetProperty("sets").EnumerateArray());
        Assert.Equal(plan.GetProperty("id").GetGuid(), saved.GetProperty("plan").GetProperty("id").GetGuid());

        // History's rows carry how it felt.
        var list = await client.GetFromJsonAsync<JsonElement>($"/api/workouts?from={Today:yyyy-MM-dd}&to={Today:yyyy-MM-dd}");
        var row = list.GetProperty("workouts").EnumerateArray().Single(item => item.GetProperty("id").GetGuid() == id);
        Assert.Equal(5, row.GetProperty("effort").GetInt32());

        // Only easy, steady and hard.
        var refused = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new { date = Today, timeZone = "UTC", status = "done", effort = 7 });
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Contains(WorkoutRules.UnknownEffort, await refused.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task A_plan_workout_keeps_whose_turn_it_took()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-turn"));
        var plan = await Json(await client.PutAsJsonAsync("/api/plan", Answers("muscle", [0, 1, 3, 4])), HttpStatusCode.Created);
        var ids = Workouts(plan).Select(item => (Guid?)item.GetProperty("id").GetGuid()).ToArray();
        var url = $"/api/workouts/{Guid.NewGuid()}";
        async Task<Guid?> Saved(object body)
        {
            Assert.True((await client.PutAsJsonAsync(url, body)).IsSuccessStatusCode);
            var turn = (await client.GetFromJsonAsync<JsonElement>(url)).GetProperty("planTurnId");
            return turn.ValueKind == JsonValueKind.Null ? null : turn.GetGuid();
        }

        // The second one, swapped in for the first.
        Assert.Equal(ids[0], await Saved(new { date = Today, timeZone = "UTC", status = "done", planWorkoutId = ids[1], sequencePosition = 0, planTurnId = ids[0] }));
        // Saved again by an app that doesn't know of turns: it keeps it.
        Assert.Equal(ids[0], await Saved(new { date = Today, timeZone = "UTC", status = "done", planWorkoutId = ids[1], sequencePosition = 0, notes = "Good" }));
        // Its own turn is none of another's.
        Assert.Null(await Saved(new { date = Today, timeZone = "UTC", status = "done", planWorkoutId = ids[1], sequencePosition = 1, planTurnId = ids[1] }));
        // Off the plan it took nobody's.
        Assert.Null(await Saved(new { date = Today, timeZone = "UTC", status = "done" }));
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync(url, new { date = Today, timeZone = "UTC", status = "done", planTurnId = ids[0] })).StatusCode);
    }

    [Fact]
    public async Task A_free_workout_counts_as_an_extra_for_a_plan_or_for_none()
    {
        factory.Clock.UtcNow = Start;
        var client = factory.AsUser(TestData.NewUser("plan-extra"));
        var plan = await Json(await client.PutAsJsonAsync("/api/plan", Answers("muscle", [0, 2, 4])), HttpStatusCode.Created);
        var planId = plan.GetProperty("id").GetGuid();
        var id = Guid.NewGuid();
        object Free(string? planLink, Guid? linkTo) => new { date = Today, timeZone = "UTC", status = "done", planLink, planId = linkTo };

        // Not answered: no plan, no link.
        var saved = await Json(await client.PutAsJsonAsync($"/api/workouts/{id}", Free(null, null)), HttpStatusCode.Created);
        Assert.Equal(JsonValueKind.Null, saved.GetProperty("planLink").ValueKind);
        Assert.Equal(JsonValueKind.Null, saved.GetProperty("plan").ValueKind);

        // An extra: the plan and its version, no block or week, and the plan's next workout stays next.
        saved = await Json(await client.PutAsJsonAsync($"/api/workouts/{id}", Free(PlanLinks.Extra, planId)), HttpStatusCode.OK);
        Assert.Equal(PlanLinks.Extra, saved.GetProperty("planLink").GetString());
        var stamp = saved.GetProperty("plan");
        Assert.Equal(planId, stamp.GetProperty("id").GetGuid());
        Assert.Equal(1, stamp.GetProperty("version").GetInt32());
        Assert.Equal(JsonValueKind.Null, stamp.GetProperty("block").ValueKind);
        var now = (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans")[0];
        Assert.Equal(JsonValueKind.Null, now.GetProperty("lastPosition").ValueKind);

        // Not part of a plan: the plan goes.
        saved = await Json(await client.PutAsJsonAsync($"/api/workouts/{id}", Free(PlanLinks.None, null)), HttpStatusCode.OK);
        Assert.Equal(PlanLinks.None, saved.GetProperty("planLink").GetString());
        Assert.Equal(JsonValueKind.Null, saved.GetProperty("plan").ValueKind);

        // As the plan's next workout: a plan workout, marked as counted after, so History can change it again.
        var next = Workouts(plan)[0].GetProperty("id").GetGuid();
        saved = await Json(await client.PutAsJsonAsync($"/api/workouts/{id}", new { date = Today, timeZone = "UTC", status = "done", planWorkoutId = next, sequencePosition = 0, planLink = PlanLinks.Instead }), HttpStatusCode.OK);
        Assert.Equal(PlanLinks.Instead, saved.GetProperty("planLink").GetString());
        Assert.Equal(1, saved.GetProperty("plan").GetProperty("block").GetInt32());
        now = (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans")[0];
        Assert.Equal(0, now.GetProperty("lastPosition").GetInt32());

        // Wrong shapes, and someone else's plan, are refused.
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", Free(PlanLinks.Extra, null))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", Free(PlanLinks.None, planId))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", Free("maybe", null))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", Free(PlanLinks.Instead, null))).StatusCode);
        var stranger = factory.AsUser(TestData.NewUser("plan-extra-stranger"));
        var theirs = await stranger.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", Free(PlanLinks.Extra, planId));
        Assert.Equal(HttpStatusCode.BadRequest, theirs.StatusCode);
        Assert.Contains("That plan is not known.", await theirs.Content.ReadAsStringAsync());
    }
}
