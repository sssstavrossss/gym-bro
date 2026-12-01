using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Data;
using GymBro.Api.Training;
using GymBro.Api.Videos;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace GymBro.Api.Tests;

[Collection(ApiCollection.Name)]
public sealed class ExerciseVideoTests(ApiFactory factory)
{
    private RuleVideoSource Source => factory.Services.GetRequiredService<RuleVideoSource>();

    private void Reset()
    {
        factory.Services.GetRequiredService<VideoGate>().Reset();
        Source.Failing = false;
    }

    private static string Exercise(int index) => ExerciseCatalog.Current.All[index].Id;

    private static async Task<JsonElement> Videos(HttpClient client, string id)
    {
        var response = await client.GetAsync($"/api/exercises/{id}/videos");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    [Fact]
    public async Task An_exercises_videos_are_searched_once_and_kept_for_everyone_with_no_user_on_them()
    {
        Reset();
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 1, 12, 0, 0, TimeSpan.Zero);
        var id = Exercise(10);
        using var first = factory.AsUser(TestData.NewUser("videos-a"));
        using var second = factory.AsUser(TestData.NewUser("videos-b"));
        var before = Source.Calls;

        var body = await Videos(first, id);
        Assert.True(body.GetProperty("available").GetBoolean());
        var videos = body.GetProperty("videos");
        Assert.Equal(3, videos.GetArrayLength());
        Assert.Equal("testvideo01", videos[0].GetProperty("id").GetString());
        Assert.Equal(245, videos[0].GetProperty("seconds").GetInt32());
        Assert.Equal(1_200_000, videos[0].GetProperty("views").GetInt64());
        Assert.Equal(JsonValueKind.Null, videos[2].GetProperty("likes").ValueKind);

        factory.Clock.UtcNow = factory.Clock.UtcNow.AddDays(20);
        var again = await Videos(second, id);
        Assert.Equal(3, again.GetProperty("videos").GetArrayLength());
        Assert.Equal(before + 1, Source.Calls);

        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        Assert.Equal(1, await db.ExerciseVideoLists.CountAsync(list => list.ExerciseId == id));
    }

    [Fact]
    public async Task A_list_is_fetched_again_after_28_days_kept_while_youtube_fails_until_30_then_deleted()
    {
        Reset();
        var start = new DateTimeOffset(2026, 12, 2, 12, 0, 0, TimeSpan.Zero);
        factory.Clock.UtcNow = start;
        var id = Exercise(11);
        using var client = factory.AsUser(TestData.NewUser("videos-refresh"));
        var before = Source.Calls;
        await Videos(client, id);

        // Past 28 days, a refresh: it fails, and the list from before is still shown.
        factory.Clock.UtcNow = start.AddDays(29);
        Source.Failing = true;
        var kept = await Videos(client, id);
        Assert.True(kept.GetProperty("available").GetBoolean());
        Assert.Equal(3, kept.GetProperty("videos").GetArrayLength());
        Assert.Equal(before + 2, Source.Calls);

        // Past 30 days, nothing kept: the card shows its search link alone.
        factory.Clock.UtcNow = start.AddDays(31);
        var gone = await Videos(client, id);
        Assert.False(gone.GetProperty("available").GetBoolean());
        Assert.Equal(0, gone.GetProperty("videos").GetArrayLength());
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            Assert.False(await db.ExerciseVideoLists.AnyAsync(list => list.ExerciseId == id));
        }

        // YouTube back: fetched afresh.
        Source.Failing = false;
        factory.Clock.UtcNow = start.AddDays(31).AddMinutes(2);
        var back = await Videos(client, id);
        Assert.True(back.GetProperty("available").GetBoolean());
        Assert.Equal(3, back.GetProperty("videos").GetArrayLength());
        Reset();
    }

    [Fact]
    public async Task The_sweep_deletes_lists_past_30_days_opened_or_not()
    {
        Reset();
        var start = new DateTimeOffset(2026, 12, 3, 12, 0, 0, TimeSpan.Zero);
        factory.Clock.UtcNow = start;
        var old = Exercise(12);
        var recent = Exercise(13);
        using var client = factory.AsUser(TestData.NewUser("videos-sweep"));
        await Videos(client, old);
        factory.Clock.UtcNow = start.AddDays(10);
        await Videos(client, recent);

        factory.Clock.UtcNow = start.AddDays(30);
        using var scope = factory.Services.CreateScope();
        await scope.ServiceProvider.GetRequiredService<ExerciseVideos>().DeleteExpiredAsync(CancellationToken.None);
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        Assert.False(await db.ExerciseVideoLists.AnyAsync(list => list.ExerciseId == old));
        Assert.True(await db.ExerciseVideoLists.AnyAsync(list => list.ExerciseId == recent));
    }

    [Fact]
    public async Task One_person_starts_at_most_30_searches_a_day_and_an_unknown_exercise_is_404()
    {
        Reset();
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 4, 12, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("videos-limit"));
        for (var index = 0; index < VideoGate.PerPersonDaily; index++)
        {
            Assert.True((await Videos(client, Exercise(100 + index))).GetProperty("available").GetBoolean());
        }

        Assert.False((await Videos(client, Exercise(100 + VideoGate.PerPersonDaily))).GetProperty("available").GetBoolean());
        // One already kept still shows.
        Assert.True((await Videos(client, Exercise(100))).GetProperty("available").GetBoolean());

        var missing = await client.GetAsync("/api/exercises/no-such-exercise/videos");
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        Reset();
    }
}
