using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using GymBro.Api.Describe;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>
/// A Cardio plan imported with its weeks (docs/training.md → Importing a plan → Weeks, step C3c): read into its
/// workouts, checked, written as the library writes its weeks, and given back from a share.
/// </summary>
public sealed class ImportedWeeksTests
{
    private static readonly ExerciseLibrary Library = ExerciseCatalog.Current;
    private static readonly ImportSettings Settings = TrainingNumbers.Current.Imports;

    private static readonly ReadExercise Run = new("Run", "run", false, 1, null, null, null, null, null);

    private static ReadSession Session(int workout, string name = "", int? minutes = null, decimal? km = null, int? reps = null, RunPart[]? parts = null, string words = "", bool race = false) =>
        new(workout, name, minutes, km, reps, parts ?? [], words, race);

    private static PlanReading Reading(IReadOnlyList<string> workouts, IReadOnlyList<ReadWeek> weeks, int? warmUp = null, IReadOnlyList<NotKept>? notKept = null) =>
        new("First 10K", [], [.. workouts.Select(name => new ReadWorkout(name, null, [Run]))], notKept ?? [], warmUp, weeks);

    [Fact]
    public void Each_session_becomes_a_run_by_its_shape()
    {
        WrittenRun? Of(ReadSession session) => PlanReader.Run(session, [new ImportedWorkout("Tempo", [], 40)], Settings);

        // One piece of running and walking repeated: reps of the two, halves kept.
        Assert.Equal(new WrittenRun(Reps: 8, On: 1, Off: 1.5m), Of(Session(0, reps: 8, parts: [new RunPart(1, 1.5m)])));
        // One piece with no walk: steady, as long as the plan says or the piece.
        Assert.Equal(new WrittenRun(25), Of(Session(0, parts: [new RunPart(25, null)])));
        // Pieces in turn: kept, and a quarter-minute is as fine as they get.
        var mixed = Of(Session(0, parts: [new RunPart(3, 1.5m), new RunPart(5, 2.4m), new RunPart(3, null)]))!;
        Assert.Equal([new RunPart(3, 1.5m), new RunPart(5, 2.5m), new RunPart(3, null)], mixed.Parts!);
        Assert.Equal(15, RunWeeks.MainMinutes(mixed));
        Assert.Equal(18, RunWeeks.MainMinutes(Of(Session(0, reps: 2, parts: [new RunPart(1.5m, 1.5m), new RunPart(3, 3)]))!));
        // A distance: the plan's time, else kmMinutes a km; the race the plan ends with.
        Assert.Equal(new WrittenRun(42, Km: 6.4m), Of(Session(0, km: 6.437m)));
        Assert.Equal(new WrittenRun(130, Km: 21.1m, Race: true), Of(Session(0, minutes: 130, km: 21.1m, race: true)));
        // The plan's own words with its time, or the workout's when it gives none.
        Assert.Equal(new WrittenRun(45, Words: "10 min easy, 25 min at half-marathon pace, 10 min easy"), Of(Session(0, minutes: 45, words: "10 min easy, 25 min at half-marathon pace, 10 min easy")));
        Assert.Equal(new WrittenRun(40, Words: "hills"), Of(Session(0, words: "hills")));
        // Nothing that can be done.
        Assert.Null(Of(Session(0)));
        Assert.Null(Of(Session(0, minutes: PlanImports.MaxMinutes + 1, parts: [new RunPart(PlanImports.MaxPiece, PlanImports.MaxPiece)], reps: 5)));
    }

