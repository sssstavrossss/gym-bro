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

    /// <summary>
    /// The priority muscle still has the new exercise, so nothing brings the old one back next to it, nor another one
    /// the priorities had put elsewhere: the plan's own ones, and one a priority brought in.
    /// </summary>
    [Theory]
    [InlineData("muscle:traps,muscle:biceps", new[] { 0, 1, 3, 4 }, 75, "Upper A", "dumbbell-bicep-curl", "hammer-curls")]
    [InlineData("group:arms", new[] { 0, 1, 2, 3, 4 }, 60, "Push", "triceps-pushdown", "standing-dumbbell-triceps-extension")]
    [InlineData("muscle:traps,muscle:quads", new[] { 0, 1, 2, 3, 4 }, 60, null, "dumbbell-shrug", "barbell-shrug")]
    [InlineData("muscle:chest,muscle:calves", new[] { 0, 1, 3, 4 }, 45, null, "standing-calf-raises", "seated-calf-raise")]
    public void No_priority_brings_the_old_one_back_next_to_the_new_one(string priorities, int[] days, int minutes, string? name, string from, string to)
    {
        var answers = Answers(priorities.Split(','), days, minutes);
        var plan = PlanGenerator.Generate(answers, Library);
        var ids = plan.Where(item => (name is null || item.Name == name) && PlanSwaps.Has(item, from) && !PlanSwaps.Has(item, to)).Select(item => item.Id).ToList();
        Assert.NotEmpty(ids);

        var (after, swapped) = PlanSwaps.Swap(plan, ids, Find(from), Find(to), answers, Library);

        Assert.Equal(ids, swapped);
        Assert.All(plan.Zip(after), pair => Assert.Equal(
            [.. pair.First.Exercises.Select(item => ids.Contains(pair.First.Id) && item.ExerciseId == from ? to : item.ExerciseId).Order()],
            pair.Second.Exercises.Select(item => item.ExerciseId).Order()));
    }

    /// <summary>
    /// Curls for every shrug leave the traps, which should grow first, with nothing. So a shrug comes back, and that
    /// workout is left as it was: it doesn't get both.
    /// </summary>
    [Fact]
    public void A_priority_left_with_nothing_keeps_the_old_exercise_in_one_workout()
    {
        var answers = Answers(["muscle:traps"]);
        var plan = PlanGenerator.Generate(answers, Library);
        var ids = plan.Where(item => PlanSwaps.Has(item, "dumbbell-shrug")).Select(item => item.Id).ToList();
        Assert.True(ids.Count > 1);

        var (after, swapped) = PlanSwaps.Swap(plan, ids, Find("dumbbell-shrug"), Find("hammer-curls"), answers, Library);

        Assert.Equal(ids.Count - 1, swapped.Count);
        Assert.All(ids, id =>
        {
            var now = after.Single(item => item.Id == id);
            Assert.Equal(swapped.Contains(id), PlanSwaps.Has(now, "hammer-curls"));
            Assert.Equal(!swapped.Contains(id), PlanSwaps.Has(now, "dumbbell-shrug"));
        });
    }
}
