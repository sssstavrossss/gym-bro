using System.Text.Json;
using System.Text.Json.Serialization;
using GymBro.Api.Data;

namespace GymBro.Api.Training;

/// <summary>What the app read in a lift's numbers: the same for weeks, or going down.</summary>
public static class TryReadings
{
    public const string Flat = "flat";
    public const string Slip = "slip";
}

/// <summary>The things to try for a stuck lift, leaving it be, and the two answers that end a try.</summary>
public static class TryKinds
{
    public const string Sets = "sets";
    public const string Reps = "reps";
    public const string Swap = "swap";
    public const string Easier = "easier";
    public const string Lighter = "lighter";
    public const string Leave = "leave";

    public const string Keep = "keep";
    public const string Back = "back";

    /// <summary>What a reading offers, the one that fits best first.</summary>
    public static IReadOnlyList<string> For(string reading) => reading == TryReadings.Slip ? [Easier, Lighter, Reps] : [Sets, Reps, Swap];

    public static bool IsTry(string? kind) => kind is Sets or Reps or Swap or Easier or Lighter;

    public static bool IsAnswer(string? answer) => IsTry(answer) || answer is Leave or Keep or Back;

    /// <summary>The tries that change the plan's exercises, so there is something to keep.</summary>
    public static bool ChangesExercises(string kind) => kind is Sets or Reps or Swap;
}

/// <summary>Where an answer stands (<see cref="LiftTry.State"/>).</summary>
public static class TryStates
{
    public const string Open = "open";
    public const string Kept = "kept";
    public const string Back = "back";
    public const string Replaced = "replaced";
}

/// <summary>What the app is told a lift's answer is now.</summary>
public static class TryShown
{
    public const string Trying = "trying";
    public const string Over = "over";
    public const string Quiet = "quiet";
}

/// <summary>
/// An exercise as an option shows it: an ordinary week's sets with any lean in, the sets each of the block's steps adds
/// to them, the range and the rest.
/// </summary>
public sealed record TryExercise(
    string ExerciseId, int Sets, int? RepMin, int? RepMax, int RestSeconds,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] int Grow = 0);

/// <summary>What an option does to one workout. The app says which day it comes on, from the coming days on Train.</summary>
public sealed record TryWorkout(Guid WorkoutId, string Name, TryExercise From, TryExercise To, int MinutesFrom, int MinutesTo);

/// <summary>
/// Another exercise the option moves, as priorities worked out again over the change can: null <paramref name="From"/>
/// when it comes in, null <paramref name="To"/> when it goes.
/// </summary>
public sealed record TryOther(Guid WorkoutId, string Name, TryExercise? From, TryExercise? To);

public sealed record TryKg(decimal From, decimal To);

/// <summary>The main muscle's sets a week in the plan, before and after, against the aim.</summary>
public sealed record TryMuscle(string Id, decimal SetsFrom, decimal SetsTo, int Low, int High);

/// <summary>
/// Reps in reserve: what the last day's sets had, what the plan asked of them (<paramref name="Planned"/>), and what it
/// asks in the next working week.
/// </summary>
public sealed record TryEffort(decimal From, int Planned, int To);

/// <summary>
/// One thing to try, as the advice page shows it. <paramref name="Position"/> is where a lighter week starts, and
/// <paramref name="Others"/> what else in the plan it moves, null for one that leaves the exercises alone.
/// </summary>
public sealed record TryOption(
    string Kind,
    int Weeks,
    IReadOnlyList<TryWorkout> Changes,
    TryKg? Kg = null,
    TryMuscle? Muscle = null,
    TryEffort? Effort = null,
    string? SwapTo = null,
    int? Position = null,
    IReadOnlyList<TryOther>? Others = null);

/// <summary>
/// What a try did to one workout: the exercise before and after, and the workout with no try in it, as
/// <paramref name="Before"/> (<see cref="LiftTries.ByHand"/>) with its own <paramref name="Edited"/> and its minutes
/// before any priorities. Two tries in a workout share those, so whichever goes back last gives the workout its marks
/// back. <paramref name="Follows"/> is the exercise the lift came after, when the priorities moved its stand-in
/// (<see cref="PlanEdits.Follows"/>).
/// </summary>
public sealed record TryChange(
    Guid WorkoutId,
    PlanExercise Was,
    PlanExercise After,
    bool Edited,
    int Minutes,
    string Before,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Follows = null)
{
    [JsonIgnore]
    public bool IsSwap => Was.ExerciseId != After.ExerciseId;
}

/// <summary>What a try did: to the workouts, or the place its lighter week starts.</summary>
public sealed record TryChanges(IReadOnlyList<TryChange> Workouts, int? LighterFrom = null)
{
    public static readonly TryChanges None = new([]);

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public string Serialize() => JsonSerializer.Serialize(this, Json);

