namespace GymBro.Api.Data;

/// <summary>
/// Something that happened to a plan that isn't a change to its workouts (docs/training.md, Plan history): a lighter
/// week taken early, the answer on coming back after a break, the plan ending. Blocks aren't events: they're read from
/// the workouts' stamps.
/// </summary>
public sealed class TrainingPlanEvent
{
    public Guid Id { get; set; }

    public Guid PlanId { get; set; }

    public string UserId { get; set; } = "";

    /// <summary>One of <see cref="Training.PlanEventKinds"/>.</summary>
    public string Kind { get; set; } = "";

    /// <summary>The person's day it happened.</summary>
    public DateOnly On { get; set; }

    /// <summary>The place in the sequence it happened at, when it has one (a lighter week's first workout).</summary>
    public int? Position { get; set; }

    /// <summary>A word more: the answer after a break, or why the plan ended.</summary>
    public string? Detail { get; set; }

    public DateTimeOffset CreatedAt { get; set; }
}
