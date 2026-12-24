using GymBro.Api.Data;
using System.Text.Json;

namespace GymBro.Api.Training;

/// <summary>
/// An accessory offered for the next block (docs/training.md → Plans that grow, Swaps): in the workout
/// <paramref name="WorkoutId"/>, <paramref name="From"/> becomes <paramref name="To"/>, the next core exercise for the
/// same movement (<paramref name="Slot"/>). <paramref name="FromKit"/> and <paramref name="Kit"/> are what each is done
/// with on the plan's kit, for the app's why line. <paramref name="Swapped"/> once the plan has it.
/// </summary>
public sealed record SwapItem(Guid WorkoutId, string Workout, string From, string To, string Slot, string FromKit, string Kit, bool Swapped);

/// <summary>
/// The swaps a block's review offers for <paramref name="Block"/>, the next one. <paramref name="State"/> is null
/// until answered, then <see cref="SwapStates.Swapped"/> or <see cref="SwapStates.Kept"/>; <paramref name="Count"/> is
/// how many were swapped. <paramref name="Open"/> until the next block's first workout: after it, the answer stands.
/// <paramref name="Kept"/> are the workouts' main lifts, which never swap; <paramref name="GoEasy"/> the plan's go-easy
/// areas, for the sheet's words.
/// </summary>
public sealed record ReviewSwaps(int Block, string? State, int Count, bool Open, IReadOnlyList<SwapItem> Items, IReadOnlyList<string> Kept, IReadOnlyList<string> GoEasy);

/// <summary>One swap asked for: the accessory <paramref name="ExerciseId"/> in the workout <paramref name="WorkoutId"/>.</summary>
public sealed record SwapPick(Guid WorkoutId, string ExerciseId);

/// <summary>The swaps to make for the next block; none keeps every exercise.</summary>
public sealed record SwapsRequest(IReadOnlyList<SwapPick>? Swap);

public static class SwapStates
{
    public const string Swapped = "swapped";
    public const string Kept = "kept";
}

/// <summary>
/// Accessory swaps between blocks (docs/training.md → Plans that grow, Swaps). A block's review offers, for the next
/// block, one accessory a workout swapped for the next core exercise for the same movement: on the plan's kit, away
/// from its go-easy areas, and not one the plan already has. Each workout's main lifts (its first two as made) never
/// swap, nor does a lift something is being tried for (<see cref="LiftTries.Holds(LiftTry)"/>). Which accessory turns
/// with the block, so a plan doesn't swap the same one every time.
/// <para>
/// A swapped exercise remembers <see cref="PlanExercise.Origin"/>, the one the plan was made with, so remaking the
/// workouts (a change of priorities) swaps it in again; and <see cref="PlanExercise.SwappedFrom"/>, the one it
/// replaced this time, so the answer can change or be undone until the next block's first workout. The next block's
/// answer settles the last one's: its swaps become the plan's own.
/// </para>
/// </summary>
public static class AccessorySwaps
{
    /// <summary>A block's swaps were answered: <see cref="TrainingPlanEvent.Position"/> is the block reviewed.</summary>
    public const string Event = "swaps";

    public const string NotOffered = "That swap isn't offered for this block.";

    public static string Started(int block) => $"Block {block} has started: swaps were for before its first workout.";

    /// <summary>A Gym plan made from a split: Hyrox's workouts are its stations, and your own plan is yours.</summary>
    public static bool Applies(TrainingPlan plan) =>
        plan.Kind == PlanKinds.Gym && plan.Split != Splits.Hyrox && plan.Split != Splits.Custom;

    /// <summary>"swapped:3" or "kept", as the event keeps it.</summary>
    public static string Detail(int count) => count > 0 ? $"{SwapStates.Swapped}:{count}" : SwapStates.Kept;