    public static TryChanges Parse(string json) => JsonSerializer.Deserialize<TryChanges>(json, Json) ?? None;

    /// <summary>The changes under the workouts' new ids, for a plan whose sequence starts again.</summary>
    public TryChanges Renamed(IReadOnlyDictionary<Guid, Guid> ids) =>
        this with { Workouts = [.. Workouts.Select(change => change with { WorkoutId = ids.GetValueOrDefault(change.WorkoutId, change.WorkoutId) })] };

    /// <summary>
    /// The changes once the workout was saved by hand, which is the person's own even when <see cref="LiftTries.ByHand"/>
    /// doesn't see it, as an exercise moved past one the priorities brought in.
    /// </summary>
    public TryChanges EditedByHand(Guid workoutId) =>
        this with { Workouts = [.. Workouts.Select(change => change.WorkoutId == workoutId ? change with { Edited = true } : change)] };

    /// <summary>The changes once a block's swaps are settled (<see cref="AccessorySwaps.Settle"/>): what goes back isn't a swap to undo.</summary>
    public TryChanges Settled() => this with
    {
        Workouts = [.. Workouts.Select(change => change with { Was = change.Was.Settled(), After = change.After.Settled() })],
    };
}

/// <summary>An option with what Confirm does: the plan's workouts after it, what to remember, and the weight to start at.</summary>
public sealed record TryPlanned(TryOption Option, IReadOnlyList<PlanWorkout> Workouts, TryChanges Changes, decimal? StartKg = null);

/// <summary>
/// A plan as a try reads it, with the lift's open try already taken out. <paramref name="Others"/> are what the open
/// tries of other lifts did to it.
/// </summary>
public sealed record TryPlan(TrainingPlan Plan, IReadOnlyList<PlanWorkout> Workouts, int NextPosition, IReadOnlyList<TryChange> Others);

/// <summary>A working set from the last day a lift was done.</summary>
public sealed record LiftSet(decimal? Kg, int? Reps, int? Rir);

/// <summary>
/// The lift's last day, the last weight done with the exercise it would be swapped for, and the reps in reserve its plan
/// asked for on that day, null when it wasn't done from one.
/// </summary>
public sealed record LiftFacts(IReadOnlyList<LiftSet> LastDay, decimal? SwapKg = null, int? PlannedRir = null);

/// <summary>
/// What you try for a stuck lift (docs/training.md → Stuck lifts): the options, what each does to the plan, and
/// going back. A change is made in one plan, in every workout of it that has the lift, the way a hand edit is, so the
/// priorities are worked out again over it and an option shows what Confirm will really leave behind.
/// </summary>
public static class LiftTries
{
    /// <summary>The smallest load step by kit, as the app's loadStep (lib/progression.ts).</summary>
    private static readonly Dictionary<string, decimal> LoadSteps = new(StringComparer.Ordinal)
    {
        ["barbell"] = 2.5m,
        ["ez-bar"] = 2.5m,
        ["cable"] = 2.5m,
        ["machine"] = 2.5m,
        ["other"] = 2.5m,
        ["dumbbell"] = 2m,
        ["kettlebell"] = 4m,
    };

    public static decimal? LoadStep(string equipment) => LoadSteps.TryGetValue(equipment, out var step) ? step : null;

    /// <summary>A weight × reps or reps lift in a Gym or Hybrid plan's workouts, outside a timed block.</summary>
    public static bool Has(TrainingPlan plan, IReadOnlyList<PlanWorkout> workouts, Exercise exercise) =>
        plan.Kind is PlanKinds.Gym or PlanKinds.Hybrid
        && exercise.Measure is ExerciseMeasure.WeightReps or ExerciseMeasure.Reps
        && workouts.Any(workout => At(workout, exercise.Id) >= 0);

    public static IReadOnlyList<TryPlanned> Options(string reading, Exercise exercise, TryPlan plan, LiftFacts facts, ExerciseLibrary library, TrainingNumbers numbers) =>
    [
        .. TryKinds.For(reading)
            .Select(kind => kind switch
            {
                TryKinds.Sets => MoreSets(exercise, plan, library, numbers),
                TryKinds.Reps => OtherReps(exercise, plan, facts, library, numbers),
                TryKinds.Swap => SwapOut(exercise, plan, facts, library, numbers),
                TryKinds.Easier => GoEasier(exercise, plan, facts, numbers),
                _ => TakeLighter(plan, numbers),
            })
            .OfType<TryPlanned>(),
    ];

