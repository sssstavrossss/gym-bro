using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Data;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>Share links: what a link carries of a plan (docs/training.md → Sharing a plan).</summary>
public sealed class PlanShareTests
{
    private static readonly ExerciseLibrary Library = ExerciseCatalog.Current;

    [Fact]
    public void A_code_is_twelve_random_letters_and_digits_without_look_alikes()
    {
        var codes = Enumerable.Range(0, 500).Select(_ => PlanShares.NewToken()).ToList();
        Assert.All(codes, code => Assert.True(PlanShares.IsToken(code), code));
        Assert.Equal(codes.Count, codes.Distinct(StringComparer.Ordinal).Count());
        Assert.DoesNotContain(codes, code => code.IndexOfAny(['0', 'O', '1', 'I', 'l']) >= 0);

        Assert.False(PlanShares.IsToken(null));
        Assert.False(PlanShares.IsToken("abc"));
        Assert.False(PlanShares.IsToken("abcdefghijk0"));
        Assert.False(PlanShares.IsToken("abcdefghijk/"));
        Assert.False(PlanShares.IsToken(Guid.NewGuid().ToString()));
    }

    [Fact]
    public void A_link_shares_an_ordinary_weeks_sets_before_the_priorities_grow_them()
    {
        var warmUp = new PlanExercise("cat-cow", 1, null, null, 30, 0);
        var workouts = new List<PlanWorkout>
        {
            new(Guid.NewGuid(), "Upper A", 55,
            [
                new("barbell-bench-press-medium-grip", 4, 6, 10, null, 165, Lean: 1, Grow: 1, RestCut: 15),
                new("dumbbell-flyes", 3, 10, 15, null, 60, Added: true),
                new("side-lateral-raise", 3, 12, 15, null, 60, Superset: true),
                new("seated-cable-rows", 3, 8, 12, null, 120, Origin: "bent-over-barbell-row", SwappedFrom: "bent-over-barbell-row"),
            ], Edited: true, WarmUp: [warmUp], CoolDown: [warmUp]),
            new(Guid.NewGuid(), "Finisher", 20,
            [
                new("kettlebell-swing", 1, 15, 15, null, 0, Format: BlockFormats.Emom, Minutes: 10, Added: true),
                new("goblet-squat", 1, 10, 10, null, 0, Superset: true),
                new("push-ups", 1, 10, 10, null, 0, Superset: true),
            ]),
        };

        var shared = PlanShares.Workouts(workouts);

        var upper = shared[0];
        Assert.Equal(Guid.Empty, upper.Id);
        Assert.False(upper.Edited);
        Assert.Null(upper.WarmUp);
        Assert.Null(upper.CoolDown);
        // The priority's exercise goes (the same priorities bring it in again), and the rest as made is back.
        Assert.Equal(["barbell-bench-press-medium-grip", "side-lateral-raise", "seated-cable-rows"], upper.Exercises.Select(item => item.ExerciseId));
        Assert.Equal((4, 180, 0, 0, 0), (upper.Exercises[0].Sets, upper.Exercises[0].RestSeconds, upper.Exercises[0].Lean, upper.Exercises[0].Grow, upper.Exercises[0].RestCut));
        // Its pair went with the priority's exercise: it's on its own now.
        Assert.False(upper.Exercises[1].Superset);
        Assert.Equal((null, null), (upper.Exercises[2].Origin, upper.Exercises[2].SwappedFrom));

        // A circuit whose first went: the next leads it, with its clock.
        var finisher = shared[1].Exercises;
        Assert.Equal(["goblet-squat", "push-ups"], finisher.Select(item => item.ExerciseId));
        Assert.Equal((false, BlockFormats.Emom, 10), (finisher[0].Superset, finisher[0].Format, finisher[0].Minutes));
        Assert.True(finisher[1].Superset);
    }

