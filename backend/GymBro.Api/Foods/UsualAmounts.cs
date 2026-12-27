using System.Globalization;
using System.Linq.Expressions;
using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Foods;

/// <summary>
/// Keeps <see cref="Food.UsualQuantity"/>: every import ends by learning helpings from the tables that publish them and
/// filling every food that has no size of its own (<see cref="ApplyAsync"/>). A food saved later, someone's own or one from
/// Open Food Facts, gets its amount from the same tables (<see cref="SetAsync"/>).
/// </summary>
public sealed class UsualAmounts
{
    private const int SaveBatch = 5000;

    private static readonly string[] Tables = [.. FoodSources.All.Select(source => source.Id)];

    /// <summary>
    /// A live row of a national table with something to learn: a size, or an English name beside the table's own.
    /// People's own foods never teach, so nobody's sizes reach anyone else.
    /// </summary>
    private static readonly Expression<Func<Food, bool>> Teaches = food =>
        food.UserId == null
        && food.RetiredAt == null
        && Tables.Contains(food.Source)
        && (food.ServingQuantity > 0 || food.Portions != null || (food.NameEn != null && food.NameEn != food.Name));

    /// <summary>The learned amounts and the imports they come from. Replaced whole, so requests can share it.</summary>
    private volatile Learned? learned;

    /// <summary>Fills the amounts of foods about to be saved.</summary>
    public async Task SetAsync(AppDbContext db, IReadOnlyCollection<Food> foods, CancellationToken cancellationToken)
    {
        var model = foods.Any(NeedsOne) ? await ModelAsync(db, cancellationToken) : null;
        foreach (var food in foods)
        {
            food.UsualQuantity = NeedsOne(food) ? model?.For(food)?.Amount : null;
        }
    }

    /// <summary>Learns from every table and fills every food, whichever source was just imported: a new table's helpings improve the others too.</summary>
    public static async Task<UsualAmountReport> ApplyAsync(AppDbContext db, bool dryRun, CancellationToken cancellationToken)
    {
        var foods = await Slim(db.Foods).ToListAsync(cancellationToken);
        var teachers = foods.Where(Teaches.Compile()).ToList();
        var model = UsualAmountModel.Learn(teachers);

        var tallies = FoodSources.All.ToDictionary(source => source.Id, source => new Tally(source.Name), StringComparer.Ordinal);
        var changed = new List<(Guid Id, DateTimeOffset Read, decimal? Amount)>();
        foreach (var food in foods)
        {
            var guess = NeedsOne(food) ? model.For(food) : null;
            if (food.UsualQuantity != guess?.Amount)
            {
                changed.Add((food.Id, food.UpdatedAt, guess?.Amount));
            }

            if (food.RetiredAt is null && NeedsOne(food) && tallies.TryGetValue(food.Source, out var tally))
            {
                tally.Count(food, guess);
            }
        }

        foreach (var table in teachers.Where(food => UsualAmountModel.Helping(food) is not null).GroupBy(food => food.Source))
        {
            var others = UsualAmountModel.Learn(teachers.Where(food => food.Source != table.Key));
            tallies[table.Key].Check([.. table], others);
        }

        if (!dryRun)
        {
            // A food edited since it was read got its amount from the edit.
            foreach (var batch in changed.Chunk(SaveBatch))
            {
                var ids = batch.Select(row => row.Id).ToArray();
                var read = batch.Select(row => row.Read).ToArray();
                var amounts = batch.Select(row => row.Amount).ToArray();
                await db.Database.ExecuteSqlAsync(
                    $"UPDATE foods SET usual_quantity = filled.amount FROM unnest({ids}, {read}, {amounts}) AS filled(id, read_at, amount) WHERE foods.id = filled.id AND foods.updated_at = filled.read_at",
                    cancellationToken);
            }
        }

        return new UsualAmountReport(changed.Count, [.. tallies.Values.Select(tally => tally.Line()).OfType<string>()]);
    }

    /// <summary>True when the food has no size to open at: no serving, and no piece small enough to be one.</summary>
    private static bool NeedsOne(Food food) =>
        food.NutrientBasis != NutrientBases.PerServing
        && food.ServingQuantity is not > 0
        && food.PieceQuantity is not (> 0 and <= UsualAmountRules.MaxStartPiece);

