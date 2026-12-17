namespace GymBro.Api.Data;

/// <summary>
/// Life happens (docs/training.md → Life events): a stretch of days when life changes the training. It sits above the
/// plans: every running plan follows it. One of each kind at a time; different kinds can overlap.
/// </summary>
public sealed class LifeEvent
{
    public Guid Id { get; set; }

    public string UserId { get; set; } = "";

    /// <summary>One of <see cref="Training.LifeKinds"/>: away, sick (Not 100%), sore, busy, race.</summary>
    public string Kind { get; set; } = Training.LifeKinds.Away;

    /// <summary>The first and last day, the person's days, both included.</summary>
    public DateOnly FromDate { get; set; }

    public DateOnly ToDate { get; set; }

    /// <summary>
    /// How it goes (<see cref="Training.LifeModes"/>): Away "none" or "kit", Not 100% "lighter" or "rest", Busy
    /// "short" or "fewer"; a race's type (<see cref="Training.RaceTypes"/>). Null for Sore or hurt.
    /// </summary>
    public string? Mode { get; set; }

    /// <summary>Away with kit: what's there, as plan equipment ("dumbbells").</summary>
    public string[] Equipment { get; set; } = [];

    /// <summary>Away with kit, or Busy with shorter workouts: the minutes a workout has.</summary>
    public int? Minutes { get; set; }

    /// <summary>Sore or hurt: the joints to work around, as Go easy on's (<see cref="Training.Joints"/>).</summary>
    public string[] Joints { get; set; } = [];

    /// <summary>Busy with fewer days: each plan's days that week, "plan-id=2".</summary>
    public string[] PlanDays { get; set; } = [];

    /// <summary>
    /// Sore or hurt, asked on its last day: "yes" (back in), "more" (a week more) or "keep" (Go easy for good). A race,
    /// on its day or after: "raced" or "skipped" (<see cref="Training.RaceResults"/>).
    /// </summary>
    public string? Answer { get; set; }

    /// <summary>A race's name ("Berlin"), optional, up to <see cref="Training.RaceSettings.NameMax"/> characters.</summary>
    public string? Name { get; set; }

    /// <summary>A race raced: the time it took, when given. Its session (History, This week) is the workout with the race's id.</summary>
    public int? Seconds { get; set; }

    /// <summary>An optional note, up to <see cref="Training.LifeSettings.NoteMax"/> characters.</summary>
    public string? Note { get; set; }

    public DateTimeOffset CreatedAt { get; set; }

    public DateTimeOffset UpdatedAt { get; set; }
}
