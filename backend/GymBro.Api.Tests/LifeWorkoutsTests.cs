using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>Away with what's there and Sore or hurt remake the workouts for a while (docs/training.md → Life events).</summary>
public sealed class LifeWorkoutsTests
{
    private static readonly ExerciseLibrary Library = ExerciseCatalog.Current;
    private static readonly LifeSettings Settings = TrainingNumbers.Current.Life;

    // Tuesday 15 December 2026.
    private static readonly DateOnly Today = new(2026, 12, 15);
    private static readonly PlanAnswers Answers = new("muscle", [0, 1, 3, 4], 60, "some", ["gym"], [], false, Splits.UpperLower);
    private static readonly IReadOnlyList<PlanWorkout> Workouts = PlanGenerator.Generate(Answers, Library);

    private static PlanWorkout Named(string name) => Workouts.Single(workout => workout.Name == name);

    private static LifeWorkout? Remake(PlanWorkout workout, string[]? presets = null, string[]? joints = null, string kind = PlanKinds.Gym) =>
        LifeWorkouts.Remake(workout, kind, Answers, presets is null ? null : EquipmentPresets.KitOf(presets), joints ?? [], Library, Settings);

    private static string Line(LifeWorkout workout) => string.Join(" · ", workout.Swaps.Select(swap => $"{swap.From} -> {swap.To ?? "out"}"));

    private static LifeEntry Entry(string kind, DateOnly from, DateOnly to, string? mode = null, string[]? equipment = null, int? minutes = null, string[]? joints = null, string? answer = null) =>
        new(Guid.NewGuid(), kind, from, to, mode, equipment ?? [], minutes, joints ?? [], new Dictionary<Guid, int>(), answer, null);

    [Fact]
    public void Away_with_dumbbells_swaps_what_the_kit_cant_do_for_the_same_movement()
    {
        var upper = Remake(Named("Upper A"), ["dumbbells"])!;
        Assert.Equal(
            "barbell-bench-press-medium-grip -> dumbbell-bench-press · bent-over-barbell-row -> one-arm-dumbbell-row · standing-military-press -> seated-dumbbell-press · wide-grip-lat-pulldown -> straight-arm-dumbbell-pullover",
            Line(upper));
        var kit = EquipmentPresets.KitOf(["dumbbells"]);
        Assert.All(upper.Exercises, item => Assert.True(LifeWorkouts.Fits(Library.Find(item.ExerciseId)!, kit, Settings)));

        // Each keeps the sets of the one it replaces, with its own rest: a dumbbell press rests less than the barbell's.
        var was = Named("Upper A").Exercises;
        Assert.Equal(was.Select(item => item.Sets), upper.Exercises.Select(item => item.Sets));
        Assert.Equal(PlanGenerator.RestHeavy, was[0].RestSeconds);
        Assert.Equal(PlanGenerator.RestCompound, upper.Exercises[0].RestSeconds);

        // In a full gym nothing changes.
        Assert.All(Workouts, workout => Assert.Null(Remake(workout, ["gym"])));
    }

    [Fact]
    public void Body_weight_takes_the_same_muscle_of_the_same_kind_and_nothing_that_needs_a_bar()
    {
        var kit = EquipmentPresets.KitOf(["bodyweight"]);
        foreach (var workout in Workouts)
        {
            var made = Remake(workout, ["bodyweight"])!;
            Assert.All(made.Exercises, item =>
            {
                var exercise = Library.Find(item.ExerciseId)!;
                Assert.True(LifeWorkouts.Fits(exercise, kit, Settings), exercise.Name);
                Assert.DoesNotContain(Settings.BarWords, word => exercise.Name.Contains(word, StringComparison.OrdinalIgnoreCase));
                Assert.Equal("strength", exercise.Category);
            });
        }

        // An overhead press has nothing for the same movement or muscle with no kit: it's left out.
        Assert.Contains(new LifeSwap("standing-military-press", null), Remake(Named("Upper A"), ["bodyweight"])!.Swaps);
    }

