namespace GymBro.Api.Data;

/// <summary>A weigh-in a connected AI put together from what was said, kept so the person can log it from the chat (README → Connected AIs).</summary>
public sealed class AiWeighIn
{
    public const int SaidMax = 20;

    public Guid Id { get; set; }

    /// <summary>The order they are made in. Of those for one day, or of one weigh-in's versions, only the newest can be logged.</summary>
    public long Number { get; set; }

    public Guid ConnectionId { get; set; }

    public string UserId { get; set; } = "";

    /// <summary>The same for a weigh-in and everything that corrects it, so a correction can move it to another day.</summary>
    public Guid WeighInId { get; set; }

    public DateOnly LocalDate { get; set; }

    public decimal Kg { get; set; }

    /// <summary>The weight as it was said, when that wasn't in the unit the person uses.</summary>
    public string? Said { get; set; }

    /// <summary>What logging it did to each day it touched (<see cref="Ai.AiWeighInChange"/>), JSON. Null until it's logged, and after Undo.</summary>
    public string? Changes { get; set; }

    /// <summary>The day's weigh-in has this as its time too, for as long as it stays the way it was logged.</summary>
    public DateTimeOffset? LoggedAt { get; set; }
}