    /// <summary>
    /// The exercise a swap would bring in: the first of <see cref="Swaps.For"/> the plan doesn't have, that records
    /// the same way and isn't a step down to your body weight. One another swap holds out will be back, so it isn't
    /// taken either.
    /// </summary>
    public static Exercise? SwapFor(Exercise exercise, TryPlan plan, ExerciseLibrary library)
    {
        var kit = EquipmentPresets.KitOf(plan.Plan.Equipment);
        var have = plan.Workouts.SelectMany(item => item.Exercises).Select(item => item.ExerciseId)
            .Concat(Running(plan).Where(change => change.IsSwap).Select(change => change.Was.ExerciseId))
            .ToHashSet(StringComparer.Ordinal);
        string KitOn(Exercise item) => CoreExercises.All.Where(core => core.Id == item.Id).SelectMany(core => core.Kit).FirstOrDefault(kit.Contains)
            ?? Swaps.KitOf(item.Equipment) ?? "";
        return Swaps.For(exercise, library, kit, plan.Plan.GoEasy)
            .Select(option => library.Find(option.Id)!)
            .FirstOrDefault(item => !have.Contains(item.Id) && item.Measure == exercise.Measure && !AccessorySwaps.StepsDown(KitOn(exercise), KitOn(item)));
    }

    private static TryPlanned? MoreSets(Exercise exercise, TryPlan plan, ExerciseLibrary library, TrainingNumbers numbers)
    {
        var tries = numbers.Plateau.Tries;
        if (exercise.PrimaryMuscles.FirstOrDefault() is not { } muscle)
        {
            return null;
        }

        var aim = MuscleVolume.TargetFor(plan.Plan.Experience, numbers.Volume);
        var chosen = new Dictionary<Guid, PlanExercise>();
        var result = plan.Workouts;
        foreach (var (workout, at) in Spots(plan, exercise.Id))
        {
            var lift = workout.Exercises[at];
            if (lift.Base >= tries.MaxSets)
            {
                continue;
            }

            // A day fits when every day chosen so far still gains its set once the priorities are worked out again,
            // and the muscle's week stays within the aim.
            var trial = new Dictionary<Guid, PlanExercise>(chosen) { [workout.Id] = lift with { Sets = lift.Sets + 1 } };
            var next = Apply(plan, exercise.Id, trial, library);
            var gained = trial.All(edit => Lift(plan.Workouts, edit.Key, exercise.Id) is var was
                && Find(next, edit.Key, was, edit.Value) is { } now && now.Base > was.Base && now.Base <= tries.MaxSets);
            if (gained && Math.Round(Weekly(next, plan, muscle, library), MidpointRounding.AwayFromZero) <= aim.High)
            {
                chosen = trial;
                result = next;
            }
        }

        return Changed(TryKinds.Sets, exercise, plan, result, chosen, numbers) is not { } planned ? null : planned with
        {
            Option = planned.Option with
            {
                Muscle = new TryMuscle(
                    muscle,
                    Math.Round(Weekly(plan.Workouts, plan, muscle, library), 1, MidpointRounding.AwayFromZero),
                    Math.Round(Weekly(result, plan, muscle, library), 1, MidpointRounding.AwayFromZero),
                    aim.Low,
                    aim.High),
            },
        };
    }

    private static TryPlanned? OtherReps(Exercise exercise, TryPlan plan, LiftFacts facts, ExerciseLibrary library, TrainingNumbers numbers)
    {
        var tries = numbers.Plateau.Tries;
        var switches = Compound(exercise) ? tries.Compound : tries.Isolation;
        var edits = new Dictionary<Guid, PlanExercise>();
        foreach (var (workout, at) in Spots(plan, exercise.Id))
        {
            var lift = workout.Exercises[at];
            if (lift.RepMin is not { } low)
            {
                continue;
            }

            var range = low >= switches.From ? switches.Heavy : switches.Light;
            var edit = lift with { RepMin = range[0], RepMax = range[1] };
            var rest = lift.RestSeconds + lift.RestCut;
            // Heavier sets rest longer; lighter ones keep the rest they had.
            if (range[0] < low)
            {
                edit = edit with { RestSeconds = Math.Max(rest, Math.Min(rest + tries.RestUp, tries.RestMax)), RestCut = 0 };
            }

            edits[workout.Id] = edit;
        }

        var result = Apply(plan, exercise.Id, edits, library);
        if (Changed(TryKinds.Reps, exercise, plan, result, edits, numbers) is not { } planned)
        {
            return null;
        }

        // One weight for every day, so days that go to different ranges get none.
        if (planned.Option.Changes.Select(change => (change.To.RepMin, change.To.RepMax)).Distinct().Count() > 1)
        {
            return planned;
        }

        // The weight for the middle of the new range at the plan's effort, from the last day's best set.
        var best = facts.LastDay
            .Select(set => (set, max: EstimatedMax.Of(SetTypes.Working, set.Kg, set.Reps, set.Rir, numbers)))
            .Where(item => item.max is not null)
            .OrderByDescending(item => item.max)
            .FirstOrDefault();
        if (best.max is not { } max || LoadStep(exercise.Equipment) is not { } step)
        {
            return planned;
        }

        var to = planned.Option.Changes[0].To;
        var reps = (to.RepMin!.Value + to.RepMax!.Value) / 2m;
        var kg = ToStep(max * 30 / (30 + reps + PlanRir(plan)), step);
        return kg <= 0 ? planned : planned with { Option = planned.Option with { Kg = new TryKg(best.set.Kg!.Value, kg) }, StartKg = kg };
    }

