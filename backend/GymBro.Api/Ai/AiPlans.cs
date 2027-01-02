using GymBro.Api.Data;
using GymBro.Api.Endpoints;
using GymBro.Api.Training;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Ai;

public sealed record AiPlansAnswer(IReadOnlyList<AiPlan> Plans, AiYourTraining? NewPlansStartFrom, IReadOnlyList<AiLifeEvent>? LifeEvents) : AiAnswer;

/// <summary>Your training: what a new plan starts from. The same words <see cref="AiPlanDrafts"/> takes.</summary>
public sealed record AiYourTraining(
    int MinutesAtMost,
    string Experience,
    IReadOnlyList<string> Equipment,
    IReadOnlyList<string> GrowFirst,
    IReadOnlyList<string>? GoEasyOn,
    bool? WarmUp,
    bool? CoolDown);

/// <summary>
/// A running plan. The block fields are only there for a plan with blocks. <paramref name="ToChangeIt"/> is how the
/// person changes it and keeps it, as no tool here does that.
/// </summary>
public sealed record AiPlan(
    string Name,
    string Kind,
    string Goal,
    bool? Main,
    IReadOnlyList<string> Days,
    int? Block,
    int? Week,
    int? WeeksInBlock,
    bool? LighterWeek,
    int? RepsInReserve,
    IReadOnlyList<string> ComingUp,
    string ToChangeIt,
    IReadOnlyList<AiPlanWorkout> Workouts);

/// <summary>A workout of the plan as it is in <see cref="AiPlan.Week"/>.</summary>
public sealed record AiPlanWorkout(string Name, int Minutes, AiRun? Run, IReadOnlyList<AiPlanExercise>? Exercises);

/// <summary><paramref name="InsteadOf"/> is the exercise it was swapped in for, in a draft or a change.</summary>
public sealed record AiPlanExercise(
    string Name, int Sets, string? Reps, int? Seconds, int? Metres, int? Minutes, int? RestSeconds, string? Format, bool? SupersetWithPrevious, string? InsteadOf = null);

/// <summary>What a session of a Cardio plan with weeks is this week.</summary>
public sealed record AiRun(int Minutes, int? Repeats, decimal? OnMinutes, decimal? OffMinutes, decimal? Km, string? Words);

public sealed record AiLifeEvent(string What, string? Name, DateOnly From, DateOnly To, string? Note);

/// <summary>
/// The running plans, for a connected AI (README → Connected AIs). The exercises a life event swaps are in them. What
/// the app takes off on the day isn't: that is <see cref="AiNextWorkouts"/>.
/// </summary>
public static class AiPlans
{
    internal static readonly string[] DayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

    public static async Task<AiPlansAnswer> ReadAsync(AppDbContext db, AiPerson person, TimeProvider clock, bool withLife, CancellationToken cancellationToken)
    {
        var active = await db.TrainingPlans.AsNoTracking().Active().Where(row => row.UserId == person.UserId).ToListAsync(cancellationToken);
        var plans = new List<AiPlan>();
        foreach (var plan in PlanKinds.Ordered(active))
        {
            plans.Add(Of(plan, await PlanEndpoints.ViewAsync(db, plan, clock, cancellationToken), person.Today, only: active.Count == 1));
        }

        var training = (await AiPlanDrafts.KnownAsync(db, person.UserId, active, cancellationToken)).Training;
        var life = withLife ? (await LifeCalendar.ReadAsync(db, person.UserId, cancellationToken)).Events.Where(item => item.To >= person.Today).ToList() : null;
        return person.Sign(new AiPlansAnswer(
            plans,
            training is null ? null : new AiYourTraining(
                training.Minutes,
                training.Experience,
                AiPlanDrafts.GearWords(training.Equipment),
                AiPlanDrafts.GrowWords(training.Priorities),
                withLife ? AiPlanDrafts.EasyWords(training.GoEasy) : null,
                training.WarmUp ? true : null,
                training.CoolDown ? true : null),
            life is not { Count: > 0 } ? null : [.. life.Select(item => new AiLifeEvent(LifeKinds.Label(item.Kind), item.Name, item.From, item.To, item.Note))])
        {
            LeftOut = withLife ? null : training is null ? ["life events"] : ["life events", AiPlanDrafts.EasyLeftOut],
        });
    }

