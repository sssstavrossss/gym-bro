using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Ai;
using GymBro.Api.Data;
using GymBro.Api.Training;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using ModelContextProtocol.Client;

namespace GymBro.Api.Tests;

/// <summary>Saving a plan drafted by talking, and taking it back (README → Connected AIs).</summary>
public sealed partial class ConnectedAiTests
{
    private static readonly string[] SavingTools = ["check_plan", "check_swap", "save_plan", "save_swap", "undo_plan", "undo_swap"];

    /// <summary>A change to the plan <see cref="MakePlan"/> makes: shorter workouts, the back first and easy on the shoulders.</summary>
    private static readonly (string Name, object? Value)[] ShorterWithMoreBack =
        [("days", new[] { "Monday", "Tuesday", "Thursday", "Friday" }), ("goEasyOn", new[] { "shoulders" }), ("minutes", 45), ("growFirst", new[] { "back" })];

    [Fact]
    public async Task Saving_a_draft_makes_it_the_plan_and_undo_puts_everything_back()
    {
        var user = TestData.NewUser("ai-save");
        using var person = await SetUp(user);
        await MakePlan(person);
        await using var ai = await Drafting(person);
        var before = await Standing(user);
        factory.Clock.UtcNow = Now.AddMinutes(5);
        var draft = await Ask(ai, "draft_plan", ShorterWithMoreBack);
        var id = ("draft", (object?)draft.GetProperty("draft").GetString());
        Assert.Equal(before, await Standing(user));

        var asIs = await Ask(ai, "check_plan", id);
        Assert.Equal("draft", Date(asIs, "state"));
        Assert.Equal(Strings(draft, "onceMade"), Strings(asIs, "says"));
        Assert.Equal(Dates(draft).Select(day => day.On), Strings(asIs, "firstOn"));
        Assert.False(asIs.GetProperty("canUndo").GetBoolean());

        var saved = await Ask(ai, "save_plan", id);
        Assert.Equal("saved", Date(saved, "state"));
        Assert.True(saved.GetProperty("canUndo").GetBoolean());
        Assert.Equal(
            ["It starts today, Tuesday 29 December, with Upper A.", "Upper / Lower is under Past plans, with its history."],
            Strings(saved, "says"));
        Assert.Equal(Strings(asIs, "firstOn"), Strings(saved, "firstOn"));
        var plans = await Ask(ai, "get_plan");
        Assert.Equal(Exercises(draft), Exercises(Assert.Single(plans.GetProperty("plans").EnumerateArray())));
        Assert.Equal(
            """{"minutesAtMost":45,"experience":"some","equipment":["full gym"],"growFirst":["back"],"goEasyOn":["shoulders"]}""",
            plans.GetProperty("newPlansStartFrom").GetRawText());

        // A second tap, or an answer that got lost, changes nothing more.
        var after = await Standing(user);
        Assert.Equal(saved.GetRawText(), (await Ask(ai, "save_plan", id)).GetRawText());
        Assert.Equal(saved.GetRawText(), (await Ask(ai, "check_plan", id)).GetRawText());
        Assert.Equal(after, await Standing(user));

        Assert.Equal(asIs.GetRawText(), (await Ask(ai, "undo_plan", id)).GetRawText());
        Assert.Equal(before, await Standing(user));
        Assert.Equal(asIs.GetRawText(), (await Ask(ai, "undo_plan", id)).GetRawText());
        Assert.Equal(before, await Standing(user));

        Assert.Equal("saved", Date(await Ask(ai, "save_plan", id), "state"));
        var connection = (await Listed(person)).Single().GetProperty("id").GetGuid();
        Assert.Equal(
            ["draft_plan", "get_plan", "save_plan", "save_plan", "undo_plan"],
            (await Calls(person, connection)).Select(call => Date(call, "tool")).Order());
    }

    [Fact]
    public async Task Taking_back_a_first_plan_leaves_nothing_behind()
    {
        var user = TestData.NewUser("ai-save-first");
        using var person = await SetUp(user);
        await using var ai = await Drafting(person);
        var before = await Standing(user);
        var id = await Draft(ai, EverythingAsked);
        Assert.Equal(["It starts Wednesday 30 December with Full body A."], Strings(await Ask(ai, "save_plan", id), "says"));
        Assert.NotEqual(before, await Standing(user));
        Assert.Equal("draft", Date(await Ask(ai, "undo_plan", id), "state"));
        Assert.Equal(before, await Standing(user));
    }

