using GymBro.Api.Data;
using GymBro.Api.Foods;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Logging;

/// <summary>
/// The icon of each log entry: its food's, its recipe's, or else what its own name gives. Read from the food and
/// recipe as they are now, retired ones too, so a changed pick shows on past days.
/// </summary>
public static class EntryIcons
{
    /// <summary>By entry id, with one query for all the foods and one for all the recipes.</summary>
    public static async Task<IReadOnlyDictionary<Guid, string>> LoadAsync(
        AppDbContext db,
        string userId,
        IReadOnlyList<LogEntry> entries,
        CancellationToken cancellationToken)
    {
        var foodIds = entries.Where(entry => entry.FoodId is not null).Select(entry => entry.FoodId!.Value).Distinct().ToList();
        var foods = foodIds.Count == 0
            ? []
            : await db.Foods.AsNoTracking()
                .Where(food => foodIds.Contains(food.Id) && (food.UserId == null || food.UserId == userId))
                .Select(food => new { food.Id, food.Icon, food.NameEn, food.Name })
                .ToDictionaryAsync(food => food.Id, food => FoodIcons.ForFood(food.Icon, food.NameEn, food.Name), cancellationToken);

        var recipeIds = entries.Select(RecipeId).OfType<Guid>().Distinct().ToList();
        var recipes = recipeIds.Count == 0
            ? []
            : await db.Recipes.AsNoTracking()
                .Where(recipe => recipe.UserId == userId && recipeIds.Contains(recipe.Id))
                .Select(recipe => new { recipe.Id, recipe.Icon, recipe.Name })
                .ToDictionaryAsync(recipe => recipe.Id, recipe => FoodIcons.ForRecipe(recipe.Icon, recipe.Name), cancellationToken);

        var icons = new Dictionary<Guid, string>();
        foreach (var entry in entries)
        {
            icons[entry.Id] = entry.FoodId is Guid foodId && foods.TryGetValue(foodId, out var food) ? food
                : RecipeId(entry) is Guid recipeId && recipes.TryGetValue(recipeId, out var recipe) ? recipe
                : FoodIcons.ForName(entry.Name);
        }

        return icons;
    }

    private static Guid? RecipeId(LogEntry entry) =>
        entry.Source == RecipeRules.Source && Guid.TryParse(entry.SourceId, out var id) ? id : null;
}