    /// <summary>A plan's own name, else what the app calls it: its split, or its kind when it has none (lib/plan.ts, planName).</summary>
    public static string NameOf(string? name, string kind, string split) => name ?? (PlanKinds.Scratch(kind) ? KindName(kind) : split switch
    {
        Splits.FullBody => "Full body",
        Splits.UpperLower => "Upper / Lower",
        Splits.PushPullLegs => "Push / Pull / Legs",
        Splits.PplUpperLower => "Push / Pull / Legs + Upper / Lower",
        Splits.Hyrox => "Hyrox",
        _ => "Your own",
    });

    internal static IReadOnlyList<string> DaysOf(IEnumerable<int> weekdays) => [.. weekdays.Order().Select(day => DayNames[day])];

    private static string KindName(string kind) => kind == PlanKinds.Cardio ? "Cardio" : "Mobility";

    private static AiPlan Of(TrainingPlan plan, PlanView view, DateOnly today, bool only)
    {
        var turns = new PlanTurns(view.Turns.Order, view.LastPosition, view.Turns.Last, view.Turns.Instead);
        var names = view.Workouts.ToDictionary(workout => workout.Id, workout => workout.Name);
        IReadOnlyList<string> coming = [.. turns.Coming(names.Keys).Take(view.Workouts.Count).Select(id => names[id])];
        var days = DaysOf(view.Weekdays);
        // Away with what's there or sore: Train shows and starts these instead, so they are the plan for now, whatever the notes right says.
        var now = view.Life?.FirstOrDefault(span => span.From <= today && today <= span.To)?.Workouts.ToDictionary(workout => workout.Id);
        if (PlanKinds.Scratch(view.Kind))
        {
            return new AiPlan(
                NameOf(view.Name, view.Kind, view.Split), view.Kind, view.Goal, only ? null : view.Main, days,
                null, view.Weeks?.Week, view.Weeks?.Of, null, null, coming, ToChange(view),
                [.. view.Workouts.Select(workout => new AiPlanWorkout(workout.Name, workout.Minutes, RunOf(workout, view.Weeks?.Week), null))]);
        }

        var at = PlanRecord.BlockAt(plan, (view.LastPosition ?? -1) + 1);
        var lighter = at.Early || (view.LighterWeek && at.Week >= view.BlockWeeks);
        var easing = view.EaseIn && at.Block == view.BlocksBefore + 1;
        return new AiPlan(
            NameOf(view.Name, view.Kind, view.Split), view.Kind, view.Goal, only ? null : view.Main, days,
            at.Block, at.Week, view.BlockWeeks, lighter ? true : null,
            BlockReview.WeekRir(lighter ? view.BlockWeeks : at.Week, view.BlockWeeks, easing, lighter || view.LighterWeek),
            coming,
            ToChange(view),
            [
                .. view.Workouts.Select(workout =>
                {
                    var changed = now?.GetValueOrDefault(workout.Id);
                    var exercises = changed?.Exercises ?? workout.Exercises;
                    return new AiPlanWorkout(
                        workout.Name,
                        changed?.Minutes ?? workout.Minutes,
                        null,
                        ExercisesOf(exercises, at.Week, view.StepWeeks ?? [], lighter));
                }),
            ]);
    }