    [Fact]
    public void A_cardio_plans_weeks_are_read_into_its_workouts()
    {
        var reading = Reading(
            ["Easy run", "Intervals", "Easy run 2", "Long run"],
            [
                // Three runs: the fourth is an easy one added, as long as the week's shortest when that's shorter.
                new ReadWeek(false, [Session(0, "Easy run", 25), Session(1, "Intervals", 30, words: "4 x 400 m fast, 400 m jog"), Session(-1, "Long run", km: 5)]),
                new ReadWeek(false, [Session(0, "Easy run", 12), Session(1, "Intervals", 30), Session(2, "Easy run 2", 20), Session(3, "Long run", km: 6)]),
                // Five: the shortest goes, and a line says which.
                new ReadWeek(true, [Session(0, "Easy run", 25), Session(1, "Intervals", 30), Session(2, "Easy run 2", 20), Session(3, "Long run", km: 7), Session(3, "Shakeout", 10)]),
            ],
            notKept: [new NotKept(NotKeptKinds.Weeks, "the weeks build"), new NotKept(NotKeptKinds.Notes, "stretch after")]);

        var draft = PlanReader.Resolve(reading, PlanKinds.Cardio, Library, Settings)!;

        var weeks = draft.Weeks!;
        Assert.Equal(3, weeks.Count);
        Assert.Equal([new WrittenRun(25), new WrittenRun(30, Words: "4 x 400 m fast, 400 m jog"), new WrittenRun(15, Added: true), new WrittenRun(33, Km: 5)], weeks[0].Runs);
        Assert.Equal(new WrittenRun(12, Added: true), Assert.Single(PlanReader.Weeks([new ReadWeek(false, [Session(0, minutes: 12)])], draft.Workouts, Settings).Weeks).Runs[1]);
        Assert.Equal([25, 30, 20, 46], weeks[2].Runs.Select(RunWeeks.MainMinutes));
        Assert.True(weeks[2].Easier);
        // Its weeks are kept, so the model's "weeks" line goes; the app's own line says what didn't fit.
        Assert.Equal([new NotKept(NotKeptKinds.Extra, "Week 3's Shakeout, 10 min"), new NotKept(NotKeptKinds.Notes, "stretch after")], draft.NotKept);
        Assert.Null(draft.WarmUp);
    }

    [Fact]
    public void Weeks_past_the_most_kept_are_listed_and_other_kinds_keep_one_week()
    {
        var many = Enumerable.Range(1, Settings.MaxWeeks + 4).Select(week => new ReadWeek(week % 4 == 0, [Session(0, minutes: 20 + week)])).ToList();
        var draft = PlanReader.Resolve(Reading(["Run"], many, warmUp: 5), PlanKinds.Cardio, Library, Settings)!;
        Assert.Equal(Settings.MaxWeeks, draft.Weeks!.Count);
        Assert.Equal(5, draft.WarmUp);
        Assert.Equal([new NotKept(NotKeptKinds.Later, $"Weeks {Settings.MaxWeeks + 1} to {Settings.MaxWeeks + 4}")], draft.NotKept);

        // One week isn't weeks; a Mobility plan's aren't read; neither keeps a warm-up walk.
        var one = PlanReader.Resolve(Reading(["Run"], [many[0], new ReadWeek(false, [])], warmUp: 5), PlanKinds.Cardio, Library, Settings)!;
        Assert.Null(one.Weeks);
        Assert.Null(one.WarmUp);
        var stretch = PlanReader.Resolve(Reading(["Hips"], many, warmUp: 5, notKept: [new NotKept(NotKeptKinds.Weeks, "longer holds")]), PlanKinds.Mobility, Library, Settings)!;
        Assert.Null(stretch.Weeks);
        Assert.Null(stretch.WarmUp);
        Assert.Equal(NotKeptKinds.Weeks, Assert.Single(stretch.NotKept!).Kind);
    }

