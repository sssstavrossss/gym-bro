using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Anthropic.Models.Messages;
using GymBro.Api.Data;
using GymBro.Api.Describe;
using GymBro.Api.Endpoints;
using GymBro.Api.Training;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace GymBro.Api.Tests;

/// <summary>Import a plan: reading, checking, fitting and making one from your workouts (docs/training.md → Importing a plan).</summary>
public sealed class PlanImportTests
{
    private static readonly ExerciseLibrary Library = ExerciseCatalog.Current;
    private static readonly ImportSettings Settings = TrainingNumbers.Current.Imports;

    private static ReadExercise Lift(string name, string? id, int? sets = 3, int? low = 8, int? high = 12, int? rest = null, bool superset = false) =>
        new(name, id, superset, sets, low, high, null, null, rest);

    [Fact]
    public void A_reading_keeps_library_ids_brings_numbers_in_and_drops_workouts_with_nothing_in_them()
    {
        var reading = new PlanReading(
            "  Push   Pull  ",
            [0, 2, 4],
            [
                new ReadWorkout("Push", 70, [
                    Lift("Bench", "barbell-bench-press-medium-grip", sets: 4, low: 8, high: 6, rest: 150),
                    Lift("Mystery press", "not-an-id", sets: null, low: 99, high: null),
                    Lift("Flyes", "dumbbell-flyes", sets: 25, rest: 9999, superset: true),
                ]),
                new ReadWorkout("Warm-up only", null, []),
                new ReadWorkout("", 999, [Lift("Pull-ups", "pullups", low: null, high: 10)]),
            ],
            [new NotKept(NotKeptKinds.Load, "RPE   8")]);

        var draft = PlanReader.Resolve(reading, PlanKinds.Gym, Library, Settings)!;

        Assert.Equal("Push Pull", draft.Name);
        Assert.Equal(["Push", "Workout B"], draft.Workouts.Select(item => item.Name));
        // Days for as many workouts as there are, or more, are the plan's.
        Assert.Equal([0, 2, 4], draft.Weekdays);
        var push = draft.Workouts[0].Exercises;
        Assert.Equal(("barbell-bench-press-medium-grip", 4, 6, 8, 150), (push[0].ExerciseId, push[0].Sets, push[0].RepMin, push[0].RepMax, push[0].Rest));
        // An id that isn't the library's is none, with the plan's words; reps out of range are none; no sets is 3.
        Assert.Equal(("Mystery press", null, 3, null, null), (push[1].Written, push[1].ExerciseId, push[1].Sets, push[1].RepMin, push[1].RepMax));
        Assert.Equal((10, 600, true), (push[2].Sets, push[2].Rest, push[2].Superset));
        Assert.Equal(70, draft.Workouts[0].Minutes);
        Assert.Null(draft.Workouts[1].Minutes);
        Assert.Equal((10, 10), (draft.Workouts[1].Exercises[0].RepMin, draft.Workouts[1].Exercises[0].RepMax));
        Assert.Equal([new NotKept(NotKeptKinds.Load, "RPE 8")], draft.NotKept);

        // Fewer days than workouts aren't its week; no workouts is nothing.
        Assert.Empty(PlanReader.Resolve(reading with { Weekdays = [1] }, PlanKinds.Gym, Library, Settings)!.Weekdays);
        Assert.Null(PlanReader.Resolve(reading with { Workouts = [new ReadWorkout("Rest", null, [])] }, PlanKinds.Gym, Library, Settings));

        // A Cardio session needs no exercise.
        var cardio = PlanReader.Resolve(new PlanReading("", [], [new ReadWorkout("Easy run", 40, [])], []), PlanKinds.Cardio, Library, Settings)!;
        Assert.Equal(("Easy run", 40), (cardio.Workouts[0].Name, cardio.Workouts[0].Minutes));
    }

    [Fact]
    public void A_word_for_an_id_falls_back_to_the_name_and_runs_and_stretches_are_done_once()
    {
        // A model that answers "leg" for an id: the name is one the matcher knows for sure.
        var gym = PlanReader.Resolve(
            new PlanReading("", [], [new ReadWorkout("Legs", null, [Lift("Leg Press", "leg"), new ReadExercise("Run", "run", false, null, null, null, null, 1000, null)])], []),
            PlanKinds.Gym,
            Library,
            Settings)!;
        Assert.Equal(("leg-press", 3), (gym.Workouts[0].Exercises[0].ExerciseId, gym.Workouts[0].Exercises[0].Sets));
        // A run without sets is done once, even in a Gym plan.
        Assert.Equal((Settings.PieceSets, 1000), (gym.Workouts[0].Exercises[1].Sets, gym.Workouts[0].Exercises[1].Metres));

        // In a Cardio plan a run's time is the session's; in Mobility a stretch without sets is done once.
        var cardio = PlanReader.Resolve(
            new PlanReading("", [], [new ReadWorkout("Easy run", null, [new ReadExercise("Easy run", "run", false, null, null, null, 1800, null, null)])], []),
            PlanKinds.Cardio,
            Library,
            Settings)!;
        Assert.Equal((30, 1, null), (cardio.Workouts[0].Minutes, cardio.Workouts[0].Exercises[0].Sets, cardio.Workouts[0].Exercises[0].Seconds));
        var mobility = PlanReader.Resolve(
            new PlanReading("", [], [new ReadWorkout("Daily", 15, [new ReadExercise("Child's pose", "childs-pose", false, null, null, null, 60, null, null)])], []),
            PlanKinds.Mobility,
            Library,
            Settings)!;
        Assert.Equal((15, 1, 60), (mobility.Workouts[0].Minutes, mobility.Workouts[0].Exercises[0].Sets, mobility.Workouts[0].Exercises[0].Seconds));
    }