    [Fact]
    public void Sore_knees_swap_a_squat_for_a_glute_lift_and_leave_out_the_rest()
    {
        var lower = Remake(Named("Lower A"), joints: ["knees"])!;
        Assert.Equal("barbell-squat -> barbell-hip-thrust · split-squat-with-dumbbells -> out · leg-extensions -> out", Line(lower));
        Assert.DoesNotContain(lower.Exercises, item => LifeWorkouts.Loads(item.ExerciseId).Contains(Joints.Knees));
        Assert.True(lower.Minutes < Named("Lower A").Minutes);

        // A workout with a glute and a hinge lift already takes no stand-in: not three bridges in a row.
        var other = Remake(Named("Lower B"), joints: ["knees"])!;
        Assert.All(other.Swaps, swap => Assert.Null(swap.To));

        // Nothing upper loads the knees.
        Assert.Null(Remake(Named("Upper A"), joints: ["knees"]));
        Assert.Null(Remake(Named("Upper B"), joints: ["knees"]));
    }

    [Fact]
    public void Runs_go_on_the_bike_for_knees_hips_and_ankles()
    {
        var run = new PlanExercise("run", 1, null, null, null, 0, Metres: 5000);
        var cardio = new PlanWorkout(Guid.NewGuid(), "Easy run", 40, [run]);
        var biked = Remake(cardio, joints: ["knees"], kind: PlanKinds.Cardio)!;
        Assert.Equal(Settings.Bike, biked.Exercises.Single().ExerciseId);
        Assert.Equal(1500, biked.Exercises.Single().Seconds);
        Assert.Null(biked.Exercises.Single().Metres);
        Assert.Null(Remake(cardio, joints: ["shoulders"], kind: PlanKinds.Cardio));
        // Away, runs need nothing.
        Assert.Null(Remake(cardio, ["bodyweight"], kind: PlanKinds.Cardio));

        // Logged as a session, a run goes by its name.
        var session = new PlanWorkout(Guid.NewGuid(), "Long run", 60, [], SessionMinutes: 60);
        Assert.True(Remake(session, joints: ["ankles"], kind: PlanKinds.Cardio)!.Bike);
        Assert.Null(Remake(session with { Name = "Swim" }, joints: ["ankles"], kind: PlanKinds.Cardio));
        Assert.False(LifeWorkouts.IsRunName("Brunch walk", Settings));

        // A Mobility plan stays as it is.
        Assert.Null(Remake(cardio, joints: ["knees"], kind: PlanKinds.Mobility));
    }

    [Fact]
    public void A_circuit_whose_first_is_left_out_hands_its_clock_to_the_next()
    {
        var circuit = new PlanWorkout(Guid.NewGuid(), "Finisher", 20,
        [
            new PlanExercise("standing-military-press", 3, 6, 10, null, 150, Format: BlockFormats.Emom, Minutes: 10),
            new PlanExercise("pushups", 3, 8, 15, null, 150, Superset: true),
            new PlanExercise("plank", 3, null, null, 45, 60),
        ]);
        var made = Remake(circuit, ["bodyweight"])!;
        Assert.Equal(["pushups", "plank"], made.Exercises.Select(item => item.ExerciseId));
        Assert.False(made.Exercises[0].Superset);
        Assert.Equal(BlockFormats.Emom, made.Exercises[0].Format);
        Assert.Equal(10, made.Exercises[0].Minutes);
    }

    [Fact]
    public void Spans_split_where_events_begin_and_end_and_keep_the_minutes_away()
    {
        var away = Entry(LifeKinds.Away, new(2026, 12, 20), new(2026, 12, 27), LifeModes.Kit, ["dumbbells"], 40);
        var sore = Entry(LifeKinds.Sore, new(2026, 12, 10), new(2026, 12, 28), joints: ["knees"]);
        var spans = LifeWorkouts.Spans(PlanKinds.Gym, Answers, Workouts, [away, sore], Today, Library, Settings);
        Assert.Equal(
            ["2026-12-15..2026-12-19 knees ", "2026-12-20..2026-12-27 knees dumbbells 40", "2026-12-28..2026-12-28 knees "],
            spans.Select(span => $"{span.From:yyyy-MM-dd}..{span.To:yyyy-MM-dd} {string.Join(",", span.Joints)} {string.Join(",", span.Equipment)} {span.Minutes}".TrimEnd() + (span.Minutes is null ? " " : "")));
        Assert.Equal(2, spans[0].Workouts.Count);
        Assert.Equal(4, spans[1].Workouts.Count);

        // A Cardio plan stays as planned away, so only the knees count; a Mobility plan has nothing to change.
        var runs = new[] { new PlanWorkout(Guid.NewGuid(), "Easy run", 40, [], SessionMinutes: 40) };
        var cardio = LifeWorkouts.Spans(PlanKinds.Cardio, Answers, runs, [away, sore], Today, Library, Settings);
        Assert.All(cardio, span => Assert.Null(span.Minutes));
        Assert.Equal(new DateOnly(2026, 12, 28), cardio.Single().To);
        Assert.Empty(LifeWorkouts.Spans(PlanKinds.Mobility, Answers, Workouts, [away, sore], Today, Library, Settings));

        // Over, or not about the workouts: nothing.
        Assert.Empty(LifeWorkouts.Spans(PlanKinds.Gym, Answers, Workouts, [sore with { To = new(2026, 12, 14) }, Entry(LifeKinds.Away, Today, Today, LifeModes.None)], Today, Library, Settings));
    }

