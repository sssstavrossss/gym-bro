using GymBro.Api.Data;
using GymBro.Api.Describe;
using GymBro.Api.Logging;

namespace GymBro.Api.Ai;

/// <summary>A unit a food can be logged in, under the name an AI says it by.</summary>
/// <param name="AsGrams">A measure from the food table, which is logged as its weight.</param>
/// <param name="OwnGrams">One's weight, when it's a serving this person added to the food.</param>
public sealed record AiUnit(string Name, string Key, decimal? Grams, bool AsGrams, decimal? OwnGrams);

/// <summary>The units of a food by name: g, ml, and words like slice or portion.</summary>
public static class AiFoodUnits
{
    public static IReadOnlyList<AiUnit> Of(Food food, IReadOnlyList<UserServing> servings)
    {
        var units = new List<AiUnit>();
        foreach (var unit in MealDescriber.Units(food, servings))
        {
            // The food table can call two sizes the same. The weight tells them apart.
            var name = units.Any(other => Same(other.Name, unit.Label)) ? $"{unit.Label} ({unit.Grams:0.##} g)" : unit.Label;
            var own = !unit.AsGrams && servings.Any(serving => serving.Name == unit.Unit);
            units.Add(new AiUnit(name, unit.Unit, unit.Grams, unit.AsGrams, own ? unit.Grams : null));
        }

        return units;
    }

    public static AiUnit? Find(IReadOnlyList<AiUnit> units, string said)
    {
        var word = said.Trim();
        return Called(word) ?? (word.EndsWith('s') ? Called(word[..^1]) : null);

        AiUnit? Called(string name) => units.FirstOrDefault(unit => Same(unit.Name, name)) ?? units.FirstOrDefault(unit => Same(unit.Key, name));
    }

    /// <summary>The unit of an amount the app keeps. Two units can share a name, as their own "portion" and the food's.</summary>
    public static AiUnit Kept(IReadOnlyList<AiUnit> units, FoodAmount amount) => units.First(unit => Same(unit.Key, amount.Unit));

    private static bool Same(string one, string other) => string.Equals(one, other, StringComparison.OrdinalIgnoreCase);
}