    [Fact]
    public void A_library_plan_shares_as_written_until_its_workouts_are_changed_by_hand()
    {
        var running = PlanLibrary.Find("start-running")!;
        var plan = new TrainingPlan
        {
            Id = Guid.NewGuid(),
            Kind = PlanKinds.Cardio,
            Name = running.Name,
            LibraryId = running.Id,
            Goal = PlanGoals.Fitness,
            Weekdays = [1, 3, 5],
            Minutes = 30,
            Log = PlanLogs.Session,
            Workouts = PlanWorkouts.Serialize([new PlanWorkout(Guid.NewGuid(), "Mine", 20, [])]),
        };

        var (written, workouts) = PlanShares.Content(plan, edited: false, Library);
        Assert.Equal((running.Id, 3), (written.Id, written.Days));
        Assert.Equal([1, 3, 5], written.Sample);
        Assert.Equal(running.Workouts.Select(item => item.Name), workouts.Select(item => item.Name));
        Assert.All(workouts, workout => Assert.Equal(running.Weeks!.Count, workout.Weeks!.Count));

        (written, workouts) = PlanShares.Content(plan, edited: true, Library);
        Assert.Equal("", written.Id);
        Assert.Equal(running.Name, written.Name);
        Assert.Equal(["Mine"], workouts.Select(item => item.Name));
    }
}

/// <summary>The share link endpoints: make, open, use, stop, and Undo for each.</summary>
[Collection(ApiCollection.Name)]
public sealed class PlanShareEndpointTests(ApiFactory factory)
{
    private static readonly DateTimeOffset Start = new(2026, 12, 17, 12, 0, 0, TimeSpan.Zero);

    private static Guid Id(JsonElement item) => item.GetProperty("id").GetGuid();

