using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using GymBro.Api.Data;
using GymBro.Api.Foods;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace GymBro.Api.Tests;

/// <summary>The usual amount of a food with no size of its own (#265): what it is learned from, and where it is filled in.</summary>
[Collection(ApiCollection.Name)]
public sealed class UsualAmountTests(ApiFactory factory)
{
    /// <summary>A table with helpings of cheese, bread, beer and yoghurt; the names are Norwegian and English.</summary>
    private static readonly Food[] Table =
    [
        Taught("Hvitost", "Cheese", 350, 15), Taught("Gulost", "Cheese", 350, 20), Taught("Brunost", "Cheese", 450, 20),
        Taught("Brød", "Bread", 250, 40), Taught("Loff", "Bread", 260, 35), Taught("Knekkebrød", "Bread", 240, 40),
        Taught("Pils", "Beer", 40, 330), Taught("Lettøl", "Beer", 25, 330), Taught("Bayer", "Beer", 45, 330),
        Taught("Yoghurt", "Yoghurt", 80, 175), Taught("Skyr", "Yoghurt", 60, 175), Taught("Kesam", "Yoghurt", 70, 175),
    ];

    [Theory]
    [InlineData("Cheese", 340, 20)]
    [InlineData("Goat cheese, matured", 380, 20)]
    [InlineData("Grovbrød", 230, 40)]
    [InlineData("Brødet fra bakeren", 250, 40)]
    [InlineData("YOGHURT MED JORDBÆR", 85, 175)]
    public void A_word_of_the_name_gives_the_amount(string name, decimal kcal, decimal expected)
    {
        Assert.Equal(new UsualGuess(expected, UsualFrom.Word), UsualAmountModel.Learn(Table).For(Product(name, kcal)));
    }

    [Fact]
    public void A_word_counts_only_for_foods_of_about_the_same_energy()
    {
        var model = UsualAmountModel.Learn(Table);

        // Cottage cheese has a quarter of the energy of cheese, so cheese says nothing about it.
        Assert.Null(model.For(Product("Cheese", 80)));
    }

    [Theory]
    [InlineData("Lager beer 25cl", 250)]
    [InlineData("Lager beer 6x0,33l", 330)]
    [InlineData("Lager beer 1,5 l", 350)]
    [InlineData("Lager beer 1.000ml", 350)]
    [InlineData("Lager beer 0,24125 l", 241.25)]
    [InlineData("Lager beer 0,2412567 l", 241.26)]
    [InlineData("Lager beer 99999999999999999999999999 l", 350)]
    public void A_product_never_opens_above_its_pack(string name, decimal expected)
    {
        Assert.Equal(expected, UsualAmountModel.Learn(Table).For(Product(name, 40))!.Value.Amount);
    }

    [Fact]
    public void A_weight_in_a_tables_name_is_not_a_pack()
    {
        var yoghurt = Product("Yoghurt, 9 g protein", 80);
        yoghurt.Source = Usda.Source;

        Assert.Equal(175, UsualAmountModel.Learn(Table).For(yoghurt)!.Value.Amount);
    }

    [Fact]
    public void An_unknown_name_gets_the_middle_helping_of_its_kind_then_of_its_energy()
    {
        // Fifteen fish dishes at 150 g and fifteen foods of no kind at 60 g, all of one energy and none of one word.
        string[] words = ["alfa", "brav", "char", "delt", "echo", "foxt", "golf", "hote", "indi", "juli", "kilo", "lima", "mike", "nove", "osca"];
        var fish = words.Select(word => Taught(word + "xx", word + "xx", 200, 150, icon: "fish"));
        var others = words.Select(word => Taught(word + "zz", word + "zz", 200, 60, icon: "other"));
        var model = UsualAmountModel.Learn([.. fish, .. others, Taught("tangoxx", "tangoxx", 200, 60, icon: "other")]);

        Assert.Equal(new UsualGuess(150, UsualFrom.Kind), model.For(Product("Qwerty", 200, icon: "fish")));
        Assert.Equal(new UsualGuess(60, UsualFrom.Energy), model.For(Product("Qwerty", 200, icon: "other")));
        Assert.Null(model.For(Product("Qwerty", 600, icon: "fish")));
    }

    [Fact]
    public void An_english_name_teaches_the_word_of_a_table_without_helpings()
    {
        Food[] swedish = [Untaught("Filmjölk", "Yoghurt", 60), Untaught("Filmjölk naturell", "Yoghurt", 60), Untaught("Filmjölk lätt", "Yoghurt", 60)];

        Assert.NotEqual(UsualFrom.Word, UsualAmountModel.Learn(Table).For(Product("Filmjölk", 60, icon: "milk"))?.From);
        Assert.Equal(
            new UsualGuess(175, UsualFrom.Word),
            UsualAmountModel.Learn([.. Table, .. swedish]).For(Product("Filmjölk", 60, icon: "milk")));
    }

