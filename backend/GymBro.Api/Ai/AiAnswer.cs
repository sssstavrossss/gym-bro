using System.Globalization;
using System.Text.Json.Serialization;
using GymBro.Api.Data;
using GymBro.Api.Endpoints;
using GymBro.Api.Logging;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol;

namespace GymBro.Api.Ai;

/// <summary>What every tool's answer starts with: the day it is for the person, and how they like to read weights.</summary>
public abstract record AiAnswer
{
    [JsonPropertyOrder(-1)]
    public DateOnly Today { get; init; }

    /// <summary>The unit to say weights in when it isn't kg. The numbers themselves are always kg.</summary>
    public string? ShowWeightsIn { get; init; }

    /// <summary>The unit to say food amounts in when it isn't grams.</summary>
    public string? ShowFoodIn { get; init; }

    /// <summary>What this answer would hold too, had the person not switched it off.</summary>
    public IReadOnlyList<string>? LeftOut { get; init; }
}

/// <summary>The person's day and units, read once for an answer.</summary>
public sealed record AiPerson(string UserId, DateOnly Today, string? ShowWeightsIn, string? ShowFoodIn)
{
    public static async Task<AiPerson> ReadAsync(AppDbContext db, string userId, TimeProvider clock, CancellationToken cancellationToken)
    {
        var units = await db.Profiles.AsNoTracking()
            .Where(row => row.UserId == userId)
            .Select(row => new { row.WeightUnit, row.FoodUnit })
            .FirstOrDefaultAsync(cancellationToken);
        return new AiPerson(
            userId,
            await ProgressEndpoints.TodayAsync(userId, db, clock, cancellationToken),
            Other(units?.WeightUnit, Units.Kilograms),
            Other(units?.FoodUnit, Units.Grams));
    }

    public T Sign<T>(T answer) where T : AiAnswer => answer with { Today = Today, ShowWeightsIn = ShowWeightsIn, ShowFoodIn = ShowFoodIn };

    private static string? Other(string? unit, string usual) => unit == usual ? null : unit;
}

/// <summary>The days a question is about, both included and none after today.</summary>
public sealed record AiDays(DateOnly From, DateOnly To)
{
    /// <summary>
    /// Reads a question's dates. With none it's the last <paramref name="usual"/> days. More than
    /// <paramref name="most"/> days is refused, not cut: an answer about other days than the ones asked for would mislead.
    /// </summary>
    public static AiDays Read(string? from, string? to, DateOnly today, int usual, int most)
    {
        var end = Date(to, "to") ?? today;
        end = end > today ? today : end;
        var start = Date(from, "from") ?? end.AddDays(1 - usual);
        if (start > end)
        {
            throw new McpException(start > today ? $"Nothing is logged after today, {today:yyyy-MM-dd}." : "`from` is after `to`.");
        }

        return end.DayNumber - start.DayNumber < most
            ? new AiDays(start, end)
            : throw new McpException($"That's more than {most} days, the most one call can cover. Ask for fewer days, or in parts.");
    }

    public static DateOnly? Date(string? text, string name)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return null;
        }

        return LogEntryRules.TryDate(text.Trim(), out var date) ? date : throw new McpException($"`{name}` must be a date like 2026-10-24.");
    }

    /// <summary>A day up to today, as a person says it: today, yesterday, Fri 2 Jan.</summary>
    public static string Name(DateOnly date, DateOnly today) => (today.DayNumber - date.DayNumber) switch
    {
        0 => "today",
        1 => "yesterday",
        _ => date.ToString("ddd d MMM", CultureInfo.InvariantCulture),
    };
}
