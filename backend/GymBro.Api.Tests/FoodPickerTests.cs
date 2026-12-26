using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace GymBro.Api.Tests;

/// <summary>How a food's amount is picked on a touch screen (README, The amount screen): a setting on the account.</summary>
[Collection(ApiCollection.Name)]
public sealed class FoodPickerTests(ApiFactory factory)
{
    private static string? Picker(JsonElement element) =>
        element.TryGetProperty("foodPicker", out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    [Fact]
    public async Task The_food_picker_is_unset_until_switched_then_saved_on_the_account()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 8, 8, 0, 0, TimeSpan.Zero);
        var user = TestData.NewUser("food-picker");
        using var client = factory.AsUser(user);
        await TestData.PutWeighIn(client, "2026-12-08", """{"kg":80,"timeZone":"UTC"}""");
        var saved = await TestData.PutProfile(client, TestData.Profile());
        // Never switched: nothing saved, and the app shows its own choice.
        Assert.Null(Picker(saved.GetProperty("profile")));

        var tape = await client.PutAsJsonAsync("/api/profile/settings", new { foodPicker = "tape" });
        Assert.Equal(HttpStatusCode.OK, tape.StatusCode);
        Assert.Equal("tape", Picker(await tape.Content.ReadFromJsonAsync<JsonElement>()));
        var state = await client.GetFromJsonAsync<JsonElement>("/api/profile");
        Assert.Equal("tape", Picker(state.GetProperty("profile")));

        var keys = await client.PutAsJsonAsync("/api/profile/settings", new { foodPicker = "keys" });
        Assert.Equal("keys", Picker(await keys.Content.ReadFromJsonAsync<JsonElement>()));
        await client.PutAsJsonAsync("/api/profile/settings", new { foodPicker = "tape" });

        // Another setting leaves it as it was.
        await client.PutAsJsonAsync("/api/profile/settings", new { sodiumLimit = "lower" });
        state = await client.GetFromJsonAsync<JsonElement>("/api/profile");
        Assert.Equal("tape", Picker(state.GetProperty("profile")));

        var bad = await client.PutAsJsonAsync("/api/profile/settings", new { foodPicker = "pad" });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        state = await client.GetFromJsonAsync<JsonElement>("/api/profile");
        Assert.Equal("tape", Picker(state.GetProperty("profile")));

        // Someone else's stays unset.
        using var other = factory.AsUser(TestData.NewUser("food-picker-other"));
        await TestData.PutWeighIn(other, "2026-12-08", """{"kg":70,"timeZone":"UTC"}""");
        var theirs = await TestData.PutProfile(other, TestData.Profile());
        Assert.Null(Picker(theirs.GetProperty("profile")));
    }
}
