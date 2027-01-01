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
    private static TryPlan Plan(IReadOnlyList<PlanWorkout> workouts, int next = 0, int[]? lighterPlaces = null, string[]? priorities = null, IReadOnlyList<TryChange>? others = null) => new(
        new TrainingPlan
        {
            Id = Guid.NewGuid(),
            Kind = PlanKinds.Gym,
            Goal = PlanGoals.Muscle,
            Weekdays = [0, 3],
            Minutes = 60,
            Experience = Experience.Some,
            Equipment = [EquipmentPresets.Gym],
            Split = Splits.FullBody,
            Priorities = priorities ?? [],
            BlockWeeks = PlanRules.BlockWeeks,
            LighterPlaces = lighterPlaces ?? [],
        },
        workouts,
        next,
        others ?? []);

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
        Assert.Null(planned.Option.Effort);
        Assert.Null(planned.Option.Others);
        Assert.Empty(planned.Option.Changes);
        Assert.Empty(planned.Changes.Workouts);
        Assert.Equal(Shape(plan.Workouts), Shape(planned.Workouts));

        // At least one step under, even when a tenth rounds back up to the same weight.
        Assert.Equal(new TryKg(10, 7.5m), Option(plan, TryKinds.Easier, facts: new LiftFacts([new LiftSet(10, 8, 1)]))!.Option.Kg);
        Assert.Null(Option(plan, TryKinds.Easier, facts: new LiftFacts([])));
        Assert.Null(Option(Plan([Workout("A", Lift(Pushups))]), TryKinds.Easier, Pushups));
    }

    [Fact]
    public void The_last_days_effort_is_held_against_what_the_plan_asked_that_day()
    {
        // Done in a week that asked for 1 left; the next workout, a new block's first, asks for 3.
        Assert.Equal(new TryEffort(0.5m, 1, 3), Option(BenchTwice(), TryKinds.Easier, facts: Done with { PlannedRir = 1 })!.Option.Effort);
        Assert.Null(Option(BenchTwice(), TryKinds.Easier, facts: new LiftFacts([new LiftSet(70, 8, null)], PlannedRir: 1))!.Option.Effort);
    }

    [Theory]
    // Only the first block is eased into: its first week asks for 4 left.
    [InlineData(0, null, 4, 100)]
    // Its lighter week, due or taken early, is next, so what counts is the second block's first week.
    [InlineData(10, null, 3, 102.5)]
    [InlineData(5, 4, 3, 102.5)]
    public void A_plan_eased_into_asks_for_its_next_working_weeks_effort(int next, int? lighterAt, int rir, double kg)
    {
        var plan = Plan(BenchTwice().Workouts, next, lighterAt is { } at ? [at] : []);
        plan.Plan.EaseIn = true;
        var facts = new LiftFacts([new LiftSet(100, 8, 2)], PlannedRir: 3);
        Assert.Equal(rir, Option(plan, TryKinds.Easier, facts: facts)!.Option.Effort!.To);
        Assert.Equal((decimal)kg, Option(plan, TryKinds.Reps, facts: facts)!.StartKg);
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
    public void A_lighter_week_is_offered_when_none_is_on_or_about_to_start(int next, int? lighterAt, bool offered)
    {
        var workouts = BenchTwice().Workouts;
        var option = Option(Plan(workouts, next, lighterAt is { } at ? [at] : []), TryKinds.Lighter)?.Option;
        Assert.Equal(offered, option is not null);
        if (option is not null)
        {
            Assert.Equal((1, (int?)next), (option.Weeks, option.Position));
        }
    }

    [Fact]
    public void Going_back_takes_back_only_what_the_try_changed()
    {
        var plan = BenchTwice();
        var planned = Option(plan, TryKinds.Sets)!;
        var answers = PlanRules.AnswersOf(plan.Plan);

        // Untouched: byte for byte what it was.
        var (back, taken) = LiftTries.TakeOut(planned.Workouts, planned.Changes, answers, Library);
        Assert.Equal(Shape(plan.Workouts), Shape(back));
        Assert.Equal(Shape(planned.Workouts), Shape(LiftTries.PutIn(back, taken, [], answers, Library).Workouts));

        // Edited by hand since: only the sets go back.
        var a = planned.Workouts[0];
        var b = planned.Workouts[1];
        IReadOnlyList<PlanWorkout> edited =
        [
            a with { Exercises = [a.Exercises[0], a.Exercises[1] with { Sets = 2 }] },
            b with { Exercises = [b.Exercises[0] with { RepMax = 12, RestSeconds = 150 }, b.Exercises[1] with { Superset = true }] },
        ];
        var (after, _) = LiftTries.TakeOut(edited, planned.Changes, answers, Library);
        Assert.Equal((3, 2), (after[0].Exercises[0].Sets, after[0].Exercises[1].Sets));
        Assert.True(after[0].Edited);
        Assert.Equal(b.Exercises[0] with { Sets = 3, RepMax = 12, RestSeconds = 150 }, after[1].Exercises[0]);
        Assert.True(after[1].Exercises[1].Superset);

        // Its sets changed by hand since: they stay.
        IReadOnlyList<PlanWorkout> fewer = [a, b with { Exercises = [b.Exercises[0] with { Sets = 2 }, b.Exercises[1]] }];
        var (kept, undone) = LiftTries.TakeOut(fewer, planned.Changes, answers, Library);
        Assert.Equal([a.Id], undone.Workouts.Select(item => item.WorkoutId));
        Assert.Equal((3, 2), (kept[0].Exercises[0].Sets, kept[1].Exercises[0].Sets));

        // A workout that's gone is skipped.
        var (only, gone) = LiftTries.TakeOut([planned.Workouts[0]], planned.Changes, answers, Library);
        Assert.Single(gone.Workouts);
        Assert.Equal(3, Assert.Single(only).Exercises[0].Sets);
    }

    [Fact]
    public void Going_back_from_another_range_keeps_a_rest_set_by_hand_since()
    {
        var plan = BenchTwice();
        var planned = Option(plan, TryKinds.Reps)!;
        var a = planned.Workouts[0];
        IReadOnlyList<PlanWorkout> edited = [a with { Exercises = [a.Exercises[0] with { RestSeconds = 200 }, a.Exercises[1]] }, planned.Workouts[1]];

        var (after, _) = LiftTries.TakeOut(edited, planned.Changes, PlanRules.AnswersOf(plan.Plan), Library);
        Assert.All(after, item => Assert.Equal((8, 10), (item.Exercises[0].RepMin, item.Exercises[0].RepMax)));
        Assert.Equal((200, 120), (after[0].Exercises[0].RestSeconds, after[1].Exercises[0].RestSeconds));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void Two_tries_in_a_workout_leave_it_as_it_was_whichever_goes_back_last(bool benchFirst)
    {
        var plan = BenchTwice();
        var bench = Option(plan, TryKinds.Sets)!;
        var row = Option(Plan(bench.Workouts, others: bench.Changes.Workouts), TryKinds.Sets, Row)!;
        var answers = PlanRules.AnswersOf(plan.Plan);

        TryChanges[] order = benchFirst ? [bench.Changes, row.Changes] : [row.Changes, bench.Changes];
        var workouts = row.Workouts;
        Assert.Equal((4, 4), (workouts[0].Exercises[0].Sets, workouts[0].Exercises[1].Sets));
        foreach (var changes in order)
        {
            Assert.NotEqual(Shape(plan.Workouts), Shape(workouts));
            workouts = LiftTries.TakeOut(workouts, changes, answers, Library).Workouts;
        }

        Assert.Equal(Shape(plan.Workouts), Shape(workouts));
    }

    [Fact]
    public void A_swap_leaves_alone_what_another_lifts_swap_holds_out_and_brought_in()
    {
        var plan = Plan([Workout("A", Lift(Bench), Lift(Press), Lift(Row))]);
        var bench = Option(plan, TryKinds.Swap)!;
        var press = Library.Find(Press)!;

        // Taken by its swap alone, the bench would be the first choice.
        Assert.Equal(Bench, LiftTries.SwapFor(press, Plan(bench.Workouts), Library)!.Id);
        var next = Plan(bench.Workouts, others: bench.Changes.Workouts);
        Assert.NotEqual(Bench, LiftTries.SwapFor(press, next, Library)!.Id);

        // What it brought in leaves when it ends, so there's nothing to change in it.
        Assert.Empty(Options(next, TryReadings.Flat, bench.Option.SwapTo!));

        var both = Option(next, TryKinds.Swap, Press)!;
        var answers = PlanRules.AnswersOf(plan.Plan);
        var once = LiftTries.TakeOut(both.Workouts, bench.Changes, answers, Library).Workouts;
        Assert.Equal(Shape(plan.Workouts), Shape(LiftTries.TakeOut(once, both.Changes, answers, Library).Workouts));
    }

    [Fact]
    public void A_blocks_swaps_leave_alone_a_lift_something_is_tried_for()
    {
        var plan = Plan([]).Plan;
        var answers = PlanRules.AnswersOf(plan);
        var workouts = PlanGenerator.Generate(answers, Library);
        IReadOnlyList<SwapItem> Offered(IReadOnlyList<PlanWorkout> from, IReadOnlyCollection<string> held) =>
            [.. Enumerable.Range(2, 6).SelectMany(block => AccessorySwaps.Offer(from, answers, Library, block, held))];

        var tried = 0;
        foreach (var lift in Offered(workouts, []).Select(item => item.From).Distinct())
        {
            if (Option(Plan(workouts), TryKinds.Swap, lift) is not { } swap)
            {
                continue;
            }

            tried++;
            var held = LiftTries.Holds(new LiftTry { ExerciseId = lift, Kind = TryKinds.Swap, SwapTo = swap.Option.SwapTo }, default).ToList();
            Assert.Equal([lift, swap.Option.SwapTo!], held);
            Assert.Contains(Offered(swap.Workouts, []), item => held.Contains(item.From) || held.Contains(item.To));
            Assert.DoesNotContain(Offered(swap.Workouts, held), item => held.Contains(item.From) || held.Contains(item.To));
        }

        Assert.NotEqual(0, tried);
        Assert.Empty(LiftTries.Holds(new LiftTry { ExerciseId = Curl, Kind = TryKinds.Leave }, default));
    }

    [Fact]
    public void Going_back_finds_a_lift_a_block_swapped_in_after_a_hand_edit()
    {
        // The curls came in for hammer curls at the last block; a hand edit doesn't keep that.
        var plan = BenchTwice();
        plan = plan with
        {
            Workouts = [plan.Workouts[0], plan.Workouts[1] with { Exercises = [plan.Workouts[1].Exercises[0], plan.Workouts[1].Exercises[1] with { Origin = "hammer-curls" }] }],
        };
        var answers = PlanRules.AnswersOf(plan.Plan);
        var sets = Option(plan, TryKinds.Sets, Curl)!;
        var b = sets.Workouts[1];
        IReadOnlyList<PlanExercise> byHand = [b.Exercises[0], b.Exercises[1] with { Origin = null, RestSeconds = 60 }];
        IReadOnlyList<PlanWorkout> edited = [sets.Workouts[0], b with { Exercises = byHand, Minutes = PlanGenerator.Minutes(byHand, answers.Minutes) }];

        Assert.True(LiftTries.Present(TryKinds.Sets, Curl, sets.Changes, plan.Plan, edited));
        var (back, taken) = LiftTries.TakeOut(edited, sets.Changes, answers, Library);
        Assert.Equal((Curl, 3, 60), (back[1].Exercises[1].ExerciseId, back[1].Exercises[1].Sets, back[1].Exercises[1].RestSeconds));
        Assert.Equal(Shape(edited), Shape(LiftTries.PutIn(back, taken, [], answers, Library).Workouts));
    }

    [Fact]
    public void Days_that_go_to_different_ranges_have_no_one_weight_to_start_at()
    {
        var plan = Plan([Workout("A", Lift(Bench, low: 8, high: 10)), Workout("B", Lift(Bench, low: 5, high: 7))]);
        var planned = Option(plan, TryKinds.Reps)!;
        Assert.Equal([5, 8], planned.Option.Changes.Select(item => item.To.RepMin));
        Assert.Null(planned.Option.Kg);
        Assert.Null(planned.StartKg);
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
    public void Going_back_after_the_priorities_changed_leaves_the_time_of_the_plan_as_it_is_now()
    {
        string[] priorities = ["group:chest"];
        var start = BenchTwice().Workouts;
        var grown = PlanGenerator.Grown(start, PlanRules.AnswersOf(Plan(start, priorities: priorities).Plan), Library, before: null);
        Assert.NotEqual(start.Select(item => item.Minutes), grown.Select(item => item.Minutes));
        var planned = Option(Plan(grown, priorities: priorities), TryKinds.Reps)!;

        // Balanced since.
        var balanced = PlanRules.AnswersOf(Plan(start).Plan);
        var (back, _) = LiftTries.TakeOut(PlanGenerator.Grown(planned.Workouts, balanced, Library, before: null), planned.Changes, balanced, Library);
        Assert.Equal(Shape(start), Shape(back));
    }

    [Theory]
    [InlineData(TryKinds.Lighter, true, TryShown.Quiet)]
    // Its lighter week was undone, or never came.
    [InlineData(TryKinds.Lighter, false, null)]
    [InlineData(TryKinds.Easier, true, TryShown.Quiet)]
    [InlineData(TryKinds.Easier, false, null)]
    [InlineData(TryKinds.Sets, true, TryShown.Over)]
    [InlineData(TryKinds.Sets, false, null)]
    public void Past_its_end_a_try_says_something_only_while_the_plan_still_has_it(string kind, bool present, string? shown)
    {
        var until = new DateOnly(2026, 12, 16);
        var row = new LiftTry { ExerciseId = Bench, Kind = kind, From = until.AddDays(-7), Until = until, QuietUntil = until.AddDays(49) };
        Assert.Equal(shown, LiftTries.Shown(row, until, present));
    }

    [Fact]
    public void With_priorities_on_the_option_shows_what_the_plan_will_hold_and_going_back_undoes_it()
    {
        string[] priorities = ["group:chest"];
        var start = BenchTwice().Workouts;
        var answers = PlanRules.AnswersOf(Plan(start, priorities: priorities).Plan);
        var grown = PlanGenerator.Grown(start, answers, Library, before: null);
        var plan = Plan(grown, priorities: priorities);

        var options = Options(plan, TryReadings.Flat);
        Assert.NotEmpty(options);
        Assert.NotEqual(Shape(start), Shape(grown));
        foreach (var planned in options)
        {
            // Worked out again over the change, as after a hand edit.
            Assert.Equal(Shape(PlanGenerator.Grown(planned.Workouts, answers, Library, before: planned.Workouts)), Shape(planned.Workouts));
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

    /// <summary>A try can leave a priority muscle with nothing: what comes in for it then leaves with the try.</summary>
    [Theory]
    [InlineData("strength", 75, "group:core", "barbell-deadlift", TryKinds.Swap, "hyperextensions-back-extensions")]
    [InlineData("muscle", 30, "muscle:hamstrings", "stiff-legged-dumbbell-deadlift", TryKinds.Swap, "lying-leg-curls")]
    public void What_came_in_because_of_a_try_leaves_with_it(string goal, int minutes, string priority, string lift, string kind, string brought)
    {
        var (plan, answers) = Generated(goal, minutes, priority);
        bool Has(IReadOnlyList<PlanWorkout> workouts) => workouts.Any(workout => workout.Exercises.Any(item => item.Added && item.ExerciseId == brought));

        var tried = Option(plan, kind, lift)!;
        Assert.False(Has(plan.Workouts));
        Assert.True(Has(tried.Workouts));
        Assert.Equal(Shape(plan.Workouts), Shape(LiftTries.TakeOut(tried.Workouts, tried.Changes, answers, Library).Workouts));

        // Also after a save of the workouts in between, as the editor sends them, and once going back was undone.
        var saved = PlanGenerator.Grown(Sent(tried.Workouts), answers, Library, before: tried.Workouts);
        var (back, taken) = LiftTries.TakeOut(saved, tried.Changes, answers, Library);
        Assert.Equal(Shape(plan.Workouts), Shape(back));
        var again = LiftTries.PutIn(back, taken, [], answers, Library).Workouts;
        Assert.Equal(Shape(tried.Workouts), Shape(again));
        Assert.Equal(Shape(plan.Workouts), Shape(LiftTries.TakeOut(again, tried.Changes, answers, Library).Workouts));

        // What the person changed is their own, and stays.
        var own = tried.Workouts.Select(workout => workout with
        {
            Exercises = [.. workout.Exercises.Select(item => item.ExerciseId == brought ? item with { RepMin = 5, RepMax = 7 } : item)],
        });
        var kept = PlanGenerator.Grown(Sent([.. own]), answers, Library, before: tried.Workouts);
        Assert.Contains(LiftTries.TakeOut(kept, tried.Changes, answers, Library).Workouts.SelectMany(workout => workout.Exercises), item => item.ExerciseId == brought && !item.Added);
    }

    /// <summary>
    /// Only one of the stand-in and the lift trains the priority, so the stand-in has another place in the workout. Going
    /// back puts the lift where it was, and the workout is again as the app made it (#610).
    /// </summary>
    [Theory]
    [InlineData("muscle", 60, "muscle:lower-back", "romanian-deadlift")]
    [InlineData("muscle", 75, "muscle:lower-back", "romanian-deadlift")]
    [InlineData("muscle", 60, "group:core", "romanian-deadlift")]
    [InlineData("muscle", 60, "group:legs", "romanian-deadlift")]
    public void Going_back_puts_the_lift_where_it_was(string goal, int minutes, string priority, string lift)
    {
        var (plan, answers) = Generated(goal, minutes, priority);
        var tried = Option(plan, TryKinds.Swap, lift)!;
        var change = tried.Changes.Workouts[0];
        int Place(IReadOnlyList<PlanWorkout> workouts, string id) =>
            workouts.Single(workout => workout.Id == change.WorkoutId).Exercises.Select(item => item.ExerciseId).ToList().IndexOf(id);

        Assert.NotEqual(Place(plan.Workouts, lift), Place(tried.Workouts, change.After.ExerciseId));
        Assert.Equal(Shape(plan.Workouts), Shape(LiftTries.TakeOut(tried.Workouts, tried.Changes, answers, Library).Workouts));
    }

    /// <summary>A plan as its answers make it, on Monday and Thursday.</summary>
    private static (TryPlan Plan, PlanAnswers Answers) Generated(string goal, int minutes, string priority)
    {
        var plan = Plan([], priorities: [priority]);
        (plan.Plan.Goal, plan.Plan.Minutes) = (goal, minutes);
        var answers = PlanRules.AnswersOf(plan.Plan);
        return (plan with { Workouts = PlanGenerator.Generate(answers, Library) }, answers);
    }

    /// <summary>Calves have no exercise in this plan, and a set more elsewhere doesn't bring one in, also with two tries at once.</summary>
    [Fact]
    public void Two_tries_undone_in_either_order_give_the_plan_back()
    {
        var (plan, answers) = Generated(PlanGoals.Strength, 60, "group:legs");
        Assert.Equal(["calves"], Growth.Unmet(plan.Workouts, plan.Plan.Priorities, Library));
        var squat = Option(plan, TryKinds.Sets, "barbell-squat")!;
        var bench = Option(plan with { Workouts = squat.Workouts, Others = squat.Changes.Workouts }, TryKinds.Sets, Bench)!;

        IReadOnlyList<PlanWorkout> Undone(params TryPlanned[] tries) =>
            tries.Aggregate(bench.Workouts, (workouts, planned) => LiftTries.TakeOut(workouts, planned.Changes, answers, Library).Workouts);
        Assert.Equal(["calves"], Growth.Unmet(bench.Workouts, plan.Plan.Priorities, Library));
        Assert.Equal(Shape(squat.Workouts), Shape(Undone(bench)));
        Assert.Equal(Shape(plan.Workouts), Shape(Undone(bench, squat)));
        Assert.Equal(Shape(plan.Workouts), Shape(Undone(squat, bench)));
    }

    /// <summary>The muscle still has nothing once the person takes out what came in, so it comes back, and still leaves with the try.</summary>
    [Fact]
    public void What_came_in_because_of_a_try_and_comes_back_after_an_edit_still_leaves_with_it()
    {
        var (plan, answers) = Generated(PlanGoals.Muscle, 30, "muscle:hamstrings");
        var tried = Option(plan, TryKinds.Swap, "stiff-legged-dumbbell-deadlift")!;
        var brought = Assert.Single(tried.Workouts.SelectMany(workout => workout.Exercises), item => item.GoesWith is not null).ExerciseId;

        var without = tried.Workouts.Select(workout => workout with { Exercises = [.. workout.Exercises.Where(item => item.ExerciseId != brought)] });
        var saved = PlanGenerator.Grown(Sent([.. without]), answers, Library, before: tried.Workouts);
        Assert.Empty(Growth.Unmet(saved, plan.Plan.Priorities, Library).Except(Growth.Unmet(plan.Workouts, plan.Plan.Priorities, Library)));
        Assert.Equal(Exercises(plan.Workouts), Exercises(LiftTries.TakeOut(saved, tried.Changes, answers, Library).Workouts));
    }

    /// <summary>What came in with a try that was kept is the plan's own by the time the same lift is tried again.</summary>
    [Fact]
    public void What_came_in_because_of_a_kept_try_stays_when_the_lift_is_tried_again()
    {
        const string deadlift = "stiff-legged-dumbbell-deadlift";
        var (plan, answers) = Generated(PlanGoals.Muscle, 30, "muscle:hamstrings");
        var kept = Option(plan, TryKinds.Swap, deadlift)!;
        var back = Sent(kept.Workouts).Zip(plan.Workouts, (now, was) => now with
        {
            Exercises = [.. now.Exercises.Select(item => item.ExerciseId == kept.Option.SwapTo ? Sent([was])[0].Exercises.Single(each => each.ExerciseId == deadlift) : item)],
        });
        var workouts = PlanGenerator.Grown([.. back], answers, Library, before: kept.Workouts);
        Assert.Contains(workouts.SelectMany(workout => workout.Exercises), item => item.GoesWith == deadlift);

        var again = Option(plan with { Workouts = workouts }, TryKinds.Swap, deadlift)!;
        Assert.Equal(Exercises(workouts), Exercises(LiftTries.TakeOut(again.Workouts, again.Changes, answers, Library).Workouts));
    }

    private static IEnumerable<IEnumerable<string>> Exercises(IReadOnlyList<PlanWorkout> workouts) =>
        workouts.Select(workout => workout.Exercises.Select(item => item.ExerciseId).Order());

    /// <summary>The workouts as the editor sends them: as made, with only what a priority brought in marked.</summary>
    private static IReadOnlyList<PlanWorkout> Sent(IReadOnlyList<PlanWorkout> workouts) =>
    [
        .. workouts.Select(workout => workout with
        {
            Exercises =
            [
                .. workout.Exercises.Select(item => new PlanExercise(
                    item.ExerciseId, item.Sets, item.RepMin, item.RepMax, item.Seconds, item.RestSeconds + item.RestCut, item.Metres, item.Superset, item.Format, item.Minutes,
                    Added: item.Added, Origin: item.Origin, SwappedFrom: item.SwappedFrom)),
            ],
        }),
    ];

    [Fact]
    public void An_option_says_what_else_in_the_plan_makes_room_for_it()
    {
        Assert.All(Options(BenchTwice(), TryReadings.Flat), planned => Assert.Empty(planned.Option.Others!));

        // Biceps come first, in too little time for all of it: the curls grow into the time the bench leaves.
        var plan = Plan(BenchTwice().Workouts, priorities: ["muscle:biceps"]);
        plan.Plan.Minutes = 20;
        plan = plan with { Workouts = PlanGenerator.Grown(plan.Workouts, PlanRules.AnswersOf(plan.Plan), Library, before: null) };
        var options = Options(plan, TryReadings.Flat).ToDictionary(item => item.Option.Kind);

        var other = Assert.Single(options[TryKinds.Sets].Option.Others!);
        Assert.Equal(("B", plan.Workouts[1].Id, Curl, Curl), (other.Name, other.WorkoutId, other.From!.ExerciseId, other.To!.ExerciseId));
        Assert.Equal((3, 1), (other.From.Sets, other.From.Grow));
        Assert.Equal((4, 0), (other.To.Sets, other.To.Grow));
        Assert.Empty(options[TryKinds.Swap].Option.Others!);
    }
}
