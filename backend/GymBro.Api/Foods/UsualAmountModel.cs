using System.Globalization;
using System.Text.RegularExpressions;
using GymBro.Api.Data;

namespace GymBro.Api.Foods;

/// <summary>What the usual amounts are tuned by (#265). The amounts themselves are never written here: every table that publishes helpings teaches them.</summary>
public static class UsualAmountRules
{
    /// <summary>Measures that say how much people have of a food. A slice, a spoon or a piece is a unit, not a helping.</summary>
    public static readonly IReadOnlySet<string> HelpingMeasures =
        new HashSet<string>(StringComparer.Ordinal) { "porsjon", "glass", "beger", "kopp", "filet", "pr_skive" };

    /// <summary>More than this is a pack or a whole roast, not a helping.</summary>
    public const double MaxHelpingGrams = 600;

    public const double MaxHelpingKcal = 600;

    /// <summary>A piece over this is a whole roast, so the app opens the food at an amount instead (<c>START_PIECE_MAX</c>).</summary>
    public const decimal MaxStartPiece = 500;

    /// <summary>A number before "kg" or "g" above this is not the pack's size.</summary>
    public const decimal MaxPackSize = 100_000;

    /// <summary>Kilocalories per 100 where one band ends and the next begins. A word counts for foods one band away at most.</summary>
    public static readonly IReadOnlyList<double> EnergyBands = [15, 50, 100, 160, 230, 320, 420, 550, 700];

    /// <summary>Foods a word needs before it says anything, or two that agree within <see cref="PairAgreement"/>.</summary>
    public const int MinWordFoods = 3;

    public const double PairAgreement = 1.5;

    /// <summary>Foods a kind, or an energy band alone, needs before its middle helping counts.</summary>
    public const int MinGroupFoods = 15;

    /// <summary>A food named by nothing else ("Mustard") counts as this many when its name is read.</summary>
    public const int PlainNameWeight = 3;

    /// <summary>The last word is the food ("oat milk"), so it counts this much more than the words before it.</summary>
    public const double LastWordWeight = 2;

    public const int MinWordLetters = 3;

    /// <summary>The shortest part of a word tried on its own: the end of a compound, or a word less its ending.</summary>
    public const int MinPartLetters = 4;

    public const int MaxEndingLetters = 3;

    /// <summary>Amounts a food opens at.</summary>
    public static readonly IReadOnlyList<int> Steps =
        [1, 2, 3, 5, 8, 10, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 175, 200, 250, 300, 350, 400, 500];

    /// <summary>Words that name no food, in the languages of the tables.</summary>
    public static readonly IReadOnlySet<string> StopWords = new HashSet<string>(
        ("with without and the for from med uten og och utan ja fat per all types type average unspecified ns nfs as to not added "
            + "includes containing cont approx").Split(' '),
        StringComparer.Ordinal);
}

/// <summary>What a usual amount was read from, surest first.</summary>
public enum UsualFrom
{
    Word,
    Kind,
    Energy,
}

public readonly record struct UsualGuess(decimal Amount, UsualFrom From);

/// <summary>
/// The usual helping of a food whose source gives none, learned from the tables that do. The words of its name decide,
/// among foods of the same kind (<see cref="FoodIcons"/>) and about the same energy. Without a known word it is the middle
/// helping of that kind and energy, then of that energy alone.
/// </summary>
public sealed partial class UsualAmountModel
{
    private static readonly string[] NoWords = [];

    private readonly Dictionary<WordKey, Typical?[]> words;
    private readonly Dictionary<(string Kind, int Band), double> kinds;
    private readonly Dictionary<int, double> bands;

    private UsualAmountModel(
        Dictionary<WordKey, Typical?[]> words,
        Dictionary<(string Kind, int Band), double> kinds,
        Dictionary<int, double> bands)
    {
        this.words = words;
        this.kinds = kinds;
        this.bands = bands;
    }

    public static UsualAmountModel Learn(IEnumerable<Food> foods)
    {
        var byKind = new Dictionary<(string Kind, int Band), List<double>>();
        var byBand = new Dictionary<int, List<double>>();
        var taught = new Dictionary<WordKey, List<Sample>>();
        var bilingual = new List<Reading>();
        foreach (var food in foods)
        {
            var reading = Read(food);
            if (Helping(food) is { } grams)
            {
                Add(byKind, (reading.Kind, reading.Band), grams);
                Add(byBand, reading.Band, grams);
                Teach(taught, reading, reading.English, grams);
                if (!reading.Own.SequenceEqual(reading.English))
                {
                    Teach(taught, reading, reading.Own, grams);
                }
            }
            else if (reading.English.Length > 0 && reading.Own.Length > 0)
            {
                bilingual.Add(reading);
            }
        }

        // A table without helpings still has two names for each food: what the English one is known by teaches the other.
        var words = Settle(taught);
        var translated = new Dictionary<WordKey, List<Sample>>();
        foreach (var reading in bilingual)
        {
            var known = Heads(reading.English)
                .Select(word => words.GetValueOrDefault(new WordKey(word, reading.Kind))?[reading.Band])
                .FirstOrDefault(typical => typical is not null);
            if (known is not null)
            {
                Teach(translated, reading, reading.Own, known.Grams);
            }
        }

        foreach (var (key, typical) in Settle(translated))
        {
            words.TryAdd(key, typical);
        }

        return new UsualAmountModel(words, Middles(byKind), Middles(byBand));
    }

