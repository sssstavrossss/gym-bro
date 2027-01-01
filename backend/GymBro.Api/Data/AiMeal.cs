namespace GymBro.Api.Data;

/// <summary>A meal a connected AI put together from what was said, kept so the person can log it from the chat (README → Connected AIs).</summary>
public sealed class AiMeal
{
    public const int NameMax = 60;

    public Guid Id { get; set; }

    /// <summary>The order they are made in. Of one meal's versions only the newest can be logged.</summary>
    public long Number { get; set; }

    public Guid ConnectionId { get; set; }

    public string UserId { get; set; } = "";

    /// <summary>The same for a meal and everything that corrects it. At most one of them is in the log at a time.</summary>
    public Guid MealId { get; set; }

    public string Name { get; set; } = "";

    public DateOnly LocalDate { get; set; }

    public TimeOnly Time { get; set; }

    /// <summary>What was said and what it comes to, food by food (<see cref="Ai.AiMealLine"/>), JSON.</summary>
    public string Foods { get; set; } = "";

    /// <summary>The entries it is in the log as (<see cref="Ai.AiMealEntry"/>), JSON. Null until it's logged, and after Undo.</summary>
    public string? Entries { get; set; }

    public DateTimeOffset? LoggedAt { get; set; }
}
