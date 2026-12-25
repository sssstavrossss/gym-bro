namespace GymBro.Api.Data;

/// <summary>
/// A training plan: the setup's answers and the workouts made from them, in sequence order (docs/training.md, Data
/// model). Plans are kept as a record (Plan history): one is active per kind, and an ended one stays with its versions
/// (<see cref="TrainingPlanVersion"/>) and events (<see cref="TrainingPlanEvent"/>) until it is deleted.
/// </summary>
public sealed class TrainingPlan
{
    public Guid Id { get; set; }

    public string UserId { get; set; } = "";

    /// <summary>Its own name, or null for the split's ("Upper / Lower").</summary>
    public string? Name { get; set; }

    /// <summary>What it's for, one of <see cref="Training.PlanKinds"/>. One active plan per kind.</summary>
    public string Kind { get; set; } = Training.PlanKinds.Gym;

    /// <summary>What its workouts log by default, one of <see cref="Training.PlanLogs"/>.</summary>
    public string Log { get; set; } = Training.PlanLogs.Sets;

    /// <summary>Where it came from, one of <see cref="Training.PlanSources"/>, and the plan it came from, if any.</summary>
    public string Source { get; set; } = Training.PlanSources.Built;

    public Guid? SourcePlanId { get; set; }

    /// <summary>The library plan it was picked from (<see cref="Training.PlanLibrary"/>), or null.</summary>
    public string? LibraryId { get; set; }

    /// <summary>The share link it was started from (<see cref="PlanShare"/>), or null; null again once the sharer's plan is deleted.</summary>
    public Guid? ShareId { get; set; }

    /// <summary>The imported plan it was started from (<see cref="ImportedPlan"/>), or null; null again once that's deleted.</summary>
    public Guid? ImportedId { get; set; }

    /// <summary><see cref="Training.PlanStatuses.Active"/> or <see cref="Training.PlanStatuses.Ended"/>.</summary>
    public string Status { get; set; } = Training.PlanStatuses.Active;

    /// <summary>The person's day it ended, and why (<see cref="Training.PlanEndReasons"/>). Null while active.</summary>
    public DateOnly? EndedOn { get; set; }

    public string? EndReason { get; set; }

    /// <summary>One of <see cref="Training.PlanGoals"/>.</summary>
    public string Goal { get; set; } = Training.PlanGoals.Muscle;

    /// <summary>Days of the week, 0 = Monday. They only date sessions on the calendar.</summary>
    public int[] Weekdays { get; set; } = [];

    public int Minutes { get; set; }

    /// <summary>One of <see cref="Training.Experience"/>.</summary>
    public string Experience { get; set; } = Training.Experience.Some;

    /// <summary><see cref="Training.EquipmentPresets"/> names.</summary>
    public string[] Equipment { get; set; } = [];

    /// <summary><see cref="Training.Joints"/> names. Stored, because the generator uses them.</summary>
    public string[] GoEasy { get; set; } = [];

    public bool EaseIn { get; set; }

    /// <summary>A mobility warm-up before each workout (<see cref="Training.Mobility"/>).</summary>
    public bool WarmUp { get; set; }

    /// <summary>A cool-down of stretches after each workout (<see cref="Training.Mobility"/>).</summary>
    public bool CoolDown { get; set; }

    /// <summary>What the plan grows first (<see cref="Training.Priorities"/>): empty is Balanced.</summary>
    public string[] Priorities { get; set; } = [];

    /// <summary>One of <see cref="Training.Splits"/>.</summary>
    public string Split { get; set; } = Training.Splits.FullBody;

    public int BlockWeeks { get; set; }

    /// <summary>
    /// Each block ends with a lighter week. Off, the weeks of a block all work, and a lighter week comes only when
    /// asked for (<see cref="LighterPlaces"/>). On unless turned off.
    /// </summary>
    public bool LighterWeek { get; set; } = true;

    /// <summary>
    /// The places in the sequence where a lighter week taken early began (Go lighter, race week), in order. Each runs a
    /// week of workouts, then a new block starts. Emptied when the sequence starts again. Only the last can still be
    /// ahead (<see cref="LastLighter"/>).
    /// </summary>
    public int[] LighterPlaces { get; set; } = [];

    /// <summary>The last of <see cref="LighterPlaces"/>, or null.</summary>
    public int? LastLighter => LighterPlaces is [.., var last] ? last : null;

    /// <summary>
    /// How many blocks the plan had had when its sequence last started again (Start the block again, a new split): its
    /// first block counts on from them, so no two blocks of a plan share a number.
    /// </summary>
    public int BlocksBefore { get; set; }

    /// <summary>
    /// The days a week the plan had in its sequence before these, in order, each with the place it had them until, so a
    /// change of days doesn't recount the weeks done. Emptied when the sequence starts again.
    /// </summary>
    public IReadOnlyList<Training.PastDays> PastDays { get; set; } = [];

    /// <summary>
    /// The workouts of its sequence in the order they take turns, with the ones an edit has dropped where they were
    /// (<see cref="Training.PlanTurns"/>), so the turn goes on from one of those too. Empty while it has dropped none,
    /// and when the sequence starts again.
    /// </summary>
    public Guid[] TurnOrder { get; set; } = [];

    /// <summary>
    /// The weekday (0 = Monday) the person put its first workout on, for a Cardio or Mobility plan whose workouts they
    /// gave their days; the others follow on the next ones. Missed days move the workouts on and leave this, so Use
    /// again starts from the days they chose (<see cref="Training.ScratchPlans.FirstDay"/>). Null when the plan only
    /// has an order: built, from the library, imported or shared.
    /// </summary>
    public int? FirstDay { get; set; }

    /// <summary>
    /// Back after a break (docs/training.md → Long breaks): the day the plan's question was answered, and the answer,
    /// <see cref="Training.PlanReturns"/>. A break that began before it isn't asked about again.
    /// </summary>
    public DateOnly? ReturnOn { get; set; }

    public string? ReturnChoice { get; set; }

    /// <summary>
    /// What "Start the block again" replaced, so changing the answer before the first workout back can put it back:
    /// JSON of <see cref="Training.PlanReturns.Undo"/>. Null otherwise.
    /// </summary>
    public string? ReturnUndo { get; set; }

    /// <summary>
    /// Made the main plan by hand (docs/training.md → Plans side by side): on a clash, the other plans give way first.
    /// With none set, the main plan is the one started first (<see cref="Training.SideBySide.MainOf"/>).
    /// </summary>
    public bool Main { get; set; }

    /// <summary>The person's day the plan began, kept when the plan is changed.</summary>
    public DateOnly StartDate { get; set; }

    /// <summary>JSON list of <see cref="Training.PlanWorkout"/>, in sequence order.</summary>
    public string Workouts { get; set; } = "[]";

    public DateTimeOffset CreatedAt { get; set; }

    public DateTimeOffset UpdatedAt { get; set; }
}
