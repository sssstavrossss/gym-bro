using System.Globalization;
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
public sealed class RecentFoodTests(ApiFactory factory)
{
    [Fact]
    public async Task Recents_keep_each_users_last_amount_and_drop_deleted_entries()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 10, 24, 18, 0, 0, TimeSpan.Zero);
        factory.Off.Reset();
        var userA = TestData.NewUser("recent-a");
        var userB = TestData.NewUser("recent-b");
        using var clientA = factory.AsUser(userA);
        using var clientB = factory.AsUser(userB);
        await Setup(clientA, "2026-10-24");
        await Setup(clientB, "2026-10-24");

        var oats = await CatalogueFood("Fictional recent oats", 100, usual: 60);
        var yoghurt = await CatalogueFood("Fictional recent yoghurt", 80);
        var first = await LogFood(clientA, "a-oats-100", "2026-10-24", oats, 100, "g", "08:00");
        await LogFood(clientA, "a-yoghurt", "2026-10-24", yoghurt, 150, "g", "09:00");
        var later = await LogFood(clientA, "a-oats-250", "2026-10-24", oats, 250, "g", "10:00");
        await LogFood(clientB, "b-oats", "2026-10-24", oats, 50, "g", "11:00");
        var quick = await clientA.PostAsync("/api/log-entries", Json("""
            {"idempotencyKey":"a-quick","localDate":"2026-10-24","timeZone":"UTC","name":"Fictional loose bar","kcal":40,"protein":1,"fat":1,"carbs":1,"time":"12:00"}
            """));
        Assert.Equal(HttpStatusCode.Created, quick.StatusCode);

        var recentsA = await clientA.GetFromJsonAsync<JsonElement>("/api/foods/recents");
        var rowsA = recentsA.GetProperty("foods").EnumerateArray().ToList();
        Assert.Equal(2, rowsA.Count);
        Assert.Equal(oats, rowsA[0].GetProperty("id").GetGuid());
        Assert.Equal(250, rowsA[0].GetProperty("amount").GetDecimal());
        Assert.Equal("g", rowsA[0].GetProperty("unit").GetString());
        Assert.Equal(60, rowsA[0].GetProperty("usualQuantity").GetDecimal());
        Assert.Equal(yoghurt, rowsA[1].GetProperty("id").GetGuid());
        Assert.Equal(150, rowsA[1].GetProperty("amount").GetDecimal());
        Assert.DoesNotContain(rowsA, row => row.GetProperty("name").GetString() == "Fictional loose bar");

        var recentsB = await clientB.GetFromJsonAsync<JsonElement>("/api/foods/recents");
        var rowB = Assert.Single(recentsB.GetProperty("foods").EnumerateArray());
        Assert.Equal(oats, rowB.GetProperty("id").GetGuid());
        Assert.Equal(50, rowB.GetProperty("amount").GetDecimal());
        Assert.Equal("g", rowB.GetProperty("unit").GetString());

        Assert.Equal(HttpStatusCode.OK, (await clientA.DeleteAsync("/api/log-entries/" + later.GetProperty("id").GetGuid())).StatusCode);
        var afterDelete = await clientA.GetFromJsonAsync<JsonElement>("/api/foods/recents");
        var oatsAgain = afterDelete.GetProperty("foods").EnumerateArray().Single(row => row.GetProperty("id").GetGuid() == oats);
        Assert.Equal(100, oatsAgain.GetProperty("amount").GetDecimal());
        Assert.Equal("g", oatsAgain.GetProperty("unit").GetString());

        Assert.Equal(HttpStatusCode.OK, (await clientA.DeleteAsync("/api/log-entries/" + first.GetProperty("id").GetGuid())).StatusCode);
        var gone = await clientA.GetFromJsonAsync<JsonElement>("/api/foods/recents");
        Assert.DoesNotContain(gone.GetProperty("foods").EnumerateArray(), row => row.GetProperty("id").GetGuid() == oats);
        var stillB = Assert.Single((await clientB.GetFromJsonAsync<JsonElement>("/api/foods/recents")).GetProperty("foods").EnumerateArray());
        Assert.Equal(50, stillB.GetProperty("amount").GetDecimal());

        var opened = await clientA.GetAsync("/api/foods/" + yoghurt);
        Assert.Equal(HttpStatusCode.OK, opened.StatusCode);
        Assert.Equal(0, factory.Off.ProductCalls);
        Assert.Equal(0, factory.Off.Calls);
    }

    [Fact]
    public async Task Recents_carry_the_foods_other_amounts_newest_first()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 10, 22, 7, 0, 0, TimeSpan.Zero);
        var userA = TestData.NewUser("earlier-a");
        var userB = TestData.NewUser("earlier-b");
        using var clientA = factory.AsUser(userA);
        using var clientB = factory.AsUser(userB);
        await Setup(clientA, "2026-10-22");
        await Setup(clientB, "2026-10-22");
        factory.Clock.UtcNow = new DateTimeOffset(2026, 10, 24, 18, 0, 0, TimeSpan.Zero);
        var oats = await CatalogueFood("Fictional earlier oats", 100);
        var yoghurt = await CatalogueFood("Fictional earlier yoghurt", 80);

        await LogFood(clientA, "a-60", "2026-10-22", oats, 60, "g", "08:00");
        await LogFood(clientA, "a-100", "2026-10-22", oats, 100, "g", "09:00");
        await LogFood(clientA, "a-80", "2026-10-23", oats, 80, "g", "08:00");
        // Logged again: it moves to the front and is listed once.
        await LogFood(clientA, "a-60-again", "2026-10-23", oats, 60, "g", "09:00");
        var deleted = await LogFood(clientA, "a-999", "2026-10-23", oats, 999, "g", "10:00");
        await clientA.DeleteAsync("/api/log-entries/" + deleted.GetProperty("id").GetGuid());
        // The last amount was logged before too, and still isn't one of the others.
        await LogFood(clientA, "a-100-last", "2026-10-24", oats, 100, "g", "08:00");
        await LogFood(clientA, "a-yoghurt", "2026-10-24", yoghurt, 150, "g", "09:00");
        await LogFood(clientB, "b-45", "2026-10-23", oats, 45, "g", "08:00");
        await LogFood(clientB, "b-50", "2026-10-24", oats, 50, "g", "08:00");

        Assert.Equal(["60 g", "80 g"], await Earlier(clientA, oats));
        Assert.Empty(await Earlier(clientA, yoghurt));
        Assert.Equal(["45 g"], await Earlier(clientB, oats));

        // No more than the limit, the newest ones.
        for (var n = 1; n <= FoodCatalog.EarlierLimit + 2; n++)
        {
            await LogFood(clientA, $"a-more-{n}", "2026-10-24", oats, 200 + n, "g", $"10:{n:00}");
        }

        var many = await Earlier(clientA, oats);
        Assert.Equal(FoodCatalog.EarlierLimit, many.Count);
        Assert.Equal($"{200 + FoodCatalog.EarlierLimit + 1} g", many[0]);
    }

    [Fact]
    public async Task Recents_carry_the_foods_last_logs_so_the_app_can_leave_out_one_it_deleted()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 10, 22, 7, 0, 0, TimeSpan.Zero);
        var userA = TestData.NewUser("logs-a");
        var userB = TestData.NewUser("logs-b");
        using var clientA = factory.AsUser(userA);
        using var clientB = factory.AsUser(userB);
        await Setup(clientA, "2026-10-22");
        await Setup(clientB, "2026-10-22");
        factory.Clock.UtcNow = new DateTimeOffset(2026, 10, 24, 18, 0, 0, TimeSpan.Zero);
        var oats = await CatalogueFood("Fictional logged oats", 100);
        var yoghurt = await CatalogueFood("Fictional logged yoghurt", 80);

        await LogFood(clientA, "a-60", "2026-10-22", oats, 60, "g", "08:00");
        await LogFood(clientA, "a-yoghurt", "2026-10-22", yoghurt, 150, "g", "09:00");
        var deleted = await LogFood(clientA, "a-999", "2026-10-23", oats, 999, "g", "10:00");
        await clientA.DeleteAsync("/api/log-entries/" + deleted.GetProperty("id").GetGuid());
        await LogFood(clientA, "a-80-first", "2026-10-24", oats, 80, "g", "08:05");
        var last = await LogFood(clientA, "a-80-again", "2026-10-24", oats, 80, "g", "08:05");
        await LogFood(clientB, "b-50", "2026-10-24", oats, 50, "g", "09:00");

        // Every log of its own, the same amount too: which one is gone decides whether its amount is.
        Assert.Equal(["2026-10-24 08:05 80 g", "2026-10-24 08:05 80 g", "2026-10-22 08:00 60 g"], await Logs(clientA, oats));
        Assert.Equal(["2026-10-22 09:00 150 g"], await Logs(clientA, yoghurt));
        Assert.Equal(["2026-10-24 09:00 50 g"], await Logs(clientB, oats));
        var newest = (await Recent(clientA, oats)).GetProperty("logs")[0];
        Assert.Equal(last.GetProperty("id").GetGuid(), newest.GetProperty("id").GetGuid());
        Assert.Equal(last.GetProperty("revision").GetInt64(), newest.GetProperty("revision").GetInt64());

        // No more than the limit, the newest ones.
        for (var n = 1; n <= FoodCatalog.LogsLimit; n++)
        {
            await LogFood(clientA, $"a-more-{n}", "2026-10-24", oats, 200 + n, "g", $"10:{n:00}");
        }

        var many = await Logs(clientA, oats);
        Assert.Equal(FoodCatalog.LogsLimit, many.Count);
        Assert.Equal($"2026-10-24 10:{FoodCatalog.LogsLimit:00} {200 + FoodCatalog.LogsLimit} g", many[0]);
        Assert.Equal("2026-10-24 10:01 201 g", many[^1]);
    }

    [Fact]
    public async Task Recents_say_up_to_which_change_of_the_log_they_go()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 10, 24, 18, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("recents-revision"));
        using var other = factory.AsUser(TestData.NewUser("recents-revision-other"));
        await Setup(client, "2026-10-24");
        await Setup(other, "2026-10-24");
        var oats = await CatalogueFood("Fictional counted oats", 100);

        Assert.Equal(0, await Revision(client));
        var logged = await LogFood(client, "counted", "2026-10-24", oats, 60, "g", "08:00");
        Assert.Equal(logged.GetProperty("revision").GetInt64(), await Revision(client));

        var deleted = await client.DeleteAsync("/api/log-entries/" + logged.GetProperty("id").GetGuid());
        var gone = await deleted.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(gone.GetProperty("revision").GetInt64() > logged.GetProperty("revision").GetInt64());
        // No food is left, and the answer still says it knows of the delete.
        Assert.Equal(gone.GetProperty("revision").GetInt64(), await Revision(client));
        Assert.Equal(0, await Revision(other));
    }

    private static async Task<long> Revision(HttpClient client) =>
        (await client.GetFromJsonAsync<JsonElement>("/api/foods/recents")).GetProperty("revision").GetInt64();

    private static async Task<JsonElement> Recent(HttpClient client, Guid foodId)
    {
        var recents = await client.GetFromJsonAsync<JsonElement>("/api/foods/recents");
        return recents.GetProperty("foods").EnumerateArray().Single(food => food.GetProperty("id").GetGuid() == foodId);
    }

    private static async Task<List<string>> Logs(HttpClient client, Guid foodId) =>
        (await Recent(client, foodId)).GetProperty("logs").EnumerateArray()
            .Select(item => $"{item.GetProperty("localDate").GetString()} {item.GetProperty("time").GetString()} {item.GetProperty("amount").GetDecimal():0.##} {item.GetProperty("unit").GetString()}")
            .ToList();

    private static async Task<List<string>> Earlier(HttpClient client, Guid foodId)
    {
        var row = await Recent(client, foodId);
        return row.GetProperty("earlier").EnumerateArray()
            .Select(item => $"{item.GetProperty("amount").GetDecimal():0.##} {item.GetProperty("unit").GetString()}").ToList();
    }

    [Fact]
    public async Task Logs_in_one_minute_keep_the_order_they_were_made_in()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 10, 24, 18, 0, 0, TimeSpan.Zero);
        var user = TestData.NewUser("same-minute");
        using var client = factory.AsUser(user);
        await Setup(client, "2026-10-24");
        var oats = await CatalogueFood("Fictional minute oats", 100);

        // Heavier and lighter in turn, so no order by amount passes for the order logged.
        decimal[] amounts = [230, 170, 240, 160, 250, 150];
        var made = new List<Guid>();
        for (var n = 0; n < amounts.Length; n++)
        {
            made.Add((await LogFood(client, $"minute-{n}", "2026-10-24", oats, amounts[n], "g", "12:30")).GetProperty("id").GetGuid());
            Assert.Equal(amounts[n], await LastAmount(client, oats));
            Assert.Equal(amounts.Take(n).Reverse().Select(amount => $"{amount} g"), await Earlier(client, oats));
        }

        Assert.Equal(amounts, await DayAmounts(client, "2026-10-24"));

        // A copied day and a saved group make all their entries at once, and keep the order too.
        var items = string.Join(',', made.Select((id, n) => $$"""{"id":"{{id}}","idempotencyKey":"copied-{{n}}"}"""));
        var copied = await client.PostAsync("/api/log-entries/copy", Json($$"""{"localDate":"2026-10-25","timeZone":"UTC","items":[{{items}}]}"""));
        Assert.Equal(HttpStatusCode.Created, copied.StatusCode);
        Assert.Equal(amounts, await DayAmounts(client, "2026-10-25"));

        var saved = await client.PostAsync("/api/groups", Json($$"""{"name":"Fictional minute group","entryIds":[{{string.Join(',', made.Select(id => $"\"{id}\""))}}]}"""));
        Assert.Equal(HttpStatusCode.Created, saved.StatusCode);
        var groupId = (await saved.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var logged = await client.PostAsync($"/api/groups/{groupId}/log", Json("""{"localDate":"2026-10-26","timeZone":"UTC","idempotencyKey":"minute-group","time":"12:30"}"""));
        Assert.Equal(HttpStatusCode.Created, logged.StatusCode);
        Assert.Equal(amounts, await DayAmounts(client, "2026-10-26"));
    }

    private static async Task<decimal> LastAmount(HttpClient client, Guid foodId)
    {
        var recents = await client.GetFromJsonAsync<JsonElement>("/api/foods/recents");
        return recents.GetProperty("foods").EnumerateArray().Single(food => food.GetProperty("id").GetGuid() == foodId).GetProperty("amount").GetDecimal();
    }

    private static async Task<List<decimal>> DayAmounts(HttpClient client, string date)
    {
        var day = await client.GetFromJsonAsync<JsonElement>("/api/log-entries?date=" + date);
        return day.GetProperty("entries").EnumerateArray().Select(entry => entry.GetProperty("amount").GetDecimal()).ToList();
    }

    [Fact]
    public async Task One_tap_add_stores_the_last_amount_at_the_current_time()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 10, 24, 15, 42, 0, TimeSpan.Zero);
        var user = TestData.NewUser("recent-tap");
        using var client = factory.AsUser(user);
        await Setup(client, "2026-10-24");
        var foodId = await CatalogueFood("Fictional tap oats", 200);
        await LogFood(client, "tap-first", "2026-10-24", foodId, 40, "g", "09:15");

        var recent = Assert.Single((await client.GetFromJsonAsync<JsonElement>("/api/foods/recents")).GetProperty("foods").EnumerateArray());
        Assert.Equal(40, recent.GetProperty("amount").GetDecimal());
        Assert.Equal("g", recent.GetProperty("unit").GetString());

        var added = await LogFood(client, "tap-again", "2026-10-24", foodId, recent.GetProperty("amount").GetDecimal(), recent.GetProperty("unit").GetString()!, null, "999");
        Assert.Equal("15:42", added.GetProperty("time").GetString());
        Assert.Equal(40, added.GetProperty("amount").GetDecimal());
        Assert.Equal("g", added.GetProperty("unit").GetString());
        Assert.Equal(80, added.GetProperty("kcal").GetDecimal());
        Assert.Equal("Fictional tap oats", added.GetProperty("name").GetString());
        Assert.NotEqual(999, added.GetProperty("kcal").GetDecimal());

        var day = await client.GetFromJsonAsync<JsonElement>("/api/log-entries?date=2026-10-24");
        Assert.Equal(2, day.GetProperty("entries").GetArrayLength());
        Assert.Equal(160, day.GetProperty("totals").GetProperty("kcal").GetDecimal());
    }

    [Fact]
    public async Task Open_food_facts_stays_local_until_asked_and_reports_missing_calories()
    {
        factory.Off.Reset();
        var user = TestData.NewUser("off-ask");
        using var client = factory.AsUser(user);
        var local = await client.GetAsync("/api/foods/search?q=fictional%20pack");
        Assert.Equal(HttpStatusCode.OK, local.StatusCode);
        Assert.Equal(0, factory.Off.Calls);
        Assert.Equal(0, factory.Off.ProductCalls);

        factory.Off.MissingKcal = 1;
        factory.Off.Foods =
        [
            new ParsedFood("off", "0000000099994", "0000000099994", "Fictional labeled pack", "g", 90, 8, 2, 10, null, null, null, null),
        ];
        var asked = await client.PostAsJsonAsync("/api/foods/search/open-food-facts", new { query = "fictional pack" });
        var body = await asked.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(HttpStatusCode.OK, asked.StatusCode);
        Assert.Equal(1, factory.Off.Calls);
        Assert.Equal("ok", body.GetProperty("openFoodFacts").GetProperty("status").GetString());
        Assert.Equal(1, body.GetProperty("openFoodFacts").GetProperty("missingKcal").GetInt32());
        var shown = Assert.Single(body.GetProperty("openFoodFacts").GetProperty("results").EnumerateArray());
        Assert.Equal(90, shown.GetProperty("kcalPer100").GetDecimal());
        Assert.Equal("Fictional labeled pack", shown.GetProperty("name").GetString());

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var stored = await db.Foods.SingleAsync(food => food.Source == "off" && food.Barcode == "0000000099994");
        Assert.Equal(90, stored.KcalPer100);
    }

    [Fact]
    public async Task Cached_product_refreshes_only_after_30_days_and_old_logs_keep_their_snapshot()
    {
        var cachedAt = new DateTimeOffset(2026, 10, 1, 8, 0, 0, TimeSpan.Zero);
        factory.Clock.UtcNow = cachedAt;
        factory.Off.Reset();
        var code = "999100" + Guid.NewGuid().ToString("N")[..8];
        factory.Off.Foods =
        [
            new ParsedFood("off", code, code, "Fictional cached bar", "g", 100, 10, 1, 10, null, null, null, null),
        ];
        factory.Off.Product = new ParsedFood("off", code, code, "Fictional cached bar revised", "g", 180, 12, 1, 10, null, null, null, null);

        var user = TestData.NewUser("off-refresh");
        using var client = factory.AsUser(user);
        await Setup(client, "2026-10-01");
        var searched = await client.PostAsJsonAsync("/api/foods/search/open-food-facts", new { query = "cached bar" });
        var searchedBody = await searched.Content.ReadFromJsonAsync<JsonElement>();
        var foodId = searchedBody.GetProperty("openFoodFacts").GetProperty("results")[0].GetProperty("id").GetGuid();
        var logged = await LogFood(client, "cached-log", "2026-10-01", foodId, 50, "g", "08:05", "999");
        Assert.Equal(50, logged.GetProperty("kcal").GetDecimal());
        Assert.Equal("Fictional cached bar", logged.GetProperty("name").GetString());
        var entryId = logged.GetProperty("id").GetGuid();

        factory.Clock.UtcNow = cachedAt.AddDays(29);
        var at29 = await client.GetFromJsonAsync<JsonElement>("/api/foods/" + foodId);
        Assert.Equal(0, factory.Off.ProductCalls);
        Assert.Equal(100, at29.GetProperty("kcalPer100").GetDecimal());
        Assert.Equal("Fictional cached bar", at29.GetProperty("name").GetString());

        factory.Clock.UtcNow = cachedAt.AddDays(30);
        var at30 = await client.GetFromJsonAsync<JsonElement>("/api/foods/" + foodId);
        Assert.Equal(0, factory.Off.ProductCalls);
        Assert.Equal(100, at30.GetProperty("kcalPer100").GetDecimal());

        factory.Clock.UtcNow = cachedAt.AddDays(30).AddMinutes(1);
        var refreshed = await client.GetFromJsonAsync<JsonElement>("/api/foods/" + foodId);
        Assert.Equal(1, factory.Off.ProductCalls);
        Assert.Equal(code, factory.Off.LastCode);
        Assert.Equal(foodId, refreshed.GetProperty("id").GetGuid());
        Assert.Equal(180, refreshed.GetProperty("kcalPer100").GetDecimal());
        Assert.Equal("Fictional cached bar revised", refreshed.GetProperty("name").GetString());

        var again = await client.GetFromJsonAsync<JsonElement>("/api/foods/" + foodId);
        Assert.Equal(1, factory.Off.ProductCalls);
        Assert.Equal(180, again.GetProperty("kcalPer100").GetDecimal());

        var day = await client.GetFromJsonAsync<JsonElement>("/api/log-entries?date=2026-10-01");
        var entry = Assert.Single(day.GetProperty("entries").EnumerateArray());
        Assert.Equal(entryId, entry.GetProperty("id").GetGuid());
        Assert.Equal(50, entry.GetProperty("kcal").GetDecimal());
        Assert.Equal(5, entry.GetProperty("protein").GetDecimal());
        Assert.Equal("Fictional cached bar", entry.GetProperty("name").GetString());
        Assert.Equal(50, entry.GetProperty("amount").GetDecimal());

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var stored = await db.Foods.SingleAsync(food => food.Id == foodId);
        Assert.Null(stored.RetiredAt);
        Assert.Equal(180, stored.KcalPer100);
        var history = await db.LogEntries.AsNoTracking().SingleAsync(row => row.Id == entryId);
        Assert.Equal(50, history.Kcal);
        Assert.Equal("Fictional cached bar", history.Name);
        Assert.Null(history.DeletedAt);
        Assert.Equal(1, await db.Foods.CountAsync(food => food.Source == "off" && food.SourceId == code));
    }

    [Fact]
    public void A_product_updated_29_or_exactly_30_days_ago_is_not_due_for_refresh()
    {
        var updated = new DateTimeOffset(2026, 10, 1, 8, 0, 0, TimeSpan.Zero);
        Assert.False(OpenFoodFactsCredit.NeedsRefresh(updated, updated.AddDays(29)));
        Assert.False(OpenFoodFactsCredit.NeedsRefresh(updated, updated.AddDays(30)));
        Assert.True(OpenFoodFactsCredit.NeedsRefresh(updated, updated.AddDays(30).AddMinutes(1)));
    }

    private async Task<Guid> CatalogueFood(string name, decimal kcal, decimal? usual = null)
    {
        var id = Guid.NewGuid();
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        db.Foods.Add(new Food
        {
            Id = id,
            Source = "test",
            SourceId = "recent-" + id.ToString("N"),
            Name = name,
            Basis = "g",
            NutrientBasis = NutrientBases.Per100,
            KcalPer100 = kcal,
            ProteinPer100 = 10,
            FatPer100 = 2,
            CarbsPer100 = 12,
            UsualQuantity = usual,
            UpdatedAt = factory.Clock.GetUtcNow(),
        });
        await db.SaveChangesAsync();
        return id;
    }

    private static async Task Setup(HttpClient client, string date)
    {
        await TestData.PutWeighIn(client, date, $$"""{"kg":83.6,"timeZone":"UTC"}""");
        await TestData.PutProfile(client, TestData.Profile(timeZone: "UTC"));
    }

    private static async Task<JsonElement> LogFood(
        HttpClient client,
        string key,
        string date,
        Guid foodId,
        decimal amount,
        string unit,
        string? time,
        string kcal = "1")
    {
        var timePart = time is null ? "" : $",\"time\":\"{time}\"";
        var amountText = amount.ToString(CultureInfo.InvariantCulture);
        var json = $$"""
            {"idempotencyKey":"{{key}}","localDate":"{{date}}","timeZone":"UTC","name":"client name","kcal":{{kcal}},"protein":1,"fat":1,"carbs":1,"foodId":"{{foodId}}","amount":{{amountText}},"unit":"{{unit}}"{{timePart}}}
            """;
        var response = await client.PostAsync("/api/log-entries", Json(json));
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, body);
        return JsonDocument.Parse(body).RootElement.Clone();
    }

    private static StringContent Json(string json) => new(json, Encoding.UTF8, "application/json");
}
