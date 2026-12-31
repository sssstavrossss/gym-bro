using GymBro.Api.Training;
using ModelContextProtocol;

namespace GymBro.Api.Ai;

/// <summary>
/// The exercise a person means: by the library's name for it, by Strong's or Hevy's, or by a few words of one
/// ("hack squats", "incline press"). One that isn't clear is asked about, never guessed.
/// </summary>
public static class AiExercises
{
    /// <summary>How many exercises a refusal names.</summary>
    private const int MostNamed = 8;

    private static readonly Lazy<ILookup<string, HashSet<string>>> Names = new(() =>
        ExerciseCatalog.Current.All.Select(item => (item.Id, item.Name))
            .Concat(ExerciseMatcher.Aliases.Select(alias => (Id: alias.Value, Name: alias.Key)))
            .ToLookup(item => item.Id, item => Words(item.Name), StringComparer.Ordinal));

    private static readonly Lazy<IReadOnlyCollection<string>> Library = new(() => [.. ExerciseCatalog.Current.All.Select(item => item.Id)]);

    /// <summary>The ones of <paramref name="ids"/> a name means: one when it's clear, several when it could be any of them.</summary>
    public static IReadOnlyList<string> Meant(string name, IReadOnlyCollection<string> ids)
    {
        if (Named(name, ids) is { } one)
        {
            return [one];
        }

        // The library's own name means that exercise and no other, whether it's one of these or not.
        return ExerciseMatcher.Match(name) is { } known && string.Equals(AiWorkouts.ExerciseName(known), name.Trim(), StringComparison.OrdinalIgnoreCase)
            ? []
            : Close(name, ids);
    }

    /// <summary>The library's name for what a person called an exercise, or their own words where that isn't clear.</summary>
    public static string Called(string name) => Named(name, Library.Value) is { } id ? AiWorkouts.ExerciseName(id) : name.Trim();

    /// <summary>The one exercise of the whole library a name means.</summary>
    public static string InLibrary(string name) => Meant(name, Library.Value) switch
    {
        [var one] => one,
        [] => throw new McpException($"Gym Bro has no exercise called \"{name.Trim()}\". get_plan has the names of the ones in their plan."),
        var close => throw Which(name, close),
    };

    /// <summary>
    /// The exercise to swap to. Words that fit several mean the one of them Gym Bro itself offers for
    /// <paramref name="from"/>, on the plan's equipment and clear of what to go easy on. With none or several of those, it's asked.
    /// </summary>
    public static Exercise ForSwap(string name, Exercise from, PlanAnswers answers)
    {
        var library = ExerciseCatalog.Current;
        if (Named(name, Library.Value) is { } named)
        {
            return library.Find(named)!;
        }

        var fits = Swaps.For(from, library, EquipmentPresets.KitOf(answers.Equipment), answers.GoEasy).Select(option => option.Id).ToList();
        var close = Close(name, Library.Value);
        return fits.Where(close.Contains).ToList() switch
        {
            [var one] => library.Find(one)!,
            var fitting when close.Count > 0 => throw Which(name, [.. fitting.Union(close)]),
            _ => throw new McpException($"Gym Bro has no exercise called \"{name.Trim()}\". These fit instead of {from.Name}: {Listed(fits)}. Ask which one they want."),
        };
    }

    public static McpException Which(string name, IReadOnlyList<string> ids) => new($"Which one is \"{name.Trim()}\"? {Listed(ids)}.");

    private static string Listed(IEnumerable<string> ids) => string.Join(", ", ids.Take(MostNamed).Select(AiWorkouts.ExerciseName));

    /// <summary>The one of <paramref name="ids"/> that has the whole name, in any order of its words.</summary>
    private static string? Named(string name, IReadOnlyCollection<string> ids)
    {
        if (ExerciseMatcher.Match(name) is { } known && ids.Contains(known))
        {
            return known;
        }

        var words = Words(name);
        return ids.Where(id => Names.Value[id].Any(words.SetEquals)).Distinct().ToList() is [var one] ? one : null;
    }

    /// <summary>The ones of <paramref name="ids"/> with all the words of a name in theirs.</summary>
    private static IReadOnlyList<string> Close(string name, IReadOnlyCollection<string> ids)
    {
        var words = Words(name);
        return [.. ids.Where(id => Names.Value[id].Any(words.IsSubsetOf)).Distinct()];
    }

    /// <summary>A name's words, "presses" as "press" and "squats" as "squat".</summary>
    private static HashSet<string> Words(string name) => [.. ExerciseMatcher.Words(name).Split(' ').Select(One)];

    private static string One(string word) => word switch
    {
        _ when word.EndsWith("sses", StringComparison.Ordinal) || word.EndsWith("ches", StringComparison.Ordinal) => word[..^2],
        _ when word.EndsWith('s') && !word.EndsWith("ss", StringComparison.Ordinal) => word[..^1],
        _ => word,
    };
}
