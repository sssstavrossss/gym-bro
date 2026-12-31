namespace GymBro.Api.Data;

/// <summary>A plan a connected AI drafted, kept so the person can save it from the chat (README → Connected AIs).</summary>
public sealed class AiPlanDraft
{
    public Guid Id { get; set; }

    /// <summary>The order drafts are made in. Only a connection's newest can be saved.</summary>
    public long Number { get; set; }

    public Guid ConnectionId { get; set; }

    public string UserId { get; set; } = "";

    /// <summary>What was said for it (<see cref="Ai.AiDraftAsk"/>), JSON. The plan is made from it again when it's saved.</summary>
    public string Ask { get; set; } = "";

    /// <summary>A hash of the plan as it was shown and of what it was made from. With another one now, it isn't that draft any more.</summary>
    public string Mark { get; set; } = "";

    /// <summary>The plan it was saved as. Null before that, after Undo, and once that plan is deleted.</summary>
    public Guid? PlanId { get; set; }

    /// <summary>Your training from before it was saved (<see cref="Training.TrainingSettings"/>), JSON, for Undo. Null when there was none.</summary>
    public string? TrainingBefore { get; set; }
}
