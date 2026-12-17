namespace GymBro.Api.Data;

/// <summary>
/// A change to one week of a plan, made from Fix on a clash (docs/training.md → Plans side by side): a workout moved
/// to another day, two of the plan's workouts swapped, lighter legs, or a clash kept as it is. Just for that week:
/// older weeks' changes are dropped. The app places the workouts and reads the clashes; the server keeps the changes.
/// </summary>
public sealed class PlanWeekChange
{
    public Guid Id { get; set; }

    public string UserId { get; set; } = "";

    public Guid PlanId { get; set; }

    /// <summary>The first day of the week it changes (<see cref="Training.TrainingNumbers.WeekStart"/>).</summary>
    public DateOnly Week { get; set; }

    /// <summary>One of <see cref="Training.WeekChangeKinds"/>: move, swap, lighter or keep.</summary>
    public string Kind { get; set; } = Training.WeekChangeKinds.Move;

    /// <summary>The place in the plan's sequence it's about: the workout moved, swapped, made lighter or kept.</summary>
    public int Position { get; set; }

    /// <summary>Swap: the other place. Keep: the place in the other plan.</summary>
    public int? Other { get; set; }

    /// <summary>Keep: the other plan in the clash.</summary>
    public Guid? OtherPlanId { get; set; }

    /// <summary>Move: the plan's day the workout leaves, and the day it goes to.</summary>
    public DateOnly? FromDate { get; set; }

    public DateOnly? ToDate { get; set; }

    public DateTimeOffset CreatedAt { get; set; }
}