    [Fact]
    public void A_plans_numbers_follow_what_each_exercise_is_measured_in()
    {
        ImportedExercise Item(string id, int? low = null, int? high = null, int? seconds = null, int? metres = null) =>
            new("as written", id, 3, low, high, seconds, metres, null, false);
        var draft = new ImportDraft(PlanKinds.Gym, "", [], [new ImportedWorkout("A", [
            Item("chin-up"),
            Item("cat-stretch", low: 10, high: 10),
            Item("plank", seconds: 45),
            Item("run", seconds: 600, metres: 400),
            Item("farmers-walk", low: 1, high: 1, metres: 40),
        ])]);

        var exercises = PlanImports.Written(draft, Library, Settings).Workouts[0].Exercises;

        // AMRAP takes the usual reps; a stretch read in reps holds; a run keeps its distance, never a time.
        Assert.Equal((Settings.Reps[0], Settings.Reps[^1], (int?)null), (exercises[0].RepMin, exercises[0].RepMax, exercises[0].Seconds));
        Assert.Equal((null, null, Settings.HoldSeconds), (exercises[1].RepMin, exercises[1].RepMax, exercises[1].Seconds));
        Assert.Equal(45, exercises[2].Seconds);
        Assert.Equal((null, 400), (exercises[3].Seconds, exercises[3].Metres));
        Assert.Equal((null, null, 40), (exercises[4].RepMin, exercises[4].RepMax, exercises[4].Metres));
    }

    [Fact]
    public async Task The_test_reader_reads_days_exercises_rests_and_what_isnt_kept()
    {
        const string text = """
            name: Upper Lower
            days: Mon Thu
            Upper
            - Bench press 4x6-8 rest 2 min
            + Pull-ups 3 x 10
            Lateral raise 3x12 @ RPE 8
            Lower:
            Squat 5x5 rest 180
            Deload every 4th week
            """;
        var reading = await new RulePlanReader().ReadAsync(new PlanSource(PlanKinds.Gym, text, [], null), Library, new MealUsage(), default);
        var draft = PlanReader.Resolve(reading, PlanKinds.Gym, Library, Settings)!;

        Assert.Equal("Upper Lower", draft.Name);
        Assert.Equal([0, 3], draft.Weekdays);
        Assert.Equal(["Upper", "Lower"], draft.Workouts.Select(item => item.Name));
        var upper = draft.Workouts[0].Exercises;
        Assert.Equal(("barbell-bench-press-medium-grip", 4, 6, 8, 120), (upper[0].ExerciseId, upper[0].Sets, upper[0].RepMin, upper[0].RepMax, upper[0].Rest));
        Assert.True(upper[1].Superset);
        Assert.Equal(180, draft.Workouts[1].Exercises[0].Rest);
        Assert.Equal([NotKeptKinds.Load, NotKeptKinds.Deload], draft.NotKept!.Select(item => item.Kind));
    }

    [Fact]
    public void A_PDF_must_be_one_within_the_size_and_pages()
    {
        static byte[] Pdf(int pages, int padding = 0) =>
            Encoding.Latin1.GetBytes("%PDF-1.7\n/Type /Pages\n" + string.Concat(Enumerable.Repeat("<< /Type /Page /Parent 1 0 R >>\n", pages)) + new string(' ', padding));

        Assert.Null(PlanReader.RejectPdf(Pdf(3), Settings));
        Assert.Equal(3, PlanReader.Pages(Pdf(3)));
        Assert.Equal(PlanReader.NotPdf, PlanReader.RejectPdf(Encoding.ASCII.GetBytes("hello"), Settings));
        Assert.Equal(PlanReader.TooManyPages(Settings), PlanReader.RejectPdf(Pdf(Settings.MaxPdfPages + 1), Settings));
        Assert.Equal(PlanReader.TooLargePdf(Settings), PlanReader.RejectPdf(Pdf(1, Settings.MaxPdfBytes), Settings));

        var base64 = Convert.ToBase64String(Pdf(2));
        Assert.NotNull(PlanImportEndpoints.ReadPdf(base64, Settings).Pdf);
        Assert.Equal(PlanReader.NotPdf, PlanImportEndpoints.ReadPdf("not base64!", Settings).Error);
        Assert.Equal(PlanReader.NotPdf, PlanImportEndpoints.ReadPdf(null, Settings).Error);
    }