    public static (string? State, int Count) Parse(string? detail)
    {
        if (detail is null)
        {
            return (null, 0);
        }

        var parts = detail.Split(':');
        return parts[0] == SwapStates.Swapped && parts.Length == 2 && int.TryParse(parts[1], out var count)
            ? (SwapStates.Swapped, count)
            : (SwapStates.Kept, 0);
    }

    /// <summary>Each workout's main lifts: its first two as the answers make it, or as it is when edited by hand.</summary>
    public static IReadOnlyDictionary<Guid, IReadOnlySet<string>> MainLifts(IReadOnlyList<PlanWorkout> workouts, PlanAnswers answers, ExerciseLibrary library)
    {
        var made = PlanGenerator.Generate(answers with { Priorities = null }, library, [.. workouts.Select(item => item.Id)])
            .ToDictionary(item => item.Id);
        return workouts.ToDictionary(
            workout => workout.Id,
            workout => (IReadOnlySet<string>)(!workout.Edited && made.TryGetValue(workout.Id, out var plain) ? plain.Exercises : workout.Exercises.Where(item => !item.Added).ToList())
                .Take(2).Select(item => item.ExerciseId).ToHashSet(StringComparer.Ordinal));
    }

    /// <summary>
    /// What block <paramref name="block"/> could swap, from the workouts as they are before its swaps: a workout's
    /// accessories that have another exercise to go to, one of them taken in turn by the block. The
    /// <paramref name="held"/> exercises neither go nor come in.
    /// </summary>
    public static IReadOnlyList<SwapItem> Offer(IReadOnlyList<PlanWorkout> workouts, PlanAnswers answers, ExerciseLibrary library, int block, IReadOnlyCollection<string> held)
    {
        var kit = EquipmentPresets.KitOf(answers.Equipment);
        var mains = MainLifts(workouts, answers, library);
        var used = workouts.SelectMany(item => item.Exercises).Select(item => item.ExerciseId).Concat(held).ToHashSet(StringComparer.Ordinal);
        var items = new List<SwapItem>();
        foreach (var workout in workouts)
        {
            var choices = new List<(PlanExercise From, CoreExercise To, Slot Slot)>();
            foreach (var exercise in workout.Exercises)
            {
                if (!Swappable(exercise) || held.Contains(exercise.ExerciseId) || mains[workout.Id].Contains(Original(exercise)) || mains[workout.Id].Contains(exercise.ExerciseId))
                {
                    continue;
                }

                if (Next(exercise.ExerciseId, kit, answers, library, used) is { } next)
                {
                    choices.Add((exercise, next.To, next.Slot));
                }
            }

            if (choices.Count == 0)
            {
                continue;
            }

            var (from, to, slot) = choices[Math.Max(0, block - 2) % choices.Count];
            used.Add(to.Id);
            items.Add(new SwapItem(workout.Id, workout.Name, from.ExerciseId, to.Id, SlotName(slot), KitOn(from.ExerciseId, slot, kit), KitOf(to, kit), false));
        }

        return items;
    }

    /// <summary>The workouts with the picked swaps made, their sets and warm-ups worked out again.</summary>
    public static IReadOnlyList<PlanWorkout> Apply(IReadOnlyList<PlanWorkout> workouts, IReadOnlyList<SwapItem> picked, PlanAnswers answers, ExerciseLibrary library)
    {
        var result = workouts.Select(workout =>
        {
            var mine = picked.Where(item => item.WorkoutId == workout.Id).ToList();
            if (mine.Count == 0)
            {
                return workout;
            }

            var exercises = workout.Exercises.Select(exercise => mine.FirstOrDefault(item => item.From == exercise.ExerciseId && !exercise.Added) is { } swap
                    ? Swap(exercise, swap.To, answers, library) with { Origin = Original(exercise), SwappedFrom = exercise.ExerciseId }
                    : exercise)
                .ToList();
            return Mobility.Attach(workout with { Exercises = exercises, Minutes = PlanGenerator.Minutes(exercises, answers.Minutes) }, answers, library);
        }).ToList();
        return PlanGenerator.Grown(result, answers, library);
    }

