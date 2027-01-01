using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>Plans that grow (docs/training.md → Plans that grow): priorities, their steps and the time kept.</summary>
public sealed class GrowthRulesTests
{
    private static readonly ExerciseLibrary Library = ExerciseCatalog.Current;
    private static readonly PrioritySettings Settings = TrainingNumbers.Current.Priorities;

    private static PlanAnswers Answers(string[]? priorities = null, int[]? days = null, int minutes = 60, string experience = "some", string[]? equipment = null, string goal = "muscle", string[]? goEasy = null, string? split = null)
    {
        var (answers, error) = PlanRules.Check(new PlanRequest
        {
            Goal = goal,
            Weekdays = [.. days ?? [0, 1, 3, 4]],
            Minutes = minutes,
            Experience = experience,
            Equipment = [.. equipment ?? ["gym"]],
            GoEasy = [.. goEasy ?? []],
            Split = split,
            Priorities = priorities is null ? null : [.. priorities],
        });
        Assert.Null(error);
        return answers!;
    }

    /// <summary>A priority muscle's sets a week, as <see cref="Growth"/> and This week count them.</summary>
    private static decimal Volume(IReadOnlyList<PlanWorkout> workouts, int days, string muscle, int week = 1, IReadOnlyList<int>? steps = null)
    {
        var perWeek = (decimal)days / workouts.Count;
        return Priorities.LibraryMuscles(muscle).Select(name => workouts.Sum(workout => workout.Exercises.Sum(exercise =>
        {
            var sets = Growth.SetsFor(exercise, week, steps ?? Settings.StepWeeks, false);
            var found = Library.Find(exercise.ExerciseId)!;
            return found.PrimaryMuscles.Contains(name) ? sets : found.SecondaryMuscles.Contains(name) ? sets / 2m : 0m;
        })) * perWeek).Max();
    }

    /// <summary>A workout's time at its peak week, its warm-up included, in seconds.</summary>
    private static int Peak(PlanWorkout workout, int minutes) => PlanGenerator.WarmUpFor(minutes)
        + PlanGenerator.Seconds([.. workout.Exercises.Select(item => item with { Lean = item.Lean + Growth.SetsFor(item, 6, Settings.StepWeeks, false) - item.Base })]);

    /// <summary>The most a workout may take at its peak for a priority: its time and a little over (60 minutes to 66).</summary>
    private static int Stretch(int minutes) => (int)Math.Round(minutes * 60 * (1 + Settings.OverTime));

    [Fact]
    public void Picks_are_tidied_and_the_limits_kept()
    {
        Assert.Equal([], Priorities.Check(null).Picks);
        // A pick inside a bigger one is left out, as the app shows it.
        Assert.Equal(["area:upper"], Priorities.Check(["muscle:chest", "area:upper", "group:arms"]).Picks);
        Assert.Equal(["group:arms", "muscle:quads"], Priorities.Check(["group:arms", "muscle:biceps", "muscle:quads", "muscle:quads"]).Picks);

        Assert.Equal(Priorities.BadPick, Priorities.Check(["muscle:neck"]).Error);
        Assert.Equal(Priorities.BadPick, Priorities.Check(["chest"]).Error);
        Assert.Equal(Priorities.BadPick, Priorities.Check(["area:chest"]).Error);
        Assert.Equal("Priorities are up to 1 area, 2 groups and 4 muscles.", Priorities.Check(["area:front", "area:upper"]).Error);
        Assert.Equal(Priorities.TooMany(Settings), Priorities.Check(["group:chest", "group:arms", "group:core"]).Error);
        Assert.Equal(Priorities.TooMany(Settings), Priorities.Check(["muscle:chest", "muscle:biceps", "muscle:quads", "muscle:calves", "muscle:abs"]).Error);
        Assert.Null(Priorities.Check(["area:upper", "group:legs", "muscle:abs", "muscle:calves"]).Error);
        // Picks that cover every muscle are Balanced.
        Assert.Equal(Priorities.Everything, Priorities.Check(["area:upper", "group:legs", "group:core"]).Error);
    }

    /// <summary>The workouts as JSON without their ids, which are new each time.</summary>
    private static string Shape(IReadOnlyList<PlanWorkout> workouts) => PlanWorkouts.Serialize([.. workouts.Select(item => item with { Id = Guid.Empty })]);

    [Fact]
    public void Balanced_is_the_plan_as_built()
    {
        var plain = PlanGenerator.Generate(Answers(), Library);
        var balanced = PlanGenerator.Generate(Answers([]), Library);
        Assert.Equal(Shape(plain), Shape(balanced));
        Assert.All(balanced.SelectMany(item => item.Exercises), item => Assert.Equal((0, 0, false), (item.Lean, item.Grow, item.Added)));
        // Nothing new is stored for a Balanced plan.
        Assert.DoesNotContain("lean", PlanWorkouts.Serialize(balanced));
        Assert.DoesNotContain("\"base\"", PlanWorkouts.Serialize(balanced));
    }

    [Fact]
    public void A_group_and_a_muscle_grow_step_by_step_within_the_time()
    {
        var plain = PlanGenerator.Generate(Answers(), Library);
        var grown = PlanGenerator.Generate(Answers(["group:chest", "muscle:biceps"]), Library);

        // Both grow; the two share the upper days' time, chest step by step and biceps from the start.
        foreach (var muscle in new[] { "chest", "biceps" })
        {
            Assert.True(Volume(grown, 4, muscle, 5) > Volume(plain, 4, muscle), muscle);
        }

        var (start, week3, week5) = (Volume(grown, 4, "chest"), Volume(grown, 4, "chest", 3), Volume(grown, 4, "chest", 5));
        Assert.True(week3 > start && week5 > week3, $"chest steps up: {start} → {week3} → {week5}");
        // About 2 sets a week at each step.
        Assert.InRange(week5 - start, 2, 6);
        Assert.True(Volume(grown, 4, "biceps") > Volume(plain, 4, "biceps"));

        // Every workout fits its time at its peak week, or a little over; others gave up sets for it.
        Assert.All(grown, workout => Assert.True(Peak(workout, 60) <= Stretch(60), $"{workout.Name}: {Peak(workout, 60)} s"));
        Assert.Contains(grown.SelectMany(item => item.Exercises), item => item.Lean < 0);
        // But no other muscle drops under what keeps it.
        foreach (var muscle in Settings.Muscles.Select(item => item.Id).Except(Growth.MusclesOf(["group:chest", "muscle:biceps"]).Steps))
        {
            Assert.True(Volume(grown, 4, muscle) >= Math.Min(Settings.KeepSets, Volume(plain, 4, muscle)), muscle);
        }
        // A curl came in for the biceps, which no exercise trained as a main muscle.
        Assert.Contains(grown.SelectMany(item => item.Exercises), item => item.Added && Library.Find(item.ExerciseId)!.PrimaryMuscles.Contains("biceps"));
        // The first exercise of each workout stays first, and a growing exercise comes straight after it.
        Assert.Equal(plain.Select(item => item.Exercises[0].ExerciseId), grown.Select(item => item.Exercises[0].ExerciseId));
        var upperB = grown[2];
        Assert.Contains("biceps", Library.Find(upperB.Exercises.Skip(1).First(item => !Library.Find(item.ExerciseId)!.PrimaryMuscles.Contains("chest")).ExerciseId)!.PrimaryMuscles);
        // No sets below the fewest, and none past the peak.
        Assert.All(grown.SelectMany(item => item.Exercises), item =>
        {
            Assert.InRange(item.Base, Settings.MinSets, Settings.BaseMax);
            Assert.InRange(Growth.SetsFor(item, 5, Settings.StepWeeks, false), item.Base, Math.Max(item.Base, Settings.PeakMax));
        });
    }

