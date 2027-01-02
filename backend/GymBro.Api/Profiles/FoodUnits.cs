using System.Globalization;
using GymBro.Api.Data;
using GymBro.Api.Logging;

namespace GymBro.Api.Profiles;

/// <summary>An amount of food in the unit the person uses. The app does the same for what it shows (lib/foodUnits.ts).</summary>
public static class FoodUnits
{
    public const decimal GramsPerOunce = 28.349523125m;

    public const decimal MillilitresPerFluidOunce = 29.5735295625m;

    /// <summary>Grams or millilitres as they are, or in ounces with one decimal: 113.4 g is 4 oz.</summary>
    public static string Text(decimal amount, string unit, string setting) => (LogEntryRules.NormalizeUnit(unit), setting) switch
    {
        ("ml", Units.Ounces) => $"{Ounces(amount / MillilitresPerFluidOunce)} fl oz",
        (_, Units.Ounces) => $"{Ounces(amount / GramsPerOunce)} oz",
        ("ml", _) => $"{Number(amount)} ml",
        _ => $"{Number(amount)} g",
    };

    public static string Number(decimal amount) => amount.ToString("0.##", CultureInfo.InvariantCulture);

    private static string Ounces(decimal amount) => Number(decimal.Round(amount, 1, MidpointRounding.AwayFromZero));
}