    /// <summary>The block's swaps undone: each swapped exercise back to the one it replaced.</summary>
    public static IReadOnlyList<PlanWorkout> Revert(IReadOnlyList<PlanWorkout> workouts, PlanAnswers answers, ExerciseLibrary library)
    {
        if (!workouts.Any(workout => workout.Exercises.Any(item => item.SwappedFrom is not null)))
        {
            return workouts;
        }

        var result = workouts.Select(workout =>
        {
            if (!workout.Exercises.Any(item => item.SwappedFrom is not null))
            {
                return workout;
            }

            var exercises = workout.Exercises.Select(exercise => exercise.SwappedFrom is { } was && library.Find(was) is not null
                    ? Swap(exercise, was, answers, library) with { Origin = was == exercise.Origin ? null : exercise.Origin, SwappedFrom = null }
                    : exercise)
                .ToList();
            return Mobility.Attach(workout with { Exercises = exercises, Minutes = PlanGenerator.Minutes(exercises, answers.Minutes) }, answers, library);
        }).ToList();
        return PlanGenerator.Grown(result, answers, library);
    }

    /// <summary>The last block's swaps settled: they're the plan's own now, so this block's answer can't undo them.</summary>
    public static IReadOnlyList<PlanWorkout> Settle(IReadOnlyList<PlanWorkout> workouts) =>
        [.. workouts.Select(workout => workout.Exercises.Any(item => item.SwappedFrom is not null)
            ? workout with { Exercises = [.. workout.Exercises.Select(item => item with { SwappedFrom = null })] }
            : workout)];

    /// <summary>
    /// Workouts made again from the answers (<paramref name="made"/>, the same ids as <paramref name="before"/>) get
    /// the swaps they had back, while the exercise swapped in still fits the answers.
    /// </summary>
    public static IReadOnlyList<PlanWorkout> Carry(IReadOnlyList<PlanWorkout> before, IReadOnlyList<PlanWorkout> made, PlanAnswers answers, ExerciseLibrary library)
    {
        var old = before.ToDictionary(item => item.Id);
        var kit = EquipmentPresets.KitOf(answers.Equipment);
        var changed = false;
        var result = made.Select(workout =>
        {
            if (!old.TryGetValue(workout.Id, out var was))
            {
                return workout;
            }

            var exercises = workout.Exercises.ToList();
            foreach (var swapped in was.Exercises.Where(item => item.Origin is not null))
            {
                var index = exercises.FindIndex(item => item.ExerciseId == swapped.Origin && !item.Added);
                if (index < 0 || exercises.Any(item => item.ExerciseId == swapped.ExerciseId) || !Fits(swapped.ExerciseId, swapped.Origin!, kit, answers, library))
                {
                    continue;
                }

                exercises[index] = Swap(exercises[index], swapped.ExerciseId, answers, library) with { Origin = swapped.Origin, SwappedFrom = swapped.SwappedFrom };
                changed = true;
            }

            return exercises.SequenceEqual(workout.Exercises) ? workout : Mobility.Attach(workout with { Exercises = exercises, Minutes = PlanGenerator.Minutes(exercises, answers.Minutes) }, answers, library);
        }).ToList();
        return changed ? PlanGenerator.Grown(result, answers, library) : made;
    }

    private static string Original(PlanExercise exercise) => exercise.Origin ?? exercise.ExerciseId;

    /// <summary>An accessory a swap can take: a plain exercise, not brought in by a priority, not in a superset or a timed block.</summary>
    private static bool Swappable(PlanExercise exercise) =>
        !exercise.Added && !exercise.Superset && exercise.Format is null && exercise.Metres is null && exercise.Minutes is null;