    private async Task<UsualAmountModel> ModelAsync(AppDbContext db, CancellationToken cancellationToken)
    {
        var credits = await db.FoodSourceCredits.AsNoTracking()
            .OrderBy(credit => credit.Source)
            .Select(credit => new { credit.Source, credit.ImportedAt })
            .ToListAsync(cancellationToken);
        var imports = string.Join(' ', credits.Select(credit => $"{credit.Source}:{credit.ImportedAt.UtcTicks}"));
        if (learned is { } current && current.Imports == imports)
        {
            return current.Model;
        }

        var model = UsualAmountModel.Learn(await Slim(db.Foods.Where(Teaches)).ToListAsync(cancellationToken));
        learned = new Learned(imports, model);
        return model;
    }

    /// <summary>Only the columns an amount is read from, so the whole catalogue fits in memory.</summary>
    private static IQueryable<Food> Slim(IQueryable<Food> foods) => foods.AsNoTracking().Select(food => new Food
    {
        Id = food.Id,
        UserId = food.UserId,
        Source = food.Source,
        Name = food.Name,
        NameEn = food.NameEn,
        Icon = food.Icon,
        NutrientBasis = food.NutrientBasis,
        KcalPer100 = food.KcalPer100,
        ServingQuantity = food.ServingQuantity,
        PieceQuantity = food.PieceQuantity,
        Portions = food.Portions,
        UsualQuantity = food.UsualQuantity,
        UpdatedAt = food.UpdatedAt,
        RetiredAt = food.RetiredAt,
    });

    private sealed record Learned(string Imports, UsualAmountModel Model);

    /// <summary>One source's line of the score.</summary>
    private sealed class Tally(string name)
    {
        /// <summary>A start over this is more than a helping of anything.</summary>
        private const decimal HeavyKcal = 600;

        /// <summary>Fewer helpings than this say nothing about the others.</summary>
        private const int MinChecked = 100;

        private readonly Dictionary<UsualFrom, int> from = [];
        private int none;
        private int heavy;
        private int helpings;
        private double? near;

        public void Count(Food food, UsualGuess? guess)
        {
            if (guess is not { } found)
            {
                none++;
                return;
            }

            from[found.From] = from.GetValueOrDefault(found.From) + 1;
            if (found.Amount * food.KcalPer100 / 100 > HeavyKcal)
            {
                heavy++;
            }
        }

        /// <summary>The table's own helpings against what the other tables alone would have said.</summary>
        public void Check(IReadOnlyCollection<Food> foods, UsualAmountModel others)
        {
            helpings = foods.Count;
            if (helpings >= MinChecked)
            {
                near = foods.Count(food => others.For(food) is { } guess
                    && Math.Abs(Math.Log((double)guess.Amount / UsualAmountModel.Helping(food)!.Value)) <= Math.Log(2)) / (double)helpings;
            }
        }

        public string? Line()
        {
            var filled = from.Values.Sum();
            List<string> parts = [];
            if (helpings > 0)
            {
                parts.Add(string.Create(CultureInfo.InvariantCulture, $"{helpings:N0} helpings learned from"));
            }

            if (near is { } share)
            {
                parts.Add(string.Create(CultureInfo.InvariantCulture, $"{share * 100:0}% of them within 2x of what the other tables say"));
            }

            if (filled + none > 0)
            {
                parts.Add(string.Create(
                    CultureInfo.InvariantCulture,
                    $"{filled:N0} foods filled ({Share(UsualFrom.Word)}% by a word of the name, {Share(UsualFrom.Kind)}% by kind, {Share(UsualFrom.Energy)}% by energy alone), {none:N0} left at 100, {heavy:N0} open over {HeavyKcal:0} kcal"));
            }

            return parts.Count == 0 ? null : $"  {name}: {string.Join("; ", parts)}.";

            int Share(UsualFrom by) => filled == 0 ? 0 : (int)Math.Round(100d * from.GetValueOrDefault(by) / filled);
        }
    }
}

/// <param name="Changed">Foods whose amount is new or different.</param>
/// <param name="Lines">The score, one line for each source. A new language the amounts can't read shows as "by energy alone".</param>
public sealed record UsualAmountReport(int Changed, IReadOnlyList<string> Lines)
{
    public override string ToString() => string.Join(
        Environment.NewLine,
        Lines.Prepend(string.Create(CultureInfo.InvariantCulture, $"Usual amounts: {Changed:N0} foods changed.")));
}