    /// <summary>shared/plan-sets.cases.json, which the app's workoutSets (lib/plan.ts) is checked against too.</summary>
    private sealed record SetCases(IReadOnlyList<SetCase> Cases)
    {
        public static IReadOnlyList<SetCase> Read() => JsonSerializer.Deserialize<SetCases>(
            File.ReadAllText(Path.Combine(WorkoutNumbersTests.RepoRoot(), "shared", "plan-sets.cases.json")), JsonSerializerOptions.Web)!.Cases;
    }

    private sealed record SetCase(string About, SetCaseExercise[] Exercises, int Week, int[] Sets, int[]? StepWeeks = null, bool Lighter = false);

    private sealed record SetCaseExercise(int Sets, int Grow = 0, string? Format = null, int? Minutes = null, bool Superset = false);

    public static TheoryData<string> SetCaseNames() => [.. SetCases.Read().Select(row => row.About)];

    [Theory]
    [MemberData(nameof(SetCaseNames))]
    public void A_workouts_sets_follow_the_shared_cases(string about)
    {
        var row = SetCases.Read().Single(item => item.About == about);
        var exercises = row.Exercises
            .Select((item, index) => new PlanExercise($"lift-{index}", item.Sets, 6, 10, null, 60, Superset: item.Superset, Format: item.Format, Minutes: item.Minutes, Grow: item.Grow))
            .ToList();
        Assert.Equal(row.Sets, Growth.WorkoutSets(exercises, row.Week, row.StepWeeks ?? [], row.Lighter));
    }

    [Fact]
    public void Sets_by_week_follow_the_steps_and_the_lighter_week_halves_them()
    {
        var exercise = new PlanExercise("barbell-curl", 3, 10, 15, null, 105, Lean: 1, Grow: 1);
        Assert.Equal([4, 4, 5, 5, 6, 6], Enumerable.Range(1, 6).Select(week => Growth.SetsFor(exercise, week, [3, 5], false)));
        Assert.Equal(2, Growth.SetsFor(exercise, 6, [3, 5], true));
        // Too easy adds a step in week 4; Too much holds.
        Assert.Equal([3, 4, 5], Growth.StepWeeks(1));
        Assert.Equal([], Growth.StepWeeks(10));
        Assert.Equal([3, 5], Growth.StepWeeks(5));
        Assert.Equal([3, 5], Growth.StepWeeks(null));
        Assert.Equal([4, 4, 5, 6, 6, 6], Enumerable.Range(1, 6).Select(week => Growth.SetsFor(exercise, week, Growth.StepWeeks(1), false)));
        Assert.Equal([4, 4, 4, 4, 4, 4], Enumerable.Range(1, 6).Select(week => Growth.SetsFor(exercise, week, Growth.StepWeeks(10), false)));
        // An exercise with no steps is its base, and never under one set.
        Assert.Equal(1, Growth.SetsFor(exercise with { Sets = 1, Lean = -1, Grow = 0 }, 3, [3, 5], false));
    }

    [Fact]
    public void An_area_leans_the_plan_and_grows_nothing_step_by_step()
    {
        var plain = PlanGenerator.Generate(Answers(), Library);
        var leaning = PlanGenerator.Generate(Answers(["area:upper"]), Library);
        Assert.All(leaning.SelectMany(item => item.Exercises), item => Assert.Equal(0, item.Grow));
        var upper = Settings.Areas.First(item => item.Id == "upper").Muscles;
        foreach (var muscle in Settings.Muscles.Select(item => item.Id))
        {
            var before = Volume(plain, 4, muscle);
            var after = Volume(leaning, 4, muscle);
            if (upper.Contains(muscle))
            {
                Assert.True(after >= before, $"{muscle} keeps its sets: {before} → {after}");
            }
            else
            {
                // Toward the bottom of the range; for time, no lower than enough to keep it.
                Assert.True(after <= before && after >= Math.Min(Settings.KeepSets, before), $"{muscle} gives up sets, but keeps enough: {before} → {after}");
            }
        }

        // The time the lower days free goes to the upper body.
        Assert.True(Volume(leaning, 4, "biceps") > Volume(plain, 4, "biceps"));
        Assert.True(Settings.Muscles.Where(item => !upper.Contains(item.Id)).Sum(item => Volume(leaning, 4, item.Id)) < Settings.Muscles.Where(item => !upper.Contains(item.Id)).Sum(item => Volume(plain, 4, item.Id)));
        Assert.All(leaning, workout => Assert.True(Peak(workout, 60) <= Stretch(60), workout.Name));
        // Each workout's main lift stays first and gives up no sets.
        Assert.All(leaning.Zip(plain), pair =>
        {
            Assert.Equal(pair.Second.Exercises[0].ExerciseId, pair.First.Exercises[0].ExerciseId);
            Assert.True(pair.First.Exercises[0].Base >= pair.Second.Exercises[0].Base, pair.First.Name);
        });
        // An area brings in only big muscles' exercises: no shrugs or wrist curls.
        Assert.DoesNotContain(leaning.SelectMany(item => item.Exercises), item => item.Added && Library.Find(item.ExerciseId)!.PrimaryMuscles.Intersect(["traps", "forearms"]).Any());
    }

