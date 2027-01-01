using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Ai;
using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol.Client;

namespace GymBro.Api.Tests;

/// <summary>Logging a meal put together by talking, and taking it back (README → Connected AIs).</summary>
public sealed partial class ConnectedAiTests
{
    private static readonly string[] LoggingTools = ["check_meal", "log_meal", "undo_meal"];

    [Fact]
    public async Task A_meal_is_logged_when_asked_to_and_undo_takes_it_out_again()
    {
        var user = TestData.NewUser("ai-meal-log");
        using var person = await SetUp(user);
        var rice = CatalogueFood($"{Word()}, kokt", 130);
        var egg = CatalogueFood($"{Word()}, kokt", 150);
        egg.PieceQuantity = 60;
        egg.PieceLabel = "stk";
        await Save([rice, egg, Food(user, 29, 500)]);
        await using var ai = await Logging(person);
        var before = await InLog(user);

        var made = await Ask(ai, "prepare_meal", Foods(
            new { id = $"food:{rice.Id}", amount = 150, unit = "g" },
            new { id = $"food:{egg.Id}" },
            new { name = "Kimchi", kcal = 20, proteinG = 1, carbsG = 2.4, fatG = 0.3 }));
        Assert.Equal(before, await InLog(user));
        Assert.Equal("draft", Date(made, "state"));
        Assert.False(made.TryGetProperty("says", out _));
        Assert.False(made.GetProperty("canUndo").GetBoolean());
        var meal = made.GetProperty("meal");
        Assert.Equal("Meal 2026-12-29 12:00", $"{Date(meal, "name")} {Date(meal, "date")} {Date(meal, "time")}");
        Assert.Equal(
            [$"{rice.Name} 150 g 195 15 18 3", $"{egg.Name} 1 stk 90 6 7.2 1.2 guessed", "Kimchi 1 serving 20 1 2.4 0.3 estimate"],
            Shown(meal));
        Assert.Equal("""{"kcal":305,"proteinG":22,"carbsG":27.6,"fatG":4.5}""", meal.GetProperty("total").GetRawText());
        Assert.Equal(805, Number(meal.GetProperty("dayWithIt"), "kcal"));
        Assert.Equal((await Ask(ai, "get_food")).GetProperty("days")[0].GetProperty("target").GetProperty("kcal").GetInt32(), meal.GetProperty("dayTarget").GetProperty("kcal").GetInt32());

        var id = TheMeal(made);
        var logged = await Ask(ai, "log_meal", id);
        Assert.Equal("logged", Date(logged, "state"));
        Assert.Equal("In your log. Undo takes it out again.", Date(logged, "says"));
        Assert.True(logged.GetProperty("canUndo").GetBoolean());
        Assert.Equal(meal.GetRawText(), logged.GetProperty("meal").GetRawText());
        Assert.Equal(
            [.. before, .. new[] { $"29 12:00 {rice.Name} 150 g 195", $"29 12:00 {egg.Name} 1 piece 90", "29 12:00 Kimchi 1 serving 20" }.Order()],
            await InLog(user));
        Assert.Equal(805, Number((await Ask(ai, "get_food")).GetProperty("days")[0].GetProperty("eaten"), "kcal"));

        // A second tap, or an answer that got lost, logs nothing more.
        var after = await InLog(user);
        Assert.Equal(logged.GetRawText(), (await Ask(ai, "log_meal", id)).GetRawText());
        Assert.Equal(logged.GetRawText(), (await Ask(ai, "check_meal", id)).GetRawText());
        Assert.Equal(after, await InLog(user));

        var undone = await Ask(ai, "undo_meal", id);
        Assert.Equal("draft Taken out of your log again.", $"{Date(undone, "state")} {Date(undone, "says")}");
        Assert.Equal(before, await InLog(user));
        Assert.Equal("draft", Date(await Ask(ai, "undo_meal", id), "state"));
        Assert.Equal("logged", Date(await Ask(ai, "log_meal", id), "state"));
        Assert.Equal(after, await InLog(user));
        var connection = (await Listed(person)).Single().GetProperty("id").GetGuid();
        Assert.Equal(
            ["get_food", "get_food", "log_meal", "log_meal", "prepare_meal", "undo_meal"],
            (await Calls(person, connection)).Select(call => Date(call, "tool")).Order());
    }

