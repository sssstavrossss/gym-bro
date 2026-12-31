namespace GymBro.Api.Data;

/// <summary>
/// One workout done (or skipped), with its sets in order. The app makes the id, so a workout finished
/// offline can be sent again without being saved twice (docs/training.md, Data model).
/// </summary>
public sealed class WorkoutSession
{
    public Guid Id { get; set; }

    public string UserId { get; set; } = "";

    /// <summary>One of <see cref="Training.WorkoutKinds"/>.</summary>
    public string Kind { get; set; } = Training.WorkoutKinds.Strength;

    /// <summary>The day it was done, in the person's time zone.</summary>
    public DateOnly LocalDate { get; set; }

    /// <summary>The person's own name for it, or null for an unnamed free workout.</summary>
    public string? Name { get; set; }

    /// <summary>One of <see cref="Training.WorkoutStatuses"/>.</summary>
    public string Status { get; set; } = Training.WorkoutStatuses.Done;

    public DateTimeOffset? StartedAt { get; set; }

    public DateTimeOffset? EndedAt { get; set; }

    public string? Notes { get; set; }

    /// <summary>How it felt (<see cref="Training.WorkoutEfforts"/>): 1 easy, 5 steady, 10 hard, or null for not said.</summary>
    public short? Effort { get; set; }

    /// <summary>
    /// The answer to "Count it for a plan?" for a workout done outside every plan (<see cref="Training.PlanLinks"/>):
    /// "instead" (counted as the plan's next workout, so it's a plan workout now), "extra" (counted in
    /// <see cref="PlanId"/>'s totals) or "none". Null when not answered, and for a workout started from a plan.
    /// </summary>
    public string? PlanLink { get; set; }

    /// <summary>The plan workout it came from. Plans arrive in phase 3, so this is null until then.</summary>
    public Guid? PlanWorkoutId { get; set; }

    /// <summary>Its place in the plan's sequence, with <see cref="PlanWorkoutId"/>.</summary>
    public int? SequencePosition { get; set; }

    /// <summary>The plan workout whose turn it took, when that isn't its own: a swap, or a plan day copied in.</summary>
    public Guid? PlanTurnId { get; set; }

    /// <summary>
    /// The exercises the app asked for lighter in it, whatever the reason, so a try's weight waited
    /// (<see cref="Endpoints.LiftTryEndpoints"/>). Null for a workout saved by an app that didn't say.
    /// </summary>
    public string[]? LighterLifts { get; set; }

    /// <summary>
    /// Where it sat in its plan when it was saved (docs/training.md, Plan history): the plan, the version it was done
    /// with, and its block and week. Stamped by the server once and kept, so a later change can't rewrite the past.
    /// </summary>
    public Guid? PlanId { get; set; }

    public int? PlanVersion { get; set; }

    public int? PlanBlock { get; set; }

    public int? PlanWeek { get; set; }

    public DateTimeOffset CreatedAt { get; set; }

    public DateTimeOffset UpdatedAt { get; set; }

    public List<WorkoutSet> Sets { get; set; } = [];

    /// <summary>Its blocks done on the clock, as JSON (<see cref="Training.TimedBlocks"/>): "[]" for none.</summary>
    public string Blocks { get; set; } = "[]";
}