    [Fact]
    public void A_draft_from_the_app_is_checked()
    {
        var bench = new ImportedExercise("Bench", "barbell-bench-press-medium-grip", 4, 6, 8, Rest: 150);
        var draft = new ImportDraft(PlanKinds.Gym, " My  plan ", [4, 0, 0], [new ImportedWorkout("  ", [bench])], [new NotKept("load", "75%"), new NotKept("made-up", "x")]);

        var (checkedDraft, error) = PlanImports.Check(draft, Library, Settings);
        Assert.Null(error);
        Assert.Equal(("My plan", "Workout A"), (checkedDraft!.Name, checkedDraft.Workouts[0].Name));
        Assert.Equal([0, 4], checkedDraft.Weekdays);
        Assert.Equal([new NotKept("load", "75%")], checkedDraft.NotKept);

        Assert.Equal(PlanImports.BadKind, PlanImports.Check(draft with { Kind = "yoga" }, Library, Settings).Error);
        Assert.Equal(PlanImports.BadName, PlanImports.Check(draft with { Name = new string('x', 31) }, Library, Settings).Error);
        Assert.Equal(PlanImports.BadDay, PlanImports.Check(draft with { Weekdays = [7] }, Library, Settings).Error);
        Assert.Equal(PlanImports.NoWorkouts, PlanImports.Check(draft with { Workouts = [] }, Library, Settings).Error);
        Assert.Equal(PlanImports.BadExercise, PlanImports.Check(draft with { Workouts = [new ImportedWorkout("A", [bench with { ExerciseId = "nope" }])] }, Library, Settings).Error);
        Assert.Equal(PlanImports.BadNumbers, PlanImports.Check(draft with { Workouts = [new ImportedWorkout("A", [bench with { Sets = 11 }])] }, Library, Settings).Error);
        Assert.Equal(PlanImports.BadNumbers, PlanImports.Check(draft with { Workouts = [new ImportedWorkout("A", [bench with { Format = "tabata" }])] }, Library, Settings).Error);
        Assert.Equal(PlanImports.BadNumbers, PlanImports.Check(draft with { Workouts = [.. Enumerable.Repeat(new ImportedWorkout("A", [bench]), Settings.MaxWorkouts + 1)] }, Library, Settings).Error);
        Assert.Equal(PlanImports.BadNumbers, PlanImports.Check(draft with { Workouts = [new ImportedWorkout("A", [.. Enumerable.Repeat(bench, Settings.MaxExercises + 1)])] }, Library, Settings).Error);
    }

    [Fact]
    public void A_gym_plans_goal_comes_from_its_reps()
    {
        ImportedWorkout Reps(params int[] tops) => new("A", [.. tops.Select(top => new ImportedExercise("x", "barbell-squat", 3, top, top))]);
        Assert.Equal(PlanGoals.Strength, PlanImports.GoalOf(PlanKinds.Gym, [Reps(5, 5, 3, 10)], Settings));
        Assert.Equal(PlanGoals.Muscle, PlanImports.GoalOf(PlanKinds.Gym, [Reps(5, 10, 12, 15)], Settings));
        Assert.Equal(PlanGoals.Muscle, PlanImports.GoalOf(PlanKinds.Gym, [new ImportedWorkout("A", [])], Settings));
        Assert.Equal(PlanGoals.Hyrox, PlanImports.GoalOf(PlanKinds.Hybrid, [Reps(5)], Settings));
        Assert.Equal(PlanGoals.Fitness, PlanImports.GoalOf(PlanKinds.Mobility, [Reps(5)], Settings));
    }

    [Fact]
    public void An_imported_plan_is_fitted_to_your_kit_and_joints_but_keeps_its_length()
    {
        var long_ = new ImportedWorkout("Legs", [
            new ImportedExercise("Squat", "barbell-squat", 5, 5, 5, Rest: 180),
            new ImportedExercise("RDL", "romanian-deadlift", 4, 8, 8, Rest: 150),
            new ImportedExercise("Leg press", "leg-press", 4, 10, 12, Rest: 120),
            new ImportedExercise("Mystery", null, 3, 10, 10),
            new ImportedExercise("Calf raise", "standing-calf-raises", 4, 12, 15, Rest: 60, Out: true),
        ]);
        var draft = new ImportDraft(PlanKinds.Gym, "Legs", [], [long_]);
        var you = new TrainingSettings(30, Experience.Some, [EquipmentPresets.Gym], [Joints.Knees], false, false);

        var fit = PlanImports.Fit(draft, fitted: true, you, Library, TrainingNumbers.Current);

        var workout = Assert.Single(fit.Fit.Workouts);
        // Not in the plan: the one without a match and the one left out. Knees swap the squat and leave the leg press
        // out; nothing goes for time.
        Assert.Equal(["barbell-hip-thrust", "romanian-deadlift"], workout.Exercises.Select(item => item.ExerciseId));
        Assert.Equal(
            [("barbell-squat", "barbell-hip-thrust"), ("leg-press", null)],
            fit.Fit.Changes.Select(change => (change.From, change.To)));
        Assert.All(fit.Fit.Changes, change => Assert.Equal((LibraryChanges.Easy, Joints.Knees), (change.Why, change.Joint)));
        Assert.True(fit.Minutes > you.Minutes, $"{fit.Minutes} min");
        // Tops of 5, 8 and 12 reps: for muscle.
        Assert.Equal(PlanGoals.Muscle, fit.Goal);
        // One workout and no days named: the usual day for one.
        Assert.Equal(Settings.DaysFor(1), fit.Days);

        // From your workouts: as it is.
        var asIs = PlanImports.Fit(draft, fitted: false, you, Library, TrainingNumbers.Current);
        Assert.Empty(asIs.Fit.Changes);
        Assert.Equal(["barbell-squat", "romanian-deadlift", "leg-press"], asIs.Fit.Workouts[0].Exercises.Select(item => item.ExerciseId));
    }

    [Fact]
    public void A_workout_with_nothing_from_the_library_isnt_in_the_plan()
    {
        var draft = new ImportDraft(PlanKinds.Gym, "", [], [
            new ImportedWorkout("A", [new ImportedExercise("Mystery", null, 3)]),
            new ImportedWorkout("B", [new ImportedExercise("Squat", "barbell-squat", 3, 5, 5)]),
        ]);
        Assert.True(PlanImports.Usable(draft));
        Assert.Equal(["B"], PlanImports.Written(draft, Library, Settings).Workouts.Select(item => item.Name));
        Assert.False(PlanImports.Usable(draft with { Workouts = [draft.Workouts[0]] }));
        Assert.Empty(PlanImports.Fit(draft with { Workouts = [draft.Workouts[0]] }, true, PlanLibrary.Default, Library, TrainingNumbers.Current).Fit.Workouts);
    }