    /// <summary>The amount to open the food at, never more than the pack its name gives. Null when nothing learned fits it.</summary>
    public UsualGuess? For(Food food)
    {
        var reading = Read(food);
        double grams;
        UsualFrom from;
        if (ByWord(reading) is { } word)
        {
            (grams, from) = (word, UsualFrom.Word);
        }
        else if (reading.Kind != FoodIcons.Other && kinds.TryGetValue((reading.Kind, reading.Band), out var kind))
        {
            (grams, from) = (kind, UsualFrom.Kind);
        }
        else if (bands.TryGetValue(reading.Band, out var band))
        {
            (grams, from) = (band, UsualFrom.Energy);
        }
        else
        {
            return null;
        }

        decimal amount = UsualAmountRules.Steps.MinBy(step => Math.Abs(Math.Log(step / grams)));
        return new UsualGuess(Pack(food) is { } pack && pack < amount ? pack : amount, from);
    }

    /// <summary>How much people have of the food, when its table says. Null too for a weight that is a pack's.</summary>
    public static double? Helping(Food food)
    {
        var given = food.ServingQuantity is > 0
            ? [food.ServingQuantity.Value]
            : FoodPortions.Read(food).Where(portion => UsualAmountRules.HelpingMeasures.Contains(portion.Id)).Select(portion => portion.Grams);
        foreach (var grams in given.Select(value => (double)value))
        {
            if (grams > 0
                && grams <= UsualAmountRules.MaxHelpingGrams
                && grams * (double)food.KcalPer100 / 100 <= UsualAmountRules.MaxHelpingKcal)
            {
                return grams;
            }
        }

        return null;
    }

    /// <summary>The surest amount among the name's words, where the last word counts more.</summary>
    private double? ByWord(Reading reading)
    {
        (double Score, double Grams)? best = null;
        foreach (var name in new[] { reading.English, reading.Own })
        {
            for (var index = 0; index < name.Length; index++)
            {
                var typical = Spellings(name, index)
                    .Select(word => words.GetValueOrDefault(new WordKey(word, reading.Kind))?[reading.Band])
                    .FirstOrDefault(found => found is not null);
                if (typical is null)
                {
                    continue;
                }

                var score = typical.Trust * (index == name.Length - 1 ? UsualAmountRules.LastWordWeight : 1);
                if (best is null || score > best.Value.Score)
                {
                    best = (score, typical.Grams);
                }
            }
        }

        return best?.Grams;
    }

    /// <summary>
    /// What a word may be known as, closest first: with the word before it ("peanut butter"), itself, the end of a compound
    /// (<c>grovbrød</c> as <c>brød</c>), or without its ending (<c>brødet</c>).
    /// </summary>
    private static IEnumerable<string> Spellings(string[] name, int index)
    {
        var word = name[index];
        if (index > 0)
        {
            yield return name[index - 1] + " " + word;
        }

        yield return word;
        for (var length = word.Length - 1; length >= UsualAmountRules.MinPartLetters; length--)
        {
            yield return word[^length..];
        }

        var shortest = Math.Max(UsualAmountRules.MinPartLetters, word.Length - UsualAmountRules.MaxEndingLetters);
        for (var length = word.Length - 1; length >= shortest; length--)
        {
            yield return word[..length];
        }
    }

    /// <summary>The words a food teaches: its last two together, and its last.</summary>
    private static IEnumerable<string> Heads(string[] name)
    {
        if (name.Length > 1)
        {
            yield return name[^2] + " " + name[^1];
        }

        if (name.Length > 0)
        {
            yield return name[^1];
        }
    }

    private static void Teach(Dictionary<WordKey, List<Sample>> taught, Reading reading, string[] name, double grams)
    {
        foreach (var word in Heads(name))
        {
            var whole = word.Length == name.Sum(part => part.Length) + name.Length - 1;
            for (var count = whole ? UsualAmountRules.PlainNameWeight : 1; count > 0; count--)
            {
                Add(taught, new WordKey(word, reading.Kind), new Sample(reading.Band, grams));
            }
        }
    }