    [Fact]
    public void A_draft_with_weeks_is_checked()
    {
        var draft = new ImportDraft(
            PlanKinds.Cardio, "Run 5K", [], [new ImportedWorkout("Run 1", []), new ImportedWorkout("Run 2", [])],
            [new NotKept(NotKeptKinds.Later, "Weeks 27 to 30"), new NotKept(NotKeptKinds.Extra, "Week 5's Shakeout, 10 min")],
            [new WrittenWeek([new WrittenRun(Reps: 8, On: 1, Off: 1.5m), new WrittenRun(20, Words: "  easy   pace ")]), new WrittenWeek([new WrittenRun(25), new WrittenRun(30, Km: 4.96m)], true)],
            5);

        var (checkedDraft, error) = PlanImports.Check(draft, Library, Settings);
        Assert.Null(error);
        Assert.Equal("easy pace", checkedDraft!.Weeks![0].Runs[1].Words);
        Assert.Equal(5.0m, checkedDraft.Weeks[1].Runs[1].Km);
        Assert.Equal(5, checkedDraft.WarmUp);
        Assert.Equal(2, checkedDraft.NotKept!.Count);

        // Only a Cardio plan keeps weeks; each week has a run for each workout, each one that can be done.
        var stretch = PlanImports.Check(draft with { Kind = PlanKinds.Mobility }, Library, Settings).Draft!;
        Assert.Null(stretch.Weeks);
        Assert.Null(stretch.WarmUp);
        Assert.Equal(PlanImports.BadWeeks, PlanImports.Check(draft with { Workouts = [draft.Workouts[0]] }, Library, Settings).Error);
        Assert.Equal(PlanImports.BadWeeks, PlanImports.Check(draft with { Weeks = [new WrittenWeek([new WrittenRun(), new WrittenRun(20)])] }, Library, Settings).Error);
        Assert.Equal(PlanImports.BadWeeks, PlanImports.Check(draft with { Weeks = [new WrittenWeek([new WrittenRun(20, Km: -1), new WrittenRun(20)])] }, Library, Settings).Error);
        Assert.Equal(PlanImports.BadWeeks, PlanImports.Check(draft with { Weeks = [new WrittenWeek([new WrittenRun(Parts: [.. Enumerable.Repeat(new RunPart(1, 1), PlanImports.MaxParts + 1)]), new WrittenRun(20)])] }, Library, Settings).Error);
        Assert.Equal(PlanImports.BadWeeks, PlanImports.Check(draft with { Weeks = [.. Enumerable.Repeat(draft.Weeks![0], Settings.MaxWeeks + 1)] }, Library, Settings).Error);
        Assert.Equal(PlanImports.BadWeeks, PlanImports.Check(draft with { WarmUp = PlanImports.MaxWarmUp + 1 }, Library, Settings).Error);
    }

    [Fact]
    public void A_plan_with_weeks_is_written_as_the_library_writes_them_and_a_share_gives_them_back()
    {
        var draft = new ImportDraft(
            PlanKinds.Cardio, "Run 5K", [1, 3, 5], [new ImportedWorkout("Run 1", []), new ImportedWorkout("Run 2", [], 50)], [],
            [
                new WrittenWeek([new WrittenRun(Reps: 8, On: 1, Off: 1.5m), new WrittenRun(Parts: [new RunPart(3, 1.5m), new RunPart(5)])]),
                new WrittenWeek([new WrittenRun(25), new WrittenRun(15, Added: true)], true),
                new WrittenWeek([new WrittenRun(30), new WrittenRun(33, Km: 5, Race: true)]),
            ],
            5);

        var (plan, workouts) = PlanImports.Written(draft, Library, Settings);

        Assert.Equal((5, 3), (plan.WarmUp, plan.Weeks!.Count));
        Assert.Equal(PlanLogs.Session, plan.Log);
        // Each workout's session each week, with the walk first; week 1's time is its time.
        Assert.Equal(new RunTarget(25, 8, 1, 1.5m, WarmUp: 5), workouts[0].Weeks![0]);
        // Pieces in turn: 3 + 1½ + 5 = 9½ min, rounded to 10, and the 5-min walk makes 15.
        Assert.Equal((15, 5), (workouts[1].Weeks![0].Minutes, workouts[1].Weeks![0].WarmUp));
        Assert.Equal([new RunPart(3, 1.5m), new RunPart(5)], workouts[1].Weeks![0].Parts!);
        Assert.Equal((true, true), (workouts[1].Weeks![1].Added, workouts[1].Weeks![1].Easier));
        Assert.True(workouts[1].Weeks![2].Race);
        Assert.Equal((25, 15), (workouts[0].Minutes, workouts[1].Minutes));
        Assert.Equal(25, plan.Minutes);
        Assert.Equal(3, RunWeeks.Of(workouts));

        // Shared and saved for later: the same weeks and walk come back.
        var back = PlanImports.DraftOf(plan, workouts, Library);
        Assert.Equal(5, back.WarmUp);
        Assert.Equal(draft.Weeks!.Count, back.Weeks!.Count);
        foreach (var (week, at) in draft.Weeks.Select((item, index) => (item, index)))
        {
            Assert.Equal(week.Easier, back.Weeks[at].Easier);
            Assert.Equal(week.Runs.Select(RunWeeks.MainMinutes), back.Weeks[at].Runs.Select(RunWeeks.MainMinutes));
            Assert.Equal(week.Runs.Select(run => (run.Reps, run.On, run.Off, run.Km, run.Added, run.Race)), back.Weeks[at].Runs.Select(run => (run.Reps, run.On, run.Off, run.Km, run.Added, run.Race)));
        }

        // A plan without weeks is written as before.
        var plain = PlanImports.Written(draft with { Weeks = null, WarmUp = null }, Library, Settings);
        Assert.Null(plain.Plan.Weeks);
        Assert.All(plain.Workouts, item => Assert.Null(item.Weeks));
        Assert.Equal(50, plain.Workouts[1].Minutes);
    }