    [Theory]
    [InlineData("some", new[] { 0, 2, 4 }, 45, new[] { "group:legs", "muscle:traps" })]
    [InlineData("experienced", new[] { 0, 1, 2, 3, 4, 5 }, 75, new[] { "group:arms", "muscle:calves" })]
    [InlineData("new", new[] { 0, 3 }, 30, new[] { "area:front", "muscle:hamstrings" })]
    [InlineData("some", new[] { 0, 1, 2, 3, 4 }, 90, new[] { "area:rear", "group:chest", "muscle:abs", "muscle:forearms" })]
    public void Every_plan_keeps_its_time_with_priorities(string experience, int[] days, int minutes, string[] priorities)
    {
        var grown = PlanGenerator.Generate(Answers(priorities, days, minutes, experience), Library);
        var plain = PlanGenerator.Generate(Answers(null, days, minutes, experience), Library);
        foreach (var (workout, before) in grown.Zip(plain))
        {
            // At its peak, a workout takes no longer than the time and a little over, or than it did before if that was
            // already more.
            Assert.True(Peak(workout, minutes) <= Math.Max(Stretch(minutes), Peak(before, minutes)), $"{workout.Name}: {Peak(workout, minutes)} s");
        }
    }

    [Theory]
    [InlineData(new[] { 0, 1, 3, 4 }, 60, "some", new[] { "group:chest", "muscle:biceps" })]
    [InlineData(new[] { 0, 1, 2, 3, 4, 5 }, 60, "experienced", new[] { "group:arms" })]
    [InlineData(new[] { 0, 1, 3, 4 }, 60, "some", new[] { "group:back" })]
    [InlineData(new[] { 0, 1, 3, 4 }, 60, "some", new[] { "area:upper" })]
    public void An_exercise_comes_in_only_on_a_day_for_its_half_of_the_body(int[] days, int minutes, string experience, string[] priorities)
    {
        var grown = PlanGenerator.Generate(Answers(priorities, days, minutes, experience), Library);
        var plain = PlanGenerator.Generate(Answers(null, days, minutes, experience), Library);
        var upper = Settings.Areas.First(item => item.Id == "upper").Muscles;
        bool Upper(PlanExercise exercise) => Library.Find(exercise.ExerciseId)!.PrimaryMuscles
            .Select(muscle => Priorities.MuscleOf(muscle)).OfType<string>().Any(upper.Contains);
        foreach (var (workout, before) in grown.Zip(plain))
        {
            var upperDay = before.Exercises.Count(Upper) * 2 > before.Exercises.Count;
            // No chest work on a leg day, and no leg work on an upper day.
            Assert.All(workout.Exercises.Where(item => item.Added), item => Assert.Equal(upperDay, Upper(item)));
            // One brought in for a muscle is enough in a workout.
            Assert.Equal(workout.Exercises.Count, workout.Exercises.Select(item => item.ExerciseId).Distinct().Count());
        }

        // Something came in, on the right days.
        Assert.Contains(grown.SelectMany(item => item.Exercises), item => item.Added);
    }

    /// <summary>
    /// A full body plan the person turned into an upper and a lower day is trained that way: one exercise of the other
    /// half (#613), or core work at the end (#618), doesn't tell.
    /// </summary>
    [Theory]
    [InlineData("muscle:chest", 0)]
    [InlineData("muscle:biceps", 0)]
    [InlineData("muscle:hamstrings", 1)]
    [InlineData("muscle:calves", 1)]
    public void A_full_body_plan_made_an_upper_and_a_lower_day_by_hand_keeps_them(string priority, int day)
    {
        string[][] days =
        [
            ["barbell-bench-press-medium-grip", "bent-over-barbell-row", "standing-military-press", "barbell-curl", "plank", "hanging-leg-raise"],
            ["barbell-squat", "romanian-deadlift", "leg-press", "standing-calf-raises", "pullups"],
        ];
        var answers = Answers(null, [0, 3], 75);
        IReadOnlyList<PlanWorkout> own =
        [
            .. PlanGenerator.Generate(answers, Library).Zip(days, (workout, ids) => workout with
            {
                Exercises = [.. ids.Select(id => PlanGenerator.Prescribe(Library.Find(id)!, true, false, answers))],
                Edited = true,
            }),
        ];

        var grown = PlanGenerator.Grown(own, Answers([priority], [0, 3], 75), Library, before: null);

        Assert.Contains(grown[day].Exercises, item => item.Added);
        Assert.DoesNotContain(grown[1 - day].Exercises, item => item.Added);
    }

    /// <summary>A workout saved as it is keeps what a priority gave it, also once the priority went off and on again (#618).</summary>
    [Theory]
    [InlineData("muscle:quads", new[] { 0, 3 }, 45, "new")]
    [InlineData("muscle:hamstrings", new[] { 0, 2, 4 }, 75, "some")]
    [InlineData("muscle:abs", new[] { 0, 3 }, 90, "experienced")]
    [InlineData("group:legs", new[] { 0, 1, 3, 4 }, 60, "some")]
    // Abs work is all these have for the glutes' half: a Pull day, and a full body day that goes easy on hips and knees.
    [InlineData("muscle:glutes", new[] { 0, 2, 4 }, 45, "some", "bodyweight", Splits.PushPullLegs)]
    [InlineData("muscle:glutes", new[] { 0, 3 }, 45, "new", "kettlebells", null, new[] { Joints.Hips, Joints.Knees })]
    public void A_workout_saved_unchanged_keeps_a_prioritys_sets(
        string priority, int[] days, int minutes, string experience, string kit = "gym", string? split = null, string[]? goEasy = null)
    {
        PlanAnswers With(string[]? picks) => Answers(picks, days, minutes, experience, [kit], goEasy: goEasy, split: split);
        var priorities = With([priority]);
        Keeps(PlanGenerator.Generate(priorities, Library), priorities, With(null));
    }

    /// <summary>A plan from the library too: its second workout's abs work lets back extensions in for a back priority.</summary>
    [Fact]
    public void A_library_plans_workout_saved_unchanged_keeps_a_prioritys_sets()
    {
        var written = PlanLibrary.Find("short-30")!;
        var you = PlanLibrary.Default with { Minutes = 75 };
        var balanced = PlanLibrary.Answers(written, you, [0, 2, 4], 75);
        var priorities = balanced with { Priorities = ["group:back"] };
        var fit = PlanLibrary.Fit(written, you, Library, TrainingNumbers.Current.Life);
        Keeps(PlanLibrary.Workouts(written, fit, priorities, Library), priorities, balanced);
    }

