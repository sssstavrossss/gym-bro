using System.Security.Claims;
using GymBro.Api.Data;
using GymBro.Api.Foods;
using GymBro.Api.Profiles;
using GymBro.Api.Users;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Endpoints;

public sealed class BasisConfirmationRequest
{
    public string? Basis { get; set; }
}

public sealed class CustomFoodRequest
{
    public string? Name { get; set; }

    public string? Brand { get; set; }

    public decimal KcalPer100 { get; set; }

    public decimal ProteinPer100 { get; set; }

    public decimal FatPer100 { get; set; }

    public decimal CarbsPer100 { get; set; }

    public decimal? SaturatedFatPer100 { get; set; }

    public decimal? SugarsPer100 { get; set; }

    public decimal? FiberPer100 { get; set; }

    public decimal? SaltPer100 { get; set; }

    public Dictionary<string, decimal?>? Nutrients { get; set; }

    public string? Basis { get; set; }

    /// <summary><c>per_100</c> (default) or <c>per_serving</c>. Per serving, the nutrient fields are for one serving.</summary>
    public string? NutrientBasis { get; set; }

    public string? Barcode { get; set; }

    public decimal? ServingQuantity { get; set; }

    public string? ServingLabel { get; set; }

    public decimal? PieceQuantity { get; set; }

    public string? PieceLabel { get; set; }

    /// <summary>See <see cref="FoodIcons.TryWrite"/>.</summary>
    public string? Icon { get; set; }
}

public sealed class OffSearchRequest
{
    public string? Query { get; set; }
}

public static class FoodEndpoints
{
    public static RouteGroupBuilder MapFoods(this RouteGroupBuilder api)
    {
        api.MapGet("/foods/search", Search);
        api.MapGet("/foods/recents", Recents);
        api.MapGet("/foods/mine", Mine);
        api.MapGet("/foods/icon", IconForName);
        api.MapPost("/foods/search/open-food-facts", SearchOpenFoodFacts);
        api.MapPost("/foods", Create);
        api.MapGet("/foods/{id:guid}", Get);
        api.MapPost("/foods/{id:guid}/basis", ConfirmBasis);
        api.MapPut("/foods/{id:guid}", Update);
        api.MapDelete("/foods/{id:guid}", Delete);
        api.MapPost("/foods/{id:guid}/restore", Restore);
        api.MapServings();
        api.MapBarcode();
        api.MapGet("/about", About);
        return api;
    }

    private static async Task<IResult> Search(
        ClaimsPrincipal principal,
        string? q,
        AppDbContext db,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var query = (q ?? "").Trim();
        var error = FoodCatalog.ValidateQuery(query);
        if (error is not null)
        {
            return ApiResults.Error(error);
        }

        var userId = Caller.Id(principal);
        var home = await FoodCountries.HomeAsync(db, userId, cancellationToken);
        var (foods, correctedQuery) = await FoodSpelling.SearchAsync(db, userId, query, home, cancellationToken);
        var confirmed = await ConfirmedBases(db, userId, foods, cancellationToken);
        var servings = await ServingEndpoints.ForFoods(db, userId, foods.Select(food => food.Id), cancellationToken);
        return Results.Ok(new
        {
            query,
            foods = foods.Select(food => ToResponse(food, confirmed.GetValueOrDefault(food.Id), servings.GetValueOrDefault(food.Id))).ToList(),
            correctedQuery,
        });
    }

