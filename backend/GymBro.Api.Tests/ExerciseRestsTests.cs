using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>The rest set by hand per exercise, and the plan's rest groups (README → Rest timer).</summary>
public sealed class ExerciseRestsTests
{
    private static readonly ExerciseLibrary Library = ExerciseCatalog.Current;

    private static Exercise Find(string id) => Library.Find(id) ?? throw new InvalidOperationException(id);

    [Fact]
    public void A_save_merges_and_null_forgets()
    {
        var (ok, stored) = ExerciseRests.Merge(null, new Dictionary<string, int?> { ["barbell-squat"] = 240, ["pullups"] = 90 }, Library);
        Assert.True(ok);
        Assert.Equal(["barbell-squat=240", "pullups=90"], stored!);

        (ok, stored) = ExerciseRests.Merge(stored, new Dictionary<string, int?> { ["pullups"] = null, ["side-lateral-raise"] = 60 }, Library);
        Assert.True(ok);
        Assert.Equal(new Dictionary<string, int> { ["barbell-squat"] = 240, ["side-lateral-raise"] = 60 }, ExerciseRests.Read(stored));

        (ok, stored) = ExerciseRests.Merge(stored, new Dictionary<string, int?> { ["barbell-squat"] = null, ["side-lateral-raise"] = null }, Library);
        Assert.True(ok);
        Assert.Null(stored);
    }

    [Fact]
    public void A_rest_is_a_library_exercise_and_0_to_10_minutes()
    {
        Assert.False(ExerciseRests.Merge(null, new Dictionary<string, int?> { ["not-an-exercise"] = 60 }, Library).Ok);
        Assert.False(ExerciseRests.Merge(null, new Dictionary<string, int?> { ["pullups"] = -1 }, Library).Ok);
        Assert.False(ExerciseRests.Merge(null, new Dictionary<string, int?> { ["pullups"] = PlanEdits.MaxRest + 1 }, Library).Ok);
        Assert.True(ExerciseRests.Merge(null, new Dictionary<string, int?> { ["pullups"] = 0 }, Library).Ok);
        Assert.Empty(ExerciseRests.Read(["broken", "=5", "pullups=x"]));
    }

    [Fact]
    public void Plan_rests_follow_the_groups()
    {
        Assert.Equal(180, PlanGenerator.Rest(Find("barbell-squat"), true, PlanGoals.Muscle));
        Assert.Equal(180, PlanGenerator.Rest(Find("barbell-bench-press-medium-grip"), true, PlanGoals.Muscle));
        Assert.Equal(150, PlanGenerator.Rest(Find("pullups"), true, PlanGoals.Muscle));
        Assert.Equal(105, PlanGenerator.Rest(Find("side-lateral-raise"), false, PlanGoals.Muscle));
        // Fitness takes a third off, to the 15 s; strength's first lift gets a minute more.
        Assert.Equal(105, PlanGenerator.Rest(Find("pullups"), true, PlanGoals.Fitness));
        Assert.Equal(240, PlanGenerator.Rest(Find("barbell-squat"), true, PlanGoals.Strength, first: true));
    }
}

[Collection(ApiCollection.Name)]
public sealed class ExerciseRestsEndpointTests(ApiFactory factory)
{
    [Fact]
    public async Task Rests_save_with_the_settings_merge_and_come_back_with_the_profile()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 4, 12, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("exercise-rests"));
        await TestData.PutWeighIn(client, "2026-12-04", """{"kg":80,"timeZone":"UTC"}""");
        await TestData.PutProfile(client, TestData.Profile());

        var saved = await client.PutAsJsonAsync("/api/profile/settings", new { exerciseRests = new Dictionary<string, int?> { ["barbell-squat"] = 240 } });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        saved = await client.PutAsJsonAsync("/api/profile/settings", new { exerciseRests = new Dictionary<string, int?> { ["pullups"] = 120 } });
        var body = await saved.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(240, body.GetProperty("exerciseRests").GetProperty("barbell-squat").GetInt32());
        Assert.Equal(120, body.GetProperty("exerciseRests").GetProperty("pullups").GetInt32());

        // A wrong one is turned away and the saved ones stay; null forgets one.
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync("/api/profile/settings", new { exerciseRests = new Dictionary<string, int?> { ["pullups"] = 9999 } })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync("/api/profile/settings", new { exerciseRests = new Dictionary<string, int?> { ["pullups"] = null } })).StatusCode);

        var profile = (await client.GetFromJsonAsync<JsonElement>("/api/profile")).GetProperty("profile");
        var rests = profile.GetProperty("exerciseRests");
        Assert.Equal(240, rests.GetProperty("barbell-squat").GetInt32());
        Assert.False(rests.TryGetProperty("pullups", out _));
    }
}