    [Fact]
    public async Task Two_taps_at_once_save_one_plan()
    {
        var user = TestData.NewUser("ai-save-twice");
        using var person = await SignInAs(user);
        await using var ai = await Drafting(person);
        var id = await Draft(ai, EverythingAsked);
        var both = await Task.WhenAll(Ask(ai, "save_plan", id), Ask(ai, "save_plan", id));
        Assert.All(both, saved => Assert.Equal("saved", Date(saved, "state")));
        await Db(async db => Assert.Equal(1, await db.TrainingPlans.CountAsync(plan => plan.UserId == user)));
    }

    [Fact]
    public async Task Undo_keeps_what_was_set_in_Your_training_since()
    {
        var user = TestData.NewUser("ai-save-since");
        using var person = await SetUp(user);
        await MakePlan(person);
        await using var ai = await Drafting(person);
        factory.Clock.UtcNow = Now.AddMinutes(5);
        var id = await Draft(ai, ShorterWithMoreBack);
        await Text(ai, "save_plan", id);
        await Db(async db =>
        {
            (await db.Profiles.SingleAsync(row => row.UserId == user)).TrainingMinutes = 90;
            await db.SaveChangesAsync();
        });
        await Text(ai, "undo_plan", id);
        var known = (await Ask(ai, "get_plan")).GetProperty("newPlansStartFrom");
        Assert.Equal(90, known.GetProperty("minutesAtMost").GetInt32());
        Assert.Equal(["back"], Strings(known, "growFirst"));
    }

    [Fact]
    public async Task A_plan_with_a_workout_done_cant_be_taken_back()
    {
        var user = TestData.NewUser("ai-save-done");
        using var person = await SignInAs(user);
        await MakePlan(person);
        await using var ai = await Drafting(person);
        factory.Clock.UtcNow = Now.AddMinutes(5);
        var id = await Draft(ai, ShorterWithMoreBack);
        await Text(ai, "save_plan", id);
        var running = await person.GetFromJsonAsync<JsonElement>("/api/plan");
        await DoFrom(running.GetProperty("plans")[0], person, 0, 29);

        var standing = await Standing(user);
        var undone = await Ask(ai, "undo_plan", id);
        Assert.Equal("saved", Date(undone, "state"));
        Assert.False(undone.GetProperty("canUndo").GetBoolean());
        Assert.Equal(["It's saved, and it's running in Gym Bro."], Strings(undone, "says"));
        Assert.Equal(standing, await Standing(user));

        Assert.True((await person.DeleteAsync("/api/plan")).IsSuccessStatusCode);
        Assert.Equal(["It was saved, and has ended since."], Strings(await Ask(ai, "check_plan", id), "says"));
    }

    [Fact]
    public async Task Only_the_newest_draft_can_be_saved()
    {
        var user = TestData.NewUser("ai-save-older");
        using var person = await SignInAs(user);
        await using var ai = await Drafting(person);
        var older = await Draft(ai, EverythingAsked);
        var newest = await Draft(ai, [("days", new[] { "Monday", "Thursday" }), .. EverythingAsked[1..]]);
        var refused = await Ask(ai, "save_plan", older);
        Assert.Equal("older", Date(refused, "state"));
        Assert.Equal(["There's a newer draft, so this one can't be saved."], Strings(refused, "says"));
        await Db(async db => Assert.False(await db.TrainingPlans.AnyAsync(plan => plan.UserId == user)));
        Assert.Equal("saved", Date(await Ask(ai, "save_plan", newest), "state"));
        Assert.Equal("older", Date(await Ask(ai, "check_plan", older), "state"));
    }

    [Fact]
    public async Task Taking_back_an_older_draft_says_it_worked()
    {
        var user = TestData.NewUser("ai-save-older-undo");
        using var person = await SignInAs(user);
        await using var ai = await Drafting(person);
        var older = await Draft(ai, EverythingAsked);
        await Text(ai, "save_plan", older);
        await Draft(ai, [("days", new[] { "Monday", "Thursday" }), .. EverythingAsked[1..]]);
        var undone = await Ask(ai, "undo_plan", older);
        Assert.Equal("older", Date(undone, "state"));
        Assert.Equal(["It's taken back. There's a newer one, so this one can't be saved again."], Strings(undone, "says"));
        await Db(async db => Assert.False(await db.TrainingPlans.AnyAsync(plan => plan.UserId == user)));
    }

