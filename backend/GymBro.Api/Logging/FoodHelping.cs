using GymBro.Api.Data;

namespace GymBro.Api.Logging;

/// <summary>An amount of a food, in a unit it can be logged in.</summary>
public readonly record struct FoodAmount(decimal Amount, string Unit);

/// <summary>
/// How much of a food it is when nobody says: what this person had last, else the food's own helping. The app starts a
/// food on the same one (`amountForRecent` in lib/foodSheet.ts).
/// </summary>
public static class FoodHelping
{
    /// <summary>A bigger piece is a whole thing (a melon, a loaf), not a helping. `START_PIECE_MAX` in the app.</summary>
    public const decimal LargestPiece = 500m;

    private const decimal Weighed = 100m;

    /// <param name="servings">What this person added to the food, by name.</param>
    /// <param name="last">Their latest log of it.</param>
    public static FoodAmount Usual(Food food, IReadOnlyList<UserServing> servings, LogEntry? last) =>
        last is not null && StillFits(food, servings, last) ? new FoodAmount(last.Amount, last.Unit) : Start(food, servings);

    private static bool StillFits(Food food, IReadOnlyList<UserServing> servings, LogEntry last)
    {
        var own = servings.FirstOrDefault(serving => string.Equals(serving.Name, last.Unit, StringComparison.OrdinalIgnoreCase));
        return LogEntryRules.Snapshot(food, last.Amount, last.Unit, own?.Grams).Error is null;
    }

    private static FoodAmount Start(Food food, IReadOnlyList<UserServing> servings)
    {
        switch (food.NutrientBasis)
        {
            case NutrientBases.PerServing:
                return new FoodAmount(1, "serving");
            case NutrientBases.Unconfirmed:
                return new FoodAmount(Weighed, "g");
        }

        var piece = food.PieceQuantity is > 0 and <= LargestPiece ? food.PieceQuantity : null;
        if (food.Basis == "ml")
        {
            // A drink is only logged in ml, so its serving is said as the ml in it.
            return new FoodAmount((food.ServingQuantity is > 0 ? food.ServingQuantity : piece) ?? food.UsualQuantity ?? Weighed, "ml");
        }

        return servings is [var own, ..] ? new FoodAmount(1, own.Name)
            : food.ServingQuantity is > 0 ? new FoodAmount(1, "serving")
            : piece is not null ? new FoodAmount(1, "piece")
            : new FoodAmount(food.UsualQuantity ?? Weighed, "g");
    }
}
