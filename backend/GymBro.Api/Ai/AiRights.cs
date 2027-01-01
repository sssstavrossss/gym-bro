namespace GymBro.Api.Ai;

/// <summary>One thing a person can let an AI do.</summary>
/// <param name="AtStart">On when a new connection is made.</param>
/// <param name="Covers">What it lets the AI see, for a sentence. For one that does something, what it lets it do.</param>
/// <param name="WhenOff">For one that does something: what the AI is to remember while it's off.</param>
public sealed record AiRight(string Key, bool AtStart, string Covers, string? WhenOff = null)
{
    public bool Does => WhenOff is not null;
}

/// <summary>
/// What a connected AI may see and do (README → Connected AIs). A connection keeps the keys that are on, so a right added
/// here later is off for everyone until they turn it on.
/// </summary>
public static class AiRights
{
    /// <summary>Food, targets, weigh-ins and the trend.</summary>
    public const string Food = "food";

    /// <summary>Workouts, plans and strength.</summary>
    public const string Training = "training";

    /// <summary>Illness, injuries, and what the person wrote.</summary>
    public const string Notes = "notes";

    /// <summary>Drafting a plan. It needs <see cref="Training"/> too, because a draft starts from what's there.</summary>
    public const string Plans = "plans";

    /// <summary>Preparing a meal or a weigh-in to log. A meal needs <see cref="Food"/> too, because it's shown with its day.</summary>
    public const string Meals = "meals";

    public static readonly IReadOnlyList<AiRight> All =
    [
        new(Food, true, "food and weight"),
        new(Training, true, "training"),
        new(Notes, false, "notes and life events"),
        new(Plans, false, "prepare plans", "A plan you write yourself isn't Gym Bro's."),
        new(Meals, false, "prepare meals and weigh-ins", "Nothing you work out yourself is in their log."),
    ];

    public static string[] AtStart() => [.. All.Where(right => right.AtStart).Select(right => right.Key)];

    /// <summary>The ones in <paramref name="chosen"/>, once each and in the order they're shown.</summary>
    public static string[] InOrder(IReadOnlyCollection<string> chosen) => [.. All.Select(right => right.Key).Where(chosen.Contains)];

    public static AiRight? Find(string key) => All.FirstOrDefault(right => right.Key == key);

    /// <summary>Whether they let an AI see anything. Preparing plans or meals alone doesn't, so connecting with only that has no use.</summary>
    public static bool SeesSomething(IEnumerable<string> keys) => keys.Any(key => Find(key) is { Does: false });

    /// <summary>What the AI is told when a tool needs something that's off, or null when it may go on.</summary>
    public static string? TurnedOff(SeesAttribute needs, Func<string, bool> may)
    {
        var blind = !needs.AnyOf.Any(may);
        var barred = needs.AndDoes is { } does && !may(does) ? Find(does) : null;
        if (!blind && barred is null)
        {
            return null;
        }

        var off = new List<string>();
        if (blind)
        {
            off.Add($"see their {string.Join(" or ", All.Where(right => needs.AnyOf.Contains(right.Key)).Select(right => right.Covers))}");
        }

        if (barred is not null)
        {
            off.Add(barred.Covers);
        }

        return $"The person has not let this connection {string.Join(" or ", off)}. They can turn {(off.Count > 1 ? "both" : "it")} on in Gym Bro: Settings, Connected AIs. "
            + (barred is not null ? $"Say so. {barred.WhenOff}" : "Say so, and don't guess the numbers.");
    }
}

/// <summary>The rights a tool needs, any one of them, and <see cref="AndDoes"/>. Every tool has it; one without can't be called (<see cref="AiGate"/>).</summary>
[AttributeUsage(AttributeTargets.Method)]
public sealed class SeesAttribute(params string[] anyOf) : Attribute
{
    public IReadOnlyList<string> AnyOf { get; } = anyOf;

    /// <summary>A right it needs as well, for a tool that does more than look.</summary>
    public string? AndDoes { get; init; }
}