    private static TryPlanned? SwapOut(Exercise exercise, TryPlan plan, LiftFacts facts, ExerciseLibrary library, TrainingNumbers numbers)
    {
        if (SwapFor(exercise, plan, library) is not { } to)
        {
            return null;
        }

        // Same sets, reps and rest. A block's accessory swap on it waits: it comes back with the exercise.
        var edits = Spots(plan, exercise.Id).ToDictionary(
            spot => spot.Workout.Id,
            spot => spot.Workout.Exercises[spot.At].Unswapped() with { ExerciseId = to.Id });
        var result = Apply(plan, exercise.Id, edits, library);
        if (Changed(TryKinds.Swap, exercise, plan, result, edits, numbers) is not { } planned)
        {
            return null;
        }

        var top = TopKg(facts.LastDay);
        return planned with
        {
            Option = planned.Option with { SwapTo = to.Id, Kg = top is { } from && facts.SwapKg is { } kg ? new TryKg(from, kg) : null },
            StartKg = facts.SwapKg,
        };
    }

    private static TryPlanned? GoEasier(Exercise exercise, TryPlan plan, LiftFacts facts, TrainingNumbers numbers)
    {
        var tries = numbers.Plateau.Tries;
        if (exercise.Measure != ExerciseMeasure.WeightReps || LoadStep(exercise.Equipment) is not { } step || TopKg(facts.LastDay) is not { } top)
        {
            return null;
        }

        var kg = Math.Min(ToStep(top * (1 - tries.Easier), step), top - step);
        if (kg <= 0)
        {
            return null;
        }

        var reserve = facts.LastDay.Where(set => set.Rir is not null).Select(set => (decimal)set.Rir!.Value).ToList();
        var effort = reserve.Count > 0 && facts.PlannedRir is { } planned
            ? new TryEffort(Math.Round(reserve.Average(), 1, MidpointRounding.AwayFromZero), planned, PlanRir(plan))
            : null;
        return new TryPlanned(new TryOption(TryKinds.Easier, tries.Weeks, [], new TryKg(top, kg), Effort: effort), plan.Workouts, TryChanges.None, kg);
    }

    /// <summary>Go lighter from the next workout, unless the plan is in, or nearly at, a lighter week already.</summary>
    private static TryPlanned? TakeLighter(TryPlan plan, TrainingNumbers numbers)
    {
        if (PlanRecord.LighterTaken(plan.Plan, plan.NextPosition)
            || (plan.Plan.LighterWeek && PlanRecord.BlockAt(plan.Plan, plan.NextPosition).Week >= plan.Plan.BlockWeeks - 1))
        {
            return null;
        }

        return new TryPlanned(
            new TryOption(TryKinds.Lighter, numbers.Plateau.Tries.LighterWeeks, [], Position: plan.NextPosition),
            plan.Workouts,
            new TryChanges([], plan.NextPosition));
    }

    /// <summary>The option over the workouts the change reached, or null when it reached none.</summary>
    private static TryPlanned? Changed(
        string kind,
        Exercise exercise,
        TryPlan plan,
        IReadOnlyList<PlanWorkout> result,
        IReadOnlyDictionary<Guid, PlanExercise> edits,
        TrainingNumbers numbers)
    {
        var views = new List<TryWorkout>();
        var changes = new List<TryChange>();
        foreach (var (workout, at) in Spots(plan, exercise.Id))
        {
            var after = result.First(item => item.Id == workout.Id);
            var was = workout.Exercises[at];
            if (!edits.TryGetValue(workout.Id, out var edit) || Find(result, workout.Id, was, edit) is not { } now)
            {
                continue;
            }

            views.Add(new TryWorkout(workout.Id, workout.Name, View(was), View(now), workout.Minutes, after.Minutes));
            changes.Add(Of(workout, at, after, IndexOf(after, was, edit), Running(plan), plan.Plan.Minutes));
        }

        return views.Count == 0 ? null : new TryPlanned(
            new TryOption(kind, numbers.Plateau.Tries.Weeks, views, Others: Others(plan, result, views)), result, new TryChanges(changes));
    }