    /// <summary>Other days, shorter workouts or more of a muscle: where that is in the app, and what it costs (lib/plan.ts, remakes and droppedOwn).</summary>
    private static string ToChange(PlanView view)
    {
        const string There = "They change it in Gym Bro: this plan on Train, then Edit plan.";
        if (PlanKinds.Scratch(view.Kind))
        {
            var filled = string.Join(", ", view.Workouts.Where(workout => workout.Exercises.Count > 0).Select(workout => workout.Name).Distinct());
            return $"{There} It has the days, and how long each workout takes. A day they take off takes its workout along, and a day they add gets a new one."
                + (view.Weeks is null ? null : " A workout given another time stops following the plan's weeks.")
                + (filled.Length == 0 ? null : $" Another time leaves the exercises as they are in {filled}. For a shorter one they tap that workout in the plan on Train instead of Edit plan, and take exercises out. Each day's workout is changed on its own.");
        }

        if (view.Split == Splits.Custom)
        {
            return $"{There} It has the days. {(PlanSources.Taken(view.Source) ? "The workouts all stay, whatever the days." : "With fewer days the last workouts go, and with more they get empty ones to fill.")} "
                + "Another time in Your training doesn't shorten these workouts. For that they tap a workout in the plan on Train instead of Edit plan, and take out sets or exercises. "
                + "For more of a muscle, Priorities is in Your training, which opens from Edit plan.";
        }

        var changed = string.Join(", ", view.Workouts.Where(workout => workout.Edited).Select(workout => workout.Name));
        var grow = Growth.Applies(view.Split);
        // The days give some splits more workouts or fewer. The ones both have stay (PlanGenerator.Generate).
        var now = PlanGenerator.Sequence(view.Split, view.Weekdays.Count).Zip(view.Workouts, (item, workout) => item with { Name = workout.Name }).ToList();
        var others = Enumerable.Range(1, DayNames.Length).Where(days => PlanGenerator.Sequence(view.Split, days).Count != now.Count).ToList();
        return $"{There} It has the days. The time{(grow ? " and Priorities, for more of a muscle, are" : " is")} in Your training, which opens from it. "
            + (grow ? null : "There's no setting for more of one muscle in this plan. ")
            + "Other days or another time make the workouts again, and the plan goes on in the week it's in."
            + (changed.Length == 0 ? null : $" Swaps and other changes they made to {changed} are lost then{(grow ? ", but not when only Priorities change" : null)}.")
            + (others.Count == 0 ? null
                : others[^1] < view.Weekdays.Count ? $" With {others[^1]} days or fewer a week it loses {Only(now, others[^1])}."
                : $" With {others[0]} days or more a week it also gets {Only(PlanGenerator.Sequence(view.Split, others[0]), view.Weekdays.Count)}.");

        string Only(IReadOnlyList<(string Name, string Template, int Variant)> workouts, int notWith) =>
            string.Join(", ", workouts.ExceptBy(PlanGenerator.Sequence(view.Split, notWith).Select(Trains), Trains).Select(workout => workout.Name));

        static (string Template, int Variant) Trains((string Name, string Template, int Variant) workout) => (workout.Template, workout.Variant);
    }

    /// <summary>A workout's exercises with their sets in a week of the block.</summary>
    internal static IReadOnlyList<AiPlanExercise> ExercisesOf(IReadOnlyList<PlanExercise> exercises, int week, IReadOnlyList<int> stepWeeks, bool lighter) =>
        [.. exercises.Zip(Growth.WorkoutSets(exercises, week, stepWeeks, lighter), Of)];

    private static AiPlanExercise Of(PlanExercise exercise, int sets) => new(
        AiWorkouts.ExerciseName(exercise.ExerciseId),
        sets,
        exercise switch
        {
            { RepMin: { } min, RepMax: { } max } when min != max => $"{min}–{max}",
            { RepMin: { } min } => $"{min}",
            { RepMax: { } max } => $"{max}",
            _ => null,
        },
        exercise.Seconds,
        exercise.Metres,
        exercise.Minutes,
        exercise.RestSeconds == 0 ? null : exercise.RestSeconds,
        exercise.Format,
        exercise.Superset ? true : null);

    private static AiRun? RunOf(PlanWorkout workout, int? week) =>
        week is { } number && workout.Weeks is { Count: > 0 } weeks && weeks[Math.Clamp(number, 1, weeks.Count) - 1] is { } run
            ? new AiRun(run.Minutes, run.Reps, run.On, run.Off, run.Km, run.Words)
            : null;
}
