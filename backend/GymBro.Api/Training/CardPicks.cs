namespace GymBro.Api.Training;

/// <summary>
/// The Training numbers card's picks (docs/training.md → Training numbers card): the Big three are three different
/// lifts, and Your lifts up to <see cref="CardSettings.Lines"/> different exercises outside them, each a lift or a
/// body-weight move with a share of body weight. An empty list goes back to the defaults (saved as null).
/// </summary>
public static class CardPicks
{
    public const string BigThreeInvalid = "The big three are three different lifts from the library.";
    public const string LiftsInvalid = "Your lifts are up to three different lifts from the library, none of them in the big three.";

    /// <summary>Whether the card can draw the exercise: a lift, or a body-weight move it knows the share of.</summary>
    public static bool Draws(string exerciseId, ExerciseLibrary library, TrainingNumbers numbers) =>
        library.Find(exerciseId)?.Measure is { } measure
        && (measure == ExerciseMeasure.WeightReps || (measure == ExerciseMeasure.Reps && numbers.BodyWeightShares.ContainsKey(exerciseId)));

    /// <summary>Three different lifts, or null for the defaults. <c>ok</c> is false when the list is wrong.</summary>
    public static (bool Ok, string[]? Clean) BigThree(IReadOnlyList<string?> ids, ExerciseLibrary library, TrainingNumbers numbers)
    {
        if (ids.Count == 0)
        {
            return (true, null);
        }

        var clean = ids.OfType<string>().Distinct(StringComparer.Ordinal).ToArray();
        var ok = ids.Count == 3 && clean.Length == 3
            && clean.All(id => library.Find(id)?.Measure == ExerciseMeasure.WeightReps);
        return ok ? (true, clean) : (false, null);
    }

    /// <summary>Up to <see cref="CardSettings.Lines"/> exercises outside <paramref name="bigThree"/>, or null for the defaults.</summary>
    public static (bool Ok, string[]? Clean) Lifts(IReadOnlyList<string?> ids, IReadOnlyList<string> bigThree, ExerciseLibrary library, TrainingNumbers numbers)
    {
        if (ids.Count == 0)
        {
            return (true, null);
        }

        var clean = ids.OfType<string>().Distinct(StringComparer.Ordinal).ToArray();
        var ok = clean.Length == ids.Count && clean.Length <= numbers.Card.Lines
            && clean.All(id => !bigThree.Contains(id) && Draws(id, library, numbers));
        return ok ? (true, clean) : (false, null);
    }
}