    [Fact]
    public void A_slice_or_a_whole_pack_is_not_a_helping()
    {
        Assert.Equal(150, UsualAmountModel.Helping(Measured(100, ("skive", 12), ("porsjon", 150))));
        Assert.Null(UsualAmountModel.Helping(Measured(100, ("skive", 12))));
        Assert.Null(UsualAmountModel.Helping(Taught("Roast", "Roast", 200, 1200)));
        Assert.Null(UsualAmountModel.Helping(Taught("Chocolate box", "Chocolate box", 550, 200)));
    }

    [Fact]
    public async Task An_import_fills_every_food_without_a_size_and_a_later_one_learns_again()
    {
        using var client = factory.AsUser(TestData.NewUser("usual-import"));
        var product = await Store(new Food { Source = "off", Name = "Grovzqbolk", KcalPer100 = 300 });
        var sized = await Store(new Food { Source = "off", Name = "Grovzqbolk", KcalPer100 = 300, ServingQuantity = 55, UsualQuantity = 90 });

        await Import(Helpings("Zqbolk", 60));
        Assert.Equal(60, await Usual(client, product));
        Assert.Null(await Usual(client, sized));

        await Import(Helpings("Zqbolk", 125));
        Assert.Equal(125, await Usual(client, product));
        await Retire();
    }

    [Fact]
    public async Task A_kassalapp_import_fills_its_products()
    {
        await Import(Helpings("Zqkjeks", 25));
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        const string Line = """{"id":1,"ean":"2000000265001","name":"Zqkjeks","brand":"Fictional","updated_at":"2026-11-14T08:00:00Z","nutrition":[{"code":"energi_kcal","unit":"kcal","amount":200},{"code":"protein","unit":"g","amount":5},{"code":"fett_totalt","unit":"g","amount":5},{"code":"karbohydrater","unit":"g","amount":20}]}""";
        using var file = new MemoryStream(Encoding.UTF8.GetBytes(Line));

        await scope.ServiceProvider.GetRequiredService<KassalappImporter>().ImportFileAsync(file, CancellationToken.None);

        var product = db.Foods.Where(food => food.Source == Kassalapp.Source && food.SourceId == "2000000265001");
        Assert.Equal(25, (await product.AsNoTracking().SingleAsync()).UsualQuantity);
        await product.ExecuteDeleteAsync();
        await Retire();
    }

    [Fact]
    public async Task A_piece_too_big_to_start_at_does_not_stand_in_for_an_amount()
    {
        using var client = factory.AsUser(TestData.NewUser("usual-piece"));
        var fillet = await Store(new Food { Source = "off", Name = "Zqkalkun", KcalPer100 = 200, PieceQuantity = 500 });
        var whole = await Store(new Food { Source = "off", Name = "Zqkalkun", KcalPer100 = 200, PieceQuantity = 501 });

        await Import(Helpings("Zqkalkun", 150));

        Assert.Null(await Usual(client, fillet));
        Assert.Equal(150, await Usual(client, whole));
        await Retire();
    }

    [Fact]
    public async Task A_retired_row_teaches_nothing()
    {
        using var client = factory.AsUser(TestData.NewUser("usual-retired"));
        var product = await Store(new Food { Source = "off", Name = "Zqgammel", KcalPer100 = 200 });
        for (var count = 0; count < 3; count++)
        {
            await Store(new Food { Source = Fineli.Source, Name = "Zqgammel", KcalPer100 = 200, ServingQuantity = 150, RetiredAt = factory.Clock.GetUtcNow() });
        }

        await Import(Helpings("Zqnytt", 60));

        Assert.NotEqual(150, await Usual(client, product));
        await Retire();
    }

    [Fact]
    public async Task A_food_saved_later_gets_its_amount_and_loses_it_with_a_size_of_its_own()
    {
        using var client = factory.AsUser(TestData.NewUser("usual-own"));
        await Import(Helpings("Zqgryte", 300));

        var created = await (await client.PostAsJsonAsync("/api/foods", Custom("Zqgryte", null))).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(300, created.GetProperty("usualQuantity").GetDecimal());

        var id = created.GetProperty("id").GetGuid();
        var updated = await (await client.PutAsJsonAsync("/api/foods/" + id, Custom("Zqgryte", 250))).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(JsonValueKind.Null, updated.GetProperty("usualQuantity").ValueKind);
        await Retire();
    }

    [Fact]
    public async Task An_open_food_facts_product_comes_with_its_amount()
    {
        factory.Off.Reset();
        using var client = factory.AsUser(TestData.NewUser("usual-off"));
        await Import(Helpings("Zqsuppe", 250));
        factory.Off.Foods = [new ParsedFood("off", "zq-usual-1", null, "Zqsuppe", "g", 150, 6, 3, 5, null, null, null, null)];

        var response = await client.PostAsJsonAsync("/api/foods/search/open-food-facts", new { query = "zqsuppe" });
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();

        var row = Assert.Single(body.GetProperty("openFoodFacts").GetProperty("results").EnumerateArray());
        Assert.Equal(250, row.GetProperty("usualQuantity").GetDecimal());
        await Retire();
    }

