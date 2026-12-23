using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace GymBro.Api.Foods;

/// <summary>
/// The small icon of a food's kind, read from its name with the word table in the embedded
/// <c>food-icons.v1.json</c>, unless the person picked one. The app only draws the key it is given.
/// </summary>
public static partial class FoodIcons
{
    public const string Dish = "dish";

    public const string Other = "other";

    /// <summary>Written instead of a key to forget the pick and go by the name.</summary>
    public const string Auto = "auto";

    public const string UnknownPick = "Pick one of the icons.";

    public static readonly IReadOnlySet<string> Keys = new HashSet<string>(StringComparer.Ordinal)
    {
        "meat", "poultry", "fish", "egg", "cheese", "milk", "bread", "grain", "veg", "fruit", "nut", "fat", "sweet",
        Dish, "sauce", "hot", "drink", "alcohol", "protein", Other,
    };

    private static readonly Lazy<Table> Words = new(() => new Table(Load()));

    /// <summary>The person's pick on a food of their own, or null.</summary>
    public static string? Pick(string? stored) => stored is not null && Keys.Contains(stored) ? stored : null;

    public static string ForFood(string? pick, string? nameEn, string name) =>
        Pick(pick) ?? Words.Value.Read(nameEn) ?? Words.Value.Read(name) ?? Other;

    public static string ForRecipe(string? pick, string name) => Pick(pick) ?? Words.Value.Read(name) ?? Dish;

    /// <summary>For a name with no food or recipe behind it, such as a quick add.</summary>
    public static string ForName(string name) => ForFood(null, null, name);

    /// <summary>
    /// What a written <c>icon</c> leaves stored: null keeps <paramref name="stored"/>, <see cref="Auto"/> clears it,
    /// a key replaces it. False for anything else.
    /// </summary>
    public static bool TryWrite(string? written, string? stored, out string? pick)
    {
        pick = written switch
        {
            null => stored,
            Auto => null,
            _ => Pick(written),
        };
        return written is null or Auto || pick is not null;
    }

    private static IconFile Load()
    {
        var assembly = typeof(FoodIcons).Assembly;
        var name = assembly.GetManifestResourceNames().Single(resource => resource.EndsWith("food-icons.v1.json", StringComparison.Ordinal));
        using var stream = assembly.GetManifestResourceStream(name) ?? throw new InvalidOperationException("Food icons are missing.");
        return JsonSerializer.Deserialize<IconFile>(stream, new JsonSerializerOptions { PropertyNameCaseInsensitive = true })
            ?? throw new InvalidOperationException("Food icons were empty.");
    }

    private sealed record IconFile(
        string[] Breaks,
        string[] HeadIcons,
        string[] FlavourIcons,
        string[] Flavours,
        string[] Ignore,
        Dictionary<string, string> Weak,
        IconRule[] Rules);

    private sealed record IconRule(string Icon, string[] Words, string[] Endings, string[] Phrases);

    /// <summary>The word table indexed once, as every row of every list is read against it.</summary>
    private sealed partial class Table
    {
        /// <summary>A word this much longer than an ending can end with it ("fiskesuppe").</summary>
        private const int EndingLead = 3;

        /// <summary>A rule's word this long also matches the start of a longer word.</summary>
        private const int PrefixLength = 4;

        private readonly Dictionary<string, string> _words = new(StringComparer.Ordinal);
        private readonly Dictionary<string, string> _endings = new(StringComparer.Ordinal);
        private readonly (string Spaced, string Icon)[] _phrases;
        private readonly int _longestEnding;
        private readonly HashSet<string> _ignore;
        private readonly HashSet<string> _headIcons;
        private readonly HashSet<string> _flavours;
        private readonly HashSet<string> _flavourIcons;
        private readonly Dictionary<string, string> _weak;

        /// <summary>Where a name's first part ends: a comma, bracket, semicolon, number or a word such as "with".</summary>
        private readonly Regex _split;

        /// <summary>The same, reading past "and": "Beef and potato casserole".</summary>
        private readonly Regex _splitKeepingAnd;