    [Fact]
    public async Task The_test_reader_reads_a_cardio_plans_weeks()
    {
        const string text = """
            name: Run 5K
            days: Tue Thu Sat
            warm-up: 5 min
            week 1: 8x1/1.5 | 8x1/1.5 | 8x1/1.5
            week 2 easier: run 3 walk 1.5 run 5 | 20 min | Long: 5 km race
            """;
        var reading = await new RulePlanReader().ReadAsync(new PlanSource(PlanKinds.Cardio, text, [], null), Library, new MealUsage(), default);
        var draft = PlanReader.Resolve(reading, PlanKinds.Cardio, Library, Settings)!;

        Assert.Equal(["Run 1", "Run 2", "Run 3"], draft.Workouts.Select(item => item.Name));
        Assert.Equal([1, 3, 5], draft.Weekdays);
        Assert.Equal(5, draft.WarmUp);
        Assert.Equal(new WrittenRun(Reps: 8, On: 1, Off: 1.5m), draft.Weeks![0].Runs[2]);
        Assert.True(draft.Weeks[1].Easier);
        Assert.Equal([new RunPart(3, 1.5m), new RunPart(5)], draft.Weeks[1].Runs[0].Parts!);
        Assert.Equal(new WrittenRun(33, Km: 5, Race: true), draft.Weeks[1].Runs[2]);
    }
}

/// <summary>An imported Cardio plan with weeks over the API: read, saved, started following them, and shared.</summary>
[Collection(ApiCollection.Name)]
public sealed class ImportedWeeksEndpointTests(ApiFactory factory)
{
    private const string Plan = """
        name: Run 5K
        days: Tue Thu Sat
        warm-up: 5 min
        week 1: 8x1/1.5 | 8x1/1.5 | 8x1/1.5
        week 2: 6x1.5/2 | 6x1.5/2 | 6x1.5/2
        week 3 easier: run 3 walk 1.5 run 5 | 20 min | 25 min
        """;