    private static void Keeps(IReadOnlyList<PlanWorkout> plan, PlanAnswers priorities, PlanAnswers balanced)
    {
        Assert.Contains(plan, workout => workout.Exercises.Any(item => item.Added || item.Grow > 0));
        IReadOnlyList<PlanWorkout> saved = [.. plan.Select(workout => workout with { Edited = true })];

        Assert.Equal(Shape(saved), Shape(PlanGenerator.Grown(saved, priorities, Library, before: plan)));
        var off = PlanGenerator.Grown(saved, balanced, Library, before: null);
        Assert.Equal(Shape(saved), Shape(PlanGenerator.Grown(off, priorities, Library, before: null)));
    }

    /// <summary>
    /// Sets added by hand can leave no room for a priority: a workout where it gets nothing then keeps its sets and rests,
    /// and working it out again changes nothing (#616).
    /// </summary>
    [Theory]
    [InlineData("strength", 75, "muscle:shoulders")]
    [InlineData("strength", 75, "muscle:hamstrings")]
    [InlineData("muscle", 45, "muscle:shoulders")]
    public void A_workout_where_a_priority_gets_nothing_gives_up_nothing(string goal, int minutes, string priority)
    {
        var answers = Answers([priority], [0, 2, 4], minutes, goal: goal);
        var plain = PlanGenerator.Generate(Answers(null, [0, 2, 4], minutes, goal: goal), Library);
        var gotNothing = 0;
        foreach (var (day, item) in Enumerable.Range(0, plain.Count).SelectMany(day => new[] { 1, 2 }.Select(item => (day, item))))
        {
            IReadOnlyList<PlanWorkout> own =
            [
                .. plain.Select((workout, index) => index != day ? workout : workout with
                {
                    Exercises = [.. workout.Exercises.Select((exercise, at) => at == item ? exercise with { Sets = 5 } : exercise)],
                    Edited = true,
                }),
            ];

            var grown = PlanGenerator.Grown(own, answers, Library, before: null);

            foreach (var (workout, before) in grown.Zip(own).Where(pair => !pair.First.Exercises.Any(exercise => exercise.Added || exercise.Grow > 0 || exercise.Lean > 0)))
            {
                gotNothing++;
                // A priority's own exercises still come earlier in it.
                Assert.Equal(before.Exercises.OrderBy(exercise => exercise.ExerciseId), workout.Exercises.OrderBy(exercise => exercise.ExerciseId));
            }

            Assert.Equal(Shape(grown), Shape(PlanGenerator.Grown(grown, answers, Library, before: grown)));
        }

        Assert.NotEqual(0, gotNothing);
    }

    /// <summary>A short plan nobody changed can have no room for a priority either: where it gets nothing, a workout is as Balanced makes it (#616).</summary>
    [Theory]
    [InlineData("muscle:chest", new[] { 0, 3 })]
    [InlineData("muscle:lower-back", new[] { 0, 1, 3, 4 })]
    public void A_short_workout_where_a_priority_gets_nothing_is_as_made(string priority, int[] days)
    {
        var plain = PlanGenerator.Generate(Answers(null, days, 30, goal: "strength"), Library);
        var grown = PlanGenerator.Generate(Answers([priority], days, 30, goal: "strength"), Library);

        var gotNothing = grown.Zip(plain).Where(pair => !pair.First.Exercises.Any(item => item.Added || item.Grow > 0 || item.Lean > 0)).ToList();

        Assert.NotEmpty(gotNothing);
        Assert.All(gotNothing, pair => Assert.Equal((pair.Second.Minutes, Shape([pair.Second])), (pair.First.Minutes, Shape([pair.First]))));
    }

    [Fact]
    public void Rests_go_15_seconds_shorter_for_room_before_a_workout_runs_over()
    {
        var plain = PlanGenerator.Generate(Answers(null, [0, 1, 3, 4], 45, "new"), Library);
        var grown = PlanGenerator.Generate(Answers(["group:chest"], [0, 1, 3, 4], 45, "new"), Library);
        var cut = grown.Where(workout => workout.Exercises.Any(item => item.RestCut > 0)).ToList();
        Assert.NotEmpty(cut);
        foreach (var workout in cut)
        {
            var before = plain.First(item => item.Id == workout.Id || item.Name == workout.Name);
            // Every rest in the workout that can, by the same 15 seconds, never under a minute, and the rest as made
            // is kept beside it.
            Assert.All(workout.Exercises.Where(item => item.RestCut > 0), item =>
            {
                Assert.Equal(Settings.RestCut, item.RestCut);
                Assert.True(item.RestSeconds >= Settings.RestFloor);
                Assert.Equal(before.Exercises.First(made => made.ExerciseId == item.ExerciseId).RestSeconds, item.RestSeconds + item.RestCut);
            });
        }

        // A workout with time to spare keeps its rests; the Lower days aren't touched.
        Assert.All(grown.Where(workout => workout.Name.StartsWith("Lower", StringComparison.Ordinal)), workout =>
            Assert.All(workout.Exercises, item => Assert.Equal(0, item.RestCut)));
        Assert.All(grown, workout => Assert.True(Peak(workout, 45) <= Stretch(45), workout.Name));
        // Stored only when cut.
        Assert.DoesNotContain("restCut", PlanWorkouts.Serialize(plain));
        Assert.Contains("restCut", PlanWorkouts.Serialize(grown));
    }

    [Fact]
    public void A_priority_doesnt_grow_past_a_little_over_the_time()
    {
        // At 45 minutes, chest on a full body plan grows only as far as 49.5 minutes allows.
        var grown = PlanGenerator.Generate(Answers(["group:chest"], [0, 2, 4], 45), Library);
        var plain = PlanGenerator.Generate(Answers(null, [0, 2, 4], 45), Library);
        Assert.True(Volume(grown, 3, "chest", 5) > Volume(plain, 3, "chest"));
        Assert.All(grown, workout => Assert.True(Peak(workout, 45) <= Stretch(45), $"{workout.Name}: {Peak(workout, 45)} s"));
        Assert.Contains(grown, workout => Peak(workout, 45) > 45 * 60);
        // With no room even then, nothing grows: the plan stays as made.
        var none = Settings with { OverTime = 0m, MinSets = 4 };
        var held = Growth.Apply(plain, Answers(["group:chest"], [0, 2, 4], 45), Library, before: null, none);
        Assert.All(held, workout => Assert.True(Peak(workout, 45) <= 45 * 60, workout.Name));
    }

