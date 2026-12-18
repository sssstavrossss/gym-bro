namespace GymBro.Api.Data;

/// <summary>
/// A plan someone imported (docs/training.md → Importing a plan): read from their text, photos or a PDF, made from
/// their workouts, or saved from a share link. It's kept as they checked it, listed under Imported in Pick a plan, and
/// fitted again each time it's opened; Use it now starts a plan from it (<see cref="TrainingPlan.ImportedId"/>).
/// Nothing that was sent to be read is kept: only what came of it.
/// </summary>
public sealed class ImportedPlan
{
    public Guid Id { get; set; }

    public string UserId { get; set; } = "";

    /// <summary>One of <see cref="Training.PlanKinds"/>: the kind picked when it was imported.</summary>
    public string Kind { get; set; } = Training.PlanKinds.Gym;

    /// <summary>Its name, or empty for the app's ("Imported plan").</summary>
    public string Name { get; set; } = "";

    /// <summary>Where it came from, one of <see cref="Training.ImportSources"/>.</summary>
    public string Source { get; set; } = Training.ImportSources.Text;

    /// <summary>How many photos it was read from; null for any other source.</summary>
    public int? Photos { get; set; }

    /// <summary>The days it names, 0 = Monday; empty when it names none.</summary>
    public int[] Weekdays { get; set; } = [];

    /// <summary>JSON list of <see cref="Training.ImportedWorkout"/>, as checked.</summary>
    public string Workouts { get; set; } = "[]";

    /// <summary>JSON list of <see cref="Training.NotKept"/>: what the plan says that isn't kept.</summary>
    public string NotKept { get; set; } = "[]";

    /// <summary>
    /// A Cardio plan read with its weeks: JSON list of <see cref="Training.WrittenWeek"/> (a run for each workout each
    /// week), and the minutes of brisk walking before every run. Null for a plan without weeks.
    /// </summary>
    public string? Weeks { get; set; }

    public int? WarmUp { get; set; }

    /// <summary>
    /// Saved from a share link: the link (null once the sharer's plan is deleted), the library plan it shares as
    /// written (started as the library's, with its weeks), and the sharer's goal, priorities and lighter week.
    /// </summary>
    public Guid? ShareId { get; set; }

    public string? LibraryId { get; set; }

    public string? Goal { get; set; }

    public string[] Priorities { get; set; } = [];

    public bool LighterWeek { get; set; } = true;

    public DateTimeOffset CreatedAt { get; set; }

    public DateTimeOffset UpdatedAt { get; set; }
}
