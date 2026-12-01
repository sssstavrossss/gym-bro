using System.Text.Json;

namespace GymBro.Api.Training;

/// <summary>
/// The 3 or 4 key points at the top of an exercise's how-to card (README → Exercise library → Key points), from
/// <c>exercise-key-points.json</c>. They were written once from each exercise's steps
/// (<c>tools/exercise-key-points/write.cs</c>), reviewed and committed, so nothing is generated while the app runs.
/// An exercise without steps has none.
/// </summary>
public static class ExerciseKeyPoints
{
    private static readonly Lazy<IReadOnlyDictionary<string, IReadOnlyList<string>>> Loaded = new(Load);

    public static IReadOnlyDictionary<string, IReadOnlyList<string>> All => Loaded.Value;

    public static IReadOnlyList<string> For(string exerciseId) => All.GetValueOrDefault(exerciseId) ?? [];

    private static IReadOnlyDictionary<string, IReadOnlyList<string>> Load()
    {
        var assembly = typeof(ExerciseKeyPoints).Assembly;
        var name = assembly.GetManifestResourceNames().Single(resource => resource.EndsWith("exercise-key-points.json", StringComparison.Ordinal));
        using var stream = assembly.GetManifestResourceStream(name) ?? throw new InvalidOperationException("exercise-key-points.json is missing.");
        var read = JsonSerializer.Deserialize<Dictionary<string, List<string>>>(stream) ?? [];
        return read.ToDictionary(pair => pair.Key, pair => (IReadOnlyList<string>)pair.Value, StringComparer.Ordinal);
    }
}
