namespace GymBro.Api.Data;

/// <summary>
/// A plan's share link (docs/training.md → Sharing a plan): a random <see cref="Token"/> that opens the plan, read only
/// and fitted to whoever opens it. One live link per plan; stopped, it no longer opens, and a new link has a new token.
/// Plans started from it point back at it (<see cref="TrainingPlan.ShareId"/>), so the sharer sees how many.
/// </summary>
public sealed class PlanShare
{
    public Guid Id { get; set; }

    /// <summary>The link's code (<see cref="Training.PlanShares.TokenLength"/> letters and digits), not the plan's id.</summary>
    public string Token { get; set; } = "";

    /// <summary>The sharer: the plan's owner.</summary>
    public string UserId { get; set; } = "";

    public Guid PlanId { get; set; }

    public DateTimeOffset CreatedAt { get; set; }

    /// <summary>When the sharer stopped it, or null while it opens.</summary>
    public DateTimeOffset? StoppedAt { get; set; }
}