    [Fact]
    public async Task A_draft_cant_be_saved_once_what_it_was_made_from_changed()
    {
        var user = TestData.NewUser("ai-save-changed");
        using var person = await SetUp(user);
        await MakePlan(person);
        await using var ai = await Drafting(person);
        // What isn't said comes from Your training: the time, the goal, the experience and the kit.
        var id = await Draft(ai, ("days", new[] { "Monday", "Thursday" }), ("goEasyOn", NothingHurts));

        async Task Minutes(int minutes) => await Db(async db =>
        {
            (await db.Profiles.SingleAsync(row => row.UserId == user)).TrainingMinutes = minutes;
            await db.SaveChangesAsync();
        });

        await Minutes(30);
        var standing = await Standing(user);
        var refused = await Ask(ai, "save_plan", id);
        Assert.Equal("changed", Date(refused, "state"));
        Assert.Equal(["Your plan, Your training or Gym Bro itself changed after this draft was made, so it can't be saved."], Strings(refused, "says"));
        Assert.Equal(standing, await Standing(user));

        await Minutes(60);
        Assert.Equal("draft", Date(await Ask(ai, "check_plan", id), "state"));

        await MakePlan(person, goal: "strength");
        Assert.Equal("changed", Date(await Ask(ai, "save_plan", id), "state"));
    }

    [Fact]
    public async Task A_draft_belongs_to_the_connection_that_made_it()
    {
        using var person = await SignIn("ai-save-mine");
        await using var ai = await Drafting(person);
        await using var second = await Drafting(person);
        using var stranger = await SignIn("ai-save-stranger");
        await using var theirs = await Drafting(stranger);
        var id = await Draft(ai, EverythingAsked);
        foreach (var other in new[] { second, theirs })
        {
            foreach (var tool in new[] { "check_plan", "save_plan", "undo_plan" })
            {
                var answer = await Ask(other, tool, id);
                Assert.Equal("changed", Date(answer, "state"));
                Assert.Equal(["This draft isn't kept any more. If you saved it, look for the plan in Gym Bro."], Strings(answer, "says"));
            }
        }

        var unknown = await Ask(ai, "check_plan", ("draft", "the last one"));
        Assert.Equal("older", Date(unknown, "state"));
        Assert.Equal(["This draft isn't kept any more. If you saved it, look for the plan in Gym Bro."], Strings(unknown, "says"));
        Assert.Equal("draft", Date(await Ask(ai, "check_plan", id), "state"));
        Assert.Empty((await Ask(ai, "get_plan")).GetProperty("plans").EnumerateArray());
    }

    [Fact]
    public async Task Saving_and_taking_back_need_Prepare_plans()
    {
        using var person = await SignIn("ai-save-right");
        var (connection, key) = await Connect(person);
        await Allow(person, connection, "training", "plans");
        await using var ai = await Open(key);
        var draft = await Draft(ai, EverythingAsked);
        await Text(ai, "save_plan", draft);
        var change = await Change(ai, ("squats", "leg press", null));
        await Allow(person, connection, "training");
        foreach (var tool in SavingTools)
        {
            Assert.StartsWith("The person has not let this connection prepare plans.", await Refused(ai, tool, tool.EndsWith("_swap", StringComparison.Ordinal) ? change : draft));
        }
    }

    [Theory]
    [InlineData(null, false)]
    [InlineData(AiClient.ClaudeCodeId, false)]
    [InlineData(AiClient.ClaudeId, true)]
    public async Task In_a_chat_with_cards_only_the_card_can_save(string? app, bool cards)
    {
        using var person = await SignIn("ai-save-card");
        var (connection, key) = await Connect(person);
        await Allow(person, connection, "food", "training", "plans", "meals");
        await Db(async db =>
        {
            (await db.AiConnections.SingleAsync(row => row.Id == connection)).ClientId = app;
            await db.SaveChangesAsync();
        });
        await using var ai = await Open(key);
        var seenBy = (await ai.ListToolsAsync()).Where(tool => SavingTools.Union([.. LoggingTools, .. WeighInTools]).Contains(tool.Name))
            .ToDictionary(tool => tool.Name, tool => tool.ProtocolTool.Meta!["ui"]!["visibility"]!.ToJsonString());
        const string card = """["app"]""";
        var saving = cards ? card : """["model","app"]""";
        Assert.Equal(
            [
                ("check_meal", card), ("check_plan", card), ("check_swap", card), ("check_weigh_in", card), ("log_meal", saving), ("log_weigh_in", saving), ("save_plan", saving), ("save_swap", saving),
                ("undo_meal", saving), ("undo_plan", saving), ("undo_swap", saving), ("undo_weigh_in", saving),
            ],
            seenBy.Select(tool => (tool.Key, tool.Value)).Order());

        var next = Date(await Ask(ai, "draft_plan", EverythingAsked), "toUseIt");
        Assert.StartsWith(cards ? "Nothing is saved yet. The person saves it with Save plan on the card." : "Nothing is saved yet, so say so. Ask whether to save it", next);

        await MakePlan(person);
        next = Date(await Ask(ai, "prepare_swap", Swaps(("Barbell Squat", "leg press", "Lower A"))), "toUseIt");
        Assert.StartsWith(cards ? "Nothing is saved yet. The person saves it with Save change on the card." : "Nothing is saved yet, so say so. Ask whether to save it", next);
    }