    [Fact]
    public async Task Amounts_changed_on_the_card_are_logged_and_none_leaves_a_food_out()
    {
        var user = TestData.NewUser("ai-meal-amounts");
        using var person = await SetUp(user);
        var rice = CatalogueFood($"{Word()}, kokt", 130);
        await Save([rice]);
        await using var ai = await Logging(person);
        var id = TheMeal(await Ask(ai, "prepare_meal", Foods(
            new { id = $"food:{rice.Id}", amount = 100, unit = "g", guessed = true }, new { name = "Kimchi", kcal = 20, proteinG = 1, carbsG = 2.4, fatG = 0.3 }, Estimate("Beer", 200))));
        Assert.StartsWith("Give one amount for each of the meal's 3 foods", await Refused(ai, "log_meal", id, ("amounts", new[] { 1, 2 })));
        Assert.StartsWith("Every food is left out", await Refused(ai, "log_meal", id, ("amounts", new[] { 0, 0, 0 })));
        Assert.StartsWith($"{rice.Name}: ", await Refused(ai, "log_meal", id, ("amounts", new[] { -1, 1, 1 })));
        Assert.Empty(await InLog(user));

        var logged = await Ask(ai, "log_meal", id, ("amounts", new[] { 150, 2, 0 }));
        string[] shown = [$"{rice.Name} 150 g 195 15 18 3", "Kimchi 2 serving 40 2 4.8 0.6 estimate", "Beer 1 serving 200 0 0 0 estimate left out"];
        Assert.Equal(shown, Shown(logged.GetProperty("meal")));
        Assert.Equal(235, Number(logged.GetProperty("meal").GetProperty("total"), "kcal"));
        Assert.Equal(235, Number(logged.GetProperty("meal").GetProperty("dayWithIt"), "kcal"));
        Assert.Equal(new[] { $"29 12:00 {rice.Name} 150 g 195", "29 12:00 Kimchi 2 serving 40" }.Order(), await InLog(user));

        // Taken out and logged again as it is, it's what they made of it. And one left out can come back.
        await Text(ai, "undo_meal", id);
        Assert.Equal(shown, Shown((await Ask(ai, "log_meal", id)).GetProperty("meal")));
        await Text(ai, "undo_meal", id);
        Assert.Equal("Beer 1 serving 200 0 0 0 estimate", Shown((await Ask(ai, "log_meal", id, ("amounts", new[] { 150, 2, 1 }))).GetProperty("meal"))[2]);
    }

    [Fact]
    public async Task A_correction_takes_the_logged_meals_place_and_undo_puts_it_back()
    {
        var user = TestData.NewUser("ai-meal-correct");
        using var person = await SetUp(user);
        await using var ai = await Logging(person);
        var first = TheMeal(await Ask(ai, "prepare_meal", ("name", "Lunch"), ("time", "11:30"), Foods(Estimate("Soup", 300), Estimate("Bread", 100))));
        await Text(ai, "log_meal", first, ("amounts", new[] { 2, 1 }));
        var soup = await InLog(user);

        var made = await Ask(ai, "prepare_meal", InsteadOf(first), Foods(new { name = "soup" }, Estimate("Coffee", 30)));
        Assert.Equal("Takes the place of what you logged.", Date(made, "says"));
        var meal = made.GetProperty("meal");
        Assert.True(meal.GetProperty("takesThePlace").GetBoolean());
        Assert.Equal("Lunch 11:30", $"{Date(meal, "name")} {Date(meal, "time")}");
        Assert.Equal(["Soup 2 serving 600 0 0 0 estimate", "Coffee 1 serving 30 0 0 0 estimate"], Shown(meal));
        Assert.Equal(630, Number(meal.GetProperty("dayWithIt"), "kcal"));
        Assert.Equal(soup, await InLog(user));
        Assert.Equal("logged", Date(await Ask(ai, "check_meal", first), "state"));

        var second = TheMeal(made);
        Assert.Equal("In your log. Undo puts back the one before it.", Date(await Ask(ai, "log_meal", second), "says"));
        Assert.Equal(["29 11:30 Coffee 1 serving 30", "29 11:30 Soup 2 serving 600"], await InLog(user));
        var replaced = await Ask(ai, "check_meal", first);
        Assert.Equal("replaced You corrected this one further down.", $"{Date(replaced, "state")} {Date(replaced, "says")}");
        Assert.Equal(replaced.GetRawText(), (await Ask(ai, "undo_meal", first)).GetRawText());
        Assert.Equal(replaced.GetRawText(), (await Ask(ai, "log_meal", first)).GetRawText());

        Assert.Equal("Taken out. What you logged before it is back.", Date(await Ask(ai, "undo_meal", second), "says"));
        Assert.Equal(soup, await InLog(user));
        Assert.Equal("draft", Date(await Ask(ai, "check_meal", second), "state"));
        Assert.Equal("logged", Date(await Ask(ai, "log_meal", second), "state"));
        await Text(ai, "undo_meal", second);
        Assert.Equal("older Taken out of your log again. There's a newer one further down.", await StateOf(ai, "undo_meal", first));
        Assert.Empty(await InLog(user));
        Assert.Equal("In your log. Undo takes it out again.", Date(await Ask(ai, "log_meal", second), "says"));
    }

