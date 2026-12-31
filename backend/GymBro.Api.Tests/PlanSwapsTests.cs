using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>One exercise of a plan swapped for another, as Swap in Train's workout editor does it.</summary>
public sealed class PlanSwapsTests
{
    private static readonly ExerciseLibrary Library = ExerciseCatalog.Current;

    private static readonly PlanAnswers Plain = Answers();

    private static PlanAnswers Answers(string[]? priorities = null, int[]? days = null, int minutes = 60)
    {
        var (answers, error) = PlanRules.Check(new PlanRequest
        {
            Goal = "muscle",
            Weekdays = [.. days ?? [0, 1, 3, 4]],
            Minutes = minutes,
            Experience = "some",
            Equipment = ["gym"],
            GoEasy = [],
            Priorities = [.. priorities ?? []],
        });
        Assert.Null(error);
        return answers!;
    }

    private static Exercise Find(string id) => Library.Find(id)!;

    private static PlanWorkout Workout(params PlanExercise[] exercises) => new(Guid.NewGuid(), "Workout A", 45, exercises);

    private static PlanWorkout Swapped(PlanWorkout workout, string from, string to) =>
        Assert.Single(PlanSwaps.Swap([workout], [workout.Id], Find(from), Find(to), Plain, Library).Workouts);

    [Fact]
    public void The_new_exercise_keeps_the_sets_the_reps_and_the_rest_and_nothing_else_changes()
    {
        var plan = PlanGenerator.Generate(Plain, Library);
        var workout = plan.First(item => PlanSwaps.Has(item, "barbell-squat"));

        var (after, swapped) = PlanSwaps.Swap(plan, [workout.Id], Find("barbell-squat"), Find("hack-squat"), Plain, Library);

        Assert.Equal([workout.Id], swapped);
        var now = after.Single(item => item.Id == workout.Id);
        Assert.Equal(workout.Exercises.Select(item => item.ExerciseId == "barbell-squat" ? item with { ExerciseId = "hack-squat" } : item), now.Exercises);
        // Making the plan again leaves a workout that was changed by hand alone.
        Assert.True(now.Edited);
        Assert.Equal(
            PlanWorkouts.Serialize([.. plan.Where(item => item.Id != workout.Id)]),
            PlanWorkouts.Serialize([.. after.Where(item => item.Id != workout.Id)]));
    }

    [Fact]
    public void It_swaps_only_in_the_workouts_it_is_told_to()
    {
        var one = Workout(new PlanExercise("barbell-squat", 3, 6, 8, null, 150));
        var other = Workout(new PlanExercise("barbell-squat", 4, 8, 10, null, 120));

        var (after, _) = PlanSwaps.Swap([one, other], [other.Id], Find("barbell-squat"), Find("hack-squat"), Plain, Library);

        Assert.Equal("barbell-squat", Assert.Single(after[0].Exercises).ExerciseId);
        Assert.Equal(new PlanExercise("hack-squat", 4, 8, 10, null, 120), Assert.Single(after[1].Exercises));
    }

    [Fact]
    public void A_hold_for_a_lift_takes_its_own_target_and_keeps_the_sets()
    {
        var now = Assert.Single(Swapped(Workout(new PlanExercise("cable-crunch", 4, 12, 15, null, 45)), "cable-crunch", "plank").Exercises);
        Assert.Equal(("plank", 4, null, null), (now.ExerciseId, now.Sets, now.RepMin, now.RepMax));
        Assert.True(now.Seconds > 0);

        var back = Assert.Single(Swapped(Workout(now), "plank", "cable-crunch").Exercises);
        Assert.Equal(("cable-crunch", 4, null), (back.ExerciseId, back.Sets, back.Seconds));
        Assert.True(back.RepMin > 0 && back.RepMax >= back.RepMin);
    }

    [Fact]
    public void It_stays_in_its_circuit_with_the_circuit_s_rest()
    {
        var workout = Workout(
            new PlanExercise("cable-crunch", 3, 12, 15, null, 30, Format: BlockFormats.Emom, Minutes: 10),
            new PlanExercise("plank", 3, null, null, 40, 30, Superset: true));

        var first = Swapped(workout, "cable-crunch", "side-bridge").Exercises[0];
        Assert.Equal((BlockFormats.Emom, 10, 30), (first.Format, first.Minutes, first.RestSeconds));

        var second = Swapped(workout, "plank", "hanging-leg-raise").Exercises[1];
        Assert.Equal((true, 30), (second.Superset, second.RestSeconds));
    }

    [Fact]
    public void An_exercise_a_priority_brought_in_becomes_the_person_s_own()
    {
        var answers = Answers(["muscle:traps", "muscle:biceps"]);
        var plan = PlanGenerator.Generate(answers, Library);
        var workout = plan.First(item => item.Exercises.Any(exercise => exercise.Added));
        var added = workout.Exercises.First(exercise => exercise.Added);
        var to = Swaps.For(Find(added.ExerciseId), Library, null, []).Select(option => option.Id).First(id => plan.All(item => !PlanSwaps.Has(item, id)));

        var (after, swapped) = PlanSwaps.Swap(plan, [workout.Id], Find(added.ExerciseId), Find(to), answers, Library);

        Assert.Equal([workout.Id], swapped);
        var now = after.Single(item => item.Id == workout.Id);
        Assert.False(now.Exercises.Single(exercise => exercise.ExerciseId == to).Added);
        Assert.False(PlanSwaps.Has(now, added.ExerciseId));
    }

    /// <summary>With these picks, the calf raise a priority brought in comes back next to the one it was swapped for.</summary>
    [Fact]
    public void Where_a_priority_adds_the_old_exercise_right_back_it_stays()
    {
        var answers = Answers(["muscle:chest", "muscle:calves"], minutes: 45);
        var plan = PlanGenerator.Generate(answers, Library);
        var ids = plan.Where(item => PlanSwaps.Has(item, "standing-calf-raises") && !PlanSwaps.Has(item, "seated-calf-raise")).Select(item => item.Id).ToList();

        var (after, swapped) = PlanSwaps.Swap(plan, ids, Find("standing-calf-raises"), Find("seated-calf-raise"), answers, Library);

        Assert.NotEmpty(ids.Except(swapped));
        Assert.All(ids, id =>
        {
            var now = after.Single(item => item.Id == id);
            Assert.Equal(swapped.Contains(id), PlanSwaps.Has(now, "seated-calf-raise"));
            Assert.Equal(!swapped.Contains(id), PlanSwaps.Has(now, "standing-calf-raises"));
        });
    }
}
