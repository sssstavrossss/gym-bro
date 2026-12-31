namespace GymBro.Api.Data;

/// <summary>Swaps a connected AI prepared for a plan that runs, kept so the person can save them from the chat (README → Connected AIs).</summary>
public sealed class AiPlanSwap
{
    public Guid Id { get; set; }

    /// <summary>The order they are made in. Only a connection's newest can be saved.</summary>
    public long Number { get; set; }

    public Guid ConnectionId { get; set; }

    public string UserId { get; set; } = "";

    public Guid PlanId { get; set; }

    /// <summary>The swaps as they were said (<see cref="Ai.AiSwapAsk"/>), JSON. They are made from this again when they're saved.</summary>
    public string Asks { get; set; } = "";

    /// <summary>A hash of the plan's workouts without the swaps and with them. With others now, it isn't that change any more.</summary>
    public string Mark { get; set; } = "";

    /// <summary>The plan's workouts from before they were saved, JSON, for Undo. Null until then, and after Undo.</summary>
    public string? Before { get; set; }

    public DateTimeOffset? SavedAt { get; set; }
}
