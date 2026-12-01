using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>The key points on each how-to card: written once, reviewed, and shipped in exercise-key-points.json.</summary>
public sealed class ExerciseKeyPointsTests
{
    [Fact]
    public void Every_exercise_with_steps_has_3_or_4_short_key_points_and_none_point_at_an_unknown_exercise()
    {
        var library = ExerciseCatalog.Current;
        Assert.All(ExerciseKeyPoints.All.Keys, id => Assert.NotNull(library.Find(id)));
        Assert.All(library.All.Where(item => item.Instructions.Count > 0), item =>
        {
            var points = ExerciseKeyPoints.For(item.Id);
            Assert.InRange(points.Count, 3, 4);
            Assert.All(points, point =>
            {
                Assert.InRange(point.Length, 8, 80);
                Assert.Equal(point.Trim(), point);
                Assert.False(point.EndsWith('.'), $"{item.Id}: “{point}” ends with a full stop");
                Assert.DoesNotContain("!", point);
            });
            Assert.Equal(points.Count, points.Distinct().Count());
        });
        Assert.All(library.All.Where(item => item.Instructions.Count == 0), item => Assert.Empty(ExerciseKeyPoints.For(item.Id)));
    }
}

[Collection(ApiCollection.Name)]
public sealed class ExerciseKeyPointsEndpointTests(ApiFactory factory)
{
    [Fact]
    public async Task An_exercise_comes_with_its_key_points()
    {
        using var client = factory.AsUser(TestData.NewUser("key-points"));
        var response = await client.GetAsync("/api/exercises/barbell-squat");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        var points = body.GetProperty("keyPoints").EnumerateArray().Select(point => point.GetString()!).ToList();
        Assert.Equal(ExerciseKeyPoints.For("barbell-squat"), points);
        Assert.InRange(points.Count, 3, 4);
    }
}