    [Fact]
    public async Task Only_the_newest_version_of_a_meal_can_be_logged()
    {
        var user = TestData.NewUser("ai-meal-newest");
        using var person = await SetUp(user);
        await using var ai = await Logging(person);
        var first = TheMeal(await Ask(ai, "prepare_meal", Foods(Estimate("Soup", 300))));
        var second = TheMeal(await Ask(ai, "prepare_meal", InsteadOf(first), Foods(Estimate("Stew", 400))));
        var other = TheMeal(await Ask(ai, "prepare_meal", Foods(Estimate("Coffee", 30))));
        Assert.Equal("older There's a newer one further down.", await StateOf(ai, "log_meal", first));
        Assert.Empty(await InLog(user));
        Assert.Equal("logged", Date(await Ask(ai, "log_meal", second), "state"));
        Assert.Equal("logged", Date(await Ask(ai, "log_meal", other), "state"));
        Assert.Equal(["29 12:00 Coffee 1 serving 30", "29 12:00 Stew 1 serving 400"], await InLog(user));
        Assert.Equal("older", Date(await Ask(ai, "check_meal", first), "state"));
        Assert.Equal("older This one isn't kept any more. If you logged it, it's in Gym Bro.", await StateOf(ai, "log_meal", ("meal", "lunch")));
    }

    [Fact]
    public async Task What_they_changed_in_the_app_since_is_left_alone()
    {
        var user = TestData.NewUser("ai-meal-changed");
        using var person = await SetUp(user);
        await using var ai = await Logging(person);
        var first = TheMeal(await Ask(ai, "prepare_meal", Foods(Estimate("Soup", 300), Estimate("Bread", 100))));
        await Text(ai, "log_meal", first);
        var second = TheMeal(await Ask(ai, "prepare_meal", InsteadOf(first), Foods(Estimate("Stew", 400))));
        var edited = await person.PatchAsJsonAsync($"/api/log-entries/{await EntryId(user, "Soup")}", new { amount = 2, unit = "serving" });
        Assert.True(edited.IsSuccessStatusCode, await edited.Content.ReadAsStringAsync());
        var after = await InLog(user);
        Assert.Contains("29 12:00 Soup 2 serving 600", after);

        Assert.Equal("changed You changed it in Gym Bro since, so undo it there.", await StateOf(ai, "undo_meal", first));
        Assert.Equal("blocked You changed what you logged in Gym Bro since, so change the rest of it there.", await StateOf(ai, "log_meal", second));
        Assert.StartsWith("They changed that meal in Gym Bro since they logged it", await Refused(ai, "prepare_meal", InsteadOf(first), Foods(Estimate("Stew", 400))));
        Assert.Equal(after, await InLog(user));
        Assert.Equal(700, Number((await Ask(ai, "check_meal", first)).GetProperty("meal").GetProperty("dayWithIt"), "kcal"));
    }

