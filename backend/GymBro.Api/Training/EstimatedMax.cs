namespace GymBro.Api.Training;

/// <summary>
/// An estimated max with how far off it may be: <see cref="Low"/> to <see cref="High"/> from the set's reps to failure
/// (reps + RIR). Above <see cref="EstimateSettings.RoughAbove"/> reps to failure it's <see cref="Rough"/>. Days and
/// bests are compared on <see cref="Value"/>: in the same rep range the error is about the same each time.
/// </summary>
public sealed record Estimate(decimal Value, decimal Low, decimal High, int ToFailure, bool Rough);

/// <summary>
/// Estimated one-rep max, Epley with reps in reserve: kg × (1 + (reps + RIR) / 30) (docs/training.md → Rules).
/// A set counts when it's a working set with a weight and 1 to <see cref="MaxReps"/> reps; no RIR counts as 0.
/// </summary>
public static class EstimatedMax
{
    /// <summary>Past this many reps the estimate drifts too far to call a best (<see cref="TrainingNumbers"/>).</summary>
    public static int MaxReps => TrainingNumbers.Current.EstimatedMax.MaxReps;

    public static decimal? Of(string type, decimal? kg, int? reps, int? rir) => Of(type, kg, reps, rir, TrainingNumbers.Current);

    public static decimal? Of(string type, decimal? kg, int? reps, int? rir, TrainingNumbers numbers)
    {
        if (type != SetTypes.Working || kg is not > 0 || reps is not >= 1 || reps > numbers.EstimatedMax.MaxReps)
        {
            return null;
        }

        return Math.Round(kg.Value * (30 + reps.Value + Math.Max(0, rir ?? 0)) / 30, 2, MidpointRounding.AwayFromZero);
    }

    /// <summary>The estimate with its range, or null for a set that doesn't count. Halves round up, as on the phone.</summary>
    public static Estimate? With(string type, decimal? kg, int? reps, int? rir, TrainingNumbers numbers)
    {
        if (Of(type, kg, reps, rir, numbers) is not decimal value)
        {
            return null;
        }

        var toFailure = reps!.Value + Math.Max(0, rir ?? 0);
        var spread = SpreadFor(toFailure, numbers.EstimatedMax);
        return new Estimate(
            value,
            Math.Round(value * (1 - spread), 2, MidpointRounding.AwayFromZero),
            Math.Round(value * (1 + spread), 2, MidpointRounding.AwayFromZero),
            toFailure,
            toFailure > numbers.EstimatedMax.RoughAbove);
    }

    /// <summary>The spread of the first band that reaches <paramref name="toFailure"/>; past the last, the last one's.</summary>
    public static decimal SpreadFor(int toFailure, EstimateSettings settings)
    {
        foreach (var band in settings.Spreads)
        {
            if (toFailure <= band.ToFailure)
            {
                return band.Spread;
            }
        }

        return settings.Spreads.Count > 0 ? settings.Spreads[^1].Spread : 0;
    }
}