    [Fact]
    public void Balanced_again_takes_out_what_priorities_brought()
    {
        var grown = PlanGenerator.Generate(Answers(["group:chest", "muscle:biceps"]), Library);
        var stripped = Growth.Strip(grown, 60);
        Assert.All(stripped.SelectMany(item => item.Exercises), item => Assert.Equal((0, 0, false, 0), (item.Lean, item.Grow, item.Added, item.RestCut)));
        Assert.Equal(
            PlanGenerator.Generate(Answers(), Library).SelectMany(item => item.Exercises).Select(item => (item.ExerciseId, item.Sets, item.RestSeconds)).Order(),
            stripped.SelectMany(item => item.Exercises).Select(item => (item.ExerciseId, item.Sets, item.RestSeconds)).Order());
        // Applying the same priorities again gives the same plan.
        Assert.Equal(Shape(grown), Shape(PlanGenerator.Grown(grown, Answers(["group:chest", "muscle:biceps"]), Library, before: null)));
    }

    /// <summary>
    /// A longer workout doesn't leave a priority without an exercise that a shorter one has for it, though its usual
    /// exercises fill the time (#613).
    /// </summary>
    [Theory]
    [InlineData("strength", "gym")]
    [InlineData("muscle", "gym")]
    [InlineData("fitness", "gym")]
    [InlineData("strength", "dumbbells")]
    [InlineData("muscle", "dumbbells")]
    [InlineData("fitness", "dumbbells")]
    public void A_longer_workout_has_every_priority_a_shorter_one_has(string goal, string equipment)
    {
        List<string> lost = [];
        foreach (var days in new int[][] { [0, 3], [0, 2, 4], [0, 1, 3, 4] })
        {
            foreach (var muscle in Settings.Muscles.Select(item => item.Id))
            {
                int[] met = [.. new[] { 30, 45, 60, 75, 90 }.Where(minutes =>
                {
                    var answers = Answers([$"muscle:{muscle}"], days, minutes, equipment: [equipment], goal: goal);
                    return Growth.Unmet(PlanGenerator.Generate(answers, Library), answers.Priorities, Library).Count == 0;
                })];
                lost.AddRange(new[] { 45, 60, 75, 90 }.Except(met).Where(minutes => met.Any(shorter => shorter < minutes)).Select(minutes => $"{muscle}, {days.Length} days, {minutes} min"));
            }
        }

        Assert.Empty(lost);
    }

    /// <summary>
    /// Every exercise of many plans swapped, changed and taken out, as the editor sends it: the workouts then have the
    /// exercises the edit left. Only for a muscle that should grow and lost its last one does one come in (#604).
    /// </summary>
    [Theory]
    [InlineData("muscle:traps", "muscle:biceps")]
    [InlineData("muscle:forearms", "muscle:lower-back")]
    [InlineData("group:shoulders", "muscle:abs")]
    [InlineData("area:upper", "muscle:calves")]
    [InlineData("group:legs", "muscle:traps")]
    public void An_edit_leaves_the_workouts_with_the_exercises_the_person_left(string first, string second)
    {
        foreach (var (days, minutes) in new[] { 2, 4, 5 }.SelectMany(days => new[] { 30, 45, 60 }.Select(minutes => (days, minutes))))
        {
            var answers = Answers([first, second], [.. Enumerable.Range(0, days)], minutes);
            var plan = PlanGenerator.Generate(answers, Library);
            Assert.Equal(Shape(plan), Shape(PlanGenerator.Grown(plan, answers, Library, before: plan)));

            foreach (var edited in Edits(plan))
            {
                var after = PlanGenerator.Grown(edited, answers, Library, before: plan);
                var lost = Growth.Unmet(edited, answers.Priorities, Library).Except(Growth.Unmet(plan, answers.Priorities, Library))
                    .SelectMany(muscle => Priorities.LibraryMuscles(muscle)).ToList();
                foreach (var (sent, saved) in edited.Zip(after, (sent, saved) => (Ids(sent), Ids(saved))))
                {
                    Assert.Empty(sent.Except(saved));
                    Assert.All(saved.Except(sent), id => Assert.NotEmpty(Library.Find(id)!.PrimaryMuscles.Intersect(lost)));
                }

                Assert.Equal(Shape(after), Shape(PlanGenerator.Grown(after, answers, Library, before: after)));
            }
        }
    }

    /// <summary>
    /// A workout's first exercise stays first, with the ones joined to it by hand: a priority's exercises come after the
    /// whole superset, never into it (#612).
    /// </summary>
    [Theory]
    [InlineData("group:legs", 45)]
    [InlineData("group:legs", 60)]
    [InlineData("group:core", 60)]
    [InlineData("group:shoulders", 45)]
    [InlineData("muscle:hamstrings", 60)]
    public void A_superset_with_the_first_exercise_stays_together(string priority, int minutes)
    {
        var answers = Answers([priority], minutes: minutes);
        var plan = PlanGenerator.Generate(answers, Library);
        foreach (var workout in plan)
        {
            List<PlanExercise> sent = [.. workout.Exercises.Select((item, place) => item with { Lean = 0, Grow = 0, RestSeconds = item.RestSeconds + item.RestCut, RestCut = 0, Superset = place == 1 })];
            var saved = PlanGenerator.Grown([.. plan.Select(each => each == workout ? each with { Exercises = sent, Edited = true } : each)], answers, Library, before: plan)
                .Single(each => each.Id == workout.Id);

            Assert.Equal(Ids(workout).Take(2), Ids(saved).Take(2));
            Assert.Equal([saved.Exercises[1]], saved.Exercises.Where(item => item.Superset));
        }
    }

    /// <summary>In a superset the priorities can't add to an exercise's sets, so one they brought in goes in with the sets it shows.</summary>
    [Fact]
    public void A_brought_in_exercise_put_in_a_superset_keeps_the_sets_it_shows()
    {
        var answers = Answers(["muscle:chest"], [0, 3], 30);
        var plan = PlanGenerator.Generate(answers, Library);
        var workout = plan.Single(each => each.Exercises.Skip(1).Any(item => item.Added && item.Lean > 0));
        var shown = workout.Exercises.Single(item => item.Added);

        List<PlanExercise> sent = [.. workout.Exercises.Select(item => item with { Lean = 0, Grow = 0, RestSeconds = item.RestSeconds + item.RestCut, RestCut = 0, Superset = item == shown })];
        var saved = PlanGenerator.Grown([.. plan.Select(each => each == workout ? each with { Exercises = sent, Edited = true } : each)], answers, Library, before: plan);

        var own = saved.Single(each => each.Id == workout.Id).Exercises.Single(item => item.ExerciseId == shown.ExerciseId);
        Assert.Equal((shown.Base, true, false), (own.Base, own.Superset, own.Added));
    }