    /// <summary>Each word's typical helping at every energy band, from the foods at most one band away.</summary>
    private static Dictionary<WordKey, Typical?[]> Settle(Dictionary<WordKey, List<Sample>> taught) =>
        taught.ToDictionary(
            pair => pair.Key,
            pair => Enumerable.Range(0, UsualAmountRules.EnergyBands.Count + 1)
                .Select(band => Typical.Of([.. pair.Value.Where(sample => Math.Abs(sample.Band - band) <= 1).Select(sample => sample.Grams)]))
                .ToArray());

    private static Dictionary<TKey, double> Middles<TKey>(Dictionary<TKey, List<double>> groups)
        where TKey : notnull =>
        groups.Where(group => group.Value.Count >= UsualAmountRules.MinGroupFoods)
            .ToDictionary(group => group.Key, group => Median(group.Value));

    private static double Median(IEnumerable<double> values)
    {
        double[] sorted = [.. values.Order()];
        return (sorted[(sorted.Length - 1) / 2] + sorted[sorted.Length / 2]) / 2;
    }

    private static void Add<TKey, TValue>(Dictionary<TKey, List<TValue>> groups, TKey key, TValue value)
        where TKey : notnull
    {
        if (!groups.TryGetValue(key, out var group))
        {
            groups[key] = group = [];
        }

        group.Add(value);
    }

    private static Reading Read(Food food)
    {
        var band = UsualAmountRules.EnergyBands.Count(edge => (double)food.KcalPer100 >= edge);
        var english = string.IsNullOrEmpty(food.NameEn) ? NoWords : WordsIn(food.NameEn);
        var own = food.Name == food.NameEn ? NoWords : WordsIn(food.Name);
        return new Reading(FoodIcons.ForFood(food.Icon, food.NameEn, food.Name), band, english, own);
    }

    /// <summary>The words before the first break: what comes after says how it is made or packed, not what it is.</summary>
    private static string[] WordsIn(string name)
    {
        var text = name.ToLowerInvariant();
        var first = Break().Match(text) is { Success: true } end ? text[..end.Index] : text;
        return [.. Letters().Matches(first)
            .Select(match => match.Value)
            .Where(word => word.Length >= UsualAmountRules.MinWordLetters && !UsualAmountRules.StopWords.Contains(word))
            .Select(Singular)];
    }

    private static string Singular(string word) => word switch
    {
        { Length: <= 3 } => word,
        _ when word.EndsWith("ies", StringComparison.Ordinal) => word[..^3] + "y",
        _ when word.EndsWith('s') && !word.EndsWith("ss", StringComparison.Ordinal) => word[..^1],
        _ => word,
    };

    /// <summary>
    /// The weight or volume a product's name gives: 330 for "33cl", 330 for one of "6x33cl". A food table sells no packs:
    /// the "9 g" of its "Yogurt, 9 g protein" is something else.
    /// </summary>
    private static decimal? Pack(Food food)
    {
        if (FoodSources.IsTable(food.Source)
            || PackSize().Match(food.Name) is not { Success: true } match
            || !decimal.TryParse(match.Groups[1].Value.Replace(',', '.'), NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var size)
            || size > UsualAmountRules.MaxPackSize)
        {
            return null;
        }

        var each = match.Groups[2].Value.ToLowerInvariant() switch
        {
            "kg" or "l" or "ltr" or "liter" => 1000,
            "dl" => 100,
            "cl" => 10,
            // "1.000g" is a thousand grams, not one.
            _ => size.Scale == 3 ? 1000 : 1,
        };
        var grams = Math.Round(size * each, 2);
        return grams >= 1 ? grams : null;
    }

    [GeneratedRegex(@"[,(;]|\s(?=\d)| with | med | m/| in | i ")]
    private static partial Regex Break();

    [GeneratedRegex(@"\p{L}+")]
    private static partial Regex Letters();

    [GeneratedRegex(@"(\d+(?:[.,]\d+)?)\s*(kg|g|gr|gram|l|ltr|liter|dl|cl|ml)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex PackSize();

    private readonly record struct WordKey(string Word, string Kind);

    private readonly record struct Sample(int Band, double Grams);

    private readonly record struct Reading(string Kind, int Band, string[] English, string[] Own);

    /// <param name="Spread">The middle distance from <paramref name="Grams"/>, as a log ratio.</param>
    private sealed record Typical(double Grams, double Spread, int Count)
    {
        /// <summary>Higher for more foods and for foods that agree.</summary>
        public double Trust => Count / (Count + 2d) / (Spread + 0.2);

        public static Typical? Of(double[] grams)
        {
            var enough = grams.Length >= UsualAmountRules.MinWordFoods
                || (grams.Length == 2 && grams.Max() / grams.Min() <= UsualAmountRules.PairAgreement);
            if (!enough)
            {
                return null;
            }

            var middle = Median(grams);
            return new Typical(middle, Median(grams.Select(value => Math.Abs(Math.Log(value / middle)))), grams.Length);
        }
    }
}