        public Table(IconFile file)
        {
            foreach (var rule in file.Rules)
            {
                foreach (var word in rule.Words)
                {
                    _words.TryAdd(word, rule.Icon);
                }

                foreach (var ending in rule.Endings)
                {
                    _endings.TryAdd(ending, rule.Icon);
                }
            }

            // Longest first; the sort is stable, so the earlier rule wins between two of one length.
            _phrases = [.. file.Rules
                .SelectMany(rule => rule.Phrases.Select(phrase => (Spaced: $" {phrase} ", rule.Icon)))
                .OrderByDescending(phrase => phrase.Spaced.Length)];
            _longestEnding = _endings.Keys.Max(ending => ending.Length);
            _ignore = new(file.Ignore, StringComparer.Ordinal);
            _headIcons = new(file.HeadIcons, StringComparer.Ordinal);
            _flavours = new(file.Flavours, StringComparer.Ordinal);
            _flavourIcons = new(file.FlavourIcons, StringComparer.Ordinal);
            _weak = new(file.Weak, StringComparer.Ordinal);
            _split = Splitter(file.Breaks);
            _splitKeepingAnd = Splitter(file.Breaks.Where(word => word is not ("and" or "og" or "och" or "ja")));
        }

        /// <summary>The icon a name gives, or null when no word of it is known.</summary>
        public string? Read(string? name)
        {
            if (string.IsNullOrEmpty(name))
            {
                return null;
            }

            var text = LeadingBracket().Replace(name.Normalize(NormalizationForm.FormC).ToLowerInvariant(), "", 1);
            var first = Head(_split, text);
            var words = WordsIn(first);
            var spaced = $" {string.Join(' ', words)} ";
            foreach (var (phrase, icon) in _phrases)
            {
                if (spaced.Contains(phrase, StringComparison.Ordinal))
                {
                    return icon;
                }
            }

            // A dish named at the end of the part before the first comma wins over "and".
            var segment = WordsIn(Head(_splitKeepingAnd, text));
            if (segment.Length > 0 && One(segment[^1]) == Dish)
            {
                return Dish;
            }

            if (words.Length > 0
                && One(words[^1]) is { } last
                && _headIcons.Contains(last)
                && !IsFlavour(words[^1], last))
            {
                return last;
            }

            // A flavour names the food only when nothing else before the break does: "Skyr blåbær" is skyr.
            string? flavour = null;
            foreach (var word in words)
            {
                if (One(word) is not { } icon)
                {
                    continue;
                }

                if (!IsFlavour(word, icon))
                {
                    return icon;
                }

                flavour ??= icon;
            }

            if (flavour is not null)
            {
                return flavour;
            }

            foreach (var word in WordsIn(text[first.Length..]))
            {
                if (One(word) is { } icon && icon != "sauce")
                {
                    return icon;
                }
            }

            foreach (var word in WordsIn(text))
            {
                if (_weak.TryGetValue(word, out var icon))
                {
                    return icon;
                }
            }

            return null;
        }

        private bool IsFlavour(string word, string icon) => _flavours.Contains(word) || _flavourIcons.Contains(icon);

        /// <summary>One word's icon: the word itself, else its longest known ending, else its longest known start.</summary>
        private string? One(string word)
        {
            if (_ignore.Contains(word))
            {
                return null;
            }

            if (_words.TryGetValue(word, out var icon))
            {
                return icon;
            }

            for (var length = Math.Min(word.Length - EndingLead, _longestEnding); length > 0; length--)
            {
                if (_endings.TryGetValue(word[^length..], out icon))
                {
                    return icon;
                }
            }

            for (var length = word.Length - 1; length >= PrefixLength; length--)
            {
                if (_words.TryGetValue(word[..length], out icon))
                {
                    return icon;
                }
            }

            return null;
        }

        private static Regex Splitter(IEnumerable<string> breaks)
        {
            var words = string.Join('|', breaks.OrderByDescending(word => word.Length).Select(Regex.Escape));
            return new Regex($@"[,(;]|\s(?=\d)|\s(?:{words})\s", RegexOptions.Compiled | RegexOptions.CultureInvariant);
        }

        private static string Head(Regex split, string text) =>
            split.Match(text) is { Success: true } match ? text[..match.Index] : text;

        private static string[] WordsIn(string text) => [.. Word().Matches(text).Select(match => match.Value)];

        [GeneratedRegex(@"[\p{L}\p{Nl}\p{No}]+")]
        private static partial Regex Word();

        [GeneratedRegex(@"^\s*\([^)]*\)\s*")]
        private static partial Regex LeadingBracket();
    }
}
