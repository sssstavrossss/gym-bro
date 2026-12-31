namespace GymBro.Api.Training;

/// <summary>
/// An exercise of a plan swapped for another, as Swap in Train's workout editor does it (PlanWorkoutSheet.vue): the
/// new one keeps the sets, the target and the rest, and its place in a circuit. A hold for a lift, or the other way
/// round, takes its own kind of target. What the priorities add is worked out again over the whole plan.
/// </summary>
public static class PlanSwaps
{
    public static bool Has(PlanWorkout workout, string exerciseId) => workout.Exercises.Any(item => item.ExerciseId == exerciseId);

    /// <param name="ids">The workouts to swap it in. Each has <paramref name="from"/>, and not <paramref name="to"/> yet.</param>
    /// <returns>
    /// The plan after it, and the workouts where it was really swapped. A priority adds the old exercise right back when
    /// the swap leaves its muscle with none; there it stays, so that a workout doesn't end up with both.
    /// </returns>
    public static (IReadOnlyList<PlanWorkout> Workouts, IReadOnlyList<Guid> Swapped) Swap(
        IReadOnlyList<PlanWorkout> workouts, IReadOnlyCollection<Guid> ids, Exercise from, Exercise to, PlanAnswers answers, ExerciseLibrary library)
    {
        var swapped = PlanGenerator.Grown(
            [.. workouts.Select(workout => ids.Contains(workout.Id) ? With(workout, from, to, answers, library) : workout)], answers, library, before: workouts);
        var back = swapped.Where(workout => ids.Contains(workout.Id) && Has(workout, from.Id)).Select(workout => workout.Id).ToHashSet();
        return back.Count == 0
            ? (swapped, [.. ids])
            : Swap(workouts, [.. ids.Where(id => !back.Contains(id))], from, to, answers, library);
    }

    private static PlanWorkout With(PlanWorkout workout, Exercise from, Exercise to, PlanAnswers answers, ExerciseLibrary library)
    {
        var at = workout.Exercises.TakeWhile(item => item.ExerciseId != from.Id).Count();
        return PlanEdits.Change(workout, at, InPlaceOf(workout, at, from, to, answers), answers, library);
    }

    private static PlanExercise InPlaceOf(PlanWorkout workout, int at, Exercise from, Exercise to, PlanAnswers answers)
    {
        // An exercise a priority brought in is the person's own once they picked it. A block's swap on it ends too.
        var was = workout.Exercises[at] with { Origin = null, SwappedFrom = null };
        was = was.Added ? Growth.Own(was, was.Lean) : was;
        if (TargetOf(from) == TargetOf(to))
        {
            return was with { ExerciseId = to.Id };
        }

        var fresh = PlanGenerator.Prescribe(to, to.Mechanic == "compound", first: false, answers) with
        {
            Sets = was.Sets,
            Superset = was.Superset,
            Format = was.Format,
            Minutes = was.Minutes,
        };
        var inCircuit = was.Superset || workout.Exercises.ElementAtOrDefault(at + 1) is { Superset: true };
        return fresh with
        {
            RepMin = TargetOf(to) == Target.Reps ? fresh.RepMin : null,
            RepMax = TargetOf(to) == Target.Reps ? fresh.RepMax : null,
            RestSeconds = inCircuit ? was.RestSeconds + was.RestCut : fresh.RestSeconds,
        };
    }

    private enum Target
    {
        Reps,
        Hold,

        /// <summary>A run or a carry: as far as it goes, with no number to hit.</summary>
        Open,
    }

    private static Target TargetOf(Exercise exercise) => exercise.Measure switch
    {
        ExerciseMeasure.WeightReps or ExerciseMeasure.Reps => Target.Reps,
        ExerciseMeasure.Time => Target.Hold,
        _ => Target.Open,
    };
}
