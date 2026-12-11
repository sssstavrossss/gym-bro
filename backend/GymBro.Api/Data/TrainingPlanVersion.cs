namespace GymBro.Api.Data;

/// <summary>
/// What a plan held from a day on (docs/training.md, Plan history): its answers and workouts, as JSON with a format
/// number (<see cref="Training.PlanContent"/>). Every save that changes them adds one; none is overwritten. A workout
/// done from the plan is stamped with the number of the version it was done with.
/// </summary>
public sealed class TrainingPlanVersion
{
    public Guid Id { get; set; }

    public Guid PlanId { get; set; }

    public string UserId { get; set; } = "";

    /// <summary>1 for the plan as it was made, then 2, 3 …</summary>
    public int Number { get; set; }

    /// <summary>The person's day it was saved, and the first place in the sequence it applies to.</summary>
    public DateOnly FromDate { get; set; }

    public int FromPosition { get; set; }

    /// <summary>What made it, one of <see cref="Training.PlanVersionReasons"/>.</summary>
    public string Reason { get; set; } = Training.PlanVersionReasons.Started;

    /// <summary>The workout changed by hand, for <see cref="Training.PlanVersionReasons.Workout"/>.</summary>
    public Guid? WorkoutId { get; set; }

    /// <summary>JSON of <see cref="Training.PlanContent"/>.</summary>
    public string Content { get; set; } = "{}";

    public DateTimeOffset CreatedAt { get; set; }
}