    /// <summary>The other exercises that aren't as they were, workout by workout.</summary>
    private static IReadOnlyList<TryOther> Others(TryPlan plan, IReadOnlyList<PlanWorkout> result, IReadOnlyList<TryWorkout> views)
    {
        var others = new List<TryOther>();
        foreach (var workout in plan.Workouts)
        {
            var view = views.FirstOrDefault(item => item.WorkoutId == workout.Id);
            ILookup<string, TryExercise> Rest(PlanWorkout item) => item.Exercises.Select(View)
                .Where(exercise => exercise.ExerciseId != view?.From.ExerciseId && exercise.ExerciseId != view?.To.ExerciseId)
                .ToLookup(exercise => exercise.ExerciseId);
            var before = Rest(workout);
            var after = Rest(result.First(item => item.Id == workout.Id));
            foreach (var id in before.Concat(after).Select(group => group.Key).Distinct())
            {
                for (var at = 0; at < Math.Max(before[id].Count(), after[id].Count()); at++)
                {
                    var (was, now) = (before[id].ElementAtOrDefault(at), after[id].ElementAtOrDefault(at));
                    if (was != now)
                    {
                        others.Add(new TryOther(workout.Id, workout.Name, was, now));
                    }
                }
            }
        }

        return others;
    }

    private static TryExercise View(PlanExercise item) => new(item.ExerciseId, item.Base, item.RepMin, item.RepMax, item.RestSeconds, item.Grow);

    /// <summary>
    /// The lift changed in each workout as a hand edit would be, and the priorities worked out again. What came in with an
    /// earlier try of it, one that was kept, is the plan's own by now.
    /// </summary>
    private static IReadOnlyList<PlanWorkout> Apply(TryPlan plan, string exerciseId, IReadOnlyDictionary<Guid, PlanExercise> edits, ExerciseLibrary library)
    {
        var answers = PlanRules.AnswersOf(plan.Plan);
        var before = Growth.Untied(plan.Workouts, exerciseId);
        var grown = PlanGenerator.Grown(
            [.. before.Select(workout => edits.TryGetValue(workout.Id, out var edit)
                ? PlanEdits.Change(workout, At(workout, exerciseId), edit, answers, library)
                : workout)],
            answers,
            library,
            before: before);
        return Growth.Tied(grown, before, exerciseId);
    }

    /// <summary>
    /// The try's changes taken out, wherever the plan still has them (<see cref="IndexOf"/>). Only what the try changed
    /// goes back, with the exercise where it was: the rest of it and the workout stay as they are now, without what a
    /// priority only brought in because of the try. A workout that's then as it was before any try gets back its minutes
    /// and whether it was edited.
    /// <c>Taken</c> are the changes undone, for <see cref="PutIn"/> to make again.
    /// </summary>
    public static (IReadOnlyList<PlanWorkout> Workouts, TryChanges Taken) TakeOut(
        IReadOnlyList<PlanWorkout> workouts, TryChanges changes, PlanAnswers answers, ExerciseLibrary library)
    {
        if (changes.Workouts is not [{ Was.ExerciseId: var lift }, ..])
        {
            return (workouts, changes);
        }

        var taken = new List<TryChange>();
        var without = Growth.Without(workouts, lift, answers, library);
        var result = without.Select(workout =>
        {
            if (changes.Workouts.FirstOrDefault(item => item.WorkoutId == workout.Id) is not { } change
                || Turned(workout, change.Was, change.After, answers, library, change.Follows) is not { } restored)
            {
                return workout;
            }

            taken.Add(change);
            return ByHand(restored) == change.Before ? restored with { Edited = change.Edited, Minutes = change.Minutes } : restored;
        }).ToList();
        // The lift is back, so nothing new comes in.
        return (taken.Count == 0 ? workouts : PlanGenerator.Grown(result, answers, library, before: result), changes with { Workouts = taken });
    }

    /// <summary>
    /// Changes taken out made again, where the plan still has what going back left and not yet what a swap brings in
    /// (<see cref="AccessorySwaps.WithoutSwaps"/>). <c>Changes</c> has those as they are this time, the plan may have
    /// changed in between, and the others as they were. <paramref name="others"/> are what the other open tries did.
    /// </summary>
    public static (IReadOnlyList<PlanWorkout> Workouts, TryChanges Changes) PutIn(
        IReadOnlyList<PlanWorkout> workouts, TryChanges changes, IEnumerable<TryChange> others, PlanAnswers answers, ExerciseLibrary library)
    {
        if (changes.Workouts is not [{ Was.ExerciseId: var lift }, ..])
        {
            return (workouts, changes);
        }

        var made = new HashSet<Guid>();
        var result = workouts.Select(workout =>
        {
            if (changes.Workouts.FirstOrDefault(item => item.WorkoutId == workout.Id) is not { } change
                || Turned(workout, change.After, change.Was, answers, library) is not { } again)
            {
                return workout;
            }

            made.Add(workout.Id);
            return again;
        }).ToList();
        if (made.Count == 0)
        {
            return (workouts, changes);
        }

        var tied = Growth.Tied(PlanGenerator.Grown(result, answers, library, before: workouts), workouts, lift);
        var running = others.Where(other => Holds(workouts, other)).ToList();
        TryChange Again(TryChange change)
        {
            var (was, now) = (workouts.First(item => item.Id == change.WorkoutId), tied.First(item => item.Id == change.WorkoutId));
            return Of(was, IndexOf(was, change.After, change.Was), now, IndexOf(now, change.Was, change.After), running, answers.Minutes);
        }

        return (tied, changes with { Workouts = [.. changes.Workouts.Select(change => made.Contains(change.WorkoutId) ? Again(change) : change)] });
    }

