using GymBro.Api.Data;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>What you try for a stuck lift (docs/training.md → Stuck lifts): the rules.</summary>
public sealed class LiftTriesRulesTests
{
    private const string Bench = "barbell-bench-press-medium-grip";
    private const string Press = "dumbbell-bench-press";
    private const string Incline = "incline-dumbbell-press";
    private const string Row = "seated-cable-rows";
    private const string Curl = "dumbbell-bicep-curl";
    private const string Pushups = "pushups";

    private static readonly ExerciseLibrary Library = ExerciseCatalog.Current;
    private static readonly TrainingNumbers Numbers = TrainingNumbers.Current;

    private static PlanExercise Lift(string id, int sets = 3, int low = 8, int high = 10, int rest = 120) => new(id, sets, low, high, null, rest);

    private static PlanWorkout Workout(string name, params PlanExercise[] exercises) =>
        new(Guid.NewGuid(), name, PlanGenerator.Minutes(exercises, 60), exercises);

    /// <summary>A plan of two workouts on Monday and Thursday, at its first workout.</summary>
    private static TryPlan Plan(IReadOnlyList<PlanWorkout> workouts, int next = 0, int? lighterFrom = null, string[]? priorities = null, string[]? equipment = null) => new(
        new TrainingPlan
        {
            Id = Guid.NewGuid(),
            Kind = PlanKinds.Gym,
            Goal = PlanGoals.Muscle,
            Weekdays = [0, 3],
            Minutes = 60,
            Experience = Experience.Some,
            Equipment = equipment ?? [EquipmentPresets.Gym],
            Split = Splits.FullBody,
            Priorities = priorities ?? [],
            BlockWeeks = PlanRules.BlockWeeks,
            LighterFrom = lighterFrom,
        },
        workouts,
        next);

    private static TryPlan BenchTwice(int sets = 3, int low = 8, int high = 10) => Plan(
    [
        Workout("A", Lift(Bench, sets, low, high), Lift(Row)),
        Workout("B", Lift(Bench, sets, low, high), Lift(Curl, low: 10, high: 12, rest: 90)),
    ]);

    private static readonly LiftFacts Done = new([new LiftSet(70, 8, 1), new LiftSet(70, 7, 0), new LiftSet(65, 8, null)]);

    private static IReadOnlyList<TryPlanned> Options(TryPlan plan, string reading, string exercise = Bench, LiftFacts? facts = null) =>
        LiftTries.Options(reading, Library.Find(exercise)!, plan, facts ?? Done, Library, Numbers);

    private static TryPlanned? Option(TryPlan plan, string kind, string exercise = Bench, LiftFacts? facts = null) =>
        Options(plan, kind is TryKinds.Easier or TryKinds.Lighter ? TryReadings.Slip : TryReadings.Flat, exercise, facts)
            .SingleOrDefault(item => item.Option.Kind == kind);

    private static string Shape(IReadOnlyList<PlanWorkout> workouts) => PlanWorkouts.Serialize(workouts);

    [Fact]
    public void A_flat_lift_and_a_slipping_one_are_offered_different_things_in_order()
    {
        var plan = BenchTwice();
        Assert.Equal([TryKinds.Sets, TryKinds.Reps, TryKinds.Swap], Options(plan, TryReadings.Flat).Select(item => item.Option.Kind));
        Assert.Equal([TryKinds.Easier, TryKinds.Lighter, TryKinds.Reps], Options(plan, TryReadings.Slip).Select(item => item.Option.Kind));
    }

    [Fact]
    public void Only_a_weight_or_reps_lift_of_a_gym_or_hybrid_plan_outside_a_timed_block_has_any()
    {
        var plan = BenchTwice();
        var bench = Library.Find(Bench)!;
        Assert.True(LiftTries.Has(plan.Plan, plan.Workouts, bench));
        Assert.False(LiftTries.Has(plan.Plan, plan.Workouts, Library.Find(Press)!));

        plan.Plan.Kind = PlanKinds.Cardio;
        Assert.False(LiftTries.Has(plan.Plan, plan.Workouts, bench));

        plan.Plan.Kind = PlanKinds.Hybrid;
        var circuit = Workout("C", Lift(Row) with { Format = "amrap", Minutes = 10 }, Lift(Bench) with { Superset = true });
        Assert.False(LiftTries.Has(plan.Plan, [circuit], bench));
    }

    [Fact]
    public void Another_set_goes_on_every_day_with_the_lift_and_says_what_the_muscle_gets()
    {
        var plan = BenchTwice();
        var option = Option(plan, TryKinds.Sets)!.Option;

        Assert.Equal(Numbers.Plateau.Tries.Weeks, option.Weeks);
        Assert.Equal(["A", "B"], option.Changes.Select(item => item.Name));
        Assert.Equal([0, 3], option.Changes.Select(item => item.Day));
        Assert.All(option.Changes, item => Assert.Equal((3, 4), (item.From.Sets, item.To.Sets)));
        Assert.All(option.Changes, item => Assert.True(item.MinutesTo >= item.MinutesFrom));
        Assert.Equal(new TryMuscle("chest", 6, 8, 10, 14), option.Muscle);
    }

