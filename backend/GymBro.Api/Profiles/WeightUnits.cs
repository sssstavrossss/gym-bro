using System.Globalization;
using GymBro.Api.Data;
using GymBro.Api.Nutrition;

namespace GymBro.Api.Profiles;

/// <summary>A weight in the unit the person uses. The app does the same for what it shows (lib/units.ts).</summary>
public static class WeightUnits
{
    public const decimal KgPerPound = 0.45359237m;

    /// <summary>To the two decimals a weight is stored with.</summary>
    public static decimal ToKg(decimal value, string unit) =>
        decimal.Round(unit == Units.Pounds ? value * KgPerPound : value, 2, MidpointRounding.AwayFromZero);

    public static string Text(decimal kg, string unit) =>
        $"{TrendWeight.FormatOneDecimal(unit == Units.Pounds ? kg / KgPerPound : kg)} {unit}";

    /// <summary>As it was said: 180 lb, not 180.0 lb.</summary>
    public static string AsSaid(decimal value, string unit) => $"{value.ToString("0.##", CultureInfo.InvariantCulture)} {unit}";
}