    [Fact]
    public async Task A_change_the_app_is_still_saving_is_waited_for()
    {
        var user = TestData.NewUser("ai-meal-waits");
        using var person = await SetUp(user);
        await using var ai = await Logging(person);
        var first = TheMeal(await Ask(ai, "prepare_meal", Foods(Estimate("Soup", 300))));
        await Text(ai, "log_meal", first);
        var second = TheMeal(await Ask(ai, "prepare_meal", InsteadOf(first), Foods(Estimate("Stew", 400))));
        var soup = await EntryId(user, "Soup");
        await Db(async db =>
        {
            await using var saving = await db.Database.BeginTransactionAsync();
            await db.LogEntries.Where(entry => entry.Id == soup).ExecuteUpdateAsync(set => set.SetProperty(entry => entry.Kcal, 350));
            var tap = StateOf(ai, "log_meal", second);
            await Task.Delay(500);
            Assert.False(tap.IsCompleted);
            await saving.CommitAsync();
            Assert.Equal("blocked You changed what you logged in Gym Bro since, so change the rest of it there.", await tap);
        });
        Assert.Equal(["29 12:00 Soup 1 serving 350"], await InLog(user));
    }

    [Fact]
    public async Task A_meal_they_took_out_in_the_app_can_be_logged_again()
    {
        var user = TestData.NewUser("ai-meal-deleted");
        using var person = await SetUp(user);
        await using var ai = await Logging(person);
        var meal = TheMeal(await Ask(ai, "prepare_meal", Foods(Estimate("Soup", 300), Estimate("Bread", 100))));
        await Text(ai, "log_meal", meal);
        Assert.True((await person.DeleteAsync($"/api/log-entries/{await EntryId(user, "Soup")}")).IsSuccessStatusCode);
        Assert.Equal("changed", Date(await Ask(ai, "check_meal", meal), "state"));
        Assert.True((await person.DeleteAsync($"/api/log-entries/{await EntryId(user, "Bread")}")).IsSuccessStatusCode);
        Assert.Equal("draft You took it out in Gym Bro. You can log it again here.", await StateOf(ai, "check_meal", meal));

        // A correction of it has nothing to take the place of, and nothing to put back.
        var second = TheMeal(await Ask(ai, "prepare_meal", InsteadOf(meal), Foods(Estimate("Stew", 400))));
        Assert.Equal("logged In your log. Undo takes it out again.", await StateOf(ai, "log_meal", second));
        await Text(ai, "undo_meal", second);
        Assert.Empty(await InLog(user));
    }

    [Fact]
    public async Task A_correction_they_took_out_in_the_app_doesnt_bring_back_what_it_corrected()
    {
        var user = TestData.NewUser("ai-meal-cleared");
        using var person = await SetUp(user);
        await using var ai = await Logging(person);
        var first = TheMeal(await Ask(ai, "prepare_meal", Foods(Estimate("Soup", 300))));
        await Text(ai, "log_meal", first);
        var second = TheMeal(await Ask(ai, "prepare_meal", InsteadOf(first), Foods(Estimate("Stew", 400))));
        await Text(ai, "log_meal", second);
        Assert.True((await person.DeleteAsync($"/api/log-entries/{await EntryId(user, "Stew")}")).IsSuccessStatusCode);

        Assert.Equal("logged In your log. Undo takes it out again.", await StateOf(ai, "log_meal", second));
        Assert.Equal("draft Taken out of your log again.", await StateOf(ai, "undo_meal", second));
        Assert.Empty(await InLog(user));
    }

