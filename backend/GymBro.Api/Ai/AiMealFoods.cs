using System.ComponentModel;
using GymBro.Api.Data;
using GymBro.Api.Endpoints;
using GymBro.Api.Foods;
using GymBro.Api.Logging;
using GymBro.Api.Profiles;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol;

namespace GymBro.Api.Ai;

/// <summary>One food of a meal, as the AI says it. A kept one has its amount and unit filled in.</summary>
public sealed record AiMealFoodAsk(
    [property: Description("The food's `id` from find_foods. Or one from get_food, for the same again as it was logged. Leave it out only for your own estimate. With `insteadOf`, a food that stays as it was needs only this, or its `name` for your own estimate. One they left out stays out, unless you give its `amount`.")] string? Id = null,
    [property: Description("Only for your own estimate: what to call it.")] string? Name = null,
    [property: Description("How much, in `unit`. Leave both out when they didn't say and you can't tell: it's their usual helping then.")] decimal? Amount = null,
    [property: Description("One of the food's own units. For your own estimate: g, ml, serving, piece, or a short word like slice.")] string? Unit = null,
    [property: Description("True when you judged the amount yourself, as from a photo.")] bool? Guessed = null,
    [property: Description("Only for your own estimate: the calories in the whole amount.")] decimal? Kcal = null,
    [property: Description("Only for your own estimate, like `kcal`.")] decimal? ProteinG = null,
    [property: Description("Only for your own estimate, like `kcal`.")] decimal? CarbsG = null,
    [property: Description("Only for your own estimate, like `kcal`.")] decimal? FatG = null,
    [property: Description("True when those numbers are printed on a menu or a label, and not your own estimate.")] bool? FromMenu = null)
{
    /// <summary>Whether it only says which food, and nothing of how much.</summary>
    public bool OnlyNamed => Amount is null && Unit is null && !HasNumbers;

    public bool HasNumbers => (Kcal ?? ProteinG ?? CarbsG ?? FatG) is not null;

    /// <summary>The same food in another amount, which the person chose.</summary>
    public AiMealFoodAsk In(decimal amount)
    {
        var factor = amount / Amount!.Value;
        return this with { Amount = amount, Guessed = null, Kcal = Kcal * factor, ProteinG = ProteinG * factor, CarbsG = CarbsG * factor, FatG = FatG * factor };
    }
}

/// <summary>A food of a meal as it's shown, with the numbers it's logged with.</summary>
/// <param name="Guessed">The amount wasn't said.</param>
/// <param name="From">Where the numbers are from when it isn't Gym Bro: `estimate` or `menu`.</param>
/// <param name="LeftOut">The person took it out on the card. Its amount is the one it had.</param>
public sealed record AiMealFood(
    string? Id,
    string Name,
    string Icon,
    decimal Amount,
    string Unit,
    decimal? Grams,
    decimal Kcal,
    decimal ProteinG,
    decimal CarbsG,
    decimal FatG,
    bool? Guessed,
    string? From,
    bool? LeftOut = null)
{
    /// <summary>It with its amount and where that's from, as the card has them: "Chicken breast (150 g, guessed)".</summary>
    public string InWords(string? showFoodIn)
    {
        var amount = LogEntryRules.NormalizeUnit(Unit) is "g" or "ml" ? FoodUnits.Text(Amount, Unit, showFoodIn ?? Units.Grams) : $"{FoodUnits.Number(Amount)} × {AiQuestion.Short(Unit)}";
        return $"{AiQuestion.Short(Name)} ({string.Join(", ", new[] { amount, From ?? (Guessed == true ? "guessed" : null) }.OfType<string>())})";
    }
}

/// <summary>A food of a meal: what was said, and what that comes to.</summary>
public sealed record AiMealLine(AiMealFoodAsk Asked, AiMealFood Shown);

/// <summary>A food that was there when the AI found it isn't in Gym Bro any more, or not in that unit.</summary>
public sealed class AiFoodGone(string message) : McpException(message);

/// <summary>Works out what the AI said into log entries, the same way each time (README → Connected AIs).</summary>
public static class AiMealFoods
{
    private const string Estimate = "estimate";

    private const string Menu = "menu";

    /// <summary>A food worked out: what was said with nothing left open, and the entry it makes.</summary>
    private sealed record Made(AiMealFoodAsk Asked, LogEntry Entry, string? From = null);

    private sealed record Sources(
        string Home,
        IReadOnlyDictionary<Guid, Food> Foods,
        IReadOnlyDictionary<Guid, List<UserServing>> Servings,
        ILookup<Guid, LogEntry> Logs,
        IReadOnlyDictionary<Guid, Recipe> Recipes,
        IReadOnlyDictionary<Guid, LogEntry> Entries);

