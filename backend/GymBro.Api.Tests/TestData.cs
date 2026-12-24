using System.Net.Http.Json;
using System.Text;
using System.Text.Json;

namespace GymBro.Api.Tests;

public static class TestData
{
    public static HttpClient AsUser(this ApiFactory factory, string objectId)
    {
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Test-Oid", objectId);
        client.DefaultRequestHeaders.Add("X-Test-Name", "Test User");
        return client;
    }

    /// <summary>The workout Up next shows for a plan and whose turn it is, as the app works it out from its turns (lib/turns.ts).</summary>
    public static (Guid Workout, Guid Turn) UpNext(JsonElement plan)
    {
        var turns = plan.GetProperty("turns");
        var order = turns.GetProperty("order").EnumerateArray().Select(item => item.GetGuid()).ToList();
        var instead = turns.GetProperty("instead").EnumerateObject().ToDictionary(item => Guid.Parse(item.Name), item => item.Value.GetGuid());
        var from = turns.GetProperty("last") is { ValueKind: JsonValueKind.String } last ? order.IndexOf(last.GetGuid()) + 1 : 0;
        var has = plan.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid()).ToHashSet();
        return order.Skip(from).Concat(order.Take(from)).Select(turn => (instead.GetValueOrDefault(turn, turn), turn)).First(item => has.Contains(item.Item1));
    }

    public static object Profile(
        int birthYear = 1990,
        string sex = "male",
        decimal heightCm = 180,
        string activity = "moderate",
        string goal = "lose",
        decimal? rateKgPerWeek = 0.5m,
        decimal goalWeightKg = 80,
        string proteinSetting = "normal",
        decimal proteinGramsPerKg = 2.0m,
        string fatSetting = "normal",
        decimal fatPercent = 25,
        string timeZone = "UTC") => new
    {
        sex,
        birthYear,
        heightCm,
        activity,
        goal,
        rateKgPerWeek,
        goalWeightKg,
        proteinSetting,
        proteinGramsPerKg,
        fatSetting,
        fatPercent,
        timeZone,
    };

    /// <summary>Where the plan (or a try's answer) has lighter weeks taken early.</summary>
    public static int[] LighterPlaces(JsonElement plan) => [.. plan.GetProperty("lighterPlaces").EnumerateArray().Select(item => item.GetInt32())];

    public static async Task<JsonElement> PutWeighIn(HttpClient client, string date, string json)
    {
        using var content = new StringContent(json, Encoding.UTF8, "application/json");
        var response = await client.PutAsync("/api/weigh-ins/" + date, content);
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, body);
        return JsonDocument.Parse(body).RootElement.Clone();
    }

    public static async Task<JsonElement> PutProfile(HttpClient client, object profile)
    {
        var response = await client.PutAsJsonAsync("/api/profile", profile);
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, body);
        return JsonDocument.Parse(body).RootElement.Clone();
    }

    public static string NewUser(string label) => "oid-" + label + "-" + Guid.NewGuid().ToString("N");
}