    [Fact]
    public async Task Recipes_measures_and_the_same_again_are_logged_as_the_app_does()
    {
        var user = TestData.NewUser("ai-meal-kinds");
        using var person = await SetUp(user);
        await Since(user, 1);
        var rice = CatalogueFood($"{Word()}, kokt", 100);
        rice.Portions = """[{"id":"dl","name":"desiliter","nameEn":"decilitre","grams":70}]""";
        await Save([rice, Ate(user, 28, rice, 250, "g")]);
        var pot = await Made(person, "/api/recipes", new { name = "Fictional pot", portions = 4, ingredients = new[] { new { foodId = rice.Id, amount = 800, unit = "g" } } });
        await using var ai = await Logging(person);
        var yesterday = (await Ask(ai, "get_food", ("from", "2026-12-28"), ("to", "2026-12-28"), ("withFoods", true))).GetProperty("days")[0].GetProperty("foods")[0];
        Assert.StartsWith("Say about when they have it on that day", await Refused(ai, "prepare_meal", ("date", "2026-12-28"), Foods(Estimate("Soup", 300))));

        var made = await Ask(ai, "prepare_meal", ("date", "2026-12-28"), ("time", "20:00"), ("name", "Dinner"), Foods(
            new { id = Date(yesterday, "id") },
            new { id = Date(yesterday, "id"), amount = 100, unit = "g" },
            new { id = $"recipe:{pot}" },
            new { id = $"recipe:{pot}", amount = 0.5, unit = "portion" },
            new { id = $"food:{rice.Id}", amount = 2, unit = "dl" },
            new { id = $"food:{rice.Id}", unit = "decilitre" },
            new { id = $"food:{rice.Id}", unit = "g" }));
        Assert.Equal(
            [
                $"{rice.Name} 250 g 250 25 30 5", $"{rice.Name} 100 g 100 10 12 2", "Fictional pot 1 portion 200 20 24 4 guessed", "Fictional pot 0.5 portion 100 10 12 2",
                $"{rice.Name} 2 decilitre 140 14 16.8 2.8", $"{rice.Name} 1 decilitre 70 7 8.4 1.4", $"{rice.Name} 250 g 250 25 30 5 guessed",
            ],
            Shown(made.GetProperty("meal")));
        Assert.Equal("logged", Date(await Ask(ai, "log_meal", TheMeal(made)), "state"));
        Assert.Equal(
            new[]
            {
                $"28 12:00 {rice.Name} 250 g 250", $"28 20:00 {rice.Name} 250 g 250", $"28 20:00 {rice.Name} 100 g 100", "28 20:00 Fictional pot 1 portion 200", "28 20:00 Fictional pot 0.5 portion 100",
                $"28 20:00 {rice.Name} 140 g 140", $"28 20:00 {rice.Name} 70 g 70", $"28 20:00 {rice.Name} 250 g 250",
            }.Order(),
            await InLog(user));
    }

    [Fact]
    public async Task A_meal_is_at_their_own_time_and_says_whats_worth_knowing()
    {
        var user = TestData.NewUser("ai-meal-known");
        using var person = await SetUp(user);
        await TestData.PutProfile(person, TestData.Profile(timeZone: "Europe/Oslo"));
        await Save([Food(user, 29, 200), new DayStatus { UserId = user, LocalDate = Dec(29), Fasting = true }]);
        await using var ai = await Logging(person);
        var made = await Ask(ai, "prepare_meal", Foods(Estimate("Fictional bar", 200), Estimate("Fictional bar", 200), Estimate("Coffee", 30)));
        Assert.Equal("13:00", Date(made.GetProperty("meal"), "time"));
        Assert.Equal("Your log already has Fictional bar at 12:00. Leave it out if you had it once.", Date(made, "says"));
        Assert.Equal(["They marked that day as fasting in Gym Bro."], Strings(made, "worthKnowing"));
        await Text(ai, "log_meal", TheMeal(made));
        await Db(async db => Assert.Equal("Europe/Oslo", (await db.LogEntries.SingleAsync(entry => entry.UserId == user && entry.Name == "Coffee")).TimeZone));

        // What it takes the place of isn't there twice, and what was eaten much earlier is another one.
        Assert.Equal("Takes the place of what you logged.", Date(await Ask(ai, "prepare_meal", InsteadOf(TheMeal(made)), Foods(Estimate("Coffee", 60))), "says"));
        Assert.False((await Ask(ai, "prepare_meal", ("time", "20:00"), Foods(Estimate("Fictional bar", 200)))).TryGetProperty("says", out _));
    }