    /// <summary>
    /// The workouts <paramref name="make"/> gives for other answers from the plan with nothing tried in it, and the
    /// running tries in it again. Made around a stand-in, they would lose what it makes needless for good, and keep for
    /// good what only it needs. <c>Running</c> are the tries as they are in the new workouts. With the same answers and
    /// nothing made of them, everything stays as it is, so it isn't shared out again around what was changed by hand.
    /// <paramref name="staying"/> are other open tries that stay in the plan meanwhile.
    /// </summary>
    public static (IReadOnlyList<PlanWorkout> Workouts, IReadOnlyList<TryChanges> Running) WithoutTries(
        IReadOnlyList<PlanWorkout> workouts,
        IReadOnlyList<TryChanges> running,
        PlanAnswers was,
        PlanAnswers next,
        ExerciseLibrary library,
        Func<IReadOnlyList<PlanWorkout>, IReadOnlyList<PlanWorkout>> make,
        IReadOnlyList<TryChange>? staying = null)
    {
        var (without, taken) = AllOut(workouts, running, was, library);
        var (made, now) = (make(without), new List<TryChanges>());
        if (PlanRules.SameExercises(was, next) && PlanWorkouts.Serialize(made) == PlanWorkouts.Serialize(without))
        {
            return (workouts, running);
        }

        foreach (var (changes, undone) in running.Zip(taken))
        {
            (made, var again) = PutIn(made, undone, [.. staying ?? [], .. now.SelectMany(item => item.Workouts)], next, library);
            now.Add(changes with { Workouts = [.. changes.Workouts.Select(change => again.Workouts.FirstOrDefault(item => item.WorkoutId == change.WorkoutId) ?? change)] });
        }

        return (made, now);
    }

    /// <summary>The workouts with nothing tried in them, the last try out first, and what was taken out for each.</summary>
    public static (IReadOnlyList<PlanWorkout> Workouts, IReadOnlyList<TryChanges> Taken) AllOut(
        IReadOnlyList<PlanWorkout> workouts, IReadOnlyList<TryChanges> running, PlanAnswers answers, ExerciseLibrary library)
    {
        var (without, taken) = (workouts, new Stack<TryChanges>());
        foreach (var changes in running.Reverse())
        {
            (without, var undone) = TakeOut(without, changes, answers, library);
            taken.Push(undone);
        }

        return (without, [.. taken]);
    }

    /// <summary>
    /// Whether two tries each swap an exercise in the same workout. The later one only knows where its lift was by what it
    /// came after then, so the earlier one comes out, or goes in again, with the later one out of the way.
    /// </summary>
    public static bool SwapTogether(TryChanges one, TryChanges other) =>
        one.Workouts.Any(change => change.IsSwap && other.Workouts.Any(item => item.IsSwap && item.WorkoutId == change.WorkoutId));

    /// <summary>A change to a workout, which knows the workout with no try in it from one <paramref name="running"/> there already.</summary>
    private static TryChange Of(PlanWorkout was, int at, PlanWorkout now, int to, IEnumerable<TryChange> running, int planMinutes)
    {
        var first = running.FirstOrDefault(other => other.WorkoutId == was.Id);
        return new TryChange(
            was.Id,
            was.Exercises[at],
            now.Exercises[to],
            first?.Edited ?? was.Edited,
            first?.Minutes ?? Growth.Strip([was], planMinutes)[0].Minutes,
            first?.Before ?? ByHand(was),
            PlanEdits.Follows(was.Exercises, at, now.Exercises, to));
    }