    [Fact]
    public void Another_set_never_takes_the_muscle_past_the_aim_and_stops_at_five_a_workout()
    {
        // 13 chest sets a week: one more fits, a second doesn't.
        var near = Plan(
        [
            Workout("A", Lift(Bench), Lift(Incline, 4)),
            Workout("B", Lift(Bench), Lift(Press)),
        ]);
        var option = Option(near, TryKinds.Sets)!.Option;
        Assert.Equal("A", Assert.Single(option.Changes).Name);
        Assert.Equal((13m, 14m), (option.Muscle!.SetsFrom, option.Muscle.SetsTo));

        var full = Plan([Workout("A", Lift(Bench), Lift(Incline, 4)), Workout("B", Lift(Bench), Lift(Press, 4))]);
        Assert.Null(Option(full, TryKinds.Sets));

        Assert.Null(Option(BenchTwice(sets: 5), TryKinds.Sets));
    }

    [Theory]
    // Compound: heavier from a low end of 8, else lighter. Heavier rests 30 s longer, up to 3:00.
    [InlineData(Bench, 8, 120, 5, 7, 150)]
    [InlineData(Bench, 8, 180, 5, 7, 180)]
    [InlineData(Bench, 5, 180, 8, 10, 180)]
    // Isolation: heavier from 10.
    [InlineData(Curl, 10, 90, 7, 9, 120)]
    [InlineData(Curl, 8, 90, 12, 15, 90)]
    public void Another_range_goes_the_other_way_from_the_one_it_has(string exercise, int low, int rest, int toMin, int toMax, int toRest)
    {
        var plan = Plan([Workout("A", Lift(exercise, low: low, high: low + 2, rest: rest))]);
        var to = Assert.Single(Option(plan, TryKinds.Reps, exercise)!.Option.Changes).To;
        Assert.Equal((toMin, toMax, toRest), (to.RepMin, to.RepMax, to.RestSeconds));
    }

    [Fact]
    public void Another_range_starts_from_the_last_days_best_set()
    {
        // 100 × 8 with 2 left is 133.33 at its best; 6 reps with the first week's 3 left is 102.5 to the step.
        var facts = new LiftFacts([new LiftSet(100, 8, 2), new LiftSet(90, 8, 2)]);
        var planned = Option(BenchTwice(), TryKinds.Reps, facts: facts)!;
        Assert.Equal(new TryKg(100, 102.5m), planned.Option.Kg);
        Assert.Equal(102.5m, planned.StartKg);

        Assert.Null(Option(BenchTwice(), TryKinds.Reps, facts: new LiftFacts([]))!.Option.Kg);
        // Body weight has no load step.
        var pushups = Plan([Workout("A", Lift(Pushups))]);
        Assert.Null(Option(pushups, TryKinds.Reps, Pushups, facts)!.Option.Kg);
    }

    [Fact]
    public void A_swap_brings_in_one_the_plan_does_not_have_with_the_same_sets()
    {
        var plan = BenchTwice();
        var to = LiftTries.SwapFor(Library.Find(Bench)!, plan, Library)!;
        var planned = Option(plan, TryKinds.Swap, facts: Done with { SwapKg = 30 })!;

        Assert.Equal(to.Id, planned.Option.SwapTo);
        Assert.Equal(new TryKg(70, 30), planned.Option.Kg);
        Assert.Equal(30, planned.StartKg);
        Assert.All(planned.Option.Changes, item =>
        {
            Assert.Equal(to.Id, item.To.ExerciseId);
            Assert.Equal(item.From with { ExerciseId = to.Id }, item.To);
        });
        Assert.Equal(ExerciseMeasure.WeightReps, to.Measure);
        Assert.DoesNotContain(plan.Workouts.SelectMany(item => item.Exercises), item => item.ExerciseId == to.Id);

        // Never logged: nothing to start at.
        var fresh = Option(plan, TryKinds.Swap)!;
        Assert.Null(fresh.Option.Kg);
        Assert.Null(fresh.StartKg);
    }

    [Fact]
    public void Easier_sets_take_a_tenth_off_the_last_weight_and_leave_the_plan()
    {
        var plan = BenchTwice();
        var planned = Option(plan, TryKinds.Easier)!;
        Assert.Equal(new TryKg(70, 62.5m), planned.Option.Kg);
        Assert.Equal(new TryEffort(0.5m, 3), planned.Option.Effort);
        Assert.Empty(planned.Option.Changes);
        Assert.Empty(planned.Changes.Workouts);
        Assert.Equal(Shape(plan.Workouts), Shape(planned.Workouts));

        // At least one step under, even when a tenth rounds back up to the same weight.
        Assert.Equal(new TryKg(10, 7.5m), Option(plan, TryKinds.Easier, facts: new LiftFacts([new LiftSet(10, 8, 1)]))!.Option.Kg);
        Assert.Null(Option(plan, TryKinds.Easier, facts: new LiftFacts([])));
        Assert.Null(Option(Plan([Workout("A", Lift(Pushups))]), TryKinds.Easier, Pushups));
    }