    /// <summary>Asked for twice as new, a meal has two cards, and neither was in the log when they were made (#622).</summary>
    [Fact]
    public async Task A_meal_asked_for_twice_says_so_before_and_after_its_logged_again()
    {
        var user = TestData.NewUser("ai-meal-twice");
        using var person = await SetUp(user);
        await using var ai = await Logging(person);
        var foods = Foods(Estimate("Porridge", 300), Estimate("Coffee", 30), Estimate("Toast", 120));
        var (first, second) = (TheMeal(await Ask(ai, "prepare_meal", foods)), TheMeal(await Ask(ai, "prepare_meal", foods)));
        async Task<string?> Says(string tool, (string, object?) meal) => (await Ask(ai, tool, meal)).TryGetProperty("says", out var says) ? says.GetString() : null;

        Assert.Null(await Says("check_meal", second));
        Assert.Equal("In your log. Undo takes it out again.", await Says("log_meal", first));
        Assert.Equal("Your log already has Porridge, Coffee and Toast at 12:00. Log this only if you had it twice.", await Says("check_meal", second));

        // It's a warning: what was had twice is logged twice.
        const string Twice = "In your log. Undo takes it out again. Your log has Porridge, Coffee and Toast at 12:00 too, so undo this if you had it once.";
        Assert.Equal(Twice, await Says("log_meal", second));
        Assert.Equal(Twice, await Says("check_meal", first));
        Assert.Equal(6, (await InLog(user)).Count());
        await Text(ai, "undo_meal", second);
        Assert.Equal("In your log. Undo takes it out again.", await Says("check_meal", first));

        // What they leave out isn't there twice.
        await Text(ai, "undo_meal", first);
        await Text(ai, "log_meal", first, ("amounts", new[] { 0, 1, 1 }));
        Assert.Equal("Your log already has Coffee and Toast at 12:00. Leave them out if you had them once.", await Says("check_meal", second));
        Assert.Equal("In your log. Undo takes it out again. Your log has Toast at 12:00 too, so take one out in Gym Bro if you had it once.", Date(await Ask(ai, "log_meal", second, ("amounts", new[] { 1, 0, 1 })), "says"));
    }

    /// <summary>The warning names the food and time it would be logged twice, and what to do about only that.</summary>
    [Fact]
    public async Task What_a_meal_would_log_twice_is_told_as_it_is_in_the_log()
    {
        var user = TestData.NewUser("ai-meal-twice-words");
        using var person = await SetUp(user);
        await using var ai = await Logging(person);
        async Task Log(string time, params object[] foods) => await Text(ai, "log_meal", TheMeal(await Ask(ai, "prepare_meal", ("time", time), Foods(foods))));
        async Task<string?> Says(params object[] foods) => Date(await Ask(ai, "prepare_meal", ("time", "12:00"), Foods(foods)), "says");

        // An earlier coffee isn't the one that's there twice.
        await Log("10:45", Estimate("Coffee", 30));
        Assert.Equal("Your log already has Coffee at 10:45. Log this only if you had it twice.", await Says(Estimate("Coffee", 30)));
        await Log("12:05", Estimate("Coffee", 30));
        Assert.Equal("Your log already has Coffee at 12:05. Log this only if you had it twice.", await Says(Estimate("Coffee", 30)));

        // Foods from two times are at neither.
        await Log("13:20", Estimate("Soup", 200));
        Assert.Equal("Your log already has Soup and Coffee around that time. Leave them out if you had them once.", await Says(Estimate("Soup", 200), Estimate("Coffee", 30), Estimate("Bread", 90)));
        Assert.Equal("Your log already has Soup at 13:20. Leave it out if you had it once.", await Says(Estimate("Bread", 90), Estimate("Soup", 200)));

        // Names are cut to the room the card keeps.
        const string Eggs = "Hard boiled eggs from the farm down the road";
        await Log("12:00", Estimate(Eggs, 160));
        Assert.Equal("Your log already has Hard boiled eggs from the far… at 12:00. Log this only if you had it twice.", await Says(Estimate(Eggs, 160)));
        Assert.Equal("Your log already has Soup and 2 more around that time. Log this only if you had it twice.", await Says(Estimate("Soup", 200), Estimate("Coffee", 30), Estimate(Eggs, 160)));
    }

    [Fact]
    public async Task A_food_thats_gone_since_cant_be_logged()
    {
        var user = TestData.NewUser("ai-meal-gone");
        using var person = await SetUp(user);
        await using var ai = await Logging(person);
        var mine = await Made(person, "/api/foods", new { name = "My bar", kcalPer100 = 300, proteinPer100 = 9, fatPer100 = 3, carbsPer100 = 50, basis = "g" });
        var bar = new { id = $"food:{mine}", amount = 50, unit = "g" };
        var meal = TheMeal(await Ask(ai, "prepare_meal", Foods(bar, Estimate("Coffee", 30))));
        Assert.True((await person.DeleteAsync($"/api/foods/{mine}")).IsSuccessStatusCode);
        Assert.Equal("stale A food in it was changed in Gym Bro since, so it can't be logged. Ask for it again.", await StateOf(ai, "log_meal", meal));
        Assert.Empty(await InLog(user));
        Assert.StartsWith($"`food:{mine}` isn't in Gym Bro any more. Look it up with find_foods.", await Refused(ai, "prepare_meal", Foods(bar)));
    }