    private static async Task<JsonElement> Json(HttpResponseMessage response, HttpStatusCode status)
    {
        Assert.True(status == response.StatusCode, $"{response.RequestMessage?.Method} {response.RequestMessage?.RequestUri}: {response.StatusCode} {await response.Content.ReadAsStringAsync()}");
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static async Task<JsonElement> Built(HttpClient client) => await Json(
        await client.PutAsJsonAsync("/api/plan", new { goal = "muscle", weekdays = new[] { 0, 1, 3, 4 }, minutes = 60, experience = "some", equipment = new[] { "gym" }, goEasy = new[] { "shoulders" }, timeZone = "UTC" }),
        HttpStatusCode.Created);

    private static async Task<HttpClient> HomeKnees(ApiFactory factory, string label)
    {
        var client = factory.AsUser(TestData.NewUser(label));
        await TestData.PutWeighIn(client, "2026-12-17", """{"kg":70.2,"timeZone":"UTC"}""");
        await TestData.PutProfile(client, TestData.Profile());
        var saved = await client.PutAsJsonAsync("/api/profile/settings", new { training = new { minutes = 45, experience = "some", equipment = new[] { "home" }, goEasy = new[] { "knees" } } });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        return client;
    }

    [Fact]
    public async Task A_link_opens_the_plan_fitted_to_whoever_opens_it_and_Use_this_plan_makes_it_theirs()
    {
        factory.Clock.UtcNow = Start;
        var sharer = factory.AsUser(TestData.NewUser("share-sharer"));
        var plan = await Built(sharer);
        Assert.Equal(JsonValueKind.Null, plan.GetProperty("share").ValueKind);

        // Send a link: made the first time, the same after.
        var link = await Json(await sharer.PostAsync($"/api/plans/{Id(plan)}/share", null), HttpStatusCode.Created);
        var token = link.GetProperty("token").GetString()!;
        Assert.True(PlanShares.IsToken(token));
        Assert.Equal(0, link.GetProperty("started").GetInt32());
        var again = await Json(await sharer.PostAsJsonAsync($"/api/plans/{Id(plan)}/share", new { }), HttpStatusCode.OK);
        Assert.Equal(token, again.GetProperty("token").GetString());
        var mine = (await sharer.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans")[0];
        Assert.Equal(token, mine.GetProperty("share").GetProperty("token").GetString());

        // Someone with a home gym and sore knees opens it: fitted to them, and nothing of the sharer's goes with it.
        var friend = await HomeKnees(factory, "share-friend");
        var raw = await (await friend.GetAsync($"/api/shared/{token}")).Content.ReadAsStringAsync();
        var shared = JsonDocument.Parse(raw).RootElement;
        Assert.Equal(("gym", "upper_lower", "muscle", "sets"), (
            shared.GetProperty("kind").GetString(), shared.GetProperty("split").GetString(), shared.GetProperty("goal").GetString(), shared.GetProperty("log").GetString()));
        Assert.Equal(JsonValueKind.Null, shared.GetProperty("name").ValueKind);
        Assert.Equal([0, 1, 3, 4], shared.GetProperty("weekdays").EnumerateArray().Select(day => day.GetInt32()));
        Assert.Equal((60, 6, true), (shared.GetProperty("minutes").GetInt32(), shared.GetProperty("blockWeeks").GetInt32(), shared.GetProperty("lighterWeek").GetBoolean()));
        Assert.Equal(JsonValueKind.Null, shared.GetProperty("library").ValueKind);
        Assert.Equal(JsonValueKind.Null, shared.GetProperty("mine").ValueKind);
        Assert.Equal(JsonValueKind.Null, shared.GetProperty("started").ValueKind);
        var fit = shared.GetProperty("fit");
        Assert.Equal(plan.GetProperty("workouts").GetArrayLength(), fit.GetProperty("workouts").GetArrayLength());
        Assert.Contains(fit.GetProperty("changes").EnumerateArray(), change => change.GetProperty("why").GetString() == "kit");
        Assert.Contains(fit.GetProperty("changes").EnumerateArray(), change => change.GetProperty("why").GetString() == "easy");
        Assert.All(fit.GetProperty("workouts").EnumerateArray(), workout => Assert.True(workout.GetProperty("minutes").GetInt32() <= 45));
        foreach (var word in new[] { "goEasy", "shoulders", "equipment", "experience", "userId", "history", "kg", Id(plan).ToString() })
        {
            Assert.DoesNotContain($"\"{word}\"", raw, StringComparison.OrdinalIgnoreCase);
        }

        // Use this plan: theirs, on their days, named as the app shows it, and it remembers the link.
        var used = await Json(await friend.PostAsJsonAsync($"/api/shared/{token}", new { weekdays = new[] { 0, 2, 4, 5 }, name = "Upper / Lower" }), HttpStatusCode.Created);
        Assert.Equal(("shared", "custom", "Upper / Lower"), (used.GetProperty("source").GetString(), used.GetProperty("split").GetString(), used.GetProperty("name").GetString()));
        Assert.Equal([0, 2, 4, 5], used.GetProperty("weekdays").EnumerateArray().Select(day => day.GetInt32()));
        Assert.Equal(45, used.GetProperty("minutes").GetInt32());
        Assert.Equal(["knees"], used.GetProperty("goEasy").EnumerateArray().Select(item => item.GetString()));
        Assert.Equal(JsonValueKind.Null, used.GetProperty("share").ValueKind);
        var opened = await friend.GetFromJsonAsync<JsonElement>($"/api/shared/{token}");
        Assert.Equal(Id(used), opened.GetProperty("started").GetProperty("planId").GetGuid());
        Assert.Equal("2026-12-17", opened.GetProperty("started").GetProperty("on").GetString());
        var history = await friend.GetFromJsonAsync<JsonElement>($"/api/plans/{Id(used)}/history");
        Assert.Equal("shared", history.GetProperty("source").GetString());

        // The sharer sees a number, never who.
        var count = await Json(await sharer.PostAsync($"/api/plans/{Id(plan)}/share", null), HttpStatusCode.OK);
        Assert.Equal(1, count.GetProperty("started").GetInt32());

        // Their own link opens their plan, and isn't started again.
        var own = await sharer.GetFromJsonAsync<JsonElement>($"/api/shared/{token}");
        Assert.Equal(Id(plan), own.GetProperty("mine").GetGuid());
        Assert.Equal(HttpStatusCode.Conflict, (await sharer.PostAsJsonAsync($"/api/shared/{token}", new { weekdays = new[] { 1 } })).StatusCode);

        // A copy is theirs: the sharer's changes don't reach it.
        var changed = await Json(await sharer.PutAsJsonAsync("/api/plan", new { planId = Id(plan), goal = "muscle", weekdays = new[] { 0, 2, 4 }, minutes = 60, experience = "some", equipment = new[] { "gym" }, timeZone = "UTC" }), HttpStatusCode.OK);
        Assert.Equal("full_body", changed.GetProperty("split").GetString());
        var now = await friend.GetFromJsonAsync<JsonElement>($"/api/shared/{token}");
        Assert.Equal(("full_body", 3), (now.GetProperty("split").GetString(), now.GetProperty("weekdays").GetArrayLength()));
        var theirs = (await friend.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans")[0];
        Assert.Equal(used.GetProperty("workouts").GetArrayLength(), theirs.GetProperty("workouts").GetArrayLength());

        // Undo Use this plan: it goes, and the count with it.
        Assert.Equal(HttpStatusCode.NoContent, (await friend.PostAsync($"/api/plans/{Id(used)}/undo", null)).StatusCode);
        Assert.Equal(0, (await Json(await sharer.PostAsync($"/api/plans/{Id(plan)}/share", null), HttpStatusCode.OK)).GetProperty("started").GetInt32());
    }

    [Fact]
    public async Task A_stopped_link_no_longer_opens_Undo_opens_it_again_and_a_new_link_is_a_new_code()
    {
        factory.Clock.UtcNow = Start;
        var sharer = factory.AsUser(TestData.NewUser("share-stop"));
        var plan = await Built(sharer);
        var token = (await Json(await sharer.PostAsync($"/api/plans/{Id(plan)}/share", null), HttpStatusCode.Created)).GetProperty("token").GetString();
        var friend = factory.AsUser(TestData.NewUser("share-stop-friend"));
        Assert.Equal(HttpStatusCode.OK, (await friend.GetAsync($"/api/shared/{token}")).StatusCode);

        // Stop the link.
        Assert.Equal(HttpStatusCode.NoContent, (await sharer.DeleteAsync($"/api/plans/{Id(plan)}/share")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await sharer.DeleteAsync($"/api/plans/{Id(plan)}/share")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await friend.GetAsync($"/api/shared/{token}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await friend.PostAsJsonAsync($"/api/shared/{token}", new { weekdays = new[] { 1 } })).StatusCode);
        Assert.Equal(JsonValueKind.Null, (await sharer.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans")[0].GetProperty("share").ValueKind);

        // Undo: the same link opens again; any other code can't be brought back.
        Assert.Equal(HttpStatusCode.Conflict, (await sharer.PostAsync($"/api/plans/{Id(plan)}/share/{PlanShares.NewToken()}", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await friend.PostAsync($"/api/plans/{Id(plan)}/share/{token}", null)).StatusCode);
        var back = await Json(await sharer.PostAsync($"/api/plans/{Id(plan)}/share/{token}", null), HttpStatusCode.OK);
        Assert.Equal(HttpStatusCode.Conflict, (await sharer.PostAsync($"/api/plans/{Id(plan)}/share/{token}", null)).StatusCode);
        Assert.Equal(token, back.GetProperty("token").GetString());
        Assert.Equal(HttpStatusCode.OK, (await friend.GetAsync($"/api/shared/{token}")).StatusCode);

        // Stopped again, a new link is a new address and the old one stays stopped.
        Assert.Equal(HttpStatusCode.NoContent, (await sharer.DeleteAsync($"/api/plans/{Id(plan)}/share")).StatusCode);
        var fresh = (await Json(await sharer.PostAsync($"/api/plans/{Id(plan)}/share", null), HttpStatusCode.Created)).GetProperty("token").GetString();
        Assert.NotEqual(token, fresh);
        Assert.Equal(HttpStatusCode.NotFound, (await friend.GetAsync($"/api/shared/{token}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await friend.GetAsync($"/api/shared/{fresh}")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await sharer.PostAsync($"/api/plans/{Id(plan)}/share/{token}", null)).StatusCode);

        // Not theirs, not a code, no such code.
        Assert.Equal(HttpStatusCode.NotFound, (await friend.PostAsync($"/api/plans/{Id(plan)}/share", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await friend.DeleteAsync($"/api/plans/{Id(plan)}/share")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await friend.GetAsync("/api/shared/nope")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await friend.GetAsync($"/api/shared/{PlanShares.NewToken()}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await friend.GetAsync($"/api/shared/{Id(plan)}")).StatusCode);
    }

    [Fact]
    public async Task A_past_plan_shares_as_it_ended_and_deleting_it_stops_the_link_but_not_the_copies()
    {
        factory.Clock.UtcNow = Start;
        var sharer = factory.AsUser(TestData.NewUser("share-past"));
        var plan = await Built(sharer);
        Assert.Equal(HttpStatusCode.NoContent, (await sharer.DeleteAsync("/api/plan")).StatusCode);
        var token = (await Json(await sharer.PostAsync($"/api/plans/{Id(plan)}/share", null), HttpStatusCode.Created)).GetProperty("token").GetString();
        var past = Assert.Single((await sharer.GetFromJsonAsync<JsonElement>("/api/plans/past")).EnumerateArray());
        Assert.Equal(token, past.GetProperty("share").GetProperty("token").GetString());

        var friend = factory.AsUser(TestData.NewUser("share-past-friend"));
        Assert.Equal(4, (await friend.GetFromJsonAsync<JsonElement>($"/api/shared/{token}")).GetProperty("fit").GetProperty("workouts").GetArrayLength());
        Assert.Equal(HttpStatusCode.BadRequest, (await friend.PostAsJsonAsync($"/api/shared/{token}", new { weekdays = Array.Empty<int>() })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await friend.PostAsJsonAsync($"/api/shared/{token}", new { weekdays = new[] { 7 } })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await friend.PostAsJsonAsync($"/api/shared/{token}", new { weekdays = new[] { 1 }, name = new string('x', 31) })).StatusCode);
        var used = await Json(await friend.PostAsJsonAsync($"/api/shared/{token}", new { weekdays = new[] { 1, 3, 5, 6 } }), HttpStatusCode.Created);
        Assert.Equal(JsonValueKind.Null, used.GetProperty("name").ValueKind);

        // Deleted, its link goes; the plan started from it stays theirs.
        Assert.Equal(HttpStatusCode.NoContent, (await sharer.DeleteAsync($"/api/plans/{Id(plan)}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await friend.GetAsync($"/api/shared/{token}")).StatusCode);
        var theirs = Assert.Single((await friend.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans").EnumerateArray());
        Assert.Equal((Id(used), "shared"), (Id(theirs), theirs.GetProperty("source").GetString()));
    }

    [Fact]
    public async Task A_library_plan_shares_as_written_with_its_weeks_until_its_workouts_are_edited()
    {
        factory.Clock.UtcNow = Start;
        var sharer = factory.AsUser(TestData.NewUser("share-library"));
        var plan = await Json(await sharer.PostAsJsonAsync("/api/plans/library/strength-3", new { weekdays = new[] { 0, 2, 4 } }), HttpStatusCode.Created);
        var token = (await Json(await sharer.PostAsync($"/api/plans/{Id(plan)}/share", null), HttpStatusCode.Created)).GetProperty("token").GetString();

        var friend = factory.AsUser(TestData.NewUser("share-library-friend"));
        var shared = await friend.GetFromJsonAsync<JsonElement>($"/api/shared/{token}");
        Assert.Equal(("strength-3", "Strength 3 days"), (shared.GetProperty("library").GetString(), shared.GetProperty("name").GetString()));
        var used = await Json(await friend.PostAsJsonAsync($"/api/shared/{token}", new { weekdays = new[] { 1, 3, 5 } }), HttpStatusCode.Created);
        Assert.Equal(("shared", "strength-3"), (used.GetProperty("source").GetString(), used.GetProperty("library").GetString()));

        // Edited by hand, it's the sharer's own plan: shared as it is.
        var first = plan.GetProperty("workouts")[0];
        var edit = new { exercises = new[] { new { exerciseId = "barbell-squat", sets = 5, repMin = 3, repMax = 5, seconds = (int?)null, restSeconds = 180 } } };
        Assert.Equal(HttpStatusCode.OK, (await sharer.PutAsJsonAsync($"/api/plan/workouts/{Id(first)}", edit)).StatusCode);
        shared = await friend.GetFromJsonAsync<JsonElement>($"/api/shared/{token}");
        Assert.Equal(JsonValueKind.Null, shared.GetProperty("library").ValueKind);
        Assert.Equal("Strength 3 days", shared.GetProperty("name").GetString());
        Assert.Equal(["barbell-squat"], shared.GetProperty("fit").GetProperty("workouts")[0].GetProperty("exercises").EnumerateArray().Select(item => item.GetProperty("exerciseId").GetString()));
    }

    [Fact]
    public async Task A_library_plan_changed_to_try_something_for_a_stuck_lift_shares_as_it_is()
    {
        factory.Clock.UtcNow = Start;
        var sharer = factory.AsUser(TestData.NewUser("share-library-try"));
        var plan = await Json(await sharer.PostAsJsonAsync("/api/plans/library/strength-3", new { weekdays = new[] { 0, 2, 4 } }), HttpStatusCode.Created);
        var token = (await Json(await sharer.PostAsync($"/api/plans/{Id(plan)}/share", null), HttpStatusCode.Created)).GetProperty("token").GetString();
        await Json(await sharer.PutAsJsonAsync("/api/plan/tries/barbell-squat", new { answer = "reps" }), HttpStatusCode.OK);

        var shared = await factory.AsUser(TestData.NewUser("share-library-try-friend")).GetFromJsonAsync<JsonElement>($"/api/shared/{token}");
        Assert.Equal(JsonValueKind.Null, shared.GetProperty("library").ValueKind);
    }

    [Fact]
    public async Task A_running_plan_that_follows_its_weeks_shares_them()
    {
        factory.Clock.UtcNow = Start;
        var sharer = factory.AsUser(TestData.NewUser("share-weeks"));
        var plan = await Json(await sharer.PostAsJsonAsync("/api/plans/library/start-running", new { weekdays = new[] { 1, 3, 6 } }), HttpStatusCode.Created);
        var token = (await Json(await sharer.PostAsync($"/api/plans/{Id(plan)}/share", null), HttpStatusCode.Created)).GetProperty("token").GetString();

        var friend = factory.AsUser(TestData.NewUser("share-weeks-friend"));
        var shared = await friend.GetFromJsonAsync<JsonElement>($"/api/shared/{token}");
        Assert.Equal(("cardio", "start-running", 9, "session"), (
            shared.GetProperty("kind").GetString(), shared.GetProperty("library").GetString(), shared.GetProperty("weeks").GetInt32(), shared.GetProperty("log").GetString()));
        var used = await Json(await friend.PostAsJsonAsync($"/api/shared/{token}", new { weekdays = new[] { 0, 2, 5 } }), HttpStatusCode.Created);
        Assert.Equal(1, used.GetProperty("weeks").GetProperty("week").GetInt32());
    }
}