    /// <summary>
    /// A set added by hand stays, even when it takes a workout past its time and what it may run over. The priorities
    /// then add nothing to it: no sets, no steps, and one they brought in has its fewest sets.
    /// </summary>
    [Theory]
    [InlineData("group:legs", 45)]
    [InlineData("group:legs", 60)]
    [InlineData("muscle:chest", 60)]
    [InlineData("group:legs", 75)]
    public void Only_a_set_added_by_hand_takes_a_workout_past_its_time(string priority, int minutes)
    {
        var answers = Answers([priority], [0, 3], minutes);
        var plan = PlanGenerator.Generate(answers, Library);
        foreach (var (workout, item) in plan.SelectMany(each => each.Exercises.Where(item => !item.Added).Select(item => (each, item))))
        {
            List<PlanExercise> sent = [.. workout.Exercises.Select(each => each with { Lean = 0, Grow = 0, RestSeconds = each.RestSeconds + each.RestCut, RestCut = 0, Sets = each == item ? each.Sets + 1 : each.Sets })];
            var saved = PlanGenerator.Grown([.. plan.Select(each => each == workout ? each with { Exercises = sent, Edited = true } : each)], answers, Library, before: plan)
                .Single(each => each.Id == workout.Id);

            Assert.Equal(item.Sets + 1, saved.Exercises.Single(each => each.ExerciseId == item.ExerciseId).Sets);
            Assert.True(
                Peak(saved, minutes) <= Stretch(minutes) || saved.Exercises.All(each => each is { Grow: 0, Lean: <= 0 } && (!each.Added || each.Base <= Settings.MinSets)),
                $"{workout.Name}, {item.ExerciseId}: {Peak(saved, minutes)} s, {string.Join(", ", saved.Exercises.Select(each => $"{each.ExerciseId} {each.Base} +{each.Grow}"))}");
        }
    }

    /// <summary>
    /// A set more frees other exercises' time, and a set less the workout's own: neither brings in an exercise for a
    /// muscle the plan had none for, and taking it back gives the plan back.
    /// </summary>
    [Theory]
    [InlineData("strength", 45, 1)]
    [InlineData("strength", 45, -1)]
    public void A_set_more_or_less_brings_nothing_in_and_can_be_taken_back(string goal, int minutes, int change)
    {
        var answers = Answers(["group:legs"], [0, 3], minutes, goal: goal);
        var plan = PlanGenerator.Generate(answers, Library);
        Assert.NotEmpty(Growth.Unmet(plan, answers.Priorities, Library));
        foreach (var (workout, item) in plan.SelectMany(each => each.Exercises.Where(item => !item.Added).Select(item => (each, item))))
        {
            IReadOnlyList<PlanWorkout> Save(IReadOnlyList<PlanWorkout> before, int sets)
            {
                List<PlanExercise> sent =
                [
                    .. before.Single(each => each.Id == workout.Id).Exercises.Select(each => each with
                    {
                        Lean = 0, Grow = 0, RestSeconds = each.RestSeconds + each.RestCut, RestCut = 0, Sets = each.ExerciseId == item.ExerciseId ? sets : each.Sets,
                    }),
                ];
                return PlanGenerator.Grown([.. before.Select(each => each.Id == workout.Id ? each with { Exercises = sent } : each)], answers, Library, before: before);
            }

            var saved = Save(plan, item.Sets + change);
            Assert.Equal(plan.Select(each => Ids(each).Order()), saved.Select(each => Ids(each).Order()));
            Assert.Equal(Shape(plan), Shape(Save(saved, item.Sets)));
        }
    }

    private static List<string> Ids(PlanWorkout workout) => [.. workout.Exercises.Select(item => item.ExerciseId)];

    /// <summary>The plan with one of its exercises changed: each one swapped for another like it, given a set more, and taken out.</summary>
    private static IEnumerable<IReadOnlyList<PlanWorkout>> Edits(IReadOnlyList<PlanWorkout> plan)
    {
        var used = plan.SelectMany(Ids).ToHashSet();
        foreach (var workout in plan)
        {
            // As the editor sends them: without what the priorities did to the sets and rests.
            var sent = workout.Exercises.Select(item => item with { Lean = 0, Grow = 0, RestSeconds = item.RestSeconds + item.RestCut, RestCut = 0 }).ToList();
            foreach (var item in sent)
            {
                var found = Library.Find(item.ExerciseId)!;
                var other = CoreExercises.All.Select(core => Library.Find(core.Id)!)
                    .FirstOrDefault(core => !used.Contains(core.Id) && core.Measure == found.Measure && core.PrimaryMuscles.Intersect(found.PrimaryMuscles).Any());
                PlanExercise?[] changes = [null, item with { Sets = item.Sets + 1 }, other is null ? null : item with { ExerciseId = other.Id }];
                foreach (var change in changes.Distinct())
                {
                    List<PlanExercise> exercises = [.. sent.Select(each => each == item ? change : each).OfType<PlanExercise>()];
                    yield return [.. plan.Select(each => each.Id == workout.Id ? each with { Exercises = exercises, Edited = true } : each)];
                }
            }
        }
    }

    [Fact]
    public void A_muscle_the_kit_cant_train_is_unmet_and_a_hyrox_plan_waits()
    {
        var answers = Answers(["muscle:traps"], equipment: ["bodyweight"]);
        var workouts = PlanGenerator.Generate(answers, Library);
        Assert.Equal(["traps"], Growth.Unmet(workouts, answers.Priorities, Library));
        var dumbbells = Answers(["muscle:traps"], equipment: ["dumbbells"]);
        var shrugged = PlanGenerator.Generate(dumbbells, Library);
        Assert.Contains(shrugged.SelectMany(item => item.Exercises), item => item.Added && item.ExerciseId == "dumbbell-shrug");
        Assert.Empty(Growth.Unmet(shrugged, dumbbells.Priorities, Library));
        // An area's muscles aren't unmet: an area only leans.
        Assert.Empty(Growth.Unmet(workouts, ["area:upper"], Library));

        var hyrox = Answers(["group:chest"], days: [0, 2, 4], goal: "hyrox");
        Assert.Equal(Shape(PlanGenerator.Generate(Answers(null, [0, 2, 4], goal: "hyrox"), Library)), Shape(PlanGenerator.Generate(hyrox, Library)));
    }

    [Fact]
    public void Only_the_kept_answers_changing_keeps_the_workouts()
    {
        var current = Answers(["group:chest"]);
        Assert.True(PlanRules.OnlyKeptChanged(current, Answers()));
        Assert.True(PlanRules.OnlyKeptChanged(current, Answers(["group:chest", "muscle:biceps"])));
        Assert.False(PlanRules.OnlyKeptChanged(current, Answers(["group:chest"])));
        Assert.False(PlanRules.OnlyKeptChanged(current, Answers([], minutes: 45)));
        Assert.False(PlanRules.Unchanged(current, Answers()));
    }
}