    /// <summary>
    /// The workout with its exercise as <paramref name="now"/> turned to <paramref name="to"/>, and back after
    /// <paramref name="follows"/>, or null when it doesn't have it so, or already has the one it would become (#632):
    /// the two would be one, and the workout's own would be lost.
    /// </summary>
    private static PlanWorkout? Turned(PlanWorkout workout, PlanExercise to, PlanExercise now, PlanAnswers answers, ExerciseLibrary library, string? follows = null)
    {
        if (IndexOf(workout, to, now) is not (>= 0 and var at)
            || (to.ExerciseId != now.ExerciseId && PlanSwaps.Has(workout, to.ExerciseId)))
        {
            return null;
        }

        var turned = workout.Exercises[at];
        if (to.ExerciseId != now.ExerciseId)
        {
            turned = turned with { ExerciseId = to.ExerciseId, Origin = to.Origin, SwappedFrom = to.SwappedFrom, Replaced = to.Replaced };
        }

        if (to.Sets != now.Sets)
        {
            turned = turned with { Sets = to.Sets };
        }

        if (Range(to) != Range(now))
        {
            turned = turned with { RepMin = to.RepMin, RepMax = to.RepMax };
            // The rest goes with the range, unless it was set by hand since.
            if (Rest(turned) == Rest(now))
            {
                turned = turned with { RestSeconds = Rest(to), RestCut = 0 };
            }
        }

        return PlanEdits.Change(workout, at, turned, answers, library, follows);
    }

    /// <summary>
    /// Whether an open try is still in its plan: its lighter week, the lift for easier sets, else what it changed in an
    /// exercise. One no longer anywhere is over.
    /// </summary>
    public static bool Present(string kind, string exerciseId, TryChanges changes, TrainingPlan plan, IReadOnlyList<PlanWorkout> workouts) => kind switch
    {
        TryKinds.Lighter => changes.LighterFrom is { } from && plan.LighterPlaces.Contains(from),
        TryKinds.Easier => workouts.Any(workout => At(workout, exerciseId) >= 0),
        _ => changes.Workouts.Any(change => Holds(workouts, change)),
    };

    /// <summary>
    /// The exercises an open answer needs left as they are on <paramref name="today"/>: the lift it's for and, for a
    /// swap, the one it brought in. None for a lighter week, a lift left be, or easier sets once their weeks are over.
    /// </summary>
    public static IEnumerable<string> Holds(LiftTry row, DateOnly today) => row.Kind switch
    {
        TryKinds.Lighter or TryKinds.Leave => [],
        TryKinds.Easier when today >= row.Until => [],
        _ => row.SwapTo is { } to ? [row.ExerciseId, to] : [row.ExerciseId],
    };

    /// <summary>
    /// Whether the workout still has the try's change. What a swap brought in doesn't stand in for a lift that's in the
    /// workout again, unless that only came in because of the try.
    /// </summary>
    private static bool Holds(IReadOnlyList<PlanWorkout> workouts, TryChange change) =>
        workouts.Any(workout => workout.Id == change.WorkoutId && IndexOf(workout, change.Was, change.After) >= 0
            && !(change.IsSwap && workout.Exercises.Any(item => item.ExerciseId == change.Was.ExerciseId && item.GoesWith != change.Was.ExerciseId)));

    /// <summary>What the open tries of other lifts still have in the plan.</summary>
    private static IEnumerable<TryChange> Running(TryPlan plan) => plan.Others.Where(change => Holds(plan.Workouts, change));

    /// <summary>What the lift's latest answer is on <paramref name="today"/>, or null when there's nothing to say.</summary>
    public static string? Shown(LiftTry row, DateOnly today, bool present)
    {
        var quiet = row.QuietUntil is { } until && today < until ? TryShown.Quiet : null;
        return (row.State, row.Kind) switch
        {
            (TryStates.Kept, _) or (TryStates.Open, TryKinds.Leave) => quiet,
            (TryStates.Open, TryKinds.Easier or TryKinds.Lighter) when today >= row.Until => present ? quiet : null,
            (TryStates.Open, TryKinds.Sets or TryKinds.Reps) when today >= row.Until => present ? TryShown.Over : null,
            // A swap past its end is put back before it's read; one that couldn't be has nothing left to say.
            (TryStates.Open, _) => present && today < row.Until ? TryShown.Trying : null,
            _ => null,
        };
    }

    /// <summary>
    /// A workout as made and edited by hand: what the priorities add or cut taken off, so their being worked out again
    /// doesn't read as a change, and nothing on whether a swap in it can still be undone.
    /// </summary>
    public static string ByHand(PlanWorkout workout) => PlanWorkouts.Serialize(
    [
        new PlanWorkout(
            Guid.Empty,
            workout.Name,
            0,
            [.. workout.Exercises.Where(item => !item.Added).Select(item => item.Settled() with { Lean = 0, Grow = 0, RestSeconds = item.RestSeconds + item.RestCut, RestCut = 0 })],
            Log: workout.Log,
            SessionMinutes: workout.SessionMinutes),
    ]);

    private static (int? Min, int? Max) Range(PlanExercise item) => (item.RepMin, item.RepMax);

