using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Ai;
using GymBro.Api.Data;
using GymBro.Api.Logging;
using ModelContextProtocol.Client;

namespace GymBro.Api.Tests;

/// <summary>Logging a meal with a connected AI (README → Connected AIs).</summary>
public sealed partial class ConnectedAiTests
{
    [Fact]
    public async Task Looking_up_foods_to_log_is_off_until_its_switched_on_and_needs_food_too()
    {
        using var person = await SignIn("ai-meal-right");
        var (id, key) = await Connect(person);
        await using var ai = await Open(key);
        Assert.DoesNotContain("meals", Rights(await Listed(person)));
        Assert.StartsWith("The person has not let this connection prepare meals and weigh-ins. They can turn it on", await Refused(ai, "find_foods", Look("rice")));
        Assert.DoesNotContain("entry:", await Text(ai, "get_food", ("withFoods", true)));

        await Allow(person, id, "meals", "training");
        Assert.StartsWith("The person has not let this connection see their food and weight. They can turn it on", await Refused(ai, "find_foods", Look("rice")));

        await Allow(person, id, "food", "meals");
        await Text(ai, "find_foods", Look("rice"));
        Assert.Equal(["find_foods", "get_food"], (await Calls(person, id)).Select(call => call.GetProperty("tool").GetString()).Order());
    }

    [Fact]
    public async Task A_search_finds_what_they_made_first_and_what_they_had_before_next()
    {
        var user = TestData.NewUser("ai-meal-find");
        using var person = await SignInAs(user);
        var word = Word();
        var plain = CatalogueFood($"{word}, kokt", 100);
        var had = CatalogueFood($"{word}, stekt i smør, med salt", 200);
        had.PieceQuantity = 60;
        had.PieceLabel = "stk";
        had.Portions = """[{"id":"dl","name":"desiliter","nameEn":"decilitre","grams":70}]""";
        await Save([plain, had, Ate(user, 20, had, 2, "piece")]);
        var mine = await Made(person, "/api/foods", new { name = $"My {word}", kcalPer100 = 300, proteinPer100 = 9, fatPer100 = 3, carbsPer100 = 50, basis = "g" });
        await Made(person, "/api/recipes", new { name = $"{word} pot", portions = 4, ingredients = new[] { new { foodId = plain.Id, amount = 800, unit = "g" } } });
        await using var ai = await Logging(person);

        var searches = (await Ask(ai, "find_foods", Look(word, "nothingcalledthis"))).GetProperty("searches").EnumerateArray().ToList();
        Assert.Equal([word, "nothingcalledthis"], searches.Select(search => search.GetProperty("search").GetString()));
        Assert.Empty(searches[1].GetProperty("matches").EnumerateArray());
        var matches = searches[0].GetProperty("matches").EnumerateArray().ToList();
        Assert.Equal([$"{word} pot", $"My {word}", had.Name, plain.Name], matches.Select(match => match.GetProperty("name").GetString()));
        Assert.Equal([true, true, false, false], matches.Select(match => match.TryGetProperty("yours", out _)));

        // A recipe by the portion, a food by what it holds in 100 g.
        Assert.Equal("portion 200", $"{matches[0].GetProperty("per").GetString()} {Number(matches[0], "kcal")}");
        Assert.Equal("100 g 300", $"{matches[1].GetProperty("per").GetString()} {Number(matches[1], "kcal")}");
        Assert.Equal($"food:{mine}", matches[1].GetProperty("id").GetString());
        Assert.Equal("""[{"unit":"g"},{"unit":"stk","grams":60},{"unit":"decilitre","grams":70}]""", matches[2].GetProperty("units").GetRawText());
        Assert.Equal("""{"amount":2,"unit":"stk"}""", matches[2].GetProperty("usual").GetRawText());
        Assert.Equal("2026-12-20", Date(matches[2], "lastLogged"));
        Assert.Equal("""{"amount":100,"unit":"g"}""", matches[3].GetProperty("usual").GetRawText());
        Assert.False(matches[3].TryGetProperty("lastLogged", out _));
    }

    [Fact]
    public async Task Their_own_portion_is_the_usual_one_where_the_food_has_a_portion_too()
    {
        var user = TestData.NewUser("ai-meal-portion");
        using var person = await SetUp(user);
        var word = Word();
        var food = CatalogueFood(word, 100);
        food.ServingQuantity = 150;
        food.ServingLabel = "portion";
        await Save([food]);
        await Made(person, $"/api/foods/{food.Id}/servings", new { name = "portion", grams = 250 });
        await using var ai = await Logging(person);

        var match = (await Ask(ai, "find_foods", Look(word))).GetProperty("searches")[0].GetProperty("matches")[0];
        Assert.Equal("""{"amount":1,"unit":"portion (250 g)"}""", match.GetProperty("usual").GetRawText());
        var made = await Ask(ai, "prepare_meal", Foods(new { id = $"food:{food.Id}" }, new { id = $"food:{food.Id}", amount = 1, unit = "portion" }));
        Assert.Equal([$"{word} 1 portion (250 g) 250 25 30 5 guessed", $"{word} 1 portion 150 15 18 3"], Shown(made.GetProperty("meal")));
        await Text(ai, "log_meal", TheMeal(made));
        Assert.Equal([$"29 12:00 {word} 1 portion 250", $"29 12:00 {word} 1 serving 150"], await InLog(user));
    }