    private static async Task<IResult> SearchOpenFoodFacts(
        ClaimsPrincipal principal,
        OffSearchRequest request,
        AppDbContext db,
        IOpenFoodFactsClient off,
        UsualAmounts usual,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var query = (request.Query ?? "").Trim();
        var error = FoodCatalog.ValidateQuery(query);
        if (error is not null)
        {
            return ApiResults.Error(error);
        }

        var userId = Caller.Id(principal);
        var home = await FoodCountries.HomeAsync(db, userId, cancellationToken);
        var localBefore = await FoodCatalog.SearchAsync(db, userId, query, home, cancellationToken);
        var confirmed = await ConfirmedBases(db, userId, localBefore, cancellationToken);
        var servings = await ServingEndpoints.ForFoods(db, userId, localBefore.Select(food => food.Id), cancellationToken);
        var outcome = await off.SearchAsync(query, cancellationToken);
        IReadOnlyDictionary<string, Food> cached = new Dictionary<string, Food>();
        if (outcome.Status == OffStatus.Ok && outcome.Foods.Count > 0)
        {
            cached = await FoodCatalog.UpsertCatalogAsync(db, outcome.Foods, usual, clock, cancellationToken);
        }

        return Results.Ok(new
        {
            query,
            local = localBefore.Select(food => ToResponse(food, confirmed.GetValueOrDefault(food.Id), servings.GetValueOrDefault(food.Id))).ToList(),
            openFoodFacts = new
            {
                status = outcome.Status switch
                {
                    OffStatus.Ok => "ok",
                    OffStatus.RateLimited => "rate_limited",
                    _ => "unavailable",
                },
                missingKcal = outcome.MissingKcal,
                results = outcome.Foods.Select(food => ToParsedResponse(food, cached.GetValueOrDefault(food.SourceId))).ToList(),
            },
        });
    }

    private static async Task<IResult> Recents(
        ClaimsPrincipal principal,
        AppDbContext db,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        // Read before the logs, so they hold every write up to it (LogRevision).
        var revision = await db.LogRevisions.AsNoTracking()
            .Where(row => row.UserId == userId)
            .Select(row => row.Value)
            .FirstOrDefaultAsync(cancellationToken);
        var foodIds = (await FoodCatalog.RecentFoodIdsAsync(db, userId, cancellationToken)).ToArray();
        if (foodIds.Length == 0)
        {
            return Results.Ok(new { revision, foods = Array.Empty<object>() });
        }

        var logs = await FoodCatalog.LastLogsAsync(db, userId, foodIds, cancellationToken);
        var foods = await FoodCatalog.Visible(db.Foods.AsNoTracking(), userId)
            .Where(food => foodIds.Contains(food.Id))
            .ToListAsync(cancellationToken);
        var confirmed = await ConfirmedBases(db, userId, foods, cancellationToken);
        var servings = await ServingEndpoints.ForFoods(db, userId, foods.Select(food => food.Id), cancellationToken);
        var earlier = await FoodCatalog.EarlierAmountsAsync(db, userId, [.. logs.Select(own => own.First())], cancellationToken);
        var foodById = foods.ToDictionary(food => food.Id);
        var rows = new List<object>();
        foreach (var foodId in foodIds)
        {
            // Deleted since the first query.
            if (!foodById.TryGetValue(foodId, out var food) || logs[foodId].ToList() is not { Count: > 0 } own)
            {
                continue;
            }

            rows.Add(ToRecent(food, own, earlier.GetValueOrDefault(food.Id), confirmed.GetValueOrDefault(food.Id), servings.GetValueOrDefault(food.Id)));
        }

        return Results.Ok(new { revision, foods = rows });
    }

    private static async Task<IResult> Mine(
        ClaimsPrincipal principal,
        AppDbContext db,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var foods = await FoodCatalog.MineAsync(db, userId, cancellationToken);
        var servings = await ServingEndpoints.ForFoods(db, userId, foods.Select(food => food.Id), cancellationToken);
        return Results.Ok(new { foods = foods.Select(food => ToResponse(food, servings: servings.GetValueOrDefault(food.Id))).ToList() });
    }