    [Theory]
    [InlineData(0, null, true)]
    [InlineData(6, null, true)]
    // The fifth week of six: the lighter week is next anyway.
    [InlineData(8, null, false)]
    [InlineData(10, null, false)]
    // Taken early and not over: a week of two workouts from place 4.
    [InlineData(3, 4, false)]
    [InlineData(5, 4, false)]
    [InlineData(6, 4, true)]
    public void A_lighter_week_is_offered_when_none_is_on_or_about_to_start(int next, int? lighterFrom, bool offered)
    {
        var workouts = BenchTwice().Workouts;
        var option = Option(Plan(workouts, next, lighterFrom), TryKinds.Lighter)?.Option;
        Assert.Equal(offered, option is not null);
        if (option is not null)
        {
            Assert.Equal((1, (int?)next), (option.Weeks, option.Position));
        }
    }

    [Fact]
    public void Going_back_leaves_what_was_edited_since()
    {
        var plan = BenchTwice();
        var planned = Option(plan, TryKinds.Sets)!;
        var answers = PlanRules.AnswersOf(plan.Plan);

        // Untouched: byte for byte what it was.
        var (back, taken) = LiftTries.TakeOut(planned.Workouts, planned.Changes, answers, Library);
        Assert.Equal(Shape(plan.Workouts), Shape(back));
        Assert.Equal(Shape(planned.Workouts), Shape(LiftTries.PutIn(back, taken, answers, Library)));

        // A's row and B's bench edited by hand since.
        var a = planned.Workouts[0];
        var b = planned.Workouts[1];
        IReadOnlyList<PlanWorkout> edited =
        [
            a with { Exercises = [a.Exercises[0], a.Exercises[1] with { Sets = 2 }] },
            b with { Exercises = [b.Exercises[0] with { RepMax = 12 }, b.Exercises[1]] },
        ];
        var (after, undone) = LiftTries.TakeOut(edited, planned.Changes, answers, Library);
        Assert.Equal([a.Id], undone.Workouts.Select(item => item.WorkoutId));
        Assert.Equal((3, 2), (after[0].Exercises[0].Sets, after[0].Exercises[1].Sets));
        Assert.True(after[0].Edited);
        Assert.Equal((4, 12), (after[1].Exercises[0].Sets, after[1].Exercises[0].RepMax));

        // A workout that's gone is skipped.
        var (only, gone) = LiftTries.TakeOut([planned.Workouts[0]], planned.Changes, answers, Library);
        Assert.Single(gone.Workouts);
        Assert.Equal(3, Assert.Single(only).Exercises[0].Sets);
    }

    [Fact]
    public void A_try_is_over_once_its_change_is_nowhere_in_the_plan()
    {
        var plan = BenchTwice();
        var planned = Option(plan, TryKinds.Sets)!;
        Assert.True(LiftTries.Present(TryKinds.Sets, Bench, planned.Changes, plan.Plan, planned.Workouts));
        Assert.False(LiftTries.Present(TryKinds.Sets, Bench, planned.Changes, plan.Plan, plan.Workouts));
    }

    [Fact]
    public void With_priorities_on_the_option_shows_what_the_plan_will_hold_and_going_back_undoes_it()
    {
        string[] priorities = ["group:chest"];
        var start = BenchTwice().Workouts;
        var answers = PlanRules.AnswersOf(Plan(start, priorities: priorities).Plan);
        var grown = PlanGenerator.Grown(start, answers, Library);
        var plan = Plan(grown, priorities: priorities);

        var options = Options(plan, TryReadings.Flat);
        Assert.NotEmpty(options);
        Assert.NotEqual(Shape(start), Shape(grown));
        foreach (var planned in options)
        {
            // Worked out again over the change, as after a hand edit.
            Assert.Equal(Shape(PlanGenerator.Grown(planned.Workouts, answers, Library)), Shape(planned.Workouts));
            foreach (var change in planned.Option.Changes)
            {
                var workout = planned.Workouts.Single(item => item.Id == change.WorkoutId);
                var now = workout.Exercises.First(item => item.ExerciseId == change.To.ExerciseId);
                Assert.Equal((now.Base, workout.Minutes), (change.To.Sets, change.MinutesTo));
            }

            var (back, _) = LiftTries.TakeOut(planned.Workouts, planned.Changes, answers, Library);
            Assert.Equal(Shape(grown), Shape(back));
        }
    }
}