    private static async Task<JsonElement> Json(HttpResponseMessage response, HttpStatusCode status)
    {
        Assert.True(status == response.StatusCode, $"{response.RequestMessage?.Method} {response.RequestMessage?.RequestUri}: {response.StatusCode} {await response.Content.ReadAsStringAsync()}");
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static Guid Id(JsonElement item) => item.GetProperty("id").GetGuid();

    [Fact]
    public async Task A_cardio_plan_read_with_its_weeks_is_saved_started_and_shared_following_them()
    {
        factory.Clock.UtcNow = new DateTimeOffset(2026, 12, 18, 12, 0, 0, TimeSpan.Zero);
        var client = factory.AsUser(TestData.NewUser("import-weeks"));

        var read = await Json(await client.PostAsJsonAsync("/api/plans/import/read", new { kind = "cardio", text = Plan }), HttpStatusCode.OK);
        var draft = read.GetProperty("draft");
        Assert.Equal((3, 5), (draft.GetProperty("weeks").GetArrayLength(), draft.GetProperty("warmUp").GetInt32()));
        // Fitted with its weeks: each workout's sessions, week 1's time with the walk.
        var fitted = read.GetProperty("fit").GetProperty("fit").GetProperty("workouts")[0];
        Assert.Equal((3, 25), (fitted.GetProperty("weeks").GetArrayLength(), fitted.GetProperty("minutes").GetInt32()));

        var saved = await Json(await client.PostAsJsonAsync("/api/plans/imported", new { draft = JsonNode.Parse(draft.GetRawText()), source = "text" }), HttpStatusCode.Created);
        Assert.Equal(3, saved.GetProperty("weeks").GetInt32());
        Assert.Equal(3, saved.GetProperty("draft").GetProperty("weeks").GetArrayLength());

        // Changed from its page: its weeks stay.
        var changed = JsonNode.Parse(saved.GetProperty("draft").GetRawText())!;
        changed["name"] = "My 5K";
        var updated = await Json(await client.PutAsJsonAsync($"/api/plans/imported/{Id(saved)}", new { draft = changed }), HttpStatusCode.OK);
        Assert.Equal((3, 5), (updated.GetProperty("draft").GetProperty("weeks").GetArrayLength(), updated.GetProperty("draft").GetProperty("warmUp").GetInt32()));

        // Use it now: it follows its weeks as Start running does, from week 1.
        var plan = await Json(await client.PostAsJsonAsync($"/api/plans/imported/{Id(saved)}/start", new { weekdays = new[] { 1, 3, 5 } }), HttpStatusCode.Created);
        var weeks = plan.GetProperty("weeks");
        Assert.Equal((1, 3, 0, 3), (weeks.GetProperty("week").GetInt32(), weeks.GetProperty("of").GetInt32(), weeks.GetProperty("done").GetInt32(), weeks.GetProperty("per").GetInt32()));
        Assert.Equal(JsonValueKind.Null, weeks.GetProperty("next").ValueKind);
        var first = plan.GetProperty("workouts")[0].GetProperty("weeks");
        Assert.Equal((8, 5), (first[0].GetProperty("reps").GetInt32(), first[0].GetProperty("warmUp").GetInt32()));
        Assert.Equal(2, first[2].GetProperty("parts").GetArrayLength());
        Assert.True(first[2].GetProperty("easier").GetBoolean());

        // Shared, and saved by a friend: the weeks come with it.
        var token = (await Json(await client.PostAsync($"/api/plans/{Id(plan)}/share", null), HttpStatusCode.Created)).GetProperty("token").GetString();
        var friend = factory.AsUser(TestData.NewUser("import-weeks-friend"));
        var kept = await Json(await friend.PostAsJsonAsync($"/api/shared/{token}/save", new { }), HttpStatusCode.Created);
        Assert.Equal(("link", 3, 5), (kept.GetProperty("source").GetString(), kept.GetProperty("weeks").GetInt32(), kept.GetProperty("draft").GetProperty("warmUp").GetInt32()));
        var theirs = await Json(await friend.PostAsJsonAsync($"/api/plans/imported/{Id(kept)}/start", new { weekdays = new[] { 0, 2, 4 } }), HttpStatusCode.Created);
        Assert.Equal(3, theirs.GetProperty("weeks").GetProperty("of").GetInt32());
    }
}