/// <summary>Priorities through the API: Your training keeps them, a plan grows, and Balanced gives it back.</summary>
[Collection(ApiCollection.Name)]
public sealed class GrowthApiTests(ApiFactory factory)
{
    private static object Answers(string[]? priorities = null, Guid? planId = null) => new
    {
        goal = "muscle",
        weekdays = new[] { 0, 1, 3, 4 },
        minutes = 60,
        experience = "some",
        equipment = new[] { "gym" },
        goEasy = Array.Empty<string>(),
        timeZone = "UTC",
        planId,
        priorities,
    };

    private static async Task<JsonElement> Put(HttpClient client, object answers, HttpStatusCode expected)
    {
        var response = await client.PutAsJsonAsync("/api/plan", answers);
        Assert.Equal(expected, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static string Workouts(JsonElement plan) =>
        string.Join("|", plan.GetProperty("workouts").EnumerateArray().Select(workout => string.Join(",", workout.GetProperty("exercises").EnumerateArray()
            .Select(item => $"{item.GetProperty("exerciseId").GetString()}:{item.GetProperty("sets").GetInt32()}:{(item.TryGetProperty("lean", out var lean) ? lean.GetInt32() : 0)}"))));

    [Fact]
    public async Task A_plan_grows_its_priorities_and_balanced_gives_it_back()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        var user = TestData.NewUser("plan-growth");
        using var client = factory.AsUser(user);
        await TestData.PutWeighIn(client, "2026-12-14", """{"kg":83.6,"timeZone":"UTC"}""");
        await TestData.PutProfile(client, TestData.Profile());

        var balanced = await Put(client, Answers(), HttpStatusCode.Created);
        Assert.Empty(balanced.GetProperty("priorities").EnumerateArray());
        Assert.Equal([3, 5], balanced.GetProperty("stepWeeks").EnumerateArray().Select(item => item.GetInt32()));
        var id = balanced.GetProperty("id").GetGuid();

        // Update plan: the same answers with priorities keep the workouts' ids and change their sets and order.
        var grown = await Put(client, Answers(["muscle:biceps", "group:chest"], id), HttpStatusCode.OK);
        Assert.Equal(["muscle:biceps", "group:chest"], grown.GetProperty("priorities").EnumerateArray().Select(item => item.GetString()));
        Assert.Equal(
            balanced.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid()),
            grown.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid()));
        Assert.NotEqual(Workouts(balanced), Workouts(grown));
        Assert.Contains(grown.GetProperty("workouts").EnumerateArray().SelectMany(item => item.GetProperty("exercises").EnumerateArray()),
            item => item.TryGetProperty("grow", out var grow) && grow.GetInt32() > 0);
        Assert.Empty(grown.GetProperty("unmet").EnumerateArray());
        Assert.Equal(2, grown.GetProperty("version").GetInt32());

        // Your training keeps them for the next plan.
        var state = await client.GetFromJsonAsync<JsonElement>("/api/profile");
        Assert.Equal(["muscle:biceps", "group:chest"], state.GetProperty("profile").GetProperty("training").GetProperty("priorities").EnumerateArray().Select(item => item.GetString()));

        // An app from before priorities saves Your training without them: they stay.
        var older = await client.PutAsJsonAsync("/api/profile/settings", new { training = new { minutes = 60, experience = "some", equipment = new[] { "gym" } } });
        Assert.Equal(HttpStatusCode.OK, older.StatusCode);
        state = await client.GetFromJsonAsync<JsonElement>("/api/profile");
        Assert.Equal(["muscle:biceps", "group:chest"], state.GetProperty("profile").GetProperty("training").GetProperty("priorities").EnumerateArray().Select(item => item.GetString()));

        // A hand edit keeps its sets, and the priorities are worked out again around it.
        var upperB = grown.GetProperty("workouts")[2];
        var edit = new
        {
            exercises = upperB.GetProperty("exercises").EnumerateArray().Select(item => new
            {
                exerciseId = item.GetProperty("exerciseId").GetString(),
                sets = item.GetProperty("sets").GetInt32(),
                repMin = item.GetProperty("repMin").GetInt32(),
                repMax = item.GetProperty("repMax").GetInt32(),
                seconds = (int?)null,
                restSeconds = item.GetProperty("restSeconds").GetInt32(),
                added = item.TryGetProperty("added", out var added) && added.GetBoolean(),
            }).Reverse().ToArray(),
        };
        var edited = await (await client.PutAsJsonAsync($"/api/plan/workouts/{upperB.GetProperty("id").GetGuid()}", edit)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(edited.GetProperty("workouts")[2].GetProperty("edited").GetBoolean());

        // Update plan's preview of Balanced again, for this plan: what saving gives it, the edited workout kept. Without
        // the plan, the preview is a plan made afresh.
        var preview = await (await client.PostAsJsonAsync("/api/plan/preview", Answers([], id))).Content.ReadFromJsonAsync<JsonElement>();
        var fresh = await (await client.PostAsJsonAsync("/api/plan/preview", Answers([]))).Content.ReadFromJsonAsync<JsonElement>();

        // Balanced again: the never-edited workouts are as they were made, and what priorities brought in goes.
        var back = await Put(client, Answers([], id), HttpStatusCode.OK);
        Assert.Equal(Workouts(back), Workouts(preview));
        Assert.True(preview.GetProperty("workouts")[2].GetProperty("edited").GetBoolean());
        Assert.NotEqual(Workouts(back).Split('|')[2], Workouts(fresh).Split('|')[2]);
        var before = Workouts(balanced).Split('|');
        var after = Workouts(back).Split('|');
        Assert.Equal([before[0], before[1], before[3]], [after[0], after[1], after[3]]);
        Assert.DoesNotContain("added", back.GetProperty("workouts").GetRawText());
        Assert.DoesNotContain("lean", back.GetProperty("workouts").GetRawText());

        // Picks outside the lists, or too many, are refused with the reason.
        var refused = await client.PutAsJsonAsync("/api/plan", Answers(["group:chest", "group:arms", "group:legs"], id));
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Contains("up to 1 area, 2 groups and 4 muscles", await refused.Content.ReadAsStringAsync());
        var badSettings = await client.PutAsJsonAsync("/api/profile/settings", new { training = new { minutes = 45, experience = "new", equipment = new[] { "gym" }, priorities = new[] { "muscle:neck" } } });
        Assert.Equal(HttpStatusCode.BadRequest, badSettings.StatusCode);
    }