    [Fact]
    public async Task Old_drafts_are_dropped_and_a_reset_drops_them_all()
    {
        var user = TestData.NewUser("ai-save-kept");
        using var person = await SignInAs(user);
        await using var ai = await Drafting(person);
        var saved = await Draft(ai, EverythingAsked);
        await Text(ai, "save_plan", saved);
        await Db(async db =>
        {
            var row = await db.AiPlanDrafts.AsNoTracking().SingleAsync(draft => draft.UserId == user);
            db.AiPlanDrafts.AddRange(Enumerable.Range(0, AiLimits.DraftsKept + 5).Select(_ => new AiPlanDraft
            {
                Id = Guid.NewGuid(), ConnectionId = row.ConnectionId, UserId = user, Ask = row.Ask, Mark = row.Mark,
            }));
            await db.SaveChangesAsync();
        });
        await Draft(ai, EverythingAsked);
        await Db(async db => Assert.Equal(AiLimits.DraftsKept + 1, await db.AiPlanDrafts.CountAsync(draft => draft.UserId == user)));
        Assert.Equal("saved", Date(await Ask(ai, "check_plan", saved), "state"));

        Assert.Equal(HttpStatusCode.OK, (await person.PostAsync("/api/reset/training", null)).StatusCode);
        await Db(async db => Assert.False(await db.AiPlanDrafts.AnyAsync(draft => draft.UserId == user)));
        Assert.Equal(["This draft isn't kept any more. If you saved it, look for the plan in Gym Bro."], Strings(await Ask(ai, "save_plan", saved), "says"));
    }

    /// <summary>Somebody done with the setup, so Your training can be saved.</summary>
    private async Task<HttpClient> SetUp(string user)
    {
        var person = await SignInAs(user);
        await Save([Weight(user, 28, 80)]);
        var profile = await person.PutAsJsonAsync("/api/profile", TestData.Profile());
        Assert.True(profile.IsSuccessStatusCode, await profile.Content.ReadAsStringAsync());
        return person;
    }

    private static async Task<(string Name, object? Value)> Draft(McpClient ai, params (string Name, object? Value)[] asks) =>
        ("draft", Date(await Ask(ai, "draft_plan", asks), "draft"));

    private async Task Db(Func<AppDbContext, Task> with)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        await with(scope.ServiceProvider.GetRequiredService<AppDbContext>());
    }

    /// <summary>All that saving a plan touches: the plans with what happened to them, and Your training.</summary>
    private async Task<string> Standing(string user)
    {
        var standing = "";
        await Db(async db => standing = JsonSerializer.Serialize(new
        {
            plans = await db.TrainingPlans.AsNoTracking().Where(plan => plan.UserId == user).OrderBy(plan => plan.Id)
                .Select(plan => new { plan.Id, plan.Name, plan.Kind, plan.Status, plan.StartDate, plan.EndedOn, plan.EndReason, plan.Main, plan.Weekdays, plan.Minutes, plan.Workouts }).ToListAsync(),
            events = await db.TrainingPlanEvents.CountAsync(row => row.UserId == user),
            versions = await db.TrainingPlanVersions.CountAsync(row => row.UserId == user),
            training = await db.Profiles.AsNoTracking().SingleOrDefaultAsync(row => row.UserId == user) is { } profile ? TrainingSettings.Of(profile) : null,
        }));
        return standing;
    }
}