    /// <summary>What a name alone gives, for the editors to show while the person types.</summary>
    private static IResult IconForName(ClaimsPrincipal principal, string? name)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var typed = name?.Trim() ?? "";
        return Results.Ok(new { food = FoodIcons.ForName(typed), recipe = FoodIcons.ForRecipe(null, typed) });
    }

    private static async Task<IResult> Create(
        ClaimsPrincipal principal,
        CustomFoodRequest request,
        AppDbContext db,
        UserDirectory users,
        UsualAmounts usual,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var error = ValidateCustom(request, upgradingPerServing: false, out var normalized);
        if (error is not null)
        {
            return ApiResults.Error(error);
        }

        await users.UpsertAsync(principal, cancellationToken);
        var userId = Caller.Id(principal);
        var id = Guid.NewGuid();
        var food = new Food
        {
            Id = id,
            UserId = userId,
            Source = "custom",
            SourceId = id.ToString("N"),
            UpdatedAt = clock.GetUtcNow(),
        };
        Apply(food, normalized);
        await usual.SetAsync(db, [food], cancellationToken);
        db.Foods.Add(food);
        await db.SaveChangesAsync(cancellationToken);
        return Results.Json(ToResponse(food), statusCode: StatusCodes.Status201Created);
    }

    private static async Task<IResult> Get(
        ClaimsPrincipal principal,
        Guid id,
        AppDbContext db,
        IOpenFoodFactsClient off,
        UsualAmounts usual,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var food = await FindVisible(db, userId, id, cancellationToken);
        if (food is null)
        {
            return ApiResults.Error("No food with that id.", StatusCodes.Status404NotFound);
        }

        if (food.Source == "off"
            && !string.IsNullOrWhiteSpace(food.SourceId)
            && OpenFoodFactsCredit.NeedsRefresh(food.UpdatedAt, clock.GetUtcNow()))
        {
            var outcome = await off.GetProductAsync(food.SourceId, cancellationToken);
            if (outcome.Status == OffStatus.Ok
                && outcome.Food is { } fresh
                && string.Equals(fresh.SourceId, food.SourceId, StringComparison.Ordinal))
            {
                await FoodCatalog.UpsertCatalogAsync(db, [fresh], usual, clock, cancellationToken);
                food = await FindVisible(db, userId, id, cancellationToken) ?? food;
            }
        }

        var confirmed = await ConfirmedBases(db, userId, [food], cancellationToken);
        var servings = await ServingEndpoints.ForFoods(db, userId, [food.Id], cancellationToken);
        return Results.Ok(ToResponse(food, confirmed.GetValueOrDefault(food.Id), servings.GetValueOrDefault(food.Id)));
    }

    private static async Task<IResult> Update(
        ClaimsPrincipal principal,
        Guid id,
        CustomFoodRequest request,
        AppDbContext db,
        UsualAmounts usual,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var existing = await db.Foods.AsNoTracking().FirstOrDefaultAsync(
            row => row.Id == id && row.UserId == userId && row.Source == "custom" && row.RetiredAt == null,
            cancellationToken);
        if (existing is null)
        {
            return ApiResults.Error("No food with that id.", StatusCodes.Status404NotFound);
        }

        var upgrading = existing.NutrientBasis == NutrientBases.PerServing && request.ServingQuantity is > 0;
        if (upgrading)
        {
            var scaled = ScalePerServingToPer100(request);
            if (scaled.Error is not null)
            {
                return ApiResults.Error(scaled.Error);
            }

            request = scaled.Request;
        }

        var error = ValidateCustom(request, upgrading, out var normalized);
        if (error is not null)
        {
            return ApiResults.Error(error);
        }

        var food = await db.Foods.FirstOrDefaultAsync(
            row => row.Id == id && row.UserId == userId && row.Source == "custom" && row.RetiredAt == null,
            cancellationToken);
        if (food is null)
        {
            return ApiResults.Error("No food with that id.", StatusCodes.Status404NotFound);
        }

        Apply(food, normalized);
        await usual.SetAsync(db, [food], cancellationToken);
        food.UpdatedAt = clock.GetUtcNow();
        await db.SaveChangesAsync(cancellationToken);
        var servings = await ServingEndpoints.ForFoods(db, userId, [food.Id], cancellationToken);
        return Results.Ok(ToResponse(food, servings: servings.GetValueOrDefault(food.Id)));
    }

    private static async Task<IResult> Delete(
        ClaimsPrincipal principal,
        Guid id,
        AppDbContext db,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var food = await db.Foods.FirstOrDefaultAsync(
            row => row.Id == id && row.UserId == userId && row.Source == "custom" && row.RetiredAt == null,
            cancellationToken);
        if (food is null)
        {
            return ApiResults.Error("No food with that id.", StatusCodes.Status404NotFound);
        }

        food.RetiredAt = clock.GetUtcNow();
        food.UpdatedAt = food.RetiredAt.Value;
        await db.SaveChangesAsync(cancellationToken);
        return Results.NoContent();
    }

    /// <summary>Undo for deleting one of your own foods. A food that is not deleted is returned as it is.</summary>
    private static async Task<IResult> Restore(
        ClaimsPrincipal principal,
        Guid id,
        AppDbContext db,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var userId = Caller.Id(principal);
        var food = await db.Foods.FirstOrDefaultAsync(
            row => row.Id == id && row.UserId == userId && row.Source == "custom",
            cancellationToken);
        if (food is null)
        {
            return ApiResults.Error("No food with that id.", StatusCodes.Status404NotFound);
        }

        if (food.RetiredAt is not null)
        {
            food.RetiredAt = null;
            food.UpdatedAt = clock.GetUtcNow();
            await db.SaveChangesAsync(cancellationToken);
        }

        var confirmed = await ConfirmedBases(db, userId, [food], cancellationToken);
        var servings = await ServingEndpoints.ForFoods(db, userId, [food.Id], cancellationToken);
        return Results.Ok(ToResponse(food, confirmed.GetValueOrDefault(food.Id), servings.GetValueOrDefault(food.Id)));
    }

    private static async Task<IResult> About(ClaimsPrincipal principal, AppDbContext db, CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var credits = await db.FoodSourceCredits.AsNoTracking().ToListAsync(cancellationToken);
        var credit = credits.FirstOrDefault(row => row.Source == Matvaretabellen.Source);
        return Results.Ok(new
        {
            matvaretabellen = Matvaretabellen.Citation,
            openFoodFacts = OpenFoodFactsCredit.Citation,
            importedAt = credit?.ImportedAt,
            foodCount = credit?.FoodCount ?? 0,
            // Every imported table, in the registry's order: its name, country and citation.
            sources = FoodSources.All
                .Select(source => (source, credit: credits.FirstOrDefault(row => row.Source == source.Id)))
                .Where(pair => pair.credit is not null)
                .Select(pair => new
                {
                    source = pair.source.Id,
                    name = pair.source.Name,
                    country = pair.source.Country,
                    citation = pair.credit!.Citation,
                    importedAt = pair.credit.ImportedAt,
                    foodCount = pair.credit.FoodCount,
                }),
        });
    }

    private static async Task<Food?> FindVisible(AppDbContext db, string userId, Guid id, CancellationToken cancellationToken) =>
        await FoodCatalog.Visible(db.Foods.AsNoTracking(), userId)
            .FirstOrDefaultAsync(food => food.Id == id, cancellationToken);

    private const int LabelMaxLength = 80;

    private const decimal PerServingKcalMax = 10_000m;

    private const decimal PerServingMacroMax = 1_000m;

    private static string? ValidateCustom(CustomFoodRequest request, bool upgradingPerServing, out CustomFoodRequest normalized)
    {
        normalized = request;
        if (!FoodIcons.TryWrite(request.Icon, null, out _))
        {
            return FoodIcons.UnknownPick;
        }

        if (request.Nutrients is not null)
        {
            foreach (var pair in request.Nutrients)
            {
                if (pair.Value is < 0 or > 100000)
                {
                    return "A nutrient has to be between 0 and 100,000.";
                }
            }
        }

        var name = (request.Name ?? "").Trim();
        if (name.Length is < 1 or > 200)
        {
            return "Give the food a name.";
        }

        var brand = (request.Brand ?? "").Trim();
        if (brand.Length > 80)
        {
            return "Brand should be 80 characters or fewer.";
        }

        var nutrientBasis = (request.NutrientBasis ?? "").Trim().ToLowerInvariant();
        if (nutrientBasis.Length == 0)
        {
            nutrientBasis = NutrientBases.Per100;
        }

        if (nutrientBasis is not (NutrientBases.Per100 or NutrientBases.PerServing))
        {
            return "Choose nutrients per 100 g or per serving.";
        }

        var perServing = nutrientBasis == NutrientBases.PerServing;
        if (perServing)
        {
            if (request.KcalPer100 < 0 || request.KcalPer100 > PerServingKcalMax)
            {
                return "Calories per serving should be between 0 and 10,000.";
            }

            if (request.ProteinPer100 < 0 || request.FatPer100 < 0 || request.CarbsPer100 < 0
                || request.ProteinPer100 > PerServingMacroMax
                || request.FatPer100 > PerServingMacroMax
                || request.CarbsPer100 > PerServingMacroMax)
            {
                return "Protein, fat, and carbs per serving should be between 0 and 1,000 g.";
            }

            if (OutOfRange(request.SaturatedFatPer100, PerServingMacroMax)
                || OutOfRange(request.SugarsPer100, PerServingMacroMax)
                || OutOfRange(request.FiberPer100, PerServingMacroMax)
                || OutOfRange(request.SaltPer100, PerServingMacroMax))
            {
                return "Saturated fat, sugars, fibre, and salt per serving should be between 0 and 1,000 g.";
            }
        }
        else
        {
            if (request.KcalPer100 < 0 || request.KcalPer100 > 1200)
            {
                return "Calories per 100 should be between 0 and 1,200.";
            }

            if (request.ProteinPer100 < 0 || request.FatPer100 < 0 || request.CarbsPer100 < 0
                || request.ProteinPer100 > 100 || request.FatPer100 > 100 || request.CarbsPer100 > 100)
            {
                return "Protein, fat, and carbs per 100 should be between 0 and 100 g.";
            }

            if (OutOfRange(request.SaturatedFatPer100, 100)
                || OutOfRange(request.SugarsPer100, 100)
                || OutOfRange(request.FiberPer100, 100)
                || OutOfRange(request.SaltPer100, 100))
            {
                return "Saturated fat, sugars, fibre, and salt per 100 should be between 0 and 100 g.";
            }
        }

        var basisInput = (request.Basis ?? "").Trim().ToLowerInvariant();
        string basis;
        if (perServing)
        {
            if (basisInput is "g" or "ml")
            {
                return "A per-serving food has no gram or millilitre weight.";
            }

            if (!upgradingPerServing && (request.ServingQuantity is > 0 || request.PieceQuantity is > 0))
            {
                return "A per-serving food has no gram weight. You can add a weight later.";
            }

            basis = "serving";
        }
        else
        {
            basis = basisInput.Length == 0 ? "g" : basisInput;
            if (basis is not ("g" or "ml"))
            {
                return "Choose grams or millilitres.";
            }
        }

        var barcode = (request.Barcode ?? "").Trim();
        if (barcode.Length > 0 && (barcode.Length > 32 || barcode.Any(ch => !char.IsAsciiDigit(ch))))
        {
            return "A barcode should be digits only.";
        }

        if (request.ServingQuantity is < 0 or > 5000 || request.PieceQuantity is < 0 or > 5000)
        {
            return "Serving and piece sizes should be between 0 and 5,000.";
        }

        var servingLabel = string.IsNullOrWhiteSpace(request.ServingLabel) ? null : request.ServingLabel.Trim();
        var pieceLabel = string.IsNullOrWhiteSpace(request.PieceLabel) ? null : request.PieceLabel.Trim();
        if (servingLabel is { Length: > LabelMaxLength } || pieceLabel is { Length: > LabelMaxLength })
        {
            return "Serving and piece labels should be 80 characters or fewer.";
        }

        normalized = new CustomFoodRequest
        {
            Name = name,
            Brand = brand.Length == 0 ? null : brand,
            KcalPer100 = request.KcalPer100,
            ProteinPer100 = request.ProteinPer100,
            FatPer100 = request.FatPer100,
            CarbsPer100 = request.CarbsPer100,
            SaturatedFatPer100 = request.SaturatedFatPer100,
            SugarsPer100 = request.SugarsPer100,
            FiberPer100 = request.FiberPer100,
            SaltPer100 = request.SaltPer100,
            Nutrients = request.Nutrients,
            Basis = basis,
            NutrientBasis = nutrientBasis,
            Barcode = barcode.Length == 0 ? null : barcode,
            ServingQuantity = perServing ? null : request.ServingQuantity is > 0 ? request.ServingQuantity : null,
            ServingLabel = servingLabel,
            PieceQuantity = perServing ? null : request.PieceQuantity is > 0 ? request.PieceQuantity : null,
            PieceLabel = pieceLabel,
            Icon = request.Icon,
        };
        return null;
    }

    /// <summary>
    /// A per-serving food gained a gram weight. The numbers in the request are still
    /// per serving; future logs use per 100 g. Past log rows keep their own snapshot.
    /// </summary>
    private static (string? Error, CustomFoodRequest Request) ScalePerServingToPer100(CustomFoodRequest request)
    {
        var grams = request.ServingQuantity ?? 0;
        if (grams <= 0)
        {
            return ("Enter the serving weight in grams.", request);
        }

        return (null, new CustomFoodRequest
        {
            Name = request.Name,
            Brand = request.Brand,
            KcalPer100 = Scale(request.KcalPer100, grams),
            ProteinPer100 = Scale(request.ProteinPer100, grams),
            FatPer100 = Scale(request.FatPer100, grams),
            CarbsPer100 = Scale(request.CarbsPer100, grams),
            SaturatedFatPer100 = ScaleOptional(request.SaturatedFatPer100, grams),
            SugarsPer100 = ScaleOptional(request.SugarsPer100, grams),
            FiberPer100 = ScaleOptional(request.FiberPer100, grams),
            SaltPer100 = ScaleOptional(request.SaltPer100, grams),
            Nutrients = ScaleMap(request.Nutrients, grams),
            Basis = "g",
            NutrientBasis = NutrientBases.Per100,
            Barcode = request.Barcode,
            ServingQuantity = grams,
            ServingLabel = request.ServingLabel,
            PieceQuantity = request.PieceQuantity,
            PieceLabel = request.PieceLabel,
            Icon = request.Icon,
        });
    }

    private static decimal Scale(decimal perServing, decimal grams) =>
        decimal.Round(perServing * 100m / grams, 2, MidpointRounding.AwayFromZero);

    private static decimal? ScaleOptional(decimal? perServing, decimal grams) =>
        perServing is decimal value ? Scale(value, grams) : null;

    private static Dictionary<string, decimal?>? ScaleMap(Dictionary<string, decimal?>? source, decimal grams)
    {
        if (source is null)
        {
            return null;
        }

        return source.ToDictionary(pair => pair.Key, pair => ScaleOptional(pair.Value, grams));
    }

    private static bool OutOfRange(decimal? value, decimal max) => value is < 0 || value > max;

    private static void Apply(Food food, CustomFoodRequest request)
    {
        food.Name = request.Name ?? "";
        food.Brand = string.IsNullOrWhiteSpace(request.Brand) ? null : request.Brand.Trim();
        food.KcalPer100 = request.KcalPer100;
        food.ProteinPer100 = request.ProteinPer100;
        food.FatPer100 = request.FatPer100;
        food.CarbsPer100 = request.CarbsPer100;
        food.SaturatedFatPer100 = request.SaturatedFatPer100;
        food.SugarsPer100 = request.SugarsPer100;
        food.FiberPer100 = request.FiberPer100;
        food.SaltPer100 = request.SaltPer100;
        if (request.Nutrients is not null)
        {
            NutrientPanel.ApplyDictionary(food, request.Nutrients);
        }
        food.Basis = request.Basis ?? "g";
        food.NutrientBasis = string.IsNullOrWhiteSpace(request.NutrientBasis)
            ? NutrientBases.Per100
            : request.NutrientBasis;
        food.Barcode = request.Barcode;
        food.ServingQuantity = request.ServingQuantity;
        food.ServingLabel = request.ServingLabel;
        food.PieceQuantity = request.PieceQuantity;
        food.PieceLabel = request.PieceLabel;
        // ValidateCustom has already refused an unknown one.
        FoodIcons.TryWrite(request.Icon, food.Icon, out var icon);
        food.Icon = icon;
    }

    private static async Task<IResult> ConfirmBasis(
        ClaimsPrincipal principal,
        Guid id,
        BasisConfirmationRequest request,
        AppDbContext db,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        if (Caller.MissingOid(principal) is { } denied)
        {
            return denied;
        }

        var basis = (request.Basis ?? "").Trim().ToLowerInvariant();
        if (basis is not ("g" or "ml"))
        {
            return ApiResults.Error("Choose per 100 g or per 100 ml.");
        }

        var userId = Caller.Id(principal);
        var food = await FindVisible(db, userId, id, cancellationToken);
        if (food is null || food.NutrientBasis != NutrientBases.Unconfirmed)
        {
            return ApiResults.Error("That food does not need a basis confirmation.", StatusCodes.Status404NotFound);
        }

        var stamp = KassalappImporter.Stamp(food);
        var existing = await db.FoodBasisConfirmations
            .FirstOrDefaultAsync(row => row.UserId == userId && row.FoodId == food.Id, cancellationToken);
        if (existing is null)
        {
            existing = new FoodBasisConfirmation
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                FoodId = food.Id,
            };
            db.FoodBasisConfirmations.Add(existing);
        }

        existing.Basis = basis;
        existing.NutritionStamp = stamp;
        existing.ConfirmedAt = clock.GetUtcNow();
        await db.SaveChangesAsync(cancellationToken);
        var servings = await ServingEndpoints.ForFoods(db, userId, [food.Id], cancellationToken);
        return Results.Ok(ToResponse(food, basis, servings.GetValueOrDefault(food.Id)));
    }

    internal static async Task<Dictionary<Guid, string>> ConfirmedBases(
        AppDbContext db,
        string userId,
        IReadOnlyList<Food> foods,
        CancellationToken cancellationToken)
    {
        var pending = foods.Where(food => food.NutrientBasis == NutrientBases.Unconfirmed).Select(food => food.Id).ToArray();
        var found = new Dictionary<Guid, string>();
        if (pending.Length == 0)
        {
            return found;
        }

        var rows = await db.FoodBasisConfirmations.AsNoTracking()
            .Where(row => row.UserId == userId && pending.Contains(row.FoodId))
            .ToListAsync(cancellationToken);
        foreach (var food in foods)
        {
            var match = rows.FirstOrDefault(row => row.FoodId == food.Id && row.NutritionStamp == KassalappImporter.Stamp(food));
            if (match is { Basis: "g" or "ml" })
            {
                found[food.Id] = match.Basis;
            }
        }

        return found;
    }

    public static object ToResponse(Food food, string? confirmedBasis = null, IReadOnlyList<UserServing>? servings = null) => new
    {
        id = food.Id,
        source = food.Source,
        sourceId = food.SourceId,
        barcode = food.Barcode,
        brand = food.Brand,
        name = food.Name,
        nameEn = food.NameEn,
        country = FoodSources.Country(food.Source),
        basis = food.Basis,
        confirmedBasis,
        nutrientBasis = food.NutrientBasis,
        kcalPer100 = food.KcalPer100,
        proteinPer100 = food.ProteinPer100,
        fatPer100 = food.FatPer100,
        carbsPer100 = food.CarbsPer100,
        saturatedFatPer100 = food.SaturatedFatPer100,
        sugarsPer100 = food.SugarsPer100,
        fiberPer100 = food.FiberPer100,
        saltPer100 = food.SaltPer100,
        nutrients = NutrientPanel.Per100(food),
        servingQuantity = food.ServingQuantity,
        servingLabel = food.ServingLabel,
        pieceQuantity = food.PieceQuantity,
        pieceLabel = food.PieceLabel,
        usualQuantity = food.UsualQuantity,
        owned = food.UserId is not null,
        servings = ServingEndpoints.ToJsonList(servings),
        icon = FoodIcons.ForFood(food.Icon, food.NameEn, food.Name),
        iconPick = FoodIcons.Pick(food.Icon),
    };

    private static object ToRecent(
        Food food,
        IReadOnlyList<LogEntry> logs,
        IReadOnlyList<EarlierAmount>? earlier,
        string? confirmedBasis,
        IReadOnlyList<UserServing>? servings) => new
    {
        id = food.Id,
        source = food.Source,
        sourceId = food.SourceId,
        barcode = food.Barcode,
        brand = food.Brand,
        name = food.Name,
        nameEn = food.NameEn,
        country = FoodSources.Country(food.Source),
        basis = food.Basis,
        confirmedBasis,
        nutrientBasis = food.NutrientBasis,
        kcalPer100 = food.KcalPer100,
        proteinPer100 = food.ProteinPer100,
        fatPer100 = food.FatPer100,
        carbsPer100 = food.CarbsPer100,
        saturatedFatPer100 = food.SaturatedFatPer100,
        sugarsPer100 = food.SugarsPer100,
        fiberPer100 = food.FiberPer100,
        saltPer100 = food.SaltPer100,
        nutrients = NutrientPanel.Per100(food),
        servingQuantity = food.ServingQuantity,
        servingLabel = food.ServingLabel,
        pieceQuantity = food.PieceQuantity,
        pieceLabel = food.PieceLabel,
        usualQuantity = food.UsualQuantity,
        owned = food.UserId is not null,
        servings = ServingEndpoints.ToJsonList(servings),
        icon = FoodIcons.ForFood(food.Icon, food.NameEn, food.Name),
        iconPick = FoodIcons.Pick(food.Icon),
        amount = logs[0].Amount,
        unit = logs[0].Unit,
        loggedAt = logs[0].LoggedAt,
        earlier = (earlier ?? []).Select(row => new { amount = row.Amount, unit = row.Unit }).ToList(),
        logs = logs.Select(row => new
        {
            id = row.Id,
            localDate = row.LocalDate,
            time = TimeOnly.FromDateTime(row.LoggedAt).ToString("HH:mm"),
            amount = row.Amount,
            unit = row.Unit,
            revision = row.Revision,
        }).ToList(),
    };

    private static object ToParsedResponse(ParsedFood food, Food? stored) => new
    {
        id = stored?.Id,
        source = food.Source,
        sourceId = food.SourceId,
        barcode = food.Barcode,
        brand = (string?)null,
        name = food.Name,
        basis = food.Basis,
        nutrientBasis = NutrientBases.Per100,
        kcalPer100 = food.KcalPer100,
        proteinPer100 = food.ProteinPer100,
        fatPer100 = food.FatPer100,
        carbsPer100 = food.CarbsPer100,
        saturatedFatPer100 = food.SaturatedFatPer100,
        sugarsPer100 = food.SugarsPer100,
        fiberPer100 = food.FiberPer100,
        saltPer100 = food.SaltPer100,
        nutrients = food.Panel,
        servingQuantity = food.ServingQuantity,
        servingLabel = food.ServingLabel,
        pieceQuantity = food.PieceQuantity,
        pieceLabel = food.PieceLabel,
        usualQuantity = stored?.UsualQuantity,
        servings = Array.Empty<object>(),
        icon = FoodIcons.ForName(food.Name),
        iconPick = (string?)null,
    };
}