    /// <summary>An exercise as the workout editor sends it: the sets and rest as made, without what the priorities did to them.</summary>
    private static Dictionary<string, object?> Sent(JsonElement item) => new()
    {
        ["exerciseId"] = item.GetProperty("exerciseId").GetString(),
        ["sets"] = item.GetProperty("sets").GetInt32(),
        ["repMin"] = item.GetProperty("repMin").GetInt32(),
        ["repMax"] = item.GetProperty("repMax").GetInt32(),
        ["restSeconds"] = item.GetProperty("restSeconds").GetInt32() + (item.TryGetProperty("restCut", out var cut) ? cut.GetInt32() : 0),
        ["added"] = Added(item),
    };

    private static bool Added(JsonElement item) => item.TryGetProperty("added", out var added) && added.GetBoolean();

    private static JsonElement[] Exercises(JsonElement plan, string workout) =>
        [.. plan.GetProperty("workouts").EnumerateArray().Single(item => item.GetProperty("name").GetString() == workout).GetProperty("exercises").EnumerateArray()];

    private static string?[] Names(JsonElement plan, string workout) => [.. Exercises(plan, workout).Select(item => item.GetProperty("exerciseId").GetString())];

    /// <summary>A workout saved from the editor with one exercise changed, or left out when <paramref name="change"/> says false.</summary>
    private static async Task<JsonElement> Edit(HttpClient client, JsonElement plan, string workout, string exerciseId, Func<Dictionary<string, object?>, bool> change)
    {
        var id = plan.GetProperty("workouts").EnumerateArray().Single(item => item.GetProperty("name").GetString() == workout).GetProperty("id").GetGuid();
        var exercises = Exercises(plan, workout).Select(Sent).Where(item => (string?)item["exerciseId"] != exerciseId || change(item)).ToArray();
        var response = await client.PutAsJsonAsync($"/api/plan/workouts/{id}", new { exercises });
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    /// <summary>
    /// Traps and biceps first on four days: each upper body workout gets a shrug and a curl. What the person does to one
    /// of them holds, also through the next save of the same workout and a change of the warm-up.
    /// </summary>
    [Theory]
    [InlineData("swapped")]
    [InlineData("taken out")]
    [InlineData("changed")]
    public async Task What_the_person_does_to_a_brought_in_exercise_holds(string what)
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        using var client = factory.AsUser(TestData.NewUser("plan-growth-edit"));
        string[] picks = ["muscle:traps", "muscle:biceps"];
        var plan = await Put(client, Answers(picks), HttpStatusCode.Created);
        Assert.True(Added(Exercises(plan, "Upper A").Single(item => item.GetProperty("exerciseId").GetString() == "dumbbell-shrug")));

        void Holds(JsonElement now)
        {
            var names = Names(now, "Upper A");
            Assert.Equal(what == "changed", names.Contains("dumbbell-shrug"));
            Assert.Equal(what == "swapped", names.Contains("barbell-shrug"));
            // The other upper body workout's own shrug stays as it was.
            Assert.Contains("dumbbell-shrug", Names(now, "Upper B"));
            if (what == "changed")
            {
                var shrug = Exercises(now, "Upper A").Single(item => item.GetProperty("exerciseId").GetString() == "dumbbell-shrug");
                Assert.Equal((5, 15, 20), (shrug.GetProperty("sets").GetInt32(), shrug.GetProperty("repMin").GetInt32(), shrug.GetProperty("repMax").GetInt32()));
            }
        }

        // An app from before this still sends `added` with the exercise that was swapped in.
        var edited = await Edit(client, plan, "Upper A", "dumbbell-shrug", item =>
        {
            if (what == "swapped")
            {
                item["exerciseId"] = "barbell-shrug";
            }
            else if (what == "changed")
            {
                (item["sets"], item["repMin"], item["repMax"]) = (5, 15, 20);
            }

            return what != "taken out";
        });
        Holds(edited);

        var again = await Edit(client, edited, "Upper A", "barbell-bench-press-medium-grip", _ => true);
        Holds(again);
        Assert.Equal(Workouts(edited), Workouts(again));

        var planId = plan.GetProperty("id").GetGuid();
        var warm = await client.PutAsJsonAsync("/api/plan", new { goal = "muscle", weekdays = new[] { 0, 1, 3, 4 }, minutes = 60, experience = "some", equipment = new[] { "gym" }, goEasy = Array.Empty<string>(), timeZone = "UTC", planId, priorities = picks, warmUp = true });
        Holds(await warm.Content.ReadFromJsonAsync<JsonElement>());

        // It's the person's own from then on, so Balanced leaves it.
        var balanced = await Put(client, Answers([], planId), HttpStatusCode.OK);
        Assert.Equal(what == "swapped", Names(balanced, "Upper A").Contains("barbell-shrug"));
        Assert.Equal(what == "changed", Names(balanced, "Upper A").Contains("dumbbell-shrug"));
        Assert.DoesNotContain("dumbbell-shrug", Names(balanced, "Upper B"));
    }

    [Fact]
    public async Task The_next_blocks_steps_follow_how_the_last_was_answered()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 14, 9, 0, 0, TimeSpan.Zero);
        var user = TestData.NewUser("plan-growth-steps");
        using var client = factory.AsUser(user);
        await TestData.PutWeighIn(client, "2026-12-14", """{"kg":83.6,"timeZone":"UTC"}""");
        // At maintenance, so the diet leaves the steps as answered (Life events).
        await TestData.PutProfile(client, TestData.Profile(goal: "maintain", rateKgPerWeek: null, goalWeightKg: 83.6m));
        var plan = await Put(client, Answers(["group:chest"]), HttpStatusCode.Created);
        var planId = plan.GetProperty("id").GetGuid();

        // Skip a whole block (6 weeks of 4 workouts), so block 2 is next, then answer block 1 Too easy.
        var ids = plan.GetProperty("workouts").EnumerateArray().Select(item => item.GetProperty("id").GetGuid()).ToList();
        for (var position = 0; position < 24; position++)
        {
            var skipped = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new
            {
                date = "2026-12-14",
                timeZone = "UTC",
                status = "skipped",
                planWorkoutId = ids[position % 4],
                sequencePosition = position,
                sets = Array.Empty<object>(),
            });
            Assert.True(skipped.IsSuccessStatusCode, await skipped.Content.ReadAsStringAsync());
        }

        var answered = await client.PutAsJsonAsync($"/api/plans/{planId}/blocks/1/review", new { answer = 1 });
        Assert.True(answered.IsSuccessStatusCode, await answered.Content.ReadAsStringAsync());
        var view = (await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans")[0];
        Assert.Equal([3, 4, 5], view.GetProperty("stepWeeks").EnumerateArray().Select(item => item.GetInt32()));
    }
}
