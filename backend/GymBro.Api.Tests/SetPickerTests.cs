using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace GymBro.Api.Tests;

/// <summary>How a live workout's set numbers are picked (README, Logging a workout): a setting on the account.</summary>
[Collection(ApiCollection.Name)]
public sealed class SetPickerTests(ApiFactory factory)
{
    private static string? Picker(JsonElement element) =>
        element.TryGetProperty("setPicker", out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    [Fact]
    public async Task The_set_picker_is_unset_until_switched_then_saved_on_the_account()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 8, 8, 0, 0, TimeSpan.Zero);
        var user = TestData.NewUser("set-picker");
        using var client = factory.AsUser(user);
        await TestData.PutWeighIn(client, "2026-12-08", """{"kg":80,"timeZone":"UTC"}""");
        var saved = await TestData.PutProfile(client, TestData.Profile());
        // Never switched: nothing saved, and the app shows the pad.
        Assert.Null(Picker(saved.GetProperty("profile")));

        var strips = await client.PutAsJsonAsync("/api/profile/settings", new { setPicker = "strips" });
        Assert.Equal(HttpStatusCode.OK, strips.StatusCode);
        Assert.Equal("strips", Picker(await strips.Content.ReadFromJsonAsync<JsonElement>()));
        var state = await client.GetFromJsonAsync<JsonElement>("/api/profile");
        Assert.Equal("strips", Picker(state.GetProperty("profile")));

        // Another setting leaves it as it was.
        await client.PutAsJsonAsync("/api/profile/settings", new { sodiumLimit = "lower" });
        state = await client.GetFromJsonAsync<JsonElement>("/api/profile");
        Assert.Equal("strips", Picker(state.GetProperty("profile")));

        var bad = await client.PutAsJsonAsync("/api/profile/settings", new { setPicker = "wheel" });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        state = await client.GetFromJsonAsync<JsonElement>("/api/profile");
        Assert.Equal("strips", Picker(state.GetProperty("profile")));

        var keys = await client.PutAsJsonAsync("/api/profile/settings", new { setPicker = "keys" });
        Assert.Equal(HttpStatusCode.OK, keys.StatusCode);
        Assert.Equal("keys", Picker(await keys.Content.ReadFromJsonAsync<JsonElement>()));

        // Someone else's stays unset.
        using var other = factory.AsUser(TestData.NewUser("set-picker-other"));
        await TestData.PutWeighIn(other, "2026-12-08", """{"kg":70,"timeZone":"UTC"}""");
        var theirs = await TestData.PutProfile(other, TestData.Profile());
        Assert.Null(Picker(theirs.GetProperty("profile")));
    }
}
