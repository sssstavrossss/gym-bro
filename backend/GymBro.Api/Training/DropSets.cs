namespace GymBro.Api.Training;

/// <summary>
/// Drop sets (README, *Drop sets*; issue #294): what one counts for among sets, in the Workout done tile, History and a
/// muscle's week. Short and straight after its set, it counts half. Volume and reps keep it whole. Same rule as the
/// frontend's lib/dropSets.ts.
/// </summary>
public static class DropSets
{
    public const decimal Counts = 0.5m;
}
