using GymBro.Api.Data;
using GymBro.Api.Describe;
using GymBro.Api.Endpoints;
using GymBro.Api.Foods;
using GymBro.Api.Logging;
using GymBro.Api.Profiles;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol;

namespace GymBro.Api.Ai;

public sealed record AiFoodSearchAnswer(IReadOnlyList<AiFoodFound> Searches) : AiAnswer;

/// <summary>What one search found, the likeliest first.</summary>
public sealed record AiFoodFound(string Search, IReadOnlyList<AiFoodMatch> Matches);

/// <param name="Id">What prepare_meal takes (<see cref="AiFoodId"/>).</param>
/// <param name="Yours">A food or a recipe this person made.</param>
/// <param name="Per">What the numbers are for: 100 g, 100 ml, or one serving or portion.</param>
/// <param name="Usual">The helping it is when they don't say how much.</param>
public sealed record AiFoodMatch(
    string Id,
    string Name,
    string? Brand,
    bool? Yours,
    string Per,
    decimal Kcal,
    decimal ProteinG,
    decimal CarbsG,
    decimal FatG,
    IReadOnlyList<AiFoodUnit> Units,
    FoodAmount Usual,
    DateOnly? LastLogged);

public sealed record AiFoodUnit(string Unit, decimal? Grams);

/// <summary>Finding foods for a connected AI to log: this person's own foods and recipes, and the food tables (README → Connected AIs).</summary>
public static class AiFoodSearch
{
    public static async Task<AiFoodSearchAnswer> FindAsync(AppDbContext db, AiPerson person, IReadOnlyList<string> searches, CancellationToken cancellationToken)
    {
        if (searches.Count is 0 or > AiLimits.SearchesAtOnce)
        {
            throw new McpException($"Give from 1 to {AiLimits.SearchesAtOnce} searches at once, one for each food.");
        }

        foreach (var search in searches)
        {
            if (FoodCatalog.ValidateQuery(search) is { } wrong)
            {
                throw new McpException($"“{search}”: {wrong}");
            }
        }

        var home = await FoodCountries.HomeAsync(db, person.UserId, cancellationToken);
        var recipes = await db.Recipes.AsNoTracking()
            .Where(recipe => recipe.UserId == person.UserId && recipe.RetiredAt == null)
            .OrderBy(recipe => recipe.Name).ThenBy(recipe => recipe.Id)
            .ToListAsync(cancellationToken);
        var found = new List<(string Search, IReadOnlyList<Recipe> Recipes, IReadOnlyList<Food> Foods)>();
        foreach (var search in searches)
        {
            var words = FoodAliasCatalogue.Normalize(search).Split(' ', StringSplitOptions.RemoveEmptyEntries);
            var hits = MealDescriber.HomeOnlyWhenFound(await FoodCatalog.SearchRankedAsync(db, person.UserId, search, home, cancellationToken));
            found.Add((
                search,
                [.. recipes.Where(recipe => words.All(FoodAliasCatalogue.Normalize(recipe.Name).Contains)).Take(AiLimits.MatchesShown)],
                [.. hits.Select(hit => hit.Food)]));
        }

        var ids = found.SelectMany(item => item.Foods).Select(food => food.Id).Distinct().ToArray();
        var logs = await FoodCatalog.LastLogsAsync(db, person.UserId, ids, cancellationToken);
        var servings = await ServingEndpoints.ForFoods(db, person.UserId, ids, cancellationToken);
        return person.Sign(new AiFoodSearchAnswer(
        [
            .. from item in found
               // What they made or had before is likelier than a food of that name they never logged.
               let foods = item.Foods.OrderBy(food => food.UserId == person.UserId ? 0 : logs.Contains(food.Id) ? 1 : 2)
               select new AiFoodFound(
                   item.Search,
                   [
                       .. item.Recipes.Select(Match)
                           .Concat(foods.Select(food => Match(food, home, servings.GetValueOrDefault(food.Id) ?? [], logs[food.Id].FirstOrDefault(), person.UserId)))
                           .Take(AiLimits.MatchesShown),
                   ]),
        ]));
    }

    private static AiFoodMatch Match(Food food, string home, IReadOnlyList<UserServing> servings, LogEntry? last, string userId)
    {
        var units = AiFoodUnits.Of(food, servings);
        var usual = FoodHelping.Usual(food, servings, last);
        return new AiFoodMatch(
            new AiFoodId(AiFoodId.Food, food.Id).ToString(),
            FoodSources.DisplayName(food, home),
            food.Brand,
            food.UserId == userId ? true : null,
            food.NutrientBasis == NutrientBases.PerServing ? units[0].Name : food.Basis == "ml" ? "100 ml" : "100 g",
            AiFood.Round(food.KcalPer100, 0), AiFood.Round(food.ProteinPer100, 1), AiFood.Round(food.CarbsPer100, 1), AiFood.Round(food.FatPer100, 1),
            [.. units.Take(AiLimits.UnitsShown).Select(unit => new AiFoodUnit(unit.Name, unit is { Key: not "g", Grams: { } grams } ? AiFood.Bare(grams) : null))],
            new FoodAmount(AiFood.Bare(usual.Amount), AiFoodUnits.Find(units, usual.Unit)!.Name),
            last?.LocalDate);
    }

    private static AiFoodMatch Match(Recipe recipe)
    {
        var portion = RecipeRules.PerPortion(new RecipeRules.Totals(recipe.Kcal, recipe.Protein, recipe.Fat, recipe.Carbs, null, null, null, null), recipe.Portions);
        return new AiFoodMatch(
            new AiFoodId(AiFoodId.Recipe, recipe.Id).ToString(),
            recipe.Name,
            null,
            true,
            RecipeRules.PortionUnit,
            AiFood.Round(portion.Kcal, 0), AiFood.Round(portion.Protein, 1), AiFood.Round(portion.Carbs, 1), AiFood.Round(portion.Fat, 1),
            recipe.FinishedGrams is > 0 and var whole
                ? [new AiFoodUnit(RecipeRules.PortionUnit, AiFood.Round(whole / recipe.Portions, 0)), new AiFoodUnit("g", null)]
                : [new AiFoodUnit(RecipeRules.PortionUnit, null)],
            new FoodAmount(1, RecipeRules.PortionUnit),
            null);
    }
}

/// <summary>What an AI calls a food to log: a food, a recipe, or something in the log already, for the same again.</summary>
public readonly record struct AiFoodId(string Kind, Guid Id)
{
    public const string Food = "food";

    public const string Recipe = "recipe";

    public const string Entry = "entry";

    public override string ToString() => $"{Kind}:{Id}";

    public static AiFoodId? Read(string text) =>
        text.Trim().Split(':') is [Food or Recipe or Entry, _] parts && Guid.TryParse(parts[1], out var id) ? new AiFoodId(parts[0], id) : null;
}