    [Fact]
    public async Task A_recipe_that_lost_its_finished_weight_cant_be_logged_in_grams()
    {
        var user = TestData.NewUser("ai-meal-weight");
        using var person = await SetUp(user);
        var rice = CatalogueFood(Word(), 100);
        await Save([rice]);
        await using var ai = await Logging(person);
        var pot = await Made(person, "/api/recipes", Pot(600));
        var meal = TheMeal(await Ask(ai, "prepare_meal", Foods(new { id = $"recipe:{pot}", amount = 300, unit = "g" })));
        var changed = await person.PutAsJsonAsync($"/api/recipes/{pot}", Pot(null));
        Assert.True(changed.IsSuccessStatusCode, await changed.Content.ReadAsStringAsync());

        Assert.Equal("stale A food in it was changed in Gym Bro since, so it can't be logged. Ask for it again.", await StateOf(ai, "log_meal", meal));
        Assert.Empty(await InLog(user));
        Assert.StartsWith("Fictional pot: This recipe has no finished weight", await Refused(ai, "prepare_meal", Foods(new { id = $"recipe:{pot}", unit = "g" })));

        object Pot(decimal? finishedGrams) =>
            new { name = "Fictional pot", portions = 4, finishedGrams, ingredients = new[] { new { foodId = rice.Id, amount = 800, unit = "g" } } };
    }

    [Fact]
    public async Task One_ai_cant_log_or_see_what_another_put_together()
    {
        var user = TestData.NewUser("ai-meal-two");
        using var person = await SetUp(user);
        await using var ai = await Logging(person);
        await using var other = await Logging(person);
        using var someone = await SignIn("ai-meal-someone");
        await using var theirs = await Logging(someone);
        var made = await Ask(ai, "prepare_meal", Foods(Estimate("Soup", 300)));
        foreach (var another in new[] { other, theirs })
        {
            Assert.Equal("older This one isn't kept any more. If you logged it, it's in Gym Bro.", await StateOf(another, "log_meal", TheMeal(made)));
            Assert.False((await Ask(another, "check_meal", TheMeal(made))).TryGetProperty("meal", out _));
        }

        Assert.StartsWith("The meal in `insteadOf` isn't one from prepare_meal", await Refused(other, "prepare_meal", InsteadOf(TheMeal(made)), Foods(Estimate("Stew", 400))));
        Assert.Equal("Save your profile before logging food.", await Refused(theirs, "prepare_meal", Foods(Estimate("Stew", 400))));
        Assert.Empty(await InLog(user));
    }

    [Fact]
    public async Task Logging_is_refused_when_its_switched_off_and_left_to_the_card_where_there_is_one()
    {
        var user = TestData.NewUser("ai-meal-off");
        using var person = await SetUp(user);
        var (connection, key) = await Connect(person);
        await Allow(person, connection, "food", "meals");
        await using var ai = await Open(key);
        var made = await Ask(ai, "prepare_meal", Foods(Estimate("Soup", 300)));
        Assert.StartsWith("Nothing is logged yet, so say so.", Date(made, "toUseIt"));
        await Allow(person, connection, "food");
        foreach (var tool in LoggingTools)
        {
            Assert.StartsWith("The person has not let this connection prepare meals and weigh-ins.", await Refused(ai, tool, TheMeal(made)));
        }

        await Allow(person, connection, "food", "meals");
        await Db(async db =>
        {
            (await db.AiConnections.SingleAsync(row => row.Id == connection)).ClientId = AiClient.ClaudeId;
            await db.SaveChangesAsync();
        });
        await using var chat = await Open(key);
        Assert.StartsWith("Nothing is logged yet. The person logs it with the button on the card", Date(await Ask(chat, "prepare_meal", Foods(Estimate("Soup", 300))), "toUseIt"));
    }