    [Fact]
    public void Go_easy_for_good_keeps_the_swaps_until_the_plan_goes_easy_itself()
    {
        var kept = Entry(LifeKinds.Sore, new(2026, 12, 1), new(2026, 12, 10), joints: ["knees"], answer: LifeAnswers.Keep);
        var span = LifeWorkouts.Spans(PlanKinds.Gym, Answers, Workouts, [kept], Today, Library, Settings).Single();
        Assert.Equal(Today, span.From);
        Assert.Equal(Today.AddDays(Settings.AheadDays), span.To);
        Assert.Empty(LifeWorkouts.Eases(PlanKinds.Gym, Answers, Workouts, [kept], Today, Library, Settings));

        // Updated, the plan goes easy on knees itself: nothing is left to swap.
        var easy = Answers with { GoEasy = [Joints.Knees] };
        Assert.Empty(LifeWorkouts.Spans(PlanKinds.Gym, easy, PlanGenerator.Generate(easy, Library), [kept], Today, Library, Settings));
    }

    [Fact]
    public void After_it_what_it_swapped_comes_back_lighter_for_a_week()
    {
        var sore = Entry(LifeKinds.Sore, new(2026, 12, 1), new(2026, 12, 14), joints: ["knees"], answer: LifeAnswers.Yes);
        var ease = LifeWorkouts.Eases(PlanKinds.Gym, Answers, Workouts, [sore], Today, Library, Settings).Single();
        Assert.Equal(Today, ease.From);
        Assert.Equal(new DateOnly(2026, 12, 21), ease.To);
        Assert.Contains("barbell-squat", ease.Exercises);
        Assert.DoesNotContain("romanian-deadlift", ease.Exercises);

        // Unanswered, it's over all the same; a week on, the ease is done.
        Assert.Single(LifeWorkouts.Eases(PlanKinds.Gym, Answers, Workouts, [sore with { Answer = null }], Today, Library, Settings));
        Assert.Empty(LifeWorkouts.Eases(PlanKinds.Gym, Answers, Workouts, [sore], new(2026, 12, 22), Library, Settings));
    }

    [Fact]
    public void Its_question_ends_it_takes_a_week_more_or_keeps_it_for_good()
    {
        var sore = Entry(LifeKinds.Sore, new(2026, 12, 2), Today, joints: ["knees"]);

        // On its last day: yes ends it yesterday, so today is back to normal.
        var yes = LifeEvents.Answered(sore, " yes ", Today, Settings).Answered!;
        Assert.Equal((Today.AddDays(-1), LifeAnswers.Yes), (yes.To, yes.Answer));
        Assert.Equal(new DateOnly(2026, 12, 22), LifeEvents.Answered(sore, "more", Today, Settings).Answered!.To);
        Assert.Null(LifeEvents.Answered(sore, "more", Today, Settings).Answered!.Answer);

        // Asked late: it stays ended; a week more runs from yesterday.
        var late = sore with { To = new(2026, 12, 12) };
        Assert.Equal(new DateOnly(2026, 12, 12), LifeEvents.Answered(late, "keep", Today, Settings).Answered!.To);
        Assert.Equal(new DateOnly(2026, 12, 21), LifeEvents.Answered(late, "more", Today, Settings).Answered!.To);

        Assert.Equal(LifeEvents.BadAnswer, LifeEvents.Answered(sore, "maybe", Today, Settings).Error);
        Assert.Equal(LifeEvents.NotSore, LifeEvents.Answered(sore with { Kind = LifeKinds.Away }, "yes", Today, Settings).Error);
        Assert.Equal(LifeEvents.NotBegun, LifeEvents.Answered(sore with { From = Today.AddDays(1), To = Today.AddDays(8) }, "yes", Today, Settings).Error);
    }
}
