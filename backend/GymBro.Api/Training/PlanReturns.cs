using System.Text.Json;
using GymBro.Api.Data;

namespace GymBro.Api.Training;

/// <summary>
/// Back to a plan after a break (docs/training.md → Long breaks): with no workout done for
/// <see cref="EaseBackSettings.AwayDays"/> or more, Up next asks once how to go on. Start the block again (week 1,
/// from the first workout, easing in) or pick up where you left are answered here; Make a new plan and End the plan
/// are the plan's own PUT and DELETE. The answer can change until the first workout back.
/// </summary>
public static class PlanReturns
{
    public const string Again = "again";
    public const string PickUp = "pickup";

    public static readonly IReadOnlyList<string> All = [Again, PickUp];

    public const string Invalid = "Choose again or pickup.";
    public const string NotAway = "There's no break to come back from: a workout was done in the last 3 weeks.";

    /// <summary>
    /// The break the plan asks about: its length in days, when the person's last done workout (of any kind) is
    /// <see cref="EaseBackSettings.AwayDays"/> or more before today and the plan was there for it. Null otherwise,
    /// and with no workout done at all.
    /// </summary>
    public static int? AwayDays(DateOnly? lastWorkout, DateOnly planStart, DateOnly today, EaseBackSettings settings)
    {
        if (lastWorkout is not { } last || planStart > last)
        {
            return null;
        }

        var days = today.DayNumber - last.DayNumber;
        return days >= settings.AwayDays ? days : null;
    }

    /// <summary>
    /// A break the person told about (docs/training.md → Life events): with the days an Away or a Not 100% covered
    /// left out, what's left is short of a break. Up next doesn't ask; the plan picks up where it was.
    /// </summary>
    public static bool Told(int days, int told, EaseBackSettings settings) => told > 0 && days - told < settings.AwayDays;

    /// <summary>The answer given for this break, or null when it was given for an earlier one (or never).</summary>
    public static string? ChoiceFor(DateOnly? answeredOn, string? choice, DateOnly lastWorkout) =>
        answeredOn > lastWorkout ? choice : null;

    /// <summary>
    /// What Start the block again replaced: the workouts' ids in order, Ease in, what its blocks were counted from
    /// (<see cref="BlockCount"/>) and its <see cref="TrainingPlan.TurnOrder"/>. <paramref name="Days"/> is null in one saved before the days were kept.
    /// </summary>
    public sealed record Undo(
        IReadOnlyList<Guid> Ids, bool EaseIn, int[]? LighterPlaces = null, int BlocksBefore = 0, IReadOnlyList<PastDays>? PastDays = null, int? Days = null,
        IReadOnlyList<Guid>? TurnOrder = null)
    {
        public static Undo Of(TrainingPlan plan, IReadOnlyList<PlanWorkout> workouts) =>
            new([.. workouts.Select(item => item.Id)], plan.EaseIn, plan.LighterPlaces, plan.BlocksBefore, plan.PastDays, plan.Weekdays.Length, plan.TurnOrder);

        public string Serialize() => JsonSerializer.Serialize(this);

        public static Undo? Parse(string? json) => string.IsNullOrEmpty(json) ? null : JsonSerializer.Deserialize<Undo>(json);
    }

    /// <summary>The same workouts with new ids, so the sequence starts again at the first one, week 1.</summary>
    public static IReadOnlyList<PlanWorkout> Renewed(IReadOnlyList<PlanWorkout> workouts) =>
        [.. workouts.Select(item => item with { Id = Guid.NewGuid() })];

    /// <summary>
    /// The workouts with the ids they had before, so the sequence goes on from where it was. Null when there aren't as
    /// many (the days changed since): the new sequence stays.
    /// </summary>
    public static IReadOnlyList<PlanWorkout>? Restored(IReadOnlyList<PlanWorkout> workouts, Undo undo) =>
        undo.Ids.Count == workouts.Count ? [.. workouts.Select((item, at) => item with { Id = undo.Ids[at] })] : null;
}
