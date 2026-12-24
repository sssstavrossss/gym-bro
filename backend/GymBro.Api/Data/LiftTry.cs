namespace GymBro.Api.Data;

/// <summary>
/// One answer about one stuck lift (docs/training.md → Stuck lifts): a thing tried, or leave it be. At most one is
/// open for a lift; one confirmed over it marks it replaced, so Undo can bring it back.
/// </summary>
public sealed class LiftTry
{
    public Guid Id { get; set; }

    public string UserId { get; set; } = "";

    public string ExerciseId { get; set; } = "";

    /// <summary>The plan it changed, or null for leave.</summary>
    public Guid? PlanId { get; set; }

    /// <summary>One of <see cref="Training.TryKinds"/>: sets, reps, swap, easier, lighter or leave.</summary>
    public string Kind { get; set; } = Training.TryKinds.Leave;

    /// <summary>The person's days it starts and ends.</summary>
    public DateOnly From { get; set; }

    public DateOnly Until { get; set; }

    /// <summary>The weight to start at, when it has one.</summary>
    public decimal? Kg { get; set; }

    /// <summary>Swap: the exercise it brought in.</summary>
    public string? SwapTo { get; set; }

    /// <summary>What it did to the plan, a <see cref="Training.TryChanges"/>.</summary>
    public string Changes { get; set; } = "";

    /// <summary>One of <see cref="Training.TryStates"/>: open, kept, back or replaced.</summary>
    public string State { get; set; } = Training.TryStates.Open;

    /// <summary>Until this day the lift isn't brought up again.</summary>
    public DateOnly? QuietUntil { get; set; }

    /// <summary>The open answer this one replaced.</summary>
    public Guid? ReplacedId { get; set; }

    public DateTimeOffset CreatedAt { get; set; }

    public DateTimeOffset UpdatedAt { get; set; }
}