    /// <summary>Each food with the entry it makes at <paramref name="at"/>, in the order said. Nothing is added to the log here.</summary>
    public static async Task<IReadOnlyList<(AiMealLine Line, LogEntry Entry)>> MakeAsync(
        AppDbContext db, IReadOnlyList<AiMealFoodAsk> asks, EntryPlace at, CancellationToken cancellationToken)
    {
        EntryPlace Place() => at with { IdempotencyKey = $"ai:{Guid.NewGuid():N}" };
        var ids = asks.Select(IdOf).ToList();
        var sources = await LoadAsync(db, [.. ids.OfType<AiFoodId>()], at.UserId, cancellationToken);
        var made = asks.Zip(ids, (ask, id) => id switch
        {
            null => OfNumbers(ask, Place()),
            not null when ask.HasNumbers => throw new McpException("Give a food's own numbers only without an `id`. With one, they come from Gym Bro."),
            { Kind: AiFoodId.Food, Id: var food } => OfFood(ask, sources.Foods.GetValueOrDefault(food) ?? throw Gone(ask), sources, Place()),
            { Kind: AiFoodId.Recipe, Id: var recipe } => OfRecipe(ask, sources.Recipes.GetValueOrDefault(recipe) ?? throw Gone(ask), Place()),
            { Id: var entry } => OfEntry(ask, sources.Entries.GetValueOrDefault(entry) ?? throw Gone(ask), Place()),
        }).ToList();
        var icons = await EntryIcons.LoadAsync(db, at.UserId, [.. made.Select(item => item.Entry)], cancellationToken);
        return [.. made.Select(item => (new AiMealLine(item.Asked, Shown(item, icons[item.Entry.Id])), item.Entry))];
    }

    private const string FindIt = "Look it up with find_foods.";

    private static AiFoodId? IdOf(AiMealFoodAsk ask) =>
        ask.Id is null ? null : AiFoodId.Read(ask.Id) ?? throw new McpException($"`{ask.Id}` isn't a food's `id`. {FindIt}");

    private static AiFoodGone Gone(AiMealFoodAsk ask) => new($"`{ask.Id}` isn't in Gym Bro any more. {FindIt}");

    private static async Task<Sources> LoadAsync(AppDbContext db, IReadOnlyList<AiFoodId> ids, string userId, CancellationToken cancellationToken)
    {
        Guid[] Of(string kind) => [.. ids.Where(id => id.Kind == kind).Select(id => id.Id).Distinct()];
        var foods = Of(AiFoodId.Food);
        var recipes = Of(AiFoodId.Recipe);
        var entries = Of(AiFoodId.Entry);
        return new Sources(
            await FoodCountries.HomeAsync(db, userId, cancellationToken),
            await FoodCatalog.Visible(db.Foods.AsNoTracking(), userId).Where(food => foods.Contains(food.Id)).ToDictionaryAsync(food => food.Id, cancellationToken),
            await ServingEndpoints.ForFoods(db, userId, foods, cancellationToken),
            await FoodCatalog.LastLogsAsync(db, userId, foods, cancellationToken),
            await db.Recipes.AsNoTracking().Where(recipe => recipe.UserId == userId && recipe.RetiredAt == null && recipes.Contains(recipe.Id)).ToDictionaryAsync(recipe => recipe.Id, cancellationToken),
            // One taken out of the log since still says what it was. A meal that corrects another can be made of its foods.
            await db.LogEntries.AsNoTracking().Where(entry => entry.UserId == userId && entries.Contains(entry.Id)).ToDictionaryAsync(entry => entry.Id, cancellationToken));
    }

    private static Made OfFood(AiMealFoodAsk ask, Food food, Sources sources, EntryPlace place)
    {
        var servings = sources.Servings.GetValueOrDefault(food.Id) ?? [];
        var name = FoodSources.DisplayName(food, sources.Home);
        var units = AiFoodUnits.Of(food, servings);
        var (amount, unit, guessed) = AmountOf(ask, name, units, FoodHelping.Usual(food, servings, sources.Logs[food.Id].FirstOrDefault()));
        // A measure's weight could be fine where its count isn't: a thousand teaspoons.
        if (unit.AsGrams && LogEntryRules.RejectAmount(amount, "serving") is { } wrong)
        {
            throw new McpException($"{name}: {wrong}");
        }

        var made = unit.AsGrams
            ? NewLogEntry.OfFood(place, food, name, LogEntryRules.Round2(amount * unit.Grams!.Value), "g", null)
            : NewLogEntry.OfFood(place, food, name, amount, unit.Key, unit.OwnGrams);
        return new Made(ask with { Amount = amount, Unit = unit.Name, Guessed = guessed ? true : null }, Taken(made, name));
    }

    /// <summary>What was said, or their usual helping where it wasn't.</summary>
    private static (decimal Amount, AiUnit Unit, bool Guessed) AmountOf(AiMealFoodAsk ask, string name, IReadOnlyList<AiUnit> units, FoodAmount usual)
    {
        var known = $"Its units: {string.Join(", ", units.Select(unit => unit.Name))}.";
        var said = ask.Unit is null ? null : AiFoodUnits.Find(units, ask.Unit) ?? throw new AiFoodGone($"{name} can't be logged in “{ask.Unit}”. {known}");
        return (ask.Amount, said) switch
        {
            ({ } amount, { } unit) => (amount, unit, ask.Guessed == true),
            ({ }, null) => throw new McpException($"Say the `unit` of {name}'s `amount`. {known}"),
            // "A glass of milk" says how much. Rice in grams doesn't.
            (null, { Key: not ("g" or "ml") } unit) => (1, unit, ask.Guessed == true),
            _ => (usual.Amount, AiFoodUnits.Kept(units, usual), true),
        };
    }