    [Fact]
    public void Claudes_reply_is_read_and_the_pages_go_before_the_words()
    {
        using var document = JsonDocument.Parse("""
            { "name": "PPL", "weekdays": [0, 2, 4],
              "workouts": [ { "name": "Push", "minutes": null, "exercises": [
                { "name": "Bench", "exerciseId": "barbell-bench-press-medium-grip", "superset": false, "sets": 4,
                  "repsLow": 6, "repsHigh": 8, "seconds": null, "metres": null, "restSeconds": 150.4 } ] } ],
              "notKept": [ { "kind": "tempo", "words": "3-1-1" } ] }
            """);
        var reading = ClaudePlanReader.Read(document.RootElement);
        Assert.Equal(("PPL", 3), (reading.Name, reading.Weekdays.Count));
        var bench = reading.Workouts[0].Exercises[0];
        Assert.Equal((4, 6, 8, 150, (int?)null), (bench.Sets, bench.RepsLow, bench.RepsHigh, bench.RestSeconds, bench.Seconds));
        Assert.Equal(NotKeptKinds.Tempo, reading.NotKept[0].Kind);

        var photo = new MealPhoto("image/png", [0x89, (byte)'P', (byte)'N', (byte)'G']);
        var blocks = ClaudePlanReader.Content(new PlanSource(PlanKinds.Hybrid, "  my notes ", [photo, photo], null));
        Assert.Equal(3, blocks.Count);
        Assert.True(blocks[0].TryPickImage(out _));
        Assert.True(blocks[2].TryPickText(out var text));
        Assert.Equal("A Hybrid plan. Read the plan in the photos. They also wrote:\n\nmy notes", text.Text);
        var pdf = ClaudePlanReader.Content(new PlanSource(PlanKinds.Gym, "", [], Encoding.ASCII.GetBytes("%PDF-1.4")));
        Assert.True(pdf[0].TryPickDocument(out _));
    }

    [Fact]
    public void The_usage_row_says_what_was_sent_never_its_words()
    {
        Assert.Equal("text of 1,234 characters", PlanImportEndpoints.Sent(new string('x', 1234), 0, null));
        Assert.Equal("2 photos, text of 5 characters", PlanImportEndpoints.Sent("bench", 2, null));
        Assert.Equal("a PDF of 340 KB", PlanImportEndpoints.Sent("", 0, new byte[340_000]));
    }
}

/// <summary>Make a plan from your workouts: the ones you repeat, as a plan.</summary>
public sealed class PlanFromWorkoutsTests
{
    private static readonly ExerciseLibrary Library = ExerciseCatalog.Current;
    private static readonly ImportSettings Settings = TrainingNumbers.Current.Imports;

    // Monday 7 Dec 2026.
    private static readonly DateOnly Monday = new(2026, 12, 7);

    private static DoneWorkout Workout(int week, int day, string? name, params (string Id, int Sets, int Reps)[] exercises) => Done(week, day, name, WorkoutKinds.Strength, exercises);

    private static DoneWorkout Done(int week, int day, string? name, string kind, params (string Id, int Sets, int Reps)[] exercises)
    {
        var sets = new List<DoneSet>();
        foreach (var (item, block) in exercises.Select((item, index) => (item, index)))
        {
            sets.Add(new DoneSet(item.Id, block, sets.Count, SetTypes.Warmup, 10, null, null));
            for (var set = 0; set < item.Sets; set++)
            {
                sets.Add(new DoneSet(item.Id, block, sets.Count, SetTypes.Working, item.Reps - set, null, null));
            }
        }

        return new DoneWorkout(Monday.AddDays(week * 7 + day), name, kind, 55, sets);
    }

    [Fact]
    public void The_workouts_you_repeat_make_the_plan_with_their_usual_exercises_sets_and_reps()
    {
        var done = new List<DoneWorkout>();
        for (var week = -3; week <= 0; week++)
        {
            done.Add(Workout(week, 0, "Upper", ("barbell-bench-press-medium-grip", 4, 8), ("pullups", 3, 10), (week == 0 ? "face-pull" : "side-lateral-raise", 3, 15)));
            done.Add(Workout(week, 3, " lower ", ("barbell-squat", 4, 6), ("romanian-deadlift", 3, 10)));
        }

        // Once only, and a run.
        done.Add(Workout(-1, 5, "Arms day", ("barbell-curl", 3, 12)));
        done.Add(Done(-1, 6, "Long run", WorkoutKinds.Cardio, ("run", 1, 1)));

        var made = PlanFromWorkouts.Make(PlanKinds.Gym, done, new Dictionary<string, int> { ["barbell-squat"] = 200 }, Library, Settings);

        Assert.True(made.Enough);
        Assert.Equal((9, 4, 2), (made.Workouts, made.Weeks, made.Repeats));
        var draft = made.Draft!;
        // Named as first done, in one space.
        Assert.Equal("Upper / lower", draft.Name);
        Assert.Equal([0, 3], draft.Weekdays);
        var upper = draft.Workouts[0];
        Assert.Equal(("Upper", 55), (upper.Name, upper.Minutes));
        // Lateral raises 3 of 4 times are in; face pulls once aren't.
        Assert.Equal(["barbell-bench-press-medium-grip", "pullups", "side-lateral-raise"], upper.Exercises.Select(item => item.ExerciseId));
        // Working sets only, from the top set's reps down.
        Assert.Equal((4, 5, 8, null), (upper.Exercises[0].Sets, upper.Exercises[0].RepMin, upper.Exercises[0].RepMax, upper.Exercises[0].Rest));
        Assert.Equal(200, draft.Workouts[1].Exercises[0].Rest);
        Assert.Equal("lower", draft.Workouts[1].Name);

        Assert.Equal([new LeftOutOnce("Arms day", Monday.AddDays(-2))], made.LeftOut.Once);
        var rare = Assert.Single(made.LeftOut.Rare);
        Assert.Equal(new LeftOutRare("face-pull", 1, 4, "Upper"), rare);
        Assert.Equal(new LeftOutOther(PlanKinds.Cardio, 1), made.LeftOut.Other);
    }