    [Fact]
    public async Task Old_meals_are_dropped_and_a_reset_drops_them_all()
    {
        var user = TestData.NewUser("ai-meal-kept");
        using var person = await SetUp(user);
        await using var ai = await Logging(person);
        var logged = TheMeal(await Ask(ai, "prepare_meal", Foods(Estimate("Soup", 300))));
        await Text(ai, "log_meal", logged);
        await Db(async db =>
        {
            var row = await db.AiMeals.AsNoTracking().SingleAsync(meal => meal.UserId == user);
            db.AiMeals.AddRange(Enumerable.Range(0, AiLimits.DraftsKept + 5).Select(_ =>
            {
                var id = Guid.NewGuid();
                return new AiMeal { Id = id, MealId = id, ConnectionId = row.ConnectionId, UserId = user, Name = row.Name, LocalDate = row.LocalDate, Time = row.Time, Foods = row.Foods };
            }));
            await db.SaveChangesAsync();
        });
        await Text(ai, "prepare_meal", Foods(Estimate("Stew", 400)));
        await Db(async db => Assert.Equal(AiLimits.DraftsKept + 1, await db.AiMeals.CountAsync(meal => meal.UserId == user)));
        Assert.Equal("logged", Date(await Ask(ai, "check_meal", logged), "state"));

        Assert.True((await person.PostAsJsonAsync("/api/reset/nutrition", new { foods = false })).IsSuccessStatusCode);
        await Db(async db => Assert.False(await db.AiMeals.AnyAsync(meal => meal.UserId == user)));
    }

    private static (string Name, object? Value) Foods(params object[] foods) => ("foods", foods);

    /// <summary>A food Gym Bro doesn't have, with only calories in it.</summary>
    private static object Estimate(string name, decimal kcal) => new { name, kcal, proteinG = 0, carbsG = 0, fatG = 0 };

    private static (string Name, object? Value) TheMeal(JsonElement answer) => ("meal", Date(answer.GetProperty("meal"), "id"));

    private static (string Name, object? Value) InsteadOf((string Name, object? Value) meal) => ("insteadOf", meal.Value);

    private static async Task<string> StateOf(McpClient ai, string tool, (string Name, object? Value) meal)
    {
        var answer = await Ask(ai, tool, meal);
        return $"{Date(answer, "state")} {Date(answer, "says")}";
    }

    private static List<string> Shown(JsonElement meal) =>
    [
        .. meal.GetProperty("foods").EnumerateArray().Select(food => string.Join(" ", new[]
        {
            Date(food, "name"), food.GetProperty("amount").GetRawText(), Date(food, "unit"), food.GetProperty("kcal").GetRawText(), food.GetProperty("proteinG").GetRawText(),
            food.GetProperty("carbsG").GetRawText(), food.GetProperty("fatG").GetRawText(), food.TryGetProperty("guessed", out _) ? "guessed" : null,
            food.TryGetProperty("from", out var from) ? from.GetString() : null, food.TryGetProperty("leftOut", out _) ? "left out" : null,
        }.Where(part => part is not null))),
    ];

    /// <summary>What counts in this person's log, by time and then name.</summary>
    private async Task<List<string>> InLog(string user)
    {
        List<LogEntry> entries = [];
        await Db(async db => entries = await db.LogEntries.Where(entry => entry.UserId == user && entry.DeletedAt == null).ToListAsync());
        return [.. entries.Select(entry => FormattableString.Invariant($"{entry.LocalDate:dd} {entry.LoggedAt:HH:mm} {entry.Name} {entry.Amount:0.##} {entry.Unit} {entry.Kcal:0.##}")).Order()];
    }

    private async Task<Guid> EntryId(string user, string name)
    {
        Guid id = default;
        await Db(async db => id = await db.LogEntries.Where(entry => entry.UserId == user && entry.Name == name && entry.DeletedAt == null).Select(entry => entry.Id).SingleAsync());
        return id;
    }

    /// <summary>Makes it so this person set up Gym Bro earlier, and can log from that day on.</summary>
    private async Task Since(string user, int day) => await Db(async db =>
    {
        (await db.Profiles.SingleAsync(row => row.UserId == user)).CreatedAt = Dec(day).ToDateTime(default, DateTimeKind.Utc);
        await db.SaveChangesAsync();
    });
}
