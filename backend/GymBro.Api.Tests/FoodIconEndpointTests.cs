using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using GymBro.Api.Data;
using GymBro.Api.Foods;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace GymBro.Api.Tests;

[Collection(ApiCollection.Name)]
public sealed class FoodIconEndpointTests(ApiFactory factory)
{
    private const string Day = "2026-10-24";

    [Fact]
    public async Task A_pick_on_an_own_food_is_stored_kept_cleared_and_checked()
    {
        using var client = factory.AsUser(TestData.NewUser("icon-food"));

        var created = await Json(await client.PostAsJsonAsync("/api/foods", FoodBody("Salmon")), HttpStatusCode.Created);
        AssertIcon(created, "fish", null);
        var id = created.GetProperty("id").GetGuid();

        AssertIcon(await Json(await client.PutAsJsonAsync("/api/foods/" + id, FoodBody("Salmon", "sweet"))), "sweet", "sweet");
        AssertIcon(await Json(await client.PutAsJsonAsync("/api/foods/" + id, FoodBody("Salmon"))), "sweet", "sweet");

        var refused = await client.PutAsJsonAsync("/api/foods/" + id, FoodBody("Salmon", "spaceship"));
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Contains(FoodIcons.UnknownPick, await refused.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync("/api/foods", FoodBody("Salmon", ""))).StatusCode);
        AssertIcon(await client.GetFromJsonAsync<JsonElement>("/api/foods/" + id), "sweet", "sweet");