    [Fact]
    public void Unnamed_workouts_that_share_most_of_their_exercises_are_one()
    {
        var a = new[] { ("barbell-squat", 3, 5), ("barbell-bench-press-medium-grip", 3, 5), ("bent-over-barbell-row", 3, 5) };
        var b = new[] { ("barbell-deadlift", 1, 5), ("standing-military-press", 3, 5), ("pullups", 3, 8) };
        var done = new List<DoneWorkout>();
        for (var week = -2; week <= 0; week++)
        {
            done.Add(Workout(week, 0, null, a));
            done.Add(Workout(week, 2, null, week == 0 ? [.. b.Take(2), ("chin-up", 3, 8)] : b));
        }

        var made = PlanFromWorkouts.Make(PlanKinds.Gym, done, new Dictionary<string, int>(), Library, Settings);

        Assert.Equal(2, made.Repeats);
        Assert.Equal(["Workout A", "Workout B"], made.Draft!.Workouts.Select(item => item.Name));
        Assert.Equal("", made.Draft.Name);
        Assert.Equal(["barbell-deadlift", "standing-military-press", "pullups"], made.Draft.Workouts[1].Exercises.Select(item => item.ExerciseId));
    }

    [Fact]
    public void Too_few_workouts_isnt_enough_to_go_on_and_a_break_doesnt_empty_the_weeks_read()
    {
        var done = new List<DoneWorkout> { Workout(0, 0, "Upper", ("pullups", 3, 8)), Workout(0, 2, "Upper", ("pullups", 3, 8)) };
        var thin = PlanFromWorkouts.Make(PlanKinds.Gym, done, new Dictionary<string, int>(), Library, Settings);
        Assert.False(thin.Enough);
        Assert.Null(thin.Draft);
        Assert.Equal((2, 1, 1), (thin.Workouts, thin.Weeks, thin.Repeats));

        // Six months off between: the weeks with training are read.
        var window = PlanFromWorkouts.Window([Workout(-30, 0, "Old", ("pullups", 3, 8)), .. done], 1);
        Assert.Equal(2, window.Count);
    }

    [Fact]
    public void A_cardio_plan_from_your_workouts_names_a_session_by_what_it_is()
    {
        var done = new List<DoneWorkout>();
        for (var week = -2; week <= 0; week++)
        {
            done.Add(Done(week, 1, null, WorkoutKinds.Cardio, ("run", 1, 1)));
            done.Add(Done(week, 4, null, WorkoutKinds.Cardio, ("run", 1, 1)));
        }

        done.Add(Workout(0, 0, "Upper", ("pullups", 3, 8)));
        var made = PlanFromWorkouts.Make(PlanKinds.Cardio, done, new Dictionary<string, int>(), Library, Settings);
        var run = Assert.Single(made.Draft!.Workouts);
        Assert.Equal(Library.Find("run")!.Name, run.Name);
        Assert.Equal(new LeftOutOther(PlanKinds.Gym, 1), made.LeftOut.Other);
    }
}

/// <summary>The import endpoints: read, from your workouts, save, list, change, delete, start, and Save for later from a link.</summary>
[Collection(ApiCollection.Name)]
public sealed class PlanImportEndpointTests(ApiFactory factory)
{
    private static readonly DateTimeOffset Start = new(2026, 12, 17, 12, 0, 0, TimeSpan.Zero);

    private const string Upper = """
        name: Upper Lower
        days: Mon Thu
        Upper
        Bench press 4x6-8 rest 2 min
        Pull-ups 3x8-10
        Lateral raise 3x12-15 @ RPE 8
        Lower
        Squat 5x5 rest 180
        Romanian deadlift 3x8-10
        Leg press 3x10-12
        Seated cable rows 3x10
        Standing calf raises 4x12
        """;

    private static Guid Id(JsonElement item) => item.GetProperty("id").GetGuid();