    /// <summary>The rest as made, with what a priority cut off it.</summary>
    private static int Rest(PlanExercise item) => item.RestSeconds + item.RestCut;

    /// <summary>
    /// Where the workout has the exercise as <paramref name="now"/>, outside a timed block, or -1. Only what differs
    /// from <paramref name="other"/>, the try's other side, has to match, so an exercise given another rest or put in a
    /// superset by hand is still the try's. The same exercise brought in by a block's swap isn't a try's swap (#634).
    /// </summary>
    private static int IndexOf(PlanWorkout workout, PlanExercise other, PlanExercise now)
    {
        bool Matches(int at) => workout.Exercises[at] is var item && !item.Added
            && item.ExerciseId == now.ExerciseId
            && (other.ExerciseId == now.ExerciseId || item.Origin == now.Origin)
            && (other.Sets == now.Sets || item.Sets == now.Sets)
            && (Range(other) == Range(now) || Range(item) == Range(now))
            && !SetsAcross.InCircuit(workout, at);
        return Enumerable.Range(0, workout.Exercises.Count).Where(Matches).DefaultIfEmpty(-1).First();
    }

    private static PlanExercise? Find(IReadOnlyList<PlanWorkout> workouts, Guid workoutId, PlanExercise was, PlanExercise now) =>
        workouts.First(item => item.Id == workoutId) is var workout && IndexOf(workout, was, now) is >= 0 and var at ? workout.Exercises[at] : null;

    private static PlanExercise Lift(IReadOnlyList<PlanWorkout> workouts, Guid workoutId, string exerciseId)
    {
        var workout = workouts.First(item => item.Id == workoutId);
        return workout.Exercises[At(workout, exerciseId)];
    }

    /// <summary>Where the workout has the lift outside a timed block, or -1.</summary>
    private static int At(PlanWorkout workout, string exerciseId)
    {
        for (var at = 0; at < workout.Exercises.Count; at++)
        {
            if (workout.Exercises[at].ExerciseId == exerciseId && !SetsAcross.InCircuit(workout, at))
            {
                return at;
            }
        }

        return -1;
    }

    /// <summary>
    /// The workouts whose lift a try can change. One a priority brought in is left out: a change would make it the
    /// person's own, and going back couldn't tell. So is one another lift's swap brought in, which leaves when that swap
    /// ends.
    /// </summary>
    private static IEnumerable<(PlanWorkout Workout, int At)> Spots(TryPlan plan, string exerciseId) =>
        plan.Workouts.Select(workout => (workout, at: At(workout, exerciseId)))
            .Where(spot => spot.at >= 0 && !spot.workout.Exercises[spot.at].Added
                && !Running(plan).Any(change => change.IsSwap && change.WorkoutId == spot.workout.Id && IndexOf(spot.workout, change.Was, change.After) == spot.at));

    /// <summary>The big movements by their slot, else what the library calls them.</summary>
    private static bool Compound(Exercise exercise) =>
        CoreExercises.All.Where(item => item.Id == exercise.Id).Select(item => (Slot?)item.Slot).FirstOrDefault() is { } slot
            ? PlanGenerator.Compound(slot)
            : exercise.Mechanic == "compound";

    /// <summary>The muscle's sets in a week of the plan's workouts, counted as This week counts them.</summary>
    private static decimal Weekly(IReadOnlyList<PlanWorkout> workouts, TryPlan plan, string muscle, ExerciseLibrary library)
    {
        var rounds = workouts.Count == 0 ? 0 : (decimal)plan.Plan.Weekdays.Length / workouts.Count;
        var sets = workouts.SelectMany(item => item.Exercises).Select(item => (default(DateOnly), item.ExerciseId, item.Base * rounds));
        return MuscleVolume.Count(sets, library).FirstOrDefault(item => item.Muscle == muscle)?.Sets ?? 0;
    }

    /// <summary>The reps in reserve of the next working week: a lighter week next counts as the block after it, which isn't eased into.</summary>
    private static int PlanRir(TryPlan plan)
    {
        var at = PlanRecord.BlockAt(plan.Plan, plan.NextPosition);
        var light = at.Early || (plan.Plan.LighterWeek && at.Week >= plan.Plan.BlockWeeks);
        return BlockReview.WeekRir(light ? 1 : at.Week, plan.Plan.BlockWeeks, plan.Plan.EaseIn && at.Block == plan.Plan.BlocksBefore + 1 && !light, plan.Plan.LighterWeek);
    }

    /// <summary>The heaviest weight among the sets, or null.</summary>
    public static decimal? TopKg(IReadOnlyList<LiftSet> sets) => sets.Where(set => set.Kg > 0).Max(set => set.Kg);

    private static decimal ToStep(decimal kg, decimal step) => Math.Round(kg / step, MidpointRounding.AwayFromZero) * step;
}
