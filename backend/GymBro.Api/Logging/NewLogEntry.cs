using GymBro.Api.Data;
using GymBro.Api.Foods;

namespace GymBro.Api.Logging;

/// <summary>Where a new entry goes: whose log, which day and time, and the key that keeps it from being added twice.</summary>
public sealed record EntryPlace(
    string UserId,
    DateOnly LocalDate,
    TimeOnly Time,
    string TimeZone,
    string IdempotencyKey,
    Guid? GroupId = null);

/// <summary>A new entry that isn't added yet, or why there can't be one.</summary>
public readonly record struct MadeEntry(LogEntry? Entry, string? Error)
{
    public static MadeEntry Fail(string error) => new(null, error);

    public static implicit operator MadeEntry(LogEntry entry) => new(entry, null);
}

/// <summary>Makes a log entry of a food, of a recipe, of numbers alone, or of another entry. It adds nothing itself.</summary>
public static class NewLogEntry
{
    public const int NameMax = 300;

    /// <param name="name">What the food is called where this person is (<see cref="FoodSources.DisplayName"/>).</param>
    /// <param name="ownGramsEach">One's weight when <paramref name="unit"/> is a serving this person added to the food.</param>
    public static MadeEntry OfFood(EntryPlace place, Food food, string name, decimal amount, string unit, decimal? ownGramsEach)
    {
        var taken = LogEntryRules.Snapshot(food, amount, unit, ownGramsEach);
        if (taken.Error is not null)
        {
            return MadeEntry.Fail(taken.Error);
        }

        var entry = At(place);
        entry.FoodId = food.Id;
        entry.FoodOwnerKey = food.UserId ?? Food.CatalogueOwnerKey;
        entry.Source = food.Source;
        entry.SourceId = food.SourceId;
        entry.Grams = taken.Grams;
        entry.Name = name.Length <= NameMax ? name : name[..NameMax];
        entry.Amount = amount;
        entry.Unit = taken.Unit;
        entry.Kcal = taken.Kcal;
        entry.Protein = taken.Protein;
        entry.Fat = taken.Fat;
        entry.Carbs = taken.Carbs;
        entry.SaturatedFat = taken.SaturatedFat;
        entry.Sugars = taken.Sugars;
        entry.Fiber = taken.Fiber;
        entry.Salt = taken.Salt;
        NutrientPanel.ScaleOnto(entry, food, taken.Factor);
        return entry;
    }

    public static MadeEntry OfRecipe(EntryPlace place, Recipe recipe, decimal amount, RecipeRules.LogMode mode)
    {
        var scaled = RecipeRules.ScaleLog(
            new RecipeRules.Totals(recipe.Kcal, recipe.Protein, recipe.Fat, recipe.Carbs, recipe.SaturatedFat, recipe.Sugars, recipe.Fiber, recipe.Salt),
            recipe.Portions,
            recipe.FinishedGrams,
            amount,
            mode);
        if (scaled.Error is not null)
        {
            return MadeEntry.Fail(scaled.Error);
        }

        var entry = At(place);
        entry.Source = RecipeRules.Source;
        entry.SourceId = recipe.Id.ToString("D");
        entry.Grams = scaled.Grams;
        entry.Name = recipe.Name;
        entry.Amount = scaled.Amount;
        entry.Unit = scaled.Unit;
        entry.Kcal = scaled.Nutrients.Kcal;
        entry.Protein = scaled.Nutrients.Protein;
        entry.Fat = scaled.Nutrients.Fat;
        entry.Carbs = scaled.Nutrients.Carbs;
        entry.SaturatedFat = scaled.Nutrients.SaturatedFat;
        entry.Sugars = scaled.Nutrients.Sugars;
        entry.Fiber = scaled.Nutrients.Fiber;
        entry.Salt = scaled.Nutrients.Salt;
        NutrientPanel.ScaleOnto(entry, recipe, scaled.Factor);
        return entry;
    }

    /// <summary>A quick add: a name and its numbers, with no food behind them and so no weight.</summary>
    public static LogEntry OfNumbers(EntryPlace place, string name, decimal amount, string unit, decimal kcal, decimal protein, decimal fat, decimal carbs)
    {
        var entry = At(place);
        entry.Source = LogEntryRules.QuickSource;
        entry.Name = name;
        entry.Amount = amount;
        entry.Unit = unit;
        entry.Kcal = kcal;
        entry.Protein = protein;
        entry.Fat = fat;
        entry.Carbs = carbs;
        return entry;
    }

    /// <summary>The same again: exactly what <paramref name="source"/> stored, whatever its food or recipe says now.</summary>
    public static LogEntry Copy(EntryPlace place, LogEntry source)
    {
        var entry = At(place);
        entry.FoodId = source.FoodId;
        entry.FoodOwnerKey = source.FoodOwnerKey;
        entry.Source = source.Source;
        entry.SourceId = source.SourceId;
        entry.Grams = source.Grams;
        entry.Name = source.Name;
        entry.Amount = source.Amount;
        entry.Unit = source.Unit;
        entry.Kcal = source.Kcal;
        entry.Protein = source.Protein;
        entry.Fat = source.Fat;
        entry.Carbs = source.Carbs;
        entry.SaturatedFat = source.SaturatedFat;
        entry.Sugars = source.Sugars;
        entry.Fiber = source.Fiber;
        entry.Salt = source.Salt;
        NutrientPanel.Copy(entry, source);
        return entry;
    }

    private static LogEntry At(EntryPlace place) => new()
    {
        Id = LogEntryIds.Next(),
        UserId = place.UserId,
        LocalDate = place.LocalDate,
        LoggedAt = LogEntryRules.LocalTimestamp(place.LocalDate, place.Time),
        TimeZone = place.TimeZone.Trim(),
        GroupId = place.GroupId,
        FoodOwnerKey = Food.CatalogueOwnerKey,
        IdempotencyKey = place.IdempotencyKey,
    };
}