    /// <summary>The exercise for <paramref name="id"/>, prescribed as the generator would, the rest kept.</summary>
    private static PlanExercise Swap(PlanExercise exercise, string id, PlanAnswers answers, ExerciseLibrary library)
    {
        var slot = SlotsOf(id).Intersect(SlotsOf(exercise.ExerciseId)).Cast<Slot?>().FirstOrDefault() ?? SlotsOf(id).FirstOrDefault();
        var made = PlanGenerator.Prescribe(library.Find(id)!, PlanGenerator.Compound(slot), first: false, answers);
        return made with { Superset = exercise.Superset };
    }

    private static IEnumerable<Slot> SlotsOf(string id) => CoreExercises.All.Where(item => item.Id == id).Select(item => item.Slot).Distinct();

    private static IReadOnlyList<CoreExercise> Fitting(Slot slot, IReadOnlySet<string> kit, PlanAnswers answers, ExerciseLibrary library) =>
        [.. CoreExercises.Fitting(slot, kit, answers.GoEasy, answers.Experience, answers.Goal).Where(item => library.Find(item.Id) is not null)];

    /// <summary>A barbell, dumbbells, a cable or a machine: weight that steps up a little at a time.</summary>
    private static readonly HashSet<string> Weighted = [Kit.Barbell, Kit.Dumbbell, Kit.Cable, Kit.Machine];

    /// <summary>What a weighted exercise may swap to: weighted again, or a hard one on the bar (a pulldown to chin-ups).</summary>
    private static readonly HashSet<string> AfterWeighted = [.. Weighted, Kit.Bar];

    /// <summary>What a kettlebell exercise may swap to: anything but your body weight alone.</summary>
    private static readonly HashSet<string> AfterKettlebell = [.. Weighted, Kit.Kettlebell, Kit.Bar];

    /// <summary>A swap to less to load it with: weighted to your body weight alone, a kettlebell to nothing.</summary>
    internal static bool StepsDown(string from, string to) =>
        (Weighted.Contains(from) && !AfterWeighted.Contains(to)) || (from == Kit.Kettlebell && !AfterKettlebell.Contains(to));

    /// <summary>
    /// The next core exercise after <paramref name="id"/> for its movement, round to the first, that the plan doesn't
    /// have. A swap is never a step down: a weighted one doesn't go to your body weight alone (a machine press to push-ups).
    /// </summary>
    private static (CoreExercise To, Slot Slot)? Next(string id, IReadOnlySet<string> kit, PlanAnswers answers, ExerciseLibrary library, IReadOnlySet<string> used)
    {
        foreach (var slot in SlotsOf(id))
        {
            var fitting = Fitting(slot, kit, answers, library);
            var at = fitting.ToList().FindIndex(item => item.Id == id);
            var order = at < 0 ? fitting : [.. fitting.Skip(at + 1), .. fitting.Take(at)];
            var from = KitOn(id, slot, kit);
            if (order.FirstOrDefault(item => item.Id != id && !used.Contains(item.Id) && !StepsDown(from, KitOf(item, kit))) is { } next)
            {
                return (next, slot);
            }
        }

        return null;
    }

    /// <summary>The swapped-in exercise still fits the answers for the movement it took over.</summary>
    private static bool Fits(string id, string origin, IReadOnlySet<string> kit, PlanAnswers answers, ExerciseLibrary library) =>
        SlotsOf(origin).Any(slot => Fitting(slot, kit, answers, library).Any(item => item.Id == id));

    private static string KitOf(CoreExercise exercise, IReadOnlySet<string> kit) => exercise.Kit.FirstOrDefault(kit.Contains) ?? exercise.Kit[0];

    private static string KitOn(string id, Slot slot, IReadOnlySet<string> kit) =>
        CoreExercises.All.FirstOrDefault(item => item.Id == id && item.Slot == slot) is { } core ? KitOf(core, kit) : "";

    private static string SlotName(Slot slot) => JsonNamingPolicy.CamelCase.ConvertName(slot.ToString());
}
