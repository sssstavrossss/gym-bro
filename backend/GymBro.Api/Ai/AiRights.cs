namespace GymBro.Api.Ai;

/// <summary>One thing a person can let an AI do.</summary>
/// <param name="AtStart">On when a new connection is made.</param>
/// <param name="Covers">What it lets the AI see, for a sentence.</param>
public sealed record AiRight(string Key, bool AtStart, string Covers);

/// <summary>
/// What a connected AI may see (README → Connected AIs). A connection keeps the keys that are on, so a right added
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

    public static readonly IReadOnlyList<AiRight> All =
    [
        new(Food, true, "food and weight"),
        new(Training, true, "training"),
        new(Notes, false, "notes and life events"),
    ];

    public static string[] AtStart() => [.. All.Where(right => right.AtStart).Select(right => right.Key)];

    /// <summary>The ones in <paramref name="chosen"/>, once each and in the order they're shown.</summary>
    public static string[] InOrder(IReadOnlyCollection<string> chosen) => [.. All.Select(right => right.Key).Where(chosen.Contains)];

    public static AiRight? Find(string key) => All.FirstOrDefault(right => right.Key == key);

    /// <summary>What the AI is told when it asks for something and every one of <paramref name="needs"/> is off.</summary>
    public static string TurnedOff(IEnumerable<string> needs) =>
        $"The person has not let this connection see their {string.Join(" or ", All.Where(right => needs.Contains(right.Key)).Select(right => right.Covers))}. "
        + "They can turn it on in Gym Bro: Settings, Connected AIs. Say so, and don't guess the numbers.";
}

/// <summary>The rights a tool needs, any one of them. Every tool has it; one without can't be called (<see cref="AiGate"/>).</summary>
[AttributeUsage(AttributeTargets.Method)]
public sealed class SeesAttribute(params string[] anyOf) : Attribute
{
    public IReadOnlyList<string> AnyOf { get; } = anyOf;
}
