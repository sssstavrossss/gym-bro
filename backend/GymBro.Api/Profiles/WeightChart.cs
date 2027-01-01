using GymBro.Api.Nutrition;

namespace GymBro.Api.Profiles;

/// <summary>A day on the weight graph. In a gap with no trend, and before the first weigh-in, there is nothing to draw.</summary>
public sealed record WeightChartPoint(
    DateOnly Date,
    decimal? TrendKg,
    decimal? WeighInKg,
    decimal? BandKg,
    bool RealWeighIn,
    bool Estimated,
    bool Gap,
    bool Measured);

/// <summary>The weight graph's days, for the app and for the cards an AI's chat shows, so both draw the same line.</summary>
public static class WeightChart
{
    public const int Days = 30;

    /// <summary>The last <paramref name="length"/> days of a trend, each one listed.</summary>
    public static IReadOnlyList<WeightChartPoint> Points(TrendSeries trend, int length)
    {
        var days = trend.Days.ToDictionary(day => day.Date);
        return
        [
            .. Enumerable.Range(0, length).Select(index => trend.AsOf.AddDays(index + 1 - length)).Select(date =>
                days.TryGetValue(date, out var day)
                    ? new WeightChartPoint(
                        date,
                        day.Gap ? null : day.TrendKg,
                        day.WeighInKg,
                        day.Gap ? null : day.BandKg,
                        day.Real,
                        day.Estimated,
                        day.Gap,
                        day.Measured && !day.Gap)
                    : new WeightChartPoint(date, null, null, null, false, false, false, false)),
        ];
    }
}