    private static async Task<JsonElement> Json(HttpResponseMessage response, HttpStatusCode status)
    {
        Assert.True(status == response.StatusCode, $"{response.RequestMessage?.Method} {response.RequestMessage?.RequestUri}: {response.StatusCode} {await response.Content.ReadAsStringAsync()}");
        return response.StatusCode == HttpStatusCode.NoContent ? default : await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static async Task<HttpClient> Person(ApiFactory factory, string label, int minutes = 45) => await Person(factory, TestData.NewUser(label), minutes, true);

    private static async Task<HttpClient> Person(ApiFactory factory, string user, int minutes, bool _)
    {
        var client = factory.AsUser(user);
        await TestData.PutWeighIn(client, "2026-12-17", """{"kg":70.2,"timeZone":"UTC"}""");
        await TestData.PutProfile(client, TestData.Profile());
        var saved = await client.PutAsJsonAsync("/api/profile/settings", new { training = new { minutes, experience = "some", equipment = new[] { "gym" }, goEasy = new[] { "knees" } } });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        return client;
    }

    [Fact]
    public async Task A_plan_is_read_checked_saved_under_Imported_and_started_without_being_cut_to_your_time()
    {
        factory.Clock.UtcNow = Start;
        var user = TestData.NewUser("import-read");
        var client = await Person(factory, user, 45, true);

        var read = await Json(await client.PostAsJsonAsync("/api/plans/import/read", new { kind = "gym", text = Upper }), HttpStatusCode.OK);
        Assert.Equal(("text", 19), (read.GetProperty("source").GetString(), read.GetProperty("left").GetInt32()));
        var draft = read.GetProperty("draft");
        Assert.Equal(("Upper Lower", 2), (draft.GetProperty("name").GetString(), draft.GetProperty("workouts").GetArrayLength()));
        Assert.Equal("load", draft.GetProperty("notKept")[0].GetProperty("kind").GetString());
        var fit = read.GetProperty("fit");
        Assert.Equal([0, 3], fit.GetProperty("days").EnumerateArray().Select(day => day.GetInt32()));
        // Longer than their 45 minutes, and kept so; their knees still swap what they must.
        Assert.True(fit.GetProperty("minutes").GetInt32() > 45);
        Assert.Contains(fit.GetProperty("fit").GetProperty("changes").EnumerateArray(), change => change.GetProperty("why").GetString() == "easy");
        Assert.DoesNotContain(fit.GetProperty("fit").GetProperty("changes").EnumerateArray(), change => change.GetProperty("why").GetString() == "time");

        // The usage row says what was sent, not the plan.
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var row = await db.MealDescriptions.SingleAsync(item => item.UserId == user);
            Assert.Equal((MealKinds.Plan, MealOutcomes.Found, 2), (row.Kind, row.Outcome, row.FoodCount));
            Assert.StartsWith("text of", row.Text);
            Assert.DoesNotContain("Bench", row.Text + row.Items, StringComparison.OrdinalIgnoreCase);
        }

        // Checked: the lateral raise left out, then saved for later.
        var checkedDraft = JsonNode.Parse(draft.GetRawText())!;
        checkedDraft["workouts"]![0]!["exercises"]![2]!["out"] = true;
        var refit = await Json(await client.PostAsJsonAsync("/api/plans/import/fit", new { draft = checkedDraft, source = "text" }), HttpStatusCode.OK);
        Assert.Equal(2, refit.GetProperty("fit").GetProperty("workouts")[0].GetProperty("exercises").GetArrayLength());
        var saved = await Json(await client.PostAsJsonAsync("/api/plans/imported", new { draft = checkedDraft, source = "text" }), HttpStatusCode.Created);
        Assert.Equal(("Upper Lower", "text", false), (saved.GetProperty("name").GetString(), saved.GetProperty("source").GetString(), saved.GetProperty("cutToTime").GetBoolean()));
        Assert.Equal(JsonValueKind.Null, saved.GetProperty("inUse").ValueKind);
        Assert.True(saved.GetProperty("draft").GetProperty("workouts")[0].GetProperty("exercises")[2].GetProperty("out").GetBoolean());
        var list = await client.GetFromJsonAsync<JsonElement>("/api/plans/imported");
        Assert.Equal((1, 30), (list.GetProperty("plans").GetArrayLength(), list.GetProperty("max").GetInt32()));

        // Use it now: a Gym plan from it, as long as it's written, and Imported says it's in use.
        var plan = await Json(await client.PostAsJsonAsync($"/api/plans/imported/{Id(saved)}/start", new { weekdays = new[] { 0, 3 } }), HttpStatusCode.Created);
        Assert.Equal(("imported", "Upper Lower", "gym"), (plan.GetProperty("source").GetString(), plan.GetProperty("name").GetString(), plan.GetProperty("kind").GetString()));
        Assert.True(plan.GetProperty("minutes").GetInt32() > 45);
        var inUse = (await client.GetFromJsonAsync<JsonElement>("/api/plans/imported")).GetProperty("plans")[0].GetProperty("inUse");
        Assert.Equal((Id(plan), "2026-12-17"), (inUse.GetProperty("planId").GetGuid(), inUse.GetProperty("since").GetString()));

        // Undo: the plan goes, the import stays.
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync($"/api/plans/{Id(plan)}/undo", null)).StatusCode);
        var after = (await client.GetFromJsonAsync<JsonElement>("/api/plans/imported")).GetProperty("plans")[0];
        Assert.Equal(JsonValueKind.Null, after.GetProperty("inUse").ValueKind);

        // Changed from its page: the name and days; its kind stays.
        checkedDraft["name"] = "My upper lower";
        checkedDraft["weekdays"] = new JsonArray(1, 4);
        var changed = await Json(await client.PutAsJsonAsync($"/api/plans/imported/{Id(saved)}", new { draft = checkedDraft }), HttpStatusCode.OK);
        Assert.Equal("My upper lower", changed.GetProperty("name").GetString());
        checkedDraft["kind"] = "cardio";
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync($"/api/plans/imported/{Id(saved)}", new { draft = checkedDraft })).StatusCode);

        // Started again then deleted: the plan carries on.
        var again = await Json(await client.PostAsJsonAsync($"/api/plans/imported/{Id(saved)}/start", new { weekdays = new[] { 1, 4 } }), HttpStatusCode.Created);
        Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync($"/api/plans/imported/{Id(saved)}")).StatusCode);
        Assert.Empty((await client.GetFromJsonAsync<JsonElement>("/api/plans/imported")).GetProperty("plans").EnumerateArray());
        var active = Assert.Single((await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans").EnumerateArray());
        Assert.Equal((Id(again), "imported"), (Id(active), active.GetProperty("source").GetString()));
    }

    [Theory]
    [InlineData("juggling", HttpStatusCode.UnprocessableEntity, "nothing")]
    [InlineData("Day 1\ndecline this", HttpStatusCode.UnprocessableEntity, "declined")]
    [InlineData("fail this", HttpStatusCode.ServiceUnavailable, "failed")]
    public async Task Nothing_read_or_a_failing_model_says_so_and_keeps_the_attempt(string text, HttpStatusCode expected, string outcome)
    {
        var user = TestData.NewUser("import-" + outcome);
        var client = factory.AsUser(user);
        var response = await client.PostAsJsonAsync("/api/plans/import/read", new { kind = "gym", text });
        Assert.Equal(expected, response.StatusCode);
        Assert.Contains(outcome == "failed" ? PlanImportEndpoints.ModelDown : PlanImportEndpoints.NothingFound, await response.Content.ReadAsStringAsync());
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var row = await db.MealDescriptions.SingleAsync(item => item.UserId == user);
        Assert.Equal((MealKinds.Plan, outcome), (row.Kind, row.Outcome));
    }

    [Fact]
    public async Task What_is_sent_is_checked_before_it_is_read()
    {
        var client = factory.AsUser(TestData.NewUser("import-checks"));
        var png = new { mediaType = "image/png", data = Convert.ToBase64String([0x89, (byte)'P', (byte)'N', (byte)'G', 0, 0]) };
        var pdf = new { data = Convert.ToBase64String(Encoding.ASCII.GetBytes("%PDF-1.4\n<< /Type /Page >>")) };

        async Task<string> Bad(object body)
        {
            var response = await client.PostAsJsonAsync("/api/plans/import/read", body);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            return await response.Content.ReadAsStringAsync();
        }

        Assert.Contains(PlanImports.BadKind, await Bad(new { kind = "yoga", text = Upper }));
        Assert.Contains(PlanImportEndpoints.Missing, await Bad(new { kind = "gym", text = "  " }));
        Assert.Contains("8,000", await Bad(new { kind = "gym", text = new string('a', 8001) }));
        Assert.Contains(PlanImportEndpoints.PhotosOrPdf, await Bad(new { kind = "gym", photos = new[] { png }, pdf }));
        Assert.Contains("Up to 4", await Bad(new { kind = "gym", photos = Enumerable.Repeat(png, 5) }));
        Assert.Contains(MealPhoto.Unreadable, await Bad(new { kind = "gym", photos = new[] { new { mediaType = "image/png", data = Convert.ToBase64String([1, 2, 3]) } } }));
        Assert.Contains(PlanReader.NotPdf, await Bad(new { kind = "gym", pdf = new { data = Convert.ToBase64String([1, 2, 3]) } }));

        // Photos or a PDF read (the test reader's sample), counted as one read each.
        var photos = await Json(await client.PostAsJsonAsync("/api/plans/import/read", new { kind = "gym", photos = new[] { png, png } }), HttpStatusCode.OK);
        Assert.Equal(("photos", 2), (photos.GetProperty("source").GetString(), photos.GetProperty("photos").GetInt32()));
        var fromPdf = await Json(await client.PostAsJsonAsync("/api/plans/import/read", new { kind = "gym", pdf }), HttpStatusCode.OK);
        Assert.Equal(("pdf", 18), (fromPdf.GetProperty("source").GetString(), fromPdf.GetProperty("left").GetInt32()));
    }

    [Fact]
    public async Task Saved_imports_are_the_callers_own_up_to_the_most_kept()
    {
        factory.Clock.UtcNow = Start;
        var client = await Person(factory, "import-limit");
        var stranger = factory.AsUser(TestData.NewUser("import-limit-stranger"));
        var draft = new ImportDraft(PlanKinds.Gym, "Mine", [], [new ImportedWorkout("A", [new ImportedExercise("Squat", "barbell-squat", 3, 5, 5)])]);
        var saved = await Json(await client.PostAsJsonAsync("/api/plans/imported", new { draft, source = "pdf" }), HttpStatusCode.Created);

        // Someone else's: not there.
        Assert.Empty((await stranger.GetFromJsonAsync<JsonElement>("/api/plans/imported")).GetProperty("plans").EnumerateArray());
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.PutAsJsonAsync($"/api/plans/imported/{Id(saved)}", new { draft })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.DeleteAsync($"/api/plans/imported/{Id(saved)}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await stranger.PostAsJsonAsync($"/api/plans/imported/{Id(saved)}/start", new { weekdays = new[] { 1 } })).StatusCode);

        // Nothing to start, or a source the app doesn't send.
        var nothing = draft with { Workouts = [new ImportedWorkout("A", [new ImportedExercise("Mystery", null, 3)])] };
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync("/api/plans/imported", new { draft = nothing, source = "text" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync("/api/plans/imported", new { draft, source = "link" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/plans/imported/{Id(saved)}/start", new { weekdays = Array.Empty<int>() })).StatusCode);

        for (var i = 1; i < 30; i++)
        {
            Assert.Equal(HttpStatusCode.Created, (await client.PostAsJsonAsync("/api/plans/imported", new { draft, source = "text" })).StatusCode);
        }

        var full = await client.PostAsJsonAsync("/api/plans/imported", new { draft, source = "text" });
        Assert.Equal(HttpStatusCode.Conflict, full.StatusCode);
        Assert.Contains("30 imported plans", await full.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task A_plan_from_your_workouts_is_what_you_repeat_and_isnt_fitted()
    {
        factory.Clock.UtcNow = Start;
        var client = await Person(factory, "import-workouts", minutes: 30);
        var thin = await client.GetFromJsonAsync<JsonElement>("/api/plans/import/workouts?kind=gym");
        Assert.False(thin.GetProperty("enough").GetBoolean());
        Assert.Equal(JsonValueKind.Null, thin.GetProperty("draft").ValueKind);

        var monday = new DateOnly(2026, 11, 23);
        for (var week = 0; week < 3; week++)
        {
            foreach (var (day, name, ids) in new[] { (0, "Push", new[] { "barbell-bench-press-medium-grip", "standing-military-press" }), (3, "Pull", new[] { "pullups", "seated-cable-rows" }) })
            {
                var date = monday.AddDays(week * 7 + day);
                var response = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new
                {
                    date = date.ToString("yyyy-MM-dd"), timeZone = "UTC", name,
                    startedAt = $"{date:yyyy-MM-dd}T17:00:00Z", endedAt = $"{date:yyyy-MM-dd}T18:10:00Z",
                    sets = ids.SelectMany((id, block) => Enumerable.Range(0, 3).Select(_ => new { exerciseId = id, block, kg = 40, reps = 8, doneAt = $"{date:yyyy-MM-dd}T17:30:00Z" })).ToArray(),
                });
                Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
            }
        }

        var made = await client.GetFromJsonAsync<JsonElement>("/api/plans/import/workouts?kind=gym");
        Assert.True(made.GetProperty("enough").GetBoolean());
        Assert.Equal((6, 3, 2), (made.GetProperty("workouts").GetInt32(), made.GetProperty("weeks").GetInt32(), made.GetProperty("repeats").GetInt32()));
        var draft = made.GetProperty("draft");
        Assert.Equal(("Push / Pull", 70), (draft.GetProperty("name").GetString(), draft.GetProperty("workouts")[0].GetProperty("minutes").GetInt32()));
        // As you do it: not cut to your 30 minutes, nothing swapped for your knees.
        Assert.Empty(made.GetProperty("fit").GetProperty("fit").GetProperty("changes").EnumerateArray());
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("/api/plans/import/workouts?kind=yoga")).StatusCode);

        var saved = await Json(await client.PostAsJsonAsync("/api/plans/imported", new { draft = JsonNode.Parse(draft.GetRawText()), source = "workouts" }), HttpStatusCode.Created);
        var plan = await Json(await client.PostAsJsonAsync($"/api/plans/imported/{Id(saved)}/start", new { weekdays = new[] { 0, 3 } }), HttpStatusCode.Created);
        Assert.Equal(("workouts", "Push / Pull"), (plan.GetProperty("source").GetString(), plan.GetProperty("name").GetString()));
    }

    [Fact]
    public async Task A_shared_plan_saved_for_later_is_kept_under_Imported_even_once_its_link_stops()
    {
        factory.Clock.UtcNow = Start;
        var sharer = factory.AsUser(TestData.NewUser("import-share-sharer"));
        var plan = await Json(await sharer.PostAsJsonAsync("/api/plans/library/strength-3", new { weekdays = new[] { 0, 2, 4 } }), HttpStatusCode.Created);
        var token = (await Json(await sharer.PostAsync($"/api/plans/{Id(plan)}/share", null), HttpStatusCode.Created)).GetProperty("token").GetString();
        Assert.Equal(HttpStatusCode.Conflict, (await sharer.PostAsJsonAsync($"/api/shared/{token}/save", new { })).StatusCode);

        var friend = await Person(factory, "import-share-friend");
        var saved = await Json(await friend.PostAsJsonAsync($"/api/shared/{token}/save", new { }), HttpStatusCode.Created);
        Assert.Equal(("link", "strength-3", "Strength 3 days"), (saved.GetProperty("source").GetString(), saved.GetProperty("library").GetString(), saved.GetProperty("name").GetString()));
        Assert.True(saved.GetProperty("cutToTime").GetBoolean());
        var twice = await Json(await friend.PostAsJsonAsync($"/api/shared/{token}/save", new { }), HttpStatusCode.OK);
        Assert.Equal(Id(saved), Id(twice));
        Assert.Equal(Id(saved), (await friend.GetFromJsonAsync<JsonElement>($"/api/shared/{token}")).GetProperty("saved").GetGuid());

        // The link stops; the saved plan stays, and starts as the library's from the link.
        Assert.Equal(HttpStatusCode.NoContent, (await sharer.DeleteAsync($"/api/plans/{Id(plan)}/share")).StatusCode);
        Assert.Single((await friend.GetFromJsonAsync<JsonElement>("/api/plans/imported")).GetProperty("plans").EnumerateArray());
        var used = await Json(await friend.PostAsJsonAsync($"/api/plans/imported/{Id(saved)}/start", new { weekdays = new[] { 1, 3, 5 } }), HttpStatusCode.Created);
        Assert.Equal(("shared", "strength-3"), (used.GetProperty("source").GetString(), used.GetProperty("library").GetString()));
        Assert.Equal(45, used.GetProperty("minutes").GetInt32());
    }
}