    [Fact]
    public async Task Someone_elses_foods_are_never_found()
    {
        var word = Word();
        using var other = await SignIn("ai-meal-other");
        await Made(other, "/api/foods", new { name = $"Their {word}", kcalPer100 = 300, proteinPer100 = 9, fatPer100 = 3, carbsPer100 = 50, basis = "g" });
        using var person = await SignIn("ai-meal-mine");
        await using var ai = await Logging(person);
        Assert.DoesNotContain("Their", await Text(ai, "find_foods", Look(word)));
    }

    [Theory]
    [InlineData("find_foods", """{"searches":[]}""", "Give from 1 to 12 searches at once, one for each food.")]
    [InlineData("find_foods", """{"searches":"rice"}""", "`searches` has to be a list of words. What to look for")]
    [InlineData("find_foods", """{"searches":["rice","x"]}""", "“x”: ")]
    [InlineData("prepare_meal", """{"foods":[]}""", "Give from 1 to 20 `foods`, all that's in the meal.")]
    [InlineData("prepare_meal", """{"foods":[{"name":"Soup"}]}""", "Soup has no `id`, so give your own estimate of all of `kcal`")]
    [InlineData("prepare_meal", """{"foods":[{"amount":2}]}""", "A food needs its `id`. Look it up with find_foods.")]
    [InlineData("prepare_meal", """{"foods":[{"id":"rice"}]}""", "`rice` isn't a food's `id`.")]
    [InlineData("prepare_meal", """{"foods":[{"id":"food:00000000-0000-0000-0000-000000000001","kcal":100}]}""", "Give a food's own numbers only without an `id`.")]
    [InlineData("prepare_meal", """{"foods":[{"name":"Soup","amount":"lots"}]}""", "`foods[0].amount` has to be a number.")]
    [InlineData("prepare_meal", """{"foods":[{"name":"Soup"}],"time":"noon"}""", "Use a time like 08:15.")]
    [InlineData("prepare_meal", """{"foods":[{"name":"Soup"}],"date":"2026-12-01","time":"12:00"}""", "That date is before you set up Gym Bro.")]
    [InlineData("prepare_meal", """{"foods":[{"name":"Soup"}],"insteadOf":"lunch"}""", "The meal in `insteadOf` isn't one from prepare_meal")]
    public async Task What_it_cant_take_says_which_part_and_why(string tool, string asks, string why)
    {
        using var person = await SetUp(TestData.NewUser("ai-meal-why"));
        await using var ai = await Logging(person);
        Assert.StartsWith(why, await Refused(ai, tool, [.. JsonDocument.Parse(asks).RootElement.EnumerateObject().Select(ask => (ask.Name, (object?)ask.Value))]));
    }

    private static (string Name, object? Value) Look(params string[] searches) => ("searches", searches);

    /// <summary>A food's name no other test uses: the tests share one food table.</summary>
    private static string Word() => $"Zq{string.Concat(Guid.NewGuid().ToString("N")[..10].Select(letter => char.IsDigit(letter) ? (char)('g' + letter - '0') : letter))}";

    private static Food CatalogueFood(string name, decimal kcal) => new()
    {
        Id = Guid.NewGuid(),
        Source = "test",
        SourceId = $"meal-{Guid.NewGuid():N}",
        Name = name,
        Basis = "g",
        NutrientBasis = NutrientBases.Per100,
        KcalPer100 = kcal,
        ProteinPer100 = 10,
        FatPer100 = 2,
        CarbsPer100 = 12,
        UpdatedAt = Now,
    };

    private static LogEntry Ate(string user, int day, Food food, decimal amount, string unit) =>
        NewLogEntry.OfFood(new EntryPlace(user, Dec(day), new TimeOnly(12, 0), "UTC", Guid.NewGuid().ToString("N")), food, food.Name, amount, unit, null).Entry!;

    private static async Task<Guid> Made(HttpClient person, string what, object row)
    {
        var made = await person.PostAsJsonAsync(what, row);
        Assert.True(made.IsSuccessStatusCode, await made.Content.ReadAsStringAsync());
        return (await made.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
    }

    private async Task<McpClient> Logging(HttpClient person, string sees = "food")
    {
        var (id, key) = await Connect(person);
        await Allow(person, id, sees, "meals");
        return await Open(key);
    }
}