        AssertIcon(await Json(await client.PutAsJsonAsync("/api/foods/" + id, FoodBody("Salmon", "auto"))), "fish", null);
        AssertIcon(await Json(await client.PutAsJsonAsync("/api/foods/" + id, FoodBody("Salmon", "other"))), "other", "other");

        Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync("/api/foods/" + id)).StatusCode);
        AssertIcon(await Json(await client.PostAsync($"/api/foods/{id}/restore", null)), "other", "other");
    }

    [Fact]
    public async Task A_per_serving_food_that_gains_a_weight_takes_the_pick_with_it()
    {
        using var client = factory.AsUser(TestData.NewUser("icon-serving"));
        var created = await Json(
            await client.PostAsJsonAsync("/api/foods", new { name = "Salmon", kcalPer100 = 200, nutrientBasis = "per_serving" }),
            HttpStatusCode.Created);

        var upgraded = await client.PutAsJsonAsync(
            "/api/foods/" + created.GetProperty("id").GetGuid(),
            new { name = "Salmon", kcalPer100 = 200, nutrientBasis = "per_serving", servingQuantity = 100, icon = "meat" });

        AssertIcon(await Json(upgraded), "meat", "meat");
    }

    [Fact]
    public async Task A_pick_on_a_recipe_is_stored_kept_cleared_and_checked()
    {
        using var client = factory.AsUser(TestData.NewUser("icon-recipe"));
        var food = await Food(client, "Fictional stock");

        var created = await Json(await client.PostAsync("/api/recipes", RecipeBody("Zzqx", food)), HttpStatusCode.Created);
        AssertIcon(created, "dish", null);
        var path = "/api/recipes/" + created.GetProperty("id").GetGuid();

        AssertIcon(await Json(await client.PutAsync(path, RecipeBody("Zzqx", food, "\"bread\""))), "bread", "bread");
        AssertIcon(await Json(await client.PutAsync(path, RecipeBody("Zzqx", food))), "bread", "bread");
        AssertIcon(await Json(await client.PutAsync(path, RecipeBody("Zzqx", food, "null"))), "bread", "bread");

        foreach (var bad in new[] { "\"spaceship\"", "7" })
        {
            var refused = await client.PutAsync(path, RecipeBody("Zzqx", food, bad));
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
            Assert.Contains(FoodIcons.UnknownPick, await refused.Content.ReadAsStringAsync());
        }

        Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync(path)).StatusCode);
        AssertIcon(await Json(await client.PostAsync(path + "/restore", null)), "bread", "bread");
        AssertIcon(await Json(await client.PutAsync(path, RecipeBody("Zzqx", food, "\"auto\""))), "dish", null);
    }

    [Fact]
    public async Task Another_persons_food_recipe_and_pick_stay_theirs()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 10, 24, 8, 0, 0, TimeSpan.Zero);
        using var owner = factory.AsUser(TestData.NewUser("icon-owner"));
        var strangerId = TestData.NewUser("icon-stranger");
        using var stranger = factory.AsUser(strangerId);
        await Setup(stranger);
        var food = await Food(owner, "Zzqx owned", "sweet");
        var recipe = (await Json(await owner.PostAsync("/api/recipes", RecipeBody("Zzqx pot", food, "\"bread\"")), HttpStatusCode.Created))
            .GetProperty("id").GetGuid();

        Assert.Equal(HttpStatusCode.NotFound, (await stranger.GetAsync("/api/foods/" + food)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.GetAsync("/api/recipes/" + recipe)).StatusCode);

        // No request can point an entry at another person's recipe, so write the row as it would be stored.
        var quick = await Quick(stranger, "stranger-quick", "Zzqx pot");
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            await db.LogEntries
                .Where(row => row.UserId == strangerId && row.Id == quick.GetProperty("id").GetGuid())
                .ExecuteUpdateAsync(set => set
                    .SetProperty(row => row.Source, "recipe")
                    .SetProperty(row => row.SourceId, recipe.ToString("D")));
        }

        Assert.Equal("other", Assert.Single(await Entries(stranger)).GetProperty("icon").GetString());
    }

    [Fact]
    public async Task Every_entry_answer_carries_the_icon_of_its_food_recipe_or_name()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 10, 24, 8, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("icon-entries"));
        await Setup(client);
        var table = await TableFood("Zzqx tabell", "Salmon, raw");
        var own = await Food(client, "Salmon spread", "sweet");
        var recipe = (await Json(await client.PostAsync("/api/recipes", RecipeBody("Zzqx pot", own, "\"bread\"")), HttpStatusCode.Created))
            .GetProperty("id").GetGuid();

        var fromTable = await LogFood(client, "icon-table", table);
        var fromOwn = await LogFood(client, "icon-own", own);
        var fromRecipe = await Json(
            await client.PostAsync($"/api/recipes/{recipe}/log", Body($$"""{"localDate":"{{Day}}","timeZone":"UTC","idempotencyKey":"icon-recipe","amount":1,"unit":"portion"}""")),
            HttpStatusCode.Created);
        var quick = await Quick(client, "icon-quick", "Banana");

        Assert.Equal("fish", Icon(fromTable));
        Assert.Equal("sweet", Icon(fromOwn));
        Assert.Equal("bread", Icon(fromRecipe));
        Assert.Equal("fruit", Icon(quick));

        Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync("/api/foods/" + own)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync("/api/recipes/" + recipe)).StatusCode);
        var listed = (await Entries(client)).ToDictionary(row => row.GetProperty("id").GetGuid(), Icon);
        Assert.Equal("fish", listed[Id(fromTable)]);
        Assert.Equal("sweet", listed[Id(fromOwn)]);
        Assert.Equal("bread", listed[Id(fromRecipe)]);
        Assert.Equal("fruit", listed[Id(quick)]);

        var path = "/api/log-entries/" + Id(fromOwn);
        Assert.Equal("sweet", Icon(await Json(await client.PatchAsJsonAsync(path, new { time = "09:00", timeZone = "UTC" }))));
        Assert.Equal("sweet", Icon(await Json(await client.DeleteAsync(path))));
        Assert.Equal("sweet", Icon(await Json(await client.PostAsync(path + "/restore", null))));

        var copied = await Json(
            await client.PostAsync("/api/log-entries/copy", Body($$"""{"localDate":"{{Day}}","timeZone":"UTC","items":[{"id":"{{Id(fromRecipe)}}","idempotencyKey":"icon-copy"}]}""")),
            HttpStatusCode.Created);
        Assert.Equal("bread", Icon(Assert.Single(copied.GetProperty("entries").EnumerateArray())));

        var group = await Json(
            await client.PostAsync("/api/groups", Body($$"""{"name":"Icons","entryIds":["{{Id(fromTable)}}","{{Id(quick)}}"]}""")),
            HttpStatusCode.Created);
        var added = await Json(
            await client.PostAsync($"/api/groups/{Id(group)}/log", Body($$"""{"localDate":"{{Day}}","timeZone":"UTC","idempotencyKey":"icon-group"}""")),
            HttpStatusCode.Created);
        Assert.Equal(["fish", "fruit"], added.GetProperty("entries").EnumerateArray().Select(Icon));
    }

    [Fact]
    public async Task Open_food_facts_results_carry_an_icon_and_no_pick()
    {
        using var client = factory.AsUser(TestData.NewUser("icon-off"));
        factory.Off.Reset();
        factory.Off.Foods = [new ParsedFood("off", "4000000000296", "4000000000296", "Zzqxicon salmon", "g", 100, 1, 1, 1, null, null, null, null)];

        var answer = await Json(await client.PostAsJsonAsync("/api/foods/search/open-food-facts", new { query = "zzqxicon" }));

        AssertIcon(Assert.Single(answer.GetProperty("openFoodFacts").GetProperty("results").EnumerateArray()), "fish", null);
        factory.Off.Reset();
    }

    [Fact]
    public async Task The_icon_of_a_typed_name_is_answered_for_a_food_and_a_recipe()
    {
        using var client = factory.AsUser(TestData.NewUser("icon-name"));

        var named = await client.GetFromJsonAsync<JsonElement>("/api/foods/icon?name=" + Uri.EscapeDataString("Grilled salmon"));
        Assert.Equal("fish", named.GetProperty("food").GetString());
        Assert.Equal("fish", named.GetProperty("recipe").GetString());

        foreach (var path in new[] { "/api/foods/icon?name=%20", "/api/foods/icon" })
        {
            var blank = await client.GetFromJsonAsync<JsonElement>(path);
            Assert.Equal("other", blank.GetProperty("food").GetString());
            Assert.Equal("dish", blank.GetProperty("recipe").GetString());
        }

        using var signedOut = factory.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await signedOut.GetAsync("/api/foods/icon?name=salmon")).StatusCode);
    }

    private async Task<Guid> TableFood(string name, string nameEn)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var id = Guid.NewGuid();
        db.Foods.Add(new Food
        {
            Id = id,
            // Not an imported table: an import would retire a row it doesn't list, which its own tests count.
            Source = "off",
            SourceId = "icon-" + id.ToString("N"),
            Name = name,
            NameEn = nameEn,
            KcalPer100 = 100,
            UpdatedAt = DateTimeOffset.UtcNow,
        });
        await db.SaveChangesAsync();
        return id;
    }

    private static object FoodBody(string name, string? icon = null) => new { name, kcalPer100 = 100, icon };

    private static async Task<Guid> Food(HttpClient client, string name, string? icon = null) =>
        Id(await Json(await client.PostAsJsonAsync("/api/foods", FoodBody(name, icon)), HttpStatusCode.Created));

    private static StringContent RecipeBody(string name, Guid food, string? icon = null)
    {
        var iconPart = icon is null ? "" : $",\"icon\":{icon}";
        return Body($$"""{"name":"{{name}}","portions":2,"ingredients":[{"foodId":"{{food}}","amount":100,"unit":"g"}]{{iconPart}}}""");
    }

    private static async Task Setup(HttpClient client)
    {
        await TestData.PutWeighIn(client, Day, """{"kg":83.6,"timeZone":"UTC"}""");
        await TestData.PutProfile(client, TestData.Profile());
    }

    private static async Task<JsonElement> LogFood(HttpClient client, string key, Guid food) => await Json(
        await client.PostAsync("/api/log-entries", Body($$"""{"idempotencyKey":"{{key}}","localDate":"{{Day}}","timeZone":"UTC","foodId":"{{food}}","amount":100,"unit":"g"}""")),
        HttpStatusCode.Created);

    private static async Task<JsonElement> Quick(HttpClient client, string key, string name) => await Json(
        await client.PostAsync("/api/log-entries", Body($$"""{"idempotencyKey":"{{key}}","localDate":"{{Day}}","timeZone":"UTC","name":"{{name}}","kcal":100,"protein":1,"fat":1,"carbs":1}""")),
        HttpStatusCode.Created);

    private static async Task<List<JsonElement>> Entries(HttpClient client) =>
        [.. (await client.GetFromJsonAsync<JsonElement>("/api/log-entries?date=" + Day)).GetProperty("entries").EnumerateArray()];

    private static async Task<JsonElement> Json(HttpResponseMessage response, HttpStatusCode expected = HttpStatusCode.OK)
    {
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == expected, $"{response.StatusCode}: {body}");
        return JsonDocument.Parse(body).RootElement.Clone();
    }

    private static void AssertIcon(JsonElement row, string icon, string? pick)
    {
        Assert.Equal(icon, row.GetProperty("icon").GetString());
        Assert.Equal(pick, row.GetProperty("iconPick").GetString());
    }

    private static Guid Id(JsonElement row) => row.GetProperty("id").GetGuid();

    private static string? Icon(JsonElement entry) => entry.GetProperty("icon").GetString();

    private static StringContent Body(string json) => new(json, Encoding.UTF8, "application/json");
}