    [Fact]
    public async Task Peoples_own_sizes_teach_nobody()
    {
        using var owner = factory.AsUser(TestData.NewUser("usual-teacher"));
        using var other = factory.AsUser(TestData.NewUser("usual-learner"));
        for (var count = 0; count < 4; count++)
        {
            (await owner.PostAsJsonAsync("/api/foods", Custom("Zqhemmelig", 400))).EnsureSuccessStatusCode();
        }

        await Import(Helpings("Zqannet", 50));
        var created = await (await other.PostAsJsonAsync("/api/foods", Custom("Zqhemmelig", null))).Content.ReadFromJsonAsync<JsonElement>();
        Assert.NotEqual("400", created.GetProperty("usualQuantity").ToString());
        await Retire();
    }

    [Fact]
    public async Task A_dry_run_reports_and_saves_nothing()
    {
        await Import(Helpings("Zqgraut", 200));
        var product = await Store(new Food { Source = "off", Name = "Zqgraut", KcalPer100 = 150 });

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var dry = await UsualAmounts.ApplyAsync(db, dryRun: true, CancellationToken.None);
        Assert.True(dry.Changed > 0);
        Assert.Contains(dry.Lines, line => line.Contains("Fineli: 3 helpings learned from", StringComparison.Ordinal));
        Assert.Null((await db.Foods.AsNoTracking().SingleAsync(food => food.Id == product)).UsualQuantity);

        await UsualAmounts.ApplyAsync(db, dryRun: false, CancellationToken.None);
        Assert.Equal(200, (await db.Foods.AsNoTracking().SingleAsync(food => food.Id == product)).UsualQuantity);
        Assert.Equal(0, (await UsualAmounts.ApplyAsync(db, dryRun: false, CancellationToken.None)).Changed);
        await Retire();
    }

    private async Task Import(FoodTableRow[] rows)
    {
        // Each import has a time of its own, which is how a running server sees there is more to learn.
        factory.Clock.UtcNow = factory.Clock.UtcNow.AddMinutes(1);
        await using var scope = factory.Services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<FoodTableImporter>().ImportAsync(FoodSources.Fineli, rows, CancellationToken.None);
    }

    /// <summary>Takes the test's rows out of search, so other tests' foods are not affected.</summary>
    private async Task Retire()
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        await db.Foods.Where(food => food.Source == Fineli.Source && food.RetiredAt == null)
            .ExecuteUpdateAsync(set => set.SetProperty(food => food.RetiredAt, DateTimeOffset.UtcNow));
    }

    private async Task<Guid> Store(Food food)
    {
        food.Id = Guid.NewGuid();
        food.SourceId = "zq-" + food.Id;
        food.UpdatedAt = factory.Clock.GetUtcNow();
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        db.Foods.Add(food);
        await db.SaveChangesAsync();
        return food.Id;
    }

    private static async Task<decimal?> Usual(HttpClient client, Guid id)
    {
        var usual = (await client.GetFromJsonAsync<JsonElement>("/api/foods/" + id)).GetProperty("usualQuantity");
        return usual.ValueKind == JsonValueKind.Null ? null : usual.GetDecimal();
    }

    private static object Custom(string name, decimal? serving) => new
    {
        name,
        nutrientBasis = "per_100",
        kcalPer100 = 150,
        proteinPer100 = 5,
        servingQuantity = serving,
    };

    private static Food Product(string name, decimal kcal, string? icon = null) =>
        new() { Source = Kassalapp.Source, Name = name, KcalPer100 = kcal, NutrientBasis = NutrientBases.Per100, Icon = icon };

    private static Food Taught(string name, string english, decimal kcal, decimal helping, string? icon = null) => new()
    {
        Source = Matvaretabellen.Source,
        Name = name,
        NameEn = english,
        KcalPer100 = kcal,
        NutrientBasis = NutrientBases.Per100,
        ServingQuantity = helping,
        Icon = icon,
    };

    private static Food Untaught(string name, string english, decimal kcal) =>
        new() { Source = Livsmedelsverket.Source, Name = name, NameEn = english, KcalPer100 = kcal, NutrientBasis = NutrientBases.Per100, Icon = "milk" };

    private static Food Measured(decimal kcal, params (string Id, decimal Grams)[] measures) => new()
    {
        Source = Matvaretabellen.Source,
        Name = "Measured",
        KcalPer100 = kcal,
        NutrientBasis = NutrientBases.Per100,
        Portions = FoodPortions.Write([.. measures.Select(measure => new FoodPortion(measure.Id, measure.Id, null, measure.Grams))]),
    };

    /// <summary>Three foods of one name, a table's helping each.</summary>
    private static FoodTableRow[] Helpings(string word, decimal grams) =>
    [
        .. Enumerable.Range(1, 3).Select(number => new FoodTableRow(
            new ParsedFood(Fineli.Source, $"zq-{number}", null, word, "g", 150 + (number * 40), 5, 5, 20, grams, "portion", null, null), word, [], [])),
    ];
}
