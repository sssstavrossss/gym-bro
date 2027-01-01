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
/// swap, nor does a lift something is being tried for (<see cref="LiftTries.Holds(LiftTry, DateOnly)"/>). Which accessory turns
/// with the block, so a plan doesn't swap the same one every time.
/// <para>
/// A swapped exercise remembers <see cref="PlanExercise.Origin"/>, the one the plan was made with, so remaking the
/// workouts (a change of priorities) swaps it in again; and <see cref="PlanExercise.SwappedFrom"/>, the one it
/// replaced this time, with its sets, reps, rest and place (<see cref="PlanExercise.Replaced"/>), so the answer can
/// change or be undone until the next block's first workout. The next block's answer settles the last one's: its swaps
/// become the plan's own.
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
    /// <paramref name="held"/> exercises neither go nor come in; a workout's turn passes to its next accessory. One
    /// whose swap was already <paramref name="made"/> offers that one again, whatever has changed since, and one whose
    /// swap still stands (<see cref="Revert"/>) offers nothing.
    /// </summary>
    public static IReadOnlyList<SwapItem> Offer(
        IReadOnlyList<PlanWorkout> workouts, PlanAnswers answers, ExerciseLibrary library, int block, IReadOnlyCollection<string> held, IReadOnlyDictionary<Guid, PlanExercise>? made = null)
    {
        var kit = EquipmentPresets.KitOf(answers.Equipment);
        var mains = MainLifts(workouts, answers, library);
        var used = workouts.SelectMany(item => item.Exercises).Select(item => item.ExerciseId)
            .Concat(held)
            .Concat(made?.Values.Select(item => item.ExerciseId) ?? [])
            .ToHashSet(StringComparer.Ordinal);
        var items = new List<SwapItem>();
        foreach (var workout in workouts.Where(workout => !workout.Exercises.Any(Swapped)))
        {
            if (made?.GetValueOrDefault(workout.Id) is { } swap && HasReplaced(workout, swap))
            {
                items.Add(Item(workout, swap.SwappedFrom!, swap.ExerciseId, SlotOf(swap.SwappedFrom!, swap.ExerciseId)));
                continue;
            }

            var choices = new List<(string From, string To, Slot Slot)>();
            foreach (var exercise in workout.Exercises)
            {
                if (!Swappable(exercise) || mains[workout.Id].Contains(Original(exercise)) || mains[workout.Id].Contains(exercise.ExerciseId))
                {
                    continue;
                }

                if (Next(exercise.ExerciseId, kit, answers, library, used) is { } next)
                {
                    choices.Add((exercise.ExerciseId, next.To.Id, next.Slot));
                }
            }

            // The held ones count for the turn, so trying something for one lift doesn't move another's.
            var turn = choices.Count == 0 ? 0 : Math.Max(0, block - 2) % choices.Count;
            var free = choices.Skip(turn).Concat(choices.Take(turn)).Where(choice => !held.Contains(choice.From)).ToList();
            if (free.Count == 0)
            {
                continue;
            }

            var (from, to, slot) = free[0];
            used.Add(to);
            items.Add(Item(workout, from, to, slot));
        }

        return items;

        SwapItem Item(PlanWorkout workout, string from, string to, Slot slot) =>
            new(workout.Id, workout.Name, from, to, SlotName(slot), KitOn(from, slot, kit), KitOn(to, slot, kit), false);
    }

    /// <summary>The swaps the block's answer made, by workout: each the exercise it brought in.</summary>
    public static IReadOnlyDictionary<Guid, PlanExercise> Made(IReadOnlyList<PlanWorkout> workouts) =>
        workouts.Where(workout => workout.Exercises.Any(Swapped)).ToDictionary(workout => workout.Id, workout => workout.Exercises.First(Swapped));

    /// <summary>
    /// How many exercises the block's swaps took out of the workouts. One the person has put in again isn't swapped any
    /// more, though what came in for it stands (#619).
    /// </summary>
    public static int Count(IReadOnlyList<PlanWorkout> workouts) => Made(workouts).Count(swap => !HasReplaced(workouts.First(workout => workout.Id == swap.Key), swap.Value));

    private static bool Swapped(PlanExercise exercise) => exercise.SwappedFrom is not null;

    /// <summary>The workout has the exercise that <paramref name="swap"/> replaced.</summary>
    private static bool HasReplaced(PlanWorkout workout, PlanExercise swap) => workout.Exercises.Any(item => item.ExerciseId == swap.SwappedFrom && !item.Added);

    /// <summary>
    /// The exercises of a workout the person saved, with the swaps they had <paramref name="before"/>: changing a
    /// workout doesn't answer the swaps, so they can still be taken back (#628). Once undone, the exercise replaced goes
    /// where the person put its stand-in.
    /// </summary>
    public static IReadOnlyList<PlanExercise> Kept(IReadOnlyList<PlanExercise> saved, IReadOnlyList<PlanExercise> before)
    {
        return [.. saved.Select(item => before.FirstOrDefault(other => other.ExerciseId == item.ExerciseId) is { } was
            ? item with { Origin = was.Origin, SwappedFrom = was.SwappedFrom, Replaced = Moved(item) && was.Replaced is { } replaced ? replaced with { Follows = null } : was.Replaced }
            : item)];

        bool Moved(PlanExercise item) => After(saved, before, item) != After(before, saved, item);

        // The one it comes after, of those in both.
        static string? After(IReadOnlyList<PlanExercise> exercises, IReadOnlyList<PlanExercise> others, PlanExercise item) =>
            exercises.TakeWhile(other => other.ExerciseId != item.ExerciseId).LastOrDefault(one => others.Any(other => other.ExerciseId == one.ExerciseId))?.ExerciseId;
    }

    /// <summary>
    /// The workouts with the picked swaps made, their sets and warm-ups worked out again. One already
    /// <paramref name="made"/> comes in as the person has it by now.
    /// </summary>
    public static IReadOnlyList<PlanWorkout> Apply(
        IReadOnlyList<PlanWorkout> workouts, IReadOnlyList<SwapItem> picked, PlanAnswers answers, ExerciseLibrary library, IReadOnlyDictionary<Guid, PlanExercise>? made = null) =>
        PutIn(
            workouts,
            (workout, exercise) => picked.FirstOrDefault(item => item.WorkoutId == workout.Id && item.From == exercise.ExerciseId) is not { } swap ? null
                : made?.GetValueOrDefault(workout.Id) is { } had && had.ExerciseId == swap.To ? Growth.Made(had)
                : Swap(exercise, swap.To, answers, library),
            answers,
            library);

    /// <summary>
    /// What <paramref name="make"/> gives for other priorities (<paramref name="next"/>) from the workouts without the
    /// swaps that aren't settled, and the swaps put in again, as they were: undone after, they leave the workouts as if
    /// never made.
    /// </summary>
    public static IReadOnlyList<PlanWorkout> WithoutSwaps(
        IReadOnlyList<PlanWorkout> workouts,
        PlanAnswers was,
        PlanAnswers next,
        ExerciseLibrary library,
        Func<IReadOnlyList<PlanWorkout>, IReadOnlyList<PlanWorkout>> make)
    {
        var swaps = Made(workouts);
        return PutIn(
            make(Revert(workouts, was, library, [])),
            (workout, exercise) => swaps.GetValueOrDefault(workout.Id) is { } swap && swap.SwappedFrom == exercise.ExerciseId && !workout.Exercises.Any(item => item.ExerciseId == swap.ExerciseId && !item.Added)
                ? Growth.Made(swap)
                : null,
            next,
            library);
    }

    /// <summary>The workouts with each exercise <paramref name="standIn"/> gives one for swapped to it.</summary>
    private static IReadOnlyList<PlanWorkout> PutIn(IReadOnlyList<PlanWorkout> workouts, Func<PlanWorkout, PlanExercise, PlanExercise?> standIn, PlanAnswers answers, ExerciseLibrary library)
    {
        var result = workouts.Select(workout =>
        {
            var exercises = workout.Exercises.Select(exercise => !exercise.Added && standIn(workout, exercise) is { } made
                    ? made with { Superset = exercise.Superset, Origin = Original(exercise), SwappedFrom = exercise.ExerciseId, Replaced = Was(exercise) }
                    : exercise)
                .ToList();
            return exercises.SequenceEqual(workout.Exercises) ? workout : Mobility.Attach(workout with { Exercises = exercises, Minutes = PlanGenerator.Minutes(exercises, answers.Minutes) }, answers, library);
        }).ToList();
        return result.SequenceEqual(workouts) ? workouts : Placed(Growth.Tied(PlanGenerator.Grown(result, answers, library, before: workouts), workouts, Event), workouts);
    }

    /// <summary>The exercise a swap replaces, to give back when it's undone.</summary>
    private static Replaced Was(PlanExercise exercise) => new(Growth.Made(exercise).Unswapped() with { Origin = exercise.Origin });

    /// <summary>The workouts with the swaps that weren't in <paramref name="before"/>, each knowing where the one it replaced was.</summary>
    private static IReadOnlyList<PlanWorkout> Placed(IReadOnlyList<PlanWorkout> workouts, IReadOnlyList<PlanWorkout> before) =>
        [.. workouts.Select(workout =>
        {
            var was = before.First(item => item.Id == workout.Id).Exercises;
            PlanExercise Place(PlanExercise item, int now)
            {
                var at = item.Replaced is null || was.Any(other => other.ExerciseId == item.ExerciseId)
                    ? -1
                    : was.ToList().FindIndex(other => !other.Added && (other.ExerciseId == item.SwappedFrom || other.ExerciseId == item.Origin));
                return at < 0 ? item : item with { Replaced = item.Replaced! with { Follows = PlanEdits.Follows(was, at, workout.Exercises, now) } };
            }

            return workout with { Exercises = [.. workout.Exercises.Select(Place)] };
        })];

    /// <summary>
    /// The block's swaps undone: each swapped exercise back to the one it replaced, as it was and where it was, without
    /// what a priority only brought in because of them. One stands when either of the two is <paramref name="held"/>, or
    /// when the person has put the replaced one in the workout again, with what the plan needs because of it.
    /// </summary>
    public static IReadOnlyList<PlanWorkout> Revert(IReadOnlyList<PlanWorkout> workouts, PlanAnswers answers, ExerciseLibrary library, IReadOnlyCollection<string> held)
    {
        bool Back(PlanWorkout workout, PlanExercise item) => item.SwappedFrom is { } was && library.Find(was) is not null && !held.Contains(was) && !held.Contains(item.ExerciseId)
            && !HasReplaced(workout, item);
        if (!workouts.Any(workout => workout.Exercises.Any(item => Back(workout, item))))
        {
            return workouts;
        }

        var result = workouts.Select(workout =>
        {
            if (!workout.Exercises.Any(item => Back(workout, item)))
            {
                return workout;
            }

            var exercises = workout.Exercises.Select(exercise => Back(workout, exercise)
                    ? exercise.Replaced?.Exercise
                        ?? Swap(exercise, exercise.SwappedFrom!, answers, library) with { Origin = exercise.SwappedFrom == exercise.Origin ? null : exercise.Origin }
                    : exercise)
                .ToList();
            foreach (var swapped in workout.Exercises.Where(item => Back(workout, item)))
            {
                PlanEdits.PutBack(exercises, exercises.FindIndex(item => item.ExerciseId == swapped.SwappedFrom && !item.Added), swapped.Replaced?.Follows);
            }

            return Mobility.Attach(workout with { Exercises = exercises, Minutes = PlanGenerator.Minutes(exercises, answers.Minutes) }, answers, library);
        }).ToList();
        var without = Growth.Without(result, Event, answers, library);
        return PlanGenerator.Grown(without, answers, library, before: Made(without).Count > 0 ? result : without);
    }

    /// <summary>The last block's swaps settled: they're the plan's own now, so this block's answer can't undo them.</summary>
    public static IReadOnlyList<PlanWorkout> Settle(IReadOnlyList<PlanWorkout> workouts) =>
    [
        .. Growth.Untied(workouts, Event).Select(workout => workout with
        {
            Exercises = [.. workout.Exercises.Select(item => item with { SwappedFrom = null, Replaced = null })],
        }),
    ];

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

                var replaced = swapped.SwappedFrom is not { } from ? null
                    : from == swapped.Origin ? exercises[index]
                    : Swap(exercises[index], from, answers, library) with { Origin = swapped.Origin };
                exercises[index] = Swap(exercises[index], swapped.ExerciseId, answers, library) with
                {
                    Origin = swapped.Origin,
                    SwappedFrom = swapped.SwappedFrom,
                    Replaced = replaced is null ? null : Was(replaced),
                };
                changed = true;
            }

            return exercises.SequenceEqual(workout.Exercises) ? workout : Mobility.Attach(workout with { Exercises = exercises, Minutes = PlanGenerator.Minutes(exercises, answers.Minutes) }, answers, library);
        }).ToList();
        return changed ? Placed(Growth.Tied(PlanGenerator.Grown(result, answers, library, before: made), made, Event), made) : made;
    }

    private static string Original(PlanExercise exercise) => exercise.Origin ?? exercise.ExerciseId;

    /// <summary>An accessory a swap can take: a plain exercise, not brought in by a priority, not in a superset or a timed block.</summary>
    private static bool Swappable(PlanExercise exercise) =>
        !exercise.Added && !exercise.Superset && exercise.Format is null && exercise.Metres is null && exercise.Minutes is null;

    /// <summary>The exercise for <paramref name="id"/>, prescribed as the generator would, the rest kept.</summary>
    private static PlanExercise Swap(PlanExercise exercise, string id, PlanAnswers answers, ExerciseLibrary library)
    {
        var made = PlanGenerator.Prescribe(library.Find(id)!, PlanGenerator.Compound(SlotOf(exercise.ExerciseId, id)), first: false, answers);
        return made with { Superset = exercise.Superset };
    }

    /// <summary>The movement a swap is for: one both exercises are listed under, else the new one's own.</summary>
    private static Slot SlotOf(string from, string to) =>
        SlotsOf(to).Intersect(SlotsOf(from)).Cast<Slot?>().FirstOrDefault() ?? SlotsOf(to).FirstOrDefault();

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