    private static Made OfRecipe(AiMealFoodAsk ask, Recipe recipe, EntryPlace place)
    {
        var unit = ask.Unit ?? RecipeRules.PortionUnit;
        if (!RecipeRules.TryLogUnit(unit, out var mode))
        {
            throw new McpException($"{recipe.Name} can't be logged in “{unit}”. {RecipeRules.NeedUnit}");
        }

        if (mode == RecipeRules.LogMode.Grams && recipe.FinishedGrams is not > 0)
        {
            throw new AiFoodGone($"{recipe.Name}: {RecipeRules.NoFinishedWeight}");
        }

        if (ask.Amount is null && mode == RecipeRules.LogMode.Grams)
        {
            throw new McpException($"Say how many grams of {recipe.Name}, or leave out the `unit` for a portion.");
        }

        var entry = Taken(NewLogEntry.OfRecipe(place, recipe, ask.Amount ?? 1, mode), recipe.Name);
        var guessed = ask.Guessed == true || (ask.Amount is null && ask.Unit is null);
        return new Made(ask with { Amount = entry.Amount, Unit = entry.Unit, Guessed = guessed ? true : null }, entry);
    }

    /// <summary>The same again: what was logged, whatever its food says now.</summary>
    private static Made OfEntry(AiMealFoodAsk ask, LogEntry source, EntryPlace place)
    {
        var entry = NewLogEntry.Copy(place, source);
        if (ask.Amount is { } amount && (amount != source.Amount || ask.Unit is not null))
        {
            var unit = ask.Unit ?? source.Unit;
            var scaled = LogEntryRules.ScaleStored(source, amount, unit);
            if (scaled.Error is not null)
            {
                throw new McpException($"{source.Name}: {scaled.Error} It was logged as {source.Amount:0.##} {source.Unit}.");
            }

            entry.Amount = amount;
            entry.Unit = LogEntryRules.CanonicalUnit(unit)!;
            entry.Grams = scaled.Grams;
            entry.Kcal = scaled.Kcal;
            entry.Protein = scaled.Protein;
            entry.Fat = scaled.Fat;
            entry.Carbs = scaled.Carbs;
            entry.SaturatedFat = scaled.SaturatedFat;
            entry.Sugars = scaled.Sugars;
            entry.Fiber = scaled.Fiber;
            entry.Salt = scaled.Salt;
            NutrientPanel.ScaleExisting(entry, scaled.Factor);
        }

        return new Made(ask with { Amount = entry.Amount, Unit = entry.Unit }, entry);
    }

    private static Made OfNumbers(AiMealFoodAsk ask, EntryPlace place)
    {
        var name = LogEntryRules.Collapse(ask.Name);
        if (name.Length is 0 or > NewLogEntry.NameMax)
        {
            throw new McpException($"A food needs its `id`. {FindIt} For your own estimate, give it a short `name`.");
        }

        if (ask is not { Kcal: { } kcal, ProteinG: { } protein, CarbsG: { } carbs, FatG: { } fat })
        {
            throw new McpException($"{name} has no `id`, so give your own estimate of all of `kcal`, `proteinG`, `carbsG` and `fatG` for the whole amount. Or look it up with find_foods.");
        }

        var amount = ask.Amount ?? 1;
        var unit = LogEntryRules.CanonicalUnit(ask.Unit ?? "serving")
            ?? throw new McpException($"{name}: “{ask.Unit}” is too long for a unit. Use g, ml, serving, piece, or a short word like slice.");
        if ((LogEntryRules.RejectAmount(amount, unit) ?? LogEntryRules.RejectNutrients(kcal, protein, fat, carbs)) is { } wrong)
        {
            throw new McpException($"{name}: {wrong}");
        }

        var entry = NewLogEntry.OfNumbers(
            place, name, amount, unit, LogEntryRules.Round2(kcal), LogEntryRules.Round2(protein), LogEntryRules.Round2(fat), LogEntryRules.Round2(carbs));
        return new Made(ask with { Name = name, Amount = amount, Unit = unit }, entry, ask.FromMenu == true ? Menu : Estimate);
    }

    private static LogEntry Taken(MadeEntry made, string name) => made.Entry ?? throw new McpException($"{name}: {made.Error}");

    private static AiMealFood Shown(Made made, string icon) => new(
        made.Asked.Id, made.Entry.Name, icon, AiFood.Bare(made.Asked.Amount!.Value), made.Asked.Unit!, made.Entry.Grams is { } grams ? AiFood.Bare(grams) : null,
        AiFood.Bare(made.Entry.Kcal), AiFood.Bare(made.Entry.Protein), AiFood.Bare(made.Entry.Carbs), AiFood.Bare(made.Entry.Fat), made.Asked.Guessed, made.From);
}
