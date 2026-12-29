namespace GymBro.Api.Data;

/// <summary>One thing a connected AI looked at: which tool and which days, never what it said.</summary>
public sealed class AiCall
{
    public Guid Id { get; set; }

    public Guid ConnectionId { get; set; }

    public DateTimeOffset At { get; set; }

    /// <summary>The tool's name, such as get_week.</summary>
    public string Tool { get; set; } = "";

    /// <summary>The person's days it covered, or null when the tool isn't about days.</summary>
    public DateOnly? FromDate { get; set; }

    public DateOnly? ToDate { get; set; }
}
